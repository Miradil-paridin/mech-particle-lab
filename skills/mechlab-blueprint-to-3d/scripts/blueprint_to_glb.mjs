#!/usr/bin/env node
/**
 * MechLab Blueprint-to-3D Parametric CAD Solid Builder & Packer CLI
 * Copyright (c) 2026 zxy041013 (https://github.com/zxy041013/mech-particle-lab)
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Pure-Node (zero Blender, zero external API keys) parametric CAD generator:
 *   Reads a declarative blueprint.spec.json extracted from 2D three-view drawings,
 *   synthesizes watertight multi-part 3D triangle meshes in real mm coordinates,
 *   normalizes them into MechLab's [-1.54, +1.54] stage, and outputs:
 *     - model.glb               (Multi-mesh glTF 2.0 binary with per-part materials)
 *     - mechlab.manifest.json   (Full MechLab metadata + principles + motion specs)
 *     - parts-preview.png       (Z-buffered Assembled + Numbered Exploded QA preview)
 *     - <name>.mechlab.zip      (Optional portable package when --pack is provided)
 *
 * Usage:
 *   node skills/mechlab-blueprint-to-3d/scripts/blueprint_to_glb.mjs \
 *     --spec <blueprint.spec.json> \
 *     --out <output-dir> \
 *     [--pack <output.mechlab.zip>]
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const DEFAULT_PALETTE = [
  '#58d5ff',
  '#ff9f43',
  '#47f0c8',
  '#c084fc',
  '#ff6b81',
  '#ffd166',
  '#38bdf8',
  '#a3e635',
  '#fb7185',
  '#60a5fa',
];

function parseArgs(argv) {
  const args = { spec: '', out: '', pack: '' };
  for (let i = 2; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === '--spec' && argv[i + 1]) args.spec = argv[++i];
    else if (tok === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (tok === '--pack' && argv[i + 1]) args.pack = argv[++i];
    else if (!tok.startsWith('--') && !args.spec) args.spec = tok;
  }
  return args;
}

function hexToRgb255(hex) {
  const clean = (hex || '#58d5ff').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const n = parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(n)) return [88, 213, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---------------- Triangle Mesh Helpers ----------------

function pushTri(out, a, b, c) {
  out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
}

function pushQuad(out, a, b, c, d) {
  pushTri(out, a, b, c);
  pushTri(out, a, c, d);
}

/** Build rotational lathe mesh around Z axis from an ordered profile of [r, z] points */
function buildLatheZ(out, profile, segs = 48) {
  const ring = (r, z) => {
    const pts = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push([Math.cos(a) * r, Math.sin(a) * r, z]);
    }
    return pts;
  };

  for (let p = 0; p < profile.length - 1; p++) {
    const [r0, z0] = profile[p];
    const [r1, z1] = profile[p + 1];
    if (Math.hypot(r1 - r0, z1 - z0) < 1e-6) continue;
    const ring0 = ring(r0, z0);
    const ring1 = ring(r1, z1);
    for (let i = 0; i < segs; i++) {
      const ni = (i + 1) % segs;
      if (r0 < 1e-6 && r1 >= 1e-6) {
        pushTri(out, [0, 0, z0], ring1[ni], ring1[i]);
      } else if (r1 < 1e-6 && r0 >= 1e-6) {
        pushTri(out, ring0[i], ring0[ni], [0, 0, z1]);
      } else {
        pushQuad(out, ring0[i], ring0[ni], ring1[ni], ring1[i]);
      }
    }
  }
}

