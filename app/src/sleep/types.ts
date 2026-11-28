/**
 * Sleep module types. Everything is measured or null: a null carries a reason.
 */
import type { HeartFrame, Measured, Reason } from '../engine/frames';

export type SleepStage = 'wake' | 'light' | 'deep' | 'rem';
export const SLEEP_STAGES: SleepStage[] = ['wake', 'light', 'deep', 'rem'];

export type PositionLabel = 'upright' | 'back' | 'left' | 'right' | 'front';

/**
 * ASSUMED shapes of the fields package A adds to the heart frame (not yet in frames.ts when this
 * module was written). Read defensively: each may be absent, and a number may come as a plain
 * number or as a `Measured`.
 *
 *   HeartFrame.body?:     { movement: Measured | number | null; still: boolean | null; ... }
 *   HeartFrame.position?: { label: PositionLabel | null; ... }
 *
 * `movement` is the per-second movement level (any monotonic unit; the sleep module only uses it
 * relative to the night). `still` is A's stillness decision with hysteresis and dwell.
 */
/** Body block as read here: package A's `BodyBlock.level` is the movement level; `movement` is accepted too. */
export interface AssumedBodyBlock {
  level?: Measured | number | null;
  movement?: Measured | number | null;
  still?: boolean | null;
}
export interface AssumedPositionBlock {
  label?: PositionLabel | null;
}
export type HeartFrameWithBody = Omit<HeartFrame, 'body' | 'position'> & { body?: AssumedBodyBlock | null; position?: AssumedPositionBlock | null };

/** Spectral features of one site over one epoch: medians over the epoch's usable slow frames. */
export interface SiteEpochFeatures {
  /** Frames with a usable spectrum at this site. */
  n: number;
  /** Band power, dB re 1 µV² (10 log10 of the integrated psd). */
  swDb: number | null;
  deltaDb: number | null;
  thetaDb: number | null;
  alphaDb: number | null;
  sigmaDb: number | null;
  betaDb: number | null;
  gammaDb: number | null;
  /** Mean of 10 log10(flat) across the sigma band: spindle power above background, dB. */
  sigmaAboveBgDb: number | null;
  /** Theta above background, dB (mean of 10 log10 flat over the theta band). */
  thetaAboveBgDb: number | null;
  /** Gamma above background, dB (Frontier only; muscle-prone on dry electrodes). */
  gammaAboveBgDb: number | null;
  /** Fraction of usable frames with sigma above background >= spindle_db. */
  spindleFrac: number | null;
  /** K-complex-like slow transients counted in the epoch (proxy, see README). */
  kcCount: number | null;
  /** Theta bursts: rising crossings of theta_burst_db (Frontier). */
  thetaBursts: number | null;
}

/** Everything the stager needs from one 30 s epoch. Stored per epoch in the night record. */
export interface EpochFeatures {
  i: number;
  /** Session clock seconds. */
  t0: number;
  t1: number;
  nSlow: number;
  nFast: number;
  nHeart: number;
  /** Fraction of slow frames with at least one usable spectrum at the sites we read. */
  validFrac: number;
  frontal: SiteEpochFeatures;
  temporal: SiteEpochFeatures;
  /** Fractions of slow frames whose quality lists the artifact on any channel (frontal pair for eye kinds). */
  eyeMoveFrac: number | null;
  blinkFrac: number | null;
  muscleFrac: number | null;
  motionFrac: number | null;
  /** Fraction of fast frames flagged as artifact. */
  fastArtifactFrac: number | null;
  /** Median over frames of the mean channel emg_db. */
  emgDb: number | null;
  /** Mean clean fraction across channels and frames. */
  cleanFrac: number | null;
  hrBpm: number | null;
  hrMinBpm: number | null;
  rmssdMs: number | null;
  /** Mean movement level from the body block (null when the body block is absent). */
  movement: number | null;
  /** Fraction of body readings with still === true. */
  stillFrac: number | null;
  /** Most frequent position label among readings, or null. */
  position: PositionLabel | null;
  /** Readings that carried a still decision / a position label. */
  nBody: number;
  nPosition: number;
}

