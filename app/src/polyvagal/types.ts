/** Rungs of the autonomic state ladder. Names shown to people come from `labels.ts`. */
export type Rung = 'settled' | 'activated' | 'low' | 'unknown';

/** One snapshot of the measured inputs the ladder reads. Every field may be null (not measured now). */
export interface LadderInput {
  /** Session clock, seconds. */
  t: number;
  hrBpm: number | null;
  /** Natural log of RSA power (ms²), or of HF power as a fallback. */
  lnRsa: number | null;
  breathBpm: number | null;
  /** Temporal theta minus alpha, dB above background. Positive and rising = drowsier. */
  thetaAlphaDb: number | null;
}

export interface Baseline {
  hrBpm: number;
  lnRsa: number | null;
  breathBpm: number | null;
  thetaAlphaDb: number | null;
  /** Seconds of data behind it. */
  seconds: number;
}

export interface LadderReading {
  t: number;
  rung: Rung;
  /** 0..1, how clearly the inputs sit inside the rung. 0 when unknown. */
  confidence: number;
  /** Seconds in the current rung. */
  forS: number;
  /** The activation score that drove this, or null. Exposed so the UI can show the reason. */
  activation: number | null;
  /** Why the ladder is unknown, when it is. */
  why: 'ok' | 'no_baseline' | 'no_heart' | 'stale';
  /** Which inputs took part in this reading. */
  used: { hr: boolean; rsa: boolean; breath: boolean; eeg: boolean };
}
