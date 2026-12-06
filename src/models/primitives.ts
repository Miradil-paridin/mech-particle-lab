/**
 * High-precision procedural CAD particle sampling primitives.
 * Each particle packs 11 floats:
 *   [lx, ly, lz, ex, ey, ez, r, g, b, matrixIdx, sizeMult]
 */

export const PARTICLE_STRIDE = 11;

export type RGB = [number, number, number];

export class SeededRNG {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }
}

export class ParticleWriter {
  public readonly data: Float32Array;
  public readonly maxCount: number;
  public count = 0;
  public readonly rng: SeededRNG;

  constructor(maxCount: number, seed: number) {
    this.maxCount = maxCount;
    this.data = new Float32Array(maxCount * PARTICLE_STRIDE);
    this.rng = new SeededRNG(seed);
  }

  push(
    lx: number, ly: number, lz: number,
    ex: number, ey: number, ez: number,
    color: RGB,
    matrixIdx: number,
    sizeMult = 1.0,
    colorJitter = 0.06
  ): void {
    if (this.count >= this.maxCount) return;
    const i = this.count * PARTICLE_STRIDE;
    const j = (this.rng.next() - 0.5) * 2 * colorJitter;
    this.data[i + 0] = lx;
    this.data[i + 1] = ly;
    this.data[i + 2] = lz;
    this.data[i + 3] = ex;
    this.data[i + 4] = ey;
    this.data[i + 5] = ez;
    this.data[i + 6] = Math.min(1, Math.max(0, color[0] + j));
    this.data[i + 7] = Math.min(1, Math.max(0, color[1] + j));
    this.data[i + 8] = Math.min(1, Math.max(0, color[2] + j));
    this.data[i + 9] = matrixIdx;
    this.data[i + 10] = sizeMult;
    this.count++;
  }

  /** Fill any remaining rounding slack by cloning random existing particles with micro-jitter */
  finalizeAndShuffle(): Float32Array {
    const valid = this.count;
    while (this.count < this.maxCount && valid > 0) {
      const srcIdx = Math.floor(this.rng.next() * valid) * PARTICLE_STRIDE;
      const dstIdx = this.count * PARTICLE_STRIDE;
      for (let k = 0; k < PARTICLE_STRIDE; k++) {
        this.data[dstIdx + k] = this.data[srcIdx + k];
      }
      this.data[dstIdx + 0] += this.rng.range(-0.008, 0.008);
      this.data[dstIdx + 1] += this.rng.range(-0.008, 0.008);
      this.data[dstIdx + 2] += this.rng.range(-0.008, 0.008);
      this.count++;
    }

    // Fisher-Yates shuffle so:
    // 1) Model transitions swirl uniformly across all parts
    // 2) Lowering particle count slider preserves every mechanical part evenly
    const tmp = new Float32Array(PARTICLE_STRIDE);
    for (let i = this.maxCount - 1; i > 0; i--) {
      const j = Math.floor(this.rng.next() * (i + 1));
      const io = i * PARTICLE_STRIDE;
      const jo = j * PARTICLE_STRIDE;
      for (let k = 0; k < PARTICLE_STRIDE; k++) {
        tmp[k] = this.data[io + k];
        this.data[io + k] = this.data[jo + k];
        this.data[jo + k] = tmp[k];
      }
    }
    return this.data;
  }
}

