/**
 * The per-session results record. STABLE CONTRACT: other modules (the progress module that owns
 * streaks, goals and milestones) read it from storage (`Storage.listResults`). Changes are
 * additive only; a breaking change bumps `RESULTS_SCHEMA` and adds a migration in `normalizeResults`.
 *
 * Measured or null: every percentage and heart value is null when nothing was measured; never 0
 * in place of "not measured". Percentages are 0..100 of the MEASURED seconds of that part.
 */
import type { DepthResults } from '../depth/session';
import type { SessionAverage } from './average';
import type { CalibrationResult } from '../mind';
import type { SessionType } from '../mind';

export const RESULTS_SCHEMA = 1;

/** "How refreshed do you feel?" after a session: a slider from stressed (0) through neutral (50) to calm (100). */
export interface Reflection {
  /** 0..100, or null when not answered. */
  feeling: number | null;
  /** The band the slider is in: stressed below 34, calm above 66, neutral between. Null when not answered. */
  label: 'stressed' | 'neutral' | 'calm' | null;
  writtenAt: string;
}

export interface MindResults {
  /** Seconds with a zone (calm + neutral + active). */
  measuredS: number;
  calmS: number;
  neutralS: number;
  activeS: number;
  /** Tracking seconds with no measured index. */
  unmeasuredS: number;
  /** Seconds of the calibration minute (not in the zones). */
  calibratingS: number;
  pctCalm: number | null;
  pctNeutral: number | null;
  pctActive: number | null;
  /** Active back to calm. */
  recoveries: number;
  /** Reward events for sustained calm. */
  rewards: number;
  longestCalmS: number;
  /** Seconds from the session start. */
  rewardTimes: number[];
  recoveryTimes: number[];
  /** One character per second: k calibrating, c calm, n neutral, a active, - not measured. */
  timeline: string;
  calibration: CalibrationResult | null;
}

export interface HeartResults {
  /** Seconds with a measured heart rate. */
  measuredS: number;
  avgBpm: number | null;
  highBpm: number | null;
  lowBpm: number | null;
  /** The person's highest and lowest from their EARLIER saved results (null before the first). */
  history: { highBpm: number | null; lowBpm: number | null; sessions: number } | null;
  /** This session set a new personal high or low (false when there is no history to compare). */
  newHigh: boolean;
  newLow: boolean;
  /**
   * Heart rate zones relative to the calibration minute (engine hr_zone), per measured second of
   * this session, with the zone events seen in it. Absent in older records; null when not measured.
   */
  zones?: { measuredS: number; lowS: number; neutralS: number; highS: number; pctLow: number | null; rewards: number; newLows: number; recoveries: number } | null;
}

export interface BodyResults {
  /** Seconds in which stillness was measured. */
  measuredS: number;
  stillS: number;
  pctStill: number | null;
  /** Moving back to still (transitions of `still` from false to true). */
  recoveries: number;
  /** Relaxed, neutral and active seconds relative to the calibration minute (engine body.zone), and its reward events. Absent in older records. */
  zones?: { measuredS: number; relaxedS: number; neutralS: number; activeS: number; pctRelaxed: number | null; rewards: number } | null;
}

/** Athena optics focus ("mental strength"). */
export interface FocusResults {
  /** Seconds with a measured focus level. */
  measuredS: number;
  /** The engine's session score out of 100 at the end (mean level since the baseline, during effort). */
  score: number | null;
  meanLevel: number | null;
  peakLevel: number | null;
  boosts: number;
  recoveries: number;
}

/** Blood oxygen from the headset's red and infrared light, per measured second. */
export interface Spo2Results {
  measuredS: number;
  minPct: number | null;
  maxPct: number | null;
  meanPct: number | null;
}

export interface BreathResults {
  /** Seconds with a measured breath harmony (pacer on). */
  measuredS: number;
  /** Mean harmony 0..1. */
  mean: number | null;
  /** Muse-style bands: low < 0.5, medium 0.5..0.9, high >= 0.9. */
  lowS: number;
  mediumS: number;
  highS: number;
  pctLow: number | null;
  pctMedium: number | null;
  pctHigh: number | null;
}

/** From the cascade events already logged for the session. */
export interface AlignmentResults {
  phiS: number;
  octaveS: number;
  bothS: number;
  events: number;
  maxPhiSteps: number;
  maxOctaveSteps: number;
}

/** The totals the progress module reads (streaks, goals, milestones are built there, not here). */
export interface ProgressTotals {
  minutes: number;
  /** Mind recoveries plus body recoveries. */
  recoveries: number;
  rewards: number;
  pctCalm: number | null;
  pctStill: number | null;
  /** Mean breath harmony 0..1. */
  harmony: number | null;
  pctHarmonyHigh: number | null;
  /** Additive: Athena focus score out of 100, or null. */
  focusScore?: number | null;
}

export interface SessionResults {
  schema: number;
  sessionId: string;
  profileId: string;
  startedAt: string;
  endedAt: string | null;
  kind: 'program' | 'free';
  programId: string | null;
  programName: string;
  sessionType: SessionType;
  completed: boolean;
  /** Session clock seconds from start to end. */
  durationS: number;
  mind: MindResults | null;
  heart: HeartResults | null;
  body: BodyResults | null;
  breath: BreathResults | null;
  alignment: AlignmentResults | null;
  reflection: Reflection | null;
  totals: ProgressTotals;
  /** Additive: Athena focus and blood oxygen (absent in older records). */
  focus?: FocusResults | null;
  spo2?: Spo2Results | null;
  /** Additive: depth readings (absent in older records). */
  depth?: DepthResults | null;
  /** Additive: a training session's target state and how long it was held (absent in older records). */
  target?: TargetResults | null;
  /** Additive: the whole-session average spectrum (absent in older records, null with under about a minute of clear signal). */
  average?: SessionAverage | null;
  /** Additive: the same person's earlier averages as one curve, fixed when the session was saved. */
  averageBefore?: { sessions: number; db: number[]; alphaHz: number | null } | null;
}

/** A training session's target (ui/session/target.ts): seconds held, longest hold, seconds measurable. */
export interface TargetResults {
  state: string;
  heldS: number;
  longestS: number;
  measuredS: number;
  /** Longest unbroken hold for this state across earlier saved sessions of the same profile. */
  previousBestLongestS?: number | null;
  /** True when this session beat a prior non-zero unbroken hold record (>= 5 s). */
  newLongestBest?: boolean;
}
