/**
 * Provisional parameters of the autonomic state ladder (polyvagal-informed).
 *
 * CLAUDE.md rule 9: provisional numbers live in one table. Every number here is a first guess
 * from the research doc ("Polyvagal theory in Cohereah", 2026-11-28) and must be tuned on real
 * recordings. They are recorded with each session that uses the ladder (`LADDER_PARAMS_VERSION`).
 */
export const LADDER_PARAMS_VERSION = 1;

export const LADDER_PARAMS = {
  // --- Baseline (personal, from the first settled minutes of a session or a stored profile)
  /** Seconds of clean heart data needed before a baseline exists. Until then the ladder says 'unknown'. */
  baselineS: 90,
  /** Minimum clean samples (about one per second) inside the baseline window. */
  baselineMinSamples: 45,

  // --- Freshness: inputs older than this are not used (measured or null, never held)
  staleHeartS: 3.0,
  staleEegS: 2.0,

  // --- Activation score: weighted sum of normalised deviations from baseline
  /** Heart rate rise (fraction of baseline) that counts as one unit of activation. */
  hrUnitFrac: 0.1,
  /** Drop in ln RSA (natural-log units) that counts as one unit of activation. */
  rsaUnitLn: 0.7,
  /** Breathing speed-up (fraction of baseline) that counts as one unit. */
  breathUnitFrac: 0.3,
  /** Weights of heart rate, RSA and breathing in the activation score. Missing inputs re-normalise. */
  wHr: 0.45,
  wRsa: 0.4,
  wBreath: 0.15,

  // --- Rungs, with hysteresis: enter above `enter`, leave below `exit`
  activatedEnter: 1.0,
  activatedExit: 0.6,
  /** Low and slow needs: activation below this ... */
  lowMaxActivation: 0.5,
  /** ... AND ln RSA at least this far below baseline (vagal influence fallen without a heart rate rise) ... */
  lowRsaDropLn: 0.5,
  /** ... AND EEG drowsiness: temporal theta minus alpha (dB above background) risen this much over baseline. */
  lowDrowsyRiseDb: 3.0,

  // --- Dwell: a candidate rung must hold this long before the ladder moves (no flicker)
  dwellS: 15,
  /** Unknown is entered after this long without usable heart data. */
  unknownAfterS: 5,

  // --- Recovery log
  /** An activated stretch shorter than this is not logged as an episode. */
  minEpisodeS: 20,

  // --- Kid co-regulation prompts
  /** Minimum seconds between prompts to the adult. */
  promptGapS: 60,
  /** A rung must have held this long before a prompt is offered for it. */
  promptAfterS: 20,
} as const;

export type LadderParams = { -readonly [K in keyof typeof LADDER_PARAMS]: number };
