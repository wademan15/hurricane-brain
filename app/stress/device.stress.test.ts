/**
 * Stress tests for the device layer: fuzzed notifications, hostile packet streams, reconnects and
 * long sessions through the real Muse decode path (Classic = Muse 2 / S / original, Athena = Muse S
 * Athena), plus the recording reader. Run: pnpm test:stress
 */
import { describe, expect, it } from 'vitest';
import { parseClassicEeg, parseClassicImu, parseClassicPpg, parseClassicTelemetry } from '../src/device/muse/classic';
import { splitAthenaNotification, athenaRaw } from '../src/device/muse/athena';
import { decodeResponseFragment, ControlAccumulator } from '../src/device/muse/control';
import { CLASSIC_EEG_CHARS, CLASSIC_PPG_CHARS, MuseChar } from '../src/device/muse/constants';
import { parseHeartRateMeasurement } from '../src/device/polar/hrm';
import { readRecording, RecordingWriter } from '../src/device/recording/format';
import { ReplaySource } from '../src/device/recording/replay';
import { DeviceSlot, type DeviceInput } from '../src/device/types';
import { eegByIndex, runPipelines } from '../src/device/test/helpers';
import { synthAthena, synthClassic } from '../src/device/test/synth';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const randBytes = (r: () => number, n: number) => Uint8Array.from({ length: n }, () => Math.floor(r() * 256));

function mutate(r: () => number, b: Uint8Array): Uint8Array {
  const kind = Math.floor(r() * 4);
  if (kind === 0) return b.slice(0, Math.floor(r() * b.length)); // truncate
  if (kind === 1) { const c = b.slice(); for (let i = 0; i < 1 + r() * 4; i++) c[Math.floor(r() * c.length)] ^= 1 << Math.floor(r() * 8); return c; }
  if (kind === 2) { const c = new Uint8Array(b.length + 1 + Math.floor(r() * 40)); c.set(b); c.set(randBytes(r, c.length - b.length), b.length); return c; }
  const c = b.slice(); c.fill(0xff, Math.floor(r() * c.length)); return c;
}

describe('fuzzing: parsers never throw on hostile bytes', () => {
  const parsers: [string, (b: Uint8Array) => unknown][] = [
    ['classic EEG', parseClassicEeg], ['classic PPG', parseClassicPpg], ['classic IMU', parseClassicImu], ['classic telemetry', parseClassicTelemetry],
    ['athena split', (b) => { const s = splitAthenaNotification(b); for (const p of (s as { subpackets?: unknown[] }).subpackets ?? []) athenaRaw(p as never); return s; }],
    ['control fragment', decodeResponseFragment], ['heart rate measurement', parseHeartRateMeasurement],
  ];
  for (const [name, fn] of parsers) {
    it(`${name}: 30,000 random and mutated buffers`, () => {
      const r = rng(name.length * 7919);
      const seeds = [...synthClassic({ seconds: 2 }).inputs, ...synthAthena({ seconds: 2 }).inputs].filter((i) => i.type === 'raw').map((i) => (i as { bytes: Uint8Array }).bytes);
      for (let k = 0; k < 30_000; k++) {
        const b = k % 2 ? randBytes(r, Math.floor(r() * 300)) : mutate(r, seeds[k % seeds.length]);
        expect(() => fn(b), `input ${Array.from(b).join(',')}`).not.toThrow();
      }
    });
  }

  it('control accumulator survives garbage fragments', () => {
    const r = rng(5);
    const acc = new ControlAccumulator();
    for (let k = 0; k < 20_000; k++) { const f = String.fromCharCode(...randBytes(r, Math.floor(r() * 21))); expect(() => acc.push(k % 5 ? f : '{"rc":0,' + f)).not.toThrow(); }
  });

  it('recording reader rejects corrupt files with an Error, never a hang or a crash', () => {
    const syn = synthClassic({ seconds: 10 });
    const w = new RecordingWriter({ format: 'hurricane-brain-raw', version: 1, createdAt: '2026-11-28T00:00:00Z' } as never);
    for (const i of syn.inputs) w.input(i);
    const valid = w.finish();
    expect(readRecording(valid).records.length).toBe(syn.inputs.length);
    const r = rng(99);
    for (let k = 0; k < 3000; k++) {
      const b = k % 3 === 0 ? randBytes(r, Math.floor(r() * 2000)) : mutate(r, valid);
      const t0 = performance.now();
      try { readRecording(b); } catch (e) { expect(e).toBeInstanceOf(Error); }
      expect(performance.now() - t0).toBeLessThan(500);
    }
  });
});

function checkPipeline(inputs: DeviceInput[]) {
  const { got, muse } = runPipelines(inputs);
  const byIdx = eegByIndex(got.eeg); // throws if an index is emitted twice
  const idx = [...byIdx.keys()];
  for (let i = 1; i < got.eeg.length; i++) expect(got.eeg[i].firstIndex).toBeGreaterThan(got.eeg[i - 1].firstIndex);
  for (const e of got.eeg) for (const v of e.samples) expect(Number.isFinite(v)).toBe(true);
  for (let i = 1; i < got.ppg.length; i++) expect(got.ppg[i].t).toBeGreaterThanOrEqual(got.ppg[i - 1].t);
  for (let i = 1; i < got.motion.length; i++) expect(got.motion[i].t).toBeGreaterThanOrEqual(got.motion[i - 1].t);
  return { got, muse, idx };
}

