import * as THREE from 'three';
import { unzipSync } from 'fflate';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import { TDSLoader } from 'three/examples/jsm/loaders/TDSLoader.js';
import { MechLabManifest } from '../types';
import { validateManifest } from '../models/manifestSchema';
import {
  CompiledCustomModelRecord,
  RawMeshPart,
  compileAssemblyToParticleRecord,
  extractWorldTriangles,
  splitTopologicalShells,
} from './meshSplitter';

export const SUPPORTED_IMPORT_EXTENSIONS = [
  '.glb',
  '.gltf',
  '.obj',
  '.fbx',
  '.stl',
  '.ply',
  '.dae',
  '.3mf',
  '.3ds',
  '.step',
  '.stp',
  '.iges',
  '.igs',
  '.zip',
  '.json',
  '.bin',
  '.mtl',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
];

const MODEL_PRIMARY_EXTS = [
  '.glb',
  '.gltf',
  '.step',
  '.stp',
  '.iges',
  '.igs',
  '.obj',
  '.fbx',
  '.stl',
  '.ply',
  '.dae',
  '.3mf',
  '.3ds',
];

interface VirtualFile {
  name: string;
  baseName: string;
  ext: string;
  data: Uint8Array;
}

function getExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

function getBaseName(pathStr: string): string {
  const parts = pathStr.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || pathStr;
}

function stripExt(name: string): string {
  const base = getBaseName(name);
  const idx = base.lastIndexOf('.');
  return idx > 0 ? base.slice(0, idx) : base;
}

function rgbFloatToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function extractMaterialHex(mat: THREE.Material | THREE.Material[] | undefined): string | undefined {
  if (!mat) return undefined;
  const m = Array.isArray(mat) ? mat[0] : mat;
  if (!m) return undefined;
  const col = (m as THREE.MeshStandardMaterial).color;
  if (col && typeof col.r === 'number') {
    // Avoid near-black or flat white CAD defaults overriding our luminous palette
    const lum = col.r * 0.299 + col.g * 0.587 + col.b * 0.114;
    if (lum > 0.18 && lum < 0.92) {
      return rgbFloatToHex(col.r, col.g, col.b);
    }
  }
  return undefined;
}

function extractPartsFromObject3D(root: THREE.Object3D, fallbackBaseName: string): RawMeshPart[] {
  root.updateMatrixWorld(true);
  const parts: RawMeshPart[] = [];
  const usedNames = new Map<string, number>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const tris = extractWorldTriangles(obj.geometry, obj.matrixWorld);
    if (tris.length < 9) return;

    let rawName = (obj.name || obj.parent?.name || '').trim();
    if (!rawName || /^scene$/i.test(rawName) || /^rootnode$/i.test(rawName)) {
      rawName = `${fallbackBaseName}_${parts.length + 1}`;
    }
    const seen = usedNames.get(rawName) ?? 0;
    usedNames.set(rawName, seen + 1);
    const uniqueName = seen === 0 ? rawName : `${rawName}_${seen + 1}`;

    parts.push({
      meshName: uniqueName,
      triangles: tris,
      colorHex: extractMaterialHex(obj.material),
    });
  });

  return parts;
}

/** Lazy-load OpenCASCADE WASM only when user imports STEP / STP / IGES / IGS */
interface OcctMesh {
  name?: string;
  color?: [number, number, number];
  attributes: { position: { array: number[] } };
  index: { array: number[] };
}

interface OcctInstance {
  ReadStepFile: (buf: Uint8Array, params: unknown) => { success: boolean; meshes: OcctMesh[] };
  ReadIgesFile: (buf: Uint8Array, params: unknown) => { success: boolean; meshes: OcctMesh[] };
}

let cachedOcctPromise: Promise<OcctInstance> | null = null;

