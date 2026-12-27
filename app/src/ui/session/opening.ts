/**
 * What a session with its own goal is doing right now, in one line: waiting for a signal, learning
 * the person's own start, or live and how close the goal is.
 *
 * Heart, Mind, Body, Focus and program sessions compare the person with their own start, so they
 * are silent for a minute or more before anything can sound. Said nowhere, that reads as broken.
 * This says it, from measured values and the plan only (rule 1). Two cues in `src/cues` mark the
 * same two moments for closed eyes: `heard` turning true, and `settled` turning true.
 */
import type { FeedbackInputs } from '../../audio/feedback-types';
import type { MindView, SessionType } from '../../mind';
import type { RunnerOutput } from '../../training/runner';

export interface Opening {
  /** The signal this session listens to has been measured since the session began. */
  heard: boolean;
  /** The session's own sound can start: its reference is taken. Stays true once reached. */
  settled: boolean;
  /** Seconds until the sound can start, when the plan or the calibration says; else null. */
  leftS: number | null;
  /** The big word once the session is live, from the same reading as the line; null while it waits, learns or rests. */
  word: string | null;
  line: string | null;
}

export interface OpeningInput {
  type: SessionType;
  heard: boolean;
  /** `settled` of the previous call. */
  wasSettled: boolean;
  /** The goal's strength now (audio/session-goal), null when it is not measured. */
  goal: number | null;
  inputs: Pick<FeedbackInputs, 'heartRelative'>;
  mind: MindView | null;
  /** Programs: the runner's output and the plan's blocks. */
  out: RunnerOutput | null;
  blocks: readonly { durationS: number; feedback: boolean }[] | null;
  /** False when the person set the session goal's sound to Silence. */
  voiced: boolean;
  /** A weather journey is already sounding, so what comes next is the weather answering, not the first sound. */
  weather?: boolean;
}

/** Seconds from now until the next block with feedback: 0 inside one, null when none is left. */
export function secondsToFeedback(out: RunnerOutput | null, blocks: OpeningInput['blocks']): number | null {
  if (!out || !blocks || out.blockIndex === null) return null;
  if (blocks[out.blockIndex]?.feedback) return 0;
  const next = blocks.findIndex((b, i) => i > out.blockIndex! && b.feedback);
  if (next < 0) return null;
  let s = out.blockRemainingS ?? 0;
  for (let i = out.blockIndex + 1; i < next; i++) s += blocks[i].durationS;
  return s;
}

const clock = (s: number): string => (s < 60 ? `${Math.max(1, Math.ceil(s))} s` : `${Math.floor(Math.ceil(s) / 60)}:${String(Math.ceil(s) % 60).padStart(2, '0')}`);

const LEARNING: Partial<Record<SessionType, string>> = {
  heart: 'Learning your resting heart',
  mind: 'Learning your starting point',
  body: 'Learning your stillness',
  focus: 'Learning your starting point',
  program: 'Learning your starting point',
};
/** Once live: the big word when the goal is missing and when it is there, and what the small line adds while it is missing. */
const WAY: Partial<Record<SessionType, { missing: string; there: string; why: string | null }>> = {
  mind: { missing: 'Not yet', there: 'In calm', why: 'Not in calm yet' },
  body: { missing: 'Moving', there: 'Still', why: null },
  focus: { missing: 'Not yet', there: 'Above start', why: 'Not above your start yet' },
  program: { missing: 'Not yet', there: 'On target', why: 'Not on target yet' },
};
const NO_READING = { word: 'No reading', line: 'Not measured right now' };

/** The word and the line come from the same reading, so they cannot disagree. */
function live(i: OpeningInput): { word: string | null; line: string | null } {
  if (i.goal === null) return NO_READING;
  if (i.type === 'heart') {
    const d = i.inputs.heartRelative;
    if (d == null || !Number.isFinite(d)) return NO_READING;
    const n = Math.round(Math.abs(d));
    return { word: 'Heart rate', line: n === 0 ? 'At your starting heart rate' : `${n} bpm ${d < 0 ? 'below' : 'above'} your start` };
  }
  const w = WAY[i.type];
  if (!w) return { word: null, line: null };
  // A program's sound fades out slowly after the target is lost; the word follows the reading itself, not the fade.
  const there = i.type === 'program' && i.out ? i.out.reward.raw > 0 : i.goal > 0;
  if (!there) return { word: w.missing, line: w.why };
  const gamma = i.type === 'program' && i.out?.feedback && i.out.targets.some((t) => t.bonus && t.reward > 0);
  return { word: w.there, line: gamma ? 'Gamma is joining in' : null };
}

const next = (i: OpeningInput): string => (i.weather ? 'The weather can change' : 'Sound can start');

/** The opening state now, or null for sessions that have no goal of their own (free, training, sleep). */
export function openingNow(i: OpeningInput): Opening {
  const base = { heard: i.heard, settled: i.wasSettled, leftS: null, word: null };
  if (i.type === 'timer') return { ...base, line: i.heard ? 'Quiet timer, no feedback sound' : 'Waiting for a signal' };
  const learning = LEARNING[i.type];
  if (!learning) return { ...base, line: null };
  if (!i.heard) return { ...base, line: 'Waiting for a signal' };

  if (i.type === 'program') {
    const left = secondsToFeedback(i.out, i.blocks);
    if (left === 0) return { heard: true, settled: true, leftS: 0, ...live(i) };
    // Between two trained parts the plan rests; before the first it takes the person's own reference.
    const what = i.wasSettled ? (i.weather ? 'No feedback in this part' : 'Sound rests for this part') : learning;
    if (left === null) return { ...base, line: i.weather ? 'No more feedback until the end' : 'Sound rests until the end' };
    const back = i.wasSettled ? `Back in ${clock(left)}` : `${next(i)} in ${clock(left)}`;
    return { ...base, leftS: left, line: i.voiced ? `${what}. ${back}` : what };
  }

  // Focus reads the optics, which can have their own reference before the calibration minute is over.
  const settled = i.wasSettled || (i.goal !== null && (i.type === 'focus' || i.mind?.phase !== 'calibrating'));
  if (settled) return { heard: true, settled, leftS: 0, ...live(i) };
  const left = i.mind?.phase === 'calibrating' ? i.mind.calibration.leftS : null;
  if (!i.voiced) return { ...base, leftS: left, line: learning };
  // A body session already answers movement with water drops while it learns, so it promises no first sound.
  if (i.type === 'body') return { ...base, leftS: left, line: left ? `${learning}, ${clock(left)} left` : learning };
  return { ...base, leftS: left, line: left !== null && left > 0 ? `${learning}. ${next(i)} ${i.type === 'focus' ? 'within' : 'in'} ${clock(left)}` : `${learning}. ${i.weather ? 'The weather follows you next' : 'Your sound comes next'}` };
}
