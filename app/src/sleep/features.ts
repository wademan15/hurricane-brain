/**
 * Per-30 s epoch feature extraction from engine frames.
 *
 * Reads only measured frame fields: the slow frame's spectra (composite 'frontal' and 'temporal'
 * sites), its per-channel quality (artifact kinds, emg_db, clean fraction), the fast frame's
 * artifact flag, and the heart frame's heart rate, RMSSD and (when package A provides them) the
 * body and position blocks. Band powers over the sleep band edges (params.bands) are integrated
 * from the engine's measured spectrum; the sigma band is not one of the engine's named bands,
 * so it has to come from the spectrum (see README, "Fields requested from the engine").
 *
 * Deterministic: no clocks, no randomness; the epoch grid is fixed by the session start time.
 */
import type { FastFrame, Frame, HeartFrame, Measured, SiteSpectrum, SlowFrame } from '../engine/frames';
import { SLEEP_PARAMS } from './params';
import type { AssumedBodyBlock, EpochFeatures, HeartFrameWithBody, PositionLabel, SiteEpochFeatures } from './types';

type Band = [number, number];
const P = SLEEP_PARAMS;

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export function mean(xs: number[]): number | null {
  if (!xs.length) return null;
  let a = 0;
  for (const x of xs) a += x;
  return a / xs.length;
}
const db = (p: number): number | null => (p > 0 && Number.isFinite(p) ? 10 * Math.log10(p) : null);

/** Integrated power over [lo, hi) from a spectrum, µV². Null when the spectrum does not reach the band. */
export function bandPower(s: SiteSpectrum, [lo, hi]: Band): number | null {
  if (!s.psd.length || !(s.df > 0)) return null;
  let sum = 0;
  let n = 0;
  for (let k = 0; k < s.psd.length; k++) {
    const f = s.f0 + k * s.df;
    if (f >= lo && f < hi && Number.isFinite(s.psd[k])) {
      sum += s.psd[k] * s.df;
      n++;
    }
  }
  return n ? sum : null;
}

/** Mean of 10 log10(flat) over [lo, hi): power above the fitted background, dB. */
export function bandAboveBg(s: SiteSpectrum, [lo, hi]: Band): number | null {
  if (!s.flat.length || !(s.df > 0)) return null;
  let sum = 0;
  let n = 0;
  for (let k = 0; k < s.flat.length; k++) {
    const f = s.f0 + k * s.df;
    if (f >= lo && f < hi && s.flat[k] > 0) {
      sum += 10 * Math.log10(s.flat[k]);
      n++;
    }
  }
  return n ? sum / n : null;
}

const okv = (m: Measured | null | undefined): number | null => (m && m.why === 'ok' && m.v !== null && Number.isFinite(m.v) ? m.v : null);
const numOrMeasured = (x: Measured | number | null | undefined): number | null =>
  typeof x === 'number' ? (Number.isFinite(x) ? x : null) : okv(x ?? null);

/** Values of one site in one slow frame. */
interface SiteSample {
  t: number;
  sw: number | null;
  delta: number | null;
  theta: number | null;
  alpha: number | null;
  sigma: number | null;
  beta: number | null;
  gamma: number | null;
  sigmaBg: number | null;
  thetaBg: number | null;
  gammaBg: number | null;
}

function siteSample(f: SlowFrame, site: string): SiteSample | null {
  const s = f.spectra.find((x) => x.site === site);
  if (!s || s.why !== 'ok') return null;
  const b = P.bands;
  let out: SiteSample;
  if (s.psd.length) {
    out = {
      t: f.t,
      sw: db(bandPower(s, b.sw) ?? NaN),
      delta: db(bandPower(s, b.delta) ?? NaN),
      theta: db(bandPower(s, b.theta) ?? NaN),
      alpha: db(bandPower(s, b.alpha) ?? NaN),
      sigma: db(bandPower(s, b.sigma) ?? NaN),
      beta: db(bandPower(s, b.beta) ?? NaN),
      gamma: db(bandPower(s, b.gamma) ?? NaN),
      sigmaBg: bandAboveBg(s, b.sigma),
      thetaBg: bandAboveBg(s, b.theta),
      gammaBg: bandAboveBg(s, b.gamma),
    };
  } else {
    // No spectrum array: fall back to the engine's fixed-edge band totals (no slow-wave or sigma band).
    const bf = s.bands_fixed ?? s.bands;
    const p = (m: Measured) => {
      const v = okv(m);
      return v === null ? null : db(v);
    };
    out = {
      t: f.t, sw: null, delta: p(bf.delta.power), theta: p(bf.theta.power), alpha: p(bf.alpha.power), sigma: null, beta: p(bf.beta.power), gamma: p(bf.gamma.power),
      sigmaBg: null, thetaBg: okv(bf.theta.above_bg_db), gammaBg: okv(bf.gamma.above_bg_db),
    };
  }
  return out.delta === null && out.theta === null && out.alpha === null ? null : out;
}