/** Build solid box centered at origin */
function buildBox(out, w, h, d) {
  const hx = w / 2, hy = h / 2, hz = d / 2;
  const v = [
    [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
    [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz],
  ];
  pushQuad(out, v[4], v[5], v[6], v[7]); // +Z
  pushQuad(out, v[1], v[0], v[3], v[2]); // -Z
  pushQuad(out, v[5], v[1], v[2], v[6]); // +X
  pushQuad(out, v[0], v[4], v[7], v[3]); // -X
  pushQuad(out, v[7], v[6], v[2], v[3]); // +Y
  pushQuad(out, v[0], v[1], v[5], v[4]); // -Y
}

/** Build solid cylinder along Z with optional end chamfers */
function buildCylinderZ(out, radius, length, chamfer = 0, segs = 48) {
  const hz = length / 2;
  const c = Math.max(0, Math.min(chamfer, radius * 0.35, length * 0.25));
  const profile = c > 1e-4
    ? [
        [0, -hz],
        [radius - c, -hz],
        [radius, -hz + c],
        [radius, hz - c],
        [radius - c, hz],
        [0, hz],
      ]
    : [
        [0, -hz],
        [radius, -hz],
        [radius, hz],
        [0, hz],
      ];
  buildLatheZ(out, profile, segs);
}

/** Build hollow cylinder / flange along Z with optional circular bolt boss/hole detail */
function buildHollowCylinderZ(out, rOut, rIn, length, segs = 56, boltCircle = null) {
  const hz = length / 2;
  const rInner = Math.max(0, Math.min(rIn, rOut * 0.96));
  if (rInner < 1e-4) {
    buildCylinderZ(out, rOut, length, 0, segs);
  } else {
    const profile = [
      [rInner, -hz],
      [rOut, -hz],
      [rOut, hz],
      [rInner, hz],
      [rInner, -hz],
    ];
    buildLatheZ(out, profile, segs);
  }

  if (boltCircle && boltCircle.count > 0 && boltCircle.pcd > 0) {
    const count = Math.max(1, Math.round(boltCircle.count));
    const pcdR = boltCircle.pcd / 2;
    const holeR = (boltCircle.holeDiameter || 8) / 2;
    const addBolts = boltCircle.addBolts !== false;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const bx = Math.cos(a) * pcdR;
      const by = Math.sin(a) * pcdR;
      if (addBolts) {
        // Hex bolt head sitting on +Z flange face + collar sleeve through flange
        const hexH = Math.max(length * 0.42, holeR * 1.15);
        const hexR = holeR * 1.65;
        const headTris = [];
        buildCylinderZ(headTris, hexR, hexH, hexH * 0.14, 6);
        transformTris(headTris, [bx, by, hz + hexH * 0.48], [0, 0, (a * 180) / Math.PI]);
        for (let k = 0; k < headTris.length; k++) out.push(headTris[k]);
      } else {
        // Raised visual ring indicating bolt hole center on both faces
        const ringTris = [];
        buildHollowCylinderZ(ringTris, holeR * 1.32, holeR * 0.92, length + 0.6, 16, null);
        transformTris(ringTris, [bx, by, 0], [0, 0, 0]);
        for (let k = 0; k < ringTris.length; k++) out.push(ringTris[k]);
      }
    }
  }
}

/** Build truncated cone / frustum along Z */
function buildConeZ(out, rBottom, rTop, length, segs = 48) {
  const hz = length / 2;
  const profile = [
    [0, -hz],
    [Math.max(0, rBottom), -hz],
    [Math.max(0, rTop), hz],
    [0, hz],
  ];
  buildLatheZ(out, profile, segs);
}

/** Build involute-profile extruded spur gear along Z */
function buildSpurGearZ(out, {
  teeth = 20,
  module: mod = 2.5,
  pitchDiameter,
  faceWidth = 20,
  boreDiameter = 0,
  hubDiameter = 0,
  hubLength = 0,
}) {
  const z = Math.max(6, Math.round(teeth));
  const m = mod || (pitchDiameter ? pitchDiameter / z : 2.5);
  const rPitch = (m * z) / 2;
  const rAdd = rPitch + m;
  const rRoot = Math.max(m * 1.2, rPitch - 1.25 * m);
  const rBore = Math.max(0, Math.min((boreDiameter || 0) / 2, rRoot * 0.85));
  const hz = faceWidth / 2;

  // 8 profile points per tooth for crisp involute flank + root fillet
  const ptsPerTooth = 8;
  const totalPts = z * ptsPerTooth;
  const outer2D = [];
  for (let t = 0; t < z; t++) {
    const base = (t / z) * Math.PI * 2;
    const step = (Math.PI * 2) / z;
    const samples = [
      [0.00, rRoot],
      [0.14, rRoot],
      [0.24, rPitch],
      [0.33, rAdd],
      [0.52, rAdd],
      [0.61, rPitch],
      [0.71, rRoot],
      [0.86, rRoot],
    ];
    for (const [frac, rad] of samples) {
      const ang = base + frac * step;
      outer2D.push([Math.cos(ang) * rad, Math.sin(ang) * rad, ang]);
    }
  }

  for (let i = 0; i < totalPts; i++) {
    const ni = (i + 1) % totalPts;
    const [x0, y0, a0] = outer2D[i];
    const [x1, y1, a1] = outer2D[ni];

    // Outer tooth flank wall
    pushQuad(out, [x0, y0, -hz], [x1, y1, -hz], [x1, y1, hz], [x0, y0, hz]);

    if (rBore > 1e-4) {
      const ix0 = Math.cos(a0) * rBore, iy0 = Math.sin(a0) * rBore;
      const ix1 = Math.cos(a1) * rBore, iy1 = Math.sin(a1) * rBore;
      // Front face (+Z), Back face (-Z), Inner bore wall
      pushQuad(out, [ix0, iy0, hz], [x0, y0, hz], [x1, y1, hz], [ix1, iy1, hz]);
      pushQuad(out, [ix1, iy1, -hz], [x1, y1, -hz], [x0, y0, -hz], [ix0, iy0, -hz]);
      pushQuad(out, [ix1, iy1, -hz], [ix0, iy0, -hz], [ix0, iy0, hz], [ix1, iy1, hz]);
    } else {
      pushTri(out, [0, 0, hz], [x0, y0, hz], [x1, y1, hz]);
      pushTri(out, [0, 0, -hz], [x1, y1, -hz], [x0, y0, -hz]);
    }
  }

  if (hubDiameter > boreDiameter && hubLength > faceWidth) {
    buildHollowCylinderZ(out, hubDiameter / 2, rBore, hubLength, 40, null);
  }
}

