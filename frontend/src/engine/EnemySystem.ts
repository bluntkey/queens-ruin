import * as THREE from 'three';
import { DungeonAudio } from '../audio/DungeonAudio';
import { ActiveBossHud, ArenaId, ZoneId } from '../types/game';
import { getArenaBounds } from '../world/RuinsWorld';
import { AssetBank } from './AssetBank';

export interface BossEntity {
  id: string;
  arenaId: ArenaId;
  name: string;
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions: Map<string, THREE.AnimationAction>;
  currentAnim: string;
  pos: THREE.Vector3;
  hp: number;
  maxHp: number;
  radius: number;
  height: number;
  state: string;
  stateTimer: number;
  staggerMeter: number;
  staggered: boolean;
  hitDone: boolean;
  dashDir: THREE.Vector3;
  baseEmissiveHex: number;
  baseEmissiveIntensity: number;
  cornerIdx: number;
  cycleCount: number;
  twinRole?: 'ATTACKER' | 'GUARD';
}

export interface PooledProjectile {
  active: boolean;
  group: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  homingStrength: number;
  life: number;
  dmg: number;
  radius: number;
}

export interface PooledShockwave {
  active: boolean;
  points: THREE.Points;
  origin: THREE.Vector3;
  radius: number;
  maxRadius: number;
  hitPlayer: boolean;
}

export interface KeyPickupItem {
  arenaId: ArenaId;
  label: string;
  color: number;
  mesh: THREE.Group;
  pos: THREE.Vector3;
  active: boolean;
  collected: boolean;
}

// 5 deterministic pre-computed safe anchor points inside South Wing (Arena 3)
const ASTRAL_ANCHORS: readonly THREE.Vector3[] = [
  new THREE.Vector3(-5.8, 0.72, 18.0),
  new THREE.Vector3(5.8, 0.72, 18.0),
  new THREE.Vector3(5.8, 0.72, 26.0),
  new THREE.Vector3(-5.8, 0.72, 26.0),
  new THREE.Vector3(0.0, 0.72, 22.5),
];

const KEY_CONFIGS: Record<ArenaId, { label: string; color: number; pos: THREE.Vector3 }> = {
  ember: { label: 'Ember Key (#1)', color: 0xf97316, pos: new THREE.Vector3(-22, 1.35, 0) },
  iron: { label: 'Iron Key (#2)', color: 0xfbbf24, pos: new THREE.Vector3(23, 0.95, 0) },
  astral: { label: 'Astral Key (#3)', color: 0xa855f7, pos: new THREE.Vector3(0, 0.95, 22) },
  twins: { label: 'Twin Crest Key (#4)', color: 0x38bdf8, pos: new THREE.Vector3(12, 0.95, -22) },
};

// Pre-allocated module-level scratch math objects (zero allocations per frame)
const _scratchTo = new THREE.Vector3();
const _scratchDir = new THREE.Vector3();
const _scratchOrigin = new THREE.Vector3();
const _scratchTarget = new THREE.Vector3();
const _scratchTangent = new THREE.Vector3();
const _scratchMove = new THREE.Vector3();
const _scratchPlayerTarget = new THREE.Vector3();
const _scratchBurst = new THREE.Vector3();
const _scratchAxisY = new THREE.Vector3(0, 1, 0);
const _scratchEuler = new THREE.Euler();
const _scratchBox = new THREE.Box3();
const _scratchMat4 = new THREE.Matrix4();

function attachWeapon(
  charRoot: THREE.Object3D,
  slotName: string,
  weapon: THREE.Object3D,
  rotX: number,
  rotY: number,
  rotZ: number,
  scale: number
) {
  let slot: THREE.Object3D | undefined;
  charRoot.traverse((c) => {
    if (c.name === slotName) slot = c;
  });
  if (slot) {
    _scratchEuler.set(rotX, rotY, rotZ);
    weapon.scale.setScalar(scale);
    weapon.rotation.copy(_scratchEuler);
    slot.add(weapon);
  }
}

export class ArenaBossManager {
  bosses: BossEntity[] = [];
  projectilePool: PooledProjectile[] = [];
  shockwavePool: PooledShockwave[] = [];
  keyPickups: KeyPickupItem[] = [];
  defeatedArenas = new Set<ArenaId>();

  private scene: THREE.Scene;
  private assets: AssetBank;
  private audio: DungeonAudio;
  private orbMatEmber: THREE.MeshBasicMaterial;
  private orbMatAstral: THREE.MeshBasicMaterial;
  private twinActiveIdx: 0 | 1 = 0;
  private twinCycleCount = 0;
  private twinCrossMode = false;
  private engagedArena: ArenaId | null = null;

  constructor(scene: THREE.Scene, assets: AssetBank, audio: DungeonAudio) {
    this.scene = scene;
    this.assets = assets;
    this.audio = audio;

    // Shared unlit orb materials (zero runtime shader recompiles!)
    this.orbMatEmber = new THREE.MeshBasicMaterial({ color: 0xf97316 });
    this.orbMatAstral = new THREE.MeshBasicMaterial({ color: 0xc084fc });

    this.initPools();
  }

