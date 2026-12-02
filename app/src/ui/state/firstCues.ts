/**
 * The cues of the first session: "Blink.", then "Soften your face.", then "Close your eyes.".
 * Each step moves on a measured event or on the session clock, never on a wall-clock timer, so a
 * replay of the same recording walks the same cues (rules 1 and 4).
 */
import type { SlowFrame } from '../../engine/frames';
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