function loadOcctModule(): Promise<OcctInstance> {
  if (cachedOcctPromise) return cachedOcctPromise;

  cachedOcctPromise = new Promise((resolve, reject) => {
    const baseUrl = import.meta.env.BASE_URL || './';
    const scriptUrl = `${baseUrl}occt/occt-import-js.js`;
    const wasmUrl = `${baseUrl}occt/occt-import-js.wasm`;

    const initFactory = () => {
      const factory = (window as unknown as { occtimportjs?: (opts: { locateFile: () => string }) => Promise<OcctInstance> }).occtimportjs;
      if (!factory) {
        reject(new Error('OpenCASCADE WASM 工厂加载失败'));
        return;
      }
      factory({ locateFile: () => wasmUrl }).then(resolve, reject);
    };

    if ((window as unknown as { occtimportjs?: unknown }).occtimportjs) {
      initFactory();
      return;
    }

    const script = document.createElement('script');
    script.src = scriptUrl;
    script.async = true;
    script.onload = initFactory;
    script.onerror = () => {
      cachedOcctPromise = null;
      reject(new Error(`无法加载离线 STEP 解析器 (${scriptUrl})`));
    };
    document.head.appendChild(script);
  });

  return cachedOcctPromise;
}

async function parseCadBrepFile(file: VirtualFile, baseName: string): Promise<RawMeshPart[]> {
  const occt = await loadOcctModule();
  const isIges = file.ext === '.iges' || file.ext === '.igs';
  const result = isIges
    ? occt.ReadIgesFile(file.data, null)
    : occt.ReadStepFile(file.data, null);

  if (!result?.success || !Array.isArray(result.meshes) || result.meshes.length === 0) {
    throw new Error('STEP/IGES 文件未包含可解析的三维实体网格');
  }

  const parts: RawMeshPart[] = [];
  const usedNames = new Map<string, number>();

  for (let i = 0; i < result.meshes.length; i++) {
    const m = result.meshes[i];
    const pos = m.attributes?.position?.array;
    const idx = m.index?.array;
    if (!pos || !idx || idx.length < 3) continue;

    const triCount = Math.floor(idx.length / 3);
    const tris = new Float32Array(triCount * 9);
    for (let t = 0; t < triCount; t++) {
      const i0 = idx[t * 3 + 0] * 3;
      const i1 = idx[t * 3 + 1] * 3;
      const i2 = idx[t * 3 + 2] * 3;
      const o = t * 9;
      tris[o + 0] = pos[i0]; tris[o + 1] = pos[i0 + 1]; tris[o + 2] = pos[i0 + 2];
      tris[o + 3] = pos[i1]; tris[o + 4] = pos[i1 + 1]; tris[o + 5] = pos[i1 + 2];
      tris[o + 6] = pos[i2]; tris[o + 7] = pos[i2 + 1]; tris[o + 8] = pos[i2 + 2];
    }

    let rawName = (m.name || '').trim();
    if (!rawName) rawName = `${baseName}_实体${parts.length + 1}`;
    const seen = usedNames.get(rawName) ?? 0;
    usedNames.set(rawName, seen + 1);
    const uniqueName = seen === 0 ? rawName : `${rawName}_${seen + 1}`;

    let colorHex: string | undefined;
    if (Array.isArray(m.color) && m.color.length >= 3) {
      const [r, g, b] = m.color;
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      if (lum > 0.18 && lum < 0.92) {
        colorHex = rgbFloatToHex(r, g, b);
      }
    }

    parts.push({ meshName: uniqueName, triangles: tris, colorHex });
  }

  return parts;
}

