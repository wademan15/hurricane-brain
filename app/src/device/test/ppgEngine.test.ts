/**
 * Heart rate and RMSSD from the headset's pulse sensor, end to end through the path the app uses:
 * a realistic Muse 2 optical stream (muse2Ppg.ts) encoded into Classic packets, delivered in bursty
 * BLE connection events with host stalls and a drifting headset clock, decoded by the real
 * MusePipeline (stream settle at the app default, optical clock trimming), and pushed into the
 * WebAssembly engine session in arrival order, as the controller does.
 *
 * Needs the engine package (`pnpm build:wasm`), like src/engine/test.
 */
// @ts-expect-error the project has no Node types; this test runs under Node in vitest
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { SessionClock } from '../clock';
import { MusePipeline } from '../muse/pipeline';
import type { StreamDescription } from '../../engine/frames';
import type { DeviceEvents } from '../types';
import { muse2Ppg } from './muse2Ppg';
import { synthClassic } from './synth';

type Wasm = typeof import('../../wasm/pkg/hb_wasm.js');
let wasm: Wasm;

beforeAll(async () => {
  wasm = await import('../../wasm/pkg/hb_wasm.js');
  const bytes = (readFileSync as (u: URL) => Uint8Array)(new URL('../../wasm/pkg/hb_wasm_bg.wasm', import.meta.url));
  wasm.initSync({ module: bytes });
});

interface HeartOut {
  t: number;
  source: string;
  hr_bpm: { v: number | null; why: string };
  rmssd_ms: { v: number | null; why: string };
  beats: { t: number; ibi_ms: number; flagged: boolean }[];
}

/**
 * BLE delivery: a packet generated at `genUs` waits for the next connection event (intervals of
 * 30 to 90 ms), and every 11 s the host stalls for 400 to 900 ms, releasing everything at once.
 */
function burstyArrival(seconds: number, seed: number) {
  let s = seed >>> 0;
  const u = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
  const events: number[] = [];
  for (let t = 900_000; t < (seconds + 5) * 1e6 + 1e6; t += 30_000 + 60_000 * u()) events.push(Math.round(t));
  const stalls: [number, number][] = [];
  for (let t = 5e6; t < (seconds + 5) * 1e6; t += 11e6) stalls.push([t, t + 400_000 + 500_000 * u()]);
  return (genUs: number) => {
    let lo = 0, hi = events.length - 1;
    const want = genUs + 5_000;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (events[m] < want) lo = m + 1;
      else hi = m;
    }
    let at = events[lo];
    for (const [a, b] of stalls) if (at >= a && at < b) at = Math.round(b);
    return at;
  };
}

function runSession(o: { seconds: number; ppgClockScale: number; clockScale: number; inverted?: boolean; seed: number; rsaMs?: number }) {
  const pulse = muse2Ppg({ seconds: o.seconds * o.ppgClockScale + 2, seed: o.seed, inverted: o.inverted, rsaMs: o.rsaMs });
  const synth = synthClassic({
    seconds: o.seconds,
    ppgRaw: pulse.raw,
    ppgClockScale: o.ppgClockScale,
    clockScale: o.clockScale,
    arrivalUs: burstyArrival(o.seconds, o.seed),
    motion: false,
  });
  const clock = new SessionClock({ eegRateHz: 256 });
  let session: InstanceType<Wasm['HbSession']> | null = null;
  const queue: (() => void)[] = [];
  const heart: HeartOut[] = [];
  const ppgT: number[] = [];
  const drain = () => {
    if (session && session.pending() > 0) for (const f of JSON.parse(session.drain()) as { kind: string }[]) if (f.kind === 'heart') heart.push(f as unknown as HeartOut);
  };
  const feed = (fn: () => void) => {
    if (session) {
      fn();
      drain();
    } else queue.push(fn);
  };
  const out = <K extends keyof DeviceEvents>(type: K, ev: DeviceEvents[K]) => {
    if (type === 'streams') {
      const s = ev as StreamDescription;
      session = new wasm.HbSession(JSON.stringify({ streams: s, seed: 1 }));
      for (const fn of queue.splice(0)) fn();
      drain();
    } else if (type === 'eeg') {
      const e = ev as DeviceEvents['eeg'];
      feed(() => session!.pushEeg(e.firstIndex, e.samples));
    } else if (type === 'ppg') {
      const e = ev as DeviceEvents['ppg'];
      ppgT.push(e.t);
      feed(() => session!.pushPpg(e.t, e.samples));
    }
  };
  // The app's default settle (MUSE_SETTLE_SAMPLES).
  const muse = new MusePipeline(out, { clock });
  for (const i of synth.inputs) muse.push(i);
  session!.free();
  return { heart, pulse, rates: muse.secondaryRates, ppgT };
}

