import { MechanicalModelDef } from '../types';
import {
  createMat4,
  multiplyMat4,
  setLookAt,
  setPerspective,
} from '../math/mat4';
import { PARTICLE_STRIDE } from '../models/primitives';

const MAX_PARTICLES = 200000;
const DYNAMIC_STRIDE = 11; // pos(3) + vel(3) + color(3) + sizeSeed(2)

const UPDATE_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_vel;
layout(location = 2) in vec3 a_color;
layout(location = 3) in vec2 a_sizeSeed;

layout(location = 4) in vec3 a_localPos;
layout(location = 5) in vec3 a_explodeOffset;
layout(location = 6) in vec3 a_targetColor;
layout(location = 7) in vec2 a_partMeta;

uniform mat4 u_partMatrices[16];
uniform float u_dt;
uniform float u_time;
uniform float u_explode;
uniform float u_morphPulse;
uniform vec3 u_handWorld;
uniform float u_handStrength;

out vec3 v_pos;
out vec3 v_vel;
out vec3 v_color;
out vec2 v_sizeSeed;

void main() {
  int idx = clamp(int(a_partMeta.x + 0.5), 0, 15);
  float seed = a_sizeSeed.y;

  // Exact rigid/kinematic part transform + per-particle explode offset
  vec3 target = (u_partMatrices[idx] * vec4(a_localPos, 1.0)).xyz + a_explodeOffset * u_explode;

  // Subtle holographic breathing micro-shimmer
  float phase = seed * 62.8318 + u_time * (1.8 + seed * 1.4);
  target += vec3(sin(phase), cos(phase * 1.13), sin(phase * 0.77)) * (0.0026 + 0.006 * u_morphPulse);

  vec3 toTarget = target - a_pos;
  float stiffness = mix(42.0, 14.5, u_morphPulse);
  float damping = mix(10.5, 4.2, u_morphPulse);

  vec3 acc = toTarget * stiffness - a_vel * damping;

  // Dramatic cosmic vortex swirl when switching models
  if (u_morphPulse > 0.01) {
    vec3 radial = a_pos + vec3(0.0001, 0.0002, 0.0001);
    vec3 swirlDir = normalize(cross(radial, vec3(0.22, 0.94, 0.25)));
    float swirlAmp = u_morphPulse * (11.5 + 12.0 * seed);
    acc += swirlDir * swirlAmp + normalize(radial) * (u_morphPulse * 5.2 * (seed - 0.35));
  }

  // Gentle interactive magnetic field around tracked hand
  if (u_handStrength > 0.01) {
    vec3 dHand = a_pos - u_handWorld;
    float distSq = dot(dHand, dHand) + 0.14;
    if (distSq < 2.2) {
      vec3 pushDir = normalize(dHand + vec3(0.0001));
      float falloff = exp(-distSq * 1.85);
      acc += pushDir * (u_handStrength * 8.5 * falloff);
    }
  }

  vec3 nextVel = a_vel + acc * u_dt;
  // Clamp extreme velocities for numerical stability
  float speed = length(nextVel);
  if (speed > 26.0) {
    nextVel = (nextVel / speed) * 26.0;
  }
  vec3 nextPos = a_pos + nextVel * u_dt;

  // Smoothly transition color and particle size multiplier
  float colorRate = clamp(u_dt * (5.2 + 3.0 * u_morphPulse), 0.0, 1.0);
  v_pos = nextPos;
  v_vel = nextVel;
  v_color = mix(a_color, a_targetColor, colorRate);
  v_sizeSeed = vec2(mix(a_sizeSeed.x, a_partMeta.y, clamp(u_dt * 6.0, 0.0, 1.0)), seed);
}
`;

const DUMMY_FS = `#version 300 es
precision lowp float;
void main() { discard; }
`;

const RENDER_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_vel;
layout(location = 2) in vec3 a_color;
layout(location = 3) in vec2 a_sizeSeed;
layout(location = 7) in vec2 a_partMeta;

uniform mat4 u_mvp;
uniform mat4 u_view;
uniform float u_dpr;
uniform float u_sizeScale;
uniform float u_highlightMask[16];
uniform float u_time;

out vec3 v_color;
out float v_alpha;

void main() {
  int idx = clamp(int(a_partMeta.x + 0.5), 0, 15);
  float hl = u_highlightMask[idx];

  vec4 viewPos = u_view * vec4(a_pos, 1.0);
  gl_Position = u_mvp * vec4(a_pos, 1.0);

  float depth = max(1.6, -viewPos.z);
  float speedGlow = clamp(length(a_vel) * 0.055, 0.0, 0.45);
  float twinkle = 0.90 + 0.10 * sin(u_time * 3.1 + a_sizeSeed.y * 40.0);

  float basePt = (10.6 / depth) * a_sizeSeed.x * u_sizeScale * u_dpr;
  gl_PointSize = clamp(basePt * (hl > 1.1 ? 1.18 : 1.0), 1.15 * u_dpr, 11.0 * u_dpr);

  // Subtle depth-based atmospheric boost & highlight brilliance
  float depthFade = clamp(1.26 - (depth - 3.5) * 0.068, 0.56, 1.24);
  v_color = a_color * (1.02 + speedGlow) * twinkle * (hl > 1.1 ? 1.28 : 1.0);
  v_alpha = clamp(0.48 * depthFade * hl + speedGlow * 0.24, 0.14, 0.96);
}
`;