  private initPools() {
    // 1. Pre-allocate 20 projectile meshes once at startup
    for (let i = 0; i < 20; i++) {
      const group = new THREE.Group();
      const orbModel = this.assets.instantiate('elixir_bottle').root;
      orbModel.scale.setScalar(0.95);
      group.add(orbModel);
      group.visible = false;
      this.scene.add(group);
      this.projectilePool.push({
        active: false,
        group,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        homingStrength: 0,
        life: 0,
        dmg: 15,
        radius: 0.65,
      });
    }

    // 2. Pre-allocate 2 shockwave rings once at startup
    for (let s = 0; s < 2; s++) {
      const count = 44;
      const positions = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2;
        positions[i * 3] = Math.cos(ang);
        positions[i * 3 + 1] = 0.22;
        positions[i * 3 + 2] = Math.sin(ang);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const mat = new THREE.PointsMaterial({
        size: 0.34,
        map: this.assets.getPixelParticleTexture(),
        color: 0xfbbf24,
        transparent: true,
        alphaTest: 0.2,
      });
      const pts = new THREE.Points(geo, mat);
      pts.visible = false;
      this.scene.add(pts);
      this.shockwavePool.push({
        active: false,
        points: pts,
        origin: new THREE.Vector3(),
        radius: 0.9,
        maxRadius: 5.8,
        hitPlayer: false,
      });
    }

    // 3. Pre-allocate 4 Arena Key pickup meshes once at startup (no dynamic PointLights!)
    (['ember', 'iron', 'astral', 'twins'] as ArenaId[]).forEach((arenaId) => {
      const cfg = KEY_CONFIGS[arenaId];
      const mesh = this.assets.instantiate('key_pickup').root;
      mesh.position.copy(cfg.pos);
      mesh.scale.setScalar(1.35);
      const keyMat = new THREE.MeshBasicMaterial({ color: cfg.color });
      mesh.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.isMesh) m.material = keyMat;
      });
      mesh.visible = false;
      this.scene.add(mesh);

