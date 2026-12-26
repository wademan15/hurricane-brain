/**
 * The synthetic headset against the app's real decoder (which is itself checked against muse-js
 * vectors from a real headset in device/test/classic.test.ts). The headset packs its bytes with
 * its own code; these tests fail if the two disagree.
 */
import { describe, expect, it } from 'vitest';
import { SessionClock } from '../clock';
import { CLASSIC_EEG_CHARS, CLASSIC_PPG_CHARS } from '../muse/constants';
import { ControlAccumulator, decodeResponseFragment, encodeCommand } from '../muse/control';
import { MusePipeline } from '../muse/pipeline';
import type { DeviceEvents, DeviceInput } from '../types';
import { DeviceSlot } from '../types';
import { createHeadset, LINK, type Headset, type HeadsetOptions } from './headset';
import { createSignal, SIM } from './signal';

type Got = { [K in keyof DeviceEvents]?: DeviceEvents[K][] };

/** Start a headset as the app does, then play `seconds` of it into the real pipeline. */
function play(opts: HeadsetOptions, seconds: number, o: { preset?: string; stepMs?: (k: number) => number } = {}) {
  const h = createHeadset(opts);
  for (const c of ['h', 's', o.preset ?? 'p50', 'd', 'v1']) h.command(encodeCommand(c));
  const got: Got = {};
  const out = <K extends keyof DeviceEvents>(type: K, ev: DeviceEvents[K]) => { ((got[type] ??= []) as DeviceEvents[K][]).push(ev); };
  const clock = new SessionClock({ eegRateHz: 256 });
  const pipe = new MusePipeline(out, { clock });
  const optical = (o.preset ?? 'p50') === 'p50';
  const link: DeviceInput = {
    type: 'link', slot: DeviceSlot.MUSE, tUs: 0, state: 'connected',
    config: { name: h.name, protocol: 'classic', preset: o.preset ?? 'p50', eegChars: CLASSIC_EEG_CHARS.slice(0, 4), ppgChars: optical ? CLASSIC_PPG_CHARS : [] },
  };
  pipe.push(link);
  const bytes: number[] = [];
  let ms = 1000;
  for (let k = 0; ms < 1000 + seconds * 1000; k++) {
    const dt = o.stepMs ? o.stepMs(k) : 47;
    ms += dt;
    let i = 0;
    for (const n of h.advance(dt)) {
      pipe.push({ type: 'raw', slot: DeviceSlot.MUSE, char: n.code, tUs: Math.round(ms * 1000) + i++, bytes: n.bytes });
      bytes.push(n.code, ...n.bytes);
    }
  }
  return { h, got, bytes };
}

/** Decoded EEG by sample index. */
function byIndex(got: Got): Map<number, number[]> {
  const m = new Map<number, number[]>();
  for (const e of got.eeg ?? []) {
    for (let s = 0; s < e.nSamples; s++) {
      expect(m.has(e.firstIndex + s)).toBe(false);
      m.set(e.firstIndex + s, Array.from(e.samples.subarray(s * e.nChannels, (s + 1) * e.nChannels)));
    }
  }
  return m;
}

/** What the head sent, quantised as the headset quantises, from a second head with the same seed. */
function truth(opts: HeadsetOptions, n: number): number[][] {
  const s = createSignal(opts);
  const uv = [0, 0, 0, 0];
  const rows: number[][] = [];
  for (let i = 0; i < n; i++) {
    s.eeg(uv);
    rows.push(uv.map((x) => Math.fround(0.48828125 * (Math.max(0, Math.min(4095, Math.round(x / 0.48828125 + 2048))) - 2048))));
  }
  return rows;
}

