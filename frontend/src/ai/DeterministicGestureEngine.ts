import { GestureSubMode, Point3D, VisionSnapshot } from '../types/game';

type RightPose = 'palm' | 'index' | 'fist' | 'peace' | 'thumbs_up' | 'other' | 'none';

/**
 * Deterministic Zero-Calibration Gesture Mapper.
 * Supports:
 * 1. Two-Handed Control ('hand' default):
 *    - LEFT HAND: Virtual Joystick (WASD Move + Edge Yaw Assist) & Thumb+Index Pinch (Lock-On Toggle)
 *    - RIGHT HAND (120ms debounced high-contrast poses):
 *      * Open Palm (5 Fingers) -> Neutral / Guard Ready
 *      * Index Finger (1 Finger) -> Normal Slash (I)
 *      * Closed Fist (Hold >350ms) -> Heavy Attack (Hold I) + live charge ring
 *      * Peace Sign (2 Fingers) -> Dodge / Quick-Step (P)
 *      * Thumbs Up -> Interact (E)
 * 2. Face / Head Fallback ('head'):
 *    - Head Tilt/Roll -> Move, Head Yaw/Pitch -> Look, Mouth -> Slash/Heavy, Brow/Nod -> Dodge, Blink -> Interact.
 */
export class DeterministicGestureEngine {
  // Face mode state
  private prevMouthOpen = false;
  private mouthOpenStartMs = 0;
  private mouthHeavyFired = false;
  private prevEyebrowHigh = false;
  private prevPitchMetric = 0.16;
  private blinkHoldStartMs = 0;
  private blinkInteractFired = false;
  private neutralHoldStartMs = 0;
  private neutralRecenterFired = false;

  // Left-hand lock-on pinch debounce state
  private leftPinchSinceMs = 0;
  private leftPinchFired = false;

  // Right-hand pose debounce & charge state (120ms stability window)
  private rightPendingPose: RightPose = 'none';
  private rightPendingSinceMs = 0;
  private rightConfirmedPose: RightPose = 'none';
  private rightActionFired = false;
  private fistStartMs = 0;
  private fistHeavyFired = false;
  private lastInteractAt = 0;

  reset() {
    this.prevMouthOpen = false;
    this.mouthOpenStartMs = 0;
    this.mouthHeavyFired = false;
    this.prevEyebrowHigh = false;
    this.prevPitchMetric = 0.16;
    this.blinkHoldStartMs = 0;
    this.blinkInteractFired = false;
    this.neutralHoldStartMs = 0;
    this.neutralRecenterFired = false;
    this.resetHands();
  }

  resetLeftHand() {
    this.leftPinchSinceMs = 0;
    this.leftPinchFired = false;
  }

  resetRightHand() {
    this.rightPendingPose = 'none';
    this.rightPendingSinceMs = 0;
    this.rightConfirmedPose = 'none';
    this.rightActionFired = false;
    this.fistStartMs = 0;
    this.fistHeavyFired = false;
  }

  resetHands() {
    this.resetLeftHand();
    this.resetRightHand();
  }

  evaluate(
    landmarks: Point3D[],
    subMode: GestureSubMode,
    nowMs: number,
    inferenceMs: number,
    sourceLabel: string,
    deviceLabel: string,
    leftHandLandmarks: Point3D[] = [],
    rightHandLandmarks: Point3D[] = []
  ): VisionSnapshot {
    if (subMode === 'head') {
      return this.evaluateFace(landmarks, nowMs, inferenceMs, sourceLabel, deviceLabel);
    }
    return this.evaluateTwoHands(
      leftHandLandmarks,
      rightHandLandmarks,
      nowMs,
      inferenceMs,
      sourceLabel,
      deviceLabel
    );
  }

  private deadzone(val: number, dz: number): number {
    if (Math.abs(val) <= dz) return 0;
    const sign = Math.sign(val);
    return Math.max(-1, Math.min(1, (val - sign * dz) / (1 - dz)));
  }

