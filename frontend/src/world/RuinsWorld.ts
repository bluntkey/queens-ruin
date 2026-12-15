import * as THREE from 'three';
import { AssetBank } from '../engine/AssetBank';
import { ArenaId, ZoneId } from '../types/game';

export interface WallBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface WalkableFloor {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  y: number;
}

export interface TorchSite {
  pos: THREE.Vector3;
  color: number;
  baseIntensity: number;
  phase: number;
}

export interface DestructibleUrn {
  id: number;
  mesh: THREE.Group;
  pos: THREE.Vector3;
  broken: boolean;
}

export interface HubSanctumWorld {
  walls: WallBox[];
  floors: WalkableFloor[];
  torchSites: TorchSite[];
  torchLightPool: THREE.PointLight[];
  urns: DestructibleUrn[];
  gateCrystals: Array<{ orb: THREE.Object3D; color: number }>;
  gateGlowLight: THREE.PointLight;
  gateDoorMesh: THREE.Group;
  gateWallCollider: WallBox;
  gatePos: THREE.Vector3;
  gateOpen: boolean;
  gateOpenProgress: number;
  gateSlideY: number;
  crystalPos: THREE.Vector3;
  crystalOrb: THREE.Object3D;
  victoryPos: THREE.Vector3;
  victoryOrb: THREE.Object3D;
}

const _torchSortScratch: Array<{ idx: number; distSq: number }> = [];

/**
 * Keeps fragment shader light count capped at 4 pooled dynamic torch PointLights,
 * snapping them to the 4 nearest torch sites to the player with smooth flicker.
 */
export function updateNearestTorchPool(
  world: HubSanctumWorld,
  playerPos: THREE.Vector3,
  nowMs: number
) {
  const sites = world.torchSites;
  const pool = world.torchLightPool;
  if (sites.length === 0 || pool.length === 0) return;

  _torchSortScratch.length = sites.length;
  for (let i = 0; i < sites.length; i++) {
    const s = sites[i].pos;
    const dx = s.x - playerPos.x;
    const dz = s.z - playerPos.z;
    _torchSortScratch[i] = { idx: i, distSq: dx * dx + dz * dz };
  }
  _torchSortScratch.sort((a, b) => a.distSq - b.distSq);

  for (let p = 0; p < pool.length; p++) {
    const entry = _torchSortScratch[p];
    if (!entry) break;
    const site = sites[entry.idx];
    const light = pool[p];
    light.position.copy(site.pos);
    light.color.setHex(site.color);
    light.intensity =
      site.baseIntensity +
      Math.sin(nowMs * 0.009 + site.phase) * 0.4 +
      Math.sin(nowMs * 0.021 + site.phase * 2) * 0.16;
  }
}

export function getZoneAtPos(x: number, z: number): { id: ZoneId; title: string } {
  if (z < -10.5 && Math.abs(x) < 2.2) {
    return { id: 'sanctum_end', title: 'Inner Sanctum · Victory Shrine' };
  }
  if (x <= -11.5 && Math.abs(z) <= 10.5) {
    return { id: 'ember', title: 'West Wing · Altar of the Ember Acolyte' };
  }
  if (x >= 11.5 && z >= -10.5 && z <= 10.5) {
    return { id: 'iron', title: 'East Wing · Hall of the Iron Warden' };
  }
  if (z >= 11.5 && Math.abs(x) <= 10.5) {
    return { id: 'astral', title: 'South Wing · Sanctum of the Astral Magister' };
  }
  if (z <= -11.5 && x >= 1.5) {
    return { id: 'twins', title: 'North-East Wing · Twin Nailmasters' };
  }
  return { id: 'hub', title: 'Central Courtyard · The Four Seals' };
}

export function getArenaBounds(arenaId: ArenaId): {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
} {
  switch (arenaId) {
    case 'ember':
      return { minX: -29.0, maxX: -15.0, minZ: -9.0, maxZ: 9.0 };
    case 'iron':
      return { minX: 15.0, maxX: 29.0, minZ: -9.0, maxZ: 9.0 };
    case 'astral':
      return { minX: -9.0, maxX: 9.0, minZ: 15.0, maxZ: 29.0 };
    case 'twins':
      return { minX: 3.0, maxX: 21.0, minZ: -29.0, maxZ: -15.0 };
  }
}

/**
 * Builds the Central Hub Courtyard + 4 Enclosed Fighting Arena Wings (West, East, South, NE)
 * + Sealed North Sanctum Gate with 4 Key Rune Locks using CC0 modular .glb/.gltf models.
 */
