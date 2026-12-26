/**
 * Study for the band gate: how often is a band "on" under (a) the confirmed-peak gate and (b) the
 * band-power gate (power above background beyond k standard errors), on background noise and on
 * weak, wandering, bursty alpha like a real dry-electrode headset gives.
 * Run: GATE_STUDY=1 npx vitest run e2e/gate-study.test.ts
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import { ReplaySource } from '../src/device/recording/replay';
import { bandGate } from '../src/audio/band-gate';
import { LIBRARY_PARAMS } from '../src/audio/library/catalog';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = resolve(here, '..', 'src', 'wasm', 'pkg');
const recDir = join(here, 'out', 'recordings');

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

async function setup() {
  const wasm = await import(join(pkg, 'hb_wasm.js'));
  wasm.initSync({ module: readFileSync(join(pkg, 'hb_wasm_bg.wasm')) });
  let streams: any = null; let first: any = null;
  const src = new ReplaySource(new Uint8Array(readFileSync(join(recDir, 'background_only.hbraw'))), { speed: 'fast' });
  src.on('streams', (s: any) => { streams ??= s; });
  src.on('eeg', (e: any) => { first ??= { n: e.samples.length, nCh: 4, rate: 256 }; });
  await src.start();
  return { wasm, streams, first };
}

/** Pink-ish noise plus an alpha rhythm that wanders in frequency and comes in bursts. */
function synth(seconds: number, rate: number, nCh: number, alphaUv: number, seed: number, opts: any = {}) {
  const r = rng(seed); const n = Math.round(seconds * rate); const x = new Float32Array(n * nCh);
  for (let c = 0; c < nCh; c++) {
    // 1/f noise: sum of one-pole filtered white noises (Voss-like), about 10 uV rms.
    const st = [0, 0, 0, 0, 0, 0]; const k = [0.5, 0.2, 0.08, 0.03, 0.012, 0.005];
    let ph = r() * 6.28; let f = 10; let env = 1; let envT = 1;
    for (let i = 0; i < n; i++) {
      let v = 0; for (let j = 0; j < 6; j++) { st[j] += k[j] * (gauss(r) - st[j]); v += st[j] / Math.sqrt(k[j]); }
      v *= 2.2;
      if (opts.wander) f += (10 - f) * 0.004 + gauss(r) * opts.wander * 0.02;
      if (opts.burst && i % Math.round(rate * 0.25) === 0) { if (r() < 0.25) envT = r() < 0.55 ? 0.15 : 1.6; }
      env += (envT - env) * 0.01;
      ph += (2 * Math.PI * f) / rate;
      const a = c === 0 || c === nCh - 1 ? alphaUv : alphaUv * 0.5; // strongest at the ear sensors
      let y = v + a * env * Math.sin(ph) + (opts.theta ?? 0) * Math.sin((2 * Math.PI * 6 * i) / rate + c);
      if (opts.mains) y += opts.mains * Math.sin((2 * Math.PI * 60 * i) / rate + c);
      if (opts.drift) y += opts.drift * Math.sin((2 * Math.PI * 0.07 * i) / rate + c * 2) + opts.drift * 0.5 * Math.sin((2 * Math.PI * 0.31 * i) / rate);
      if (opts.blink && (c === 1 || c === 2)) { const tb = (i / rate) % opts.blink; if (tb < 0.3) y += 120 * Math.sin((Math.PI * tb) / 0.3); }
      if (opts.badCh === c) y += (opts.bad ?? 60) * gauss(r);
      if (opts.mainsCh === c || opts.mainsCh2 === c) y += 120 * Math.sin((2 * Math.PI * 60 * i) / rate);
      if (opts.emg) y += opts.emg * gauss(r);
      x[i * nCh + c] = y;
    }
  }
  return x;
}

