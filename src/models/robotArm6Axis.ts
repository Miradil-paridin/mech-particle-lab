import { MechanicalModelDef, MechanicalPartMeta, ParticleGeometryData } from '../types';
import {
  copyMat4,
  createMat4,
  multiplyMat4,
  setIdentity,
  setRotationX,
  setRotationY,
  setRotationZ,
  setTranslation,
} from '../math/mat4';
import {
  ParticleWriter,
  RGB,
  brightenRGB,
  sampleBox,
  sampleCylinder,
  sampleSpurGearX,
  sampleTorus,
} from './primitives';

const COL_BASE_CYAN: RGB   = [0.28, 0.72, 1.00];
const COL_TURRET_SKY: RGB  = [0.36, 0.86, 0.98];
const COL_HARMONIC_GLD: RGB = [1.00, 0.78, 0.26];
const COL_ARM_STEEL: RGB   = [0.44, 0.80, 1.00];
const COL_ELBOW_ORG: RGB   = [1.00, 0.46, 0.24];
const COL_FOREARM_ICE: RGB = [0.64, 0.88, 1.00];
const COL_WRIST_VIO: RGB   = [0.78, 0.50, 1.00];
const COL_GRIPPER_WHT: RGB = [0.90, 0.96, 1.00];

const PARTS: MechanicalPartMeta[] = [
  {
    id: 0,
    matrixIndices: [0],
    anchorMatrixIndex: 0,
    anchorLocalPos: [0.0, 0.25, 0.55],
    labelHint: [-1, 0.82],
    name: '铸造固定底座 (Base)',
    enName: 'Cast Iron Pedestal',
    shortTag: '固定底座 · 抗倾覆',
    accentColor: '#48b8ff',
    principle:
      '通过地脚螺栓与地面刚性固联，承受整机运动时产生的动态倾覆力矩与惯性反力，底部集成重型交叉滚子轴承支承腰部回转。',
    formula: 'M_base = ∑(m_i · g · r_i + I_i · α_i)',
    specs: [
      { label: '支承轴承', value: '交叉滚子轴承（高刚度无游隙）' },
      { label: '重复定位基准', value: '±0.02 mm 整机基准面' },
    ],
    courses: ['机械设计', '理论力学', '机器人学导论'],
  },
  {
    id: 1,
    matrixIndices: [1],
    anchorMatrixIndex: 1,
    anchorLocalPos: [-0.36, 0.35, 0.0],
    labelHint: [-1, 0.36],
    name: 'J1 腰部回转塔座',
    enName: 'Axis-1 Waist Turret',
    shortTag: 'J1 轴 · ±170° 回转',
    accentColor: '#5cdbff',
    principle:
      '由伺服电机与 RV 摆线针轮减速器驱动绕竖直轴全周回转，决定工业机械臂水平工作空间包络范围。',
    formula: 'T₀¹(q₁) = Rot_y(q₁) · Trans(0, d₁, 0)',
    specs: [
      { label: '驱动构型', value: '交流伺服 + RV 精密减速器' },
      { label: '运动范围', value: '±170° / 最大角速度 210°/s' },
    ],
    courses: ['机器人学', '机电传动控制', '自动控制原理'],
  },
  {
    id: 2,
    matrixIndices: [2],
    anchorMatrixIndex: 2,
    anchorLocalPos: [0.0, 0.0, 0.42],
    labelHint: [-1, -0.16],
    name: 'J2 肩部谐波减速关节',
    enName: 'Shoulder Harmonic Drive',
    shortTag: 'J2 肩关节 · 零背隙',
    accentColor: '#ffc842',
    principle:
      '利用柔性齿轮（柔轮）在椭圆波发生器作用下的周期性弹性变形与刚轮啮合，单级即可获得 50~160 超大减速比与近零回程间隙。',
    formula: 'i = -Z_f / (Z_c - Z_f)   (谐波减速器少齿差传动)',
    specs: [
      { label: '核心三件', value: '波发生器 + 柔轮 + 刚轮' },
      { label: '回程间隙', value: '≤ 1 arcmin（精密伺服级）' },
    ],
    courses: ['机械原理', '精密机械设计', '机器人机构学'],
  },
  {
    id: 3,
    matrixIndices: [3],
    anchorMatrixIndex: 3,
    anchorLocalPos: [-0.22, 0.65, 0.0],
    labelHint: [-1, -0.68],
    name: '拓扑优化大臂连杆',
    enName: 'Lower Arm Link (L1)',
    shortTag: '大臂 · 轻量化刚度',
    accentColor: '#70ccff',
    principle:
      '采用空心箱形铸铝截面与拓扑加强筋设计，在严格控制转动惯量以提升加减速响应的同时，避免高速启停时的柔性末端颤振。',
    formula: 'ω_n = √(3EI / mL³)   (悬臂连杆一阶固有频率)',
    specs: [
      { label: '结构材料', value: '高强铝合金 / 中空走线腔' },
      { label: '连杆长度', value: 'L₁ = 620 mm' },
    ],
    courses: ['材料力学', '有限元分析 (FEA)', '机械振动'],
  },
  {
    id: 4,
    matrixIndices: [4],
    anchorMatrixIndex: 4,
    anchorLocalPos: [0.0, 0.25, 0.25],
    labelHint: [1, -0.76],
    name: 'J3/J4 肘部双轴驱动模块',
    enName: 'Elbow Servo Module',
    shortTag: 'J3/J4 · 俯仰+滚转',
    accentColor: '#ff753d',
    principle:
      '集成了肘部俯仰轴（J3）与小臂轴向滚转轴（J4），电机后置配重设计有效减小肩关节重力矩，显著提升整机动态性能。',
    formula: 'p_wrist = p_J2 + R(q₁,q₂)·[0, L₁, 0]ᵀ + R(q₁,q₂+q₃)·[L₂, 0, 0]ᵀ',
    specs: [
      { label: '位置解耦', value: '前 3 轴定末端空间位置 (X,Y,Z)' },
      { label: '编码器', value: '23-bit 绝对值光电编码器' },
    ],
    courses: ['机器人学', '控制工程基础', '测试技术'],
  },
  {
    id: 5,
    matrixIndices: [5, 6],
    anchorMatrixIndex: 6,
    anchorLocalPos: [0.15, 0.16, 0.0],
    labelHint: [1, -0.14],
    name: '小臂与 J5/J6 球形手腕',
    enName: 'Forearm & Spherical Wrist',
    shortTag: 'J5/J6 · Pieper 解耦腕',
    accentColor: '#c780ff',
    principle:
      'J4/J5/J6 三轴线交于手腕中心一点构成球形腕（满足 Pieper 准则），使六轴逆运动学存在解析封闭解，实现实时毫秒级轨迹插补。',
    formula: 'T₀⁶ = T₀¹ · T₁² · T₂³ · T₃⁴ · T₄⁵ · T₅⁶   (D-H 齐次变换链)',
    specs: [
      { label: '自由度分配', value: '后 3 轴纯控姿态 (Roll/Pitch/Yaw)' },
      { label: '运动学特性', value: '满足 Pieper 解析逆解条件' },
    ],
    courses: ['机器人学', '线性代数与空间几何', '数控与插补技术'],
  },
  {
    id: 6,
    matrixIndices: [7, 8],
    anchorMatrixIndex: 7,
    anchorLocalPos: [0.22, 0.12, 0.0],
    labelHint: [1, 0.56],
    name: '精密伺服平行夹爪',
    enName: 'Servo Parallel Gripper',
    shortTag: '末端执行器 · 力位控制',
    accentColor: '#e6f5ff',
    principle:
      '安装于 ISO 9409 标准末端法兰，通过齿轮齿条或滚珠丝杠驱动双指同步平行开合，配合电流环力控实现柔性无损抓取。',
    formula: 'F_clamp = (2π · η · T_motor) / P_h   (丝杠夹持力变换)',
    specs: [
      { label: '重复抓持精度', value: '±0.01 mm 双向平行导轨' },
      { label: '应用场景', value: '精密装配 / CNC 自动上下料' },
    ],
    courses: ['机电一体化系统设计', '智能制造技术', '传感与检测'],
  },
];