/** Build internal toothed ring gear along Z */
function buildRingGearZ(out, {
  outerDiameter = 120,
  teeth = 32,
  module: mod = 2.5,
  pitchDiameter,
  faceWidth = 22,
}) {
  const z = Math.max(12, Math.round(teeth));
  const m = mod || (pitchDiameter ? pitchDiameter / z : 2.5);
  const rPitch = (m * z) / 2;
  const rInnerTip = Math.max(m * 2, rPitch - m);
  const rInnerRoot = rPitch + 1.25 * m;
  const rOuter = Math.max(outerDiameter / 2, rInnerRoot + m * 1.8);
  const hz = faceWidth / 2;

  const inner2D = [];
  for (let t = 0; t < z; t++) {
    const base = (t / z) * Math.PI * 2;
    const step = (Math.PI * 2) / z;
    const samples = [
      [0.00, rInnerRoot],
      [0.16, rInnerRoot],
      [0.28, rPitch],
      [0.36, rInnerTip],
      [0.54, rInnerTip],
      [0.62, rPitch],
      [0.74, rInnerRoot],
      [0.88, rInnerRoot],
    ];
    for (const [frac, rad] of samples) {
      const ang = base + frac * step;
      inner2D.push([Math.cos(ang) * rad, Math.sin(ang) * rad, ang]);
    }
  }

  const total = inner2D.length;
  for (let i = 0; i < total; i++) {
    const ni = (i + 1) % total;
    const [ix0, iy0, a0] = inner2D[i];
    const [ix1, iy1, a1] = inner2D[ni];
    const ox0 = Math.cos(a0) * rOuter, oy0 = Math.sin(a0) * rOuter;
    const ox1 = Math.cos(a1) * rOuter, oy1 = Math.sin(a1) * rOuter;

    pushQuad(out, [ox0, oy0, -hz], [ox1, oy1, -hz], [ox1, oy1, hz], [ox0, oy0, hz]);
    pushQuad(out, [ix1, iy1, -hz], [ix0, iy0, -hz], [ix0, iy0, hz], [ix1, iy1, hz]);
    pushQuad(out, [ix0, iy0, hz], [ox0, oy0, hz], [ox1, oy1, hz], [ix1, iy1, hz]);
    pushQuad(out, [ix1, iy1, -hz], [ox1, oy1, -hz], [ox0, oy0, -hz], [ix0, iy0, -hz]);
  }
}

/** Build UV sphere centered at origin (used inside bearings) */
function buildSphere(out, radius, latSegs = 10, lonSegs = 14) {
  for (let la = 0; la < latSegs; la++) {
    const t0 = (la / latSegs) * Math.PI;
    const t1 = ((la + 1) / latSegs) * Math.PI;
    for (let lo = 0; lo < lonSegs; lo++) {
      const p0 = (lo / lonSegs) * Math.PI * 2;
      const p1 = ((lo + 1) / lonSegs) * Math.PI * 2;
      const pt = (th, ph) => [
        radius * Math.sin(th) * Math.cos(ph),
        radius * Math.sin(th) * Math.sin(ph),
        radius * Math.cos(th),
      ];
      const a = pt(t0, p0), b = pt(t1, p0), c = pt(t1, p1), d = pt(t0, p1);
      if (la > 0) pushTri(out, a, b, c);
      if (la < latSegs - 1) pushTri(out, a, c, d);
    }
  }
}

/** Build complete deep-groove ball bearing along Z */
function buildBearingZ(out, { outerDiameter = 62, innerDiameter = 30, width = 16, ballCount = 10 }) {
  const rOut = outerDiameter / 2;
  const rIn = innerDiameter / 2;
  const span = Math.max(2, rOut - rIn);
  const outerRaceInner = rOut - span * 0.27;
  const innerRaceOuter = rIn + span * 0.27;
  const pitchR = (rOut + rIn) / 2;
  const ballR = Math.min(span * 0.26, width * 0.38);

  buildHollowCylinderZ(out, rOut, outerRaceInner, width, 48, null);
  buildHollowCylinderZ(out, innerRaceOuter, rIn, width, 48, null);

  const count = Math.max(6, Math.round(ballCount));
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const ballTris = [];
    buildSphere(ballTris, ballR, 8, 12);
    transformTris(ballTris, [Math.cos(a) * pitchR, Math.sin(a) * pitchR, 0], [0, 0, 0]);
    for (let k = 0; k < ballTris.length; k++) out.push(ballTris[k]);
  }
}

/** Build torus centered at origin, lying in XY plane around Z axis */
function buildTorusZ(out, majorR, tubeR, segU = 40, segV = 16) {
  const pt = (u, v) => {
    const cu = Math.cos(u), su = Math.sin(u);
    const cv = Math.cos(v), sv = Math.sin(v);
    const r = majorR + tubeR * cv;
    return [r * cu, r * su, tubeR * sv];
  };
  for (let i = 0; i < segU; i++) {
    const u0 = (i / segU) * Math.PI * 2;
    const u1 = ((i + 1) / segU) * Math.PI * 2;
    for (let j = 0; j < segV; j++) {
      const v0 = (j / segV) * Math.PI * 2;
      const v1 = ((j + 1) / segV) * Math.PI * 2;
      pushQuad(out, pt(u0, v0), pt(u1, v0), pt(u1, v1), pt(u0, v1));
    }
  }
}