const RENDER_FS = `#version 300 es
precision highp float;

in vec3 v_color;
in float v_alpha;

out vec4 fragColor;

void main() {
  vec2 p = gl_PointCoord - vec2(0.5);
  float d2 = dot(p, p);
  if (d2 > 0.25) discard;

  // Crisp glowing pin-point core + soft holographic aura
  float core = exp(-d2 * 22.0);
  float halo = exp(-d2 * 6.5) * 0.34;
  float intensity = core + halo;

  vec3 col = v_color * intensity + vec3(0.20, 0.26, 0.35) * core * 0.28;
  fragColor = vec4(col, v_alpha * intensity);
}
`;

const RETICLE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
layout(location = 1) in float a_alpha;
uniform mat4 u_mvp;
out float v_alpha;
void main() {
  gl_Position = u_mvp * vec4(a_pos, 1.0);
  v_alpha = a_alpha;
}
`;

const RETICLE_FS = `#version 300 es
precision highp float;
in float v_alpha;
out vec4 fragColor;
void main() {
  fragColor = vec4(0.38, 0.78, 1.0, v_alpha);
}
`;

export class ParticleEngine {
  public readonly gl: WebGL2RenderingContext;
  public readonly maxParticles = MAX_PARTICLES;
  public activeParticleCount = MAX_PARTICLES;

  private updateProgram!: WebGLProgram;
  private renderProgram!: WebGLProgram;
  private reticleProgram!: WebGLProgram;

  private dynamicVBOs: [WebGLBuffer, WebGLBuffer];
  private targetVBOs: WebGLBuffer[] = [];
  private updateVAOs: [WebGLVertexArrayObject, WebGLVertexArrayObject][] = [];
  private renderVAOs: [WebGLVertexArrayObject, WebGLVertexArrayObject][] = [];
  private transformFeedback!: WebGLTransformFeedback;

  private reticleVAO!: WebGLVertexArrayObject;
  private reticleVertexCount = 0;

  private pingPong = 0;
  private currentModelIdx = 0;
  private morphPulse = 0;

  // Uniform locations
  private uUpdatePartMats!: WebGLUniformLocation | null;
  private uUpdateDt!: WebGLUniformLocation | null;
  private uUpdateTime!: WebGLUniformLocation | null;
  private uUpdateExplode!: WebGLUniformLocation | null;
  private uUpdateMorph!: WebGLUniformLocation | null;
  private uUpdateHandPos!: WebGLUniformLocation | null;
  private uUpdateHandStr!: WebGLUniformLocation | null;

  private uRenderMvp!: WebGLUniformLocation | null;
  private uRenderView!: WebGLUniformLocation | null;
  private uRenderDpr!: WebGLUniformLocation | null;
  private uRenderSizeScale!: WebGLUniformLocation | null;
  private uRenderHighlight!: WebGLUniformLocation | null;
  private uRenderTime!: WebGLUniformLocation | null;

  private uReticleMvp!: WebGLUniformLocation | null;

  // Camera & matrices
  public readonly projMat = createMat4();
  public readonly viewMat = createMat4();
  public readonly mvpMat = createMat4();
  public readonly partMatrices = new Float32Array(16 * 16);
  public readonly highlightMask = new Float32Array(16);

  private width = 1280;
  private height = 720;
  private dpr = 1;

  constructor(
    canvas: HTMLCanvasElement,
    models: MechanicalModelDef[],
    preserveDrawingBuffer = false
  ) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      powerPreference: 'high-performance',
      premultipliedAlpha: true,
      preserveDrawingBuffer,
    });
    if (!gl) {
      throw new Error('当前浏览器不支持 WebGL2，无法启动 20 万 GPU 粒子引擎。');
    }
    this.gl = gl;
    this.highlightMask.fill(1.0);

    this.initPrograms();
    this.dynamicVBOs = this.initDynamicBuffers();
    this.initModelBuffers(models);
    this.initReticle();

    this.transformFeedback = gl.createTransformFeedback()!;
    this.resize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);

    // Seed initial particles cleanly onto model 0's initial positions so frame 1 looks stunning immediately
    models[0].updateKinematics(0, 0, this.partMatrices);
    this.seedInitialPositions(models[0]);
  }

  private compileShader(type: number, src: string): WebGLShader {
    const gl = this.gl;
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error(`Shader compile error: ${log}`);
    }
    return sh;
  }

  private linkProgram(vsSrc: string, fsSrc: string, tfVaryings?: string[]): WebGLProgram {
    const gl = this.gl;
    const vs = this.compileShader(gl.VERTEX_SHADER, vsSrc);
    const fs = this.compileShader(gl.FRAGMENT_SHADER, fsSrc);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    if (tfVaryings) {
      gl.transformFeedbackVaryings(prog, tfVaryings, gl.INTERLEAVED_ATTRIBS);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      throw new Error(`Program link error: ${log}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return prog;
  }

  private initPrograms(): void {
    const gl = this.gl;
    this.updateProgram = this.linkProgram(UPDATE_VS, DUMMY_FS, [
      'v_pos',
      'v_vel',
      'v_color',
      'v_sizeSeed',
    ]);
    this.renderProgram = this.linkProgram(RENDER_VS, RENDER_FS);
    this.reticleProgram = this.linkProgram(RETICLE_VS, RETICLE_FS);

    this.uUpdatePartMats = gl.getUniformLocation(this.updateProgram, 'u_partMatrices[0]');
    this.uUpdateDt = gl.getUniformLocation(this.updateProgram, 'u_dt');
    this.uUpdateTime = gl.getUniformLocation(this.updateProgram, 'u_time');
    this.uUpdateExplode = gl.getUniformLocation(this.updateProgram, 'u_explode');
    this.uUpdateMorph = gl.getUniformLocation(this.updateProgram, 'u_morphPulse');
    this.uUpdateHandPos = gl.getUniformLocation(this.updateProgram, 'u_handWorld');
    this.uUpdateHandStr = gl.getUniformLocation(this.updateProgram, 'u_handStrength');

    this.uRenderMvp = gl.getUniformLocation(this.renderProgram, 'u_mvp');
    this.uRenderView = gl.getUniformLocation(this.renderProgram, 'u_view');
    this.uRenderDpr = gl.getUniformLocation(this.renderProgram, 'u_dpr');
    this.uRenderSizeScale = gl.getUniformLocation(this.renderProgram, 'u_sizeScale');
    this.uRenderHighlight = gl.getUniformLocation(this.renderProgram, 'u_highlightMask[0]');
    this.uRenderTime = gl.getUniformLocation(this.renderProgram, 'u_time');

    this.uReticleMvp = gl.getUniformLocation(this.reticleProgram, 'u_mvp');
  }

  private initDynamicBuffers(): [WebGLBuffer, WebGLBuffer] {
    const gl = this.gl;
    const byteSize = MAX_PARTICLES * DYNAMIC_STRIDE * 4;
    const bufA = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, bufA);
    gl.bufferData(gl.ARRAY_BUFFER, byteSize, gl.DYNAMIC_COPY);

    const bufB = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, bufB);
    gl.bufferData(gl.ARRAY_BUFFER, byteSize, gl.DYNAMIC_COPY);

    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return [bufA, bufB];
  }

  private seedInitialPositions(firstModel: MechanicalModelDef): void {
    const gl = this.gl;
    // Build initial dynamic buffer with slight spherical spread so startup looks like instant luminous assembly
    const initData = new Float32Array(MAX_PARTICLES * DYNAMIC_STRIDE);
    const geom = firstModel.buildParticles(MAX_PARTICLES);
    const src = geom.data;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const si = i * PARTICLE_STRIDE;
      const di = i * DYNAMIC_STRIDE;
      const seed = ((i * 2654435761) >>> 0) / 4294967296;
      const mIdx = Math.min(15, Math.max(0, Math.round(src[si + 9]))) * 16;
      const lx = src[si + 0], ly = src[si + 1], lz = src[si + 2];
      const m = this.partMatrices;
      const wx = m[mIdx + 0] * lx + m[mIdx + 4] * ly + m[mIdx + 8] * lz + m[mIdx + 12];
      const wy = m[mIdx + 1] * lx + m[mIdx + 5] * ly + m[mIdx + 9] * lz + m[mIdx + 13];
      const wz = m[mIdx + 2] * lx + m[mIdx + 6] * ly + m[mIdx + 10] * lz + m[mIdx + 14];

      // Start gently expanded by 1.35x so opening frames softly snap into crystal clarity
      initData[di + 0] = wx * 1.28;
      initData[di + 1] = wy * 1.28;
      initData[di + 2] = wz * 1.28;
      initData[di + 3] = 0;
      initData[di + 4] = 0;
      initData[di + 5] = 0;
      initData[di + 6] = src[si + 6];
      initData[di + 7] = src[si + 7];
      initData[di + 8] = src[si + 8];
      initData[di + 9] = src[si + 10];
      initData[di + 10] = seed;
    }

    for (const buf of this.dynamicVBOs) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, initData);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  private initModelBuffers(models: MechanicalModelDef[]): void {
    const gl = this.gl;
    const dynBytes = DYNAMIC_STRIDE * 4;
    const tgtBytes = PARTICLE_STRIDE * 4;

    for (const model of models) {
      const geom = model.buildParticles(MAX_PARTICLES);
      const tgtVBO = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, tgtVBO);
      gl.bufferData(gl.ARRAY_BUFFER, geom.data, gl.STATIC_DRAW);
      this.targetVBOs.push(tgtVBO);

      const uVaoPair: [WebGLVertexArrayObject, WebGLVertexArrayObject] = [
        gl.createVertexArray()!,
        gl.createVertexArray()!,
      ];
      const rVaoPair: [WebGLVertexArrayObject, WebGLVertexArrayObject] = [
        gl.createVertexArray()!,
        gl.createVertexArray()!,
      ];

      for (let p = 0; p < 2; p++) {
        // Update VAO reads dynamicVBO[p] + tgtVBO
        gl.bindVertexArray(uVaoPair[p]);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.dynamicVBOs[p]);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, dynBytes, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, dynBytes, 12);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 3, gl.FLOAT, false, dynBytes, 24);
        gl.enableVertexAttribArray(3);
        gl.vertexAttribPointer(3, 2, gl.FLOAT, false, dynBytes, 36);

        gl.bindBuffer(gl.ARRAY_BUFFER, tgtVBO);
        gl.enableVertexAttribArray(4);
        gl.vertexAttribPointer(4, 3, gl.FLOAT, false, tgtBytes, 0);
        gl.enableVertexAttribArray(5);
        gl.vertexAttribPointer(5, 3, gl.FLOAT, false, tgtBytes, 12);
        gl.enableVertexAttribArray(6);
        gl.vertexAttribPointer(6, 3, gl.FLOAT, false, tgtBytes, 24);
        gl.enableVertexAttribArray(7);
        gl.vertexAttribPointer(7, 2, gl.FLOAT, false, tgtBytes, 36);

        // Render VAO reads dynamicVBO[p] + partMeta from tgtVBO
        gl.bindVertexArray(rVaoPair[p]);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.dynamicVBOs[p]);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, dynBytes, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, dynBytes, 12);
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(2, 3, gl.FLOAT, false, dynBytes, 24);
        gl.enableVertexAttribArray(3);
        gl.vertexAttribPointer(3, 2, gl.FLOAT, false, dynBytes, 36);

        gl.bindBuffer(gl.ARRAY_BUFFER, tgtVBO);
        gl.enableVertexAttribArray(7);
        gl.vertexAttribPointer(7, 2, gl.FLOAT, false, tgtBytes, 36);
      }

      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      this.updateVAOs.push(uVaoPair);
      this.renderVAOs.push(rVaoPair);
    }
  }

  /** Subtle 3D holographic engineering reticle rings & crosshair ticks behind the assembly */
  private initReticle(): void {
    const gl = this.gl;
    const verts: number[] = [];
    const pushLine = (
      x1: number, y1: number, z1: number,
      x2: number, y2: number, z2: number,
      alpha: number
    ) => {
      verts.push(x1, y1, z1, alpha, x2, y2, z2, alpha);
    };

    const addCircle = (radius: number, plane: 'xy' | 'xz', segs: number, alpha: number, yOff = 0) => {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        if (plane === 'xz') {
          pushLine(
            Math.cos(a0) * radius, yOff, Math.sin(a0) * radius,
            Math.cos(a1) * radius, yOff, Math.sin(a1) * radius,
            alpha
          );
        } else {
          pushLine(
            Math.cos(a0) * radius, Math.sin(a0) * radius, yOff,
            Math.cos(a1) * radius, Math.sin(a1) * radius, yOff,
            alpha
          );
        }
      }
    };

    // Subtle concentric blueprint calibration rings
    addCircle(2.35, 'xz', 96, 0.09, -1.68);
    addCircle(3.10, 'xz', 120, 0.055, -1.68);
    addCircle(2.55, 'xy', 96, 0.05, -0.8);

    // Degree tick marks around ground calibration ring
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const major = i % 3 === 0;
      const r0 = major ? 2.22 : 2.28;
      const r1 = 2.42;
      pushLine(
        Math.cos(a) * r0, -1.68, Math.sin(a) * r0,
        Math.cos(a) * r1, -1.68, Math.sin(a) * r1,
        major ? 0.14 : 0.07
      );
    }

    // Subtle axis hairlines on ground plane
    pushLine(-3.4, -1.68, 0, 3.4, -1.68, 0, 0.07);
    pushLine(0, -1.68, -3.4, 0, -1.68, 3.4, 0.07);

    const arr = new Float32Array(verts);
    this.reticleVertexCount = arr.length / 4;

    this.reticleVAO = gl.createVertexArray()!;
    const vbo = gl.createBuffer()!;
    gl.bindVertexArray(this.reticleVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  public setModelIndex(idx: number, triggerVortex = true): void {
    if (idx === this.currentModelIdx) return;
    this.currentModelIdx = idx;
    if (triggerVortex) {
      this.morphPulse = 1.0;
    }
  }

  public setHighlightedMatrices(indices: number[] | null): void {
    if (!indices || indices.length === 0) {
      this.highlightMask.fill(1.0);
      return;
    }
    // Keep dimmed structure readable as a crisp holographic blueprint ghost while spotlight blazes
    this.highlightMask.fill(0.50);
    for (const i of indices) {
      if (i >= 0 && i < 16) {
        this.highlightMask[i] = 1.62;
      }
    }
  }

  public resize(cssW: number, cssH: number): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(1, Math.floor(cssW));
    this.height = Math.max(1, Math.floor(cssH));
    const canvas = this.gl.canvas as HTMLCanvasElement;
    canvas.width = Math.floor(this.width * this.dpr);
    canvas.height = Math.floor(this.height * this.dpr);
    this.gl.viewport(0, 0, canvas.width, canvas.height);
    setPerspective(this.projMat, (42 * Math.PI) / 180, this.width / this.height, 0.1, 60.0);
  }

  public stepAndRender(opts: {
    model: MechanicalModelDef;
    dt: number;
    kinematicTime: number;
    wallTime: number;
    explode: number;
    yaw: number;
    pitch: number;
    zoom: number;
    centerOffsetX: number;
    handWorld: [number, number, number];
    handStrength: number;
  }): void {
    const gl = this.gl;
    const dt = Math.min(0.033, Math.max(0.001, opts.dt));

    // Decay vortex morph impulse smoothly
    if (this.morphPulse > 0.001) {
      this.morphPulse = Math.max(0, this.morphPulse - dt * 1.18);
    } else {
      this.morphPulse = 0;
    }

    // 1. Update exact per-part mechanical kinematics on CPU (<0.05ms)
    opts.model.updateKinematics(opts.kinematicTime, opts.explode, this.partMatrices);

    // 2. Compute camera matrices + screen-space horizontal framing offset (invariant to yaw!)
    const cosP = Math.cos(opts.pitch);
    const eyeX = Math.sin(opts.yaw) * cosP * opts.zoom;
    const eyeY = Math.sin(opts.pitch) * opts.zoom;
    const eyeZ = Math.cos(opts.yaw) * cosP * opts.zoom;
    setLookAt(this.viewMat, eyeX, eyeY, eyeZ, 0.0, 0.0, 0.0, 0, 1, 0);
    // Asymmetric NDC horizontal shift keeps the model centered between left HUD & viewport edge
    this.projMat[8] = -opts.centerOffsetX;
    multiplyMat4(this.mvpMat, this.projMat, this.viewMat);

    const readIdx = this.pingPong;
    const writeIdx = 1 - this.pingPong;

    // 3. WebGL2 Transform Feedback Pass (simulates ALL active particles on GPU!)
    gl.useProgram(this.updateProgram);
    gl.uniformMatrix4fv(this.uUpdatePartMats, false, this.partMatrices);
    gl.uniform1f(this.uUpdateDt, dt);
    gl.uniform1f(this.uUpdateTime, opts.wallTime);
    gl.uniform1f(this.uUpdateExplode, opts.explode);
    gl.uniform1f(this.uUpdateMorph, this.morphPulse);
    gl.uniform3f(this.uUpdateHandPos, opts.handWorld[0], opts.handWorld[1], opts.handWorld[2]);
    gl.uniform1f(this.uUpdateHandStr, opts.handStrength);

    gl.bindVertexArray(this.updateVAOs[this.currentModelIdx][readIdx]);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.transformFeedback);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, this.dynamicVBOs[writeIdx]);

    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, this.activeParticleCount);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);

    // Unbind TF target before render pass to keep WebGL2 strictly compliant
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    gl.bindVertexArray(null);

    // 4. Render Pass (transparent clear so optional low-opacity webcam video glows subtly behind!)
    gl.clearColor(0.0, 0.0, 0.0, 0.0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);

    // 4a. Subtle 3D holographic CAD reticle rings
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.reticleProgram);
    gl.uniformMatrix4fv(this.uReticleMvp, false, this.mvpMat);
    gl.bindVertexArray(this.reticleVAO);
    gl.drawArrays(gl.LINES, 0, this.reticleVertexCount);

    // 4b. 200,000 Additive Glowing Particles in a single GPU draw call!
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.useProgram(this.renderProgram);
    gl.uniformMatrix4fv(this.uRenderMvp, false, this.mvpMat);
    gl.uniformMatrix4fv(this.uRenderView, false, this.viewMat);
    gl.uniform1f(this.uRenderDpr, this.dpr);
    // Compensate point size gracefully when user lowers density slider
    const densityComp = Math.sqrt(MAX_PARTICLES / Math.max(40000, this.activeParticleCount));
    gl.uniform1f(this.uRenderSizeScale, densityComp);
    gl.uniform1fv(this.uRenderHighlight, this.highlightMask);
    gl.uniform1f(this.uRenderTime, opts.wallTime);

    gl.bindVertexArray(this.renderVAOs[this.currentModelIdx][writeIdx]);
    gl.drawArrays(gl.POINTS, 0, this.activeParticleCount);
    gl.bindVertexArray(null);

    this.pingPong = writeIdx;
  }
}