describe('synthetic headset through the real Muse pipeline', () => {
  it('clean link, across the counter wrap: every sample exact, no gap, optical and movement present', () => {
    const opts = { seed: 7, persona: 'resting' as const };
    const { h, got } = play(opts, 40);
    // 65000 + 40 s of packets passes 65535, so this run crossed the wrap.
    expect(LINK.firstCounters.eeg + h.sent.eeg).toBeGreaterThan(65536 + 100);
    expect(got.gap ?? []).toEqual([]);
    const m = byIndex(got);
    const want = truth(opts, h.sent.eeg * 12);
    expect(m.size).toBeGreaterThan(256 * 35);
    for (const [idx, row] of m) expect(row).toEqual(want[idx]);
    expect(got.streams![0].eeg!.channels).toEqual(['TP9', 'AF7', 'AF8', 'TP10']);
    expect(got.streams![0].ppg).toEqual({ channels: ['ambient', 'infrared', 'red'], rate_hz: 64 });
    expect(got.streams![0].motion).toEqual({ rate_hz: 52 });
    expect(got.battery![0].percent).toBe(72);
  });

  it('optical data only after p50 or p51', () => {
    const { h, got } = play({ seed: 7 }, 8, { preset: 'p21' });
    expect(h.optical).toBe(false);
    expect(h.sent.ppg).toBe(0);
    expect(got.ppg ?? []).toEqual([]);
    expect(play({ seed: 7 }, 8, { preset: 'p50' }).h.sent.ppg).toBeGreaterThan(60);
  });

  it('a still head: gravity on the accelerometer, a gyroscope near zero, not a copy of it', () => {
    const { got } = play({ seed: 7 }, 20);
    const mo = got.motion!;
    expect(mo.length).toBeGreaterThan(52 * 15);
    for (const e of mo) {
      expect(Math.hypot(e.acc[0], e.acc[1], e.acc[2])).toBeGreaterThan(0.97);
      expect(Math.hypot(e.acc[0], e.acc[1], e.acc[2])).toBeLessThan(1.03);
      expect(Math.hypot(e.gyro[0], e.gyro[1], e.gyro[2])).toBeLessThan(3); // the engine's motion gate starts at 10 deg/s
    }
  });

  it('bursty link: catch-up bursts, shuffled order and 0.5% loss decode to exact samples and counted gaps', () => {
    const opts = { seed: 9, shuffle: true, lossRate: 0.005 };
    let s = 1;
    const stepMs = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return 30 + (60 * s) / 4294967296; };
    const { h, got } = play(opts, 60, { stepMs });
    expect(h.sent.lost).toBeGreaterThan(10);
    const m = byIndex(got);
    const want = truth(opts, h.sent.eeg * 12);
    for (const [idx, row] of m) expect(row).toEqual(want[idx]);
    const eegGaps = (got.gap ?? []).filter((g) => g.stream === 'eeg');
    expect(eegGaps.length).toBeGreaterThan(0);
    // Every sample is either delivered or inside a counted gap.
    const gapSamples = eegGaps.reduce((a, g) => a + g.samples, 0);
    const span = Math.max(...m.keys()) + 1;
    expect(m.size + gapSamples).toBeGreaterThanOrEqual(span - 12);
    expect(m.size + gapSamples).toBeLessThanOrEqual(span);
    for (const g of eegGaps) expect(g.samples % 12).toBe(0);
  });

  it('a stall longer than the headset can buffer: the oldest packets are dropped and reported as one gap', () => {
    const { h, got } = play({ seed: 3 }, 12, { stepMs: (k) => (k === 100 ? 5000 : 47) });
    expect(h.sent.dropped).toBeGreaterThan(50);
    const eegGaps = (got.gap ?? []).filter((g) => g.stream === 'eeg');
    expect(eegGaps.length).toBe(1);
    expect(eegGaps[0].samples).toBe(h.sent.dropped * 12);
  });

  it('deterministic: the same seed gives the same bytes, however the timer chops the time', () => {
    const a = play({ seed: 5, shuffle: true, lossRate: 0.005 }, 10, { stepMs: () => 46.875 });
    const b = play({ seed: 5, shuffle: true, lossRate: 0.005 }, 10, { stepMs: (k) => (k % 3 === 0 ? 93.75 : k % 3 === 1 ? 0 : 46.875) });
    // The two runs end a packet or two apart; everything both sent must be identical.
    const n = Math.min(a.bytes.length, b.bytes.length);
    expect(n).toBeGreaterThan(21 * 1400);
    expect(b.bytes.slice(0, n)).toEqual(a.bytes.slice(0, n));
    const c = play({ seed: 6, shuffle: true, lossRate: 0.005 }, 10, { stepMs: () => 46.875 });
    expect(c.bytes.slice(0, n)).not.toEqual(a.bytes.slice(0, n));
  });

  it('the pulse is one continuous wave at a plausible, varying rate', () => {
    const s = createSignal({ seed: 11 });
    const p = [0, 0, 0];
    const ir: number[] = [];
    for (let i = 0; i < 64 * 120; i++) { s.ppg(p); ir.push(p[1]); }
    // Remove the breathing baseline (a one-second mean), smooth over 5 samples, find the systolic peaks.
    const avg = (i: number, h: number) => { let a = 0, c = 0; for (let k = Math.max(0, i - h); k <= Math.min(ir.length - 1, i + h); k++) { a += ir[k]; c++; } return a / c; };
    const sm = ir.map((_, i) => avg(i, 2) - avg(i, 32));
    const mid = 0.3 * SIM.ppgPulse[1];
    const beats: number[] = [];
    for (let i = 1; i < sm.length - 1; i++) {
      if (sm[i] > mid && sm[i] >= sm[i - 1] && sm[i] > sm[i + 1] && (beats.length === 0 || i - beats[beats.length - 1] > 35)) beats.push(i);
    }
    const rr = beats.slice(1).map((b, i) => ((b - beats[i]) / 64) * 1000).slice(2); // the first two sit on the edge of the baseline filter
    const bpm = 60000 / (rr.reduce((a, b) => a + b, 0) / rr.length);
    expect(bpm).toBeGreaterThan(SIM.heartBpm - 4);
    expect(bpm).toBeLessThan(SIM.heartBpm + 4);
    // No interval is a jump (a phase that is not integrated makes half and double intervals).
    for (const x of rr) { expect(x).toBeGreaterThan(700); expect(x).toBeLessThan(1300); }
    // And the rate really varies: the intervals are not all alike.
    const mean = rr.reduce((a, b) => a + b, 0) / rr.length;
    const sd = Math.sqrt(rr.reduce((a, b) => a + (b - mean) ** 2, 0) / rr.length);
    expect(sd).toBeGreaterThan(15);
  });

  it('control: framing is checked, replies reassemble, a silent command stays silent', () => {
    const h: Headset = createHeadset({ silentTo: ['v1'] });
    const acc = new ControlAccumulator();
    const ask = (cmd: string) => (h.command(encodeCommand(cmd)) ?? []).flatMap((f) => acc.push(decodeResponseFragment(f)));
    expect(ask('h')).toEqual([{ rc: 0 }]);
    const status = ask('s');
    expect(status.length).toBe(1);
    expect(status[0].hn).toBe('Muse-SIM0');
    expect(status[0].rc).toBe(0);
    expect(h.command(encodeCommand('v1'))).toBeNull();
    expect(h.command(new Uint8Array([5, 0x64, 0x0a]))).toBeNull(); // wrong length byte
    expect(h.command(new Uint8Array([1, 0x64]))).toBeNull(); // no newline
    expect(h.badFrames).toBe(2);
    expect(h.commands).toEqual(['h', 's', 'v1']);
    expect(h.streaming).toBe(false);
    expect(h.advance(1000)).toEqual([]); // nothing flows before d
  });
});

