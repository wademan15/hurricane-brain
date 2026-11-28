/**
 * Heartbeat-evoked response probe (Frontier). Averages an EEG channel around each heartbeat and
 * compares the mean amplitude 200-600 ms after the beat with the same average around randomly
 * shifted beat times (surrogates). With headset pulse timing, beats are moved earlier by the
 * pulse transit time (hepPpgDelayS); timing jitter of the 64 Hz pulse sensor blurs the response,
 * so a null result says little. Muse temporal sites (TP9, TP10) are far from the fronto-central
 * sites where the response is usually reported. Evidence: F.
 */
import { HEART_TRAINING_PARAMS as P } from './params';

export interface HepInput {
  /** One EEG channel, µV, evenly sampled. NaN marks artifact samples (epochs touching them are dropped). */
  eeg: Float32Array | number[];
  fs: number;
  /** Session time of eeg[0], s. */
  t0: number;
  /** Beat times on the same clock, s. */
  beats: number[];
  fromPpg: boolean;
  seed: number;
}

export interface HepResult {
  epochs: number;
  /** Average waveform from -pre to +post, µV. */
  wave: number[];
  amp: number | null;
  surrogateMean: number | null;
  surrogateSd: number | null;
  z: number | null;
  p: number | null;
  enough: boolean;
}

function average(x: ArrayLike<number>, fs: number, t0: number, times: number[]): { wave: number[]; n: number } {
  const pre = Math.round(P.hepPreS * fs);
  const post = Math.round(P.hepPostS * fs);
  const len = pre + post;
  const acc = new Array<number>(len).fill(0);
  let n = 0;
  for (const tb of times) {
    const c = Math.round((tb - t0) * fs);
    const a = c - pre;
    if (a < 0 || c + post > x.length) continue;
    let bad = false;
    let base = 0;
    for (let i = 0; i < len; i++) if (!Number.isFinite(x[a + i])) { bad = true; break; }
    if (bad) continue;
    const b1 = Math.round((P.hepPreS - 0.1) * fs);
    for (let i = 0; i < b1; i++) base += x[a + i];
    base /= Math.max(1, b1);
    for (let i = 0; i < len; i++) acc[i] += x[a + i] - base;
    n++;
  }
  return { wave: n ? acc.map((v) => v / n) : acc, n };
}

function winMean(wave: number[], fs: number): number {
  const pre = Math.round(P.hepPreS * fs);
  const a = pre + Math.round(P.hepWinS[0] * fs);
  const b = Math.min(wave.length, pre + Math.round(P.hepWinS[1] * fs));
  let s = 0;
  for (let i = a; i < b; i++) s += wave[i];
  return s / Math.max(1, b - a);
}

export function heartbeatEvoked(inp: HepInput): HepResult {
  const shift = inp.fromPpg ? P.hepPpgDelayS : 0;
  const times = inp.beats.map((t) => t - shift);
  const { wave, n } = average(inp.eeg, inp.fs, inp.t0, times);
  if (n < P.hepMinBeats) return { epochs: n, wave, amp: null, surrogateMean: null, surrogateSd: null, z: null, p: null, enough: false };
  const amp = winMean(wave, inp.fs);
  // Surrogates: each beat moved by its own random offset spread evenly over one mean beat interval,
  // which keeps the number of epochs and their spread over the recording but breaks the lock to
  // the heartbeat.
  const ibi = times.length > 1 ? (times[times.length - 1] - times[0]) / (times.length - 1) : 1;
  let x = (inp.seed >>> 0) || 1;
  const rnd = () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 4294967296);
  const sur: number[] = [];
  for (let k = 0; k < P.hepSurrogates; k++) {
    const s = average(inp.eeg, inp.fs, inp.t0, times.map((t) => t + (rnd() - 0.5) * ibi));
    if (s.n >= P.hepMinBeats / 2) sur.push(winMean(s.wave, inp.fs));
  }
  if (sur.length < 20) return { epochs: n, wave, amp, surrogateMean: null, surrogateSd: null, z: null, p: null, enough: true };
  const m = sur.reduce((a, b) => a + b, 0) / sur.length;
  const sd = Math.sqrt(sur.reduce((a, b) => a + (b - m) ** 2, 0) / (sur.length - 1));
  const z = sd > 0 ? (amp - m) / sd : null;
  const p = (sur.filter((s) => Math.abs(s - m) >= Math.abs(amp - m)).length + 1) / (sur.length + 1);
  return { epochs: n, wave, amp, surrogateMean: m, surrogateSd: sd, z, p, enough: true };
}
