/**
 * Rule-based sleep staging per 30 s epoch: wake, light, deep, REM, with a confidence.
 *
 * AASM-inspired (the AASM manual scores from central, frontal and occipital EEG, eye leads and a
 * chin EMG; a Muse has frontal AF7/AF8 and ear TP9/TP10 only, so every rule here is a proxy):
 *   deep  : slow-wave (0.5-2 Hz) power well above the night reference
 *   light : moderate slow-wave rise, spindle-like sigma above background, K-complex-like slow
 *           transients, or theta-over-alpha (N1-like) without eye movements
 *   REM   : low slow-wave power, eye movements on the frontal pair, the night's lowest muscle,
 *           no spindles, no alpha dominance
 *   wake  : alpha over theta, raised beta or muscle, movement, blinks; vetoed by slow waves
 * An ESTIMATE, not a medical sleep test. See README for the method, the rules and what is verified.
 *
 * Two passes, both deterministic:
 *  - online (`OnlineStager`): causal. References from epochs so far, only backward-looking rules.
 *    Drives smart fade and smart wake-up.
 *  - final (`stageNight`): whole-night references and two-sided smoothing. Drives the results.
 */
import { SLEEP_PARAMS } from './params';
import type { EpochFeatures, SleepStage, StagedEpoch, StageEvidence } from './types';

const P = SLEEP_PARAMS;

export const ramp = (x: number | null, [lo, hi]: readonly [number, number]): number => {
  if (x === null || !Number.isFinite(x)) return 0;
  if (x <= lo) return 0;
  if (x >= hi) return 1;
  return (x - lo) / (hi - lo);
};
const noisyOr = (...xs: number[]): number => 1 - xs.reduce((a, x) => a * (1 - Math.min(1, Math.max(0, x))), 1);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Night reference levels (dB), a low percentile over valid epochs. */
export interface NightRefs {
  sw: number | null;
  beta: number | null;
  emg: number | null;
  n: number;
}

export function percentile(xs: number[], p: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const k = Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))));
  return s[k];
}

export const swOf = (e: EpochFeatures): number | null => e.frontal.swDb ?? e.temporal.swDb;
export const betaOf = (e: EpochFeatures): number | null => e.temporal.betaDb ?? e.frontal.betaDb;
const alphaOverTheta = (e: EpochFeatures): number | null => {
  const a = e.temporal.alphaDb ?? e.frontal.alphaDb;
  const t = e.temporal.thetaDb ?? e.frontal.thetaDb;
  return a !== null && t !== null ? a - t : null;
};
export const isValid = (e: EpochFeatures): boolean => e.validFrac >= P.min_valid_fraction;

export function nightRefs(epochs: EpochFeatures[]): NightRefs {
  const v = epochs.filter(isValid);
  const col = (f: (e: EpochFeatures) => number | null) => v.map(f).filter((x): x is number => x !== null);
  return { sw: percentile(col(swOf), P.ref_percentile), beta: percentile(col(betaOf), P.ref_percentile), emg: percentile(col((e) => e.emgDb), P.ref_percentile), n: v.length };
}

const rel = (x: number | null, r: number | null) => (x !== null && r !== null ? x - r : null);

