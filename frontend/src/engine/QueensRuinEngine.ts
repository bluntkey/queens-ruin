import * as THREE from 'three';
import { VisionPipeline } from '../ai/VisionPipeline';
import { DungeonAudio } from '../audio/DungeonAudio';
import {
  ArenaId,
  ControlMode,
  DungeonHudState,
  EngineMode,
  GamePhase,
  GestureSubMode,
  KeyInventoryState,
  ZoneId,
} from '../types/game';
import {
  buildHubAndArenas,
  getZoneAtPos,
  HubSanctumWorld,
  updateNearestTorchPool,
} from '../world/RuinsWorld';
import { AssetBank } from './AssetBank';
import { ArenaBossManager } from './EnemySystem';

interface PooledParticle {
  active: boolean;
  sprite: THREE.Sprite;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

export interface EngineCallbacks {
  audio: DungeonAudio;
  vision: VisionPipeline;
  onHudUpdate: (hud: DungeonHudState) => void;
  onPhaseChange: (phase: GamePhase) => void;
  onFpsUpdate: (fps: number) => void;
}

const PITCH_LIMIT = (75 * Math.PI) / 180;
const ACC_PITCH_MIN = -0.55;
const ACC_PITCH_MAX = 0.45;
const LOCK_PITCH_LIMIT = 0.15;

// Module-level pre-allocated scratch math objects (zero per-frame heap allocations)
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _wish = new THREE.Vector3();
const _move = new THREE.Vector3();
const _toTarget = new THREE.Vector3();
const _burstPos = new THREE.Vector3();
const _scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _scratchBox = new THREE.Box3();
const _scratchMat4 = new THREE.Matrix4();

export class QueensRuinEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private assets: AssetBank;
  private world!: HubSanctumWorld;
  private bossMgr!: ArenaBossManager;
  private callbacks: EngineCallbacks;

  // Viewmodel: Holy Sword "Endu"
  private swordPivot = new THREE.Group();
  private swordMesh: THREE.Group | null = null;
  private swordGlowLight = new THREE.PointLight(0x38bdf8, 0.35, 5.0);

  // Player state
  private phase: GamePhase = 'title';
  private controlMode: ControlMode = 'keyboard';
  private gestureSubMode: GestureSubMode = 'head';
  private engineMode: EngineMode = 'browser';
  private autoInteractAssist = true;
  private lastAutoInteractAt = 0;
  private playerPos = new THREE.Vector3(0, 0.05, 4.2);
  private yaw = 0;
  private pitch = 0;
  private hp = 100;
  private readonly maxHp = 100;
  private stamina = 100;
  private readonly maxStamina = 100;
  private keysCollected: KeyInventoryState = {
    ember: false,
    iron: false,
    astral: false,
    twins: false,
    count: 0,
  };

  // Smoothed Accessibility Vision Axes (lerped at 60 FPS from 22Hz vision thread)
  private smoothVisFwd = 0;
  private smoothVisStrafe = 0;
  private smoothVisYaw = 0;
  private smoothVisPitch = 0;
  private visChargePct = 0;
  private visLeftBadge = 'NO HAND';
  private visRightBadge = 'NO HAND';

  // Boss Target Lock-On (Accessibility Mode)
  private bossLockActive = false;
  private bossLockManualOffZone: ZoneId | null = null;
  private bossLockTargetIdx = 0;
  private lastZoneId: ZoneId = 'hub';
  private lockedBossName: string | null = null;

  // 80-Sprite Particle Pool + 4 shared SpriteMaterials
  private particlePool: PooledParticle[] = [];
  private particleMats: Record<'amber' | 'cyan' | 'crimson' | 'violet', THREE.SpriteMaterial> | null = null;

  // Combat & Dodge
  private swingTimer = 0;
  private swingDuration = 0.28;
  private swingIsHeavy = false;
  private swingHitEvaluated = false;
  private slashHoldSec = 0;
  private dodgeTimer = 0;
  private dodgeCooldown = 0;
  private dodgeDir = new THREE.Vector3();
  private invulnTimer = 0;

  // Juice & Banners
  private hitStopMs = 0;
  private shakeTime = 0;
  private walkBobPhase = 0;
  private statusBanner: string | null = null;
  private statusBannerTimer = 0;

  // Input state
  private keys = new Set<string>();
  private prevKeys = new Set<string>();
  private pointerLocked = false;
  private leftMouseDown = false;
  private leftMouseJustPressed = false;
  private rightMouseJustPressed = false;

  private rafId = 0;
  private lastTime = performance.now();
  private fpsFrames = 0;
  private fpsClock = performance.now();
  private hudSyncTimer = 0;
  private disposed = false;

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.assets = new AssetBank();

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(640, 360, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'ps1-canvas';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x04060d);
    this.scene.fog = new THREE.FogExp2(0x04060d, 0.058);

    this.camera = new THREE.PerspectiveCamera(68, 640 / 360, 0.1, 65);
    this.scene.add(this.camera);

