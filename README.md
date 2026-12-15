# Queen's Ruin

> **Game for Good 2026 (Intel AI Gaming Hackathon — Track 1: PS02 AccessQuest)**  
> **Three.js PS1 Retro-Fantasy 3D · Two-Handed MediaPipe Vision · Intel® OpenVINO™ Acceleration**

A first-person 3D retro-fantasy action-RPG inspired by *Queen's Domain* and *King's Field*. Built with real CC0 modular `.glb`/`.gltf` dungeon ruins, crisp `NearestFilter` PS1-style textures, stamina-driven sword combat, a four-boss arena gauntlet to unseal the North Sanctum Gate, and an instant **Two-Handed Accessibility Mode** powered by **Google MediaPipe** and **Intel® OpenVINO™**.

---

## Screenshots & Gameplay Preview

| Title Screen & Mode Selector | Two-Handed Accessibility HUD |
| :---: | :---: |
| ![Title Screen](img/title-screen.png) | ![Accessibility HUD](img/accessbility-hud.png) |
| *Instant toggle between Normal Keyboard Mode and Accessibility Mode* | *Left Hand = Navigation + Boss Lock-On · Right Hand = Combat Poses* |

| First Boss | Second Boss |
| :---: | :---: |
| ![Boss Arena Fight 1](img/boss1.png) | ![Boss Arena Fight 2](img/boss2.png) | ![Boss Arena Fight 3](img/boss3.png) | ![Boss Arena Fight 4](img/boss4.png) |
| Third Boss | Fourth Boss |
| :---: | :---: |
| ![Boss Arena Fight 3](img/boss3.png) | ![Boss Arena Fight 4](img/boss4.png) |
| *First-person stamina swordplay with automatic Boss Target Lock-On* | *Real-time FPS, inference latency (ms), and OpenVINO benchmark metrics in corner* |

---

## 1. Visual & Gameplay Highlights

- **Zero Primitive World Geometry:** Every wall, pillar, archway, weapon, shrine, and boss uses real CC0 `.glb` / `.gltf` models and CC0 textures (see [ASSETS_CREDITS.md](./ASSETS_CREDITS.md)).
- **PS1 Retro Render Pipeline:** Renders to a `640×360` internal buffer upscaled with `image-rendering: pixelated`, `THREE.NearestFilter` across all textures, `THREE.FogExp2` dark-crypt atmosphere, pooled particles/projectiles, and locked 60 FPS frame pacing.
- **Four Seals Courtyard & 4 Distinct Boss Arenas:**
  - **Central Courtyard:** Features a **Crystal Healing Monument** (restores full HP & Stamina) and the locked **North Sanctum Gate** requiring all 4 Arena Keys to physically unseal and open.
  1. **West Arena — The Ember Acolyte:** Stationary ranged pyromancer firing telegraphed fireballs in a 5-hit dodge-and-counter duel (*drops Key #1*).
  2. **East Arena — The Iron Warden:** Fast, heavy-armored sentinel wielding a two-handed mace with aggressive charges, overhead slams, and stagger windows (*drops Key #2*).
  3. **South Arena — The Astral Magister:** Hovering arcane caster that blinks across the arena, launches curving Soul Orb volleys, and performs low swoop dives (*drops Key #3*).
  4. **North-East Arena — The Twin Nailmasters:** Choreographed duo fight (*Brother Vael* & *Brother Kael*) featuring alternating dash-slashes and synchronized cross-arena attacks (*drops Key #4*).

---

## 2. Dual-Layer AI Architecture

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│                     WEBCAM FEED (320×240 Downscaled @ 24 Hz)                 │
└──────────────────────────────────────┬───────────────────────────────────────┘
                                       │
                 ┌─────────────────────┴─────────────────────┐
                 ▼                                           ▼
┌─────────────────────────────────┐         ┌──────────────────────────────────┐
│   ROUND 1: BROWSER MEDIAPIPE    │         │  ROUND 2: INTEL® OPENVINO™       │
│  (@mediapipe/tasks-vision WASM) │         │  (Local Python ws://localhost)   │
│  BlazePalm + 21-Point 3D Hands  │         │  Intel NPU / Arc iGPU / Core CPU │
└────────────────┬────────────────┘         └────────────────┬─────────────────┘
                 └─────────────────────┬─────────────────────┘
                                       ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                 CUSTOM ASSISTIVE AI & GAMEPLAY LAYER (60 FPS)                │
│  • Two-Handed Kinematic Classifier (Left = WASD Joystick, Right = Poses)     │
│  • Tremor-Smoothed Deadzone Filtering & Auto Boss Target Lock-On             │
│  • Latency-Adaptive Enemy Telegraph Pacing + Live Telemetry HUD              │
└──────────────────────────────────────────────────────────────────────────────┘