/** Apply Euler XYZ rotation (deg) + translation to flat triangle vertex array in place */
function transformTris(arr, pos = [0, 0, 0], rotDeg = [0, 0, 0]) {
  const [tx, ty, tz] = pos;
  const rx = ((rotDeg[0] || 0) * Math.PI) / 180;
  const ry = ((rotDeg[1] || 0) * Math.PI) / 180;
  const rz = ((rotDeg[2] || 0) * Math.PI) / 180;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  for (let i = 0; i < arr.length; i += 3) {
    let x = arr[i], y = arr[i + 1], z = arr[i + 2];
    // Rot X
    let y1 = y * cx - z * sx;
    let z1 = y * sx + z * cx;
    // Rot Y
    let x2 = x * cy + z1 * sy;
    let z2 = -x * sy + z1 * cy;
    // Rot Z
    let x3 = x2 * cz - y1 * sz;
    let y3 = x2 * sz + y1 * cz;

    arr[i] = x3 + tx;
    arr[i + 1] = y3 + ty;
    arr[i + 2] = z2 + tz;
  }
}

function axisAlignDeg(axis) {
  if (axis === 'x') return [0, 90, 0];
  if (axis === 'y') return [-90, 0, 0];
  return [0, 0, 0];
}

function buildPrimitive(prim) {
  const local = [];
  const kind = (prim.kind || prim.type || 'cylinder').toLowerCase();
  const axis = (prim.axis || 'z').toLowerCase();

  if (kind === 'cylinder' || kind === 'shaft') {
    const r = prim.radius ?? (prim.diameter ? prim.diameter / 2 : 15);
    const len = prim.length ?? prim.height ?? 40;
    buildCylinderZ(local, r, len, prim.chamfer || 0, prim.segments || 48);
  } else if (kind === 'hollow_cylinder' || kind === 'flange' || kind === 'sleeve' || kind === 'bushing' || kind === 'tube') {
    const rOut = prim.outerRadius ?? (prim.outerDiameter ? prim.outerDiameter / 2 : 40);
    const rIn = prim.innerRadius ?? (prim.innerDiameter ? prim.innerDiameter / 2 : 15);
    const len = prim.length ?? prim.thickness ?? prim.height ?? 16;
    buildHollowCylinderZ(local, rOut, rIn, len, prim.segments || 56, prim.boltCircle || null);
  } else if (kind === 'box' || kind === 'plate' || kind === 'rib' || kind === 'key' || kind === 'block') {
    buildBox(local, prim.width ?? 20, prim.height ?? 20, prim.depth ?? prim.length ?? 20);
  } else if (kind === 'cone' || kind === 'frustum') {
    const rb = prim.bottomRadius ?? (prim.bottomDiameter ? prim.bottomDiameter / 2 : 20);
    const rt = prim.topRadius ?? (prim.topDiameter ? prim.topDiameter / 2 : 10);
    const len = prim.length ?? prim.height ?? 20;
    buildConeZ(local, rb, rt, len, prim.segments || 48);
  } else if (kind === 'spur_gear' || kind === 'gear') {
    buildSpurGearZ(local, prim);
  } else if (kind === 'ring_gear') {
    buildRingGearZ(local, prim);
  } else if (kind === 'bearing') {
    buildBearingZ(local, prim);
  } else if (kind === 'torus' || kind === 'oring') {
    const majorR = prim.majorRadius ?? (prim.meanDiameter ? prim.meanDiameter / 2 : 25);
    const tubeR = prim.tubeRadius ?? (prim.wireDiameter ? prim.wireDiameter / 2 : 2.5);
    buildTorusZ(local, majorR, tubeR, prim.segments || 40, 14);
  } else if (kind === 'sphere' || kind === 'hollow_sphere') {
    const rOut = prim.outerRadius ?? prim.radius ?? (prim.outerDiameter ? prim.outerDiameter / 2 : (prim.diameter ? prim.diameter / 2 : 25));
    const lat = prim.latSegments || 20;
    const lon = prim.lonSegments || 32;
    buildSphere(local, rOut, lat, lon);
    const rIn = prim.innerRadius ?? (prim.innerDiameter ? prim.innerDiameter / 2 : 0);
    if (rIn > 1e-4 && rIn < rOut) {
      buildSphere(local, rIn, Math.max(12, Math.floor(lat * 0.75)), Math.max(20, Math.floor(lon * 0.75)));
    }
  } else {
    throw new Error(`不支持的基元类型 kind="${prim.kind}"`);
  }

  // Align rotational solids built along Z to requested axis first, then apply user rotationDeg & position
  const isBox = kind === 'box' || kind === 'plate' || kind === 'rib' || kind === 'key' || kind === 'block';
  if (!isBox && axis !== 'z') {
    transformTris(local, [0, 0, 0], axisAlignDeg(axis));
  }
  const rotDeg = Array.isArray(prim.rotationDeg) ? prim.rotationDeg : [0, 0, 0];
  const pos = Array.isArray(prim.position) ? prim.position : [0, 0, 0];
  transformTris(local, pos, rotDeg);
  return local;
}