/** Per-stage evidence 0..1 and the derived features the rules used. */
export interface StageEvidence {
  wake: number;
  light: number;
  deep: number;
  rem: number;
  /** Movement evidence 0..1 (motion artifacts, unstill body, blinks). */
  move: number;
  /** Derived night-relative features, dB, null when not measured. */
  swRel: number | null;
  betaRel: number | null;
  emgRel: number | null;
  alphaOverThetaDb: number | null;
}

export type StageWhy =
  | 'rules' // decided by the evidence rules
  | 'context' // evidence too weak; took the context stage
  | 'movement_only' // EEG unusable, body movement says wake
  | 'smoothed' // changed by a smoothing rule
  | 'rem_gate'; // REM before enough sleep, relabelled light

export interface StagedEpoch {
  i: number;
  t0: number;
  t1: number;
  /** Null when the epoch could not be staged (no usable EEG and no movement evidence). */
  stage: SleepStage | null;
  /** 0..1. 0 when stage is null. */
  confidence: number;
  why: StageWhy | Reason;
  evidence: StageEvidence | null;
}

/** What the sleep session emits for sound and screen. Changes at most once a second. */
export interface SleepOutput {
  t: number;
  /** Latest online stage and confidence, or null before the first epoch / when unstageable. */
  stage: SleepStage | null;
  confidence: number;
  /** Sleep onset detection for smart fade: null = not known (no usable data). */
  asleep: boolean | null;
  /** 0..1 gentle wake ramp. 0 until the smart wake-up starts. */
  wakeRise: number;
  wakeReason: 'light_sleep' | 'awake' | 'window_end' | null;
  /** Frontier: lucid-dream window cue (detection only; no sound is attached). */
  lucidCue: boolean;
  epochs: number;
}

export interface StageTimes {
  wake: number;
  light: number;
  deep: number;
  rem: number;
  unknown: number;
}

/** A measured result or null with a reason (same convention as the engine's Measured). */
export interface Res {
  v: number | null;
  why: Reason | 'no_body_data' | 'no_heart_data' | 'no_sleep' | 'not_set';
}

export interface PositionRun {
  label: PositionLabel | null;
  t0: number;
  t1: number;
}

export interface HypnagogicResult {
  /** Session seconds of the first epoch whose alpha fell below theta after a wake reference. */
  alphaDropoutT: number | null;
  /** First light epoch. */
  firstLightT: number | null;
  /** Theta bursts counted from alpha dropout to the first light epoch. */
  thetaBursts: number | null;
  durationS: number | null;
}

export interface FrontierResults {
  label: 'night_signals';
  /** Epoch indices flagged as lucid-dream windows. */
  lucidWindows: { t0: number; t1: number }[];
  hypnagogic: HypnagogicResult;
  /** NREM-REM cycles found in the final hypnogram. */
  cycles: { t0: number; t1: number; remS: number; deepS: number }[];
  /** Slow-wave activity per sleep hour (mean swRel of NREM epochs). */
  swaByHour: (number | null)[];
  /** Slope of SWA across hours, dB per hour (negative = sleep pressure released). */
  swaSlopeDbPerH: number | null;
  /** Mean fraction of light-sleep time with spindle-like sigma above background, 0..1 (proxy). */
  spindleDensity: number | null;
}

export interface NightResults {
  timeInBedS: number;
  /** Seconds in staged epochs (not null). */
  stagedS: number;
  coverage: number;
  onsetT: number | null;
  onsetLatencyS: Res;
  timeAsleepS: Res;
  stageS: StageTimes;
  /** Shares of time asleep. */
  stageShare: { light: number | null; deep: number | null; rem: number | null };
  wasoS: Res;
  wakeCount: Res;
  efficiency: Res;
  stillnessPct: Res;
  hrAvg: Res;
  hrLowest: Res;
  hrBelowUsualPct: Res;
  /** The "usual" heart rate used, and where it came from. */
  hrUsual: { bpm: number | null; source: 'profile' | 'pre_sleep_wake' | 'none' };
  hrTrend: { t0: number; t1: number; bpm: number | null }[];
  positions: PositionRun[];
  positionShare: Partial<Record<PositionLabel, number>>;
  deepPoints: Res;
  score: Res;
  scoreParts: { duration: number; efficiency: number; deep: number; rem: number; continuity: number } | null;
  meanConfidence: number | null;
  frontier: FrontierResults;
}
