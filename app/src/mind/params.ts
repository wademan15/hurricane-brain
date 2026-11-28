/**
 * Provisional parameters of the mind index and the session calibration minute.
 *
 * CLAUDE.md rule 9: provisional numbers live in one table. None of these has been tuned on a
 * real recording; every one should be revisited once real Muse sessions exist (docs/HANDOVER.md).
 * The values in force are copied into every MindConfig, so a stored session says which it used.
 * User-facing choices (calibration length, reward timing, calm threshold) are settings
 * (`./settings.ts`), not entries here.
 */

export const MIND_PARAMS_VERSION = 1;

export const MIND_PARAMS = {
  // --- The raw index, per slow frame: x = alpha - betaWeight * beta - emgWeight * max(0, emg)
  /** Weight of beta power above background (temporal pair), dB per dB. */
  betaWeight: 0.5,
  /** Weight of the muscle level above background (mean of usable channels, positive part), dB per dB. */
  emgWeight: 0.5,
  /** Minimum clean fraction (mean over usable temporal channels) for a frame to count. */
  minCleanFraction: 0.6,

  // --- Per-second aggregation
  /** Valid slow frames needed in one second for that second to carry a value (4 arrive per second). */
  minFramesPerSecond: 2,
  /** Declared smoothing of the per-second index, exponential time constant, s (spec rule 2.8). */
  indexTauS: 3,
  /** A null stretch longer than this forgets the zone history (recoveries need a recent active). */
  gapResetS: 5,

  // --- Baseline scale
  /** Floor on the calibration scale (1.4826 x median absolute deviation), dB. */
  minScaleDb: 0.5,
  /** Floor on a profile baseline SD used for comparison, in its own unit. */
  minProfileSd: 0.25,

  // --- Zones (index in calibration-scale units; calm is positive)
  /** Exit calm when the index falls below enter - this, and the same for active (hysteresis). */
  hysteresisZ: 0.3,
  /** A new zone must hold this long before it is taken, s. */
  zoneDwellS: 2,
  /** A recovery is active -> calm within this many seconds of the last active second. */
  recoveryWindowS: 60,
  /** Span of the index mapped onto the 0..1 level for the sound (level 0.5 at the calibration median). */
  levelSpanZ: 2,

  // --- Calibration minute
  /** Fraction of the calibration seconds that must carry a value. */
  calMinValidFraction: 0.5,
  /** If too few seconds were usable, the calibration runs on by at most this long, s. */
  calMaxExtendS: 60,
} as const;

export type MindParams = typeof MIND_PARAMS;