function computeStats(tris) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let sx = 0, sy = 0, sz = 0;
  const vCount = Math.floor(tris.length / 3);
  for (let i = 0; i < tris.length; i += 3) {
    const x = tris[i], y = tris[i + 1], z = tris[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    sx += x; sy += y; sz += z;
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    centroid: vCount > 0 ? [sx / vCount, sy / vCount, sz / vCount] : [0, 0, 0],
  };
}

// ---------------- GLB 2.0 Binary Writer ----------------

function writeGLB(parts, outPath) {
  const binChunks = [];
  const bufferViews = [];
  const accessors = [];
  const materials = [];
  const meshes = [];
  const nodes = [];
  let byteOffset = 0;

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const posArr = p.triangles;
    const vCount = Math.floor(posArr.length / 3);
    const normArr = new Float32Array(posArr.length);

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

    for (let t = 0; t < posArr.length; t += 9) {
      const ax = posArr[t], ay = posArr[t + 1], az = posArr[t + 2];
      const bx = posArr[t + 3], by = posArr[t + 4], bz = posArr[t + 5];
      const cx = posArr[t + 6], cy = posArr[t + 7], cz = posArr[t + 8];
      let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
      let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      for (let k = 0; k < 3; k++) {
        normArr[t + k * 3] = nx;
        normArr[t + k * 3 + 1] = ny;
        normArr[t + k * 3 + 2] = nz;
      }
      for (let k = 0; k < 9; k += 3) {
        const vx = posArr[t + k], vy = posArr[t + k + 1], vz = posArr[t + k + 2];
        if (vx < minX) minX = vx; if (vx > maxX) maxX = vx;
        if (vy < minY) minY = vy; if (vy > maxY) maxY = vy;
        if (vz < minZ) minZ = vz; if (vz > maxZ) maxZ = vz;
      }
    }

    const posBuf = Buffer.from(posArr.buffer, posArr.byteOffset, posArr.byteLength);
    const posBvIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset, byteLength: posBuf.length, target: 34962 });
    binChunks.push(posBuf);
    byteOffset += posBuf.length;

    const posAccIdx = accessors.length;
    accessors.push({
      bufferView: posBvIdx,
      componentType: 5126,
      count: vCount,
      type: 'VEC3',
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    });

    const normBuf = Buffer.from(normArr.buffer, normArr.byteOffset, normArr.byteLength);
    const normBvIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset, byteLength: normBuf.length, target: 34962 });
    binChunks.push(normBuf);
    byteOffset += normBuf.length;

    const normAccIdx = accessors.length;
    accessors.push({
      bufferView: normBvIdx,
      componentType: 5126,
      count: vCount,
      type: 'VEC3',
    });

    const [r, g, b] = hexToRgb255(p.colorHex);
    materials.push({
      name: `${p.meshName}_mat`,
      pbrMetallicRoughness: {
        baseColorFactor: [r / 255, g / 255, b / 255, 1.0],
        metallicFactor: 0.38,
        roughnessFactor: 0.42,
      },
    });

    meshes.push({
      name: p.meshName,
      primitives: [{ attributes: { POSITION: posAccIdx, NORMAL: normAccIdx }, material: i }],
    });
    nodes.push({ name: p.meshName, mesh: i });
  }

  const binPad = (4 - (byteOffset % 4)) % 4;
  if (binPad > 0) binChunks.push(Buffer.alloc(binPad, 0));
  const binTotal = Buffer.concat(binChunks);

  const gltf = {
    asset: { version: '2.0', generator: 'MechLab Blueprint-to-3D Parametric CAD CLI (by @zxy041013)' },
    scene: 0,
    scenes: [{ name: 'MechLabBlueprintAssembly', nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binTotal.length }],
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  if (jsonPad > 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

  const totalLength = 12 + 8 + jsonBuf.length + 8 + binTotal.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonBuf.length, 0);
  jsonHdr.writeUInt32LE(0x4e4f534a, 4);

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(binTotal.length, 0);
  binHdr.writeUInt32LE(0x004e4942, 4);

  fs.writeFileSync(outPath, Buffer.concat([header, jsonHdr, jsonBuf, binHdr, binTotal]));
}

// ---------------- Pure-Node Z-Buffered Preview PNG Renderer ----------------

const DIGIT_FONT = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  '#': ['010', '111', '010', '111', '010'],
};

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tBuf, data])), 0);
  return Buffer.concat([len, tBuf, data, crc]);
}