export function buildHubAndArenas(
  scene: THREE.Scene,
  assets: AssetBank
): HubSanctumWorld {
  const walls: WallBox[] = [];
  const floors: WalkableFloor[] = [];
  const torchSites: TorchSite[] = [];
  const urns: DestructibleUrn[] = [];
  const gateCrystals: Array<{ orb: THREE.Object3D; color: number }> = [];
  let urnId = 1;

  // Fixed 3-light pool for all dungeon torches (total scene PointLights = 6 static)
  const torchLightPool: THREE.PointLight[] = Array.from({ length: 3 }, () => {
    const l = new THREE.PointLight(0xff8c42, 3.0, 14.5, 1.5);
    scene.add(l);
    return l;
  });

  const placeModel = (
    key: string,
    x: number,
    y: number,
    z: number,
    rotY = 0,
    scale = 1,
    stoneVariant?: { tex: 'bricks' | 'paving' | 'moss_rock'; tint: number }
  ): THREE.Group => {
    const { root } = assets.instantiate(key);
    root.position.set(x, y, z);
    root.rotation.y = rotY;
    if (scale !== 1) root.scale.setScalar(scale);
    if (stoneVariant) {
      assets.applyStoneVariant(root, stoneVariant.tex, stoneVariant.tint);
    }
    scene.add(root);
    return root;
  };

  const addCollider = (cx: number, cz: number, halfX: number, halfZ: number): WallBox => {
    const box = {
      minX: cx - halfX,
      maxX: cx + halfX,
      minZ: cz - halfZ,
      maxZ: cz + halfZ,
    };
    walls.push(box);
    return box;
  };

  const addFloor = (
    x: number,
    y: number,
    z: number,
    ceilY = 4.6,
    variant?: { tex: 'bricks' | 'paving' | 'moss_rock'; tint: number },
    tileKey: 'floor_tile_large' | 'floor_tile_rocks' | 'floor_grate' = 'floor_tile_large'
  ) => {
    placeModel(tileKey, x, y, z, 0, 1, variant);
    floors.push({
      minX: x - 2.04,
      maxX: x + 2.04,
      minZ: z - 2.04,
      maxZ: z + 2.04,
      y: y + 0.05,
    });

    const ceil = assets.instantiate('floor_tile_large').root;
    ceil.position.set(x, ceilY, z);
    ceil.rotation.x = Math.PI;
    assets.applyStoneVariant(ceil, 'bricks', 0x3f4756);
    scene.add(ceil);
  };

  const addWall = (
    key: 'wall' | 'wall_cracked' | 'wall_arched' | 'wall_doorway' | 'wall_window',
    x: number,
    z: number,
    rotY: number,
    solid = true,
    doubleTall = false,
    variant?: { tex: 'bricks' | 'paving' | 'moss_rock'; tint: number }
  ) => {
    placeModel(key, x, 0, z, rotY, 1, variant);
    if (doubleTall) {
      placeModel('wall', x, 3.8, z, rotY, 1, { tex: 'bricks', tint: 0x475569 });
    }
    if (!solid) return;
    const rotated = Math.abs(Math.sin(rotY)) > 0.7;
    addCollider(x, z, rotated ? 0.55 : 2.05, rotated ? 2.05 : 0.55);
  };

  const addTorch = (
    x: number,
    y: number,
    z: number,
    rotY: number,
    color = 0xff8c42,
    intensity = 3.0,
    mounted = true
  ) => {
    placeModel(mounted ? 'torch_mounted' : 'torch_lit', x, y, z, rotY, 1.05);
    const offset = mounted
      ? new THREE.Vector3(0, 0.35, 0.45).applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY)
      : new THREE.Vector3(0, 0.65, 0);
    torchSites.push({
      pos: new THREE.Vector3(x + offset.x, y + offset.y, z + offset.z),
      color,
      baseIntensity: intensity,
      phase: Math.random() * Math.PI * 2,
    });
  };

  const addUrn = (x: number, z: number) => {
    const mesh = placeModel('barrel_small', x, 0.05, z, Math.random() * Math.PI, 1.0);
    urns.push({ id: urnId++, mesh, pos: new THREE.Vector3(x, 0.55, z), broken: false });
  };

  // ============================================================================
  // 1. CENTRAL HUB COURTYARD (5x5 tiles: X,Z in [-10, +10])
  // ============================================================================
  for (const x of [-8, -4, 0, 4, 8]) {
    for (const z of [-8, -4, 0, 4, 8]) {
      addFloor(
        x,
        0,
        z,
        4.6,
        x === 0 || z === 0 ? { tex: 'paving', tint: 0x818cf8 } : { tex: 'moss_rock', tint: 0x5c6678 },
        x === 0 || z === 0 ? 'floor_tile_large' : 'floor_tile_rocks'
      );
    }
  }

  const placeOpenArchway = (x: number, z: number, rotY: number) => {
    const arch = placeModel('wall_doorway', x, 0, z, rotY, 1);
    arch.traverse((obj) => {
      if (obj.name === 'wall_doorway_door') {
        obj.visible = false;
      }
    });
  };

  // Hub West Wall (X=-10): open archway at Z=0 -> Arena 1
  for (const z of [-8, -4, 0, 4, 8]) {
    if (z === 0) placeOpenArchway(-10, 0, Math.PI / 2);
    else addWall(z === -4 ? 'wall_cracked' : 'wall', -10, z, Math.PI / 2, true);
  }
  // Hub East Wall (X=+10): open archway at Z=0 -> Arena 2
  for (const z of [-8, -4, 0, 4, 8]) {
    if (z === 0) placeOpenArchway(10, 0, -Math.PI / 2);
    else addWall(z === 4 ? 'wall_cracked' : 'wall', 10, z, -Math.PI / 2, true);
  }
  // Hub South Wall (Z=+10): open archway at X=0 -> Arena 3
  for (const x of [-8, -4, 0, 4, 8]) {
    if (x === 0) placeOpenArchway(0, 10, 0);
    else addWall(x === -4 ? 'wall_cracked' : 'wall', x, 10, 0, true);
  }
  // Hub North Wall (Z=-10): X=0 is Sanctum Gate (iron portcullis only), X=+4 is open archway -> Arena 4
  for (const x of [-8, -4, 0, 4, 8]) {
    if (x === 0) {
      placeOpenArchway(0, -10, 0);
    } else if (x === 4) {
      placeOpenArchway(4, -10, 0);
    } else {
      addWall('wall_arched', x, -10, 0, true);
    }
  }

  // Solid North Sanctum Gate + 4 Key Rune Locks
  const gateDoorMesh = placeModel('wall_gated', 0, 0, -10, 0, 1);
  const gateWallCollider = addCollider(0, -10, 2.2, 0.65);
  const gatePos = new THREE.Vector3(0, 1.5, -9.4);

  const keyColors = [0xf97316, 0xfbbf24, 0xa855f7, 0x38bdf8];
  const gateGlowLight = new THREE.PointLight(0x38bdf8, 0.3, 8.5, 1.6);
  gateGlowLight.position.set(0, 3.25, -9.0);
  scene.add(gateGlowLight);

  [-1.35, -0.45, 0.45, 1.35].forEach((kx, idx) => {
    const orb = placeModel('elixir_bottle', kx, 3.15, -9.35, 0, 0.95);
    orb.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh) return;
      m.material = new THREE.MeshBasicMaterial({ color: 0x334155 });
    });
    gateCrystals.push({ orb, color: keyColors[idx] });
  });

  // Victory Alcove behind Sanctum Gate (X in [-2, 2], Z in [-14, -10])
  addFloor(0, 0, -12, 4.6, { tex: 'paving', tint: 0xa5f3fc });
  addWall('wall', -2.1, -12, Math.PI / 2, true);
  addWall('wall', 2.1, -12, -Math.PI / 2, true);
  addWall('wall_arched', 0, -14, 0, true);
  const victoryPos = new THREE.Vector3(0, 0.05, -12.4);
  placeModel('shrine_candles', victoryPos.x, victoryPos.y, victoryPos.z, 0, 1.0);
  const victoryOrb = placeModel('elixir_bottle', victoryPos.x, 1.9, victoryPos.z, 0, 1.4);
  torchSites.push({ pos: new THREE.Vector3(victoryPos.x, 2.1, victoryPos.z), color: 0x38bdf8, baseIntensity: 4.5, phase: 0.9 });

  // Central Hub Healing Crystal Monument at (0, 0.05, 0)
  const crystalPos = new THREE.Vector3(0, 0.05, 0);
  placeModel('shrine_candles', 0, 0.05, 0, 0, 1.05);
  const crystalOrb = placeModel('elixir_bottle', 0, 2.0, 0, 0, 1.3);
  torchSites.push({ pos: new THREE.Vector3(0, 2.15, 0), color: 0x38bdf8, baseIntensity: 3.8, phase: 0.2 });
  addCollider(0, 0, 0.65, 0.65);

  // Wing entrance signpost torches
  addTorch(-9.3, 2.4, -1.6, Math.PI / 2, 0xf97316, 2.8); // West: Ember
  addTorch(-9.3, 2.4, 1.6, Math.PI / 2, 0xf97316, 2.8);
  addTorch(9.3, 2.4, -1.6, -Math.PI / 2, 0xfbbf24, 2.8); // East: Iron
  addTorch(9.3, 2.4, 1.6, -Math.PI / 2, 0xfbbf24, 2.8);
  addTorch(-1.6, 2.4, 9.3, Math.PI, 0xa855f7, 2.8);      // South: Astral
  addTorch(1.6, 2.4, 9.3, Math.PI, 0xa855f7, 2.8);
  addTorch(2.5, 2.4, -9.3, 0, 0xf43f5e, 2.8);           // NE: Twins
  addTorch(5.5, 2.4, -9.3, 0, 0x3b82f6, 2.8);

  // Hub corner pillars & urns
  for (const [px, pz] of [
    [-7.2, -7.2],
    [7.5, 7.2],
    [-7.2, 7.2],
  ]) {
    placeModel('pillar_decorated', px, 0, pz, 0, 1.0);
    addCollider(px, pz, 0.85, 0.85);
  }
  addUrn(-5.0, -5.0);
  addUrn(5.5, 4.8);

  // ============================================================================
  // 2. ARENA 1 (WEST WING) — EMBER ACOLYTE (X in [-30, -14], Z in [-10, 10])
  // ============================================================================
  addFloor(-12, 0, 0, 4.6, { tex: 'paving', tint: 0x64748b });
  addWall('wall', -12, -2.1, 0, true);
  addWall('wall', -12, 2.1, 0, true);

  for (const x of [-28, -24, -20, -16]) {
    for (const z of [-8, -4, 0, 4, 8]) {
      addFloor(
        x,
        0,
        z,
        6.0,
        { tex: 'bricks', tint: 0x7c2d12 },
        'floor_tile_rocks'
      );
    }
    addWall('wall_arched', x, -10, 0, true, true);
    addWall('wall_arched', x, 10, 0, true, true);
  }
  for (const z of [-8, -4, 0, 4, 8]) {
    addWall('wall_cracked', -30, z, Math.PI / 2, true, true);
    if (z === 0) placeOpenArchway(-14, 0, -Math.PI / 2);
    else addWall('wall', -14, z, -Math.PI / 2, true, true);
  }
  // Raised Stone Dais in center (-22, 0.45, 0)
  placeModel('floor_tile_large', -22, 0.45, 0, 0, 1.0, { tex: 'paving', tint: 0xb45309 });
  floors.push({ minX: -24.0, maxX: -20.0, minZ: -2.0, maxZ: 2.0, y: 0.5 });
  addTorch(-29.2, 2.6, -5, Math.PI / 2, 0xf97316, 3.6);
  addTorch(-29.2, 2.6, 5, Math.PI / 2, 0xf97316, 3.6);
  addTorch(-15.0, 2.6, -6, -Math.PI / 2, 0xf97316, 3.2);
  addTorch(-15.0, 2.6, 6, -Math.PI / 2, 0xf97316, 3.2);
  addUrn(-18.0, -6.5);
  addUrn(-18.0, 6.5);

  // ============================================================================
  // 3. ARENA 2 (EAST WING) — THE IRON WARDEN (X in [14, 30], Z in [-10, 10])
  // ============================================================================
  addFloor(12, 0, 0, 4.6, { tex: 'paving', tint: 0x64748b });
  addWall('wall', 12, -2.1, 0, true);
  addWall('wall', 12, 2.1, 0, true);

  for (const x of [16, 20, 24, 28]) {
    for (const z of [-8, -4, 0, 4, 8]) {
      addFloor(
        x,
        0,
        z,
        6.0,
        { tex: 'paving', tint: 0x78716c },
        Math.abs(z) <= 4 ? 'floor_tile_large' : 'floor_grate'
      );
    }
    addWall('wall_arched', x, -10, 0, true, true);
    addWall('wall_arched', x, 10, 0, true, true);
  }
  for (const z of [-8, -4, 0, 4, 8]) {
    addWall('wall_cracked', 30, z, -Math.PI / 2, true, true);
    if (z === 0) placeOpenArchway(14, 0, Math.PI / 2);
    else addWall('wall', 14, z, Math.PI / 2, true, true);
  }
  addTorch(29.2, 2.6, -5, -Math.PI / 2, 0xfbbf24, 3.6);
  addTorch(29.2, 2.6, 5, -Math.PI / 2, 0xfbbf24, 3.6);
  addTorch(15.0, 2.6, -6, Math.PI / 2, 0xfbbf24, 3.2);
  addTorch(15.0, 2.6, 6, Math.PI / 2, 0xfbbf24, 3.2);
  addUrn(18.0, -6.5);
  addUrn(18.0, 6.5);

  // ============================================================================
  // 4. ARENA 3 (SOUTH WING) — ASTRAL MAGISTER (X in [-10, 10], Z in [14, 30])
  // ============================================================================
  addFloor(0, 0, 12, 4.6, { tex: 'paving', tint: 0x64748b });
  addWall('wall', -2.1, 12, Math.PI / 2, true);
  addWall('wall', 2.1, 12, -Math.PI / 2, true);

  for (const z of [16, 20, 24, 28]) {
    for (const x of [-8, -4, 0, 4, 8]) {
      addFloor(
        x,
        0,
        z,
        6.0,
        { tex: 'moss_rock', tint: 0x4c1d95 },
        'floor_tile_large'
      );
    }
    addWall('wall_arched', -10, z, Math.PI / 2, true, true);
    addWall('wall_arched', 10, z, -Math.PI / 2, true, true);
  }
  for (const x of [-8, -4, 0, 4, 8]) {
    addWall('wall_window', x, 30, 0, true, true);
    if (x === 0) placeOpenArchway(0, 14, 0);
    else addWall('wall', x, 14, 0, true, true);
  }
  addTorch(-9.2, 2.6, 20, Math.PI / 2, 0xa855f7, 3.8);
  addTorch(9.2, 2.6, 20, -Math.PI / 2, 0x38bdf8, 3.8);
  addTorch(-9.2, 2.6, 27, Math.PI / 2, 0x38bdf8, 3.6);
  addTorch(9.2, 2.6, 27, -Math.PI / 2, 0xa855f7, 3.6);
  addUrn(-6.5, 18.0);
  addUrn(6.5, 18.0);

  // ============================================================================
  // 5. ARENA 4 (NE WING) — TWIN NAILMASTERS (X in [2, 22], Z in [-30, -14])
  // ============================================================================
  addFloor(4, 0, -12, 4.6, { tex: 'paving', tint: 0x64748b });
  addWall('wall', 1.9, -12, Math.PI / 2, true);
  addWall('wall', 6.1, -12, -Math.PI / 2, true);

  for (const x of [4, 8, 12, 16, 20]) {
    for (const z of [-28, -24, -20, -16]) {
      addFloor(
        x,
        0,
        z,
        6.0,
        { tex: 'paving', tint: 0x64748b },
        'floor_tile_large'
      );
    }
    addWall('wall_arched', x, -30, 0, true, true);
    if (x === 4) placeOpenArchway(4, -14, 0);
    else addWall('wall', x, -14, 0, true, true);
  }
  for (const z of [-28, -24, -20, -16]) {
    addWall('wall_cracked', 2, z, Math.PI / 2, true, true);
    addWall('wall_cracked', 22, z, -Math.PI / 2, true, true);
  }
  placeModel('banner_blue', 12, 2.2, -29.2, 0, 1.3);
  addTorch(2.8, 2.6, -22, Math.PI / 2, 0xf43f5e, 3.8);
  addTorch(21.2, 2.6, -22, -Math.PI / 2, 0x3b82f6, 3.8);
  addTorch(8.0, 2.6, -29.2, 0, 0xf43f5e, 3.4);
  addTorch(16.0, 2.6, -29.2, 0, 0x3b82f6, 3.4);
  addUrn(18.5, -17.0);
  addUrn(6.0, -27.0);

  return {
    walls,
    floors,
    torchSites,
    torchLightPool,
    urns,
    gateCrystals,
    gateGlowLight,
    gateDoorMesh,
    gateWallCollider,
    gatePos,
    gateOpen: false,
    gateOpenProgress: 0,
    gateSlideY: 0,
    crystalPos,
    crystalOrb,
    victoryPos,
    victoryOrb,
  };
}