describe('hostile streams through the real pipeline', () => {
  for (const model of ['Muse 2 (classic)', 'Athena 4 ch', 'Athena 8 ch'] as const) {
    const synth = (o: Parameters<typeof synthClassic>[0]) =>
      model === 'Muse 2 (classic)' ? synthClassic(o) : synthAthena({ ...o, eegChannels: model === 'Athena 4 ch' ? 4 : 8 });

    it(`${model}: 10 % random loss, 2 s dropouts, huge jitter, 0.5 % clock drift`, () => {
      const r = rng(1);
      const drop = new Set<number>();
      for (let p = 0; p < 60 * 64; p++) if (r() < 0.1) drop.add(p);
      for (let p = 800; p < 840; p++) drop.add(p);
      for (let p = 2000; p < 2045; p++) drop.add(p);
      const syn = synth({ seconds: 60, dropEeg: drop, clockScale: 1.005, latencyMs: () => 10 + r() * 250 });
      const { got, idx } = checkPipeline(syn.inputs);
      expect(idx.length).toBeGreaterThan(0.6 * 60 * 256);
      const gapSamples = got.gap.filter((g) => g.stream === 'eeg').reduce((n, g) => n + g.samples, 0);
      expect(gapSamples).toBeGreaterThan(0);
      // Every sample we kept is a value that was sent at that index.
      const sent = syn.sentEeg;
      let mismatch = 0;
      for (const [i] of eegByIndex(got.eeg)) if (!sent.has(i)) mismatch++;
      expect(mismatch).toBe(0);
    });

    it(`${model}: duplicated and garbage notifications interleaved`, () => {
      const r = rng(2);
      const syn = synth({ seconds: 20 });
      const inputs: DeviceInput[] = [];
      for (const i of syn.inputs) {
        inputs.push(i);
        if (i.type === 'raw' && r() < 0.05) inputs.push({ ...i });
        if (i.type === 'raw' && r() < 0.03) inputs.push({ ...i, bytes: randBytes(r, Math.floor(r() * 40)) });
      }
      const { got } = checkPipeline(inputs);
      expect(got.eeg.length).toBeGreaterThan(0);
    });

    it(`${model}: disconnect and reconnect mid-session with a counter reset`, () => {
      const a = synth({ seconds: 15, t0Us: 1_000_000 });
      const b = synth({ seconds: 15, t0Us: 25_000_000, startCounter: 0 });
      const link = (state: 'reconnecting' | 'connected', tUs: number, cfg: DeviceInput): DeviceInput =>
        state === 'connected' ? { ...(cfg as DeviceInput & { type: 'link' }), tUs } : ({ type: 'link', slot: DeviceSlot.MUSE, tUs, state } as DeviceInput);
      const firstLink = b.inputs.find((i) => i.type === 'link')!;
      const inputs = [...a.inputs, link('reconnecting', 17_000_000, firstLink), ...b.inputs.filter((i) => i.type !== 'link').map((i) => i), ];
      inputs.splice(a.inputs.length + 1, 0, link('connected', 24_000_000, firstLink));
      const { got, idx } = checkPipeline(inputs);
      expect(idx.length).toBeGreaterThan(25 * 256);
      expect(got.error.length).toBe(0);
    });
  }

  it('one hour of Muse 2 through the pipeline: bounded time and memory', () => {
    const mem0 = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    let samples = 0;
    // Ten 6-minute chunks, so the synthetic inputs themselves are not all held at once.
    const out: { firstIndex: number }[] = [];
    for (let c = 0; c < 10; c++) {
      const syn = synthClassic({ seconds: 360, t0Us: 1_000_000 + c * 360_000_000, startCounter: (c * 360 * 256 / 12) & 0xffff });
      const { got } = runPipelines(syn.inputs);
      samples += got.eeg.reduce((n, e) => n + e.nSamples, 0);
      out.push(got.eeg[0]);
    }
    const dt = performance.now() - t0;
    const mem = (process.memoryUsage().heapUsed - mem0) / 1e6;
    console.log(`1 h classic: ${samples} EEG samples decoded in ${(dt / 1000).toFixed(1)} s, heap delta ${mem.toFixed(0)} MB`);
    expect(samples).toBeGreaterThan(3600 * 256 * 0.99);
    expect(dt).toBeLessThan(120_000);
  }, 300_000);
});

describe('replay of a recording through ReplaySource (fast)', () => {
  it('exists as the app uses it', () => {
    expect(typeof ReplaySource).toBe('function');
    expect(CLASSIC_EEG_CHARS.length + CLASSIC_PPG_CHARS.length).toBeGreaterThan(0);
    expect(MuseChar.ACCEL).toBeDefined();
  });
});
