import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import {
  GestureConfig,
  GestureFrameResult,
  GestureName,
  HandLandmarkPoint,
  TrackedHandFrame,
} from '../types';

interface SnapTracker {
  armedUntil: number;
  armedPinchDist: number;
  armedMiddleWrist: number;
  armedMidExt: number;
  armedOtherOpen: number;
  armedRingPinkyOpen: number;
  prevPinchDist: number;
  prevTime: number;
  lastSnapTime: number;
  smoothedImpulse: number;
}

function dist2D(a: HandLandmarkPoint, b: HandLandmarkPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function dist3D(a: HandLandmarkPoint, b: HandLandmarkPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z - b.z) * 0.65);
}

/** Normalized finger extension score in [0..1] combining tip-to-wrist ratio & joint straightness */
function fingerExtension(
  lm: HandLandmarkPoint[],
  mcpIdx: number,
  pipIdx: number,
  tipIdx: number,
  palmScale: number
): number {
  const wrist = lm[0];
  const mcp = lm[mcpIdx];
  const pip = lm[pipIdx];
  const tip = lm[tipIdx];

  const tipToWrist = dist2D(tip, wrist) / palmScale;
  const pipToWrist = dist2D(pip, wrist) / palmScale;
  const ratioScore = Math.max(0, Math.min(1, (tipToWrist - 0.82) / 0.95));

  // Cosine of angle at PIP joint (1 = straight, -1 = folded)
  const v1x = mcp.x - pip.x, v1y = mcp.y - pip.y;
  const v2x = tip.x - pip.x, v2y = tip.y - pip.y;
  const l1 = Math.hypot(v1x, v1y) || 1e-4;
  const l2 = Math.hypot(v2x, v2y) || 1e-4;
  const cosAngle = -(v1x * v2x + v1y * v2y) / (l1 * l2); // +1 when collinear/straight
  const straightScore = Math.max(0, Math.min(1, (cosAngle + 0.25) / 1.15));

  const tipPastPip = tipToWrist > pipToWrist * 1.05 ? 1 : 0.35;
  return Math.max(0, Math.min(1, (ratioScore * 0.55 + straightScore * 0.45) * tipPastPip));
}

export class GestureEngine {
  private landmarker: HandLandmarker | null = null;
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private lastVideoTime = -1;

  public isReady = false;
  public isRunning = false;
  public isLoading = false;

  // Smoothed landmark buffers per slot (up to 2 hands)
  private smoothedHands: (HandLandmarkPoint[] | null)[] = [null, null];

  // Per-slot snap trackers
  private snapTrackers: [SnapTracker, SnapTracker] = [
    this.createSnapTracker(),
    this.createSnapTracker(),
  ];

  // Static pose debouncer (prevents flicker between FIST / OPEN_PALM / BACKHAND)
  private candidatePose: GestureName = 'NONE';
  private candidateSince = 0;
  private committedPose: GestureName = 'NONE';

  // Two-hand manipulation continuity state
  private prevTwoHandDist: number | null = null;
  private prevTwoHandAngle: number | null = null;
  private prevTwoHandMidY: number | null = null;

  // Index-finger cursor smoothing & pinch-click edge state
  private smoothedPointer: { x: number; y: number } | null = null;
  private wasPointerPinched = false;
  private lastPinchClickMs = 0;
  private lastPointTimeMs = -9999;

  private createSnapTracker(): SnapTracker {
    return {
      armedUntil: 0,
      armedPinchDist: 1,
      armedMiddleWrist: 0,
      armedMidExt: 0,
      armedOtherOpen: 0,
      armedRingPinkyOpen: 0,
      prevPinchDist: 0.5,
      prevTime: 0,
      lastSnapTime: 0,
      smoothedImpulse: 0,
    };
  }