// Reusable scratch matrices to keep per-frame kinematics GC-free
const mA = createMat4();
const mB = createMat4();
const mT = createMat4();
const mR = createMat4();

function buildParticles(count: number): ParticleGeometryData {
  const w = new ParticleWriter(count, 202603);

  // Matrix index map:
  // 0: Fixed pedestal base (local origin at base bottom y=0 -> top y=0.52)
  // 1: J1 waist turret (local origin at turret bottom y=0 -> shoulder pivot at y=0.60)
  // 2: J2 shoulder harmonic drive (centered at shoulder pivot (0,0,0), cylinder along Z)
  // 3: Lower arm link (origin at J2 pivot (0,0,0), extends along +Y up to L1=1.28)
  // 4: J3/J4 elbow servo module (origin at elbow pivot (0,0,0))
  // 5: Forearm hollow tube (origin at elbow, extends along +X up to L2=1.12)
  // 6: J5/J6 spherical wrist + ISO flange (origin at wrist center (0,0,0), flange at x=+0.34)
  // 7: Left parallel gripper jaw (mounted at flange +X, slides along +Y)
  // 8: Right parallel gripper jaw (mounted at flange +X, slides along -Y)

  // 0. Cast Iron Pedestal Base (~13%)
  sampleCylinder(w, Math.floor(count * 0.065), {
    axis: 'y', cx: 0, cy: 0.09, cz: 0,
    rInner: 0.25, rOuter: 0.78, length: 0.18,
    ribCount: 8,
    color: COL_BASE_CYAN, matrixIdx: 0,
  });
  sampleCylinder(w, Math.floor(count * 0.048), {
    axis: 'y', cx: 0, cy: 0.34, cz: 0,
    rInner: 0.34, rOuter: 0.56, length: 0.36,
    color: COL_BASE_CYAN, matrixIdx: 0,
  });
  // Glowing cross-roller slew bearing ring at top of base
  sampleTorus(w, Math.floor(count * 0.017), {
    axis: 'y', cx: 0, cy: 0.52, cz: 0,
    majorR: 0.48, minorR: 0.045,
    color: [0.72, 0.96, 1.0], matrixIdx: 0,
  });

  // 1. J1 Waist Turret (~12%)
  sampleCylinder(w, Math.floor(count * 0.055), {
    axis: 'y', cx: 0, cy: 0.22, cz: 0,
    rInner: 0.18, rOuter: 0.46, length: 0.40,
    color: COL_TURRET_SKY, matrixIdx: 1,
  });
  // Twin vertical shoulder clevis cheeks supporting J2
  sampleBox(w, Math.floor(count * 0.032), {
    cx: 0.02, cy: 0.50, cz: 0.30, sx: 0.46, sy: 0.44, sz: 0.14,
    color: COL_TURRET_SKY, matrixIdx: 1,
  });
  sampleBox(w, Math.floor(count * 0.032), {
    cx: 0.02, cy: 0.50, cz: -0.30, sx: 0.46, sy: 0.44, sz: 0.14,
    color: COL_TURRET_SKY, matrixIdx: 1,
  });

  // 2. J2 Shoulder Harmonic Drive (~13%)
  sampleCylinder(w, Math.floor(count * 0.068), {
    axis: 'z', cx: 0, cy: 0, cz: 0,
    rInner: 0.14, rOuter: 0.36, length: 0.68,
    ribCount: 12,
    color: COL_HARMONIC_GLD,
    edgeColor: [1.0, 0.94, 0.62],
    matrixIdx: 2,
  });
  // Glowing flexspline & wave-generator harmonic rings on front & rear
  sampleTorus(w, Math.floor(count * 0.030), {
    axis: 'z', cx: 0, cy: 0, cz: 0.35,
    majorR: 0.28, minorR: 0.042,
    color: [1.0, 0.92, 0.50], matrixIdx: 2,
  });
  sampleTorus(w, Math.floor(count * 0.030), {
    axis: 'z', cx: 0, cy: 0, cz: -0.35,
    majorR: 0.28, minorR: 0.042,
    color: [1.0, 0.92, 0.50], matrixIdx: 2,
  });

  // 3. Lower Arm Link L1 = 1.28 (~16%)
  // Main box-section structural beam along +Y
  sampleBox(w, Math.floor(count * 0.095), {
    cx: 0, cy: 0.64, cz: 0, sx: 0.30, sy: 1.18, sz: 0.28,
    edgeRatio: 0.36,
    color: COL_ARM_STEEL, matrixIdx: 3,
  });
  // Twin reinforcement side rails along +Y
  sampleBox(w, Math.floor(count * 0.032), {
    cx: 0, cy: 0.64, cz: 0.17, sx: 0.14, sy: 1.04, sz: 0.06,
    color: brightenRGB(COL_ARM_STEEL, 1.18), matrixIdx: 3,
  });
  sampleBox(w, Math.floor(count * 0.032), {
    cx: 0, cy: 0.64, cz: -0.17, sx: 0.14, sy: 1.04, sz: 0.06,
    color: brightenRGB(COL_ARM_STEEL, 1.18), matrixIdx: 3,
  });

  // 4. J3/J4 Elbow Servo Module (~13%)
  sampleCylinder(w, Math.floor(count * 0.064), {
    axis: 'z', cx: 0, cy: 0, cz: 0,
    rInner: 0.10, rOuter: 0.29, length: 0.56,
    ribCount: 10,
    color: COL_ELBOW_ORG,
    edgeColor: [1.0, 0.80, 0.52],
    matrixIdx: 4,
  });
  // Rear counterbalance servo motor barrel (classic industrial robot silhouette!)
  sampleCylinder(w, Math.floor(count * 0.042), {
    axis: 'x', cx: -0.34, cy: 0.06, cz: 0,
    rInner: 0.06, rOuter: 0.19, length: 0.44,
    color: COL_ELBOW_ORG, matrixIdx: 4,
  });
  sampleTorus(w, Math.floor(count * 0.024), {
    axis: 'z', cx: 0, cy: 0, cz: 0.29,
    majorR: 0.22, minorR: 0.034,
    color: [1.0, 0.85, 0.45], matrixIdx: 4,
  });

  // 5. Forearm Hollow Roll Tube L2 = 1.12 (~13%)
  sampleCylinder(w, Math.floor(count * 0.088), {
    axis: 'x', cx: 0.56, cy: 0, cz: 0,
    rInner: 0.08, rOuter: 0.17, length: 1.04,
    ribCount: 8,
    color: COL_FOREARM_ICE, matrixIdx: 5,
  });
  // Mid-forearm J4 roll ring collar
  sampleTorus(w, Math.floor(count * 0.024), {
    axis: 'x', cx: 0.36, cy: 0, cz: 0,
    majorR: 0.205, minorR: 0.032,
    color: [1.0, 0.78, 0.35], matrixIdx: 5,
  });
  sampleTorus(w, Math.floor(count * 0.018), {
    axis: 'x', cx: 0.88, cy: 0, cz: 0,
    majorR: 0.185, minorR: 0.025,
    color: [0.80, 0.96, 1.0], matrixIdx: 5,
  });

  // 6. J5/J6 Spherical Wrist & ISO Tool Flange (~11%)
  // J5 pitch drum
  sampleCylinder(w, Math.floor(count * 0.048), {
    axis: 'z', cx: 0, cy: 0, cz: 0,
    rInner: 0.06, rOuter: 0.18, length: 0.36,
    color: COL_WRIST_VIO, matrixIdx: 6,
  });
  // J6 roll neck + ISO tool flange gear ring
  sampleCylinder(w, Math.floor(count * 0.028), {
    axis: 'x', cx: 0.22, cy: 0, cz: 0,
    rInner: 0.05, rOuter: 0.13, length: 0.24,
    color: brightenRGB(COL_WRIST_VIO, 1.15), matrixIdx: 6,
  });
  sampleSpurGearX(w, Math.floor(count * 0.034), {
    cx: 0.36, pitchR: 0.17, teeth: 24, width: 0.08, boreR: 0.05,
    color: [0.92, 0.72, 1.0], matrixIdx: 6,
  });

  // 7 & 8. Precision Parallel Servo Gripper (Body split + Left & Right Jaws ~9% total)
  // Left jaw + half rail
  sampleBox(w, Math.floor(count * 0.020), {
    cx: 0.10, cy: 0.09, cz: 0, sx: 0.18, sy: 0.12, sz: 0.16,
    color: COL_WRIST_VIO, matrixIdx: 7,
  });
  sampleBox(w, Math.floor(count * 0.025), {
    cx: 0.34, cy: 0.11, cz: 0, sx: 0.34, sy: 0.055, sz: 0.085,
    edgeRatio: 0.42,
    color: COL_GRIPPER_WHT, matrixIdx: 7,
  });
  // Right jaw + half rail
  sampleBox(w, Math.floor(count * 0.020), {
    cx: 0.10, cy: -0.09, cz: 0, sx: 0.18, sy: 0.12, sz: 0.16,
    color: COL_WRIST_VIO, matrixIdx: 8,
  });
  sampleBox(w, Math.floor(count * 0.025), {
    cx: 0.34, cy: -0.11, cz: 0, sx: 0.34, sy: 0.055, sz: 0.085,
    edgeRatio: 0.42,
    color: COL_GRIPPER_WHT, matrixIdx: 8,
  });

  return {
    data: w.finalizeAndShuffle(),
    particleCount: count,
  };
}

