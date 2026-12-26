/** Small WebGL2 helpers and the light-line renderer shared by the live pictures. */
export type Rgb = [number, number, number];
export type Vec3 = [number, number, number];

export function program(gl: WebGL2RenderingContext, vs: string, fs: string): { p: WebGLProgram; u: (name: string) => WebGLUniformLocation | null } {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, `#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n${src}`);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    gl.attachShader(p, s);
    gl.deleteShader(s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
  const seen = new Map<string, WebGLUniformLocation | null>();
  return { p, u: (n) => { if (!seen.has(n)) seen.set(n, gl.getUniformLocation(p, n)); return seen.get(n)!; } };
}

export const hexRgb = (hex: string): Rgb => {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? [...h].map((c) => c + c).join('') : h.slice(0, 6), 16);
  return Number.isFinite(n) ? [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] : [1, 1, 1];
};

/** Column-major 4x4 matrices. */
export type Mat4 = Float32Array;
export function mul(a: Mat4, b: Mat4): Mat4 {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return o;
}
export function rotation(axis: 0 | 1 | 2, a: number): Mat4 {
  const c = Math.cos(a), s = Math.sin(a), m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  const i = (axis + 1) % 3, j = (axis + 2) % 3;
  m[i * 5] = c; m[j * 5] = c; m[i * 4 + j] = s; m[j * 4 + i] = -s;
  return m;
}
export function scaling(k: number): Mat4 {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = k; m[15] = 1;
  return m;
}
export function moved(x: number, y: number, z: number): Mat4 {
  const m = scaling(1);
  m[12] = x; m[13] = y; m[14] = z;
  return m;
}
/** Perspective whose field of view fits the shorter side of the picture, so a phone sees the whole. */
export function lens(w: number, h: number, fov: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fov / 2), k = Math.min(w, h), m = new Float32Array(16);
  m[0] = (f * k) / w; m[5] = (f * k) / h; m[10] = (far + near) / (near - far); m[11] = -1; m[14] = (2 * far * near) / (near - far);
  return m;
}

/** Points in every line. A line with fewer real points repeats its last one. */
export const LINE_POINTS = 48;

export interface LineStyle {
  colour: Rgb;
  /** Brightness, 0..1. Zero is not drawn at all. */
  light: number;
  /** Half width of the glow, in scene units. */
  width: number;
  /** Swells of light along the line, how strong (0..1), and where they are now (radians). */
  swells?: number;
  depth?: number;
  phase?: number;
  /** Fade toward both ends (true) or run the full length evenly (a closed ring). */
  open?: boolean;
}

const LINE_VS = `
uniform sampler2D P, S; uniform mat4 view, proj; uniform vec2 res; out vec2 uv; flat out vec4 col, wave; flat out float open_;
void main(){
  int k = gl_VertexID / 2, L = gl_InstanceID; float side = float(gl_VertexID % 2) * 2.0 - 1.0;
  vec4 a = texelFetch(S, ivec2(0, L), 0); wave = texelFetch(S, ivec2(1, L), 0); open_ = texelFetch(S, ivec2(2, L), 0).x; col = a;
  vec3 p = (view * vec4(texelFetch(P, ivec2(k, L), 0).xyz, 1.0)).xyz;
  vec3 q0 = (view * vec4(texelFetch(P, ivec2(max(k - 1, 0), L), 0).xyz, 1.0)).xyz, q1 = (view * vec4(texelFetch(P, ivec2(min(k + 1, ${LINE_POINTS - 1}), L), 0).xyz, 1.0)).xyz;
  vec2 d = q1.xy / -q1.z - q0.xy / -q0.z; float len = length(d); d = len > 1e-6 ? d / len : vec2(1.0, 0.0);
  float w = max(wave.x, 1.6 * -p.z / (proj[1][1] * res.y * 0.5));   // never thinner than the screen can draw
  p.xy += vec2(-d.y, d.x) * side * w;
  uv = vec2(float(k) / ${(LINE_POINTS - 1).toFixed(1)}, side);
  gl_Position = proj * vec4(p, 1.0); if (a.a <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const LINE_FS = `