async function parseThreeMeshFile(
  primary: VirtualFile,
  allFiles: VirtualFile[],
  baseName: string
): Promise<RawMeshPart[]> {
  // Build in-memory Blob URL map so companion .bin, .mtl, and textures resolve 100% locally
  const blobUrls = new Map<string, string>();
  const createdUrls: string[] = [];

  for (const vf of allFiles) {
    const ab = vf.data.buffer.slice(vf.data.byteOffset, vf.data.byteOffset + vf.data.byteLength) as ArrayBuffer;
    const url = URL.createObjectURL(new Blob([ab]));
    createdUrls.push(url);
    blobUrls.set(vf.name.toLowerCase(), url);
    blobUrls.set(vf.baseName.toLowerCase(), url);
  }

  const manager = new THREE.LoadingManager();
  manager.setURLModifier((requestedUrl) => {
    const clean = decodeURIComponent(requestedUrl).replace(/^\.\//, '').toLowerCase();
    const base = getBaseName(clean);
    return blobUrls.get(clean) ?? blobUrls.get(base) ?? requestedUrl;
  });

  const primaryAB = primary.data.buffer.slice(
    primary.data.byteOffset,
    primary.data.byteOffset + primary.data.byteLength
  ) as ArrayBuffer;

  try {
    switch (primary.ext) {
      case '.glb':
      case '.gltf': {
        const loader = new GLTFLoader(manager);
        const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
          if (primary.ext === '.glb') {
            loader.parse(primaryAB, '', resolve, reject);
          } else {
            const text = new TextDecoder().decode(primary.data);
            loader.parse(text, '', resolve, reject);
          }
        });
        return extractPartsFromObject3D(gltf.scene, baseName);
      }

      case '.obj': {
        const objLoader = new OBJLoader(manager);
        const mtlFile = allFiles.find((f) => f.ext === '.mtl');
        if (mtlFile) {
          const mtlLoader = new MTLLoader(manager);
          const mtlText = new TextDecoder().decode(mtlFile.data);
          const mats = mtlLoader.parse(mtlText, '');
          mats.preload();
          objLoader.setMaterials(mats);
        }
        const objText = new TextDecoder().decode(primary.data);
        const group = objLoader.parse(objText);
        return extractPartsFromObject3D(group, baseName);
      }

      case '.fbx': {
        const loader = new FBXLoader(manager);
        const group = loader.parse(primaryAB, '');
        return extractPartsFromObject3D(group, baseName);
      }

      case '.stl': {
        const loader = new STLLoader(manager);
        const geom = loader.parse(primaryAB);
        const tris = extractWorldTriangles(geom);
        return [{ meshName: baseName, triangles: tris }];
      }

      case '.ply': {
        const loader = new PLYLoader(manager);
        const geom = loader.parse(primaryAB);
        const tris = extractWorldTriangles(geom);
        return [{ meshName: baseName, triangles: tris }];
      }

      case '.dae': {
        const loader = new ColladaLoader(manager);
        const xmlText = new TextDecoder().decode(primary.data);
        const collada = loader.parse(xmlText, '');
        if (!collada?.scene) throw new Error('DAE/Collada 文件未包含有效场景');
        return extractPartsFromObject3D(collada.scene, baseName);
      }

      case '.3mf': {
        const loader = new ThreeMFLoader(manager);
        const group = loader.parse(primaryAB);
        return extractPartsFromObject3D(group, baseName);
      }

      case '.3ds': {
        const loader = new TDSLoader(manager);
        const group = loader.parse(primaryAB, '');
        return extractPartsFromObject3D(group, baseName);
      }

      default:
        throw new Error(`暂不支持该文件格式：${primary.ext}`);
    }
  } finally {
    for (const url of createdUrls) {
      URL.revokeObjectURL(url);
    }
  }
}

export interface ImportResultSummary {
  record: CompiledCustomModelRecord;
  usedShellSplit: boolean;
  hasManifest: boolean;
  warnings: string[];
}

/**
 * Main entry point: accepts one or multiple browser File objects
 * (single model, model + companion .bin/.mtl/textures, model + manifest.json, or .mechlab.zip).
 */