function encodePNG(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderPartsPreviewPNG(parts, outPath) {
  const W = 1280, H = 640;
  const rgba = Buffer.alloc(W * H * 4);
  const zbuf = new Float32Array(W * H);
  zbuf.fill(-1e9);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      rgba[i] = 7; rgba[i + 1] = 11; rgba[i + 2] = 20; rgba[i + 3] = 255;
    }
  }
  for (let y = 52; y < H - 20; y++) {
    const i = (y * W + 640) * 4;
    rgba[i] = 36; rgba[i + 1] = 52; rgba[i + 2] = 78; rgba[i + 3] = 255;
  }

  const drawRect = (x0, y0, rw, rh, r, g, b) => {
    for (let y = Math.max(0, y0); y < Math.min(H, y0 + rh); y++) {
      for (let x = Math.max(0, x0); x < Math.min(W, x0 + rw); x++) {
        const i = (y * W + x) * 4;
        rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
      }
    }
  };

  const drawNumber = (str, x0, y0, scale, r, g, b) => {
    let cx = x0;
    for (const ch of str) {
      const glyph = DIGIT_FONT[ch];
      if (!glyph) { cx += 4 * scale; continue; }
      for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 3; col++) {
          if (glyph[row][col] === '1') {
            drawRect(cx + col * scale, y0 + row * scale, scale, scale, r, g, b);
          }
        }
      }
      cx += 4 * scale;
    }
  };

  const renderPanel = (centerX, centerY, scalePx, explodeFactor, yaw, pitch) => {
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);

    const project = (x, y, z) => {
      const x1 = x * cy + z * sy;
      const z1 = -x * sy + z * cy;
      const y2 = y * cp - z1 * sp;
      const z2 = y * sp + z1 * cp;
      const persp = 6.2 / (6.2 - z2);
      return [centerX + x1 * scalePx * persp, centerY - y2 * scalePx * persp, z2];
    };

    const labels = [];
    for (let pIdx = 0; pIdx < parts.length; pIdx++) {
      const p = parts[pIdx];
      const [cr, cg, cb] = hexToRgb255(p.colorHex);
      const ex = p.explodeOffset[0] * explodeFactor;
      const ey = p.explodeOffset[1] * explodeFactor;
      const ez = p.explodeOffset[2] * explodeFactor;
      const tris = p.triangles;
      const triCount = Math.floor(tris.length / 9);
      const step = Math.max(1, Math.floor(triCount / 9000));

      for (let t = 0; t < triCount; t += step) {
        const o = t * 9;
        const ax = tris[o] + ex, ay = tris[o + 1] + ey, az = tris[o + 2] + ez;
        const bx = tris[o + 3] + ex, by = tris[o + 4] + ey, bz = tris[o + 5] + ez;
        const cx = tris[o + 6] + ex, cy0 = tris[o + 7] + ey, cz = tris[o + 8] + ez;

        let nx = (by - ay) * (cz - az) - (bz - az) * (cy0 - ay);
        let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
        let nz = (bx - ax) * (cy0 - ay) - (by - ay) * (cx - ax);
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        const light = 0.36 + 0.64 * Math.abs(nx * 0.48 + ny * 0.72 + nz * 0.50);

        const p0 = project(ax, ay, az);
        const p1 = project(bx, by, bz);
        const p2 = project(cx, cy0, cz);

        const minX = Math.max(centerX - 310, Math.floor(Math.min(p0[0], p1[0], p2[0])));
        const maxX = Math.min(centerX + 310, Math.ceil(Math.max(p0[0], p1[0], p2[0])));
        const minY = Math.max(54, Math.floor(Math.min(p0[1], p1[1], p2[1])));
        const maxY = Math.min(H - 12, Math.ceil(Math.max(p0[1], p1[1], p2[1])));
        const denom = (p1[1] - p2[1]) * (p0[0] - p2[0]) + (p2[0] - p1[0]) * (p0[1] - p2[1]);
        if (Math.abs(denom) < 0.2) continue;

        const rCol = Math.min(255, Math.round(cr * light));
        const gCol = Math.min(255, Math.round(cg * light));
        const bCol = Math.min(255, Math.round(cb * light));

        for (let py = minY; py <= maxY; py++) {
          for (let px = minX; px <= maxX; px++) {
            const w0 = ((p1[1] - p2[1]) * (px - p2[0]) + (p2[0] - p1[0]) * (py - p2[1])) / denom;
            const w1 = ((p2[1] - p0[1]) * (px - p2[0]) + (p0[0] - p2[0]) * (py - p2[1])) / denom;
            const w2 = 1 - w0 - w1;
            if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
              const z = w0 * p0[2] + w1 * p1[2] + w2 * p2[2];
              const idx = py * W + px;
              if (z > zbuf[idx]) {
                zbuf[idx] = z;
                const bi = idx * 4;
                rgba[bi] = rCol; rgba[bi + 1] = gCol; rgba[bi + 2] = bCol; rgba[bi + 3] = 255;
              }
            }
          }
        }
      }

      const [lx, ly] = project(p.centroid[0] + ex, p.centroid[1] + ey, p.centroid[2] + ez);
      labels.push({ num: pIdx + 1, x: Math.round(lx), y: Math.round(ly), color: [cr, cg, cb] });
    }

    if (explodeFactor > 0.1) {
      for (const lb of labels) {
        const tag = `#${lb.num}`;
        const bw = tag.length * 8 + 10;
        const bx = Math.max(centerX - 300, Math.min(centerX + 300 - bw, lb.x - Math.floor(bw / 2)));
        const by = Math.max(58, Math.min(H - 26, lb.y - 9));
        drawRect(bx - 1, by - 1, bw + 2, 18, lb.color[0], lb.color[1], lb.color[2]);
        drawRect(bx, by, bw, 16, 10, 16, 28);
        drawNumber(tag, bx + 5, by + 3, 2, 245, 250, 255);
      }
    }
  };

  drawRect(0, 0, W, 46, 12, 18, 32);
  let lx = 18;
  for (let i = 0; i < Math.min(parts.length, 16); i++) {
    const [r, g, b] = hexToRgb255(parts[i].colorHex);
    drawRect(lx, 14, 16, 16, r, g, b);
    drawNumber(`#${i + 1}`, lx + 21, 17, 2, 232, 242, 255);
    lx += 74;
  }

  renderPanel(320, 355, 136, 0.0, -0.58, 0.34);
  renderPanel(960, 355, 102, 0.85, -0.58, 0.34);

  fs.writeFileSync(outPath, encodePNG(W, H, rgba));
}

