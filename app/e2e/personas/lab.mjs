// Runs the synthetic head (src/device/sim/signal.ts) through the real wasm engine in Node, with no
// Bluetooth and no browser. Samples are quantised to the headset's 12 bits first.
// Needs Node 22.18 or newer (it imports the TypeScript source directly) and `pnpm build:wasm`.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSignal, SIM } from '../../src/device/sim/signal.ts';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = resolve(here, '..', '..', 'src', 'wasm', 'pkg');
let wasm = null;
export async function engine() {
  if (!wasm) {
    wasm = await import(join(pkg, 'hb_wasm.js'));
    wasm.initSync({ module: readFileSync(join(pkg, 'hb_wasm_bg.wasm')) });
  }
  return wasm;
}
export const STREAMS = {
  eeg: { channels: ['TP9', 'AF7', 'AF8', 'TP10'], rate_hz: 256, bits: 12, model: 'synthetic head' },
  ppg: { channels: ['ambient', 'infrared', 'red'], rate_hz: 64 },
  motion: { rate_hz: 52 },
};
const q = (uv) => 0.48828125 * (Math.max(0, Math.min(4095, Math.round(uv / 0.48828125 + 2048))) - 2048);

/** Generate `seconds` of signal and return every engine frame. `each(signal, t)` may change the persona or contact as it goes. */
export async function run(opts, seconds, each = null) {
  const w = await engine();
  const sig = createSignal(opts);
  const session = new w.HbSession(JSON.stringify({ streams: STREAMS, params: null, seed: 1, mains_hz: null }));
  const out = [];
  const drain = () => { if (session.pending() > 0) for (const f of JSON.parse(session.drain())) out.push(f); };
  const s4 = [0, 0, 0, 0], p3 = [0, 0, 0], a3 = [0, 0, 0], g3 = [0, 0, 0];
  let np = 0, nm = 0;
  const packets = Math.floor((seconds * 256) / 12);
  for (let k = 0; k < packets; k++) {
    const t = (k * 12) / 256;
    if (each) each(sig, t);
    const buf = new Float32Array(48);
    for (let i = 0; i < 12; i++) { sig.eeg(s4); for (let c = 0; c < 4; c++) buf[i * 4 + c] = q(s4[c]); }
    session.pushEeg(k * 12, buf);
    const tEnd = t + 12 / 256;
    while (np / 64 < tEnd) {
      const pb = new Float32Array(18);
      for (let i = 0; i < 6; i++) { sig.ppg(p3); for (let c = 0; c < 3; c++) pb[i * 3 + c] = Math.round(p3[c]); }
      session.pushPpg(np / 64, pb);
      np += 6;
    }
    while (nm / 52 < tEnd) {
      sig.motion(a3, g3);
      session.pushMotion(nm / 52, new Float32Array(a3), new Float32Array(g3));
      nm++;
    }
    drain();
  }
  session.free();
  return out;
}

export const val = (m) => (m && typeof m === 'object' ? m.v ?? null : m ?? null);
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const r = (x, d = 2) => (x === null || x === undefined ? null : +x.toFixed(d));

/** What the engine made of it between t0 and t1 seconds. Fractions are of slow frames. */
export function verdict(frames, t0 = 0, t1 = Infinity) {
  const slow = frames.filter((f) => f.kind === 'slow' && f.t >= t0 && f.t < t1);
  const frac = (fn) => r(mean(slow.map((f) => (fn(f) ? 1 : 0))), 3);
  const conf = (f) => f.tracks.filter((t) => t.state === 'confirmed');
  const has = (f, lo, hi) => conf(f).some((t) => val(t.freq_integrated) !== null && val(t.freq_integrated) >= lo && val(t.freq_integrated) < hi);
  const pick = (fn) => slow.map(fn).map(val).filter((x) => x !== null);
  // The theta-alpha pair, whichever tracks carry it.
  const ratios = [], phiClose = [], ctl = [];
  for (const f of slow) {
    const byId = new Map(f.tracks.map((t) => [t.id, t]));
    for (const p of f.pairs) {
      const lo = byId.get(p.lo), hi = byId.get(p.hi);
      if (!lo || !hi) continue;
      const fl = val(lo.freq_integrated), fh = val(hi.freq_integrated);
      if (fl === null || fh === null || fl < 4 || fl >= 8 || fh < 8 || fh >= 13) continue;
      ratios.push(fh / fl);
      const c = val(p.targets.phi.closeness);
      if (c !== null) phiClose.push(c);
      const c15 = val(p.targets.control_1_5?.closeness);
      if (c15 !== null) ctl.push(c15);
    }
  }
  return {
    slowFrames: slow.length,
    anyPeak: frac((f) => conf(f).length > 0),
    alpha: frac((f) => has(f, 8, 13)),
    theta: frac((f) => has(f, 4, 8)),
    beta: frac((f) => has(f, 13, 30)),
    cleanMean: r(mean(slow.flatMap((f) => f.quality.map((qq) => val(qq.clean_fraction)).filter((x) => x !== null))), 3),
    goldenHolding: frac((f) => f.states.phi.active),
    /** As the live screen shows it: the state active with at least three confirmed member peaks (two steps). */
    goldenShown: frac((f) => f.states.phi.active && f.cascades.phi.tracks.filter((id) => conf(f).some((t) => t.id === id)).length >= 3),
    octaveShown: frac((f) => f.states.octave.active && f.cascades.octave.tracks.filter((id) => conf(f).some((t) => t.id === id)).length >= 3),
    octaveHolding: frac((f) => f.states.octave.active),
    bothHolding: frac((f) => f.states.both.active),
    goldenCloseness: r(mean(pick((f) => f.cascades.phi.closeness)), 3),
    goldenChanceA: r(mean(pick((f) => f.cascades.phi.chance.a.closeness)), 3),
    goldenP: r(mean(pick((f) => f.cascades.phi.chance.a.p)), 3),
    /** Fraction of frames where golden ratio alignment is above chance (the engine's excess against chance A). */
    goldenExcess: frac((f) => (val(f.cascades.phi.excess_a) ?? 0) > 0),
    octaveCloseness: r(mean(pick((f) => f.cascades.octave.closeness)), 3),
    octaveChanceA: r(mean(pick((f) => f.cascades.octave.chance.a.closeness)), 3),
    thetaAlphaPairFrames: ratios.length,
    thetaAlphaRatio: r(mean(ratios), 4),
    thetaAlphaGoldenCloseness: r(mean(phiClose), 3),
    thetaAlphaControl15Closeness: r(mean(ctl), 3),
  };
}
export { SIM, createSignal };