  public async start(videoEl: HTMLVideoElement): Promise<void> {
    if (this.isLoading || this.isRunning) return;
    this.isLoading = true;
    this.video = videoEl;

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('当前浏览器环境不支持摄像头接口 (getUserMedia)');
      }

      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: 'user',
        },
        audio: false,
      });

      videoEl.srcObject = this.stream;
      await videoEl.play();

      if (!this.landmarker) {
        const baseUrl = import.meta.env.BASE_URL || './';
        const wasmRoot = `${baseUrl}mediapipe/wasm`;
        const modelPath = `${baseUrl}mediapipe/hand_landmarker.task`;
        const vision = await FilesetResolver.forVisionTasks(wasmRoot);
        try {
          this.landmarker = await HandLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: modelPath,
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            numHands: 2,
            minHandDetectionConfidence: 0.55,
            minHandPresenceConfidence: 0.55,
            minTrackingConfidence: 0.5,
          });
        } catch {
          // Graceful CPU WASM fallback if GPU delegate is unavailable
          this.landmarker = await HandLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: modelPath,
              delegate: 'CPU',
            },
            runningMode: 'VIDEO',
            numHands: 2,
            minHandDetectionConfidence: 0.55,
            minHandPresenceConfidence: 0.55,
            minTrackingConfidence: 0.5,
          });
        }
      }

      this.isReady = true;
      this.isRunning = true;
      this.lastVideoTime = -1;
    } catch (err) {
      this.stop();
      throw err;
    } finally {
      this.isLoading = false;
    }
  }

  public stop(): void {
    this.isRunning = false;
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
    }
    this.smoothedHands = [null, null];
    this.prevTwoHandDist = null;
    this.prevTwoHandAngle = null;
    this.prevTwoHandMidY = null;
    this.smoothedPointer = null;
    this.wasPointerPinched = false;
    this.lastPointTimeMs = -9999;
    this.committedPose = 'NONE';
    this.candidatePose = 'NONE';
    this.snapTrackers = [this.createSnapTracker(), this.createSnapTracker()];
  }

  public update(nowMs: number, cfg: GestureConfig): GestureFrameResult {
    const empty: GestureFrameResult = {
      hands: [],
      activeGesture: 'NONE',
      snapTriggered: false,
      opennessMeter: 0,
      snapImpulseMeter: 0,
      backhandMeter: 0,
      twoHandScaleDelta: 0,
      twoHandYawDelta: 0,
      twoHandPitchDelta: 0,
      singleHandOffset: null,
      pointerPos: null,
      pointerPinchClick: false,
    };

    if (!this.isRunning || !this.landmarker || !this.video || this.video.readyState < 2) {
      return empty;
    }

    if (this.video.currentTime === this.lastVideoTime) {
      if (!this.lastCachedResult) return empty;
      // Never replay one-shot rising edges on duplicate 60fps frames between 30fps webcam frames
      return {
        ...this.lastCachedResult,
        snapTriggered: false,
        pointerPinchClick: false,
      };
    }
    this.lastVideoTime = this.video.currentTime;

    const detection = this.landmarker.detectForVideo(this.video, nowMs);
    const rawList = detection.landmarks ?? [];
    const handednessList = detection.handedness ?? [];

    const trackedHands: TrackedHandFrame[] = [];
    let anySnapTriggered = false;
    let peakOpenness = 0;
    let peakSnapImpulse = 0;
    let peakBackhand = 0;

    for (let h = 0; h < Math.min(2, rawList.length); h++) {
      const rawLm = rawList[h];
      // Mirror X so landmarks match the mirrored selfie video & user's intuitive motion
      const mirrored: HandLandmarkPoint[] = rawLm.map((pt) => ({
        x: 1 - pt.x,
        y: pt.y,
        z: pt.z,
      }));

      // Smooth 21 keypoints with adaptive exponential filter
      let sm = this.smoothedHands[h];
      if (!sm) {
        sm = mirrored.map((p) => ({ ...p }));
        this.smoothedHands[h] = sm;
      } else {
        for (let k = 0; k < 21; k++) {
          const speed = Math.hypot(mirrored[k].x - sm[k].x, mirrored[k].y - sm[k].y);
          // Faster movement => higher alpha (responsive on snaps); slow => silky smooth
          const alpha = Math.min(0.82, Math.max(0.32, 0.34 + speed * 4.5));
          sm[k].x += (mirrored[k].x - sm[k].x) * alpha;
          sm[k].y += (mirrored[k].y - sm[k].y) * alpha;
          sm[k].z += (mirrored[k].z - sm[k].z) * alpha;
        }
      }

      const rawLabel = handednessList[h]?.[0]?.categoryName === 'Right' ? 'Right' : 'Left';
      const palmScale = Math.max(0.055, dist2D(sm[0], sm[9]));

      // Compute 4 finger extensions + thumb extension
      const idxExt = fingerExtension(sm, 5, 6, 8, palmScale);
      const midExt = fingerExtension(sm, 9, 10, 12, palmScale);
      const rngExt = fingerExtension(sm, 13, 14, 16, palmScale);
      const pnkExt = fingerExtension(sm, 17, 18, 20, palmScale);
      const thumbSpread = Math.max(0, Math.min(1, (dist2D(sm[4], sm[17]) / palmScale - 0.65) / 1.1));
      const openness = idxExt * 0.26 + midExt * 0.26 + rngExt * 0.22 + pnkExt * 0.16 + thumbSpread * 0.10;

      // Back-of-hand orientation check using mirrored palm triangle cross product:
      // Physical Right hand (MediaPipe raw 'Left'): palm => crossZ > 0, backhand => crossZ < 0
      // Physical Left hand (MediaPipe raw 'Right'): palm => crossZ < 0, backhand => crossZ > 0
      const v1x = sm[5].x - sm[0].x, v1y = sm[5].y - sm[0].y;
      const v2x = sm[17].x - sm[0].x, v2y = sm[17].y - sm[0].y;
      const crossZ = (v1x * v2y - v1y * v2x) / (palmScale * palmScale);
      const signedBack = rawLabel === 'Left' ? -crossZ : crossZ;
      const backScore = Math.max(0, Math.min(1, (signedBack - 0.08) / 0.55));
      const isBackhand = signedBack > 0.22;

      // --- Anti-False-Trigger Finger Snap Detector ---
      const tracker = this.snapTrackers[h];
      const pinchDist = dist3D(sm[4], sm[12]) / palmScale;
      const idxWrist = dist2D(sm[8], sm[0]) / palmScale;
      const middleWrist = dist2D(sm[12], sm[0]) / palmScale;
      const rngWrist = dist2D(sm[16], sm[0]) / palmScale;
      const pnkWrist = dist2D(sm[20], sm[0]) / palmScale;
      const otherOpen = (idxExt + rngExt + pnkExt) / 3;
      const ringPinkyOpen = (rngExt + pnkExt) * 0.5;
      const dtSec = tracker.prevTime > 0 ? Math.max(0.012, (nowMs - tracker.prevTime) / 1000) : 0.033;
      const pinchVel = (pinchDist - tracker.prevPinchDist) / dtSec;

      // Detect POINT posture early so resting thumb against curled middle NEVER arms a snap!
      const isThreeCurledNow = midExt <= 0.58 && rngExt <= 0.56 && pnkExt <= 0.58;
      const idxDominatesNow = idxWrist > Math.max(middleWrist, rngWrist, pnkWrist) * 1.15;
      const tipThumbIdx = dist2D(sm[4], sm[8]) / palmScale;
      const tipThumbIdxPip = dist2D(sm[4], sm[6]) / palmScale;
      const isPinchingIdxNow = tipThumbIdx < 0.42 || tipThumbIdxPip < 0.34;
      const isPointingNow =
        rawList.length === 1 &&
        isThreeCurledNow &&
        (
          (idxExt >= 0.46 && (idxExt - midExt >= 0.14 || idxDominatesNow)) ||
          (this.committedPose === 'POINT' && idxExt >= 0.32 && isPinchingIdxNow)
        );

      if (isPointingNow) {
        this.lastPointTimeMs = nowMs;
        tracker.armedUntil = 0;
        tracker.armedPinchDist = 1;
      }

      // Suppress snap during two-hand mode, during POINT, and for 550ms after exiting POINT
      // so transitioning POINT -> OPEN_PALM to rotate a selected part NEVER falsely snaps!
      const snapBlocked =
        rawList.length >= 2 ||
        isPointingNow ||
        nowMs - this.lastPointTimeMs < 550;

      // Phase 1: Arm only when thumb(4) and raised middle(12) pinch tightly while hand isn't wide open
      if (snapBlocked) {
        tracker.armedUntil = 0;
        tracker.armedPinchDist = 1;
      } else if (pinchDist < cfg.snapPinchDist && otherOpen < 0.62 && middleWrist > 0.90) {
        const wasArmed = nowMs <= tracker.armedUntil;
        tracker.armedUntil = nowMs + 380;
        if (!wasArmed) {
          tracker.armedPinchDist = pinchDist;
          tracker.armedMiddleWrist = middleWrist;
          tracker.armedMidExt = midExt;
          tracker.armedOtherOpen = otherOpen;
          tracker.armedRingPinkyOpen = ringPinkyOpen;
        } else {
          tracker.armedPinchDist = Math.min(pinchDist, tracker.armedPinchDist);
          tracker.armedMiddleWrist = Math.max(middleWrist, tracker.armedMiddleWrist);
          tracker.armedMidExt = Math.max(midExt, tracker.armedMidExt);
          tracker.armedOtherOpen = Math.min(otherOpen, tracker.armedOtherOpen);
          tracker.armedRingPinkyOpen = Math.min(ringPinkyOpen, tracker.armedRingPinkyOpen);
        }
      }

      const isArmed = !snapBlocked && nowMs <= tracker.armedUntil;
      let rawImpulse = 0;

      // Phase 2: Impulsive release edge WITH strict biomechanical anti-open-hand veto!
      // On a true finger snap, the middle finger MUST plunge INWARD toward the palm (middleDrop >= 0.02,
      // midExt does NOT extend outward) while ring/pinky/other fingers do NOT fan open.
      if (isArmed && pinchVel > 0) {
        const deltaPinch = pinchDist - tracker.armedPinchDist;
        const middleDrop = tracker.armedMiddleWrist - middleWrist;
        const midExtRise = midExt - tracker.armedMidExt;
        const otherSpreadDelta = otherOpen - tracker.armedOtherOpen;
        const ringPinkyDelta = ringPinkyOpen - tracker.armedRingPinkyOpen;

        const isOpeningHand =
          middleDrop < 0.02 ||
          midExtRise > 0.14 ||
          otherSpreadDelta > 0.20 ||
          ringPinkyDelta > 0.22 ||
          openness >= cfg.openThreshold - 0.06;

        if (!isOpeningHand) {
          const plungeBonus = middleDrop > 0.08 ? 1.25 : 1.0;
          rawImpulse = pinchVel * plungeBonus;

          if (
            rawImpulse >= cfg.snapVelocity &&
            deltaPinch >= 0.14 &&
            nowMs - tracker.lastSnapTime > 1100
          ) {
            anySnapTriggered = true;
            tracker.lastSnapTime = nowMs;
            tracker.armedUntil = 0;
            tracker.armedPinchDist = 1;
          }
        } else if (midExtRise > 0.18 || ringPinkyDelta > 0.25) {
          // Immediately disarm once hand clearly starts opening outward
          tracker.armedUntil = 0;
          tracker.armedPinchDist = 1;
        }
      }

      tracker.smoothedImpulse = Math.max(rawImpulse, tracker.smoothedImpulse * 0.84);
      tracker.prevPinchDist = pinchDist;
      tracker.prevTime = nowMs;

      if (openness > peakOpenness) peakOpenness = openness;
      if (tracker.smoothedImpulse > peakSnapImpulse) peakSnapImpulse = tracker.smoothedImpulse;
      if (backScore > peakBackhand) peakBackhand = backScore;

      trackedHands.push({
        handedness: rawLabel === 'Left' ? 'Right' : 'Left', // User-perceived handedness
        landmarks: sm,
        openness,
        isBackhand,
        snapArmed: isArmed,
        snapImpulse: tracker.smoothedImpulse,
        palmCenter: { x: sm[9].x, y: sm[9].y },
      });
    }

    // Clear unused hand smoothing slots
    for (let h = trackedHands.length; h < 2; h++) {
      this.smoothedHands[h] = null;
    }

    // Determine high-level gesture & continuous 3D manipulation
    let twoHandScaleDelta = 0;
    let twoHandYawDelta = 0;
    let twoHandPitchDelta = 0;
    let singleHandOffset: { x: number; y: number } | null = null;
    let pointerPos: { x: number; y: number } | null = null;
    let pointerPinchClick = false;
    let rawPose: GestureName = 'NONE';

    if (trackedHands.length === 2) {
      const a = trackedHands[0].palmCenter;
      const b = trackedHands[1].palmCenter;
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      const midY = (a.y + b.y) * 0.5;

      if (this.prevTwoHandDist !== null && this.prevTwoHandAngle !== null && this.prevTwoHandMidY !== null) {
        twoHandScaleDelta = (dist - this.prevTwoHandDist) * 7.5;
        let dAng = angle - this.prevTwoHandAngle;
        if (dAng > Math.PI) dAng -= Math.PI * 2;
        if (dAng < -Math.PI) dAng += Math.PI * 2;
        twoHandYawDelta = dAng * 1.85;
        twoHandPitchDelta = (midY - this.prevTwoHandMidY) * 2.2;
      }
      this.prevTwoHandDist = dist;
      this.prevTwoHandAngle = angle;
      this.prevTwoHandMidY = midY;
      this.smoothedPointer = null;
      this.wasPointerPinched = false;
      rawPose = 'TWO_HANDS';
    } else {
      this.prevTwoHandDist = null;
      this.prevTwoHandAngle = null;
      this.prevTwoHandMidY = null;

      if (trackedHands.length === 1) {
        const primary = trackedHands[0];
        const lm = primary.landmarks;
        const palmScale = Math.max(0.055, dist2D(lm[0], lm[9]));
        const idxExt = fingerExtension(lm, 5, 6, 8, palmScale);
        const midExt = fingerExtension(lm, 9, 10, 12, palmScale);
        const rngExt = fingerExtension(lm, 13, 14, 16, palmScale);
        const pnkExt = fingerExtension(lm, 17, 18, 20, palmScale);

        // Index-finger laser pointer detection:
        // Works whether palm OR back/side of hand faces camera, and NEVER blocked by thumb resting near curled middle!
        const idxWrist = dist2D(lm[8], lm[0]) / palmScale;
        const midWrist = dist2D(lm[12], lm[0]) / palmScale;
        const rngWrist = dist2D(lm[16], lm[0]) / palmScale;
        const pnkWrist = dist2D(lm[20], lm[0]) / palmScale;
        const idxDominates = idxWrist > Math.max(midWrist, rngWrist, pnkWrist) * 1.15;

        const isThreeCurled = midExt <= 0.58 && rngExt <= 0.56 && pnkExt <= 0.58;
        const tipThumbToIdxTip = dist2D(lm[4], lm[8]) / palmScale;
        const tipThumbToIdxPip = dist2D(lm[4], lm[6]) / palmScale;
        const isPinchingNow = tipThumbToIdxTip < 0.42 || tipThumbToIdxPip < 0.34;

        const isPointing =
          isThreeCurled &&
          (
            (idxExt >= 0.46 && (idxExt - midExt >= 0.14 || idxDominates)) ||
            (this.committedPose === 'POINT' && idxExt >= 0.32 && isPinchingNow)
          );

        if (isPointing) {
          // Suppress snap-armed visual halo while actively pointing with index finger
          primary.snapArmed = false;
        }

        singleHandOffset = {
          x: (primary.palmCenter.x - 0.5) * 2,
          y: (primary.palmCenter.y - 0.5) * 2,
        };

        if (anySnapTriggered) {
          rawPose = 'SNAP';
          this.smoothedPointer = null;
        } else if (isPointing) {
          rawPose = 'POINT';
          // Extra-silky adaptive smoothing on index fingertip (lm[8]) for surgical aiming
          const rawX = lm[8].x;
          const rawY = lm[8].y;
          if (!this.smoothedPointer) {
            this.smoothedPointer = { x: rawX, y: rawY };
          } else {
            const spd = Math.hypot(rawX - this.smoothedPointer.x, rawY - this.smoothedPointer.y);
            // Freeze jitter when hovering steadily; stay responsive when sweeping across screen
            const a = Math.min(0.68, Math.max(0.14, 0.14 + spd * 5.2));
            this.smoothedPointer.x += (rawX - this.smoothedPointer.x) * a;
            this.smoothedPointer.y += (rawY - this.smoothedPointer.y) * a;
          }
          pointerPos = { x: this.smoothedPointer.x, y: this.smoothedPointer.y };

          // Rising-edge pinch-click trigger (thumb tip touches index tip or PIP side)
          if (isPinchingNow && !this.wasPointerPinched && nowMs - this.lastPinchClickMs > 550) {
            pointerPinchClick = true;
            this.lastPinchClickMs = nowMs;
          }
          this.wasPointerPinched = isPinchingNow;
        } else {
          this.smoothedPointer = null;
          this.wasPointerPinched = false;
          if (primary.isBackhand && primary.openness < 0.72) {
            rawPose = 'BACKHAND';
          } else if (primary.openness <= cfg.fistThreshold) {
            rawPose = 'FIST';
          } else if (primary.openness >= cfg.openThreshold) {
            rawPose = 'OPEN_PALM';
          }
        }
      } else {
        this.smoothedPointer = null;
        this.wasPointerPinched = false;
      }
    }

    // Debounce static poses (use snappy 50ms debounce for POINT so finger cursor appears immediately!)
    const requiredHoldMs = rawPose === 'POINT' ? 50 : cfg.holdMs;
    if (anySnapTriggered) {
      this.committedPose = 'SNAP';
      this.candidatePose = 'SNAP';
      this.candidateSince = nowMs;
    } else if (rawPose === 'TWO_HANDS') {
      this.committedPose = 'TWO_HANDS';
      this.candidatePose = 'TWO_HANDS';
      this.candidateSince = nowMs;
    } else if (rawPose !== this.candidatePose) {
      this.candidatePose = rawPose;
      this.candidateSince = nowMs;
    } else if (nowMs - this.candidateSince >= requiredHoldMs) {
      this.committedPose = rawPose;
    }

    const result: GestureFrameResult = {
      hands: trackedHands,
      activeGesture: this.committedPose,
      snapTriggered: anySnapTriggered,
      opennessMeter: peakOpenness,
      snapImpulseMeter: peakSnapImpulse,
      backhandMeter: peakBackhand,
      twoHandScaleDelta,
      twoHandYawDelta,
      twoHandPitchDelta,
      singleHandOffset,
      pointerPos: this.committedPose === 'POINT' ? pointerPos : null,
      pointerPinchClick: this.committedPose === 'POINT' && pointerPinchClick,
    };
    this.lastCachedResult = result;
    return result;
  }

  private lastCachedResult: GestureFrameResult | null = null;
}