export function mixRGB(a: RGB, b: RGB, t: number): RGB {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

export function brightenRGB(c: RGB, factor: number): RGB {
  return [
    Math.min(1, c[0] * factor),
    Math.min(1, c[1] * factor),
    Math.min(1, c[2] * factor),
  ];
}

/**
 * Sample an external involute-profile spur gear aligned along the X axis
 * centered at (cx, cy, cz).
 */
export function sampleSpurGearX(
  w: ParticleWriter,
  n: number,
  opts: {
    cx: number; cy?: number; cz?: number;
    pitchR: number; teeth: number; width: number;
    boreR: number; hubR?: number; hubWidth?: number;
    holes?: number;
    color: RGB; edgeColor?: RGB;
    matrixIdx: number;
    explode?: [number, number, number];
  }
): void {
  const cy = opts.cy ?? 0;
  const cz = opts.cz ?? 0;
  const ex = opts.explode?.[0] ?? 0;
  const ey = opts.explode?.[1] ?? 0;
  const ez = opts.explode?.[2] ?? 0;
  const edgeCol = opts.edgeColor ?? brightenRGB(opts.color, 1.32);

  const mod = (2 * opts.pitchR) / opts.teeth;
  const addendum = mod * 0.95;
  const dedendum = mod * 1.15;
  const outerR = opts.pitchR + addendum;
  const rootR = Math.max(opts.boreR + 0.04, opts.pitchR - dedendum);
  const hubR = opts.hubR ?? opts.boreR + (rootR - opts.boreR) * 0.34;
  const hubW = opts.hubWidth ?? opts.width * 1.28;
  const halfW = opts.width * 0.5;

  const toothRadiusAt = (theta: number): number => {
    const phase = ((theta * opts.teeth) / (Math.PI * 2)) % 1;
    const p = phase < 0 ? phase + 1 : phase;
    // Crisp involute-style trapezoidal tooth wave
    if (p < 0.16) return outerR;
    if (p < 0.34) {
      const t = (p - 0.16) / 0.18;
      // Slight convex involute curve
      const ease = t * t * (3 - 2 * t);
      return outerR - (outerR - rootR) * ease;
    }
    if (p < 0.66) return rootR;
    if (p < 0.84) {
      const t = (p - 0.66) / 0.18;
      const ease = t * t * (3 - 2 * t);
      return rootR + (outerR - rootR) * ease;
    }
    return outerR;
  };

  for (let i = 0; i < n; i++) {
    const u = w.rng.next();
    if (u < 0.44) {
      // Tooth perimeter wall + sharp tooth crests/flanks
      const theta = w.rng.next() * Math.PI * 2;
      const r = toothRadiusAt(theta);
      const isEdge = w.rng.next() < 0.32;
      const x = isEdge
        ? (w.rng.next() < 0.5 ? -halfW : halfW)
        : w.rng.range(-halfW, halfW);
      const isTip = r > opts.pitchR + addendum * 0.55;
      w.push(
        opts.cx + x,
        cy + Math.cos(theta) * r,
        cz + Math.sin(theta) * r,
        ex, ey, ez,
        isEdge || isTip ? edgeCol : opts.color,
        opts.matrixIdx,
        isEdge ? 1.28 : 0.92
      );
    } else if (u < 0.78) {
      // Front & back gear web faces with optional lightening holes
      const theta = w.rng.next() * Math.PI * 2;
      const maxR = toothRadiusAt(theta);
      const r = Math.sqrt(w.rng.range(opts.boreR * opts.boreR, maxR * maxR));
      const side = w.rng.next() < 0.5 ? -1 : 1;

      // Lightening holes on web
      if (opts.holes && opts.holes > 0 && r > hubR + 0.04 && r < rootR - 0.05) {
        const midR = (hubR + rootR) * 0.5;
        const holeR = (rootR - hubR) * 0.27;
        const step = (Math.PI * 2) / opts.holes;
        const nearest = Math.round(theta / step) * step;
        const dx = Math.cos(theta) * r - Math.cos(nearest) * midR;
        const dy = Math.sin(theta) * r - Math.sin(nearest) * midR;
        const d2 = dx * dx + dy * dy;
        if (d2 < holeR * holeR) {
          // Place particle along the crisp rim of the lightening hole!
          const a = Math.atan2(dy, dx);
          const hx = Math.cos(nearest) * midR + Math.cos(a) * holeR;
          const hy = Math.sin(nearest) * midR + Math.sin(a) * holeR;
          w.push(
            opts.cx + w.rng.range(-halfW * 0.65, halfW * 0.65),
            cy + hx,
            cz + hy,
            ex, ey, ez,
            edgeCol,
            opts.matrixIdx,
            1.05
          );
          continue;
        }
      }

      const webThick = r < hubR ? hubW * 0.5 : (r < rootR - 0.03 ? halfW * 0.68 : halfW);
      w.push(
        opts.cx + side * webThick,
        cy + Math.cos(theta) * r,
        cz + Math.sin(theta) * r,
        ex, ey, ez,
        r > rootR * 0.96 ? edgeCol : mixRGB(opts.color, [0.15, 0.22, 0.35], 0.18),
        opts.matrixIdx,
        0.82
      );
    } else {
      // Inner bore + hub collar rings
      const theta = w.rng.next() * Math.PI * 2;
      const isHubOuter = w.rng.next() < 0.5;
      const r = isHubOuter ? hubR : opts.boreR;
      const x = w.rng.range(-hubW * 0.5, hubW * 0.5);
      w.push(
        opts.cx + x,
        cy + Math.cos(theta) * r,
        cz + Math.sin(theta) * r,
        ex, ey, ez,
        edgeCol,
        opts.matrixIdx,
        1.1
      );
    }
  }
}

/**
 * Sample an internal ring gear aligned along X axis (teeth pointing INWARD).
 */
export function sampleInternalRingGearX(
  w: ParticleWriter,
  n: number,
  opts: {
    cx: number;
    pitchR: number; teeth: number; outerR: number; width: number;
    bolts?: number;
    color: RGB; edgeColor?: RGB;
    matrixIdx: number;
    explode?: [number, number, number];
  }
): void {
  const ex = opts.explode?.[0] ?? 0;
  const ey = opts.explode?.[1] ?? 0;
  const ez = opts.explode?.[2] ?? 0;
  const edgeCol = opts.edgeColor ?? brightenRGB(opts.color, 1.3);
  const mod = (2 * opts.pitchR) / opts.teeth;
  const tipR = opts.pitchR - mod * 0.85;
  const rootR = opts.pitchR + mod * 1.1;
  const halfW = opts.width * 0.5;

  const innerRadiusAt = (theta: number): number => {
    const phase = ((theta * opts.teeth) / (Math.PI * 2)) % 1;
    const p = phase < 0 ? phase + 1 : phase;
    if (p < 0.2) return tipR;
    if (p < 0.36) return tipR + (rootR - tipR) * ((p - 0.2) / 0.16);
    if (p < 0.64) return rootR;
    if (p < 0.8) return rootR - (rootR - tipR) * ((p - 0.64) / 0.16);
    return tipR;
  };

  for (let i = 0; i < n; i++) {
    const u = w.rng.next();
    const theta = w.rng.next() * Math.PI * 2;
    if (u < 0.42) {
      // Internal teeth inner wall
      const r = innerRadiusAt(theta);
      const isEdge = w.rng.next() < 0.3;
      const x = isEdge ? (w.rng.next() < 0.5 ? -halfW : halfW) : w.rng.range(-halfW, halfW);
      w.push(
        opts.cx + x,
        Math.cos(theta) * r,
        Math.sin(theta) * r,
        ex, ey, ez,
        r < opts.pitchR ? edgeCol : opts.color,
        opts.matrixIdx,
        isEdge ? 1.25 : 0.9
      );
    } else if (u < 0.72) {
      // Outer machined drum wall + circumferential ribs
      const isRib = w.rng.next() < 0.28;
      const x = isRib
        ? (w.rng.next() < 0.5 ? -halfW * 0.85 : halfW * 0.85)
        : w.rng.range(-halfW, halfW);
      const r = isRib ? opts.outerR + 0.045 : opts.outerR;
      w.push(
        opts.cx + x,
        Math.cos(theta) * r,
        Math.sin(theta) * r,
        ex, ey, ez,
        isRib ? edgeCol : opts.color,
        opts.matrixIdx,
        isRib ? 1.2 : 0.84
      );
    } else {
      // Annular end faces + flange bolt circles
      const side = w.rng.next() < 0.5 ? -halfW : halfW;
      const minR = innerRadiusAt(theta);
      const r = Math.sqrt(w.rng.range(minR * minR, opts.outerR * opts.outerR));
      w.push(
        opts.cx + side,
        Math.cos(theta) * r,
        Math.sin(theta) * r,
        ex, ey, ez,
        r > opts.outerR - 0.03 ? edgeCol : opts.color,
        opts.matrixIdx,
        0.86
      );
    }
  }
}

/**
 * Sample a cylinder / hollow tube / partial cutaway arc aligned along X, Y, or Z.
 */
export function sampleCylinder(
  w: ParticleWriter,
  n: number,
  opts: {
    axis: 'x' | 'y' | 'z';
    cx: number; cy: number; cz: number;
    rInner: number; rOuter: number; length: number;
    thetaStart?: number; thetaEnd?: number;
    capStart?: boolean; capEnd?: boolean;
    ribCount?: number;
    color: RGB; edgeColor?: RGB;
    matrixIdx: number;
    explode?: [number, number, number];
  }
): void {
  const t0 = opts.thetaStart ?? 0;
  const t1 = opts.thetaEnd ?? Math.PI * 2;
  const ex = opts.explode?.[0] ?? 0;
  const ey = opts.explode?.[1] ?? 0;
  const ez = opts.explode?.[2] ?? 0;
  const edgeCol = opts.edgeColor ?? brightenRGB(opts.color, 1.3);
  const halfL = opts.length * 0.5;
  const isPartial = Math.abs(t1 - t0) < Math.PI * 1.98;

  const emit = (a: number, r: number, th: number, col: RGB, sz: number) => {
    const c = Math.cos(th) * r;
    const s = Math.sin(th) * r;
    if (opts.axis === 'x') {
      w.push(opts.cx + a, opts.cy + c, opts.cz + s, ex, ey, ez, col, opts.matrixIdx, sz);
    } else if (opts.axis === 'y') {
      w.push(opts.cx + c, opts.cy + a, opts.cz + s, ex, ey, ez, col, opts.matrixIdx, sz);
    } else {
      w.push(opts.cx + c, opts.cy + s, opts.cz + a, ex, ey, ez, col, opts.matrixIdx, sz);
    }
  };

  for (let i = 0; i < n; i++) {
    const u = w.rng.next();
    if (u < 0.56) {
      // Outer shell + optional axial cooling ribs & end rings
      const th = w.rng.range(t0, t1);
      const isEdgeRing = w.rng.next() < 0.16;
      const a = isEdgeRing ? (w.rng.next() < 0.5 ? -halfL : halfL) : w.rng.range(-halfL, halfL);
      let r = opts.rOuter;
      let col = isEdgeRing ? edgeCol : opts.color;
      let sz = isEdgeRing ? 1.24 : 0.85;
      if (opts.ribCount && opts.ribCount > 0 && !isEdgeRing && w.rng.next() < 0.25) {
        const ribIdx = Math.floor(w.rng.next() * opts.ribCount);
        const ribTh = t0 + ((ribIdx + 0.5) / opts.ribCount) * (t1 - t0);
        r = opts.rOuter + w.rng.range(0.01, 0.065);
        col = edgeCol;
        sz = 1.08;
        emit(a, r, ribTh, col, sz);
        continue;
      }
      emit(a, r, th, col, sz);
    } else if (u < 0.74 && opts.rInner > 0.001) {
      // Inner shell wall
      const th = w.rng.range(t0, t1);
      const a = w.rng.range(-halfL, halfL);
      emit(a, opts.rInner, th, mixRGB(opts.color, [0.1, 0.15, 0.25], 0.25), 0.78);
    } else if (u < 0.90 && (opts.capStart !== false || opts.capEnd !== false)) {
      // End caps
      const th = w.rng.range(t0, t1);
      const r = Math.sqrt(w.rng.range(opts.rInner * opts.rInner, opts.rOuter * opts.rOuter));
      let side = -halfL;
      if (opts.capStart !== false && opts.capEnd !== false) {
        side = w.rng.next() < 0.5 ? -halfL : halfL;
      } else if (opts.capEnd !== false) {
        side = halfL;
      }
      emit(side, r, th, r > opts.rOuter - 0.025 ? edgeCol : opts.color, 0.88);
    } else if (isPartial) {
      // Crisp cutaway section walls (flange split faces!)
      const th = w.rng.next() < 0.5 ? t0 : t1;
      const a = w.rng.range(-halfL, halfL);
      const r = w.rng.range(opts.rInner, opts.rOuter + 0.05);
      emit(a, r, th, edgeCol, 1.18);
    } else {
      // Structural longitudinal wireframe seams
      const seamIdx = Math.floor(w.rng.next() * 12);
      const th = t0 + (seamIdx / 12) * (t1 - t0);
      const a = w.rng.range(-halfL, halfL);
      emit(a, opts.rOuter + 0.003, th, edgeCol, 1.05);
    }
  }
}

/**
 * Sample a precision deep-groove ball bearing aligned along X axis.
 */
export function sampleBallBearingX(
  w: ParticleWriter,
  n: number,
  opts: {
    cx: number;
    rInner: number; rOuter: number; width: number;
    ballCount: number;
    raceColor: RGB; ballColor: RGB;
    matrixIdx: number;
    explode?: [number, number, number];
  }
): void {
  const ex = opts.explode?.[0] ?? 0;
  const ey = opts.explode?.[1] ?? 0;
  const ez = opts.explode?.[2] ?? 0;
  const pitchR = (opts.rInner + opts.rOuter) * 0.5;
  const ballR = (opts.rOuter - opts.rInner) * 0.31;
  const innerRaceOuter = pitchR - ballR * 0.72;
  const outerRaceInner = pitchR + ballR * 0.72;

  const raceN = Math.floor(n * 0.52);
  const ballN = n - raceN;

  // Inner race
  sampleCylinder(w, Math.floor(raceN * 0.48), {
    axis: 'x', cx: opts.cx, cy: 0, cz: 0,
    rInner: opts.rInner, rOuter: innerRaceOuter, length: opts.width,
    color: opts.raceColor, matrixIdx: opts.matrixIdx, explode: opts.explode,
  });
  // Outer race
  sampleCylinder(w, raceN - Math.floor(raceN * 0.48), {
    axis: 'x', cx: opts.cx, cy: 0, cz: 0,
    rInner: outerRaceInner, rOuter: opts.rOuter, length: opts.width,
    color: opts.raceColor, matrixIdx: opts.matrixIdx, explode: opts.explode,
  });

  // Glowing spheres for rolling balls + cage ring
  for (let i = 0; i < ballN; i++) {
    if (w.rng.next() < 0.82) {
      const bIdx = Math.floor(w.rng.next() * opts.ballCount);
      const baseTh = (bIdx / opts.ballCount) * Math.PI * 2;
      const by = Math.cos(baseTh) * pitchR;
      const bz = Math.sin(baseTh) * pitchR;
      // Uniform point on sphere surface
      const u = w.rng.range(-1, 1);
      const phi = w.rng.next() * Math.PI * 2;
      const sr = Math.sqrt(Math.max(0, 1 - u * u)) * ballR;
      w.push(
        opts.cx + u * ballR,
        by + Math.cos(phi) * sr,
        bz + Math.sin(phi) * sr,
        ex, ey, ez,
        opts.ballColor,
        opts.matrixIdx,
        1.15
      );
    } else {
      // Ball cage ring
      const th = w.rng.next() * Math.PI * 2;
      const wave = Math.sin(th * opts.ballCount) * ballR * 0.35;
      w.push(
        opts.cx + wave,
        Math.cos(th) * pitchR,
        Math.sin(th) * pitchR,
        ex, ey, ez,
        brightenRGB(opts.raceColor, 1.2),
        opts.matrixIdx,
        0.95
      );
    }
  }
}

/**
 * Sample a chamfered / edge-accented 3D box (structural links, engine block, flanges).
 */
export function sampleBox(
  w: ParticleWriter,
  n: number,
  opts: {
    cx: number; cy: number; cz: number;
    sx: number; sy: number; sz: number;
    hollow?: boolean;
    edgeRatio?: number;
    color: RGB; edgeColor?: RGB;
    matrixIdx: number;
    explode?: [number, number, number];
  }
): void {
  const hx = opts.sx * 0.5;
  const hy = opts.sy * 0.5;
  const hz = opts.sz * 0.5;
  const ex = opts.explode?.[0] ?? 0;
  const ey = opts.explode?.[1] ?? 0;
  const ez = opts.explode?.[2] ?? 0;
  const edgeCol = opts.edgeColor ?? brightenRGB(opts.color, 1.35);
  const edgeRatio = opts.edgeRatio ?? 0.28;

  for (let i = 0; i < n; i++) {
    if (w.rng.next() < edgeRatio) {
      // Sample along the 12 crisp wireframe edges of the box
      const edge = Math.floor(w.rng.next() * 12);
      const t = w.rng.range(-1, 1);
      const s1 = (edge & 1) ? 1 : -1;
      const s2 = (edge & 2) ? 1 : -1;
      let lx = 0, ly = 0, lz = 0;
      if (edge < 4) { lx = t * hx; ly = s1 * hy; lz = s2 * hz; }
      else if (edge < 8) { lx = s1 * hx; ly = t * hy; lz = s2 * hz; }
      else { lx = s1 * hx; ly = s2 * hy; lz = t * hz; }
      w.push(opts.cx + lx, opts.cy + ly, opts.cz + lz, ex, ey, ez, edgeCol, opts.matrixIdx, 1.24);
    } else {
      // Sample on the 6 faces
      const face = Math.floor(w.rng.next() * 6);
      const u = w.rng.range(-1, 1);
      const v = w.rng.range(-1, 1);
      let lx = 0, ly = 0, lz = 0;
      if (face === 0) { lx = hx; ly = u * hy; lz = v * hz; }
      else if (face === 1) { lx = -hx; ly = u * hy; lz = v * hz; }
      else if (face === 2) { lx = u * hx; ly = hy; lz = v * hz; }
      else if (face === 3) { lx = u * hx; ly = -hy; lz = v * hz; }
      else if (face === 4) { lx = u * hx; ly = v * hy; lz = hz; }
      else { lx = u * hx; ly = v * hy; lz = -hz; }
      w.push(opts.cx + lx, opts.cy + ly, opts.cz + lz, ex, ey, ez, opts.color, opts.matrixIdx, 0.85);
    }
  }
}

/**
 * Sample a rounded torus / glowing harmonic servo ring along X, Y, or Z axis.
 */
export function sampleTorus(
  w: ParticleWriter,
  n: number,
  opts: {
    axis: 'x' | 'y' | 'z';
    cx: number; cy: number; cz: number;
    majorR: number; minorR: number;
    color: RGB;
    matrixIdx: number;
    explode?: [number, number, number];
  }
): void {
  const ex = opts.explode?.[0] ?? 0;
  const ey = opts.explode?.[1] ?? 0;
  const ez = opts.explode?.[2] ?? 0;
  for (let i = 0; i < n; i++) {
    const u = w.rng.next() * Math.PI * 2;
    const v = w.rng.next() * Math.PI * 2;
    const r = opts.majorR + Math.cos(v) * opts.minorR;
    const a = Math.sin(v) * opts.minorR;
    const c = Math.cos(u) * r;
    const s = Math.sin(u) * r;
    if (opts.axis === 'x') {
      w.push(opts.cx + a, opts.cy + c, opts.cz + s, ex, ey, ez, opts.color, opts.matrixIdx, 1.05);
    } else if (opts.axis === 'y') {
      w.push(opts.cx + c, opts.cy + a, opts.cz + s, ex, ey, ez, opts.color, opts.matrixIdx, 1.05);
    } else {
      w.push(opts.cx + c, opts.cy + s, opts.cz + a, ex, ey, ez, opts.color, opts.matrixIdx, 1.05);
    }
  }
}
