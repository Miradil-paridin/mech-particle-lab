import { MechanicalModelDef, MechanicalPartMeta, ParticleGeometryData } from '../types';
import { setIdentity, setTranslateRotX } from '../math/mat4';
import {
  ParticleWriter,
  RGB,
  brightenRGB,
  sampleBallBearingX,
  sampleBox,
  sampleCylinder,
  sampleInternalRingGearX,
  sampleSpurGearX,
  sampleTorus,
} from './primitives';

// Exact planetary gear meshing parameters:
// Z_sun = 24, Z_planet = 24, Z_ring = 24 + 2*24 = 72 => ratio i = 1 + 72/24 = 4.0
const MOD = 0.036;
const Z_SUN = 24;
const Z_PLANET = 24;
const Z_RING = 72;
const R_SUN = (MOD * Z_SUN) / 2;       // 0.432
const R_PLANET = (MOD * Z_PLANET) / 2; // 0.432
const R_RING = (MOD * Z_RING) / 2;     // 1.296
const R_ORBIT = R_SUN + R_PLANET;      // 0.864

const COL_UPPER_SHELL: RGB = [0.34, 0.80, 1.00];
const COL_LOWER_SHELL: RGB = [0.24, 0.58, 0.94];
const COL_SUN_GOLD: RGB    = [1.00, 0.78, 0.28];
const COL_PLANET_ORG: RGB  = [1.00, 0.48, 0.22];
const COL_RING_TEAL: RGB   = [0.22, 0.92, 0.84];
const COL_CARRIER_VIO: RGB = [0.76, 0.52, 1.00];
const COL_BEARING_SLV: RGB = [0.85, 0.94, 1.00];