in vec2 uv; flat in vec4 col, wave; flat in float open_; out vec4 o;
void main(){
  float r = abs(uv.y), core = exp(-r * r * 22.0) + 0.22 * (1.0 - r) * (1.0 - r);
  float s = 0.5 + 0.5 * cos(6.2831853 * wave.y * uv.x - wave.w);
  float ends = mix(1.0, smoothstep(0.0, 0.10, uv.x) * smoothstep(0.0, 0.22, 1.0 - uv.x), open_);
  float a = col.a * core * ends * mix(1.0, 0.38 + 0.62 * s * s, wave.z);
  o = vec4(mix(col.rgb, vec3(1.0), 0.12 * core * core * a) * a, 0.0);
}`;

/** Glowing lines in space, all drawn in one call. */
export class Lines {
  private readonly pts: Float32Array;
  private readonly sty: Float32Array;
  private readonly tp: WebGLTexture;
  private readonly ts: WebGLTexture;
  private readonly prog;
  private lo = Infinity;
  private hi = -1;
  private used = 0;

  private readonly gl: WebGL2RenderingContext;
  readonly max: number;

  constructor(gl: WebGL2RenderingContext, max: number) {
    this.gl = gl;
    this.max = max;
    this.pts = new Float32Array(LINE_POINTS * max * 4);
    this.sty = new Float32Array(3 * max * 4);
    this.prog = program(gl, LINE_VS, LINE_FS);
    const tex = (w: number) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, w, max);
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
      return t;
    };
    this.tp = tex(LINE_POINTS);
    this.ts = tex(3);
  }

  /** Set the path of line `i`. */
  path(i: number, points: readonly Vec3[]): void {
    const n = points.length;
    if (!n) return;
    for (let k = 0; k < LINE_POINTS; k++) {
      // Spread the points given over the points drawn.
      const x = (k / (LINE_POINTS - 1)) * (n - 1), j = Math.min(n - 1, Math.floor(x)), f = x - j, a = points[j]!, b = points[Math.min(n - 1, j + 1)]!;
      const o = (i * LINE_POINTS + k) * 4;
      for (let c = 0; c < 3; c++) this.pts[o + c] = a[c]! + (b[c]! - a[c]!) * f;
    }
    this.lo = Math.min(this.lo, i);
    this.hi = Math.max(this.hi, i);
  }

  style(i: number, s: LineStyle | null): void {
    const o = i * 12;
    if (!s || s.light <= 0.002) {
      this.sty[o + 3] = 0;
      return;
    }
    this.sty.set([...s.colour, s.light, s.width, s.swells ?? 0, s.depth ?? 0, s.phase ?? 0, s.open === false ? 0 : 1], o);
    this.used = Math.max(this.used, i + 1);
  }

  draw(view: Mat4, proj: Mat4, w: number, h: number): void {
    const gl = this.gl;
    if (!this.used) return;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.ts);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 3, this.used, gl.RGBA, gl.FLOAT, this.sty);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tp);
    if (this.hi >= this.lo) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, this.lo, LINE_POINTS, this.hi - this.lo + 1, gl.RGBA, gl.FLOAT, this.pts, this.lo * LINE_POINTS * 4);
      this.lo = Infinity;
      this.hi = -1;
    }
    gl.useProgram(this.prog.p);
    gl.uniform1i(this.prog.u('P'), 0);
    gl.uniform1i(this.prog.u('S'), 1);
    gl.uniformMatrix4fv(this.prog.u('view'), false, view);
    gl.uniformMatrix4fv(this.prog.u('proj'), false, proj);
    gl.uniform2f(this.prog.u('res'), w, h);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.depthMask(false);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, LINE_POINTS * 2, this.used);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }
}