  private evaluateFace(
    lm: Point3D[],
    nowMs: number,
    inferenceMs: number,
    sourceLabel: string,
    deviceLabel: string
  ): VisionSnapshot {
    if (lm.length < 400) {
      this.reset();
      return this.emptySnapshot(inferenceMs, sourceLabel, deviceLabel);
    }

    const nose = lm[1];
    const forehead = lm[10];
    const chin = lm[152];
    const leftEye = lm[33];
    const rightEye = lm[263];
    const upperLip = lm[13];
    const lowerLip = lm[14];
    const leftLidT = lm[159];
    const leftLidB = lm[145];
    const rightLidT = lm[386];
    const rightLidB = lm[374];
    const leftBrow = lm[105];
    const rightBrow = lm[334];

    const faceH = Math.max(0.06, Math.hypot(forehead.x - chin.x, forehead.y - chin.y));
    const eyeDist = Math.max(0.05, Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y));
    const eyeMidX = (leftEye.x + rightEye.x) * 0.5;
    const eyeMidY = (leftEye.y + rightEye.y) * 0.5;

    // Head Yaw -> Turn Camera Left/Right (mirrored natural polarity, 1.8x gain, crisp 0.07 deadzone)
    // Raw camera image is un-mirrored: turning physical Left moves nose to viewer-right (+x > eyeMidX).
    const rawYaw = ((nose.x - eyeMidX) / eyeDist) * 4.5;
    const turnYaw = this.deadzone(rawYaw, 0.07);

    // Head Pitch -> Look Up/Down (wider 0.14 deadzone so forward walk lean does not pull ceiling/floor)
    const pitchMetric = (nose.y - eyeMidY) / faceH;
    const rawPitch = (0.16 - pitchMetric) * 4.2;
    const turnPitch = this.deadzone(rawPitch, 0.14);

    // Sharp downward nod detection (for secondary Dodge trigger)
    const pitchDrop = pitchMetric - this.prevPitchMetric;
    this.prevPitchMetric = pitchMetric;
    const sharpNod = pitchDrop > 0.05;

