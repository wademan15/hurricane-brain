/** Types of the mind index and the calibration minute. JSON-safe (stored with sessions and results). */
import type { Measured } from '../engine/frames';
import type { MindParams } from './params';
import type { MindSettings, SessionType } from './settings';

export type MindZone = 'calm' | 'neutral' | 'active';

/** What the calibration minute records a baseline of. */
export type CalMeasure = 'mind' | 'alpha' | 'theta' | 'beta' | 'emg' | 'hr' | 'breath' | 'movement';
export const CAL_MEASURES: CalMeasure[] = ['mind', 'alpha', 'theta', 'beta', 'emg', 'hr', 'breath', 'movement'];

/** A stored Discovery (profile) baseline of one measure, copied into the config at session start. */
export interface ProfileBaselineRef {
  /** The profile field path it came from. */
  field: string;
  mean: number;
  sd: number;
  n: number;
  eyes: 'open' | 'closed' | 'any';
  at: string | null;
}

/** Everything a MindSession needs. Built once at session start and stored in the session spec, so a replay is identical. */
export interface MindConfig {
  version: number;
  params: MindParams;
  sessionType: SessionType;
  calibration: { on: boolean; lengthS: number; differenceSd: number; eyes: 'open' | 'closed' };
  mind: MindSettings;
  /** Discovery baselines by measure (only the ones the profile has). */
  profile: Partial<Record<CalMeasure, ProfileBaselineRef>>;
}

/** Today's baseline of one measure: median and robust scale (1.4826 x MAD) of its per-second values. */
export interface MeasureBaseline {
  median: number;
  scale: number;
  /** Seconds with a value. */
  n: number;
}

export interface MeasureComparison {
  measure: CalMeasure;
  today: MeasureBaseline | null;
  profile: ProfileBaselineRef | null;
  /** (today median - profile mean) / profile SD, or null when either is missing. */
  diffSd: number | null;
  differs: boolean;
  direction: 'higher' | 'lower' | null;
}

export interface CalibrationResult {
  /** done: enough usable seconds; failed: not enough even after extending; off: not run for this session type. */
  status: 'done' | 'failed' | 'off';
  /** Session clock seconds. */
  tStart: number;
  tEnd: number;
  plannedS: number;
  /** Seconds the calibration actually ran (planned plus any extension). */
  usedS: number;
  /** Seconds in which the mind index's raw value was measured. */
  validS: number;
  /** Which baseline the mind index uses: today's calibration, the stored profile, or none (index stays null). */
  baselineSource: 'today' | 'profile' | 'none';
  /** The baseline the mind index is relative to. */
  mind: MeasureBaseline | null;
  today: Partial<Record<CalMeasure, MeasureBaseline>>;
  comparisons: MeasureComparison[];
  /** True when any measure differs from the profile by more than the setting. */
  differs: boolean;
}

export type MindEvent =
  | { t: number; kind: 'calibration_done'; result: CalibrationResult }
  | { t: number; kind: 'zone'; zone: MindZone | null; from: MindZone | null }
  | { t: number; kind: 'recovery' }
  | { t: number; kind: 'reward'; calmForS: number };

export interface ZoneSeconds {
  calm: number;
  neutral: number;
  active: number;
  /** Tracking seconds with no measured index (bad signal, gaps, no baseline). */
  unmeasured: number;
}

export interface MindView {
  phase: 'calibrating' | 'tracking';
  calibration: { plannedS: number; elapsedS: number; leftS: number; extended: boolean; validS: number };
  result: CalibrationResult | null;
  /** Index in calibration-scale units: positive is calmer than the calibration level. */
  index: Measured;
  /** The index mapped to 0..1 (0.5 at the calibration level, 1 calm) for sound and display. */
  calm01: Measured;
  zone: MindZone | null;
  calmForS: number;
  recoveries: number;
  rewards: number;
  zoneS: ZoneSeconds;
  /** Session seconds processed so far. */
  seconds: number;
}

/** Per-session summary, the mind part of the results record. */
export interface MindSummary {
  config: MindConfig;
  calibration: CalibrationResult | null;
  zoneS: ZoneSeconds;
  /** Seconds spent calibrating (not counted in the zones). */
  calibratingS: number;
  recoveries: number;
  rewards: number;
  longestCalmS: number;
  /** Seconds since the session start of each reward and recovery. */
  rewardTimes: number[];
  recoveryTimes: number[];
  /**
   * One character per session second: k calibrating, c calm, n neutral, a active, - not measured.
   * A compact timeline for charts.
   */
  timeline: string;
}
