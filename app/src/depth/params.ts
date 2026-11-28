/**
 * Provisional parameters of the depth readings (CLAUDE.md rule 9: one table). The engine's
 * own depth numbers (window, surrogates, coupling threshold) are `depth_*` in
 * crates/hb-engine/src/params.rs. None of these has met a real recording yet.
 */
export const DEPTH_PARAMS_VERSION = 1;

export const DEPTH_PARAMS = {
  /** Seconds at the start of a session that set "where you began". */
  baselineS: 60,
  /** Measured seconds the start needs before comparisons are made. */
  baselineMinN: 20,
  /** Floor on the start's robust scale (1.4826 x MAD), per measure, in its own unit. */
  minScale: { lzc: 0.01, mse_ci: 0.05, hfd: 0.01, aperiodic: 0.05 },
  /** Declared smoothing of every reading, exponential time constant, s (spec rule 2.8). */
  tauS: 5,
  /** |z| from the start at which a reading is said to have moved. */
  movedZ: 1,
  /** Long-range correlation (DFA exponent) bands: below `edgeLow` free-running, at or above `edgeHigh` poised. */
  edgeLow: 0.55,
  edgeHigh: 0.65,
  /** Seconds of clean alpha the edge reading needs (mirrors the engine's depth_dfa_min_s). */
  edgeNeedS: 120,
} as const;

export type DepthParams = typeof DEPTH_PARAMS;