    // Head Roll Left/Right -> Strafe Left/Right (1.8x gain, crisp 0.07 deadzone)
    const roll = Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x);
    const moveStrafe = this.deadzone(-roll * 5.0, 0.07);

    // Head Lean Forward/Back -> Walk Forward/Backward (1.8x gain, crisp 0.07 deadzone)
    const forwardTilt = (nose.y - 0.52) * 6.1;
    const moveForward = this.deadzone(forwardTilt, 0.07);

    // Mouth Open -> Normal Slash (quick tap) vs Heavy Attack (wide open >350ms)
    const mouthRatio = Math.hypot(lowerLip.x - upperLip.x, lowerLip.y - upperLip.y) / faceH;
    const mouthOpen = mouthRatio > 0.085;
    const mouthWide = mouthRatio > 0.12;

    let normalSlash = false;
    let slashCharging = false;
    let slashChargePct = 0;
    let heavyHold = false;

    if (mouthOpen && !this.prevMouthOpen) {
      this.mouthOpenStartMs = nowMs;
      this.mouthHeavyFired = false;
      slashCharging = true;
    } else if (mouthOpen && this.prevMouthOpen) {
      const heldMs = nowMs - this.mouthOpenStartMs;
      slashCharging = !this.mouthHeavyFired;
      slashChargePct = Math.min(100, Math.round((heldMs / 350) * 100));
      if (mouthWide && heldMs > 350 && !this.mouthHeavyFired) {
        heavyHold = true;
        this.mouthHeavyFired = true;
        slashCharging = false;
      }
    } else if (!mouthOpen && this.prevMouthOpen) {
      if (!this.mouthHeavyFired && nowMs - this.mouthOpenStartMs < 350) {
        normalSlash = true;
      }
    }
    this.prevMouthOpen = mouthOpen;

    // Eyebrow Raise or Sharp Nod -> Dodge
    const browHeight =
      ((leftLidT.y - leftBrow.y) + (rightLidT.y - rightBrow.y)) * 0.5 / faceH;
    const eyebrowHigh = browHeight > 0.125;
    const dodge = (eyebrowHigh && !this.prevEyebrowHigh) || sharpNod;
    this.prevEyebrowHigh = eyebrowHigh;

    // 1.2-Second Eye Blink Hold -> Interact
    const eyeOpen =
      ((Math.abs(leftLidB.y - leftLidT.y) + Math.abs(rightLidB.y - rightLidT.y)) * 0.5) / faceH;
    let interact = false;
    if (eyeOpen < 0.017) {
      if (this.blinkHoldStartMs === 0) {
        this.blinkHoldStartMs = nowMs;
        this.blinkInteractFired = false;
      } else if (!this.blinkInteractFired && nowMs - this.blinkHoldStartMs >= 1200) {
        interact = true;
        this.blinkInteractFired = true;
        this.lastInteractAt = nowMs;
      }
    } else {
      this.blinkHoldStartMs = 0;
      this.blinkInteractFired = false;
    }

    // Hold Neutral Face for 1.0s -> Re-Center Camera Pitch
    let recenterView = false;
    const isNeutralFace =
      !mouthOpen &&
      !eyebrowHigh &&
      eyeOpen >= 0.017 &&
      Math.abs(turnYaw) < 0.05 &&
      Math.abs(turnPitch) < 0.05 &&
      Math.abs(moveForward) < 0.05 &&
      Math.abs(moveStrafe) < 0.05;
    if (isNeutralFace) {
      if (this.neutralHoldStartMs === 0) {
        this.neutralHoldStartMs = nowMs;
        this.neutralRecenterFired = false;
      } else if (!this.neutralRecenterFired && nowMs - this.neutralHoldStartMs >= 1000) {
        recenterView = true;
        this.neutralRecenterFired = true;
      }
    } else {
      this.neutralHoldStartMs = 0;
      this.neutralRecenterFired = false;
    }

    let gestureLabel = 'Neutral Guard';
    if (heavyHold) gestureLabel = 'Wide Mouth → Heavy Cleave';
    else if (slashCharging) gestureLabel = `Charging Mouth (${slashChargePct}%)`;
    else if (normalSlash) gestureLabel = 'Jaw Tap → Normal Slash';
    else if (dodge) gestureLabel = 'Brow/Nod → Dodge';
    else if (interact) gestureLabel = 'Blink Hold → Interact';
    else if (Math.abs(moveForward) > 0.1 || Math.abs(moveStrafe) > 0.1) gestureLabel = 'Head Tilt → Move';
    else if (Math.abs(turnYaw) > 0.1 || Math.abs(turnPitch) > 0.1) gestureLabel = 'Head Look → Camera';

    let leftBadge = 'NEUTRAL';
    if (Math.abs(moveForward) > 0.12 || Math.abs(moveStrafe) > 0.12 || Math.abs(turnYaw) > 0.12) {
      const dirs: string[] = [];
      if (moveForward > 0.12) dirs.push('W↑');
      else if (moveForward < -0.12) dirs.push('S↓');
      if (moveStrafe < -0.12) dirs.push('A←');
      else if (moveStrafe > 0.12) dirs.push('D→');
      if (turnYaw > 0.12) dirs.push('TURN ←');
      else if (turnYaw < -0.12) dirs.push('TURN →');
      leftBadge = dirs.join(' ') || 'MOVE';
    }
    const rightBadge = gestureLabel;

    return {
      detected: true,
      landmarks: lm,
      leftHandLandmarks: [],
      rightHandLandmarks: [],
      leftStickX: moveStrafe,
      leftStickY: -moveForward,
      leftActive: true,
      rightActive: true,
      moveForward,
      moveStrafe,
      turnYaw,
      turnPitch,
      normalSlash,
      slashCharging,
      slashChargePct,
      heavyHold,
      dodge,
      interact,
      toggleLockOn: false,
      recenterView,
      leftBadge,
      rightBadge,
      gestureLabel,
      inferenceMs,
      sourceLabel,
      deviceLabel,
    };
  }

  private evaluateTwoHands(
    leftLm: Point3D[],
    rightLm: Point3D[],
    nowMs: number,
    inferenceMs: number,
    sourceLabel: string,
    deviceLabel: string
  ): VisionSnapshot {
    const leftActive = leftLm.length >= 21;
    const rightActive = rightLm.length >= 21;

    if (!leftActive && !rightActive) {
      this.resetHands();
      return this.emptySnapshot(inferenceMs, sourceLabel, deviceLabel);
    }

    // ------------------------------------------------------------------------
    // A. LEFT HAND: Virtual Joystick (WASD) + Edge Yaw + Thumb-Index Pinch Lock
    // ------------------------------------------------------------------------
    let moveForward = 0;
    let moveStrafe = 0;
    let turnYaw = 0;
    let leftStickX = 0;
    let leftStickY = 0;
    let toggleLockOn = false;
    let leftBadge = 'NO HAND';

    if (leftActive) {
      const wrist = leftLm[0];
      const midMcp = leftLm[9];
      const thumbTip = leftLm[4];
      const indexTip = leftLm[8];
      const palmScale = Math.max(0.04, Math.hypot(midMcp.x - wrist.x, midMcp.y - wrist.y));

      // Mirror X to match selfie camera preview: left half comfort center = (0.28, 0.56)
      const palmMirroredX = 1 - (wrist.x + midMcp.x) * 0.5;
      const palmY = (wrist.y + midMcp.y) * 0.5;

      const rawJoyX = Math.max(-1, Math.min(1, (palmMirroredX - 0.28) / 0.17));
      const rawJoyY = Math.max(-1, Math.min(1, (palmY - 0.56) / 0.17));

      leftStickX = this.deadzone(rawJoyX, 0.24);
      leftStickY = this.deadzone(rawJoyY, 0.24);
      moveStrafe = leftStickX;
      moveForward = -leftStickY;

      // Gentle exploration yaw steering near far-left/far-right edge when not locked on
      if (Math.abs(rawJoyX) > 0.72) {
        const edgeAmt = (Math.abs(rawJoyX) - 0.72) / 0.28;
        turnYaw = -Math.sign(rawJoyX) * edgeAmt * 0.85;
      }

      // Left Thumb + Index Pinch (120ms debounce) -> Toggle / Switch Boss Lock-On
      const pinchDist = Math.hypot(thumbTip.x - indexTip.x, thumbTip.y - indexTip.y) / palmScale;
      const isPinching = pinchDist < 0.44;
      if (isPinching) {
        if (this.leftPinchSinceMs === 0) this.leftPinchSinceMs = nowMs;
        if (!this.leftPinchFired && nowMs - this.leftPinchSinceMs >= 120) {
          toggleLockOn = true;
          this.leftPinchFired = true;
        }
      } else {
        this.leftPinchSinceMs = 0;
        this.leftPinchFired = false;
      }

      const dirs: string[] = [];
      if (moveForward > 0.15) dirs.push('W');
      else if (moveForward < -0.15) dirs.push('S');
      if (moveStrafe < -0.15) dirs.push('A');
      else if (moveStrafe > 0.15) dirs.push('D');

      if (toggleLockOn) leftBadge = 'PINCH → LOCK';
      else if (dirs.length > 0) leftBadge = dirs.join('+');
      else leftBadge = 'READY';
    } else {
      this.resetLeftHand();
    }

    // ------------------------------------------------------------------------
    // B. RIGHT HAND: High-Contrast Camera Poses (120ms Debounce)
    // ------------------------------------------------------------------------
    let normalSlash = false;
    let slashCharging = false;
    let slashChargePct = 0;
    let heavyHold = false;
    let dodge = false;
    let interact = false;
    let rightBadge = 'NO HAND';

    if (rightActive) {
      const wrist = rightLm[0];
      const midMcp = rightLm[9];
      const palmScale = Math.max(0.04, Math.hypot(midMcp.x - wrist.x, midMcp.y - wrist.y));

      const isExt = (tipIdx: number, pipIdx: number, mcpIdx: number) =>
        Math.hypot(rightLm[tipIdx].x - wrist.x, rightLm[tipIdx].y - wrist.y) >
          Math.hypot(rightLm[pipIdx].x - wrist.x, rightLm[pipIdx].y - wrist.y) * 1.12 &&
        Math.hypot(rightLm[tipIdx].x - rightLm[mcpIdx].x, rightLm[tipIdx].y - rightLm[mcpIdx].y) >
          palmScale * 0.42;

      const indexExt = isExt(8, 6, 5);
      const middleExt = isExt(12, 10, 9);
      const ringExt = isExt(16, 14, 13);
      const pinkyExt = isExt(20, 18, 17);

      const thumbTip = rightLm[4];
      const thumbIp = rightLm[3];
      const indexMcp = rightLm[5];
      const thumbSpread = Math.hypot(thumbTip.x - indexMcp.x, thumbTip.y - indexMcp.y) / palmScale > 0.62;
      const thumbUpward =
        thumbSpread &&
        thumbTip.y < thumbIp.y - palmScale * 0.15 &&
        thumbTip.y < indexMcp.y - palmScale * 0.08;

      let rawPose: RightPose = 'other';
      if (thumbSpread && indexExt && middleExt && ringExt && pinkyExt) {
        rawPose = 'palm';
      } else if (!indexExt && !middleExt && !ringExt && !pinkyExt && thumbUpward) {
        rawPose = 'thumbs_up';
      } else if (!indexExt && !middleExt && !ringExt && !pinkyExt) {
        rawPose = 'fist';
      } else if (indexExt && middleExt && !ringExt && !pinkyExt) {
        rawPose = 'peace';
      } else if (indexExt && !middleExt && !ringExt && !pinkyExt) {
        rawPose = 'index';
      }

      // 120ms debounce on discrete pose transitions
      if (rawPose !== this.rightPendingPose) {
        this.rightPendingPose = rawPose;
        this.rightPendingSinceMs = nowMs;
      }
      if (nowMs - this.rightPendingSinceMs >= 120 && this.rightConfirmedPose !== rawPose) {
        this.rightConfirmedPose = rawPose;
        this.rightActionFired = false;
      }

      // Closed Fist Hold (>350ms) -> Heavy Attack with live charge progress
      if (rawPose === 'fist') {
        if (this.fistStartMs === 0) {
          this.fistStartMs = nowMs;
          this.fistHeavyFired = false;
        }
        const heldMs = nowMs - this.fistStartMs;
        if (heldMs >= 120) {
          slashCharging = !this.fistHeavyFired;
          slashChargePct = Math.min(100, Math.round((heldMs / 350) * 100));
          if (!this.fistHeavyFired && heldMs >= 350) {
            heavyHold = true;
            this.fistHeavyFired = true;
            slashCharging = false;
          }
        }
      } else {
        this.fistStartMs = 0;
        this.fistHeavyFired = false;
      }

      // Trigger discrete actions once per confirmed pose (resets when returning to Open Palm / other)
      if (!this.rightActionFired) {
        if (this.rightConfirmedPose === 'index') {
          normalSlash = true;
          this.rightActionFired = true;
        } else if (this.rightConfirmedPose === 'peace') {
          dodge = true;
          this.rightActionFired = true;
        } else if (this.rightConfirmedPose === 'thumbs_up' && nowMs - this.lastInteractAt > 550) {
          interact = true;
          this.rightActionFired = true;
          this.lastInteractAt = nowMs;
        }
      }

      if (heavyHold) rightBadge = 'FIST → HEAVY';
      else if (slashCharging) rightBadge = `FIST (${slashChargePct}%)`;
      else if (this.rightConfirmedPose === 'index') rightBadge = 'INDEX → SLASH';
      else if (this.rightConfirmedPose === 'peace') rightBadge = 'PEACE → DODGE';
      else if (this.rightConfirmedPose === 'thumbs_up') rightBadge = 'THUMBS UP → USE';
      else if (this.rightConfirmedPose === 'palm') rightBadge = 'PALM · READY';
      else rightBadge = 'GUARD';
    } else {
      this.resetRightHand();
    }

    // Hold Open Palm (5 Fingers) for 1.0s -> Re-Center Camera Pitch outside combat
    let recenterView = false;
    if (rightActive && this.rightConfirmedPose === 'palm' && Math.abs(moveForward) < 0.12 && Math.abs(moveStrafe) < 0.12) {
      if (this.neutralHoldStartMs === 0) {
        this.neutralHoldStartMs = nowMs;
        this.neutralRecenterFired = false;
      } else if (!this.neutralRecenterFired && nowMs - this.neutralHoldStartMs >= 1000) {
        recenterView = true;
        this.neutralRecenterFired = true;
      }
    } else {
      this.neutralHoldStartMs = 0;
      this.neutralRecenterFired = false;
    }

    const gestureLabel = `L:${leftBadge} · R:${rightBadge}`;

    return {
      detected: leftActive || rightActive,
      landmarks: rightActive ? rightLm : leftLm,
      leftHandLandmarks: leftLm,
      rightHandLandmarks: rightLm,
      leftStickX,
      leftStickY,
      leftActive,
      rightActive,
      moveForward,
      moveStrafe,
      turnYaw,
      turnPitch: 0,
      normalSlash,
      slashCharging,
      slashChargePct,
      heavyHold,
      dodge,
      interact,
      toggleLockOn,
      recenterView,
      leftBadge,
      rightBadge,
      gestureLabel,
      inferenceMs,
      sourceLabel,
      deviceLabel,
    };
  }

  private emptySnapshot(
    inferenceMs: number,
    sourceLabel: string,
    deviceLabel: string
  ): VisionSnapshot {
    return {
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
      gestureLabel: 'Searching...',
      inferenceMs,
      sourceLabel,
      deviceLabel,
    };
  }
}
