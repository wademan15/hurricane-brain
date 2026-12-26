/** A picture made by one shader over the whole canvas, given the measured state as uniforms. */
import { VIZ_LIVE } from '../params.ts';
import { program } from './gl.ts';
import type { Camera, Scene, SignalColours } from './LiveStage.tsx';
import { LIVE_BANDS, type LiveState } from './measures.ts';

/** What every plane shader can read. `hz` is 0 without a confirmed peak; sites run left ear to right ear. */
export const PLANE_HEAD = `
uniform vec2 res; uniform vec4 glow[5], field[5]; uniform vec3 band[5];   // band = (hz, phase, swell)
uniform vec3 col[5], cPhi, cOct, cBoth, cHeart, cFlow, cSync, cBlood;
uniform vec4 chain;   // golden, octave, both, how still
uniform vec4 body;    // heart measured, link, beat, breath
uniform vec4 more;    // flow, sync, blood, seconds since the last beat began
uniform vec3 cam;     // yaw, lift, zoom
uniform vec4 gold, octv;   // up to four members of each chain, Hz (0: none)
out vec4 o;
float dither(vec2 p){ return (fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0; }
`;

export function planeScene(gl: WebGL2RenderingContext, colours: SignalColours, fs: string): Scene {
  const prog = program(gl, 'void main(){ gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }', PLANE_HEAD + fs);
  const vao = gl.createVertexArray();
  const u = prog.u;
  gl.useProgram(prog.p);
  gl.uniform3fv(u('col'), LIVE_BANDS.flatMap((b) => colours[b]));
  for (const [n, k] of [['cPhi', 'phi'], ['cOct', 'octave'], ['cBoth', 'both'], ['cHeart', 'heart'], ['cFlow', 'flow'], ['cSync', 'sync'], ['cBlood', 'blood']] as const) gl.uniform3fv(u(n), colours[k]);
  const kept = { phi: [0, 0, 0, 0], oct: [0, 0, 0, 0] };
  const chain = (s: LiveState, k: 'phi' | 'oct') => {
    const now = s.peaks.filter((p) => p[k]).slice(0, 4).map((p) => p.hz);
    if (now.length) kept[k] = [0, 1, 2, 3].map((i) => now[i] ?? 0); // a chain that ends fades where it stood
    return kept[k];
  };
  return {
    draw(s: LiveState, cam: Camera, w: number, h: number) {
      gl.viewport(0, 0, w, h);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.useProgram(prog.p);
      gl.bindVertexArray(vao);
      gl.uniform2f(u('res'), w, h);
      gl.uniform4fv(u('glow'), s.bands.flatMap((b) => b.glow));
      gl.uniform4fv(u('field'), s.bands.flatMap((b) => b.wave)); // these pictures use it for waves only
      gl.uniform3fv(u('band'), s.bands.flatMap((b) => [b.hz ?? 0, b.phase, b.swell]));
      gl.uniform4f(u('chain'), s.phi, s.octave, s.both, 1 - VIZ_LIVE.STILL_SHARE * Math.max(s.phi, s.octave, s.both));
      gl.uniform4f(u('body'), s.heart, s.link, s.beat * s.heart, s.breath);
      gl.uniform4f(u('more'), s.flow, s.sync, s.blood, Math.min(9, s.sinceBeat));
      gl.uniform3f(u('cam'), cam.yaw, cam.lift, cam.zoom);
      gl.uniform4fv(u('gold'), chain(s, 'phi'));
      gl.uniform4fv(u('octv'), chain(s, 'oct'));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    },
    destroy() {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