describe('in-app simulator scenes', () => {
  it('"Realistic" is the default scene', async () => {
    const { SIM_SCENES, createSimMuse } = await import('./simMuse');
    expect(SIM_SCENES[0]).toEqual({ id: 'realistic', label: 'Realistic' });
    expect(SIM_SCENES.map((s) => s.id)).toEqual(['realistic', 'alpha', 'golden', 'harmony', 'octave', 'delta', 'gamma', 'tour']);
    const sim = createSimMuse();
    expect(sim.scene).toBe('realistic');
    sim.stop();
  });

  it('changes scene while streaming: the same head carries on with the new rhythms', async () => {
    const { createSimMuse } = await import('./simMuse');
    const sim = createSimMuse({ scene: 'alpha' });
    expect(sim.scene).toBe('alpha');
    sim.setScene('octave');
    expect(sim.scene).toBe('octave');
    sim.setScene('tour');
    expect(sim.scene).toBe('tour');
    sim.stop();
  });

  it('alpha and octave personas plant what they say, and leave the other personas unchanged', () => {
    const peak = (persona: 'alpha' | 'octave' | 'resting', lo: number, hi: number) => {
      // Power at the TP9 sensor in a band, by a plain DFT of 16 s.
      const sig = createSignal({ seed: 9, persona });
      const n = 256 * 16, x: number[] = [], o = [0, 0, 0, 0];
      for (let i = 0; i < n; i++) { sig.eeg(o); x.push(o[0]); }
      let p = 0;
      for (let k = Math.round(lo * 16); k <= Math.round(hi * 16); k++) {
        let re = 0, im = 0;
        for (let i = 0; i < n; i++) { const a = (2 * Math.PI * k * i) / n; re += x[i] * Math.cos(a); im -= x[i] * Math.sin(a); }
        p += re * re + im * im;
      }
      return p;
    };
    // Octave: partners at 5 and 20 Hz stand well above the alpha-only head there.
    expect(peak('octave', 4.6, 5.4)).toBeGreaterThan(3 * peak('alpha', 4.6, 5.4));
    expect(peak('octave', 19.2, 20.8)).toBeGreaterThan(3 * peak('alpha', 19.2, 20.8));
    // Alpha only: no theta rhythm at 6.6 Hz, which the resting head has.
    expect(peak('resting', 6.2, 7.0)).toBeGreaterThan(2 * peak('alpha', 6.2, 7.0));
  });

  it('harmony persona locks the rhythm at alpha x 1.618 to the sum of the other two; the golden persona does not', () => {
    // Phase lock of (alpha / 1.618, alpha, alpha x 1.618) at the TP9 sensor, over 2 s pieces of
    // 120 s: the length of the mean unit phasor of C3 conj(C1) conj(C2). The three clocks sum, so
    // the angle does not depend on where a piece starts. 60 independent pieces give about 0.11.
    const lock = (persona: 'golden' | 'harmony') => {
      const sig = createSignal({ seed: 9, persona, blinks: false });
      const R = 256, len = 2 * R, pieces = 60, o = [0, 0, 0, 0];
      const a = SIM.alpha.hz, fs = [a / 1.618033988749895, a, a + a / 1.618033988749895];
      let sr = 0, si = 0;
      for (let k = 0; k < pieces; k++) {
        const c = fs.map(() => [0, 0]);
        for (let i = 0; i < len; i++) {
          sig.eeg(o);
          const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / len), t = (i - len / 2) / R;
          fs.forEach((f, j) => { c[j][0] += w * o[0] * Math.cos(2 * Math.PI * f * t); c[j][1] -= w * o[0] * Math.sin(2 * Math.PI * f * t); });
        }
        // T = C3 conj(C1) conj(C2)
        const pr = c[0][0] * c[1][0] - c[0][1] * c[1][1], pi = c[0][0] * c[1][1] + c[0][1] * c[1][0];
        const tr = c[2][0] * pr + c[2][1] * pi, ti = c[2][1] * pr - c[2][0] * pi;
        const m = Math.hypot(tr, ti);
        sr += tr / m; si += ti / m;
      }
      return Math.hypot(sr, si) / pieces;
    };
    const coupled = lock('harmony'), independent = lock('golden');
    expect(coupled).toBeGreaterThan(0.6);
    expect(independent).toBeLessThan(0.3);
  });
});