// ---------------- Pure-Node Zero-Dependency ZIP Writer ----------------

function createZipBuffer(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const compressed = zlib.deflateRawSync(data, { level: 6 });

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0, 6);
    localHdr.writeUInt16LE(8, 8); // Deflate
    localHdr.writeUInt16LE(0, 10);
    localHdr.writeUInt16LE(0, 12);
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(compressed.length, 18);
    localHdr.writeUInt32LE(data.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);

    localParts.push(localHdr, nameBuf, compressed);

    const centralHdr = Buffer.alloc(46);
    centralHdr.writeUInt32LE(0x02014b50, 0);
    centralHdr.writeUInt16LE(20, 4);
    centralHdr.writeUInt16LE(20, 6);
    centralHdr.writeUInt16LE(0, 8);
    centralHdr.writeUInt16LE(8, 10);
    centralHdr.writeUInt16LE(0, 12);
    centralHdr.writeUInt16LE(0, 14);
    centralHdr.writeUInt32LE(crc, 16);
    centralHdr.writeUInt32LE(compressed.length, 20);
    centralHdr.writeUInt32LE(data.length, 24);
    centralHdr.writeUInt16LE(nameBuf.length, 28);
    centralHdr.writeUInt16LE(0, 30);
    centralHdr.writeUInt16LE(0, 32);
    centralHdr.writeUInt16LE(0, 34);
    centralHdr.writeUInt16LE(0, 36);
    centralHdr.writeUInt32LE(0, 38);
    centralHdr.writeUInt32LE(offset, 42);

    centralParts.push(centralHdr, nameBuf);
    offset += localHdr.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

// ---------------- Main CLI ----------------

