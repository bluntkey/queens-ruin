# Asset Credits & Drop-In Replacement Guide

All 3D models (`.glb` / `.gltf`) and textures (`.png` / `.jpg`) in `/frontend/public/assets/` are **CC0 1.0 Universal (Public Domain)**.

## 1. Sources

1. **KayKit Dungeon Remastered 1.0** by Kay Lousberg (CC0 1.0)
   - Source: https://github.com/KayKit-Game-Assets/KayKit-Dungeon-Remastered-1.0
   - Files in `/frontend/public/assets/models/`:
     - `floor_tile_large.glb`, `floor_tile_rocks.glb`, `floor_grate.glb`, `floor_spikes.glb`
     - `wall.glb`, `wall_cracked.glb`, `wall_arched.glb`, `wall_doorway.glb`, `wall_gated.glb`, `wall_window.glb`
     - `pillar_decorated.glb`, `stairs.glb`, `stairs_wide.glb`, `rubble_half.glb`
     - `torch_lit.glb`, `torch_mounted.glb`, `chest_gold.glb`, `barrel_small.glb`, `urn_keg.glb`, `elixir_bottle.glb`, `banner_blue.glb`, `key_pickup.glb`
   - Texture in `/frontend/public/assets/textures/`: `dungeon_texture.png`

2. **KayKit Character Pack: Skeletons 1.0** by Kay Lousberg (CC0 1.0)
   - Source: https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Skeletons-1.0
   - Files in `/frontend/public/assets/models/`:
     - `skeleton_warrior.glb`, `skeleton_mage.glb`, `skeleton_rogue.glb`, `skeleton_texture.png`
     - `Skeleton_Blade.gltf` (+ `.bin`), `Skeleton_Shield_Large_A.gltf` (+ `.bin`), `Skeleton_Staff.gltf` (+ `.bin`)

3. **KayKit Character Pack: Adventures 1.0** by Kay Lousberg (CC0 1.0)
   - Source: https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventurers-1.0
   - Files in `/frontend/public/assets/models/`:
     - `shrine_guardian.glb` (`Knight.glb`), `knight_texture.png`
     - `sword_2handed_color.gltf` (+ `.bin`) — Holy Sword **"Endu"**
     - `dagger.gltf` (+ `.bin`), `rogue_texture.png` — Throwing Dagger
     - `axe_2handed.gltf` (+ `.bin`), `barbarian_texture.png` — Shrine Guardian Battleaxe

4. **KayKit Halloween Bits 1.0** by Kay Lousberg (CC0 1.0)
   - Source: https://github.com/KayKit-Game-Assets/KayKit-Halloween-Bits-1.0
   - Files in `/frontend/public/assets/models/`:
     - `shrine_candles.gltf` (+ `.bin`), `halloweenbits_texture.png` — Save Crystal Monument Base

5. **ambientCG Stone, Brick & Moss Textures** by Lennart Demes (CC0 1.0)
   - Source: https://ambientcg.com (`Bricks031`, `PavingStones036`, `Rock064`)
   - Files in `/frontend/public/assets/textures/`:
     - `Bricks031_1K-JPG_Color.jpg`
     - `PavingStones036_1K-JPG_Color.jpg`
     - `Rock064_1K-JPG_Color.jpg`

---

## 2. Drop-In Replacement Guide

You can swap any model or texture at any time without editing TypeScript code as long as you preserve its filename inside `/frontend/public/assets/`:

```text
frontend/public/assets/
├── models/
│   ├── sword_2handed_color.gltf  # First-person Holy Sword ("Endu")
│   ├── dagger.gltf               # Throwing dagger projectile
│   ├── skeleton_warrior.glb      # Animated Chamber 2 enemy (expects Idle/Walking_A/1H_Melee_Attack_Chop/Hit_A/Death_A)
│   ├── shrine_guardian.glb       # Animated Chamber 3 boss (expects Idle/Running_A/2H_Melee_Attack_Chop/2H_Melee_Attack_Spin/Hit_A/Death_A)
│   ├── shrine_candles.gltf       # Save Crystal Monument
│   ├── floor_tile_large.glb      # 4x4 modular floor tile
│   ├── wall.glb / wall_arched.glb / wall_doorway.glb / wall_cracked.glb
│   └── ...
└── textures/
    ├── Bricks031_1K-JPG_Color.jpg
    ├── PavingStones036_1K-JPG_Color.jpg
    ├── Rock064_1K-JPG_Color.jpg
    └── dungeon_texture.png
```
