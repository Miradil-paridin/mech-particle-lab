export type GestureName =
  | 'NONE'
  | 'FIST'
  | 'OPEN_PALM'
  | 'SNAP'
  | 'BACKHAND'
  | 'TWO_HANDS';

export type ShowcaseMode = 'assembled' | 'exploded' | 'slow_explain';

export interface PartSpecItem {
  label: string;
  value: string;
}

export interface MechanicalPartMeta {
  /** Logical callout/card id (0..N-1) */
  id: number;
  /** Which GPU partMatrix indices belong to this logical part (for highlighting) */
  matrixIndices: number[];
  /** Primary matrix index used to project the 3D callout anchor */
  anchorMatrixIndex: number;
  /** Anchor offset in that part's local coordinate space */
  anchorLocalPos: [number, number, number];
  /** Preferred 2D label offset direction hint (x: -1 left | +1 right, y bias) */
  labelHint: [number, number];
  name: string;
  enName: string;
  shortTag: string;
  accentColor: string;
  principle: string;
  formula: string;
  specs: PartSpecItem[];
  courses: string[];
}

export interface ParticleGeometryData {
  /** Packed per-particle static attributes:
   *  localPos (3) + explodeOffset (3) + targetColor (3) + partMeta (2: matrixIdx, sizeMult)
   *  = 11 floats per particle
   */
  data: Float32Array;
  particleCount: number;
}

export interface MechanicalModelDef {
  id: string;
  name: string;
  category: string;
  pipeline: string;
  defaultYaw: number;
  defaultPitch: number;
  defaultZoom: number;
  parts: MechanicalPartMeta[];
  /** Generate 200k particle static buffer */
  buildParticles: (count: number) => ParticleGeometryData;
  /** Fill up to 16 4x4 column-major matrices (length = 16 * 16 = 256 floats) */
  updateKinematics: (
    timeSec: number,
    explode: number,
    outMatrices: Float32Array
  ) => void;
}

export interface GestureConfig {
  fistThreshold: number;      // openness below this => FIST
  openThreshold: number;      // openness above this => OPEN_PALM
  snapPinchDist: number;      // thumb-middle normalized dist to arm snap
  snapVelocity: number;       // normalized velocity impulse required for snap
  holdMs: number;             // debounce hold time for static poses
  kinematicSpeed: number;     // base animation speed multiplier
  cameraOpacity: number;      // 0..0.55 subtle webcam overlay opacity
  particleCount: number;      // 80000..200000
}

export interface HandLandmarkPoint {
  x: number;
  y: number;
  z: number;
}

export interface TrackedHandFrame {
  handedness: 'Left' | 'Right';
  landmarks: HandLandmarkPoint[];
  openness: number;
  isBackhand: boolean;
  snapArmed: boolean;
  snapImpulse: number;
  palmCenter: { x: number; y: number };
}

export interface GestureFrameResult {
  hands: TrackedHandFrame[];
  activeGesture: GestureName;
  snapTriggered: boolean;
  opennessMeter: number;
  snapImpulseMeter: number;
  backhandMeter: number;
  /** Continuous manipulation deltas / targets */
  twoHandScaleDelta: number;
  twoHandYawDelta: number;
  twoHandPitchDelta: number;
  singleHandOffset: { x: number; y: number } | null;
}

export const DEFAULT_GESTURE_CONFIG: GestureConfig = {
  fistThreshold: 0.34,
  openThreshold: 0.72,
  snapPinchDist: 0.30,
  snapVelocity: 1.55,
  holdMs: 180,
  kinematicSpeed: 1.0,
  cameraOpacity: 0.24,
  particleCount: 200000,
};
