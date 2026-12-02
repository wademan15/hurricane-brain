/**
 * The first-contact flow's numbers, in one place. These are pass/fail limits of the owner's
 * first-contact checklist (team/reviews/muse-device-engineer.md), not engine parameters: none of
 * them changes a measurement. Provisional until the first real Muse 2 runs.
 */
export const FC_PARAMS = {
  /** Found: choosing the headset to its first EEG sample. Pass under this, ms. */
  foundPassMs: 5000,
  /** Found: over this the command replies are probably missing ("replies slow"), ms. */
  foundSlowMs: 10000,
  /** On the table: how long the off-head check runs, s. */
  tableS: 15,
  /** On the table: slow frames with measured contact needed before the check can say anything. */
  tableMinFrames: 8,
  /** Put it on: give up waiting for all four sensors after, s. */
  fitTimeoutS: 180,
  /** Lift the left ear pad: wait this long for the left ear to be named, s. */
  earTimeoutS: 12,
  /** The checklist's expectation for naming the left ear, s (shown beside the measured time). */
  earExpectS: 2,
  /** Clench: wait this long for the muscle hint, s. */
  jawTimeoutS: 10,
  /** Clench: seconds of relaxed muscle level before the prompt used as the reference. */
  jawBaselineS: 3,
  /** Clench: the muscle level must rise at least this far above the relaxed reference to pass, dB. */
  jawMinRiseDb: 6,
  /** Blink: how long the blink probe runs, s. */
  blinkS: 15,
  /** Blink: slow frames with a blink flagged at AF7 or AF8 needed to say blinks were seen. */
  blinkMinFrames: 4,
  /** Blink: the most times the fit hold may start again from zero for the step to pass. */
  blinkMaxResets: 1,
  /** Eyes: open, closed, then open again, s. */
  eyesOpenS: 20,
  eyesClosedS: 30,
  eyesReopenS: 15,
  /** Eyes: alpha above background must change by at least this between phases, dB. */
  alphaChangeDb: 1,
  /**
   * Eyes: and by at least this many standard errors of the difference. The standard error comes
   * from each phase's own frames (their spread, or the engine's per-frame error if larger), over
   * the phase's independent windows: overlapping slow windows are not independent samples.
   */
  eyesMinZ: 2,
  /** Eyes: the alpha-over-time plot keeps this many seconds of frames. */
  eyesPlotS: 90,
  /** Eyes: slow frames needed in the settled part of each phase. */
  eyesMinFrames: 4,
  /** Heart: counting window, s, and the largest difference that passes, bpm. */
  heartS: 30,
  heartToleranceBpm: 5,
  /** Heart: the first tap on the stepper (with nothing typed) starts here; limits of the stepper, bpm. */
  heartStepStartBpm: 60,
  heartMinBpm: 20,
  heartMaxBpm: 240,
  /** Drop: give up waiting for the headset to come back after, s. */
  dropTimeoutS: 120,
} as const;
