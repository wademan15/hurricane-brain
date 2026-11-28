/**
 * Every provisional number of the heart-training layer, in one place (CLAUDE.md rule 9).
 * Recorded with each assessment so results stay reproducible when a number is tuned.
 */
export const HEART_TRAINING_PARAMS_VERSION = 1;

export const HEART_TRAINING_PARAMS = {
  // ---- morning readiness (Elite HRV / HRV4Training style, our own implementation) ----
  /** Readings needed before a readiness score is shown. */
  readinessMinBaselineDays: 3,
  /** Rolling baseline: mean ln RMSSD of this many most recent readings before today. */
  readinessBaselineDays: 7,
  /** Normal range: SD of ln RMSSD over this many most recent readings. */
  readinessRangeDays: 60,
  /** SD floor for the normal range, ln units (stops a tiny SD inflating scores). */
  readinessSdFloor: 0.05,
  /** Score = clamp(round(center + slope x z), 1, 10). */
  readinessCenter: 6.5,
  readinessSlope: 2.5,
  /** z above this is flagged unusually high (can follow heavy fatigue). */
  readinessHighZ: 2.0,
  /** Resting heart rate this many bpm over its 7-day baseline is flagged. */
  readinessHrRiseBpm: 5,
  /** Normal range half-width in SDs (smallest worthwhile change, 0.5 SD). */
  readinessNormalHalfSd: 0.5,
  /** Minimum fraction of the reading's heart frames with a valid ln RMSSD. */
  readinessMinValidFraction: 0.5,

  // ---- vagal brake (Muhtadie et al. 2014 style) ----
  /** Each phase reading uses the 60 s RSA window: rest = window ending at rest end, challenge = window ending this far into the challenge. */
  brakeChallengeReadS: 60,
  /** Recovery reading: window ending this far into recovery (default: its end). */
  brakeRecoveryReadS: 120,
  /** Nearest valid frame must be within this many seconds of the target time. */
  brakeFrameToleranceS: 5,
  /** Breath-rate change between phases above this (breaths/min) is flagged as a confound. */
  brakeBreathConfoundBpm: 3,
  /** Withdrawal smaller than this (ln units) is reported as "little change". */
  brakeMinChangeLn: 0.1,

  // ---- interoception (Schandry heartbeat counting) ----
  /** Counting trial lengths, s (order shuffled by seed). */
  interoTrialsS: [25, 35, 45] as number[],
  /** A trial is invalid when more than this fraction of its beats were corrected. */
  interoMaxCorrected: 0.1,

  // ---- coherence challenge levels (score = ln(1 + ratio)) ----
  /** Score thresholds for challenge levels 1..4 (HeartMath has four challenge levels; numbers are ours). */
  coherenceLevelThresholds: [0.4, 0.69, 1.1, 1.6] as number[],

  // ---- brain-heart coherence state (Frontier) ----
  bhEnterS: 10,
  bhExitDwellS: 5,
  /** Coherence score needed. */
  bhCoherenceMin: 0.69,
  /** Alpha above background (dB, temporal) needed. */
  bhAlphaMinDb: 3,
  /** Coupling p-value needed (surrogate test from the engine). */
  bhCouplingMaxP: 0.05,

  // ---- heart-brain ratio map (Frontier) ----
  /** Relative tolerance for a golden ratio or octave step. */
  ratioTolerance: 0.03,

  // ---- heartbeat-evoked response probe (Frontier) ----
  hepPreS: 0.2,
  hepPostS: 0.6,
  /** Mean amplitude window after the beat, s (200-600 ms limits cardiac field contamination). */
  hepWinS: [0.2, 0.6] as [number, number],
  hepMinBeats: 100,
  hepSurrogates: 200,
  /** PPG pulse arrives this long after the R-wave at the ear (pulse transit), s. Subtracted from PPG beat times. */
  hepPpgDelayS: 0.2,
} as const;

/**
 * The child respiratory band for the vagal (RSA) readout, Hz: roughly 15 to 60 breaths a minute
 * (Bar-Haim 2000, Porges child convention). Passed to the heart engine for child profiles.
 */
export const CHILD_RSA_BAND: Record<string, number> = { 'heart.vagal_lo_hz': 0.24, 'heart.vagal_hi_hz': 1.04 };
