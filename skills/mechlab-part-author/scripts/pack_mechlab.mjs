#!/usr/bin/env node
/**
 * MechLab Manifest Validator & Portable .mechlab.zip Packer CLI
 *
 * Usage:
 *   node skills/mechlab-part-author/scripts/pack_mechlab.mjs \
 *     --model <path/to/model.glb> \
 *     --manifest <path/to/mechlab.manifest.json> \
 *     --out <path/to/output.mechlab.zip>
 */

import fs from 'node:fs';
import path from 'node:path';
import { zipSync } from 'fflate';

const VALID_MOTION_TYPES = new Set(['static', 'spin', 'reciprocate', 'oscillate']);
const VALID_AXES = new Set(['x', 'y', 'z']);

function parseArgs(argv) {
  const args = { model: '', manifest: '', out: '' };
  for (let i = 2; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === '--model' && argv[i + 1]) args.model = argv[++i];
    else if (tok === '--manifest' && argv[i + 1]) args.manifest = argv[++i];
    else if (tok === '--out' && argv[i + 1]) args.out = argv[++i];
  }
  return args;
}

/** Extract mesh/node names directly from a binary GLB header chunk */
function readGLBMeshNames(buf) {
  const names = new Set();
  if (buf.length < 20) return names;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) return names;

  let ptr = 12;
  while (ptr + 8 <= buf.length) {
    const chunkLen = view.getUint32(ptr, true);
    const chunkType = view.getUint32(ptr + 4, true);
    ptr += 8;
    if (chunkType === 0x4e4f534a) {
      const gltf = JSON.parse(buf.subarray(ptr, ptr + chunkLen).toString('utf8'));
      for (const node of gltf.nodes || []) {
        if (node.name) names.add(node.name.trim());
      }
      for (const mesh of gltf.meshes || []) {
        if (mesh.name) names.add(mesh.name.trim());
      }
      break;
    }
    ptr += chunkLen;
  }
  return names;
}

function validateAndNormalizeManifest(raw, glbNames) {
  const errors = [];
  const warnings = [];

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { errors: ['manifest 顶层必须是 JSON 对象'], warnings, manifest: null };
  }
  if (!raw.name || typeof raw.name !== 'string' || !raw.name.trim()) {
    errors.push('缺少必填字段 name（模型名称）');
  }
  if (!Array.isArray(raw.parts) || raw.parts.length === 0) {
    errors.push('parts 必须为非空数组');
  }

  if (Array.isArray(raw.parts)) {
    if (raw.parts.length > 32) {
      warnings.push(`部件数量 (${raw.parts.length}) 超过 WebGL2 32 个独立矩阵槽位，导入时最小部件将自动归并`);
    }

    raw.parts.forEach((p, idx) => {
      if (!p || typeof p !== 'object') {
        errors.push(`parts[${idx}] 必须为对象`);
        return;
      }
      if (!p.meshName || typeof p.meshName !== 'string') {
        errors.push(`parts[${idx}] 缺少必填字段 meshName`);
      } else if (glbNames.size > 0 && !glbNames.has(p.meshName.trim())) {
        warnings.push(
          `parts[${idx}].meshName="${p.meshName}" 未在 GLB 节点名中找到（可选名：${Array.from(glbNames).join(', ')}）`
        );
      }

      if (!p.name || typeof p.name !== 'string') {
        errors.push(`parts[${idx}] 缺少必填字段 name`);
      }

      if (p.accentColor && !/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(p.accentColor)) {
        errors.push(`parts[${idx}].accentColor="${p.accentColor}" 不是合法的十六进制颜色（如 #58d5ff）`);
      }

      if (p.explodeOffset !== undefined) {
        if (
          !Array.isArray(p.explodeOffset) ||
          p.explodeOffset.length !== 3 ||
          !p.explodeOffset.every((n) => typeof n === 'number' && Number.isFinite(n))
        ) {
          errors.push(`parts[${idx}].explodeOffset 必须是长度为 3 的数字数组 [x, y, z]`);
        }
      }

      if (p.motion !== undefined) {
        if (!p.motion || typeof p.motion !== 'object') {
          errors.push(`parts[${idx}].motion 必须是对象`);
        } else {
          if (!VALID_MOTION_TYPES.has(p.motion.type)) {
            errors.push(`parts[${idx}].motion.type="${p.motion.type}" 无效，允许值：static / spin / reciprocate / oscillate`);
          }
          if (p.motion.axis && !VALID_AXES.has(p.motion.axis)) {
            errors.push(`parts[${idx}].motion.axis="${p.motion.axis}" 无效，允许值：x / y / z`);
          }
        }
      }
    });
  }

  return {
    errors,
    warnings,
    manifest: {
      ...raw,
      schemaVersion: 1,
    },
  };
}

function main() {
  const args = parseArgs(process.argv);
  if (!args.model || !args.manifest) {
    console.error(
      '用法: node skills/mechlab-part-author/scripts/pack_mechlab.mjs --model <model.glb> --manifest <mechlab.manifest.json> --out <out.mechlab.zip>'
    );
    process.exit(1);
  }

  const absModel = path.resolve(args.model);
  const absManifest = path.resolve(args.manifest);
  const modelBase = path.basename(absModel);
  const modelBuf = fs.readFileSync(absModel);
  const manifestRaw = JSON.parse(fs.readFileSync(absManifest, 'utf8'));

  const glbNames = path.extname(absModel).toLowerCase() === '.glb'
    ? readGLBMeshNames(modelBuf)
    : new Set();

  const { errors, warnings, manifest } = validateAndNormalizeManifest(manifestRaw, glbNames);

  if (warnings.length > 0) {
    console.warn('[MechLab Packer] 校验提醒：');
    for (const w of warnings) console.warn(`  - ${w}`);
  }
  if (errors.length > 0) {
    console.error('[MechLab Packer] 校验失败，请修正以下问题后再打包：');
    for (const e of errors) console.error(`  ✗ ${e}`);
    process.exit(1);
  }

  manifest.modelFile = modelBase;

  const outPath = path.resolve(
    args.out || path.join(path.dirname(absManifest), `${manifest.id || 'custom-model'}.mechlab.zip`)
  );
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8');
  const zipped = zipSync(
    {
      [modelBase]: new Uint8Array(modelBuf),
      'mechlab.manifest.json': new Uint8Array(manifestBytes),
    },
    { level: 6 }
  );

  fs.writeFileSync(outPath, zipped);
  console.log(`[MechLab Packer] ✅ 校验通过并打包成功！`);
  console.log(`  模型名称:   ${manifest.name}`);
  console.log(`  部件数量:   ${manifest.parts.length} 个`);
  console.log(`  输出便携包: ${outPath} (${(zipped.length / 1024).toFixed(1)} KB)`);
  console.log(`  使用方式:   直接将此 .mechlab.zip 拖入 MechLab 网页即可展示 20 万粒子与手势拆解！`);
}

main();