/** Truth on the session clock: optical sample i is at about i / (64 * scale) s. */
function check(name: string, o: Parameters<typeof runSession>[0]) {
  const { heart, pulse, rates } = runSession(o);
  const toSession = (tDev: number) => tDev / o.ppgClockScale;
  const late = heart.filter((f) => f.t >= 20);
  const covered = late.filter((f) => f.hr_bpm.v !== null && f.source === 'headset_ppg').length / late.length;
  let newest = -Infinity;
  const errs: number[] = [];
  for (const f of heart) {
    for (const b of f.beats) newest = Math.max(newest, b.t);
    if (f.t < 20 || f.hr_bpm.v === null) continue;
    const win = pulse.beats.filter((b) => toSession(b.t + 0.2) > f.t - 5 && toSession(b.t + 0.2) <= newest + 0.05).map((b) => b.ibiMs / o.ppgClockScale);
    if (win.length >= 2) errs.push(Math.abs(f.hr_bpm.v - (60000 * win.length) / win.reduce((a, b) => a + b, 0)));
  }
  errs.sort((a, b) => a - b);
  const last = heart[heart.length - 1];
  const w = pulse.beats.filter((b) => toSession(b.t + 0.2) > last.t - 60 && toSession(b.t + 0.2) <= newest + 0.05).map((b) => b.ibiMs / o.ppgClockScale);
  const d2 = w.slice(1).map((x, i) => (x - w[i]) ** 2);
  const rmssdTrue = Math.sqrt(d2.reduce((a, b) => a + b, 0) / d2.length);
  const p95 = errs[Math.floor(errs.length * 0.95)];
  console.log(
    `${name}: decoder optical rate ${rates.ppgHz.toFixed(3)} Hz; heart rate in ${(100 * covered).toFixed(1)}% of frames after 20 s, |error| p95 ${p95.toFixed(2)} max ${errs[errs.length - 1].toFixed(2)} bpm; RMSSD true ${rmssdTrue.toFixed(1)} ms, measured ${last.rmssd_ms.v?.toFixed(1) ?? `null (${last.rmssd_ms.why})`}`,
  );
  expect(covered).toBeGreaterThanOrEqual(0.98);
  expect(p95).toBeLessThanOrEqual(2);
  expect(errs[errs.length - 1]).toBeLessThanOrEqual(3);
  expect(last.rmssd_ms.v).not.toBeNull();
  expect(Math.abs(last.rmssd_ms.v! - rmssdTrue)).toBeLessThanOrEqual(5);
  // Every null before the first measurement carries a reason other than "no data".
  for (const f of heart.filter((x) => x.hr_bpm.v === null && x.t > 1)) expect(f.hr_bpm.why).not.toBe('no_data');
}

describe('headset pulse to heart rate, end to end (decoder + wasm engine)', () => {
  it('Muse 2 pulse, bursty delivery, host stalls, 300 ppm headset clock drift', () => {
    check('nominal optical clock', { seconds: 150, ppgClockScale: 1, clockScale: 1.0003, seed: 11 });
  });
  it('optical oscillator 1% off the EEG clock (the decoder trims its rate)', () => {
    check('optical clock +1%', { seconds: 150, ppgClockScale: 1.01, clockScale: 1.0003, seed: 12 });
    check('optical clock -1.5%', { seconds: 150, ppgClockScale: 0.985, clockScale: 0.9998, seed: 13 });
  });
  it('upright polarity and a high variability', () => {
    check('upright, RMSSD about 60 ms', { seconds: 150, ppgClockScale: 1, clockScale: 1.0003, seed: 14, inverted: false, rsaMs: 65 });
  });
});
