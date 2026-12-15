import { FaceLandmarker, FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { EngineMode, GestureSubMode, Point3D, VisionSnapshot } from '../types/game';
import { DeterministicGestureEngine } from './DeterministicGestureEngine';

const WASM_CDN =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm';
const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

/**
 * Decoupled 22-24Hz (~45ms interval) Vision Inference Pipeline.
 * Never blocks the 60 FPS Three.js render loop and pre-allocates its 320x240
 * offscreen canvas once with zero per-frame allocations.
 */
export class VisionPipeline {
  private handLandmarker: HandLandmarker | null = null;
  private faceLandmarker: FaceLandmarker | null = null;
  private delegate: 'GPU' | 'CPU' = 'GPU';
  private gestureEngine = new DeterministicGestureEngine();

  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private timerId: number | null = null;
  private running = false;

  // Pre-allocated 320x240 downscaled frame canvas (never re-allocated)
  private offscreenCanvas: HTMLCanvasElement;
  private offscreenCtx: CanvasRenderingContext2D | null;

  // OpenVINO WebSocket state
  private ws: WebSocket | null = null;
  private wsConnected = false;
  private wsDeviceLabel = 'Intel OpenVINO (Offline)';
  private wsInFlight = false;
  private latestWsLandmarks: Point3D[] = [];
  private latestWsInferenceMs = 3.2;

  private activeSubMode: GestureSubMode = 'hand';
  private activeEngineMode: EngineMode = 'browser';
  private lastVideoTime = -1;
  private visionFrameCount = 0;
  private visionClock = performance.now();
  private visionHz = 0;

  // OpenVINO optional two-hand packet buffers
  private latestWsLeftHand: Point3D[] = [];
  private latestWsRightHand: Point3D[] = [];

  // Latched edge triggers consumed once by the 60 FPS game loop
  private latchedSlash = false;
  private latchedHeavy = false;
  private latchedDodge = false;
  private latchedInteract = false;
  private latchedLockToggle = false;
  private latchedRecenter = false;

  private latestSnapshot: VisionSnapshot = {
    detected: false,
    landmarks: [],
    leftHandLandmarks: [],
    rightHandLandmarks: [],
    leftStickX: 0,
    leftStickY: 0,
    leftActive: false,
    rightActive: false,
    moveForward: 0,
    moveStrafe: 0,
    turnYaw: 0,
    turnPitch: 0,
    normalSlash: false,
    slashCharging: false,
    slashChargePct: 0,
    heavyHold: false,
    dodge: false,
    interact: false,
    toggleLockOn: false,
    recenterView: false,
    leftBadge: 'NO HAND',
    rightBadge: 'NO HAND',
    gestureLabel: 'Idle',
    inferenceMs: 0,
    sourceLabel: 'Browser MediaPipe',
    deviceLabel: 'Ready',
  };

  private onLatencySample?: (ms: number, source: string, device: string) => void;

  constructor() {
    this.offscreenCanvas = document.createElement('canvas');
    this.offscreenCanvas.width = 320;
    this.offscreenCanvas.height = 240;
    this.offscreenCtx = this.offscreenCanvas.getContext('2d', { willReadFrequently: false });
  }

  setMode(subMode: GestureSubMode, engineMode: EngineMode) {
    if (this.activeSubMode !== subMode) {
      this.activeSubMode = subMode;
      this.gestureEngine.reset();
    }
    this.activeEngineMode = engineMode;
  }

  setLatencyCallback(cb?: (ms: number, source: string, device: string) => void) {
    this.onLatencySample = cb;
  }

  async start(
    videoEl: HTMLVideoElement,
    subMode: GestureSubMode,
    engineMode: EngineMode,
    onWsStatus?: (connected: boolean, label: string) => void
  ): Promise<void> {
    this.video = videoEl;
    this.activeSubMode = subMode;
    this.activeEngineMode = engineMode;
    this.gestureEngine.reset();

    if (!this.stream) {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 24 }, facingMode: 'user' },
        audio: false,
      });
      videoEl.srcObject = this.stream;
      await videoEl.play();
    }

    await this.ensureModelLoaded(subMode);

    if (engineMode === 'openvino') {
      this.connectOpenVINO('ws://localhost:8765', onWsStatus);
    }

    if (!this.running) {
      this.running = true;
      this.timerId = window.setInterval(() => this.tickInference(), 45); // ~22 Hz
    }
  }

  async ensureModelLoaded(subMode: GestureSubMode): Promise<void> {
    if (subMode === 'hand' && this.handLandmarker) return;
    if (subMode === 'head' && this.faceLandmarker) return;

    const vision = await FilesetResolver.forVisionTasks(WASM_CDN);
    if (subMode === 'hand' && !this.handLandmarker) {
      try {
        this.handLandmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numHands: 2,
        });
        this.delegate = 'GPU';
      } catch {
        this.handLandmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate: 'CPU' },
          runningMode: 'VIDEO',
          numHands: 2,
        });
        this.delegate = 'CPU';
      }
    }

    if (subMode === 'head' && !this.faceLandmarker) {
      try {
        this.faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numFaces: 1,
        });
        this.delegate = 'GPU';
      } catch {
        this.faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate: 'CPU' },
          runningMode: 'VIDEO',
          numFaces: 1,
        });
        this.delegate = 'CPU';
      }
    }
  }

  connectOpenVINO(url = 'ws://localhost:8765', onStatus?: (ok: boolean, label: string) => void) {
    this.disconnectOpenVINO();
    try {
      const sock = new WebSocket(url);
      this.ws = sock;
      sock.onopen = () => {
        this.wsConnected = true;
        this.wsDeviceLabel = 'Intel OpenVINO (Connected)';
        onStatus?.(true, this.wsDeviceLabel);
      };
      sock.onmessage = (ev) => {
        this.wsInFlight = false;
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'hello') {
            this.wsDeviceLabel = msg.device || 'Intel OpenVINO';
            onStatus?.(true, this.wsDeviceLabel);
            return;
          }
          this.wsDeviceLabel = msg.device || this.wsDeviceLabel;
          this.latestWsInferenceMs = Number(msg.inference_ms ?? 3.2);
          this.latestWsLandmarks = msg.detected && Array.isArray(msg.landmarks) ? msg.landmarks : [];
          this.latestWsLeftHand = Array.isArray(msg.left_landmarks) ? msg.left_landmarks : [];
          this.latestWsRightHand = Array.isArray(msg.right_landmarks) ? msg.right_landmarks : [];
        } catch {
          // ignore malformed packet
        }
      };
      sock.onerror = () => {
        this.wsConnected = false;
        this.wsInFlight = false;
        this.wsDeviceLabel = 'OpenVINO Offline (Fallback: Browser MediaPipe)';
        onStatus?.(false, this.wsDeviceLabel);
      };
      sock.onclose = () => {
        this.wsConnected = false;
        this.wsInFlight = false;
        this.wsDeviceLabel = 'OpenVINO Disconnected';
        onStatus?.(false, this.wsDeviceLabel);
      };
    } catch {
      this.wsConnected = false;
    }
  }

  disconnectOpenVINO() {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.wsConnected = false;
    this.wsInFlight = false;
    this.latestWsLandmarks = [];
    this.latestWsLeftHand = [];
    this.latestWsRightHand = [];
  }

  private assignMirroredHandedness(
    allLandmarks: Array<Array<{ x: number; y: number; z?: number }>>,
    handednesses: Array<Array<{ categoryName?: string }>>
  ): { leftHand: Point3D[]; rightHand: Point3D[] } {
    if (!allLandmarks || allLandmarks.length === 0) {
      return { leftHand: [], rightHand: [] };
    }

    const toPts = (raw: Array<{ x: number; y: number; z?: number }>): Point3D[] =>
      raw.map((p) => ({ x: p.x, y: p.y, z: p.z ?? 0 }));

    let leftHand: Point3D[] = [];
    let rightHand: Point3D[] = [];

    // Raw front-facing webcam frames are un-mirrored: MediaPipe labels the user's
    // physical Left hand as 'Right' and physical Right hand as 'Left'.
    for (let i = 0; i < allLandmarks.length; i++) {
      const lm = allLandmarks[i];
      if (!lm || lm.length < 21) continue;
      const cat = handednesses[i]?.[0]?.categoryName;
      const pts = toPts(lm);

      if (cat === 'Right') {
        if (leftHand.length === 0) leftHand = pts;
        else if (rightHand.length === 0) rightHand = pts;
      } else if (cat === 'Left') {
        if (rightHand.length === 0) rightHand = pts;
        else if (leftHand.length === 0) leftHand = pts;
      } else {
        if (pts[0].x >= 0.5 && leftHand.length === 0) leftHand = pts;
        else if (rightHand.length === 0) rightHand = pts;
      }
    }

    // Ensure physical left/right consistency if 2 hands collided onto one label
    if (leftHand.length > 0 && rightHand.length > 0 && leftHand[0].x < rightHand[0].x) {
      const tmp = leftHand;
      leftHand = rightHand;
      rightHand = tmp;
    }

    return { leftHand, rightHand };
  }

  private tickInference() {
    if (!this.running || !this.video) return;
    if (this.video.videoWidth <= 0 || this.video.readyState < 2) return;

    const nowMs = performance.now();
    this.visionFrameCount += 1;
    if (nowMs - this.visionClock >= 1000) {
      this.visionHz = Math.round((this.visionFrameCount * 1000) / (nowMs - this.visionClock));
      this.visionFrameCount = 0;
      this.visionClock = nowMs;
    }

    let landmarks: Point3D[] = [];
    let leftHand: Point3D[] = [];
    let rightHand: Point3D[] = [];
    let infMs = 0;
    let sourceLabel = 'Browser MediaPipe';
    let deviceLabel = `WASM / ${this.delegate}`;

    if (
      this.activeEngineMode === 'openvino' &&
      this.wsConnected &&
      this.ws?.readyState === WebSocket.OPEN
    ) {
      if (!this.wsInFlight && this.offscreenCtx) {
        this.offscreenCtx.drawImage(this.video, 0, 0, 320, 240);
        this.wsInFlight = true;
        this.ws.send(
          JSON.stringify({
            mode: this.activeSubMode,
            frame: this.offscreenCanvas.toDataURL('image/jpeg', 0.65),
          })
        );
      }
      landmarks = this.latestWsLandmarks;
      if (this.latestWsLeftHand.length > 0 || this.latestWsRightHand.length > 0) {
        leftHand = this.latestWsLeftHand;
        rightHand = this.latestWsRightHand;
      } else if (landmarks.length >= 21) {
        if (landmarks[0].x >= 0.5) leftHand = landmarks;
        else rightHand = landmarks;
      }
      infMs = this.latestWsInferenceMs;
      sourceLabel = 'Intel OpenVINO';
      deviceLabel = this.wsDeviceLabel;
    } else if (this.offscreenCtx && this.video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = this.video.currentTime;
      // Draw to downscaled 320x240 canvas once for consistent, low-overhead inference
      this.offscreenCtx.drawImage(this.video, 0, 0, 320, 240);
      const t0 = performance.now();

      if (this.activeSubMode === 'hand' && this.handLandmarker) {
        const res = this.handLandmarker.detectForVideo(this.offscreenCanvas, nowMs);
        infMs = performance.now() - t0;
        const separated = this.assignMirroredHandedness(res.landmarks ?? [], res.handednesses ?? []);
        leftHand = separated.leftHand;
        rightHand = separated.rightHand;
        landmarks = rightHand.length > 0 ? rightHand : leftHand;
      } else if (this.activeSubMode === 'head' && this.faceLandmarker) {
        const res = this.faceLandmarker.detectForVideo(this.offscreenCanvas, nowMs);
        infMs = performance.now() - t0;
        const lm = res.faceLandmarks?.[0];
        if (lm && lm.length >= 400) {
          landmarks = lm.map((p) => ({ x: p.x, y: p.y, z: p.z ?? 0 }));
        }
      }
    } else {
      return;
    }

    const snap = this.gestureEngine.evaluate(
      landmarks,
      this.activeSubMode,
      nowMs,
      infMs,
      sourceLabel,
      deviceLabel,
      leftHand,
      rightHand
    );

    if (snap.normalSlash) this.latchedSlash = true;
    if (snap.heavyHold) this.latchedHeavy = true;
    if (snap.dodge) this.latchedDodge = true;
    if (snap.interact) this.latchedInteract = true;
    if (snap.toggleLockOn) this.latchedLockToggle = true;
    if (snap.recenterView) this.latchedRecenter = true;

    this.latestSnapshot = snap;
    if (infMs > 0) {
      this.onLatencySample?.(infMs, sourceLabel, deviceLabel);
    }
  }

  /**
   * Called at 60 FPS by the Three.js game loop. Consumes latched edge triggers
   * and returns the latest smoothed vision axes without touching MediaPipe/OpenVINO.
   */
  consumeForGameLoop(): VisionSnapshot {
    const out: VisionSnapshot = {
      ...this.latestSnapshot,
      normalSlash: this.latchedSlash,
      heavyHold: this.latchedHeavy,
      dodge: this.latchedDodge,
      interact: this.latchedInteract,
      toggleLockOn: this.latchedLockToggle,
      recenterView: this.latchedRecenter,
    };
    this.latchedSlash = false;
    this.latchedHeavy = false;
    this.latchedDodge = false;
    this.latchedInteract = false;
    this.latchedLockToggle = false;
    this.latchedRecenter = false;
    return out;
  }

  getLatestSnapshot(): VisionSnapshot {
    return this.latestSnapshot;
  }

  getVisionHz(): number {
    return this.visionHz;
  }

  isOpenVINOConnected(): boolean {
    return this.wsConnected;
  }

  stopCameraAndWorkers() {
    this.running = false;
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    this.disconnectOpenVINO();
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
    }
    this.handLandmarker?.close();
    this.faceLandmarker?.close();
    this.handLandmarker = null;
    this.faceLandmarker = null;
    this.gestureEngine.reset();
    this.latestSnapshot = {
      ...this.latestSnapshot,
      detected: false,
      landmarks: [],
      leftHandLandmarks: [],
      rightHandLandmarks: [],
      leftStickX: 0,
      leftStickY: 0,
      leftActive: false,
      rightActive: false,
      moveForward: 0,
      moveStrafe: 0,
      turnYaw: 0,
      turnPitch: 0,
      toggleLockOn: false,
      recenterView: false,
      leftBadge: 'NO HAND',
      rightBadge: 'NO HAND',
      gestureLabel: 'Idle (Keyboard Mode)',
    };
  }
}
