/**
 * Autonomic state ladder: Settled / Activated / Low, read from heart (and EEG for the low rung).
 *
 * Polyvagal-informed, not a polyvagal measurement. See README.md for what the evidence supports.
 * Rules kept (CLAUDE.md): measured or null (no input, no rung); deterministic (pure state machine
 * fed by frames in order, no clocks, no randomness); gentle (a rung changes only after it has held
 * for `dwellS`, with hysteresis).
 */
import { LADDER_PARAMS, type LadderParams } from './params';
import type { Baseline, LadderInput, LadderReading, Rung } from './types';

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const finite = (x: number | null | undefined): x is number => typeof x === 'number' && Number.isFinite(x);

/** Collects the person's own resting values. Medians, so a few artefacts do not move it. */
export class BaselineTracker {
  private hr: number[] = [];
  private rsa: number[] = [];
  private breath: number[] = [];
  private eeg: number[] = [];
  private firstT: number | null = null;
  private lastT: number | null = null;

  private readonly p: LadderParams;
  constructor(p: LadderParams = LADDER_PARAMS) {
    this.p = p;
  }

  add(x: LadderInput): void {
    if (!finite(x.hrBpm)) return;
    this.firstT ??= x.t;
    this.lastT = x.t;
    this.hr.push(x.hrBpm);
    if (finite(x.lnRsa)) this.rsa.push(x.lnRsa);
    if (finite(x.breathBpm)) this.breath.push(x.breathBpm);
    if (finite(x.thetaAlphaDb)) this.eeg.push(x.thetaAlphaDb);
  }

  /** The baseline once enough clean heart data is in, else null. */
  result(): Baseline | null {
    if (this.firstT === null || this.lastT === null) return null;
    const seconds = this.lastT - this.firstT;
    if (seconds < this.p.baselineS || this.hr.length < this.p.baselineMinSamples) return null;
    const half = this.p.baselineMinSamples / 2;
    return {
      hrBpm: median(this.hr)!,
      lnRsa: this.rsa.length >= half ? median(this.rsa) : null,
      breathBpm: this.breath.length >= half ? median(this.breath) : null,
      thetaAlphaDb: this.eeg.length >= half ? median(this.eeg) : null,
      seconds,
    };
  }
}

export interface Activation {
  score: number;
  /** Fraction of the total input weight that was available (0..1). */
  coverage: number;
  dRsaLn: number | null;
  drowsyRiseDb: number | null;
  used: LadderReading['used'];
}

/** Weighted, normalised deviation from baseline. Positive = more revved up. Null without heart rate. */
export function activation(x: LadderInput, b: Baseline, p: LadderParams = LADDER_PARAMS): Activation | null {
  if (!finite(x.hrBpm)) return null;
  let sum = p.wHr * ((x.hrBpm - b.hrBpm) / b.hrBpm / p.hrUnitFrac);
  let w = p.wHr;
  const used = { hr: true, rsa: false, breath: false, eeg: false };
  let dRsaLn: number | null = null;
  if (finite(x.lnRsa) && finite(b.lnRsa)) {
    dRsaLn = x.lnRsa - b.lnRsa;
    sum += p.wRsa * (-dRsaLn / p.rsaUnitLn);
    w += p.wRsa;
    used.rsa = true;
  }
  if (finite(x.breathBpm) && finite(b.breathBpm) && b.breathBpm > 0) {
    sum += p.wBreath * ((x.breathBpm - b.breathBpm) / b.breathBpm / p.breathUnitFrac);
    w += p.wBreath;
    used.breath = true;
  }
  let drowsyRiseDb: number | null = null;
  if (finite(x.thetaAlphaDb) && finite(b.thetaAlphaDb)) {
    drowsyRiseDb = x.thetaAlphaDb - b.thetaAlphaDb;
    used.eeg = true;
  }
  return { score: sum / w, coverage: w / (p.wHr + p.wRsa + p.wBreath), dRsaLn, drowsyRiseDb, used };
}

