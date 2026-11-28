// Stress tests for the signal engine (WebAssembly build, as the app's worker runs it): long
// sessions with EEG + PPG + motion + RR, hostile values, gaps and index jumps, and fast replay.
// Needs `pnpm build:wasm`. Run: pnpm test:stress
import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = resolve(here, '..', 'src', 'wasm', 'pkg');
let wasm;
let memory;

beforeAll(async () => {
  if (!existsSync(join(pkg, 'hb_wasm_bg.wasm'))) throw new Error('run `pnpm build:wasm` first');
  wasm = await import(join(pkg, 'hb_wasm.js'));
  const exp = wasm.initSync({ module: readFileSync(join(pkg, 'hb_wasm_bg.wasm')) });
  memory = exp.memory;
});

const MODELS = {
  muse2: { channels: ['TP9', 'AF7', 'AF8', 'TP10'], model: 'Muse 2', ppg: ['ambient', 'infrared', 'red'] },
  athena: { channels: ['TP9', 'AF7', 'AF8', 'TP10', 'AUX1', 'AUX2', 'AUX3', 'AUX4'], model: 'Muse S Athena', ppg: ['ir1', 'ir2', 'red1', 'red2'] },
};

function config(m, { ppg = true, motion = true, strap = false } = {}) {
  return {
    streams: {
      eeg: { channels: m.channels, rate_hz: 256, bits: 0, model: m.model },
      ppg: ppg ? { channels: m.ppg, rate_hz: 64 } : null,
      motion: motion ? { rate_hz: 52 } : null,
      chest_strap: strap ? { name: 'stress' } : null,
    },
    params: null,
    seed: 7,
    mains_hz: 50,
  };
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5;
  };
}

/** Realistic-ish EEG: 1/f-ish noise + 10 Hz alpha + 6.18 Hz + blinks, in microvolts. */
function eegSample(r, ch, i) {
  const t = i / 256;
  return 8 * Math.sin(2 * Math.PI * 10 * t + ch) + 4 * Math.sin(2 * Math.PI * 6.18 * t) + 6 * r() + (i % 2560 < 40 && ch === 1 ? 120 : 0);
}

/**
 * Drives a session for `seconds`, 12-sample EEG packets, PPG every 6 samples at 64 Hz, motion at
 * 52 Hz in 3s, RR once a second. `hook(i, chunk)` may corrupt a chunk or return a new index.
 */
function drive(s, m, seconds, { r = rng(1), hook, ppg = true, motion = true, rr = false, onDrain } = {}) {
  const nch = m.channels.length;
  let idx = 0;
  let frames = 0;
  let ppgT = 0;
  let motT = 0;
  let beatT = 0.5;
  const total = seconds * 256;
  const chunk = new Float32Array(12 * nch);
  while (idx < total) {
    for (let k = 0; k < 12; k++) for (let c = 0; c < nch; c++) chunk[k * nch + c] = eegSample(r, c, idx + k);
    let at = idx;
    if (hook) { const h = hook(idx, chunk); if (h === 'skip') { idx += 12; continue; } if (typeof h === 'number') at = h; }
    s.pushEeg(at, chunk);
    idx += 12;
    const t = idx / 256;
    if (ppg) while (ppgT + 6 / 64 <= t) {
      const p = new Float32Array(6 * m.ppg.length);
      for (let k = 0; k < 6; k++) { const tt = ppgT + k / 64; for (let c = 0; c < m.ppg.length; c++) p[k * m.ppg.length + c] = 100000 + 2000 * Math.sin(2 * Math.PI * 1.1 * tt) + 50 * r(); }
      ppgT += 6 / 64;
      s.pushPpg(ppgT, p);
    }
    if (motion) while (motT + 3 / 52 <= t) {
      motT += 3 / 52;
      const a = new Float32Array(9).map(() => 0.01 * r()); a[2] = a[5] = a[8] = 1;
      s.pushMotion(motT, a, new Float32Array(9).map(() => 0.5 * r()));
    }
    if (rr) while (beatT < t) { const v = 950 + 50 * Math.sin(2 * Math.PI * 0.1 * beatT) + 5 * r(); beatT += v / 1000; s.pushRr(beatT, new Float32Array([v])); }
    if (s.pending() > 0) {
      const d = s.drain();
      const f = JSON.parse(d);
      frames += f.length;
      onDrain?.(f, d);
    }
  }
  return frames;
}

function checkFrames(all) {
  const byKind = {};
  for (const f of all) (byKind[f.kind] ??= []).push(f.t);
  for (const [k, ts] of Object.entries(byKind)) for (let i = 1; i < ts.length; i++) if (ts[i] < ts[i - 1]) throw new Error(`${k} time went backwards at ${i}: ${ts[i - 1]} -> ${ts[i]}`);
  return byKind;
}