const PARTS: MechanicalPartMeta[] = [
  {
    id: 0,
    matrixIndices: [0, 1],
    anchorMatrixIndex: 0,
    anchorLocalPos: [0.0, 1.56, 0.15],
    labelHint: [-1, -0.75],
    name: '上下剖分式箱体',
    enName: 'Split Cast Housing',
    shortTag: '箱体 · 散热筋',
    accentColor: '#58d5ff',
    principle:
      '采用沿轴线水平剖分结构，便于齿轮与轴承总成装配与检修；外周均布轴向散热筋与螺栓法兰，兼顾高扭转刚度与热耗散。',
    formula: 'T_out = T_in · i · η   (η ≈ 0.96 ~ 0.98)',
    specs: [
      { label: '材料工艺', value: 'HT250 灰铸铁 / 精镗同轴孔' },
      { label: '密封方式', value: '骨架油封 + 剖分面定位销' },
    ],
    courses: ['机械设计', '互换性与技术测量', '机械制造技术基础'],
  },
  {
    id: 1,
    matrixIndices: [2],
    anchorMatrixIndex: 2,
    anchorLocalPos: [-0.95, 0.28, 0.0],
    labelHint: [-1, 0.15],
    name: '太阳轮与输入轴 (Z=24)',
    enName: 'Sun Gear & Input Shaft',
    shortTag: '太阳轮 Z=24',
    accentColor: '#ffc848',
    principle:
      '位于定轴中心的高速输入构件，将原动机扭矩均匀分流至 3 个均布行星轮；常做成浮动结构以自动补偿制造误差、实现载荷均布。',
    formula: 'ω_s = 4 · ω_c   |   d_s = m · Z_s',
    specs: [
      { label: '齿数 / 模数', value: 'Z_s = 24 / m = 3.0 mm' },
      { label: '热处理', value: '20CrMnTi 渗碳淬火 HRC58-62' },
    ],
    courses: ['机械原理', '机械设计', '材料力学'],
  },
  {
    id: 2,
    matrixIndices: [3, 4, 5],
    anchorMatrixIndex: 3,
    anchorLocalPos: [0.0, 0.45, 0.0],
    labelHint: [-1, 0.72],
    name: '行星轮组 ×3 (Z=24)',
    enName: 'Planet Gears ×3',
    shortTag: '行星轮 ×3',
    accentColor: '#ff7a38',
    principle:
      '同时与中心太阳轮外啮合、与固定内齿圈内啮合，既随行星架公转又绕自身轴线反向自转，实现功率分流与大扭矩密度传递。',
    formula: 'ω_p = -2 · ω_c = -0.5 · ω_s  (无滑移纯滚动啮合)',
    specs: [
      { label: '配齿装配条件', value: '(Z_s + Z_r) / N_p = 32 ∈ ℤ' },
      { label: '均布数量', value: '3 组 (120° 空间对称)' },
    ],
    courses: ['机械原理', '理论力学', '齿轮几何学'],
  },
  {
    id: 3,
    matrixIndices: [6],
    anchorMatrixIndex: 6,
    anchorLocalPos: [0.1, 1.38, 0.2],
    labelHint: [1, -0.68],
    name: '固定内齿圈 (Z=72)',
    enName: 'Internal Ring Gear',
    shortTag: '内齿圈 Z=72',
    accentColor: '#38ebd6',
    principle:
      '与箱体固联的内啮合大齿圈，提供反作用力矩支点；内啮合齿面曲率同向、接触应力显著低于外啮合，承载寿命更高。',
    formula: 'i = 1 + Z_r / Z_s = 1 + 72 / 24 = 4.0',
    specs: [
      { label: '同心条件', value: 'Z_r = Z_s + 2·Z_p = 72' },
      { label: '加工方式', value: '插齿 / 拉齿 + 氮化强化' },
    ],
    courses: ['机械原理', '机械制造工艺学'],
  },
  {
    id: 4,
    matrixIndices: [7],
    anchorMatrixIndex: 7,
    anchorLocalPos: [0.95, 0.35, 0.0],
    labelHint: [1, 0.12],
    name: '行星架与输出轴',
    enName: 'Planet Carrier & Output',
    shortTag: '行星架 · 4×增扭',
    accentColor: '#c285ff',
    principle:
      '通过三根高精度行星销轴汇集三路行星轮的公转推力，转化为低速、大扭矩的同轴输出，是机械减速器的核心承载骨架。',
    formula: 'T_out = (1 + Z_r/Z_s) · T_in · η ≈ 3.88 · T_in',
    specs: [
      { label: '减速比', value: 'i = 4.00 : 1（单级）' },
      { label: '关键公差', value: '销孔位置度 ≤ 0.015 mm' },
    ],
    courses: ['机械设计', '理论力学', '公差配合'],
  },
  {
    id: 5,
    matrixIndices: [8],
    anchorMatrixIndex: 8,
    anchorLocalPos: [-1.15, -0.45, 0.0],
    labelHint: [1, 0.72],
    name: '深沟球轴承支承组',
    enName: 'Deep-Groove Bearings',
    shortTag: '滚动轴承 ×2',
    accentColor: '#d9f0ff',
    principle:
      '分别支承高速输入轴与重载输出轴，利用钢球点接触将滑动摩擦转为滚动摩擦，大幅降低传动温升并保证轴系同轴精度。',
    formula: 'L_10 = (C / P)^3 × 10⁶ 转   (滚动轴承基本额定寿命)',
    specs: [
      { label: '配合制', value: '内圈基孔制过盈 / 外圈过渡配合' },
      { label: '滚动体', value: 'GCr15 高碳铬轴承钢球 ×12' },
    ],
    courses: ['机械设计', '摩擦学基础', '工程材料'],
  },
];