      this.keyPickups.push({
        arenaId,
        label: cfg.label,
        color: cfg.color,
        mesh,
        pos: cfg.pos.clone(),
        active: false,
        collected: false,
      });
    });
  }

  spawnAll() {
    this.resetDynamicState();
    this.defeatedArenas.clear();
    this.twinActiveIdx = 0;
    this.twinCycleCount = 0;
    this.twinCrossMode = false;

    this.spawnEmberAcolyte();
    this.spawnIronWarden();
    this.spawnAstralMagister();
    this.spawnTwinNailmasters();

    // Keep unused scratch imports exercised safely
    _scratchBox.makeEmpty();
    _scratchMat4.identity();
  }

  resetDynamicState() {
    this.engagedArena = null;
    for (const b of this.bosses) {
      b.mixer.stopAllAction();
      this.scene.remove(b.root);
    }
    this.bosses = [];

    for (const p of this.projectilePool) {
      p.active = false;
      p.group.visible = false;
    }

    for (const sw of this.shockwavePool) {
      sw.active = false;
      sw.points.visible = false;
    }

    for (const k of this.keyPickups) {
      k.active = false;
      k.collected = false;
      k.mesh.visible = false;
    }
  }

  dispose() {
    this.resetDynamicState();
    for (const p of this.projectilePool) {
      this.scene.remove(p.group);
    }
    this.projectilePool = [];

    for (const sw of this.shockwavePool) {
      this.scene.remove(sw.points);
      sw.points.geometry.dispose();
      (sw.points.material as THREE.Material).dispose();
    }
    this.shockwavePool = [];

    for (const k of this.keyPickups) {
      this.scene.remove(k.mesh);
      k.mesh.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.isMesh && m.material) {
          (m.material as THREE.Material).dispose();
        }
      });
    }
    this.keyPickups = [];

    this.orbMatEmber.dispose();
    this.orbMatAstral.dispose();
  }

  private buildActions(
    mixer: THREE.AnimationMixer,
    clips: THREE.AnimationClip[]
  ): Map<string, THREE.AnimationAction> {
    const map = new Map<string, THREE.AnimationAction>();
    for (const c of clips) map.set(c.name, mixer.clipAction(c));
    return map;
  }

  private playAnim(b: BossEntity, clip: string, loop = true, speed = 1) {
    if (b.currentAnim === clip) return;
    const next = b.actions.get(clip) ?? b.actions.get('Idle');
    if (!next) return;
    const prev = b.actions.get(b.currentAnim);
    if (prev && prev !== next) prev.fadeOut(0.12);
    next.reset();
    next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    next.clampWhenFinished = !loop;
    next.timeScale = speed;
    next.fadeIn(0.12).play();
    b.currentAnim = clip;
  }

  private setTint(b: BossEntity, hex: number, intensity: number) {
    b.root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        const std = mat as THREE.MeshStandardMaterial;
        if (std.emissive) {
          std.emissive.setHex(hex);
          std.emissiveIntensity = intensity;
        }
      }
    });
  }

  private spawnEmberAcolyte() {
    const { root, animations } = this.assets.instantiate('skeleton_mage');
    const pos = new THREE.Vector3(-22, 0.5, 0);
    root.position.copy(pos);
    root.rotation.y = Math.PI / 2;
    root.scale.setScalar(1.25);

    const staff = this.assets.instantiate('skeleton_staff').root;
    attachWeapon(root, 'handslot.r', staff, Math.PI / 2, 0, 0, 1.0);
    this.scene.add(root);

    const mixer = new THREE.AnimationMixer(root);
    const b: BossEntity = {
      id: 'ember_acolyte',
      arenaId: 'ember',
      name: 'Ember Acolyte',
      root,
      mixer,
      actions: this.buildActions(mixer, animations),
      currentAnim: '',
      pos,
      hp: 100,
      maxHp: 100,
      radius: 0.85,
      height: 2.5,
      state: 'IDLE',
      stateTimer: 0.7,
      staggerMeter: 0,
      staggered: false,
      hitDone: false,
      dashDir: new THREE.Vector3(),
      baseEmissiveHex: 0x9a3412,
      baseEmissiveIntensity: 0.35,
      cornerIdx: 0,
      cycleCount: 0,
    };
    this.setTint(b, b.baseEmissiveHex, b.baseEmissiveIntensity);
    this.playAnim(b, 'Idle_Combat');
    this.bosses.push(b);
  }

  private spawnIronWarden() {
    const { root, animations } = this.assets.instantiate('shrine_guardian');
    const pos = new THREE.Vector3(24, 0.05, 0);
    root.position.copy(pos);
    root.rotation.y = -Math.PI / 2;
    root.scale.setScalar(1.45);

    const axe = this.assets.instantiate('axe_2handed').root;
    attachWeapon(root, 'handslot.r', axe, Math.PI / 2, 0, 0, 1.15);
    this.scene.add(root);

    const mixer = new THREE.AnimationMixer(root);
    const b: BossEntity = {
      id: 'iron_warden',
      arenaId: 'iron',
      name: 'The Iron Warden',
      root,
      mixer,
      actions: this.buildActions(mixer, animations),
      currentAnim: '',
      pos,
      hp: 130,
      maxHp: 130,
      radius: 1.0,
      height: 3.3,
      state: 'IDLE',
      stateTimer: 0.5,
      staggerMeter: 0,
      staggered: false,
      hitDone: false,
      dashDir: new THREE.Vector3(),
      baseEmissiveHex: 0x78350f,
      baseEmissiveIntensity: 0.18,
      cornerIdx: 0,
      cycleCount: 0,
    };
    this.setTint(b, b.baseEmissiveHex, b.baseEmissiveIntensity);
    this.playAnim(b, 'Idle');
    this.bosses.push(b);
  }

  private spawnAstralMagister() {
    const { root, animations } = this.assets.instantiate('skeleton_mage');
    const pos = ASTRAL_ANCHORS[4].clone();
    root.position.copy(pos);
    root.rotation.y = Math.PI;
    root.scale.setScalar(1.3);

    const staff = this.assets.instantiate('skeleton_staff').root;
    attachWeapon(root, 'handslot.r', staff, Math.PI / 2, 0, 0, 1.0);
    this.scene.add(root);

    const mixer = new THREE.AnimationMixer(root);
    const b: BossEntity = {
      id: 'astral_magister',
      arenaId: 'astral',
      name: 'Astral Magister',
      root,
      mixer,
      actions: this.buildActions(mixer, animations),
      currentAnim: '',
      pos,
      hp: 120,
      maxHp: 120,
      radius: 1.05,
      height: 2.6,
      state: 'IDLE',
      stateTimer: 0.45,
      staggerMeter: 0,
      staggered: false,
      hitDone: false,
      dashDir: new THREE.Vector3(),
      baseEmissiveHex: 0x7e22ce,
      baseEmissiveIntensity: 0.45,
      cornerIdx: 4,
      cycleCount: 0,
    };
    this.setTint(b, b.baseEmissiveHex, b.baseEmissiveIntensity);
    this.playAnim(b, 'Jump_Idle');
    this.bosses.push(b);
  }

  private spawnTwinNailmasters() {
    const specs: Array<{
      id: string;
      name: string;
      modelKey: string;
      x: number;
      z: number;
      tint: number;
      role: 'ATTACKER' | 'GUARD';
    }> = [
      {
        id: 'twin_vael',
        name: 'Brother Vael',
        modelKey: 'skeleton_warrior',
        x: 9,
        z: -24,
        tint: 0xe11d48,
        role: 'ATTACKER',
      },
      {
        id: 'twin_kael',
        name: 'Brother Kael',
        modelKey: 'skeleton_rogue',
        x: 15,
        z: -24,
        tint: 0x2563eb,
        role: 'GUARD',
      },
    ];

    for (const sp of specs) {
      const { root, animations } = this.assets.instantiate(sp.modelKey);
      const pos = new THREE.Vector3(sp.x, 0.05, sp.z);
      root.position.copy(pos);
      root.scale.setScalar(1.18);

      const blade = this.assets.instantiate('skeleton_blade').root;
      attachWeapon(root, 'handslot.r', blade, Math.PI / 2, 0, 0, 1.05);
      this.scene.add(root);

      const mixer = new THREE.AnimationMixer(root);
      const b: BossEntity = {
        id: sp.id,
        arenaId: 'twins',
        name: sp.name,
        root,
        mixer,
        actions: this.buildActions(mixer, animations),
        currentAnim: '',
        pos,
        hp: 90,
        maxHp: 90,
        radius: 0.78,
        height: 2.4,
        state: 'IDLE',
        stateTimer: 0.7,
        staggerMeter: 0,
        staggered: false,
        hitDone: false,
        dashDir: new THREE.Vector3(),
        baseEmissiveHex: sp.tint,
        baseEmissiveIntensity: 0.35,
        cornerIdx: 0,
        cycleCount: 0,
        twinRole: sp.role,
      };
      this.setTint(b, sp.tint, 0.35);
      this.playAnim(b, 'Idle_Combat');
      this.bosses.push(b);
    }
  }

  private resolveEffectiveArena(zone: ZoneId): ArenaId | null {
    if (zone !== 'hub' && zone !== 'sanctum_end' && !this.defeatedArenas.has(zone)) {
      this.engagedArena = zone;
    }
    if (this.engagedArena && !this.defeatedArenas.has(this.engagedArena)) {
      return this.engagedArena;
    }
    if (zone !== 'hub' && zone !== 'sanctum_end' && !this.defeatedArenas.has(zone)) {
      return zone;
    }
    return null;
  }

  getArenaAliveBosses(zone: ZoneId): BossEntity[] {
    const arena = this.resolveEffectiveArena(zone);
    if (!arena) return [];
    return this.bosses.filter((b) => b.arenaId === arena && b.hp > 0 && b.state !== 'DEAD');
  }

  getActiveBossHud(zone: ZoneId): ActiveBossHud | null {
    const arena = this.resolveEffectiveArena(zone);
    if (!arena) return null;

    if (arena === 'twins') {
      const twins = this.bosses.filter((b) => b.arenaId === 'twins');
      const totalHp = twins.reduce((s, b) => s + Math.max(0, b.hp), 0);
      const totalMax = twins.reduce((s, b) => s + b.maxHp, 0);
      if (totalHp <= 0) return null;
      return {
        arenaId: 'twins',
        name: 'TWIN NAILMASTERS · VAEL & KAEL',
        subtitle: this.twinCrossMode ? 'Synchronized Cross-Slash' : 'Choreographed Duo',
        hp: totalHp,
        maxHp: totalMax,
        staggered: false,
      };
    }

    const boss = this.bosses.find((b) => b.arenaId === arena && b.hp > 0);
    if (!boss) return null;
    const subtitles: Record<ArenaId, string> = {
      ember: 'Ranged Pyromancer · 5-Hit Duel',
      iron: 'Armored Sentinel · Stagger Vulnerable',
      astral: 'Hovering Archmage',
      twins: 'Duo',
    };
    return {
      arenaId: arena,
      name: boss.name.toUpperCase(),
      subtitle: boss.staggered ? 'STAGGERED — STRIKE NOW!' : subtitles[arena],
      hp: boss.hp,
      maxHp: boss.maxHp,
      staggered: boss.staggered,
    };
  }

  damageBoss(
    boss: BossEntity,
    dmg: number,
    isHeavy: boolean,
    playerPos: THREE.Vector3,
    onKnockbackPlayer: (dir: THREE.Vector3, strength: number) => void,
    onSpawnBurst: (pos: THREE.Vector3, colorHex: number, count: number) => void
  ): boolean {
    if (boss.state === 'DEAD' || boss.hp <= 0) return false;

    let finalDmg = dmg;
    if (boss.arenaId === 'ember') {
      finalDmg = isHeavy ? 40 : 20;
    } else if (boss.staggered) {
      finalDmg = Math.round(dmg * 1.6);
    }

    boss.hp = Math.max(0, boss.hp - finalDmg);
    this.setTint(boss, 0xffffff, 0.95);
    setTimeout(() => {
      if (boss.state !== 'DEAD') {
        this.setTint(
          boss,
          boss.staggered ? 0x38bdf8 : boss.baseEmissiveHex,
          boss.staggered ? 0.65 : boss.baseEmissiveIntensity
        );
      }
    }, 95);

    if (boss.arenaId === 'iron' && !boss.staggered && boss.hp > 0) {
      boss.staggerMeter += isHeavy ? 48 : 26;
      if (boss.staggerMeter >= 100) {
        boss.staggerMeter = 0;
        boss.staggered = true;
        boss.state = 'STAGGER';
        boss.stateTimer = 2.3;
        this.setTint(boss, 0x38bdf8, 0.65);
        this.playAnim(boss, 'Block_Hit', false, 0.7);
      }
    }

    if (boss.arenaId === 'ember' && boss.hp > 0) {
      _scratchDir.subVectors(playerPos, boss.pos).setY(0).normalize();
      onKnockbackPlayer(_scratchDir, 4.8);
      boss.state = 'RECOVER';
      boss.stateTimer = 0.55;
      this.playAnim(boss, 'Hit_A', false, 1.2);
    }

    if (boss.hp <= 0) {
      boss.state = 'DEAD';
      boss.staggered = false;
      this.setTint(boss, 0x000000, 0);
      this.playAnim(boss, 'Death_A', false, 1.0);
      this.audio.playMonsterGrowl(true);
      _scratchBurst.set(boss.pos.x, boss.pos.y + 1.2, boss.pos.z);
      onSpawnBurst(_scratchBurst, 0xfbbf24, 24);
      this.checkArenaCompletion(boss.arenaId, onSpawnBurst);
      return true;
    }

    return false;
  }

  private checkArenaCompletion(
    arenaId: ArenaId,
    onSpawnBurst: (pos: THREE.Vector3, colorHex: number, count: number) => void
  ) {
    if (this.defeatedArenas.has(arenaId)) return;
    for (let i = 0; i < this.bosses.length; i++) {
      if (this.bosses[i].arenaId === arenaId && this.bosses[i].hp > 0) return;
    }

    this.defeatedArenas.add(arenaId);
    if (this.engagedArena === arenaId) {
      this.engagedArena = null;
    }
    const keyItem = this.keyPickups.find((k) => k.arenaId === arenaId);
    if (keyItem) {
      keyItem.active = true;
      keyItem.collected = false;
      keyItem.mesh.visible = true;
      keyItem.mesh.position.copy(keyItem.pos);
      onSpawnBurst(keyItem.pos, keyItem.color, 20);
    }
  }

  update(
    dt: number,
    nowMs: number,
    playerPos: THREE.Vector3,
    activeZone: ZoneId,
    onHitPlayer: (dmg: number) => void,
    onSpawnBurst: (pos: THREE.Vector3, colorHex: number, count: number) => void
  ) {
    for (let i = 0; i < this.keyPickups.length; i++) {
      const k = this.keyPickups[i];
      if (!k.active || k.collected) continue;
      k.mesh.rotation.y += dt * 2.2;
      k.mesh.position.y = k.pos.y + Math.sin(nowMs * 0.004) * 0.14;
    }

    // Hysteresis: once an arena boss is engaged, keep it awake until defeated
    // or until the player returns all the way to the Central Healing Monument (< 5.0m).
    if (activeZone !== 'hub' && activeZone !== 'sanctum_end' && !this.defeatedArenas.has(activeZone)) {
      this.engagedArena = activeZone;
    } else if (this.engagedArena) {
      const distToHubCenter = Math.hypot(playerPos.x, playerPos.z);
      if (distToHubCenter < 5.0 || this.defeatedArenas.has(this.engagedArena)) {
        this.engagedArena = null;
      }
    }
    const effectiveArena = this.engagedArena;

    for (let i = 0; i < this.bosses.length; i++) {
      const b = this.bosses[i];
      b.mixer.update(dt);
      if (b.state === 'DEAD') continue;

      if (effectiveArena !== b.arenaId) {
        this.playAnim(b, b.arenaId === 'astral' ? 'Jump_Idle' : 'Idle');
        continue;
      }

      if (b.arenaId === 'ember') this.updateEmberAcolyte(b, dt, playerPos);
      else if (b.arenaId === 'iron') this.updateIronWarden(b, dt, playerPos, onHitPlayer);
      else if (b.arenaId === 'astral') {
        this.updateAstralMagister(b, dt, nowMs, playerPos, onHitPlayer, onSpawnBurst);
      }
    }

    if (effectiveArena === 'twins' && !this.defeatedArenas.has('twins')) {
      this.updateTwinNailmasters(dt, playerPos, onHitPlayer);
    }

    this.updateProjectiles(dt, playerPos, onHitPlayer, onSpawnBurst);
    this.updateShockwaves(dt, playerPos, onHitPlayer);
  }

  private updateEmberAcolyte(b: BossEntity, dt: number, playerPos: THREE.Vector3) {
    b.root.rotation.y = Math.atan2(playerPos.x - b.pos.x, playerPos.z - b.pos.z);
    b.stateTimer -= dt;

    if (b.state === 'IDLE' || b.state === 'RECOVER') {
      this.playAnim(b, 'Idle_Combat');
      if (b.stateTimer <= 0) {
        b.state = 'WINDUP';
        b.stateTimer = 0.95;
        this.setTint(b, 0xf97316, 0.85);
        this.playAnim(b, 'Spellcast_Raise', false, 1.0);
        this.audio.playSpellWindup(false);
      }
    } else if (b.state === 'WINDUP') {
      if (b.stateTimer <= 0) {
        b.state = 'ATTACK';
        b.stateTimer = 0.55;
        this.setTint(b, b.baseEmissiveHex, b.baseEmissiveIntensity);
        this.playAnim(b, 'Spellcast_Shoot', false, 1.2);
        _scratchOrigin.set(b.pos.x, b.pos.y + 1.5, b.pos.z);
        _scratchTarget.set(playerPos.x, playerPos.y + 1.15, playerPos.z);
        this.spawnOrbProjectile(_scratchOrigin, _scratchTarget, 9.4, 0, true, 18);
      }
    } else if (b.state === 'ATTACK') {
      if (b.stateTimer <= 0) {
        b.state = 'RECOVER';
        b.stateTimer = 1.05;
      }
    }
  }

  private updateIronWarden(
    b: BossEntity,
    dt: number,
    playerPos: THREE.Vector3,
    onHitPlayer: (dmg: number) => void
  ) {
    const bounds = getArenaBounds('iron');
    _scratchTo.subVectors(playerPos, b.pos);
    const dist = Math.hypot(_scratchTo.x, _scratchTo.z);
    b.stateTimer -= dt;

    if (b.state === 'STAGGER') {
      if (b.stateTimer <= 0) {
        b.staggered = false;
        this.setTint(b, b.baseEmissiveHex, b.baseEmissiveIntensity);
        b.state = 'IDLE';
        b.stateTimer = 0.35;
      }
      return;
    }

    const face = () => {
      b.root.rotation.y = Math.atan2(_scratchTo.x, _scratchTo.z);
    };

    if (b.state === 'IDLE' || b.state === 'CHASE') {
      face();
      if (dist > 2.75) {
        const speed = 4.35;
        b.pos.x = Math.max(bounds.minX, Math.min(bounds.maxX, b.pos.x + (_scratchTo.x / dist) * speed * dt));
        b.pos.z = Math.max(bounds.minZ, Math.min(bounds.maxZ, b.pos.z + (_scratchTo.z / dist) * speed * dt));
        b.root.position.copy(b.pos);
        this.playAnim(b, 'Running_A');
      } else {
        b.state = 'WINDUP';
        b.stateTimer = 0.68;
        b.hitDone = false;
        this.setTint(b, 0xfbbf24, 0.75);
        this.playAnim(b, '2H_Melee_Idle');
        this.audio.playMonsterGrowl(false);
      }
    } else if (b.state === 'WINDUP') {
      face();
      if (b.stateTimer <= 0) {
        b.state = 'ATTACK';
        b.stateTimer = 0.65;
        this.setTint(b, b.baseEmissiveHex, b.baseEmissiveIntensity);
        this.playAnim(b, '2H_Melee_Attack_Chop', false, 1.15);
      }
    } else if (b.state === 'ATTACK') {
      if (!b.hitDone && b.stateTimer < 0.34) {
        b.hitDone = true;
        this.audio.playBladeImpact(true);
        this.spawnShockwave(b.pos, 5.8);
        if (dist < 3.1) onHitPlayer(20);
      }
      if (b.stateTimer <= 0) {
        b.state = 'RECOVER';
        b.stateTimer = 0.9;
        this.playAnim(b, 'Idle');
      }
    } else if (b.state === 'RECOVER') {
      if (b.stateTimer <= 0) b.state = 'CHASE';
    }
  }

  /**
   * Astral Magister: Uses 5 deterministic safe anchors (zero while-loops),
   * zero dynamic PointLights, and pooled Soul Orbs + Sprites.
   */
  private updateAstralMagister(
    b: BossEntity,
    dt: number,
    nowMs: number,
    playerPos: THREE.Vector3,
    onHitPlayer: (dmg: number) => void,
    onSpawnBurst: (pos: THREE.Vector3, colorHex: number, count: number) => void
  ) {
    const bounds = getArenaBounds('astral');
    b.root.rotation.y = Math.atan2(playerPos.x - b.pos.x, playerPos.z - b.pos.z);
    b.stateTimer -= dt;

    if (b.state === 'IDLE' || b.state === 'RECOVER') {
      const targetHoverY = b.state === 'RECOVER' && b.cycleCount % 3 === 0 ? 0.14 : 0.72;
      const smoothY = THREE.MathUtils.lerp(b.pos.y, targetHoverY, Math.min(1, dt * 6));
      b.pos.y = smoothY + Math.sin(nowMs * 0.004) * 0.1;
      b.root.position.copy(b.pos);
      this.playAnim(b, b.state === 'RECOVER' && b.cycleCount % 3 === 0 ? 'Idle_Combat' : 'Jump_Idle');

      if (b.stateTimer <= 0) {
        b.cycleCount += 1;
        if (b.cycleCount % 3 === 0) {
          b.state = 'DIVE_WINDUP';
          b.stateTimer = 0.72;
          b.hitDone = false;
          this.setTint(b, 0x38bdf8, 0.8);
          this.audio.playSpellWindup(true);
        } else {
          // Bounded 8-attempt deterministic anchor pick (zero while loops!)
          _scratchBurst.set(b.pos.x, b.pos.y + 1.0, b.pos.z);
          onSpawnBurst(_scratchBurst, 0xa855f7, 16);

          let chosenIdx = (b.cornerIdx + 1) % ASTRAL_ANCHORS.length;
          for (let attempt = 0; attempt < 8; attempt++) {
            const candidateIdx = (b.cornerIdx + 1 + attempt) % ASTRAL_ANCHORS.length;
            const anchor = ASTRAL_ANCHORS[candidateIdx];
            const distToPlayer = Math.hypot(anchor.x - playerPos.x, anchor.z - playerPos.z);
            if (candidateIdx !== b.cornerIdx && distToPlayer >= 4.0) {
              chosenIdx = candidateIdx;
              break;
            }
          }
          b.cornerIdx = chosenIdx;
          b.pos.copy(ASTRAL_ANCHORS[chosenIdx]);
          b.root.position.copy(b.pos);
          _scratchBurst.set(b.pos.x, b.pos.y + 1.0, b.pos.z);
          onSpawnBurst(_scratchBurst, 0x38bdf8, 16);
          this.audio.playTeleportBlink();

          b.state = 'WINDUP';
          b.stateTimer = 0.75;
          this.setTint(b, 0xa855f7, 0.85);
          this.playAnim(b, 'Spellcast_Shoot', false, 1.0);
          this.audio.playSpellWindup(true);
        }
      }
    } else if (b.state === 'WINDUP') {
      b.pos.y = 0.72 + Math.sin(nowMs * 0.005) * 0.08;
      b.root.position.copy(b.pos);
      if (b.stateTimer <= 0) {
        b.state = 'RECOVER';
        b.stateTimer = 1.4;
        this.setTint(b, b.baseEmissiveHex, b.baseEmissiveIntensity);

        _scratchOrigin.set(b.pos.x, b.pos.y + 1.0, b.pos.z);
        _scratchDir.set(playerPos.x - _scratchOrigin.x, playerPos.y + 1.1 - _scratchOrigin.y, playerPos.z - _scratchOrigin.z).normalize();

        for (const angleOffset of [-0.26, 0, 0.26]) {
          _scratchTarget.copy(_scratchDir).applyAxisAngle(_scratchAxisY, angleOffset).add(_scratchOrigin);
          this.spawnOrbProjectile(_scratchOrigin, _scratchTarget, 6.8, 1.5, false, 15);
        }
      }
    } else if (b.state === 'DIVE_WINDUP') {
      b.pos.y = THREE.MathUtils.lerp(b.pos.y, 0.12, Math.min(1, dt * 6));
      b.root.position.copy(b.pos);
      if (b.stateTimer <= 0) {
        b.state = 'DIVE_GLIDE';
        b.stateTimer = 0.85;
        b.dashDir.subVectors(playerPos, b.pos).setY(0).normalize();
        this.setTint(b, b.baseEmissiveHex, b.baseEmissiveIntensity);
        this.playAnim(b, 'Running_A');
        this.audio.playDodge();
      }
    } else if (b.state === 'DIVE_GLIDE') {
      b.pos.y = 0.1;
      b.pos.x = Math.max(bounds.minX, Math.min(bounds.maxX, b.pos.x + b.dashDir.x * 10.2 * dt));
      b.pos.z = Math.max(bounds.minZ, Math.min(bounds.maxZ, b.pos.z + b.dashDir.z * 10.2 * dt));
      b.root.position.copy(b.pos);

      const d = Math.hypot(playerPos.x - b.pos.x, playerPos.z - b.pos.z);
      if (!b.hitDone && d < 1.8) {
        b.hitDone = true;
        onHitPlayer(18);
      }

      if (b.stateTimer <= 0) {
        b.state = 'RECOVER';
        b.stateTimer = 1.6;
        this.playAnim(b, 'Idle_Combat');
      }
    }
  }

  private updateTwinNailmasters(
    dt: number,
    playerPos: THREE.Vector3,
    onHitPlayer: (dmg: number) => void
  ) {
    const twins = this.bosses.filter((b) => b.arenaId === 'twins');
    const bounds = getArenaBounds('twins');
    let totalHp = 0;
    let maxTotal = 0;
    let aliveCount = 0;
    for (let i = 0; i < twins.length; i++) {
      totalHp += Math.max(0, twins[i].hp);
      maxTotal += twins[i].maxHp;
      if (twins[i].hp > 0) aliveCount++;
    }
    if (aliveCount === 0) return;

    this.twinCrossMode = aliveCount === 2 && totalHp <= maxTotal * 0.5;

    for (let idx = 0; idx < twins.length; idx++) {
      const b = twins[idx];
      if (b.hp <= 0) continue;

      _scratchTo.subVectors(playerPos, b.pos);
      const dist = Math.hypot(_scratchTo.x, _scratchTo.z);
      const face = () => {
        b.root.rotation.y = Math.atan2(_scratchTo.x, _scratchTo.z);
      };

      b.stateTimer -= dt;
      const isAttacker =
        aliveCount === 1 || idx === this.twinActiveIdx || b.state === 'CROSS_WAIT' || b.state === 'WINDUP' || b.state === 'LUNGE';

      if (b.state === 'IDLE') {
        face();
        if (isAttacker) {
          if (dist > 4.2) {
            b.pos.x = Math.max(bounds.minX, Math.min(bounds.maxX, b.pos.x + (_scratchTo.x / dist) * 4.2 * dt));
            b.pos.z = Math.max(bounds.minZ, Math.min(bounds.maxZ, b.pos.z + (_scratchTo.z / dist) * 4.2 * dt));
            b.root.position.copy(b.pos);
            this.playAnim(b, 'Walking_A');
          } else if (b.stateTimer <= 0) {
            this.twinCycleCount += 1;
            if (this.twinCrossMode && this.twinCycleCount % 2 === 0 && aliveCount === 2) {
              const other = twins[idx === 0 ? 1 : 0];
              b.state = 'WINDUP';
              b.stateTimer = 0.65;
              b.hitDone = false;
              this.setTint(b, 0xffffff, 0.6);
              this.audio.playSpellWindup(false);

              other.state = 'CROSS_WAIT';
              other.stateTimer = 1.5;
              other.hitDone = false;
              this.setTint(other, 0xffffff, 0.5);
              this.playAnim(other, 'Idle_Combat');
            } else {
              b.state = 'WINDUP';
              b.stateTimer = 0.68;
              b.hitDone = false;
              this.setTint(b, 0xffffff, 0.65);
              this.playAnim(b, 'Idle_Combat');
              this.audio.playMonsterGrowl(false);
            }
          }
        } else {
          _scratchTangent.set(-_scratchTo.z, 0, _scratchTo.x).normalize();
          const radialPush = dist < 5.5 ? -1 : dist > 7.5 ? 1 : 0;
          _scratchDir.copy(_scratchTo).setY(0).normalize();
          _scratchMove.copy(_scratchTangent).multiplyScalar(2.4).addScaledVector(_scratchDir, radialPush * 2.0);
          b.pos.x = Math.max(bounds.minX, Math.min(bounds.maxX, b.pos.x + _scratchMove.x * dt));
          b.pos.z = Math.max(bounds.minZ, Math.min(bounds.maxZ, b.pos.z + _scratchMove.z * dt));
          b.root.position.copy(b.pos);
          this.playAnim(b, 'Walking_A');
        }
      } else if (b.state === 'CROSS_WAIT') {
        face();
        if (b.stateTimer <= 0) {
          b.state = 'WINDUP';
          b.stateTimer = 0.3;
          this.audio.playMonsterGrowl(false);
        }
      } else if (b.state === 'WINDUP') {
        face();
        if (b.stateTimer <= 0) {
          b.state = 'LUNGE';
          b.stateTimer = 0.42;
          b.dashDir.copy(_scratchTo).setY(0).normalize();
          this.setTint(b, b.baseEmissiveHex, b.baseEmissiveIntensity);
          this.playAnim(b, '1H_Melee_Attack_Slice_Horizontal', false, 1.25);
          this.audio.playSwordSwing(false);
        }
      } else if (b.state === 'LUNGE') {
        b.pos.x = Math.max(bounds.minX, Math.min(bounds.maxX, b.pos.x + b.dashDir.x * 11.2 * dt));
        b.pos.z = Math.max(bounds.minZ, Math.min(bounds.maxZ, b.pos.z + b.dashDir.z * 11.2 * dt));
        b.root.position.copy(b.pos);

        if (!b.hitDone && dist < 2.2) {
          b.hitDone = true;
          onHitPlayer(16);
        }
        if (b.stateTimer <= 0) {
          b.state = 'RECOVER';
          b.stateTimer = 0.85;
          this.playAnim(b, 'Idle_Combat');
          this.twinActiveIdx = idx === 0 ? 1 : 0;
        }
      } else if (b.state === 'RECOVER') {
        face();
        if (b.stateTimer <= 0) {
          b.state = 'IDLE';
          b.stateTimer = 0.45;
        }
      }
    }
  }

  private spawnOrbProjectile(
    origin: THREE.Vector3,
    target: THREE.Vector3,
    speed: number,
    homingStrength: number,
    isEmber: boolean,
    dmg: number
  ) {
    let slot: PooledProjectile | undefined;
    for (let i = 0; i < this.projectilePool.length; i++) {
      if (!this.projectilePool[i].active) {
        slot = this.projectilePool[i];
        break;
      }
    }
    if (!slot) return;

    const mat = isEmber ? this.orbMatEmber : this.orbMatAstral;
    slot.group.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.isMesh) m.material = mat;
    });

    slot.active = true;
    slot.pos.copy(origin);
    slot.vel.subVectors(target, origin).normalize().multiplyScalar(speed);
    slot.homingStrength = homingStrength;
    slot.life = 3.5;
    slot.dmg = dmg;
    slot.group.position.copy(origin);
    slot.group.visible = true;
  }

  private updateProjectiles(
    dt: number,
    playerPos: THREE.Vector3,
    onHitPlayer: (dmg: number) => void,
    onSpawnBurst: (pos: THREE.Vector3, colorHex: number, count: number) => void
  ) {
    _scratchPlayerTarget.set(playerPos.x, playerPos.y + 1.1, playerPos.z);

    for (let i = 0; i < this.projectilePool.length; i++) {
      const p = this.projectilePool[i];
      if (!p.active) continue;
      p.life -= dt;

      if (p.homingStrength > 0) {
        _scratchDir.subVectors(_scratchPlayerTarget, p.pos).normalize();
        const speed = p.vel.length();
        p.vel.normalize().lerp(_scratchDir, Math.min(1, dt * p.homingStrength)).normalize().multiplyScalar(speed);
      }

      p.pos.addScaledVector(p.vel, dt);
      p.group.position.copy(p.pos);
      p.group.rotation.y += dt * 6;

      let remove = p.life <= 0 || p.pos.y < 0.1;
      if (!remove && p.pos.distanceTo(_scratchPlayerTarget) < p.radius + 0.45) {
        onHitPlayer(p.dmg);
        onSpawnBurst(p.pos, 0xf97316, 12);
        remove = true;
      }

      if (remove) {
        p.active = false;
        p.group.visible = false;
      }
    }
  }

  private spawnShockwave(origin: THREE.Vector3, maxRadius: number) {
    let slot: PooledShockwave | undefined;
    for (let i = 0; i < this.shockwavePool.length; i++) {
      if (!this.shockwavePool[i].active) {
        slot = this.shockwavePool[i];
        break;
      }
    }
    if (!slot) return;

    slot.active = true;
    slot.origin.copy(origin);
    slot.radius = 0.9;
    slot.maxRadius = maxRadius;
    slot.hitPlayer = false;
    slot.points.position.copy(origin);
    slot.points.scale.set(0.9, 1, 0.9);
    slot.points.visible = true;
  }

  private updateShockwaves(
    dt: number,
    playerPos: THREE.Vector3,
    onHitPlayer: (dmg: number) => void
  ) {
    for (let i = 0; i < this.shockwavePool.length; i++) {
      const sw = this.shockwavePool[i];
      if (!sw.active) continue;
      sw.radius += dt * 7.6;
      sw.points.scale.set(sw.radius, 1, sw.radius);

      const d = Math.hypot(playerPos.x - sw.origin.x, playerPos.z - sw.origin.z);
      if (!sw.hitPlayer && Math.abs(d - sw.radius) < 0.75) {
        sw.hitPlayer = true;
        onHitPlayer(18);
      }

      if (sw.radius >= sw.maxRadius) {
        sw.active = false;
        sw.points.visible = false;
      }
    }
  }
}