/** Stage evidence for one epoch against the given references. Pure. */
export function evidence(e: EpochFeatures, refs: NightRefs): StageEvidence {
  const swRel = rel(swOf(e), refs.sw);
  const betaRel = rel(betaOf(e), refs.beta);
  const emgRel = rel(e.emgDb, refs.emg);
  const aot = alphaOverTheta(e);
  const spindle = Math.max(e.frontal.spindleFrac ?? 0, e.temporal.spindleFrac ?? 0);
  const kc = e.frontal.kcCount ?? e.temporal.kcCount;

  const move = Math.max(
    ramp(e.motionFrac, P.motion_frac),
    e.stillFrac === null ? 0 : ramp(1 - e.stillFrac, P.unstill),
    0.6 * ramp(e.blinkFrac, P.blink_frac),
  );
  const alphaDom = ramp(aot, P.alpha_over_theta_db);
  const thetaDom = ramp(aot === null ? null : -aot, P.theta_over_alpha_db);
  const eyeEv = ramp(e.eyeMoveFrac, P.eye_move_frac);
  const spEv = ramp(spindle, P.spindle_frac);
  const kcEv = 0.7 * ramp(kc, P.kc_count);
  const emgWake = ramp(emgRel, P.emg_rel_wake);
  // Unknown muscle level counts as half-low: it neither supports nor rules out REM.
  const lowEmg = emgRel === null ? 0.5 : 1 - ramp(emgRel, P.emg_rel_rem_low);
  const lowSw = 1 - ramp(swRel, P.rem_sw_low);

  const deep = ramp(swRel, P.deep_sw_rel) * (1 - move);
  // Slow waves past the deep ramp are deep, not light (AASM: N3 whenever slow waves fill the epoch, spindles or not).
  const lightBase = ramp(swRel, P.light_sw_rel);
  const n1 = 0.6 * thetaDom * (1 - eyeEv);
  const light = noisyOr(lightBase, spEv, kcEv, n1) * (1 - deep) * (1 - 0.7 * alphaDom) * (1 - move) * (1 - 0.5 * emgWake);
  const phasicRem = eyeEv * lowEmg * lowSw * (1 - spEv) * (1 - 0.7 * alphaDom);
  const tonicRem = 0.45 * lowEmg * lowSw * (1 - spEv) * (1 - alphaDom) * thetaDom;
  const rem = Math.max(phasicRem, tonicRem) * (1 - move);
  const wake = noisyOr(0.7 * alphaDom, 0.5 * ramp(betaRel, P.beta_rel), 0.7 * emgWake, 0.9 * move, 0.6 * ramp(e.blinkFrac, P.blink_frac)) * (1 - ramp(swRel, P.wake_sw_veto));
  return { wake, light, deep, rem, move, swRel, betaRel, emgRel, alphaOverThetaDb: aot };
}

/** Decide one epoch from its evidence. `context` is the previous decided stage (or null). Pure. */
export function decide(e: EpochFeatures, refs: NightRefs, context: SleepStage | null): StagedEpoch {
  const base = { i: e.i, t0: e.t0, t1: e.t1 };
  if (!isValid(e)) {
    const move = Math.max(ramp(e.motionFrac, P.motion_frac), e.stillFrac === null ? 0 : ramp(1 - e.stillFrac, P.unstill));
    if (move >= 0.5) return { ...base, stage: 'wake', confidence: 0.5 * move, why: 'movement_only', evidence: null };
    return { ...base, stage: null, confidence: 0, why: e.nSlow === 0 ? 'no_data' : 'insufficient_clean', evidence: null };
  }
  const ev = evidence(e, refs);
  const ranked = (['wake', 'light', 'deep', 'rem'] as SleepStage[]).map((s) => [s, ev[s]] as const).sort((a, b) => b[1] - a[1]);
  const [bestS, best] = ranked[0];
  const second = ranked[1][1];
  if (best < P.min_evidence) {
    const s: SleepStage = context && context !== 'wake' ? 'light' : 'wake';
    return { ...base, stage: s, confidence: P.context_conf, why: 'context', evidence: ev };
  }
  const confidence = clamp01(0.5 * best + 0.5 * ((best - second) / Math.max(best, 1e-9)));
  return { ...base, stage: bestS, confidence, why: 'rules', evidence: ev };
}

const isSleep = (s: SleepStage | null): boolean => s === 'light' || s === 'deep' || s === 'rem';

/** Causal stager for live use. Keeps only the epoch features (small) for its references. */
export class OnlineStager {
  private readonly feats: EpochFeatures[] = [];
  private readonly staged: StagedEpoch[] = [];
  private sleepS = 0;

