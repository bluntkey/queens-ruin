import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface LoadedModelEntry {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

const MODEL_MANIFEST: Record<string, string> = {
  floor_tile_large: './assets/models/floor_tile_large.glb',
  floor_tile_rocks: './assets/models/floor_tile_rocks.glb',
  floor_grate: './assets/models/floor_grate.glb',
  floor_spikes: './assets/models/floor_spikes.glb',
  wall: './assets/models/wall.glb',
  wall_cracked: './assets/models/wall_cracked.glb',
  wall_arched: './assets/models/wall_arched.glb',
  wall_doorway: './assets/models/wall_doorway.glb',
  wall_gated: './assets/models/wall_gated.glb',
  wall_window: './assets/models/wall_window.glb',
  pillar_decorated: './assets/models/pillar_decorated.glb',
  stairs: './assets/models/stairs.glb',
  torch_lit: './assets/models/torch_lit.glb',
  torch_mounted: './assets/models/torch_mounted.glb',
  chest_gold: './assets/models/chest_gold.glb',
  barrel_small: './assets/models/barrel_small.glb',
  rubble_half: './assets/models/rubble_half.glb',
  elixir_bottle: './assets/models/elixir_bottle.glb',
  banner_blue: './assets/models/banner_blue.glb',
  shrine_candles: './assets/models/shrine_candles.gltf',
  sword_endu: './assets/models/sword_2handed_color.gltf',
  dagger: './assets/models/dagger.gltf',
  axe_2handed: './assets/models/axe_2handed.gltf',
  skeleton_blade: './assets/models/Skeleton_Blade.gltf',
  skeleton_shield: './assets/models/Skeleton_Shield_Large_A.gltf',
  skeleton_staff: './assets/models/Skeleton_Staff.gltf',
  skeleton_warrior: './assets/models/skeleton_warrior.glb',
  skeleton_mage: './assets/models/skeleton_mage.glb',
  skeleton_rogue: './assets/models/skeleton_rogue.glb',
  shrine_guardian: './assets/models/shrine_guardian.glb',
  key_pickup: './assets/models/key_pickup.glb',
};

const TEXTURE_MANIFEST: Record<string, string> = {
  bricks: './assets/textures/Bricks031_1K-JPG_Color.jpg',
  paving: './assets/textures/PavingStones036_1K-JPG_Color.jpg',
  moss_rock: './assets/textures/Rock064_1K-JPG_Color.jpg',
};

function applyRetroTextureFilter(tex: THREE.Texture | null | undefined) {
  if (!tex) return;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
}

function applyRetroMaterialStyle(root: THREE.Object3D) {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      const std = mat as THREE.MeshStandardMaterial;
      if (std.map) applyRetroTextureFilter(std.map);
      if (std.emissiveMap) applyRetroTextureFilter(std.emissiveMap);
      if (typeof std.roughness === 'number') std.roughness = Math.max(0.75, std.roughness);
      if (typeof std.metalness === 'number') std.metalness = Math.min(0.35, std.metalness);
      std.flatShading = true;
      std.needsUpdate = true;
    }
  });
}

export class AssetBank {
  private models = new Map<string, LoadedModelEntry>();
  private textures = new Map<string, THREE.Texture>();
  private sharedStoneMaterials = new Map<string, THREE.MeshStandardMaterial>();
  private pixelParticleTex: THREE.DataTexture | null = null;

  async loadAll(onProgress?: (pct: number, label: string) => void): Promise<void> {
    const gltfLoader = new GLTFLoader();
    const texLoader = new THREE.TextureLoader();

    const modelEntries = Object.entries(MODEL_MANIFEST);
    const texEntries = Object.entries(TEXTURE_MANIFEST);
    const total = modelEntries.length + texEntries.length;
    let done = 0;

    for (const [key, url] of texEntries) {
      const tex = await texLoader.loadAsync(url);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      applyRetroTextureFilter(tex);
      this.textures.set(key, tex);
      done += 1;
      onProgress?.(Math.round((done / total) * 100), `Texture: ${key}`);
    }

    for (const [key, url] of modelEntries) {
      const gltf = await gltfLoader.loadAsync(url);
      applyRetroMaterialStyle(gltf.scene);
      this.models.set(key, {
        scene: gltf.scene,
        animations: gltf.animations ?? [],
      });
      done += 1;
      onProgress?.(Math.round((done / total) * 100), `Model: ${key}`);
    }
  }

  instantiate(key: string): { root: THREE.Group; animations: THREE.AnimationClip[] } {
    const entry = this.models.get(key);
    if (!entry) {
      throw new Error(`AssetBank missing model "${key}"`);
    }
    const cloned = SkeletonUtils.clone(entry.scene) as THREE.Group;
    return {
      root: cloned,
      animations: entry.animations,
    };
  }

  getTexture(key: string): THREE.Texture | undefined {
    return this.textures.get(key);
  }

  /**
   * Applies a shared cached MeshStandardMaterial with PS1 NearestFilter
   * so identical dungeon stone variants share one GPU material instance.
   */
  applyStoneVariant(root: THREE.Object3D, texKey: 'bricks' | 'paving' | 'moss_rock', tintHex: number) {
    const tex = this.textures.get(texKey);
    if (!tex) return;
    const cacheKey = `${texKey}_${tintHex}`;
    let sharedMat = this.sharedStoneMaterials.get(cacheKey);
    if (!sharedMat) {
      sharedMat = new THREE.MeshStandardMaterial({
        map: tex,
        color: tintHex,
        roughness: 0.92,
        metalness: 0.08,
        flatShading: true,
      });
      this.sharedStoneMaterials.set(cacheKey, sharedMat);
    }
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.material = sharedMat!;
    });
  }

  /**
   * Generates a crisp 4x4 nearest-neighbor pixel texture for spark/wind/torch particles.
   */
  getPixelParticleTexture(): THREE.DataTexture {
    if (this.pixelParticleTex) return this.pixelParticleTex;
    const size = 4;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4;
        const edge = x === 0 || x === size - 1 || y === 0 || y === size - 1;
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = edge ? 140 : 255;
      }
    }
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    applyRetroTextureFilter(tex);
    this.pixelParticleTex = tex;
    return tex;
  }

  dispose() {
    this.textures.forEach((t) => t.dispose());
    this.textures.clear();
    this.sharedStoneMaterials.forEach((m) => m.dispose());
    this.sharedStoneMaterials.clear();
    this.pixelParticleTex?.dispose();
    this.pixelParticleTex = null;
  }
}
