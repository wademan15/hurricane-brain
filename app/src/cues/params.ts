/**
 * Cue sounds and reminders: every provisional number in one table (CLAUDE.md rule 9).
 *
 * Cues are safety signals for the nervous system: warm, low, slow to arrive, with a voice-like
 * (prosodic) contour, like a calm person saying "mm-hm". The limits below are enforced on every
 * render whatever the person's own settings say: nothing can be made sharp, loud, high or sudden.
 */

export const CUE_PARAMS_VERSION = 1;

export const CUE_LIMITS = {
  /** Shortest fade-in a cue may have, s. Anything faster startles. */
  minOnsetS: 0.35,
  maxOnsetS: 4,
  /** Shortest fade-out, s. A cue never stops abruptly. */
  minReleaseS: 1.2,
  /** Cue body length range (before the release), s. */
  minLengthS: 0.8,
  maxLengthS: 6,
  /** Loudest sample a cue may reach, linear full scale (about -14 dBFS). */
  maxPeak: 0.2,
  /** Highest low-pass corner a cue may use, Hz: nothing bright or piercing. */
  maxLowpassHz: 2200,
  /** Lowest corner used at full warmth, Hz. */
  minLowpassHz: 420,
  /** Fundamental limits, Hz: low and voice-like, never shrill. */
  minRootHz: 110,
  maxRootHz: 440,
  /** No partial of a cue sounds below this, Hz: a low rumble reads as threat, not calm. */
  minPartialHz: 110,
  /** Pitch offset range the person can choose, semitones from the voice's own root. */
  minPitchSt: -12,
  maxPitchSt: 7,
  /** Room: wet level and decay of the built-in stereo room (two decorrelated Schroeder rooms). */
  roomWet: 0.34,
  roomDecay: 0.84,
  /** Room tail after the release, s (faded to exact zero over its last 0.5 s). */
  roomTailS: 1.4,
  /** Loudness target: RMS of the sounding part relative to maxPeak at volume 1. All voices are levelled to it, so every cue sits at the same loudness. */
  targetRmsRel: 0.2,
} as const;

/**
 * Root of every cue, Hz: the same root the session sound stands on for a 10 Hz alpha rhythm (audio/dsp.ts
 * DEFAULT_ROOT_HZ). A cue's notes are always notes of the just major chord on this root, so a cue is in tune
 * with itself and with the session sound. Its harmonics sit in the 400 to 1,200 Hz band where prosody lives
 * and small phone speakers still carry it.
 */
export const CUE_ROOT_HZ = 160;

/** Share of each cue sent into the app's shared room (audio/side-bus), on top of its own small room. */
export const CUE_SPACE_SEND = 0.18;

/** A cue waits at most this long for its recording before it plays its computed voice, ms. */
export const CUE_READ_WAIT_MS = 1500;

/** Spacing between in-session cues, so they never pile up, s. */
export const CUE_SPACING = {
  /** Any two cues. */
  anyS: 8,
  /** The same cue again. */
  sameS: 45,
  /** A marked moment (hands-free) may confirm again sooner. */
  markS: 2,
} as const;

/** Reminder scheduling. */
export const REMINDER_PARAMS = {
  /** Look this many days ahead for the next reminder. */
  horizonDays: 8,
  /** Longest single timer, ms (browsers clamp long timeouts; re-arm after this). */
  maxTimerMs: 6 * 60 * 60 * 1000,
  /** A reminder missed by less than this while the app was asleep still fires on wake, ms. */
  graceMs: 10 * 60 * 1000,
} as const;