const isFrontal = (name: string) => /^(AF|FP|Fp|F)/.test(name);

interface SlowSample {
  t: number;
  window: number;
  frontal: SiteSample | null;
  temporal: SiteSample | null;
  eye: boolean;
  blink: boolean;
  muscle: boolean;
  motion: boolean;
  emg: number | null;
  clean: number | null;
}

function slowSample(f: SlowFrame): SlowSample {
  let eye = false, blink = false, muscle = false, motion = false;
  const emgs: number[] = [];
  const cleans: number[] = [];
  for (const q of f.quality) {
    if (isFrontal(q.name)) {
      if (q.artifacts.includes('eye_movement')) eye = true;
      if (q.artifacts.includes('blink')) blink = true;
    }
    if (q.artifacts.includes('muscle')) muscle = true;
    if (q.artifacts.includes('motion')) motion = true;
    if (q.emg_db !== null && Number.isFinite(q.emg_db)) emgs.push(q.emg_db);
    if (Number.isFinite(q.clean_fraction)) cleans.push(q.clean_fraction);
  }
  return { t: f.t, window: f.window_s, frontal: siteSample(f, 'frontal'), temporal: siteSample(f, 'temporal'), eye, blink, muscle, motion, emg: mean(emgs), clean: mean(cleans) };
}

function siteFeatures(samples: (SiteSample | null)[], windowS: number): SiteEpochFeatures {
  const ss = samples.filter((x): x is SiteSample => x !== null);
  const col = (k: keyof SiteSample) => ss.map((x) => x[k]).filter((v): v is number => v !== null);
  const sw = ss.filter((x) => x.sw !== null);
  // K-complex proxy: short runs of slow-wave power well above the epoch's median.
  let kc: number | null = null;
  if (sw.length >= 3) {
    const m = median(sw.map((x) => x.sw as number)) as number;
    const maxDur = windowS + P.kc_extra_s;
    kc = 0;
    let runStart: number | null = null;
    let last = 0;
    const close = () => {
      if (runStart !== null && last - runStart <= maxDur) kc = (kc as number) + 1;
      runStart = null;
    };
    for (const x of sw) {
      if ((x.sw as number) >= m + P.kc_rise_db) {
        if (runStart === null) runStart = x.t;
        last = x.t;
      } else close();
    }
    // A run still open at the epoch end is not counted (it may be a sustained change).
  }
  const sig = ss.filter((x) => x.sigmaBg !== null);
  const th = ss.filter((x) => x.thetaBg !== null);
  let bursts: number | null = null;
  if (th.length) {
    bursts = 0;
    let above = false;
    for (const x of th) {
      const a = (x.thetaBg as number) >= P.theta_burst_db;
      if (a && !above) bursts++;
      above = a;
    }
  }
  return {
    n: ss.length,
    swDb: median(col('sw')),
    deltaDb: median(col('delta')),
    thetaDb: median(col('theta')),
    alphaDb: median(col('alpha')),
    sigmaDb: median(col('sigma')),
    betaDb: median(col('beta')),
    gammaDb: median(col('gamma')),
    sigmaAboveBgDb: median(col('sigmaBg')),
    thetaAboveBgDb: median(col('thetaBg')),
    gammaAboveBgDb: median(col('gammaBg')),
    spindleFrac: sig.length ? sig.filter((x) => (x.sigmaBg as number) >= P.spindle_db).length / sig.length : null,
    kcCount: kc,
    thetaBursts: bursts,
  };
}

interface HeartSample {
  hr: number | null;
  rmssd: number | null;
  movement: number | null;
  still: boolean | null;
  position: PositionLabel | null;
}

export function readBody(h: HeartFrame): { movement: number | null; still: boolean | null; position: PositionLabel | null } {
  const x = h as unknown as HeartFrameWithBody;
  const body: AssumedBodyBlock | null | undefined = x.body;
  const movement = body ? (numOrMeasured(body.level) ?? numOrMeasured(body.movement)) : null;
  const still = body && typeof body.still === 'boolean' ? body.still : null;
  const label = x.position?.label;
  const position = label === 'upright' || label === 'back' || label === 'left' || label === 'right' || label === 'front' ? label : null;
  return { movement, still, position };
}

const frac = (xs: boolean[]): number | null => (xs.length ? xs.filter(Boolean).length / xs.length : null);

