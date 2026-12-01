/**
 * The cues of the first session: "Blink.", then "Soften your face.", then "Close your eyes.".
 * Each step moves on a measured event or on the session clock, never on a wall-clock timer, so a
 * replay of the same recording walks the same cues (rules 1 and 4).
 */
import type { SlowFrame, Track } from '../../engine/frames';
import { TRAINING_PARAMS } from '../../training';

export type FirstCue = 'blink' | 'soften' | 'eyes' | 'done';

export interface FirstCueState {
  cue: FirstCue;
  /** Session clock time the current cue began, seconds. */
  since: number;
  /** Session clock time muscle artifacts were last seen (soften cue), seconds. */
  lastMuscleT: number | null;
}

export const FIRST_CUE_START = (t: number): FirstCueState => ({ cue: 'blink', since: t, lastMuscleT: null });

const BROW = new Set(['AF7', 'AF8']);

export function stepFirstCue(prev: FirstCueState, f: SlowFrame, p = TRAINING_PARAMS): FirstCueState {
  const t = f.t;
  const inCue = t - prev.since;
  const anyState = !!f.states?.phi?.active || !!f.states?.octave?.active;
  switch (prev.cue) {
    case 'blink': {
      const blinked = f.quality.some((q) => BROW.has(q.name) && q.artifacts.includes('blink'));
      return (blinked && inCue >= p.firstBlinkMinS) || inCue >= p.firstBlinkWaitS ? { cue: 'soften', since: t, lastMuscleT: null } : prev;
    }
    case 'soften': {
      const tense = f.quality.some((q) => q.artifacts.includes('muscle'));
      const lastMuscleT = tense ? t : prev.lastMuscleT;
      const quietS = t - (lastMuscleT ?? prev.since);
      if (quietS >= p.firstSoftenQuietS || inCue >= p.firstSoftenMaxS) return { cue: 'eyes', since: t, lastMuscleT };
      return lastMuscleT === prev.lastMuscleT ? prev : { ...prev, lastMuscleT };
    }
    case 'eyes':
      return anyState || inCue >= p.firstEyesHoldS ? { cue: 'done', since: t, lastMuscleT: prev.lastMuscleT } : prev;
    default:
      return prev;
  }
}

/**
 * The ratio of the two strongest confirmed peaks (higher over lower frequency), or null when
 * fewer than two are confirmed. Strength is height above the fitted background.
 */
export function strongestPairRatio(tracks: readonly Track[]): number | null {
  const ok = tracks
    .filter((k) => k.state === 'confirmed' && k.freq.v != null && k.freq.v > 0 && k.height_db.v != null)
    .sort((a, b) => (b.height_db.v as number) - (a.height_db.v as number) || a.id - b.id)
    .slice(0, 2);
  if (ok.length < 2) return null;
  const [a, b] = [ok[0].freq.v as number, ok[1].freq.v as number];
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return hi / lo;
}