  push(e: EpochFeatures): StagedEpoch {
    this.feats.push(e);
    const refs = nightRefs(this.feats);
    const prev = this.staged.length ? this.staged[this.staged.length - 1] : null;
    const context = [...this.staged].reverse().find((x) => x.stage !== null)?.stage ?? null;
    let s = decide(e, refs, context);
    if (s.stage === 'rem' && this.sleepS < P.rem_min_sleep_s) s = { ...s, stage: 'light', why: 'rem_gate', confidence: Math.min(s.confidence, 0.4) };
    if (s.stage === 'deep' && prev?.stage === 'wake' && s.confidence < P.deep_after_wake_conf) s = { ...s, stage: 'light', why: 'smoothed' };
    if (isSleep(s.stage)) this.sleepS += e.t1 - e.t0;
    this.staged.push(s);
    return s;
  }
  get epochs(): readonly StagedEpoch[] {
    return this.staged;
  }
}

/** Whole-night staging with two-sided smoothing. Pure and deterministic. */
export function stageNight(epochs: EpochFeatures[]): StagedEpoch[] {
  const refs = nightRefs(epochs);
  // Raw decisions, context = previous raw decision.
  const raw: StagedEpoch[] = [];
  let ctx: SleepStage | null = null;
  for (const e of epochs) {
    const s = decide(e, refs, ctx);
    raw.push(s);
    if (s.stage) ctx = s.stage;
  }
  // 1. REM gate and 2. deep directly after wake.
  let out: StagedEpoch[] = [];
  let sleepS = 0;
  for (let i = 0; i < raw.length; i++) {
    let s = raw[i];
    if (s.stage === 'rem' && sleepS < P.rem_min_sleep_s) s = { ...s, stage: 'light', why: 'rem_gate', confidence: Math.min(s.confidence, 0.4) };
    const prev = out[i - 1];
    if (s.stage === 'deep' && prev?.stage === 'wake' && s.confidence < P.deep_after_wake_conf) s = { ...s, stage: 'light', why: 'smoothed' };
    if (isSleep(s.stage)) sleepS += s.t1 - s.t0;
    out.push(s);
  }
  const smoothed = (s: StagedEpoch, stage: SleepStage, nb: StagedEpoch[]): StagedEpoch => ({
    ...s, stage, why: 'smoothed', confidence: Math.min(0.5, nb.reduce((a, x) => a + x.confidence, 0) / Math.max(1, nb.length)),
  });
  // 3. REM continuity: a weak non-REM sleep epoch with REM within 2 epochs on both sides, no movement.
  {
    const src = out;
    out = src.map((s, i) => {
      if (s.stage !== 'light' || s.confidence >= P.rem_bridge_conf || (s.evidence?.move ?? 0) >= 0.3) return s;
      const before = src.slice(Math.max(0, i - 2), i).filter((x) => x.stage === 'rem');
      const after = src.slice(i + 1, i + 3).filter((x) => x.stage === 'rem');
      return before.length && after.length ? smoothed(s, 'rem', [...before, ...after]) : s;
    });
  }
  // 4. Deep continuity: a light epoch between deep epochs with some deep evidence.
  {
    const src = out;
    out = src.map((s, i) => {
      const a = src[i - 1], b = src[i + 1];
      if (s.stage === 'light' && a?.stage === 'deep' && b?.stage === 'deep' && (s.evidence?.deep ?? 0) >= 0.3) return smoothed(s, 'deep', [a, b]);
      return s;
    });
  }
  // 5. Islands: one weak epoch between two epochs of the same other stage takes their stage,
  //    except a wake epoch with real movement (an arousal is kept).
  {
    const src = out;
    out = src.map((s, i) => {
      const a = src[i - 1], b = src[i + 1];
      if (!a || !b || !s.stage || !a.stage || a.stage !== b.stage || a.stage === s.stage) return s;
      if (s.confidence >= P.island_conf) return s;
      if (s.stage === 'wake' && (s.evidence?.move ?? 0) >= P.arousal_move) return s;
      if (a.stage === 'rem' && sleepBefore(src, i) < P.rem_min_sleep_s) return s;
      return smoothed(s, a.stage, [a, b]);
    });
  }
  return out;
}

function sleepBefore(src: StagedEpoch[], i: number): number {
  let s = 0;
  for (let k = 0; k < i; k++) if (isSleep(src[k].stage)) s += src[k].t1 - src[k].t0;
  return s;
}