function main() {
  const args = parseArgs(process.argv);
  if (!args.spec) {
    console.error(
      '用法: node skills/mechlab-blueprint-to-3d/scripts/blueprint_to_glb.mjs --spec <blueprint.spec.json> --out <output-dir> [--pack <output.mechlab.zip>]'
    );
    process.exit(1);
  }

  const absSpec = path.resolve(args.spec);
  const spec = JSON.parse(fs.readFileSync(absSpec, 'utf8'));
  if (!spec || !Array.isArray(spec.parts) || spec.parts.length === 0) {
    throw new Error('blueprint.spec.json 必须包含非空的 parts 数组');
  }

  const outDir = path.resolve(args.out || path.join(path.dirname(absSpec), 'mechlab-build'));
  fs.mkdirSync(outDir, { recursive: true });

  // 1) Synthesize raw mm-coordinate triangle arrays per part
  const rawParts = spec.parts.map((partSpec, idx) => {
    const prims = Array.isArray(partSpec.primitives) ? partSpec.primitives : [];
    if (prims.length === 0) {
      throw new Error(`parts[${idx}] ("${partSpec.name || partSpec.meshName}") 缺少 primitives 数组`);
    }
    const tris = [];
    for (const prim of prims) {
      const pTris = buildPrimitive(prim);
      for (let k = 0; k < pTris.length; k++) tris.push(pTris[k]);
    }
    return {
      spec: partSpec,
      meshName: (partSpec.meshName || `Part_${idx + 1}`).trim(),
      colorHex: partSpec.accentColor || DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length],
      triangles: new Float32Array(tris),
    };
  });

  // 2) Compute global bounding box & normalize uniformly to MechLab [-1.54, +1.54] stage
  let gMin = [Infinity, Infinity, Infinity];
  let gMax = [-Infinity, -Infinity, -Infinity];
  for (const p of rawParts) {
    const st = computeStats(p.triangles);
    for (let k = 0; k < 3; k++) {
      if (st.min[k] < gMin[k]) gMin[k] = st.min[k];
      if (st.max[k] > gMax[k]) gMax[k] = st.max[k];
    }
  }
  const gCenter = [(gMin[0] + gMax[0]) / 2, (gMin[1] + gMax[1]) / 2, (gMin[2] + gMax[2]) / 2];
  const rawSpan = Math.max(1e-6, gMax[0] - gMin[0], gMax[1] - gMin[1], gMax[2] - gMin[2]);
  const scale = 3.08 / rawSpan;

  const finalParts = rawParts.map((p, idx) => {
    const dst = new Float32Array(p.triangles.length);
    for (let i = 0; i < p.triangles.length; i += 3) {
      dst[i] = (p.triangles[i] - gCenter[0]) * scale;
      dst[i + 1] = (p.triangles[i + 1] - gCenter[1]) * scale;
      dst[i + 2] = (p.triangles[i + 2] - gCenter[2]) * scale;
    }
    const stats = computeStats(dst);
    let explodeOffset = p.spec.explodeOffset;
    if (!Array.isArray(explodeOffset) || explodeOffset.length !== 3) {
      const [cx, cy, cz] = stats.centroid;
      const dist = Math.hypot(cx, cy, cz);
      explodeOffset = dist > 0.08
        ? [
            Number(((cx / dist) * 0.92).toFixed(3)),
            Number(((cy / dist) * 0.92).toFixed(3)),
            Number(((cz / dist) * 0.92).toFixed(3)),
          ]
        : [0, 0, Number((((idx - (rawParts.length - 1) / 2) * 0.45)).toFixed(3))];
    }

    return {
      ...p,
      triangles: dst,
      centroid: stats.centroid,
      explodeOffset,
      triCount: Math.floor(dst.length / 9),
    };
  });

  // 3) Write normalized multi-mesh model.glb
  const glbPath = path.join(outDir, 'model.glb');
  writeGLB(finalParts, glbPath);

  // 4) Write mechlab.manifest.json
  const manifest = {
    schemaVersion: 1,
    id: spec.id || path.basename(absSpec, path.extname(absSpec)),
    name: spec.name || '二维工程图参数化装配体',
    category: spec.category || '工程图转 3D · 机械装配',
    pipeline:
      spec.pipeline || finalParts.map((p) => p.spec.shortTag || p.spec.name || p.meshName).join(' → '),
    modelFile: 'model.glb',
    defaultYaw: spec.defaultYaw ?? -0.58,
    defaultPitch: spec.defaultPitch ?? 0.30,
    defaultZoom: spec.defaultZoom ?? 5.8,
    parts: finalParts.map((p, idx) => ({
      meshName: p.meshName,
      name: p.spec.name || `部件 #${idx + 1}`,
      enName: p.spec.enName || p.meshName,
      shortTag: p.spec.shortTag || p.spec.name || `部件 #${idx + 1}`,
      accentColor: p.colorHex,
      explodeOffset: p.explodeOffset,
      principle:
        p.spec.principle ||
        '由二维工程三视图参数化重建的独立机械部件，可在 MechLab 中支持手势拆解与 CT 动态剖切。',
      formula: p.spec.formula || '公称尺寸比例严格按工程图纸 1:1 映射',
      specs: Array.isArray(p.spec.specs)
        ? p.spec.specs
        : [{ label: '网格三角面', value: `${p.triCount}` }],
      courses: Array.isArray(p.spec.courses)
        ? p.spec.courses
        : ['机械制图', '机械设计基础'],
      ...(p.spec.motion ? { motion: p.spec.motion } : {}),
    })),
  };

  const manifestPath = path.join(outDir, 'mechlab.manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  // 5) Render Z-buffered Assembled + Exploded numbered QA preview PNG
  const previewPath = path.join(outDir, 'parts-preview.png');
  renderPartsPreviewPNG(finalParts, previewPath);

  console.log(`[MechLab Blueprint→3D] 参数化重建完成！`);
  console.log(`  原始包围盒 (${spec.unit || 'mm'}): ${(gMax[0] - gMin[0]).toFixed(1)} × ${(gMax[1] - gMin[1]).toFixed(1)} × ${(gMax[2] - gMin[2]).toFixed(1)}`);
  console.log(`  输出 GLB:      ${glbPath}`);
  console.log(`  输出 Manifest: ${manifestPath}`);
  console.log(`  输出预览图:    ${previewPath}`);
  finalParts.forEach((p, idx) => {
    console.log(`    #${idx + 1} [${p.meshName}] ${p.spec.name} · ${p.triCount} tris · explode=${JSON.stringify(p.explodeOffset)}`);
  });

  // 6) Optional direct .mechlab.zip packaging (pure Node zlib, zero extra dependencies)
  if (args.pack) {
    const absPack = path.resolve(args.pack);
    fs.mkdirSync(path.dirname(absPack), { recursive: true });
    const zipBuf = createZipBuffer([
      { name: 'model.glb', data: fs.readFileSync(glbPath) },
      { name: 'mechlab.manifest.json', data: fs.readFileSync(manifestPath) },
    ]);
    fs.writeFileSync(absPack, zipBuf);
    console.log(`  ✅ 已打包 .mechlab.zip: ${absPack} (${(zipBuf.length / 1024).toFixed(1)} KB)`);
  }
}

main();