function updateKinematics(timeSec: number, explode: number, out: Float32Array): void {
  const e = explode;

  // Smooth industrial articulated 6-DOF pick-and-sweep choreography
  const q1 = Math.sin(timeSec * 0.55) * 0.65;                // Waist yaw
  const q2 = 0.22 + Math.sin(timeSec * 0.75 + 0.4) * 0.26;   // Shoulder pitch
  const q3 = -0.35 + Math.cos(timeSec * 0.75) * 0.32;        // Elbow pitch
  const q4 = Math.sin(timeSec * 1.1) * 0.75;                 // Forearm roll
  const q5 = -0.32 + Math.sin(timeSec * 0.95 + 1.0) * 0.38;  // Wrist pitch
  const q6 = timeSec * 1.4;                                  // Flange continuous roll
  const gripSlide = 0.03 + (0.5 + 0.5 * Math.sin(timeSec * 2.1)) * 0.09; // Parallel jaw stroke

  // 0: Base at y = -1.62 (drops slightly on explode so tall 6-axis stack stays centered!)
  setTranslation(out, -0.22, -1.62 - 0.24 * e, 0, 0 * 16);

  // 1: J1 Waist Turret atop Base (y = +0.52 + explode gap), RotY(q1)
  setTranslation(mT, 0, 0.52 + 0.24 * e, 0);
  setRotationY(mR, q1);
  multiplyMat4(mA, out, mT, 0, 0 * 16, 0);
  multiplyMat4(out, mA, mR, 1 * 16, 0, 0);

  // 2: J2 Shoulder Harmonic Drive at (0, 0.56 + explode, 0) in J1 frame, RotZ(q2)
  setTranslation(mT, 0, 0.56 + 0.24 * e, 0);
  setRotationZ(mR, q2);
  multiplyMat4(mA, out, mT, 0, 1 * 16, 0);
  multiplyMat4(out, mA, mR, 2 * 16, 0, 0);

  // 3: Lower Arm Link attached to J2, +explode along +Y
  setTranslation(mT, 0, 0.20 * e, 0);
  multiplyMat4(out, out, mT, 3 * 16, 2 * 16, 0);

  // 4: J3/J4 Elbow Servo at (0, 1.28 + explode, 0) in Lower Arm frame, RotZ(q3)
  setTranslation(mT, 0, 1.28 + 0.24 * e, 0);
  setRotationZ(mR, q3);
  multiplyMat4(mA, out, mT, 0, 3 * 16, 0);
  multiplyMat4(out, mA, mR, 4 * 16, 0, 0);

  // 5: Forearm Hollow Roll Tube extends along +X, RotX(q4)
  setTranslation(mT, 0.22 * e, 0, 0);
  setRotationX(mR, q4);
  multiplyMat4(mA, out, mT, 0, 4 * 16, 0);
  multiplyMat4(out, mA, mR, 5 * 16, 0, 0);

  // 6: J5/J6 Spherical Wrist at (1.12 + explode, 0, 0) in Forearm frame, RotZ(q5)*RotX(q6)
  setTranslation(mT, 1.12 + 0.28 * e, 0, 0);
  setRotationZ(mR, q5);
  multiplyMat4(mA, out, mT, 0, 5 * 16, 0);
  multiplyMat4(mB, mA, mR, 0, 0, 0);
  setRotationX(mR, q6);
  multiplyMat4(out, mB, mR, 6 * 16, 0, 0);

  // 7 & 8: Left & Right Parallel Gripper Jaws mounted at flange x = +0.42 + explode
  setTranslation(mT, 0.42 + 0.26 * e, gripSlide + 0.13 * e, 0);
  multiplyMat4(out, out, mT, 7 * 16, 6 * 16, 0);

  setTranslation(mT, 0.42 + 0.26 * e, -(gripSlide + 0.13 * e), 0);
  multiplyMat4(out, out, mT, 8 * 16, 6 * 16, 0);

  // Copy/zero remaining slots
  for (let k = 9; k < 16; k++) {
    setIdentity(out, k * 16);
  }
  // Keep reference to copyMat4 unused warning clean
  void copyMat4;
}

export const robotArm6AxisModel: MechanicalModelDef = {
  id: 'robot-arm-6axis',
  name: '六轴工业机械臂',
  category: '智能制造 · 工业机器人',
  pipeline: '固定底座 → J1回转 → J2谐波肩 → 大臂 → J3/J4肘 → J5/J6腕 → 伺服夹爪',
  defaultYaw: -0.35,
  defaultPitch: 0.16,
  defaultZoom: 6.2,
  parts: PARTS,
  buildParticles,
  updateKinematics,
};
