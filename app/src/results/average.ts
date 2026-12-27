/**
 * The whole-session average spectrum: every clear stretch of a session averaged into one curve, so
 * the rhythms that lasted stand out and a passing wobble does not.
 *
 * Built only from the engine's slow frames (ear sensors, power over the fitted background). Windows
 * are taken one full window apart, so each counts once and the spread between them gives an honest
 * standard error. A peak is named only when it stands clear of the background by that error.
 *
 * Golden ratio and octave are read side by side from the strongest alpha peak, each beside what
 * the same number of randomly placed peaks would score by the same steps (rule 3). A peak counts
 * for one of the two at most: three golden steps (4.24) and two octaves (4) nearly meet.
 */
import type { SlowFrame } from '../engine/frames';

/** Provisional (spec 14, "Session average"). */
export const AVERAGE_PARAMS = {
  loHz: 1,
  hiHz: 45,
  /** Clear windows needed before an average is shown. */
  minWindows: 8,
  /** Standard errors a peak must stand above the background, and above the dip on each side. */
  peakZ: 4,
  /** And at least this many dB above both, so a long session does not name tiny ripples. */
  peakMinDb: 0.7,
  alphaLoHz: 7,
  alphaHiHz: 13,
  /** Distance from a golden or octave line that counts, in ln ratio (two of the engine's cascade sigmas). */
  lineTol: 0.048,
  /** A peak this close to a line found by the room check, or to mains, is electrical. */
  electricalHz: 0.75,
  /**
   * The headset's own electronic lines (measured on public Muse 2 recordings), Hz, the same list as
   * the engine's `device_lines_hz`. The engine cuts them out, which can leave a notch with an edge
   * that looks like a peak, so nothing this close to one is named.
   */
  headsetHz: [21.33, 24, 32, 33.33, 34.67, 40, 42.67, 45.33],
  headsetTolHz: 0.4,
  chanceDraws: 2000,
  chanceSeed: 20261227,
} as const;

const PHI = (1 + Math.sqrt(5)) / 2;

export interface AveragePeak {
  hz: number;
  /** Height above the background, dB. */
  db: number;
  /** At a line the room check found: shown, but never counted as a rhythm. */
  electrical: boolean;
  /** The line from alpha it sits on, in steps (negative is below alpha), or null. */
  line: { kind: 'phi' | 'octave'; steps: number } | null;
}

export interface AverageAlignment {
  /** Peaks sitting on a line. */
  hits: number;
  /** Mean hits when the same number of peaks is placed at random. */
  chance: number;
  /** Share of the random draws with at least as many hits. */
  p: number;
}

/** Stored with the results. */
export interface SessionAverage {
  windows: number;
  /** Seconds of clear signal behind the curve. */
  seconds: number;
  f0: number;
  df: number;
  /** Mean power over the fitted background, dB. 0 is the background. */
  db: number[];
  peaks: AveragePeak[];
  alphaHz: number | null;
  /** Null without an alpha peak and at least one other peak. */
  phi: AverageAlignment | null;
  octave: AverageAlignment | null;
}

const toDb = (x: number): number => 10 * Math.log10(Math.max(1e-3, x));
const round = (x: number, d: number): number => Number(x.toFixed(d));

