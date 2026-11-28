/**
 * Coherence challenge levels 1-4 (HeartMath offers four challenge levels; thresholds here are
 * our own, on the score ln(1 + coherence ratio)). A level is "held" while the score is at or above
 * its threshold. Suggests moving up when a session spent most of its time at the current level.
 */
import { HEART_TRAINING_PARAMS as P } from './params';

export type CoherenceLevel = 1 | 2 | 3 | 4;

export function thresholdFor(level: CoherenceLevel): number {
  return P.coherenceLevelThresholds[level - 1];
}

/** Highest level whose threshold the score reaches, or 0. */
export function levelReached(score: number | null): 0 | CoherenceLevel {
  if (score === null || !Number.isFinite(score)) return 0;
  let l: 0 | CoherenceLevel = 0;
  P.coherenceLevelThresholds.forEach((th, i) => {
    if (score >= th) l = (i + 1) as CoherenceLevel;
  });
  return l;
}

/** Fraction of valid scores at or above the level's threshold. Null when there are none. */
export function timeAtLevel(scores: readonly (number | null)[], level: CoherenceLevel): number | null {
  const ok = scores.filter((s): s is number => s !== null && Number.isFinite(s));
  if (!ok.length) return null;
  return ok.filter((s) => s >= thresholdFor(level)).length / ok.length;
}

/** Move up after two of the last three sessions spent at least 60% of the time at the level. */
export function suggestLevel(current: CoherenceLevel, recentFractions: readonly (number | null)[]): CoherenceLevel {
  const last3 = recentFractions.slice(-3).filter((x): x is number => x !== null);
  if (current < 4 && last3.filter((f) => f >= 0.6).length >= 2) return (current + 1) as CoherenceLevel;
  if (current > 1 && last3.length >= 3 && last3.every((f) => f < 0.15)) return (current - 1) as CoherenceLevel;
  return current;
}

export const LEVEL_WORDS: Record<0 | CoherenceLevel, string> = {
  0: 'Settling',
  1: 'Gathering',
  2: 'Smooth',
  3: 'Steady wave',
  4: 'Deep coherence',
};