/** Build the features of one epoch from the frames that fell inside it. Pure. */
export function epochFeatures(i: number, t0: number, t1: number, slow: SlowFrame[], fast: FastFrame[], heart: HeartFrame[]): EpochFeatures {
  const ss = slow.map(slowSample);
  const windowS = ss.length ? (median(ss.map((s) => s.window)) ?? 8) : 8;
  const valid = ss.filter((s) => s.frontal || s.temporal);
  const hs: HeartSample[] = heart.map((h) => ({ hr: okv(h.hr_bpm), rmssd: okv(h.rmssd_ms), ...readBody(h) }));
  const hr = hs.map((h) => h.hr).filter((v): v is number => v !== null);
  const still = hs.map((h) => h.still).filter((v): v is boolean => v !== null);
  const pos = hs.map((h) => h.position).filter((v): v is PositionLabel => v !== null);
  let position: PositionLabel | null = null;
  if (pos.length) {
    const c = new Map<PositionLabel, number>();
    for (const p of pos) c.set(p, (c.get(p) ?? 0) + 1);
    // Ties go to the label seen first, so the result is deterministic.
    let best = 0;
    for (const p of pos) {
      const n = c.get(p) as number;
      if (n > best) {
        best = n;
        position = p;
      }
    }
  }
  const sample = (k: 'eye' | 'blink' | 'muscle' | 'motion') => (ss.length ? frac(ss.map((s) => s[k])) : null);
  return {
    i, t0, t1,
    nSlow: ss.length, nFast: fast.length, nHeart: heart.length,
    validFrac: ss.length ? valid.length / ss.length : 0,
    frontal: siteFeatures(ss.map((s) => s.frontal), windowS),
    temporal: siteFeatures(ss.map((s) => s.temporal), windowS),
    eyeMoveFrac: sample('eye'),
    blinkFrac: sample('blink'),
    muscleFrac: sample('muscle'),
    motionFrac: sample('motion'),
    fastArtifactFrac: fast.length ? frac(fast.map((f) => f.artifact)) : null,
    emgDb: median(ss.map((s) => s.emg).filter((v): v is number => v !== null)),
    cleanFrac: mean(ss.map((s) => s.clean).filter((v): v is number => v !== null)),
    hrBpm: mean(hr),
    hrMinBpm: hr.length ? Math.min(...hr) : null,
    rmssdMs: median(hs.map((h) => h.rmssd).filter((v): v is number => v !== null)),
    movement: mean(hs.map((h) => h.movement).filter((v): v is number => v !== null)),
    stillFrac: frac(still),
    position,
    nBody: still.length,
    nPosition: pos.length,
  };
}

/**
 * Online epoch accumulator. Push frames in time order; whenever a frame crosses an epoch boundary
 * the finished epoch (and any empty epochs skipped by a gap) is returned. Only the current epoch's
 * frames are held, so memory stays flat over a night.
 */
export class EpochAccumulator {
  private readonly tStart: number;
  private readonly epochS: number;
  private idx = 0;
  private slow: SlowFrame[] = [];
  private fast: FastFrame[] = [];
  private heart: HeartFrame[] = [];
  /** Fast frames are only counted, to keep memory flat: 32 a second would be 960 per epoch. */
  private fastN = 0;
  private fastArt = 0;

  constructor(tStart: number, epochS: number = P.epoch_s) {
    this.tStart = tStart;
    this.epochS = epochS;
  }

  get epochIndex(): number {
    return this.idx;
  }
  epochStart(i = this.idx): number {
    return this.tStart + i * this.epochS;
  }

  push(f: Frame): EpochFeatures[] {
    if (f.t < this.tStart) return [];
    const out: EpochFeatures[] = [];
    while (f.t >= this.epochStart(this.idx + 1)) out.push(this.close());
    if (f.kind === 'slow') this.slow.push(f);
    else if (f.kind === 'fast') {
      this.fastN++;
      if (f.artifact) this.fastArt++;
    } else this.heart.push(f);
    return out;
  }

  /** Close every epoch that ends at or before `t` (end of night). A partial epoch is dropped. */
  flushUntil(t: number): EpochFeatures[] {
    const out: EpochFeatures[] = [];
    while (t >= this.epochStart(this.idx + 1)) out.push(this.close());
    return out;
  }

  private close(): EpochFeatures {
    const i = this.idx;
    const e = epochFeatures(i, this.epochStart(i), this.epochStart(i + 1), this.slow, this.fast, this.heart);
    e.nFast = this.fastN;
    e.fastArtifactFrac = this.fastN ? this.fastArt / this.fastN : null;
    this.slow = [];
    this.fast = [];
    this.heart = [];
    this.fastN = 0;
    this.fastArt = 0;
    this.idx++;
    return e;
  }
}
