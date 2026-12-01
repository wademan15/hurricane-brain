/**
 * Heart-brain coupling: every provisional number in one table (CLAUDE.md rule 9).
 */

export const COUPLING_PARAMS_VERSION = 1;

export const COUPLING_PARAMS = {
  // ---- cardiac-phase locking of alpha
  /** Alpha band for the envelope, Hz (centre and Q of the band-pass). */
  alphaCentreHz: 10.5,
  alphaQ: 2.1,
  /** Envelope smoothing corner, Hz. */
  envLowpassHz: 4,
  /** Envelope decimated to this rate, Hz. */
  envRateHz: 32,
  /** Analysis window, s. */
  lockWindowS: 90,
  /** Cardiac phase bins. */
  phaseBins: 10,
  /** Beats needed in the window before a value is given. */
  lockMinBeats: 50,
  /** Usable beat-to-beat intervals, s. */
  rrMinS: 0.33,
  rrMaxS: 1.5,
  /** Circularly shifted surrogates for the chance level. */
  lockSurrogates: 80,
  /** Recompute every, s. */
  lockEveryS: 5,
  /** Samples beyond this, µV, are treated as artifact and leave the envelope. */
  artifactUv: 150,

  // ---- heartbeat-evoked response (live)
  hepWindowS: 150,
  hepEveryS: 15,

  // ---- states
  /** A relation counts as coupled below this surrogate p. */
  maxP: 0.05,
  /** Held this long before it turns on, s. */
  enterS: 8,
  /** Off after failing this long, s. */
  exitS: 5,

  // ---- sound
  /** Sonified rhythms are folded by octaves into this band, Hz. */
  foldLoHz: 110,
  foldHiHz: 440,
  /** Smoothing of each voice's level, s (setTargetAtTime). */
  voiceTauS: 2.5,
  /** Level of one voice at full coupling, linear. */
  voiceLevel: 0.05,
  /** Low-pass on the coupling sound, Hz. */
  lowpassHz: 1400,
  /** Root of the relation partials under the cascade, Hz (low E); each partial is doubled an octave up for small speakers. */
  underRootHz: 82.41,
  /** Share of the coupling chord sent into the shared room. */
  spaceSend: 0.35,
} as const;