export async function importModelFiles(
  fileList: File[] | FileList,
  onProgress?: (stageText: string) => void
): Promise<ImportResultSummary> {
  const inputFiles = Array.from(fileList);
  if (inputFiles.length === 0) {
    throw new Error('未选择任何文件');
  }

  onProgress?.('正在读取文件…');

  // Unpack any .zip / .mechlab.zip into VirtualFile[] alongside direct files
  const virtualFiles: VirtualFile[] = [];
  let zipBaseTitle = '';

  for (const f of inputFiles) {
    const ext = getExt(f.name);
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (ext === '.zip') {
      if (!zipBaseTitle) {
        zipBaseTitle = stripExt(f.name).replace(/\.mechlab$/i, '');
      }
      onProgress?.('正在解压 .mechlab.zip 装配包…');
      const unzipped = unzipSync(bytes);
      for (const [entryPath, entryBytes] of Object.entries(unzipped)) {
        if (entryPath.endsWith('/') || entryPath.includes('__MACOSX') || getBaseName(entryPath).startsWith('.')) {
          continue;
        }
        virtualFiles.push({
          name: entryPath,
          baseName: getBaseName(entryPath),
          ext: getExt(entryPath),
          data: entryBytes,
        });
      }
    } else {
      virtualFiles.push({
        name: f.name,
        baseName: getBaseName(f.name),
        ext,
        data: bytes,
      });
    }
  }

  // Check for optional mechlab.manifest.json
  let manifest: MechLabManifest | null = null;
  const warnings: string[] = [];

  const manifestFile =
    virtualFiles.find((f) => /mechlab\.manifest\.json$/i.test(f.baseName)) ??
    virtualFiles.find((f) => f.ext === '.json' && !/\.gltf$/i.test(f.baseName));

  if (manifestFile) {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(manifestFile.data));
      const check = validateManifest(parsed);
      if (check.ok) {
        manifest = check.manifest;
        warnings.push(...check.warnings);
      } else {
        warnings.push(`manifest 校验失败，将按默认自动解析：${check.errors.join('；')}`);
      }
    } catch {
      warnings.push('manifest JSON 解析失败，将按默认自动解析');
    }
  }

  // Pick primary 3D model file (prefer manifest.modelFile if specified)
  let primary: VirtualFile | undefined;
  if (manifest?.modelFile) {
    const wanted = getBaseName(manifest.modelFile).toLowerCase();
    primary = virtualFiles.find((f) => f.baseName.toLowerCase() === wanted);
  }
  if (!primary) {
    for (const ext of MODEL_PRIMARY_EXTS) {
      primary = virtualFiles.find((f) => f.ext === ext);
      if (primary) break;
    }
  }

  if (!primary) {
    throw new Error(
      '未找到支持的 3D 模型文件（支持 GLB / glTF / OBJ / FBX / STL / PLY / DAE / 3MF / 3DS / STEP / IGES / .mechlab.zip）'
    );
  }

  const baseName = manifest?.name || zipBaseTitle || stripExt(primary.baseName);
  const formatLabel = primary.ext.replace('.', '').toUpperCase();

  let rawParts: RawMeshPart[];
  if (primary.ext === '.step' || primary.ext === '.stp' || primary.ext === '.iges' || primary.ext === '.igs') {
    onProgress?.(`正在通过本地 OpenCASCADE WASM 解析 ${formatLabel} 机械装配体…`);
    rawParts = await parseCadBrepFile(primary, baseName);
  } else {
    onProgress?.(`正在解析 ${formatLabel} 三维网格…`);
    rawParts = await parseThreeMeshFile(primary, virtualFiles, baseName);
  }

  if (rawParts.length === 0) {
    throw new Error(`文件 ${primary.baseName} 中未包含有效三维几何网格`);
  }

  // If the file only had 1 mesh node (very common for SolidWorks STL/OBJ exports),
  // attempt fast in-browser topological connected-component shell splitting!
  let usedShellSplit = false;
  if (rawParts.length === 1 && !manifest) {
    onProgress?.('检测到单网格文件，正在自动尝试拓扑连通分量拆壳…');
    const split = splitTopologicalShells(rawParts[0].triangles, baseName, 20);
    if (split.length > 1) {
      rawParts = split;
      usedShellSplit = true;
    }
  }

  onProgress?.('正在按表面与锐边采样 20 万发光粒子…');
  const uniqueId = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const record = compileAssemblyToParticleRecord({
    id: manifest?.id ? `${manifest.id}-${Date.now().toString(36).slice(-4)}` : uniqueId,
    defaultName: baseName,
    sourceFormat: manifest ? `${formatLabel} · MechPack` : formatLabel,
    rawParts,
    manifest,
    particleCount: 200000,
  });

  return {
    record,
    usedShellSplit,
    hasManifest: Boolean(manifest),
    warnings,
  };
}