describe('long sessions', () => {
  for (const [name, m] of Object.entries(MODELS)) {
    it(`${name}: 2 hours of EEG + PPG + motion + RR, as fast as possible; memory plateaus`, () => {
      const s = new wasm.HbSession(JSON.stringify(config(m, { strap: true })));
      const marks = [];
      const t0 = performance.now();
      let kinds = {};
      let n = 0;
      let last = {};
      // Two hours in 10-minute legs so we can sample wasm memory between them.
      const all = [];
      const r = rng(3);
      let idxBase = 0;
      for (let leg = 0; leg < 12; leg++) {
        drive(s, m, 600, {
          r, rr: true,
          hook: (i) => i + idxBase,
          onDrain: (f) => { n += f.length; for (const x of f) { kinds[x.kind] = (kinds[x.kind] ?? 0) + 1; last[x.kind] = x; if (leg === 11 || leg === 0) all.push({ kind: x.kind, t: x.t }); } },
        });
        idxBase += 600 * 256;
        marks.push(memory.buffer.byteLength);
      }
      const dt = (performance.now() - t0) / 1000;
      s.free();
      console.log(`${name} 2 h: ${n} frames ${JSON.stringify(kinds)} in ${dt.toFixed(1)} s (${(7200 / dt).toFixed(0)}x real time); wasm memory MB by leg: ${marks.map((b) => (b / 1e6).toFixed(0)).join(' ')}`);
      expect(n).toBeGreaterThan(7200 * 4);
      expect(kinds.slow).toBeGreaterThan(1000);
      // Memory after hour 1 must not keep growing.
      expect(marks[11]).toBeLessThanOrEqual(marks[5] * 1.1);
      expect(dt).toBeLessThan(7200 / 10); // at least 10x real time
      checkFrames(all);
    }, 900_000);
  }
});

describe('hostile values never crash the engine', () => {
  const cases = {
    'NaN bursts': (i, c) => { if (i % 1200 < 60) c.fill(NaN); },
    'Infinity': (i, c) => { if (i % 3000 < 24) c.fill(i % 2 ? Infinity : -Infinity); },
    'railed at +-1000 uV (bad fit)': (i, c) => { if (i > 5000 && i < 20000) for (let k = 0; k < c.length; k++) c[k] = k % 2 ? 1000 : -1000; },
    'flatline (electrode off)': (i, c) => { if (i > 3000) c.fill(0); },
    'absurd amplitude 1e9': (i, c) => { if (i % 5000 < 12) c.fill(1e9); },
    'index jumps forward (dropouts)': (i) => (i > 4000 ? i + 512 * Math.floor(i / 4000) : i),
    'index jumps backwards (reconnect)': (i) => (i > 15360 ? i - 7680 : i),
    'repeated index (duplicate packet)': (i) => (i % 240 === 0 && i > 0 ? i - 12 : i),
  };
  for (const [name, hook] of Object.entries(cases)) {
    for (const [model, m] of Object.entries(MODELS)) {
      it(`${model}: ${name}`, () => {
        const s = new wasm.HbSession(JSON.stringify(config(m, { strap: true })));
        const all = [];
        expect(() => drive(s, m, 150, { hook, rr: true, onDrain: (f, d) => { expect(d).not.toMatch(/NaN|Infinity/); all.push(...f); } })).not.toThrow();
        expect(all.length).toBeGreaterThan(0);
        s.free();
      }, 120_000);
    }
  }

  it('hostile RR, PPG and motion values', () => {
    const m = MODELS.muse2;
    const s = new wasm.HbSession(JSON.stringify(config(m, { strap: true })));
    let t = 0;
    const bad = [0, -5, NaN, Infinity, 1e9, 3, 65535, 300, 2500];
    for (let k = 0; k < 5000; k++) {
      t += 0.8;
      s.pushRr(t, new Float32Array([bad[k % bad.length]]));
      s.pushPpg(t, new Float32Array(18).fill(k % 7 ? NaN : 1e12));
      s.pushMotion(t, new Float32Array(9).fill(k % 3 ? NaN : 1e6), new Float32Array(9).fill(Infinity));
      if (k % 50 === 0) {
        const chunk = new Float32Array(12 * 4).fill(k % 2 ? NaN : 5);
        s.pushEeg(k * 12, chunk);
      }
      if (s.pending()) expect(s.drain()).not.toMatch(/NaN|Infinity/);
    }
    // Time going backwards on side streams.
    expect(() => { s.pushRr(1, new Float32Array([900])); s.pushPpg(0.5, new Float32Array(18)); s.pushMotion(0.1, new Float32Array(9), new Float32Array(9)); s.drain(); }).not.toThrow();
    s.free();
  });

  it('bad markers, pacer and IAF settings are rejected or ignored, not fatal', () => {
    const s = new wasm.HbSession(JSON.stringify(config(MODELS.muse2)));
    for (const j of ['', '{', 'null', '[]', '{"kind":"nope"}', '{"t":"x"}', '"x"'.repeat(1000)]) {
      try { s.pushMarker(j); } catch (e) { expect(e).toBeInstanceOf(Error); }
    }
    for (const v of [NaN, -1, 0, 1e9, undefined]) { s.setPacer(v); s.setIaf(v); }
    s.markHeartBaseline(10, 5);
    s.markHeartBaseline(NaN, NaN);
    expect(() => drive(s, MODELS.muse2, 30)).not.toThrow();
    s.free();
  });

  it('bad configs throw a JS Error', () => {
    for (const c of ['', '{}', '{"streams":{}}', JSON.stringify({ ...config(MODELS.muse2), streams: { ...config(MODELS.muse2).streams, eeg: { channels: [], rate_hz: 0, bits: 0, model: '' } } })]) {
      try { const s = new wasm.HbSession(c); s.free(); } catch (e) { expect(e).toBeInstanceOf(Error); }
    }
  });
});

describe('determinism under stress', () => {
  it('the same hostile session gives byte-identical output twice', () => {
    const run = () => {
      const s = new wasm.HbSession(JSON.stringify(config(MODELS.athena, { strap: true })));
      const out = [];
      drive(s, MODELS.athena, 200, { r: rng(42), rr: true, hook: (i, c) => { if (i % 2000 < 30) c.fill(NaN); return i > 20000 ? i + 1200 : i; }, onDrain: (_, d) => out.push(d) });
      s.free();
      return out.join('\n');
    };
    expect(run() === run()).toBe(true);
  }, 120_000);
});