/** The nearest golden or octave line from `alpha` within tolerance. Nearest wins, so a peak never counts twice. */
export function lineOf(hz: number, alpha: number): AveragePeak['line'] {
  const lr = Math.log(hz / alpha);
  let best: { kind: 'phi' | 'octave'; steps: number; miss: number } | null = null;
  for (const [kind, ratio] of [['phi', PHI], ['octave', 2]] as const) {
    const steps = Math.round(lr / Math.log(ratio));
    if (steps === 0) continue;
    const miss = Math.abs(lr - steps * Math.log(ratio));
    if (miss <= AVERAGE_PARAMS.lineTol && (!best || miss < best.miss)) best = { kind, steps, miss };
  }
  return best && { kind: best.kind, steps: best.steps };
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Both scores for the peaks other than alpha, with chance from peaks placed evenly in log frequency. */
export function alignmentOf(alpha: number, others: readonly number[]): { phi: AverageAlignment; octave: AverageAlignment } {
  const count = (hz: readonly number[]) => {
    let phi = 0;
    let octave = 0;
    for (const f of hz) {
      const l = lineOf(f, alpha);
      if (l?.kind === 'phi') phi++;
      else if (l) octave++;
    }
    return { phi, octave };
  };
  const seen = count(others);
  const P = AVERAGE_PARAMS;
  const rand = rng(P.chanceSeed);
  const span = Math.log(P.hiHz / P.loHz);
  const sum = { phi: 0, octave: 0 };
  const ge = { phi: 0, octave: 0 };
  for (let d = 0; d < P.chanceDraws; d++) {
    const c = count(others.map(() => P.loHz * Math.exp(rand() * span)));
    for (const k of ['phi', 'octave'] as const) {
      sum[k] += c[k];
      if (c[k] >= seen[k]) ge[k]++;
    }
  }
  const out = (k: 'phi' | 'octave') => ({ hits: seen[k], chance: round(sum[k] / P.chanceDraws, 2), p: round(ge[k] / P.chanceDraws, 3) });
  return { phi: out('phi'), octave: out('octave') };
}

export class SpectrumAverager {
  private f0 = 0;
  private df = 0;
  private sum: Float64Array | null = null;
  private sq: Float64Array | null = null;
  private n = 0;
  private windowS = 0;
  private lastT = -Infinity;

  push(f: SlowFrame): void {
    if (f.t - this.lastT < f.window_s) return;
    const sp = f.spectra.find((s) => s.site === 'temporal');
    if (!sp || sp.why !== 'ok' || !sp.flat.length || !sp.flat.every(Number.isFinite)) return;
    if (!this.sum || !this.sq) {
      this.f0 = sp.f0;
      this.df = sp.df;
      this.sum = new Float64Array(sp.flat.length);
      this.sq = new Float64Array(sp.flat.length);
    }
    if (sp.flat.length !== this.sum.length || sp.f0 !== this.f0 || sp.df !== this.df) return;
    for (let i = 0; i < sp.flat.length; i++) {
      this.sum[i] += sp.flat[i];
      this.sq[i] += sp.flat[i] ** 2;
    }
    this.n++;
    this.windowS = f.window_s;
    this.lastT = f.t;
  }

  /** The average so far, or null with too little clear signal. `roomHz`: lines the room check found. */
  result(roomHz: readonly number[] = []): SessionAverage | null {
    const P = AVERAGE_PARAMS;
    if (!this.sum || !this.sq || this.n < P.minWindows) return null;
    const n = this.n;
    const i0 = Math.max(0, Math.ceil((P.loHz - this.f0) / this.df - 1e-6));
    const i1 = Math.min(this.sum.length - 1, Math.floor((P.hiHz - this.f0) / this.df + 1e-6));
    const mean: number[] = [];
    const se: number[] = [];
    for (let i = i0; i <= i1; i++) {
      const m = this.sum[i] / n;
      mean.push(m);
      se.push(Math.sqrt(Math.max(0, (this.sq[i] / n - m * m) / (n - 1))));
    }
    const f0 = this.f0 + i0 * this.df;
    const peaks = findPeaks(mean, se).map(({ at, m }): AveragePeak => {
      const hz = f0 + at * this.df;
      return { hz: round(hz, 2), db: round(toDb(m), 1), electrical: roomHz.some((r) => Math.abs(r - hz) <= P.electricalHz), line: null };
    }).filter((p) => !P.headsetHz.some((h) => Math.abs(h - p.hz) <= P.headsetTolHz));
    const rhythms = peaks.filter((p) => !p.electrical);
    const alpha = rhythms.filter((p) => p.hz >= P.alphaLoHz && p.hz <= P.alphaHiHz).sort((a, b) => b.db - a.db)[0] ?? null;
    const others = rhythms.filter((p) => p !== alpha);
    if (alpha) for (const p of others) p.line = lineOf(p.hz, alpha.hz);
    const score = alpha && others.length ? alignmentOf(alpha.hz, others.map((p) => p.hz)) : null;
    return {
      windows: n, seconds: round(n * this.windowS, 0), f0: round(f0, 4), df: this.df, db: mean.map((m) => round(toDb(m), 2)),
      peaks, alphaHz: alpha?.hz ?? null, phi: score?.phi ?? null, octave: score?.octave ?? null,
    };
  }
}

/** Local tops that clear the background and the dip on each side, by `peakZ` standard errors and `peakMinDb`. */
function findPeaks(mean: readonly number[], se: readonly number[]): { at: number; m: number }[] {
  const { peakZ, peakMinDb } = AVERAGE_PARAMS;
  const clears = (i: number, floor: number, floorSe: number) =>
    mean[i] - floor >= peakZ * Math.hypot(se[i], floorSe) && toDb(mean[i]) - toDb(floor) >= peakMinDb;
  const out: { at: number; m: number }[] = [];
  for (let i = 1; i < mean.length - 1; i++) {
    if (!(mean[i] > mean[i - 1] && mean[i] >= mean[i + 1]) || !clears(i, 1, 0)) continue;
    // The lowest point on each side before anything higher.
    const dip = (step: 1 | -1) => {
      let low = i;
      for (let j = i + step; j >= 0 && j < mean.length && mean[j] <= mean[i]; j += step) if (mean[j] < mean[low]) low = j;
      return low;
    };
    const [l, r] = [dip(-1), dip(1)];
    if (!clears(i, mean[l], se[l]) || !clears(i, mean[r], se[r])) continue;
    const den = mean[i - 1] - 2 * mean[i] + mean[i + 1];
    const off = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (mean[i - 1] - mean[i + 1])) / den)) : 0;
    out.push({ at: i + off, m: mean[i] });
  }
  return out;
}

/** Earlier sessions of the same person as one curve, each weighted by its clear seconds. Null when there are none on the same grid. */
export function earlierAverage(now: SessionAverage, earlier: readonly (SessionAverage | null | undefined)[]): { sessions: number; db: number[]; alphaHz: number | null } | null {
  const same = earlier.filter((e): e is SessionAverage => !!e && e.f0 === now.f0 && e.df === now.df && e.db.length === now.db.length);
  if (!same.length) return null;
  const weigh = (xs: readonly SessionAverage[], v: (s: SessionAverage) => number) => {
    const w = xs.reduce((a, s) => a + s.seconds, 0);
    return xs.reduce((a, s) => a + v(s) * s.seconds, 0) / w;
  };
  const alphas = same.filter((s) => s.alphaHz !== null);
  return {
    sessions: same.length,
    db: now.db.map((_, i) => round(toDb(weigh(same, (s) => 10 ** (s.db[i] / 10))), 2)),
    alphaHz: alphas.length ? round(weigh(alphas, (s) => s.alphaHz as number), 2) : null,
  };
}