function buildParticles(count: number): ParticleGeometryData {
  const w = new ParticleWriter(count, 202601);

  // Matrix indices:
  // 0: Upper split shell
  // 1: Lower split shell
  // 2: Input shaft + Sun gear
  // 3, 4, 5: Planet gears 0, 1, 2 (each centered at local origin so matrix orbits & spins it!)
  // 6: Internal ring gear
  // 7: Planet carrier + Output shaft
  // 8: Ball bearings pair

  // 0. Upper split housing shell (~16%)
  sampleCylinder(w, Math.floor(count * 0.135), {
    axis: 'x', cx: 0, cy: 0, cz: 0,
    rInner: 1.44, rOuter: 1.56, length: 1.88,
    thetaStart: -Math.PI * 0.48, thetaEnd: Math.PI * 0.48,
    ribCount: 9,
    color: COL_UPPER_SHELL,
    matrixIdx: 0,
  });
  // Upper mounting flange plates
  sampleBox(w, Math.floor(count * 0.025), {
    cx: 0, cy: 0.08, cz: 1.66, sx: 1.88, sy: 0.12, sz: 0.24,
    color: COL_UPPER_SHELL, matrixIdx: 0,
  });
  sampleBox(w, Math.floor(count * 0.025), {
    cx: 0, cy: 0.08, cz: -1.66, sx: 1.88, sy: 0.12, sz: 0.24,
    color: COL_UPPER_SHELL, matrixIdx: 0,
  });

  // 1. Lower split housing shell (~15%)
  sampleCylinder(w, Math.floor(count * 0.125), {
    axis: 'x', cx: 0, cy: 0, cz: 0,
    rInner: 1.44, rOuter: 1.56, length: 1.88,
    thetaStart: Math.PI * 0.52, thetaEnd: Math.PI * 1.48,
    ribCount: 9,
    color: COL_LOWER_SHELL,
    matrixIdx: 1,
  });
  // Cast mounting base feet on lower housing
  sampleBox(w, Math.floor(count * 0.028), {
    cx: 0, cy: -1.62, cz: 0, sx: 1.92, sy: 0.18, sz: 1.65,
    color: COL_LOWER_SHELL, matrixIdx: 1,
  });

  // 2. Input shaft & Sun Gear (~15%)
  sampleSpurGearX(w, Math.floor(count * 0.105), {
    cx: 0, pitchR: R_SUN, teeth: Z_SUN, width: 0.46,
    boreR: 0.16, hubR: 0.25, hubWidth: 0.58,
    color: COL_SUN_GOLD,
    matrixIdx: 2,
  });
  // Stepped input shaft extending to -X
  sampleCylinder(w, Math.floor(count * 0.042), {
    axis: 'x', cx: -0.92, cy: 0, cz: 0,
    rInner: 0.0, rOuter: 0.16, length: 1.84,
    color: brightenRGB(COL_SUN_GOLD, 1.12),
    matrixIdx: 2,
  });
  // Input coupling flange collar
  sampleTorus(w, Math.floor(count * 0.012), {
    axis: 'x', cx: -1.68, cy: 0, cz: 0,
    majorR: 0.24, minorR: 0.05,
    color: [1.0, 0.92, 0.65],
    matrixIdx: 2,
  });

  // 3, 4, 5. Three Planet Gears (each ~6.3% => ~19% total)
  for (let p = 0; p < 3; p++) {
    const mIdx = 3 + p;
    sampleSpurGearX(w, Math.floor(count * 0.056), {
      cx: 0, pitchR: R_PLANET, teeth: Z_PLANET, width: 0.42,
      boreR: 0.12, hubR: 0.20, hubWidth: 0.50,
      holes: 4,
      color: COL_PLANET_ORG,
      edgeColor: [1.0, 0.80, 0.46],
      matrixIdx: mIdx,
    });
    // Needle roller sleeve inside each planet gear
    sampleCylinder(w, Math.floor(count * 0.009), {
      axis: 'x', cx: 0, cy: 0, cz: 0,
      rInner: 0.09, rOuter: 0.125, length: 0.54,
      color: [1.0, 0.90, 0.72],
      matrixIdx: mIdx,
    });
  }

  // 6. Internal Ring Gear (~17%)
  sampleInternalRingGearX(w, Math.floor(count * 0.17), {
    cx: 0, pitchR: R_RING, teeth: Z_RING, outerR: 1.43, width: 0.54,
    color: COL_RING_TEAL,
    edgeColor: [0.68, 1.0, 0.96],
    matrixIdx: 6,
  });

  // 7. Planet Carrier & Output Shaft (~13%)
  // Rear carrier flange disk at x = +0.44
  sampleCylinder(w, Math.floor(count * 0.048), {
    axis: 'x', cx: 0.46, cy: 0, cz: 0,
    rInner: 0.22, rOuter: 1.08, length: 0.14,
    color: COL_CARRIER_VIO,
    matrixIdx: 7,
  });
  // Front tripod spider ring at x = -0.36
  sampleTorus(w, Math.floor(count * 0.018), {
    axis: 'x', cx: -0.34, cy: 0, cz: 0,
    majorR: R_ORBIT, minorR: 0.055,
    color: brightenRGB(COL_CARRIER_VIO, 1.15),
    matrixIdx: 7,
  });
  // Three planet carrier shafts/pins at 0°, 120°, 240°
  for (let p = 0; p < 3; p++) {
    const a = (p * Math.PI * 2) / 3;
    const py = Math.cos(a) * R_ORBIT;
    const pz = Math.sin(a) * R_ORBIT;
    sampleCylinder(w, Math.floor(count * 0.014), {
      axis: 'x', cx: 0.06, cy: py, cz: pz,
      rInner: 0.0, rOuter: 0.09, length: 0.86,
      color: [0.88, 0.76, 1.0],
      matrixIdx: 7,
    });
  }
  // Heavy output shaft extending to +X
  sampleCylinder(w, Math.floor(count * 0.038), {
    axis: 'x', cx: 1.15, cy: 0, cz: 0,
    rInner: 0.0, rOuter: 0.24, length: 1.32,
    color: COL_CARRIER_VIO,
    matrixIdx: 7,
  });

  // 8. Front & Rear Deep-Groove Ball Bearings (~6%)
  sampleBallBearingX(w, Math.floor(count * 0.032), {
    cx: -1.10, rInner: 0.17, rOuter: 0.44, width: 0.20,
    ballCount: 12,
    raceColor: COL_BEARING_SLV,
    ballColor: [0.65, 0.96, 1.0],
    matrixIdx: 8,
    explode: [-0.95, 0, 0],
  });
  sampleBallBearingX(w, Math.floor(count * 0.032), {
    cx: 1.10, rInner: 0.25, rOuter: 0.56, width: 0.22,
    ballCount: 12,
    raceColor: COL_BEARING_SLV,
    ballColor: [0.65, 0.96, 1.0],
    matrixIdx: 8,
    explode: [0.95, 0, 0],
  });

  return {
    data: w.finalizeAndShuffle(),
    particleCount: count,
  };
}