    const hemi = new THREE.HemisphereLight(0x38bdf8, 0x0f172a, 0.52);
    this.scene.add(hemi);

    const playerLantern = new THREE.PointLight(0x93c5fd, 1.5, 11.5, 1.5);
    this.camera.add(playerLantern);

    this.bindInputs();
  }

  async init(onProgress?: (pct: number, label: string) => void): Promise<void> {
    await this.assets.loadAll(onProgress);
    if (this.disposed) return;

    this.world = buildHubAndArenas(this.scene, this.assets);
    this.bossMgr = new ArenaBossManager(this.scene, this.assets, this.callbacks.audio);
    this.bossMgr.spawnAll();
    this.initParticlePool();

    const { root: sword } = this.assets.instantiate('sword_endu');
    sword.scale.setScalar(0.55);
    sword.rotation.set(-0.55, -0.35, 0.15);
    this.swordMesh = sword;
    this.swordPivot.position.set(0.42, -0.45, -0.68);
    this.swordPivot.add(sword);
    this.swordPivot.add(this.swordGlowLight);
    this.camera.add(this.swordPivot);

    _scratchBox.makeEmpty();
    _scratchMat4.identity();

    this.syncCamera();
    this.emitHud(null);
  }

  private initParticlePool() {
    const tex = this.assets.getPixelParticleTexture();
    this.particleMats = {
      amber: new THREE.SpriteMaterial({ map: tex, color: 0xfbbf24, transparent: true }),
      cyan: new THREE.SpriteMaterial({ map: tex, color: 0x38bdf8, transparent: true }),
      crimson: new THREE.SpriteMaterial({ map: tex, color: 0xf43f5e, transparent: true }),
      violet: new THREE.SpriteMaterial({ map: tex, color: 0xc084fc, transparent: true }),
    };

    for (let i = 0; i < 80; i++) {
      const sprite = new THREE.Sprite(this.particleMats.cyan);
      sprite.scale.setScalar(0.2);
      sprite.visible = false;
      this.scene.add(sprite);
      this.particlePool.push({
        active: false,
        sprite,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.55,
      });
    }
  }

  setModeConfig(
    controlMode: ControlMode,
    gestureSubMode: GestureSubMode,
    engineMode: EngineMode,
    autoInteractAssist = this.autoInteractAssist
  ) {
    this.controlMode = controlMode;
    this.gestureSubMode = gestureSubMode;
    this.engineMode = engineMode;
    this.autoInteractAssist = autoInteractAssist;
    if (controlMode === 'keyboard') {
      this.smoothVisFwd = 0;
      this.smoothVisStrafe = 0;
      this.smoothVisYaw = 0;
      this.smoothVisPitch = 0;
      this.visChargePct = 0;
      this.visLeftBadge = 'NO HAND';
      this.visRightBadge = 'NO HAND';
      this.bossLockActive = false;
      this.bossLockManualOffZone = null;
      this.lockedBossName = null;
    }
    this.emitHud(this.getTargetedInteractable()?.prompt ?? null);
  }

  private bindInputs() {
    const onKeyDown = (e: KeyboardEvent) => {
      this.keys.add(e.code);
      if (e.code === 'Escape' && (this.phase === 'playing' || this.phase === 'paused')) {
        this.setPhase(this.phase === 'playing' ? 'paused' : 'playing');
      }
    };
    const onKeyUp = (e: KeyboardEvent) => this.keys.delete(e.code);

    const onMouseMove = (e: MouseEvent) => {
      if (this.phase !== 'playing' || !this.pointerLocked) return;
      this.yaw -= e.movementX * 0.0024;
      const minP = this.controlMode === 'accessibility' ? ACC_PITCH_MIN : -PITCH_LIMIT;
      const maxP = this.controlMode === 'accessibility' ? ACC_PITCH_MAX : PITCH_LIMIT;
      this.pitch = Math.max(minP, Math.min(maxP, this.pitch - e.movementY * 0.0021));
    };

    const onMouseDown = (e: MouseEvent) => {
      if (this.phase !== 'playing') return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest('button, .telem-drawer, .keymap-badge-panel')) return;

      if (!this.pointerLocked && this.renderer.domElement.requestPointerLock) {
        try {
          void Promise.resolve(this.renderer.domElement.requestPointerLock()).catch(() => {});
        } catch {
          // ignore if refused
        }
      }

      if (e.button === 0) {
        this.leftMouseDown = true;
        this.leftMouseJustPressed = true;
      } else if (e.button === 2) {
        this.rightMouseJustPressed = true;
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 0) this.leftMouseDown = false;
    };

    const onContextMenu = (e: MouseEvent) => {
      if (this.phase === 'playing') e.preventDefault();
    };

    const onPointerLockChange = () => {
      this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
      this.emitHud(this.getTargetedInteractable()?.prompt ?? null);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('pointerlockchange', onPointerLockChange);

    this.cleanupListeners = () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
    };
  }

  private cleanupListeners: () => void = () => {};

  setPhase(next: GamePhase) {
    if (next === 'playing' && this.hp <= 0) {
      next = 'defeat';
    }
    this.phase = next;
    this.callbacks.onPhaseChange(next);
    if (next !== 'playing' && document.pointerLockElement) {
      document.exitPointerLock();
    }
    this.emitHud(null);
  }

  startNewGame() {
    this.callbacks.audio.startCryptAmbience();
    this.hp = this.maxHp;
    this.stamina = this.maxStamina;
    this.playerPos.set(0, 0.05, 4.2);
    this.yaw = 0;
    this.pitch = 0;
    this.swingTimer = 0;
    this.slashHoldSec = 0;
    this.dodgeTimer = 0;
    this.dodgeCooldown = 0;
    this.invulnTimer = 0;
    this.bossLockActive = false;
    this.bossLockManualOffZone = null;
    this.bossLockTargetIdx = 0;
    this.lastZoneId = 'hub';
    this.lockedBossName = null;

    this.keysCollected = { ember: false, iron: false, astral: false, twins: false, count: 0 };
    for (const c of this.world.gateCrystals) {
      c.orb.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.isMesh) (m.material as THREE.MeshBasicMaterial).color.setHex(0x334155);
      });
    }
    this.world.gateGlowLight.intensity = 0.3;
    this.world.gateOpen = false;
    this.world.gateOpenProgress = 0;
    this.world.gateSlideY = 0;
    this.world.gateDoorMesh.position.y = 0;

    for (const u of this.world.urns) {
      u.broken = false;
      u.mesh.visible = true;
    }

    for (const p of this.particlePool) {
      p.active = false;
      p.sprite.visible = false;
    }

    this.bossMgr.spawnAll();
    this.showBanner('CENTRAL COURTYARD · CLAIM THE 4 ARENA KEYS');
    this.setPhase('playing');
  }

  reviveAtHub() {
    this.hp = this.maxHp;
    this.stamina = this.maxStamina;
    this.playerPos.set(0, 0.05, 4.2);
    this.yaw = 0;
    this.pitch = 0;
    this.invulnTimer = 1.0;
    this.showBanner('RESTORED AT CRYSTAL MONUMENT');
    this.setPhase('playing');
  }

  private showBanner(msg: string) {
    this.statusBanner = msg;
    this.statusBannerTimer = 2.8;
  }

  startLoop() {
    const loop = (now: number) => {
      if (this.disposed) return;
      const dtMs = Math.min(50, Math.max(1, now - this.lastTime));
      const dt = dtMs / 1000;
      this.lastTime = now;

      this.fpsFrames += 1;
      if (now - this.fpsClock >= 500) {
        const fps = Math.round((this.fpsFrames * 1000) / (now - this.fpsClock));
        this.callbacks.onFpsUpdate(fps);
        this.fpsFrames = 0;
        this.fpsClock = now;
      }

      if (this.world) {
        this.animateEnvironment(dt, now);
        updateNearestTorchPool(this.world, this.playerPos, now);
      }

      if (this.phase === 'title' && this.world) {
        this.camera.position.set(Math.sin(now * 0.00025) * 2.2, 1.9, 5.2);
        this.camera.lookAt(0, 1.5, -6);
        this.swordPivot.visible = false;
      } else if (this.phase === 'playing' && this.world) {
        this.swordPivot.visible = true;
        if (this.hitStopMs > 0) {
          this.hitStopMs -= dtMs;
        } else {
          this.stepSimulation(dt, now);
        }
      }

      this.renderer.render(this.scene, this.camera);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  private animateEnvironment(dt: number, nowMs: number) {
    this.world.crystalOrb.rotation.y += dt * 1.4;
    this.world.crystalOrb.position.y = 2.0 + Math.sin(nowMs * 0.003) * 0.08;
    this.world.victoryOrb.rotation.y += dt * 2.0;

    if (this.world.gateOpen && this.world.gateOpenProgress < 1) {
      this.world.gateOpenProgress = Math.min(1, this.world.gateOpenProgress + dt);
      const ease = 1 - Math.pow(1 - this.world.gateOpenProgress, 2);
      this.world.gateSlideY = ease * 4.3;
      this.world.gateDoorMesh.position.y = this.world.gateSlideY;
    }
  }

  private justPressed(code: string): boolean {
    return this.keys.has(code) && !this.prevKeys.has(code);
  }

  private stepSimulation(dt: number, nowMs: number) {
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.dodgeCooldown > 0) this.dodgeCooldown = Math.max(0, this.dodgeCooldown - dt);
    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - dt);
    if (this.statusBannerTimer > 0) {
      this.statusBannerTimer -= dt;
      if (this.statusBannerTimer <= 0) this.statusBanner = null;
    }

    let visNormalSlash = false;
    let visHeavyHold = false;
    let visDodge = false;
    let visInteract = false;
    let visToggleLock = false;
    let visRecenter = false;

    if (this.controlMode === 'accessibility') {
      const snap = this.callbacks.vision.consumeForGameLoop();
      const baseSmooth = this.gestureSubMode === 'head' ? 0.28 : 0.22;
      const lerpAmt = Math.min(1, baseSmooth * (dt * 60));
      this.smoothVisFwd = THREE.MathUtils.lerp(this.smoothVisFwd, snap.moveForward, lerpAmt);
      this.smoothVisStrafe = THREE.MathUtils.lerp(this.smoothVisStrafe, snap.moveStrafe, lerpAmt);
      this.smoothVisYaw = THREE.MathUtils.lerp(this.smoothVisYaw, snap.turnYaw, lerpAmt);
      this.smoothVisPitch = THREE.MathUtils.lerp(this.smoothVisPitch, snap.turnPitch, lerpAmt);
      this.visChargePct = snap.slashCharging ? snap.slashChargePct : 0;
      this.visLeftBadge = snap.leftBadge;
      this.visRightBadge = snap.rightBadge;
      visNormalSlash = snap.normalSlash;
      visHeavyHold = snap.heavyHold;
      visDodge = snap.dodge;
      visInteract = snap.interact;
      visToggleLock = snap.toggleLockOn;
      visRecenter = snap.recenterView;
    } else {
      this.visChargePct = 0;
      this.visLeftBadge = 'NO HAND';
      this.visRightBadge = 'NO HAND';
    }

    const zone = getZoneAtPos(this.playerPos.x, this.playerPos.z);
    const aliveInZone = this.bossMgr.getArenaAliveBosses(zone.id);
    const activeArenaZone: ZoneId = aliveInZone[0]?.arenaId ?? zone.id;

    // Boss Target Lock-On (Auto-engages in arenas during Accessibility Mode; Left Pinch toggles/switches)
    if (this.controlMode === 'accessibility' && aliveInZone.length > 0) {
      if (this.lastZoneId !== activeArenaZone) {
        this.bossLockManualOffZone = null;
        this.bossLockTargetIdx = 0;
        this.bossLockActive = true;
      }

      if (visToggleLock) {
        if (aliveInZone.length > 1) {
          if (!this.bossLockActive) {
            this.bossLockActive = true;
            this.bossLockTargetIdx = 0;
            this.bossLockManualOffZone = null;
          } else if (this.bossLockTargetIdx + 1 < aliveInZone.length) {
            this.bossLockTargetIdx += 1;
          } else {
            this.bossLockActive = false;
            this.bossLockManualOffZone = activeArenaZone;
          }
        } else {
          this.bossLockActive = !this.bossLockActive;
          this.bossLockManualOffZone = this.bossLockActive ? null : activeArenaZone;
        }
      } else if (this.bossLockManualOffZone !== activeArenaZone && !this.bossLockActive) {
        this.bossLockActive = true;
      }
    } else {
      this.bossLockActive = false;
      if (aliveInZone.length === 0) {
        this.bossLockManualOffZone = null;
      }
    }
    this.lastZoneId = activeArenaZone;

    // 1. Camera Look, Boss Target Lock-On & Accessibility Horizon Safety
    const keyTurn = (this.keys.has('KeyK') ? 1 : 0) - (this.keys.has('Semicolon') ? 1 : 0);
    const keyPitch = (this.keys.has('KeyO') ? 1 : 0) - (this.keys.has('KeyL') ? 1 : 0);

    if (
      this.justPressed('KeyC') ||
      (this.controlMode === 'accessibility' &&
        visRecenter &&
        aliveInZone.length === 0 &&
        Math.abs(this.pitch) > 0.03)
    ) {
      this.pitch = 0;
      this.smoothVisPitch = 0;
      this.showBanner('VIEW RE-CENTERED');
    }

    if (
      this.controlMode === 'accessibility' &&
      this.bossLockActive &&
      aliveInZone.length > 0 &&
      keyTurn === 0 &&
      keyPitch === 0
    ) {
      const target = aliveInZone[this.bossLockTargetIdx % aliveInZone.length];
      this.lockedBossName = target.name.toUpperCase();
      const dx = target.pos.x - this.playerPos.x;
      const dz = target.pos.z - this.playerPos.z;
      const targetYaw = Math.atan2(-dx, -dz);
      const dyaw = Math.atan2(Math.sin(targetYaw - this.yaw), Math.cos(targetYaw - this.yaw));
      this.yaw += dyaw * Math.min(1, dt * 8.5);

      const horizDist = Math.max(0.5, Math.hypot(dx, dz));
      const targetPitch = Math.max(
        -LOCK_PITCH_LIMIT,
        Math.min(LOCK_PITCH_LIMIT, Math.atan2(target.pos.y + 1.15 - (this.playerPos.y + 1.62), horizDist))
      );
      this.pitch = THREE.MathUtils.lerp(this.pitch, targetPitch, Math.min(1, dt * 7.5));
      this.pitch = Math.max(ACC_PITCH_MIN, Math.min(ACC_PITCH_MAX, this.pitch));
    } else if (this.controlMode === 'accessibility') {
      this.lockedBossName = null;
      const totalYawInput = keyTurn !== 0 ? keyTurn : this.smoothVisYaw;
      const totalPitchInput = keyPitch !== 0 ? keyPitch : this.smoothVisPitch;
      this.yaw += totalYawInput * 2.15 * dt;

      if (keyPitch === 0 && Math.abs(this.smoothVisPitch) < 0.05) {
        this.pitch = THREE.MathUtils.lerp(this.pitch, 0, Math.min(1, dt * 3.0));
        if (Math.abs(this.pitch) < 0.004) this.pitch = 0;
      } else {
        this.pitch += totalPitchInput * 1.45 * dt;
      }
      this.pitch = Math.max(ACC_PITCH_MIN, Math.min(ACC_PITCH_MAX, this.pitch));
    } else {
      this.lockedBossName = null;
      this.yaw += keyTurn * 2.15 * dt;
      this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch + keyPitch * 1.65 * dt));
    }

    // 2. Omnidirectional Movement (WASD / Arrows + Accessibility Gesture Move)
    const kbFwd =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const kbStrafe =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);

    const fwdInput = kbFwd !== 0 ? kbFwd : this.smoothVisFwd;
    const strafeInput = kbStrafe !== 0 ? kbStrafe : this.smoothVisStrafe;

    _fwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    _right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    _wish.set(0, 0, 0).addScaledVector(_fwd, fwdInput).addScaledVector(_right, strafeInput);
    if (_wish.lengthSq() > 1) _wish.normalize();

    // Action 3: Dodge (P or Gesture Dodge)
    const dodgeJust = this.justPressed('KeyP') || visDodge;
    if (dodgeJust && this.dodgeCooldown <= 0 && this.dodgeTimer <= 0 && this.stamina >= 22) {
      this.stamina -= 22;
      this.dodgeTimer = 0.18;
      this.dodgeCooldown = 0.42;
      this.invulnTimer = 0.34;
      if (_wish.lengthSq() > 0.08) {
        this.dodgeDir.copy(_wish).normalize();
      } else {
        this.dodgeDir.copy(_fwd).negate();
      }
      this.callbacks.audio.playDodge();
    }

    _move.set(0, 0, 0);
    if (this.dodgeTimer > 0) {
      this.dodgeTimer -= dt;
      _move.copy(this.dodgeDir).multiplyScalar(12.2 * dt);
    } else if (_wish.lengthSq() > 0.01) {
      this.walkBobPhase += dt * 9.5;
      this.callbacks.audio.playFootstep(nowMs);
      _move.copy(_wish).multiplyScalar(5.0 * dt);
    }

    this.moveWithCollision(_move.x, _move.z);

    // Auto-collect nearby Arena Keys on walk-over
    for (let i = 0; i < this.bossMgr.keyPickups.length; i++) {
      const k = this.bossMgr.keyPickups[i];
      if (k.active && !k.collected && Math.hypot(this.playerPos.x - k.pos.x, this.playerPos.z - k.pos.z) < 1.7) {
        this.collectKey(k.arenaId, k.label, k.color);
      }
    }

    if (this.world.gateOpen && this.playerPos.distanceTo(this.world.victoryPos) < 1.9) {
      this.setPhase('victory');
      return;
    }

    if (this.dodgeTimer <= 0 && this.swingTimer <= 0 && !this.keys.has('KeyI') && !this.leftMouseDown) {
      this.stamina = Math.min(this.maxStamina, this.stamina + 29 * dt);
    }

    // Action 1 & 2: Normal Slash & Heavy Attack
    const iDown = this.keys.has('KeyI');
    const iJust = this.justPressed('KeyI');
    const uJust = this.justPressed('KeyU');
    const holdingSlash = iDown || this.leftMouseDown;

    if (this.rightMouseJustPressed || uJust || visHeavyHold) {
      if (this.swingTimer <= 0 && this.stamina >= 28) {
        this.startSwing(true);
        this.slashHoldSec = 0;
      }
    } else if (visNormalSlash) {
      if (this.swingTimer <= 0 && this.stamina >= 14) {
        this.startSwing(false);
        this.slashHoldSec = 0;
      }
    } else if (this.leftMouseJustPressed || iJust) {
      this.slashHoldSec = 0.001;
    }

    if (holdingSlash && this.swingTimer <= 0) {
      this.slashHoldSec += dt;
      if (this.slashHoldSec >= 0.28 && this.stamina >= 28) {
        this.startSwing(true);
        this.slashHoldSec = 0;
      }
    } else if (!holdingSlash && this.slashHoldSec > 0 && this.swingTimer <= 0) {
      if (this.slashHoldSec >= 0.28 && this.stamina >= 28) {
        this.startSwing(true);
      } else if (this.stamina >= 14) {
        this.startSwing(false);
      }
      this.slashHoldSec = 0;
    }

    if (this.swingTimer > 0) {
      this.swingTimer -= dt;
      if (!this.swingHitEvaluated && this.swingTimer <= this.swingDuration * 0.56) {
        this.swingHitEvaluated = true;
        this.evaluateSwordHit(this.swingIsHeavy);
      }
    }

    // Action 4: Interact (E, Gesture Interact, or Accessibility Auto-Interact Proximity Assist)
    const targeted = this.getTargetedInteractable();
    let autoTrigger = false;
    if (
      this.controlMode === 'accessibility' &&
      this.autoInteractAssist &&
      targeted?.autoEligible &&
      nowMs - this.lastAutoInteractAt > 1400
    ) {
      autoTrigger = true;
      this.lastAutoInteractAt = nowMs;
    }

    if (this.justPressed('KeyE') || visInteract || autoTrigger) {
      if (targeted) targeted.execute();
    }

    this.bossMgr.update(
      dt,
      nowMs,
      this.playerPos,
      zone.id,
      (dmg) => this.damagePlayer(dmg),
      (pos, color, count) => this.spawnBurst(pos, color, count)
    );
    this.updateParticlePool(dt);
    this.syncCamera();

    this.prevKeys = new Set(this.keys);
    this.leftMouseJustPressed = false;
    this.rightMouseJustPressed = false;

    // Throttled to 10 Hz (100ms) so React HUD updates never stall WebGL frames
    this.hudSyncTimer += dt;
    if (this.hudSyncTimer >= 0.1) {
      this.hudSyncTimer = 0;
      this.emitHud(targeted?.prompt ?? null);
    }
  }

  private moveWithCollision(dx: number, dz: number) {
    const r = 0.48;
    const gateCleared = this.world.gateOpen && this.world.gateOpenProgress >= 0.7;
    const canStandAt = (cx: number, cz: number): number | null => {
      for (let i = 0; i < this.world.walls.length; i++) {
        const w = this.world.walls[i];
        if (gateCleared && w === this.world.gateWallCollider) continue;
        if (cx + r > w.minX && cx - r < w.maxX && cz + r > w.minZ && cz - r < w.maxZ) {
          return null;
        }
      }
      let bestY: number | null = null;
      for (let i = 0; i < this.world.floors.length; i++) {
        const f = this.world.floors[i];
        if (cx >= f.minX && cx <= f.maxX && cz >= f.minZ && cz <= f.maxZ) {
          if (bestY === null || f.y > bestY) bestY = f.y;
        }
      }
      return bestY;
    };

    const tryX = this.playerPos.x + dx;
    const floorAfterX = canStandAt(tryX, this.playerPos.z);
    if (floorAfterX !== null) {
      this.playerPos.x = tryX;
      this.playerPos.y = floorAfterX;
    }

    const tryZ = this.playerPos.z + dz;
    const floorAfterZ = canStandAt(this.playerPos.x, tryZ);
    if (floorAfterZ !== null) {
      this.playerPos.z = tryZ;
      this.playerPos.y = floorAfterZ;
    }
  }

  private startSwing(heavy: boolean) {
    this.stamina = Math.max(0, this.stamina - (heavy ? 28 : 14));
    this.swingIsHeavy = heavy;
    this.swingDuration = heavy ? 0.42 : 0.26;
    this.swingTimer = this.swingDuration;
    this.swingHitEvaluated = false;
    this.callbacks.audio.playSwordSwing(heavy);
  }

  private evaluateSwordHit(heavy: boolean) {
    _fwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const reach = heavy ? 3.5 : 2.8;
    let connected = false;

    for (let i = 0; i < this.world.urns.length; i++) {
      const urn = this.world.urns[i];
      if (urn.broken) continue;
      _toTarget.subVectors(urn.pos, this.playerPos);
      const dist = Math.hypot(_toTarget.x, _toTarget.z);
      if (dist < reach && _toTarget.setY(0).normalize().dot(_fwd) > 0.3) {
        urn.broken = true;
        urn.mesh.visible = false;
        connected = true;
        this.hp = Math.min(this.maxHp, this.hp + 15);
        this.spawnBurst(urn.pos, 0x38bdf8, 14);
      }
    }

    for (let i = 0; i < this.bossMgr.bosses.length; i++) {
      const boss = this.bossMgr.bosses[i];
      if (boss.state === 'DEAD' || boss.hp <= 0) continue;
      _toTarget.subVectors(boss.pos, this.playerPos);
      const dist = Math.hypot(_toTarget.x, _toTarget.z);
      const dy = Math.abs(boss.pos.y - this.playerPos.y);
      if (dist <= reach + boss.radius && dy < 2.6) {
        const dot = _toTarget.setY(0).normalize().dot(_fwd);
        if (dot > 0.34 || dist < 1.35) {
          connected = true;
          this.bossMgr.damageBoss(
            boss,
            heavy ? 36 : 20,
            heavy,
            this.playerPos,
            (dir, strength) => {
              this.moveWithCollision(dir.x * strength * 0.45, dir.z * strength * 0.45);
            },
            (p, col, cnt) => this.spawnBurst(p, col, cnt)
          );
          _burstPos.set(boss.pos.x, boss.pos.y + 1.2, boss.pos.z);
          this.spawnBurst(_burstPos, heavy ? 0xfbbf24 : 0xf43f5e, heavy ? 20 : 12);
        }
      }
    }

    if (connected) {
      this.callbacks.audio.playBladeImpact(heavy);
      this.hitStopMs = 35;
      this.shakeTime = heavy ? 0.14 : 0.08;
    }
  }

  private collectKey(arenaId: ArenaId, label: string, color: number) {
    const item = this.bossMgr.keyPickups.find((k) => k.arenaId === arenaId);
    if (!item || !item.active || item.collected) return;
    item.collected = true;
    item.active = false;
    item.mesh.visible = false;

    this.keysCollected[arenaId] = true;
    this.keysCollected.count =
      (this.keysCollected.ember ? 1 : 0) +
      (this.keysCollected.iron ? 1 : 0) +
      (this.keysCollected.astral ? 1 : 0) +
      (this.keysCollected.twins ? 1 : 0);

    const idxMap: Record<ArenaId, number> = { ember: 0, iron: 1, astral: 2, twins: 3 };
    const lock = this.world.gateCrystals[idxMap[arenaId]];
    if (lock) {
      lock.orb.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.isMesh) (m.material as THREE.MeshBasicMaterial).color.setHex(color);
      });
    }
    this.world.gateGlowLight.intensity = 0.6 + this.keysCollected.count * 0.9;

    this.callbacks.audio.playKeyPickup();
    _burstPos.set(this.playerPos.x, this.playerPos.y + 1.2, this.playerPos.z);
    this.spawnBurst(_burstPos, color, 18);
    this.showBanner(`${label.toUpperCase()} COLLECTED (${this.keysCollected.count}/4)`);
  }

  private getTargetedInteractable(): {
    prompt: string;
    autoEligible: boolean;
    execute: () => void;
  } | null {
    for (let i = 0; i < this.bossMgr.keyPickups.length; i++) {
      const k = this.bossMgr.keyPickups[i];
      if (k.active && !k.collected && Math.hypot(this.playerPos.x - k.pos.x, this.playerPos.z - k.pos.z) < 2.8) {
        return {
          prompt: `Press [E] to Claim ${k.label}`,
          autoEligible: true,
          execute: () => this.collectKey(k.arenaId, k.label, k.color),
        };
      }
    }

    if (this.playerPos.distanceTo(this.world.crystalPos) < 2.6) {
      return {
        prompt: 'Press [E] to Restore HP & Stamina at Crystal Monument',
        autoEligible: this.hp < this.maxHp || this.stamina < 90,
        execute: () => {
          this.hp = this.maxHp;
          this.stamina = this.maxStamina;
          this.callbacks.audio.playBrazierIgnite(3);
          _burstPos.set(this.world.crystalPos.x, this.world.crystalPos.y + 1.6, this.world.crystalPos.z);
          this.spawnBurst(_burstPos, 0x38bdf8, 18);
          this.showBanner('VITALITY & STAMINA RESTORED');
        },
      };
    }

    if (!this.world.gateOpen && this.playerPos.distanceTo(this.world.gatePos) < 3.2) {
      if (this.keysCollected.count >= 4) {
        return {
          prompt: 'Press [E] to Unseal the North Sanctum Gate (4/4 Keys)',
          autoEligible: true,
          execute: () => {
            this.world.gateOpen = true;
            this.callbacks.audio.playGateOpen();
            this.shakeTime = 0.45;
            _burstPos.set(0, 1.6, -9.8);
            this.spawnBurst(_burstPos, 0x38bdf8, 28);
            this.showBanner('SANCTUM UNSEALED — ENTER THE NORTH SHRINE');
          },
        };
      }
      return {
        prompt: `Sanctum Gate Locked — Collect 4 Arena Keys (${this.keysCollected.count}/4)`,
        autoEligible: false,
        execute: () => {
          this.callbacks.audio.playStoneThud();
          this.showBanner(`REQUIRES 4 ARENA KEYS (${this.keysCollected.count}/4)`);
        },
      };
    }

    if (this.world.gateOpen && this.playerPos.distanceTo(this.world.victoryPos) < 2.6) {
      return {
        prompt: 'Press [E] to Claim Sanctum Victory',
        autoEligible: true,
        execute: () => this.setPhase('victory'),
      };
    }

    return null;
  }

  private damagePlayer(dmg: number) {
    if (this.invulnTimer > 0 || this.phase !== 'playing') return;
    this.hp = Math.max(0, this.hp - dmg);
    this.invulnTimer = 0.72;
    this.shakeTime = 0.2;
    this.callbacks.audio.playPlayerHurt();
    if (this.hp <= 0) {
      this.setPhase('defeat');
    }
  }

  private syncCamera() {
    const shakeX = this.shakeTime > 0 ? (Math.random() - 0.5) * 0.08 : 0;
    const shakeY = this.shakeTime > 0 ? (Math.random() - 0.5) * 0.08 : 0;
    const bobY = this.dodgeTimer <= 0 ? Math.sin(this.walkBobPhase) * 0.04 : 0;

    this.camera.position.set(
      this.playerPos.x + shakeX,
      this.playerPos.y + 1.62 + bobY + shakeY,
      this.playerPos.z
    );
    _scratchEuler.set(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.rotation.copy(_scratchEuler);

    if (!this.swordMesh) return;
    if (this.swingTimer > 0) {
      const p = 1 - this.swingTimer / this.swingDuration;
      const arc = Math.sin(p * Math.PI) * (this.swingIsHeavy ? 2.15 : 1.45);
      if (this.swingIsHeavy) {
        this.swordPivot.position.set(0.28, -0.25 - p * 0.25, -0.68);
        this.swordPivot.rotation.set(-0.35 - arc * 0.75, 0.1, 0.15);
      } else {
        this.swordPivot.position.set(0.25 - p * 0.36, -0.36, -0.68);
        this.swordPivot.rotation.set(-0.45 - arc * 0.3, arc * 0.9, arc * 0.7);
      }
      this.swordGlowLight.intensity = this.swingIsHeavy ? 2.4 : 0.9;
    } else {
      const swayX = Math.cos(this.walkBobPhase * 0.5) * 0.025;
      const swayY = Math.abs(Math.sin(this.walkBobPhase * 0.5)) * 0.025;
      const kbCharge = Math.min(1, this.slashHoldSec / 0.28);
      const visCharge = this.visChargePct / 100;
      const charge = Math.max(kbCharge, visCharge) * 0.22;
      this.swordPivot.position.set(0.42 + swayX, -0.45 - swayY + charge * 0.25, -0.68 + charge);
      this.swordPivot.rotation.set(charge * 0.9, 0, -charge * 0.45);
      this.swordGlowLight.intensity = charge > 0.06 ? 2.0 : 0.35;
    }
  }

  private spawnBurst(origin: THREE.Vector3, colorHex: number, count: number) {
    if (!this.particleMats || this.particlePool.length === 0) return;

    let mat = this.particleMats.cyan;
    if (colorHex === 0xfbbf24 || colorHex === 0xf97316) mat = this.particleMats.amber;
    else if (colorHex === 0xf43f5e) mat = this.particleMats.crimson;
    else if (colorHex === 0xa855f7 || colorHex === 0xc084fc) mat = this.particleMats.violet;

    let spawned = 0;
    for (let i = 0; i < this.particlePool.length && spawned < count; i++) {
      const p = this.particlePool[i];
      if (p.active) continue;
      p.active = true;
      p.pos.copy(origin);
      p.vel.set(
        (Math.random() - 0.5) * 4.8,
        Math.random() * 3.8 + 0.8,
        (Math.random() - 0.5) * 4.8
      );
      p.life = 0.52;
      p.maxLife = 0.52;
      p.sprite.material = mat;
      p.sprite.position.copy(origin);
      p.sprite.scale.setScalar(0.22);
      p.sprite.visible = true;
      spawned += 1;
    }
  }

  private updateParticlePool(dt: number) {
    for (let i = 0; i < this.particlePool.length; i++) {
      const p = this.particlePool[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      p.vel.y -= 9.8 * dt;
      p.pos.addScaledVector(p.vel, dt);
      p.sprite.position.copy(p.pos);
      const s = 0.08 + (p.life / p.maxLife) * 0.16;
      p.sprite.scale.setScalar(s);
    }
  }

  private emitHud(interactPrompt: string | null) {
    const zone = getZoneAtPos(this.playerPos.x, this.playerPos.z);
    const activeBoss = this.bossMgr?.getActiveBossHud(zone.id) ?? null;
    const kbChargePct = Math.min(100, Math.round((this.slashHoldSec / 0.28) * 100));

    this.callbacks.onHudUpdate({
      phase: this.phase,
      controlMode: this.controlMode,
      gestureSubMode: this.gestureSubMode,
      engineMode: this.engineMode,
      autoInteractAssist: this.autoInteractAssist,
      hp: Math.round(this.hp),
      maxHp: this.maxHp,
      stamina: Math.round(this.stamina),
      maxStamina: this.maxStamina,
      swordChargePct: Math.max(kbChargePct, this.visChargePct),
      dodging: this.dodgeTimer > 0,
      pointerLocked: this.pointerLocked,
      zoneTitle: zone.title,
      interactPrompt,
      statusBanner: this.statusBanner,
      keys: { ...this.keysCollected },
      gateOpen: this.world?.gateOpen ?? false,
      activeBoss,
      lockedBossName: this.lockedBossName,
      leftBadge: this.visLeftBadge,
      rightBadge: this.visRightBadge,
    });
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.cleanupListeners();
    this.bossMgr?.dispose();
    for (const p of this.particlePool) {
      this.scene.remove(p.sprite);
    }
    this.particlePool = [];
    if (this.particleMats) {
      Object.values(this.particleMats).forEach((m) => m.dispose());
      this.particleMats = null;
    }
    this.assets.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
