/**
 * Lightweight, allocation-free column-major 4x4 matrix utilities for WebGL2.
 */

export function createMat4(): Float32Array {
  const m = new Float32Array(16);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[15] = 1;
  return m;
}

export function setIdentity(out: Float32Array, offset = 0): void {
  out[offset + 0] = 1; out[offset + 1] = 0; out[offset + 2] = 0; out[offset + 3] = 0;
  out[offset + 4] = 0; out[offset + 5] = 1; out[offset + 6] = 0; out[offset + 7] = 0;
  out[offset + 8] = 0; out[offset + 9] = 0; out[offset + 10] = 1; out[offset + 11] = 0;
  out[offset + 12] = 0; out[offset + 13] = 0; out[offset + 14] = 0; out[offset + 15] = 1;
}

export function copyMat4(
  dst: Float32Array,
  dstOffset: number,
  src: Float32Array,
  srcOffset = 0
): void {
  for (let i = 0; i < 16; i++) {
    dst[dstOffset + i] = src[srcOffset + i];
  }
}

export function multiplyMat4(
  out: Float32Array,
  a: Float32Array,
  b: Float32Array,
  outOffset = 0,
  aOffset = 0,
  bOffset = 0
): void {
  const a00 = a[aOffset + 0], a01 = a[aOffset + 1], a02 = a[aOffset + 2], a03 = a[aOffset + 3];
  const a10 = a[aOffset + 4], a11 = a[aOffset + 5], a12 = a[aOffset + 6], a13 = a[aOffset + 7];
  const a20 = a[aOffset + 8], a21 = a[aOffset + 9], a22 = a[aOffset + 10], a23 = a[aOffset + 11];
  const a30 = a[aOffset + 12], a31 = a[aOffset + 13], a32 = a[aOffset + 14], a33 = a[aOffset + 15];

  let b0 = b[bOffset + 0], b1 = b[bOffset + 1], b2 = b[bOffset + 2], b3 = b[bOffset + 3];
  out[outOffset + 0] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
  out[outOffset + 1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
  out[outOffset + 2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
  out[outOffset + 3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

  b0 = b[bOffset + 4]; b1 = b[bOffset + 5]; b2 = b[bOffset + 6]; b3 = b[bOffset + 7];
  out[outOffset + 4] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
  out[outOffset + 5] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
  out[outOffset + 6] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
  out[outOffset + 7] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

  b0 = b[bOffset + 8]; b1 = b[bOffset + 9]; b2 = b[bOffset + 10]; b3 = b[bOffset + 11];
  out[outOffset + 8] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
  out[outOffset + 9] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
  out[outOffset + 10] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
  out[outOffset + 11] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

  b0 = b[bOffset + 12]; b1 = b[bOffset + 13]; b2 = b[bOffset + 14]; b3 = b[bOffset + 15];
  out[outOffset + 12] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
  out[outOffset + 13] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
  out[outOffset + 14] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
  out[outOffset + 15] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
}

export function setTranslation(out: Float32Array, x: number, y: number, z: number, offset = 0): void {
  setIdentity(out, offset);
  out[offset + 12] = x;
  out[offset + 13] = y;
  out[offset + 14] = z;
}

export function setRotationX(out: Float32Array, rad: number, offset = 0): void {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  setIdentity(out, offset);
  out[offset + 5] = c;
  out[offset + 6] = s;
  out[offset + 9] = -s;
  out[offset + 10] = c;
}

export function setRotationY(out: Float32Array, rad: number, offset = 0): void {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  setIdentity(out, offset);
  out[offset + 0] = c;
  out[offset + 2] = -s;
  out[offset + 8] = s;
  out[offset + 10] = c;
}

export function setRotationZ(out: Float32Array, rad: number, offset = 0): void {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  setIdentity(out, offset);
  out[offset + 0] = c;
  out[offset + 1] = s;
  out[offset + 4] = -s;
  out[offset + 5] = c;
}

/** Compose Translation * RotX(rx) into out[offset..offset+15] */
export function setTranslateRotX(
  out: Float32Array,
  offset: number,
  tx: number,
  ty: number,
  tz: number,
  rx: number
): void {
  const c = Math.cos(rx);
  const s = Math.sin(rx);
  out[offset + 0] = 1; out[offset + 1] = 0; out[offset + 2] = 0; out[offset + 3] = 0;
  out[offset + 4] = 0; out[offset + 5] = c; out[offset + 6] = s; out[offset + 7] = 0;
  out[offset + 8] = 0; out[offset + 9] = -s; out[offset + 10] = c; out[offset + 11] = 0;
  out[offset + 12] = tx; out[offset + 13] = ty; out[offset + 14] = tz; out[offset + 15] = 1;
}

export function setPerspective(
  out: Float32Array,
  fovRad: number,
  aspect: number,
  near: number,
  far: number
): void {
  const f = 1.0 / Math.tan(fovRad / 2);
  const nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
}

export function setLookAt(
  out: Float32Array,
  eyeX: number, eyeY: number, eyeZ: number,
  centerX: number, centerY: number, centerZ: number,
  upX: number, upY: number, upZ: number
): void {
  let zx = eyeX - centerX;
  let zy = eyeY - centerY;
  let zz = eyeZ - centerZ;
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;

  let xx = upY * zz - upZ * zy;
  let xy = upZ * zx - upX * zz;
  let xz = upX * zy - upY * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len; xy /= len; xz /= len;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
  out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
  out[8] = xz; out[9] = yz; out[10] = zz; out[offsetFix(11)] = 0;
  out[12] = -(xx * eyeX + xy * eyeY + xz * eyeZ);
  out[13] = -(yx * eyeX + yy * eyeY + yz * eyeZ);
  out[14] = -(zx * eyeX + zy * eyeY + zz * eyeZ);
  out[15] = 1;
}

function offsetFix(idx: number): number {
  return idx;
}

export function transformPointMat4(
  m: Float32Array,
  offset: number,
  x: number,
  y: number,
  z: number
): [number, number, number] {
  return [
    m[offset + 0] * x + m[offset + 4] * y + m[offset + 8] * z + m[offset + 12],
    m[offset + 1] * x + m[offset + 5] * y + m[offset + 9] * z + m[offset + 13],
    m[offset + 2] * x + m[offset + 6] * y + m[offset + 10] * z + m[offset + 14],
  ];
}

export function projectToScreen(
  mvp: Float32Array,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number
): { x: number; y: number; depth: number; visible: boolean } {
  const cx = mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12];
  const cy = mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13];
  const cz = mvp[2] * x + mvp[6] * y + mvp[10] * z + mvp[14];
  const cw = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15];

  if (cw <= 0.05) {
    return { x: -9999, y: -9999, depth: 999, visible: false };
  }
  const ndcX = cx / cw;
  const ndcY = cy / cw;
  const ndcZ = cz / cw;

  return {
    x: (ndcX * 0.5 + 0.5) * width,
    y: (0.5 - ndcY * 0.5) * height,
    depth: ndcZ,
    visible: ndcZ >= -1 && ndcZ <= 1.2 && ndcX >= -1.25 && ndcX <= 1.25 && ndcY >= -1.25 && ndcY <= 1.25,
  };
}
