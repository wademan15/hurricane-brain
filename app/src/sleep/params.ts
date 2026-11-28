/**
 * Sleep parameter table. Every number here is PROVISIONAL: chosen from textbook sleep physiology
 * and the planted synthetic nights in `test/`, never tuned on a real overnight Muse recording
 * (none exists yet). They live here and nowhere else (CLAUDE.md rule 9). The table id is stored
 * with every night so a night can be re-staged later with a better table.
 *
 * Units: dB are 10 log10 of power ratios. "rel" features are dB above the night reference
 * (a low percentile of the night's valid epochs so far, see README "References").
 */
export const SLEEP_PARAMS_ID = 'sleep-params-1';

export const SLEEP_PARAMS = {
  /** Epoch length, seconds (AASM). */
  epoch_s: 30,

  // ---- band edges for epoch features, Hz (integrated from the engine's measured spectrum) ----
  bands: {
    sw: [0.5, 2] as [number, number], // slow waves
    delta: [0.5, 4] as [number, number],
    theta: [4, 8] as [number, number],
    alpha: [8, 12] as [number, number],
    sigma: [12, 15] as [number, number], // spindles
    beta: [16, 30] as [number, number],
    gamma: [30, 45] as [number, number], // frontier only (muscle-prone)
  },

  // ---- epoch validity ----
  /** Fraction of the epoch's slow frames that must carry a usable spectrum. */
  min_valid_fraction: 0.5,
  /** Epochs needed before the night reference is trusted; earlier epochs use what there is. */
  ref_min_epochs: 4,
  /** Percentile of valid epochs used as the night reference for each "rel" feature. */
  ref_percentile: 0.15,

  // ---- per-frame detectors ----
  /** Sigma above the fitted background, dB, at which a slow frame counts as spindle-like. */
  spindle_db: 2.0,
  /** Slow-wave power rise over the epoch's median, dB, for a K-complex-like transient. */
  kc_rise_db: 4.0,
  /** A transient longer than slow window + this many seconds is a sustained change, not a K-complex. */
  kc_extra_s: 2.0,
  /** Theta above background, dB, at which a frame counts toward a theta burst (Frontier). */
  theta_burst_db: 3.0,

  // ---- stage evidence ramps: [lo, hi] -> 0..1 ----
  deep_sw_rel: [5, 9] as [number, number],
  light_sw_rel: [1.5, 4.5] as [number, number],
  spindle_frac: [0.05, 0.25] as [number, number],
  kc_count: [1, 3] as [number, number],
  theta_over_alpha_db: [0, 3] as [number, number],
  alpha_over_theta_db: [1, 4] as [number, number],
  beta_rel: [3, 8] as [number, number],
  emg_rel_wake: [3, 8] as [number, number],
  emg_rel_rem_low: [1, 4] as [number, number],
  eye_move_frac: [0.03, 0.15] as [number, number],
  rem_sw_low: [3, 7] as [number, number],
  blink_frac: [0.05, 0.2] as [number, number],
  motion_frac: [0.1, 0.4] as [number, number],
  /** 1 - still fraction, mapped to movement evidence. */
  unstill: [0.2, 0.6] as [number, number],
  wake_sw_veto: [6, 10] as [number, number],
  /** Below this best evidence the epoch takes the context stage at low confidence. */
  min_evidence: 0.15,
  /** Confidence given to a context-only decision. */
  context_conf: 0.1,

  // ---- smoothing rules ----
  /** No REM until this much sleep has been scored since onset (seconds). */
  rem_min_sleep_s: 600,
  /** Islands with confidence under this take their neighbours' stage. */
  island_conf: 0.5,
  /** Movement evidence at which an isolated wake epoch is kept as a real arousal. */
  arousal_move: 0.5,
  /** Max confidence of a non-REM epoch that REM continuity may relabel. */
  rem_bridge_conf: 0.6,
  /** Deep directly after wake with confidence under this becomes light. */
  deep_after_wake_conf: 0.5,

  // ---- onset and wake (smart fade) ----
  /** Consecutive sleep epochs (online) before asleep = true. */
  onset_epochs: 4,
  /** Mean confidence those epochs need. */
  onset_conf: 0.25,
  /** Consecutive wake epochs before asleep = false. */
  wake_epochs: 2,
  /** Seconds of continuous body movement (still === false) that wake at once while asleep. */
  move_wake_s: 20,
  /** Unknown epochs a decision is held through before it becomes null (declared hold). */
  null_hold_epochs: 2,

  // ---- night results ----
  /** Persistent sleep for onset latency: first run of this many sleep epochs. */
  persist_epochs: 3,
  /** A wake bout after onset counts as a wake-up when at least this many epochs long. */
  wake_bout_epochs: 2,
  /** Fraction of time in bed that must be staged for a score. */
  score_min_coverage: 0.5,
  /** Least sleep for a score, seconds. */
  score_min_sleep_s: 1800,
  /** Score: deep share of sleep for full marks, and REM share. */
  score_deep_share: 0.2,
  score_rem_share: 0.22,
  /** Score: efficiency mapped [lo, hi] -> 0..1. */
  score_eff: [0.65, 0.95] as [number, number],
  /** Score: wake-ups that take all continuity points. */
  score_wakeups_zero: 5,
  /** HR trend bins, seconds. */
  hr_bin_s: 300,

  // ---- Frontier ----
  /** Lucid-dream window: eye-movement density in a REM epoch. */
  lucid_eye_frac: 0.2,
  /** ...at least this long after sleep onset, seconds. */
  lucid_after_onset_s: 3 * 3600,
  /** ...in a REM run of at least this many epochs. */
  lucid_min_rem_run: 2,
  /** Cycle: a REM period ends a cycle; periods closer than this merge, seconds. */
  cycle_merge_s: 15 * 60,
} as const;

export type SleepParams = typeof SLEEP_PARAMS;
