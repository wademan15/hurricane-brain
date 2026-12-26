/**
 * The input API of the headset feedback sound: what the measures (packages A, B, D) hand to
 * `AudioEngine.setFeedback(inputs)`.
 *
 * Measured or null: every field is nullable (or may be left out, which means null). A null input
 * fades its layer out over the declared `feedback.layerFadeS`. Nothing sounds without a
 * measurement behind it, except the labelled breath guide, previews and an explicitly played anchor.
 *
 * Call setFeedback whenever any value changes (about once per second is plenty). If it is not
 * called for `feedback.watchdogS` (3 s), every measured feedback layer fades out.
 */

export type MindZone = 'calm' | 'neutral' | 'active';

export type FeedbackEventKind = 'calm' | 'still' | 'heart' | 'breath' | 'focus';

/** A reward or recovery event. `t` is on the session clock (seconds), like frame times. */
export interface FeedbackEvent {
  kind: FeedbackEventKind;
  t: number;
}

export interface SleepFeedback {
  /** true once sleep onset is detected, false when the person is awake, null when unknown. */
  asleep: boolean | null;
  /** Progress of the smart wake-up window, 0..1 (0 = nothing yet, 1 = fully risen). null = no wake rise. */
  wakeRise: number | null;
}

export interface FeedbackInputs {
  /** Session time these inputs refer to, seconds. Used to skip stale reward and recovery events. */
  t?: number | null;
  /** Mind index 0..1, 1 = calm (package B). */
  mindIndex?: number | null;
  /** Mind zone with hysteresis (package B). Used when mindIndex is null. */
  mindZone?: MindZone | null;
  /** Body stillness 0..1, 1 = still (package A). Used (as 1 - stillness) when movement is null. */
  stillness?: number | null;
  /** Movement level 0..1 (package A). */
  movement?: number | null;
  /** Heart rate, bpm. Shown in the trace; sets the length of beat-locked chirps. */
  heartBpm?: number | null;
  /** Heart rate minus the calibration minute's heart rate, bpm. Drives the heart-mode soundscape. */
  heartRelative?: number | null;
  /**
   * true while measured beats are arriving in HeartFrames (handleFrame). The heart feedback layer
   * plays on exactly those beats (same timing path as the heartbeat pulse: Beat.t + heartLatencyS).
   * null or false: the beat-locked layer fades out.
   */
  heartBeats?: boolean | null;
  /** How closely measured breath follows the pacer, 0..1 (package A). */
  breathHarmony?: number | null;
  /** Reward events. May be cumulative: each (kind, t) plays once; older or repeated ones are ignored. */
  rewards?: FeedbackEvent[] | null;
  /** Recovery events (active back to calm, moving back to still). Same rules as rewards. */
  recoveries?: FeedbackEvent[] | null;
  /**
   * A training program's reward level 0..1 (the runner's smoothed reward.level), every frame. In
   * 'program' mode it drives the soundscape: the reward thins and settles it, so the person hears
   * their target directly. Null outside programs.
   */
  programReward?: number | null;
  /** true while the program's gate holds the reward (artifact, motion, no data): the soundscape fades out. */
  programGated?: boolean | null;
  /** How well the session meets its own goal, 0..1 (session-goal.ts). Drives the session's own recorded voice. Null: silent. */
  goal?: number | null;
  /** Sleep state from the sleep module (package D). */
  sleep?: SleepFeedback | null;
}

/** All inputs null: every feedback layer fades out. */
export const NULL_FEEDBACK: Readonly<FeedbackInputs> = Object.freeze({});

/**
 * What the feedback binder sends to the worklet core: inputs already mapped by the mode
 * (README "Feedback modes") and de-duplicated. Every value is measured or null.
 */
export interface FeedbackControl {
  /** Soundscape rendering position 0 (calm) .. 1 (active), or null: the soundscape fades out. */
  scape: number | null;
  /** Beat-locked heart layer on (beats come from scheduleBeat). */
  heartLayer: boolean;
  /** Heart rate for chirp length, bpm, or null. */
  heartBpm: number | null;
  /** Body drops density 0..1, or null: the drops fade out. */
  drops: number | null;
  /** Breath harmony 0..1 for the harmony layer, or null: it fades out. */
  harmony: number | null;
  /** Breath mode wants the pacer running (besides breathGuide.enabled). */
  pacer: boolean;
  /** New reward events to play now. */
  rewards: FeedbackEventKind[];
  /** New recovery events to play now. */
  recoveries: FeedbackEventKind[];
  asleep: boolean | null;
  wakeRise: number | null;
}

export const SILENT_FEEDBACK: FeedbackControl = {
  scape: null,
  heartLayer: false,
  heartBpm: null,
  drops: null,
  harmony: null,
  pacer: false,
  rewards: [],
  recoveries: [],
  asleep: null,
  wakeRise: null,
};