/** The rung these inputs point to, given the current rung (hysteresis on leaving 'activated'). */
export function candidateRung(a: Activation, current: Rung, p: LadderParams = LADDER_PARAMS): { rung: Rung; margin: number } {
  const s = a.score;
  if (current === 'activated' ? s > p.activatedExit : s >= p.activatedEnter) {
    return { rung: 'activated', margin: current === 'activated' ? s - p.activatedExit : s - p.activatedEnter };
  }
  // Low and slow: no heart-rate rise, vagal influence down, AND the EEG says drowsy. Heart alone cannot
  // tell deep rest from withdrawal, so without EEG this rung is never entered (research doc, grade C/F).
  if (s < p.lowMaxActivation && a.dRsaLn !== null && a.drowsyRiseDb !== null &&
      a.dRsaLn <= -p.lowRsaDropLn && a.drowsyRiseDb >= p.lowDrowsyRiseDb) {
    const m = Math.min(p.lowMaxActivation - s, -p.lowRsaDropLn - a.dRsaLn + 0.5, a.drowsyRiseDb - p.lowDrowsyRiseDb + 0.5);
    return { rung: 'low', margin: m };
  }
  const exitTo = current === 'activated' ? p.activatedExit : p.activatedEnter;
  return { rung: 'settled', margin: exitTo - s };
}

/**
 * The ladder state machine. Feed it one `LadderInput` per heart frame (about 1 Hz), in time order.
 * A stored baseline can be given; otherwise it learns one from the first `baselineS` of heart data.
 */
export class StateLadder {
  private baselineTracker: BaselineTracker;
  private baseline: Baseline | null;
  private rung: Rung = 'unknown';
  private since: number | null = null;
  private pending: { rung: Rung; since: number } | null = null;
  private lastHeartT: number | null = null;

  constructor(opts: { baseline?: Baseline | null; params?: LadderParams } = {}) {
    this.p = opts.params ?? LADDER_PARAMS;
    this.baseline = opts.baseline ?? null;
    this.baselineTracker = new BaselineTracker(this.p);
  }
  private readonly p: LadderParams;

  getBaseline(): Baseline | null {
    return this.baseline;
  }

  update(x: LadderInput): LadderReading {
    const p = this.p;
    if (finite(x.hrBpm)) this.lastHeartT = x.t;
    if (!this.baseline) {
      this.baselineTracker.add(x);
      this.baseline = this.baselineTracker.result();
    }
    const noHeart = this.lastHeartT === null || x.t - this.lastHeartT > p.unknownAfterS;
    const a = this.baseline ? activation(x, this.baseline, p) : null;
    if (!this.baseline || noHeart || !a) {
      const why: LadderReading['why'] = !this.baseline ? 'no_baseline' : this.lastHeartT === null ? 'no_heart' : 'stale';
      if (noHeart || !this.baseline) this.switchTo('unknown', x.t);
      // A single missing sample inside the freshness window keeps the rung but reports no confidence.
      return this.reading(x.t, 0, null, why, { hr: false, rsa: false, breath: false, eeg: false });
    }
    const c = candidateRung(a, this.rung, p);
    if (this.rung === 'unknown') {
      this.switchTo(c.rung, x.t);
    } else if (c.rung === this.rung) {
      this.pending = null;
    } else if (!this.pending || this.pending.rung !== c.rung) {
      this.pending = { rung: c.rung, since: x.t };
    } else if (x.t - this.pending.since >= p.dwellS) {
      this.switchTo(c.rung, this.pending.since);
    }
    const sameAsShown = c.rung === this.rung;
    const conf = sameAsShown ? clamp01(c.margin / 0.5) * a.coverage : 0;
    return this.reading(x.t, conf, a.score, 'ok', a.used);
  }

  private switchTo(r: Rung, t: number) {
    if (r !== this.rung) {
      this.rung = r;
      this.since = t;
    }
    this.pending = null;
  }

  private reading(t: number, confidence: number, act: number | null, why: LadderReading['why'], used: LadderReading['used']): LadderReading {
    return {
      t,
      rung: this.rung,
      confidence: this.rung === 'unknown' ? 0 : confidence,
      forS: this.since === null ? 0 : t - this.since,
      activation: act,
      why: this.rung === 'unknown' ? (why === 'ok' ? 'no_baseline' : why) : 'ok',
      used,
    };
  }
}
