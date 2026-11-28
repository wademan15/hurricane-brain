/**
 * Interoception trainer: count your heartbeats silently without touching your pulse
 * (Schandry heartbeat counting). The headset's pulse sensor counts the real beats.
 * Accuracy per trial = 1 - |actual - counted| / actual; the score is the mean over valid trials.
 * Evidence: Grade B as a task; its reliability is modest and counting can be helped by knowing
 * your heart rate, so the app reports it as practice, not a fixed trait.
 */
import { HEART_TRAINING_PARAMS as P } from './params';
import { beatsIn, type HeartSample } from './heartLog';

export interface CountTrial {
  id: string;
  tStart: number;
  tEnd: number;
  /** The person's count, or null if skipped. */
  counted: number | null;
}

export interface TrialResult extends CountTrial {
  actual: number | null;
  accuracy: number | null;
  valid: boolean;
  reason: string | null;
}

export interface InteroceptionResult {
  trials: TrialResult[];
  score: number | null;
  text: string;
}

/** Trial lengths in a deterministic order from the seed (Fisher-Yates with a small LCG). */
export function trialOrder(seed: number, lengths: readonly number[] = P.interoTrialsS): number[] {
  const a = lengths.slice();
  let x = (seed >>> 0) || 1;
  for (let i = a.length - 1; i > 0; i--) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    const j = x % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function scoreTrial(trial: CountTrial, samples: readonly HeartSample[]): TrialResult {
  const beats = beatsIn(samples, trial.tStart, trial.tEnd);
  if (trial.counted === null) return { ...trial, actual: beats.length || null, accuracy: null, valid: false, reason: 'no count entered' };
  if (beats.length < 5) return { ...trial, actual: null, accuracy: null, valid: false, reason: 'the pulse sensor did not see enough beats' };
  const flagged = beats.filter((b) => b.flagged).length / beats.length;
  if (flagged > P.interoMaxCorrected) return { ...trial, actual: beats.length, accuracy: null, valid: false, reason: 'too many unclear beats' };
  const actual = beats.length;
  const accuracy = Math.max(0, 1 - Math.abs(actual - trial.counted) / actual);
  return { ...trial, actual, accuracy, valid: true, reason: null };
}

export function scoreInteroception(trials: readonly CountTrial[], samples: readonly HeartSample[]): InteroceptionResult {
  const res = trials.map((t) => scoreTrial(t, samples));
  const ok = res.filter((r) => r.valid && r.accuracy !== null);
  const score = ok.length ? ok.reduce((a, r) => a + r.accuracy!, 0) / ok.length : null;
  const text = score === null ? 'No trial could be scored. Check the headband fit so the pulse sensor sees every beat.'
    : score >= 0.85 ? 'Your count closely matched your heartbeat.'
    : score >= 0.6 ? 'Your count was in the right area. With practice the match usually tightens.'
    : 'Keep practising: rest your attention on your chest or fingertips.';
  return { trials: res, score, text };
}