function study(frames: any[], label: string) {
  const slow = frames.filter((f) => f.kind === 'slow' && f.t > 20);
  if (slow[100]) console.log('SITES', label, slow[100].spectra.map((s: any) => s.site + ':' + s.why + ':' + (s.bands?.alpha?.above_bg_db?.v ?? 'null')).join(' '), JSON.stringify(slow[100].quality?.map((q: any) => [q.name, q.usable, q.why])));
  let n = 0, peak = 0, nul = 0; const dbs: number[] = []; const ses: number[] = []; const z: number[] = [];
  const pow: Record<string, number> = { k1: 0, k2: 0, k3: 0 };
  const whys: Record<string, number> = {}; let art = 0; const fast = frames.filter((f) => f.kind === 'fast' && f.t > 20); for (const f of fast) if (f.artifact) art++;
  for (const f of slow) {
    n++;
    const sp = f.spectra.find((s: any) => s.site === 'temporal');
    const m = sp?.bands?.alpha?.above_bg_db;
    const tr = f.tracks.some((t: any) => t.band === 'alpha' && (t.state === 'confirmed' || t.state === 'fading') && ['TP9', 'TP10', 'temporal'].includes(t.site));
    if (tr) peak++;
    if (!m || m.v === null) { nul++; const w = m?.why ?? sp?.why ?? 'nosite'; whys[w] = (whys[w] ?? 0) + 1; continue; }
    dbs.push(m.v); if (m.se != null) { ses.push(m.se); z.push(m.v / m.se); }
    for (const k of [1, 2, 3]) if (m.se != null && m.v - k * m.se > 0.5) pow['k' + k]++;
  }
  // The shipped gate with its hysteresis, per band: share of time on.
  const share: string[] = [];
  for (const band of ['delta', 'theta', 'alpha', 'beta', 'gamma'] as const) {
    let on = false, c = 0;
    for (const f of slow) { const v = bandGate(f, band, 'temporal', 6).strength; on = v !== null && (on ? v >= LIBRARY_PARAMS.offAt : v >= LIBRARY_PARAMS.onAt); if (on) c++; }
    share.push(band[0] + (c / Math.max(1, n)).toFixed(2));
  }
  console.log('GATE ' + label.padEnd(30), share.join(' '));
  const q = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s.length ? +s[Math.floor(p * (s.length - 1))].toFixed(2) : null; };
  console.log(label.padEnd(34), 'n', n, 'null', (nul / n).toFixed(2), 'peakGate', (peak / n).toFixed(2), 'power k1/k2/k3', (pow.k1 / n).toFixed(2), (pow.k2 / n).toFixed(2), (pow.k3 / n).toFixed(2), 'dB q10/50/90', q(dbs, 0.1), q(dbs, 0.5), q(dbs, 0.9), 'se med', q(ses, 0.5), 'artifactFast', (art / Math.max(1, fast.length)).toFixed(2), JSON.stringify(whys));
}

it.runIf(!!process.env.GATE_STUDY)('band gate study', async () => {
  const { wasm, streams, first } = await setup();
  console.log('streams', JSON.stringify(streams).slice(0, 300), first);
  const run = (x: Float32Array) => {
    const s = new wasm.HbSession(JSON.stringify({ streams, params: null, seed: 1, mains_hz: null }));
    const out: any[] = []; const chunk = first.n;
    for (let i = 0; i + chunk <= x.length; i += chunk) { s.pushEeg(i / first.nCh, x.subarray(i, i + chunk)); if (s.pending() > 0) for (const f of JSON.parse(s.drain())) out.push(f); }
    s.free(); return out;
  };
  const R = { burst: true, wander: 1 };
  for (const [label, uv, o] of [
    ['noise only', 0, {}], ['noise seed b', 0, {}], ['noise seed cc', 0, {}],
    ['noise + blinks 3s', 0, { blink: 3 }], ['noise + emg 12uV', 0, { emg: 12 }], ['noise + drift', 0, { drift: 150 }], ['noise + mains 20', 0, { mains: 20 }],
    ['alpha 1.5uV broad', 1.5, { burst: true, wander: 8 }], ['alpha 4uV broad', 4, { burst: true, wander: 8 }], ['alpha 4uV one ear off', 4, { burst: true, wander: 8, mainsCh: 0 }],
    ['alpha 4uV both ears off', 4, { burst: true, wander: 8, mainsCh: 0, mainsCh2: 3 }],
  ] as [string, number, any][]) {
    study(run(synth(150, first.rate, first.nCh, uv, label.length * 7 + uv, o)), label);
  }
}, 600000);