function updateKinematics(timeSec: number, explode: number, out: Float32Array): void {
  // Smooth ease for explosion
  const e = explode;
  const sunAngle = timeSec * 2.2;
  const carrierAngle = sunAngle / 4.0;
  // Exact zero-slip absolute rotation of planet gear around X: -2 * carrierAngle
  const planetSelfAngle = -2.0 * carrierAngle;

  // 0: Upper shell lifts cleanly UP (+Y)
  setTranslateRotX(out, 0 * 16, 0, 0.88 * e, 0, 0);
  // 1: Lower shell drops cleanly DOWN (-Y)
  setTranslateRotX(out, 1 * 16, 0, -0.88 * e, 0, 0);

  // 2: Input shaft + Sun gear slides LEFT (-X) while spinning
  setTranslateRotX(out, 2 * 16, -1.18 * e, 0, 0, sunAngle);

  // 3, 4, 5: Three planet gears orbit at R_ORBIT + slight radial spread on explode & spin cleanly
  const orbitR = R_ORBIT + 0.26 * e;
  for (let p = 0; p < 3; p++) {
    const phi = carrierAngle + (p * Math.PI * 2) / 3;
    const py = Math.cos(phi) * orbitR;
    const pz = Math.sin(phi) * orbitR;
    setTranslateRotX(out, (3 + p) * 16, -0.22 * e, py, pz, planetSelfAngle);
  }

  // 6: Internal ring gear shifts slightly right (+X)
  setTranslateRotX(out, 6 * 16, 0.52 * e, 0, 0, 0);

  // 7: Planet carrier + output shaft slides RIGHT (+X) while rotating at carrierAngle
  setTranslateRotX(out, 7 * 16, 1.28 * e, 0, 0, carrierAngle);

  // 8: Bearings (individual left/right explode offset baked into particle explode vector!)
  setTranslateRotX(out, 8 * 16, 0, 0, 0, carrierAngle * 1.4);

  // Remaining unused matrix slots => identity
  for (let k = 9; k < 16; k++) {
    setIdentity(out, k * 16);
  }
}

export const planetaryGearboxModel: MechanicalModelDef = {
  id: 'planetary-gearbox',
  name: '行星齿轮减速器',
  category: '机械设计 · 齿轮传动',
  pipeline: '输入轴 → 太阳轮 → 行星轮组 → 内齿圈 → 行星架输出',
  defaultYaw: -0.46,
  defaultPitch: 0.24,
  defaultZoom: 6.1,
  parts: PARTS,
  buildParticles,
  updateKinematics,
};
