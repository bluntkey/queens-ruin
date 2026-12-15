export type GamePhase = 'title' | 'playing' | 'paused' | 'defeat' | 'victory';

export type ControlMode = 'keyboard' | 'accessibility';

export type GestureSubMode = 'head' | 'hand';

export type EngineMode = 'browser' | 'openvino';

export type ArenaId = 'ember' | 'iron' | 'astral' | 'twins';

export type ZoneId = 'hub' | 'sanctum_end' | ArenaId;

export interface KeyInventoryState {
  ember: boolean;
  iron: boolean;
  astral: boolean;
  twins: boolean;
  count: number;
}

export interface ActiveBossHud {
  arenaId: ArenaId;
  name: string;
  subtitle: string;
  hp: number;
  maxHp: number;
  staggered: boolean;
}

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export interface VisionSnapshot {
  detected: boolean;
  landmarks: Point3D[];
  leftHandLandmarks: Point3D[];
  rightHandLandmarks: Point3D[];
  leftStickX: number;    // -1..1 mirrored display (-1=Left/A, +1=Right/D)
  leftStickY: number;    // -1..1 mirrored display (-1=Up/W, +1=Down/S)
  leftActive: boolean;
  rightActive: boolean;
  moveForward: number;   // -1..1
  moveStrafe: number;    // -1..1
  turnYaw: number;       // -1..1
  turnPitch: number;     // -1..1
  normalSlash: boolean;  // edge trigger
  slashCharging: boolean;// true while holding mouth/fist
  slashChargePct: number;// 0..100 charge progress
  heavyHold: boolean;    // sustained hold >350ms
  dodge: boolean;        // edge trigger
  interact: boolean;     // edge trigger
  toggleLockOn: boolean; // edge trigger (Left Thumb+Index Pinch)
  recenterView: boolean; // edge trigger (1.0s Neutral / Open Palm outside combat)
  leftBadge: string;     // e.g. "W+A" or "PINCH → LOCK"
  rightBadge: string;    // e.g. "PALM · READY" or "PEACE → DODGE"
  gestureLabel: string;
  inferenceMs: number;
  sourceLabel: string;
  deviceLabel: string;
}

export interface DungeonTelemetry {
  activeEngine: string;
  deviceLabel: string;
  inferenceMs: number;
  renderFps: number;
  visionHz: number;
  activeGesture: string;
  wsConnected: boolean;
}

export interface BenchmarkResult {
  samples: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  minLatencyMs: number;
  throughputFps: number;
  engineLabel: string;
  deviceLabel: string;
}

export interface DungeonHudState {
  phase: GamePhase;
  controlMode: ControlMode;
  gestureSubMode: GestureSubMode;
  engineMode: EngineMode;
  autoInteractAssist: boolean;
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  swordChargePct: number;
  dodging: boolean;
  pointerLocked: boolean;
  zoneTitle: string;
  interactPrompt: string | null;
  statusBanner: string | null;
  keys: KeyInventoryState;
  gateOpen: boolean;
  activeBoss: ActiveBossHud | null;
  lockedBossName: string | null;
  leftBadge: string;
  rightBadge: string;
}
