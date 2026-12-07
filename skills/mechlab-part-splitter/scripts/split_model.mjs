#!/usr/bin/env node
/**
 * MechLab Local Multi-Tier 3D Mechanical Part Splitter CLI (Zero API Key, No Blender Required)
 *
 * Usage:
 *   node skills/mechlab-part-splitter/scripts/split_model.mjs <input> --out <dir>
 *     [--mode auto|components|sharp|axial]
 *     [--parts 6]
 *     [--angle 38]
 *     [--axis x|y|z]
 *     [--merge 2+5,3+6]
 *     [--cut 1:y:0.0]
 *     [--rename 1=上箱体,2=太阳轮]
 *     [--name "自定义机械名称"]
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { unzipSync } from 'fflate';

const require = createRequire(import.meta.url);

const PALETTE_HEX = [
  '#58d5ff', '#ffc848', '#ff7a38', '#38ebd6', '#c285ff', '#82b8ff',
  '#f472b6', '#a3e635', '#fbbf24', '#d9f0ff', '#67e8f9', '#fb7185',
  '#34d399', '#f59e0b', '#60a5fa', '#e879f9',
];

function hexToRgb255(hex) {
  const c = hex.replace('#', '');
  const n = parseInt(c, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function parseArgs(argv) {
  const args = {
    input: '',
    out: './work/mechlab-split',
    mode: 'auto',
    parts: 6,
    angle: 38,
    axis: 'auto',
    merge: [],
    cuts: [],
    renames: new Map(),
    name: '',
  };

  for (let i = 2; i < argv.length; i++) {
    const tok = argv[i];
    if (!tok.startsWith('--') && !args.input) {
      args.input = tok;
    } else if (tok === '--out' && argv[i + 1]) {
      args.out = argv[++i];
    } else if (tok === '--mode' && argv[i + 1]) {
      args.mode = argv[++i].toLowerCase();
    } else if (tok === '--parts' && argv[i + 1]) {
      args.parts = Math.max(2, Math.min(24, Number(argv[++i]) || 6));
    } else if (tok === '--angle' && argv[i + 1]) {
      args.angle = Math.max(12, Math.min(80, Number(argv[++i]) || 38));
    } else if (tok === '--axis' && argv[i + 1]) {
      args.axis = argv[++i].toLowerCase();
    } else if (tok === '--name' && argv[i + 1]) {
      args.name = argv[++i];
    } else if (tok === '--merge' && argv[i + 1]) {
      const spec = argv[++i];
      for (const grp of spec.split(',')) {
        const nums = grp
          .split('+')
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isInteger(n) && n >= 1);
        if (nums.length >= 2) args.merge.push(nums);
      }
    } else if (tok === '--cut' && argv[i + 1]) {
      const spec = argv[++i];
      for (const item of spec.split(',')) {
        const [pStr, ax, offStr] = item.split(':');
        const pIdx = Number(pStr);
        const offset = Number(offStr ?? 0);
        if (Number.isInteger(pIdx) && pIdx >= 1 && ['x', 'y', 'z'].includes(ax) && Number.isFinite(offset)) {
          args.cuts.push({ partNum: pIdx, axis: ax, offset });
        }
      }
    } else if (tok === '--rename' && argv[i + 1]) {
      for (const pair of argv[++i].split(',')) {
        const eq = pair.indexOf('=');
        if (eq > 0) {
          const pNum = Number(pair.slice(0, eq).trim());
          const label = pair.slice(eq + 1).trim();
          if (Number.isInteger(pNum) && label) args.renames.set(pNum, label);
        }
      }
    }
  }
  return args;
}

// ---------------- Multi-Format Node Geometry Parsers ----------------

function parseSTL(buf, baseName) {
  // Check binary STL: 80-byte header + uint32 triCount, length == 84 + 50 * triCount
  if (buf.length >= 84) {
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const triCount = view.getUint32(80, true);
    if (84 + triCount * 50 === buf.length && triCount > 0) {
      const tris = new Float32Array(triCount * 9);
      let ptr = 84;
      for (let t = 0; t < triCount; t++) {
        ptr += 12; // skip normal
        const o = t * 9;
        for (let k = 0; k < 9; k++) {
          tris[o + k] = view.getFloat32(ptr, true);
          ptr += 4;
        }
        ptr += 2; // attribute byte count
      }
      return [{ name: baseName, triangles: tris }];
    }
  }

  // ASCII STL fallback
  const text = buf.toString('utf8');
  const verts = [];
  const regex = /vertex\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/g;
  let m;
  while ((m = regex.exec(text)) !== null) {
    verts.push(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  const triCount = Math.floor(verts.length / 9);
  return [{ name: baseName, triangles: new Float32Array(verts.slice(0, triCount * 9)) }];
}

function parseOBJ(buf, baseName) {
  const lines = buf.toString('utf8').split(/\r?\n/);
  const vList = [];
  const groups = new Map();
  let curGroup = baseName;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const cmd = parts[0];
    if (cmd === 'v' && parts.length >= 4) {
      vList.push(Number(parts[1]), Number(parts[2]), Number(parts[3]));
    } else if ((cmd === 'o' || cmd === 'g') && parts.length >= 2) {
      curGroup = parts.slice(1).join('_').trim() || baseName;
    } else if (cmd === 'f' && parts.length >= 4) {
      const faceIdx = [];
      for (let i = 1; i < parts.length; i++) {
        const idxStr = parts[i].split('/')[0];
        let idx = Number(idxStr);
        if (!Number.isInteger(idx) || idx === 0) continue;
        const vCount = vList.length / 3;
        idx = idx > 0 ? idx - 1 : vCount + idx;
        if (idx >= 0 && idx < vCount) faceIdx.push(idx);
      }
      if (faceIdx.length < 3) continue;
      let arr = groups.get(curGroup);
      if (!arr) {
        arr = [];
        groups.set(curGroup, arr);
      }
      // Fan triangulation for quads / n-gons
      for (let i = 1; i + 1 < faceIdx.length; i++) {
        const a = faceIdx[0] * 3, b = faceIdx[i] * 3, c = faceIdx[i + 1] * 3;
        arr.push(
          vList[a], vList[a + 1], vList[a + 2],
          vList[b], vList[b + 1], vList[b + 2],
          vList[c], vList[c + 1], vList[c + 2]
        );
      }
    }
  }

  const out = [];
  for (const [gName, arr] of groups.entries()) {
    if (arr.length >= 9) out.push({ name: gName, triangles: new Float32Array(arr) });
  }
  return out;
}

function readGltfAccessor(gltf, binBuf, accIdx) {
  const acc = gltf.accessors[accIdx];
  const bv = gltf.bufferViews[acc.bufferView];
  const byteOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const compCount = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[acc.type] || 1;
  const stride = bv.byteStride || 0;
  const ct = acc.componentType;
  const compSize = ct === 5126 || ct === 5125 ? 4 : ct === 5123 || ct === 5122 ? 2 : 1;
  const view = new DataView(binBuf.buffer, binBuf.byteOffset, binBuf.byteLength);
  const out = new Float32Array(acc.count * compCount);

  const readVal = (off) => {
    if (ct === 5126) return view.getFloat32(off, true);
    if (ct === 5125) return view.getUint32(off, true);
    if (ct === 5123) return view.getUint16(off, true);
    if (ct === 5121) return view.getUint8(off);
    if (ct === 5122) return view.getInt16(off, true);
    return view.getInt8(off);
  };

  for (let i = 0; i < acc.count; i++) {
    const elemBase = byteOffset + i * (stride || compCount * compSize);
    for (let k = 0; k < compCount; k++) {
      out[i * compCount + k] = readVal(elemBase + k * compSize);
    }
  }
  return out;
}

function mulMat4(a, b) {
  const o = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      o[col * 4 + row] =
        a[0 * 4 + row] * b[col * 4 + 0] +
        a[1 * 4 + row] * b[col * 4 + 1] +
        a[2 * 4 + row] * b[col * 4 + 2] +
        a[3 * 4 + row] * b[col * 4 + 3];
    }
  }
  return o;
}

function nodeLocalMat4(node) {
  if (Array.isArray(node.matrix) && node.matrix.length === 16) {
    return new Float32Array(node.matrix);
  }
  const t = node.translation || [0, 0, 0];
  const r = node.rotation || [0, 0, 0, 1];
  const s = node.scale || [1, 1, 1];
  const [x, y, z, w] = r;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  const m = new Float32Array(16);
  m[0] = (1 - (yy + zz)) * s[0];
  m[1] = (xy + wz) * s[0];
  m[2] = (xz - wy) * s[0];
  m[4] = (xy - wz) * s[1];
  m[5] = (1 - (xx + zz)) * s[1];
  m[6] = (yz + wx) * s[1];
  m[8] = (xz + wy) * s[2];
  m[9] = (yz - wx) * s[2];
  m[10] = (1 - (xx + yy)) * s[2];
  m[12] = t[0]; m[13] = t[1]; m[14] = t[2]; m[15] = 1;
  return m;
}

function parseGLBOrGLTF(filePath, buf, baseName) {
  let gltf, binBuf;
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.glb') {
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    if (view.getUint32(0, true) !== 0x46546c67) throw new Error('无效的 GLB 文件头');
    let ptr = 12;
    while (ptr + 8 <= buf.length) {
      const chunkLen = view.getUint32(ptr, true);
      const chunkType = view.getUint32(ptr + 4, true);
      ptr += 8;
      if (chunkType === 0x4e4f534a) {
        gltf = JSON.parse(buf.subarray(ptr, ptr + chunkLen).toString('utf8'));
      } else if (chunkType === 0x004e4942) {
        binBuf = buf.subarray(ptr, ptr + chunkLen);
      }
      ptr += chunkLen;
    }
  } else {
    gltf = JSON.parse(buf.toString('utf8'));
    const uri = gltf.buffers?.[0]?.uri || '';
    if (uri.startsWith('data:')) {
      binBuf = Buffer.from(uri.split(',')[1], 'base64');
    } else if (uri) {
      binBuf = fs.readFileSync(path.join(path.dirname(filePath), uri));
    }
  }
  if (!gltf || !binBuf) throw new Error('GLB/glTF 缺少 JSON 或二进制缓冲区');

  const out = [];
  const ident = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  const walk = (nodeIdx, parentMat) => {
    const node = gltf.nodes[nodeIdx];
    const worldMat = mulMat4(parentMat, nodeLocalMat4(node));
    if (node.mesh !== undefined) {
      const mesh = gltf.meshes[node.mesh];
      const trisList = [];
      for (const prim of mesh.primitives || []) {
        if (prim.attributes?.POSITION === undefined) continue;
        const pos = readGltfAccessor(gltf, binBuf, prim.attributes.POSITION);
        const idx = prim.indices !== undefined ? readGltfAccessor(gltf, binBuf, prim.indices) : null;
        const triCount = idx ? Math.floor(idx.length / 3) : Math.floor(pos.length / 9);
        const m = worldMat;
        for (let t = 0; t < triCount; t++) {
          for (let k = 0; k < 3; k++) {
            const vi = (idx ? idx[t * 3 + k] : t * 3 + k) * 3;
            const vx = pos[vi], vy = pos[vi + 1], vz = pos[vi + 2];
            trisList.push(
              m[0] * vx + m[4] * vy + m[8] * vz + m[12],
              m[1] * vx + m[5] * vy + m[9] * vz + m[13],
              m[2] * vx + m[6] * vy + m[10] * vz + m[14]
            );
          }
        }
      }
      if (trisList.length >= 9) {
        out.push({
          name: (node.name || mesh.name || `${baseName}_${out.length + 1}`).trim(),
          triangles: new Float32Array(trisList),
        });
      }
    }
    for (const childIdx of node.children || []) {
      walk(childIdx, worldMat);
    }
  };

  const scene = gltf.scenes?.[gltf.scene ?? 0];
  for (const rootIdx of scene?.nodes || []) {
    walk(rootIdx, ident);
  }
  return out;
}

function parse3MF(buf, baseName) {
  const unzipped = unzipSync(new Uint8Array(buf));
  const modelKey = Object.keys(unzipped).find((k) => /\.model$/i.test(k));
  if (!modelKey) throw new Error('3MF 文件中未找到 .model 描述文件');
  const xml = Buffer.from(unzipped[modelKey]).toString('utf8');
  const out = [];
  const objRegex = /<object\b([^>]*)>([\s\S]*?)<\/object>/gi;
  let om;
  while ((om = objRegex.exec(xml)) !== null) {
    const attrs = om[1];
    const body = om[2];
    const nameMatch = /name="([^"]+)"/i.exec(attrs);
    const verts = [];
    const vReg = /<vertex\s+[^>]*x="([^"]+)"[^>]*y="([^"]+)"[^>]*z="([^"]+)"/gi;
    let vm;
    while ((vm = vReg.exec(body)) !== null) {
      verts.push(Number(vm[1]), Number(vm[2]), Number(vm[3]));
    }
    const tris = [];
    const tReg = /<triangle\s+[^>]*v1="(\d+)"[^>]*v2="(\d+)"[^>]*v3="(\d+)"/gi;
    let tm;
    while ((tm = tReg.exec(body)) !== null) {
      const i1 = Number(tm[1]) * 3, i2 = Number(tm[2]) * 3, i3 = Number(tm[3]) * 3;
      if (i1 + 2 < verts.length && i2 + 2 < verts.length && i3 + 2 < verts.length) {
        tris.push(
          verts[i1], verts[i1 + 1], verts[i1 + 2],
          verts[i2], verts[i2 + 1], verts[i2 + 2],
          verts[i3], verts[i3 + 1], verts[i3 + 2]
        );
      }
    }
    if (tris.length >= 9) {
      out.push({ name: nameMatch?.[1] || `${baseName}_${out.length + 1}`, triangles: new Float32Array(tris) });
    }
  }
  return out;
}

async function parseStepOrIges(buf, ext, baseName) {
  const occtimportjs = require('occt-import-js');
  const occt = await occtimportjs();
  const res =
    ext === '.iges' || ext === '.igs'
      ? occt.ReadIgesFile(new Uint8Array(buf), null)
      : occt.ReadStepFile(new Uint8Array(buf), null);
  if (!res?.success || !res.meshes?.length) {
    throw new Error('STEP/IGES 未解析出有效实体');
  }
  const out = [];
  for (let i = 0; i < res.meshes.length; i++) {
    const m = res.meshes[i];
    const pos = m.attributes?.position?.array;
    const idx = m.index?.array;
    if (!pos || !idx || idx.length < 3) continue;
    const triCount = Math.floor(idx.length / 3);
    const tris = new Float32Array(triCount * 9);
    for (let t = 0; t < triCount; t++) {
      const o = t * 9;
      for (let k = 0; k < 3; k++) {
        const vi = idx[t * 3 + k] * 3;
        tris[o + k * 3 + 0] = pos[vi];
        tris[o + k * 3 + 1] = pos[vi + 1];
        tris[o + k * 3 + 2] = pos[vi + 2];
      }
    }
    out.push({ name: (m.name || `${baseName}_实体${i + 1}`).trim(), triangles: tris });
  }
  return out;
}

async function loadInputModel(filePath) {
  const buf = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const baseName = path.basename(filePath, ext);
  if (ext === '.stl') return parseSTL(buf, baseName);
  if (ext === '.obj') return parseOBJ(buf, baseName);
  if (ext === '.glb' || ext === '.gltf') return parseGLBOrGLTF(filePath, buf, baseName);
  if (ext === '.3mf') return parse3MF(buf, baseName);
  if (ext === '.step' || ext === '.stp' || ext === '.iges' || ext === '.igs') {
    return parseStepOrIges(buf, ext, baseName);
  }
  throw new Error(`CLI 拆件脚本暂不支持 ${ext}，请先转成 STL / OBJ / GLB / 3MF / STEP`);
}

// ---------------- Geometry Metrics & Multi-Tier Split Algorithms ----------------

function computeStats(tris) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let areaSum = 0, cx = 0, cy = 0, cz = 0;
  const n = Math.floor(tris.length / 9);
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const ax = tris[o], ay = tris[o + 1], az = tris[o + 2];
    const bx = tris[o + 3], by = tris[o + 4], bz = tris[o + 5];
    const cx0 = tris[o + 6], cy0 = tris[o + 7], cz0 = tris[o + 8];
    if (ax < minX) minX = ax; if (ay < minY) minY = ay; if (az < minZ) minZ = az;
    if (ax > maxX) maxX = ax; if (ay > maxY) maxY = ay; if (az > maxZ) maxZ = az;
    if (bx < minX) minX = bx; if (by < minY) minY = by; if (bz < minZ) minZ = bz;
    if (bx > maxX) maxX = bx; if (by > maxY) maxY = by; if (bz > maxZ) maxZ = bz;
    if (cx0 < minX) minX = cx0; if (cy0 < minY) minY = cy0; if (cz0 < minZ) minZ = cz0;
    if (cx0 > maxX) maxX = cx0; if (cy0 > maxY) maxY = cy0; if (cz0 > maxZ) maxZ = cz0;
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx0 - ax, acy = cy0 - ay, acz = cz0 - az;
    const a = 0.5 * Math.hypot(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx);
    areaSum += a;
    cx += ((ax + bx + cx0) / 3) * a;
    cy += ((ay + by + cy0) / 3) * a;
    cz += ((az + bz + cz0) / 3) * a;
  }
  if (areaSum > 1e-12) { cx /= areaSum; cy /= areaSum; cz /= areaSum; }
  else { cx = (minX + maxX) * 0.5; cy = (minY + maxY) * 0.5; cz = (minZ + maxZ) * 0.5; }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ], centroid: [cx, cy, cz], area: areaSum, triCount: n };
}

function concatFloat32(arrays) {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Float32Array(total);
  let off = 0;
  for (const a of arrays) { out.set(a, off); off += a.length; }
  return out;
}

function mergeBucketsToMax(rawGroups, baseName, maxParts) {
  const enriched = rawGroups
    .filter((a) => a.length >= 9)
    .map((tris) => ({ tris, ...computeStats(tris) }));
  enriched.sort((a, b) => b.area - a.area);
  const totalArea = enriched.reduce((s, p) => s + p.area, 0) || 1;

  const kept = [];
  const buckets = [];
  for (const p of enriched) {
    const isMajor = kept.length < maxParts && (kept.length < 2 || p.area / totalArea >= 0.004);
    if (isMajor) {
      kept.push(p);
      buckets.push([p.tris]);
    } else {
      let bestK = 0, bestD = Infinity;
      for (let k = 0; k < kept.length; k++) {
        const d = Math.hypot(
          p.centroid[0] - kept[k].centroid[0],
          p.centroid[1] - kept[k].centroid[1],
          p.centroid[2] - kept[k].centroid[2]
        );
        if (d < bestD) { bestD = d; bestK = k; }
      }
      buckets[bestK].push(p.tris);
    }
  }
  return buckets.map((b, i) => ({ name: `${baseName}_Part_${i + 1}`, triangles: concatFloat32(b) }));
}

function splitByComponents(tris, baseName, maxParts) {
  const triCount = Math.floor(tris.length / 9);
  const stats = computeStats(tris);
  const diag = Math.hypot(
    stats.max[0] - stats.min[0],
    stats.max[1] - stats.min[1],
    stats.max[2] - stats.min[2]
  ) || 1;
  const qScale = 4000 / diag;
  const vMap = new Map();
  const parent = new Int32Array(triCount);
  for (let i = 0; i < triCount; i++) parent[i] = i;
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[rb] = ra; };

  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    for (let k = 0; k < 3; k++) {
      const key = `${Math.round((tris[o + k * 3] - stats.min[0]) * qScale)},${Math.round((tris[o + k * 3 + 1] - stats.min[1]) * qScale)},${Math.round((tris[o + k * 3 + 2] - stats.min[2]) * qScale)}`;
      const prev = vMap.get(key);
      if (prev === undefined) vMap.set(key, t);
      else union(t, prev);
    }
  }

  const groups = new Map();
  for (let t = 0; t < triCount; t++) {
    const r = find(t);
    let list = groups.get(r);
    if (!list) { list = []; groups.set(r, list); }
    list.push(t);
  }
  if (groups.size <= 1) return [{ name: baseName, triangles: tris }];

  const arrays = [];
  for (const triIndices of groups.values()) {
    const arr = new Float32Array(triIndices.length * 9);
    for (let i = 0; i < triIndices.length; i++) {
      const sO = triIndices[i] * 9, dO = i * 9;
      for (let m = 0; m < 9; m++) arr[dO + m] = tris[sO + m];
    }
    arrays.push(arr);
  }
  return mergeBucketsToMax(arrays, baseName, maxParts);
}

function splitBySharpCreases(tris, baseName, angleDeg, targetParts) {
  const triCount = Math.floor(tris.length / 9);
  const stats = computeStats(tris);
  const diag = Math.hypot(
    stats.max[0] - stats.min[0],
    stats.max[1] - stats.min[1],
    stats.max[2] - stats.min[2]
  ) || 1;
  const qScale = 3000 / diag;
  const cosLimit = Math.cos((angleDeg * Math.PI) / 180);

  const normals = new Float32Array(triCount * 3);
  const edgeFirst = new Map();
  const parent = new Int32Array(triCount);
  for (let i = 0; i < triCount; i++) parent[i] = i;
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[rb] = ra; };

  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    const ax = tris[o], ay = tris[o + 1], az = tris[o + 2];
    const bx = tris[o + 3], by = tris[o + 4], bz = tris[o + 5];
    const cx = tris[o + 6], cy = tris[o + 7], cz = tris[o + 8];
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    normals[t * 3] = nx; normals[t * 3 + 1] = ny; normals[t * 3 + 2] = nz;

    const vKeys = [0, 1, 2].map((k) =>
      `${Math.round((tris[o + k * 3] - stats.min[0]) * qScale)},${Math.round((tris[o + k * 3 + 1] - stats.min[1]) * qScale)},${Math.round((tris[o + k * 3 + 2] - stats.min[2]) * qScale)}`
    );
    for (let e = 0; e < 3; e++) {
      const k1 = vKeys[e], k2 = vKeys[(e + 1) % 3];
      const eKey = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
      const other = edgeFirst.get(eKey);
      if (other === undefined) {
        edgeFirst.set(eKey, t);
      } else {
        const dot =
          normals[other * 3] * nx +
          normals[other * 3 + 1] * ny +
          normals[other * 3 + 2] * nz;
        // Merge across smooth edges, cut across sharp mechanical creases!
        if (dot >= cosLimit) union(t, other);
      }
    }
  }

  const groups = new Map();
  for (let t = 0; t < triCount; t++) {
    const r = find(t);
    let list = groups.get(r);
    if (!list) { list = []; groups.set(r, list); }
    list.push(t);
  }
  if (groups.size <= 1) return splitByAxialSlices(tris, baseName, 'auto', targetParts);

  const arrays = [];
  for (const triIndices of groups.values()) {
    const arr = new Float32Array(triIndices.length * 9);
    for (let i = 0; i < triIndices.length; i++) {
      const sO = triIndices[i] * 9, dO = i * 9;
      for (let m = 0; m < 9; m++) arr[dO + m] = tris[sO + m];
    }
    arrays.push(arr);
  }
  return mergeBucketsToMax(arrays, baseName, targetParts);
}

function splitByAxialSlices(tris, baseName, axisOpt, count) {
  const stats = computeStats(tris);
  const spans = [
    stats.max[0] - stats.min[0],
    stats.max[1] - stats.min[1],
    stats.max[2] - stats.min[2],
  ];
  let axIdx = axisOpt === 'x' ? 0 : axisOpt === 'y' ? 1 : axisOpt === 'z' ? 2 : 0;
  if (axisOpt === 'auto') {
    axIdx = spans[0] >= spans[1] && spans[0] >= spans[2] ? 0 : spans[1] >= spans[2] ? 1 : 2;
  }
  const minV = stats.min[axIdx];
  const span = Math.max(1e-6, spans[axIdx]);
  const buckets = Array.from({ length: count }, () => []);
  const triCount = Math.floor(tris.length / 9);

  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    const mid = (tris[o + axIdx] + tris[o + 3 + axIdx] + tris[o + 6 + axIdx]) / 3;
    const bi = Math.max(0, Math.min(count - 1, Math.floor(((mid - minV) / span) * count)));
    for (let k = 0; k < 9; k++) buckets[bi].push(tris[o + k]);
  }
  return buckets
    .map((arr, idx) => ({ name: `${baseName}_段${idx + 1}`, triangles: new Float32Array(arr) }))
    .filter((p) => p.triangles.length >= 9);
}

function applyPlaneCut(parts, cut) {
  const idx = cut.partNum - 1;
  if (idx < 0 || idx >= parts.length) return parts;
  const target = parts[idx];
  const axIdx = cut.axis === 'x' ? 0 : cut.axis === 'y' ? 1 : 2;
  const tris = target.triangles;
  const triCount = Math.floor(tris.length / 9);
  const posSide = [], negSide = [];
  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    const mid = (tris[o + axIdx] + tris[o + 3 + axIdx] + tris[o + 6 + axIdx]) / 3;
    const dst = mid >= cut.offset ? posSide : negSide;
    for (let k = 0; k < 9; k++) dst.push(tris[o + k]);
  }
  if (posSide.length < 9 || negSide.length < 9) return parts;
  const next = [...parts];
  next.splice(
    idx,
    1,
    { name: `${target.name}_A`, triangles: new Float32Array(posSide) },
    { name: `${target.name}_B`, triangles: new Float32Array(negSide) }
  );
  return next;
}

function applyMerges(parts, mergeGroups) {
  if (mergeGroups.length === 0) return parts;
  const consumed = new Set();
  const next = [];
  for (const grp of mergeGroups) {
    const valid = grp.map((n) => n - 1).filter((i) => i >= 0 && i < parts.length && !consumed.has(i));
    if (valid.length < 2) continue;
    valid.forEach((i) => consumed.add(i));
    next.push({
      name: parts[valid[0]].name,
      triangles: concatFloat32(valid.map((i) => parts[i].triangles)),
    });
  }
  for (let i = 0; i < parts.length; i++) {
    if (!consumed.has(i)) next.push(parts[i]);
  }
  return next;
}

// ---------------- Pure-Node Binary GLB 2.0 Exporter ----------------

function computeFlatNormals(tris) {
  const normals = new Float32Array(tris.length);
  const n = Math.floor(tris.length / 9);
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const abx = tris[o + 3] - tris[o], aby = tris[o + 4] - tris[o + 1], abz = tris[o + 5] - tris[o + 2];
    const acx = tris[o + 6] - tris[o], acy = tris[o + 7] - tris[o + 1], acz = tris[o + 8] - tris[o + 2];
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    for (let k = 0; k < 3; k++) {
      normals[o + k * 3] = nx; normals[o + k * 3 + 1] = ny; normals[o + k * 3 + 2] = nz;
    }
  }
  return normals;
}

function writeMultiPartGLB(parts, outPath) {
  const binChunks = [];
  let byteOffset = 0;
  const bufferViews = [];
  const accessors = [];
  const materials = [];
  const meshes = [];
  const nodes = [];

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const pos = p.triangles;
    const norm = computeFlatNormals(pos);
    const vCount = Math.floor(pos.length / 3);
    const stats = computeStats(pos);

    const posBuf = Buffer.from(pos.buffer, pos.byteOffset, pos.byteLength);
    const posViewIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset, byteLength: posBuf.length, target: 34962 });
    binChunks.push(posBuf);
    byteOffset += posBuf.length;

    const normBuf = Buffer.from(norm.buffer, norm.byteOffset, norm.byteLength);
    const normViewIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset, byteLength: normBuf.length, target: 34962 });
    binChunks.push(normBuf);
    byteOffset += normBuf.length;

    const posAccIdx = accessors.length;
    accessors.push({
      bufferView: posViewIdx,
      componentType: 5126,
      count: vCount,
      type: 'VEC3',
      min: stats.min,
      max: stats.max,
    });
    const normAccIdx = accessors.length;
    accessors.push({
      bufferView: normViewIdx,
      componentType: 5126,
      count: vCount,
      type: 'VEC3',
    });

    const [r, g, b] = hexToRgb255(p.colorHex);
    materials.push({
      name: `${p.name}_mat`,
      pbrMetallicRoughness: {
        baseColorFactor: [r / 255, g / 255, b / 255, 1.0],
        metallicFactor: 0.35,
        roughnessFactor: 0.45,
      },
    });

    meshes.push({
      name: p.name,
      primitives: [
        {
          attributes: { POSITION: posAccIdx, NORMAL: normAccIdx },
          material: i,
        },
      ],
    });
    nodes.push({ name: p.name, mesh: i });
  }

  // Pad BIN chunk to 4-byte boundary
  const binPad = (4 - (byteOffset % 4)) % 4;
  if (binPad > 0) binChunks.push(Buffer.alloc(binPad, 0));
  const binTotal = Buffer.concat(binChunks);

  const gltf = {
    asset: { version: '2.0', generator: 'MechLab Part Splitter CLI' },
    scene: 0,
    scenes: [{ name: 'MechLabAssembly', nodes: nodes.map((_, i) => i) }],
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
  header.writeUInt32LE(0x46546c67, 0); // 'glTF'
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonBuf.length, 0);
  jsonHdr.writeUInt32LE(0x4e4f534a, 4); // 'JSON'

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(binTotal.length, 0);
  binHdr.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

  fs.writeFileSync(outPath, Buffer.concat([header, jsonHdr, jsonBuf, binHdr, binTotal]));
}

// ---------------- Pure-Node Z-Buffered Multi-View PNG Preview Renderer ----------------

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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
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

  // Dark studio gradient background
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      rgba[i] = 7; rgba[i + 1] = 11; rgba[i + 2] = 20; rgba[i + 3] = 255;
    }
  }
  // Center divider hairline
  for (let y = 52; y < H - 20; y++) {
    const i = (y * W + 640) * 4;
    rgba[i] = 36; rgba[i + 1] = 52; rgba[i + 2] = 78; rgba[i + 3] = 255;
  }

  const drawRect = (x0, y0, rw, rh, r, g, b, a = 255) => {
    for (let y = Math.max(0, y0); y < Math.min(H, y0 + rh); y++) {
      for (let x = Math.max(0, x0); x < Math.min(W, x0 + rw); x++) {
        const i = (y * W + x) * 4;
        rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = a;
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
      // Stride very dense meshes slightly so PNG preview renders in < 0.3s
      const step = Math.max(1, Math.floor(triCount / 8500));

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
        const light = 0.38 + 0.62 * Math.abs(nx * 0.48 + ny * 0.72 + nz * 0.50);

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

      const [lx, ly] = project(
        p.centroid[0] + ex,
        p.centroid[1] + ey,
        p.centroid[2] + ez
      );
      labels.push({ num: pIdx + 1, x: Math.round(lx), y: Math.round(ly), color: [cr, cg, cb] });
    }

    // Draw crisp numbered part badges on exploded panel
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

  // Top legend bar showing color swatches & #1..#N numbers
  drawRect(0, 0, W, 46, 12, 18, 32);
  let lx = 18;
  for (let i = 0; i < Math.min(parts.length, 16); i++) {
    const [r, g, b] = hexToRgb255(parts[i].colorHex);
    drawRect(lx, 14, 16, 16, r, g, b);
    drawNumber(`#${i + 1}`, lx + 21, 17, 2, 232, 242, 255);
    lx += 74;
  }

  // Left: Assembled View | Right: Exploded Numbered View
  renderPanel(320, 355, 138, 0.0, -0.55, 0.34);
  renderPanel(960, 355, 104, 0.85, -0.55, 0.34);

  fs.writeFileSync(outPath, encodePNG(W, H, rgba));
}

// ---------------- Main CLI Execution ----------------

async function main() {
  const args = parseArgs(process.argv);
  if (!args.input) {
    console.error('用法: node skills/mechlab-part-splitter/scripts/split_model.mjs <模型路径> --out <输出目录> [--mode auto|components|sharp|axial] [--parts 6]');
    process.exit(1);
  }

  const absIn = path.resolve(args.input);
  const absOut = path.resolve(args.out);
  fs.mkdirSync(absOut, { recursive: true });

  const baseName = args.name || path.basename(absIn, path.extname(absIn));
  console.log(`[MechLab Splitter] 读取模型: ${absIn}`);

  let parts = await loadInputModel(absIn);
  let strategy = 'native-hierarchy';

  if (parts.length === 1) {
    const single = parts[0].triangles;
    if (args.mode === 'axial') {
      parts = splitByAxialSlices(single, baseName, args.axis, args.parts);
      strategy = `axial-${args.axis}`;
    } else if (args.mode === 'sharp') {
      parts = splitBySharpCreases(single, baseName, args.angle, args.parts);
      strategy = `sharp-crease-${args.angle}deg`;
    } else {
      const compSplit = splitByComponents(single, baseName, Math.max(args.parts, 16));
      if (compSplit.length > 1 || args.mode === 'components') {
        parts = compSplit;
        strategy = compSplit.length > 1 ? 'topological-components' : 'single-shell';
      } else {
        parts = splitBySharpCreases(single, baseName, args.angle, args.parts);
        strategy = `welded-sharp-crease-${args.angle}deg`;
      }
    }
  }

  // Normalize assembly cleanly to centered [-1.54..+1.54] MechLab coordinate frame BEFORE interactive cuts
  let gMin = [Infinity, Infinity, Infinity], gMax = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) {
    const s = computeStats(p.triangles);
    for (let k = 0; k < 3; k++) {
      if (s.min[k] < gMin[k]) gMin[k] = s.min[k];
      if (s.max[k] > gMax[k]) gMax[k] = s.max[k];
    }
  }
  const gCenter = [(gMin[0] + gMax[0]) / 2, (gMin[1] + gMax[1]) / 2, (gMin[2] + gMax[2]) / 2];
  const scale = 3.08 / Math.max(1e-6, gMax[0] - gMin[0], gMax[1] - gMin[1], gMax[2] - gMin[2]);

  parts = parts.map((p) => {
    const dst = new Float32Array(p.triangles.length);
    for (let i = 0; i < p.triangles.length; i += 3) {
      dst[i] = (p.triangles[i] - gCenter[0]) * scale;
      dst[i + 1] = (p.triangles[i + 1] - gCenter[1]) * scale;
      dst[i + 2] = (p.triangles[i + 2] - gCenter[2]) * scale;
    }
    return { name: p.name, triangles: dst };
  });

  // Apply user/Agent interactive refinements (--cut and --merge and --rename)
  for (const cut of args.cuts) parts = applyPlaneCut(parts, cut);
  parts = applyMerges(parts, args.merge);

  // Deduplicate mesh names and compute per-part stats + explode vectors
  const seenNames = new Map();
  const finalParts = parts.map((p, idx) => {
    let cleanName = args.renames.get(idx + 1) || p.name || `Part_${idx + 1}`;
    const c = seenNames.get(cleanName) || 0;
    seenNames.set(cleanName, c + 1);
    if (c > 0) cleanName = `${cleanName}_${c + 1}`;

    const stats = computeStats(p.triangles);
    const [cx, cy, cz] = stats.centroid;
    const dist = Math.hypot(cx, cy, cz);
    let explodeOffset;
    if (parts.length === 1) {
      explodeOffset = [0, 0, 0];
    } else if (dist > 0.08) {
      const mag = 0.78 + Math.min(0.62, dist * 0.4);
      explodeOffset = [
        Number(((cx / dist) * mag).toFixed(3)),
        Number(((cy / dist) * mag).toFixed(3)),
        Number(((cz / dist) * mag).toFixed(3)),
      ];
    } else {
      const ang = (idx * 2.39996) % (Math.PI * 2);
      explodeOffset = [
        Number((Math.cos(ang) * 0.65).toFixed(3)),
        Number((Math.sin(ang) * 0.55).toFixed(3)),
        0.25,
      ];
    }

    return {
      index: idx + 1,
      name: cleanName,
      triangles: p.triangles,
      colorHex: PALETTE_HEX[idx % PALETTE_HEX.length],
      centroid: stats.centroid.map((v) => Number(v.toFixed(3))),
      size: [
        Number((stats.max[0] - stats.min[0]).toFixed(3)),
        Number((stats.max[1] - stats.min[1]).toFixed(3)),
        Number((stats.max[2] - stats.min[2]).toFixed(3)),
      ],
      triCount: stats.triCount,
      explodeOffset,
    };
  });

  const glbPath = path.join(absOut, 'model.glb');
  const draftManifestPath = path.join(absOut, 'mechlab.manifest.draft.json');
  const reportPath = path.join(absOut, 'split-report.json');
  const previewPath = path.join(absOut, 'parts-preview.png');

  writeMultiPartGLB(finalParts, glbPath);
  renderPartsPreviewPNG(finalParts, previewPath);

  const draftManifest = {
    schemaVersion: 1,
    name: baseName,
    category: '自定义导入 · 机械装配',
    pipeline: finalParts.slice(0, 5).map((p) => p.name).join(' → '),
    modelFile: 'model.glb',
    defaultYaw: -0.45,
    defaultPitch: 0.24,
    defaultZoom: 6.2,
    parts: finalParts.map((p) => ({
      meshName: p.name,
      name: p.name,
      enName: `Component ${p.index}`,
      shortTag: p.name.slice(0, 12),
      accentColor: p.colorHex,
      explodeOffset: p.explodeOffset,
      principle: '（待由 mechlab-part-author 补全该部件的机械原理与功用）',
      formula: '（待补充核心力学或运动学关系）',
      specs: [
        { label: '三角面片数', value: `${p.triCount.toLocaleString()} tris` },
        { label: '归一化尺寸', value: p.size.join(' × ') },
      ],
      courses: ['机械设计', '机械原理'],
      motion: { type: 'static', axis: 'x', speed: 1.5 },
    })),
  };

  fs.writeFileSync(draftManifestPath, JSON.stringify(draftManifest, null, 2), 'utf8');
  fs.writeFileSync(
    reportPath,
    JSON.stringify(
      {
        input: absIn,
        strategy,
        partCount: finalParts.length,
        outputs: { glb: glbPath, draftManifest: draftManifestPath, preview: previewPath },
        parts: finalParts.map(({ triangles: _t, ...rest }) => rest),
      },
      null,
      2
    ),
    'utf8'
  );

  console.log(`[MechLab Splitter] 拆件完成！策略=${strategy}，共 ${finalParts.length} 个独立部件：`);
  for (const p of finalParts) {
    console.log(`  #${p.index}  ${p.name}  (${p.triCount} tris, color=${p.colorHex}, center=[${p.centroid.join(', ')}])`);
  }
  console.log(`  GLB 输出:      ${glbPath}`);
  console.log(`  初稿清单:      ${draftManifestPath}`);
  console.log(`  编号预览图:    ${previewPath}`);
}

main().catch((err) => {
  console.error('[MechLab Splitter Error]', err.message || err);
  process.exit(1);
});
