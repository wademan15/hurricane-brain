import { describe, expect, it } from 'vitest';
import type { MindView } from '../../mind';
import type { RunnerOutput } from '../../training/runner';
import { openingNow, secondsToFeedback, type OpeningInput } from '../session/opening';

const mind = (phase: MindView['phase'], leftS: number) => ({ phase, calibration: { plannedS: 60, elapsedS: 60 - leftS, leftS, extended: false, validS: 0 } }) as MindView;
const base: OpeningInput = { type: 'heart', heard: true, wasSettled: false, goal: null, inputs: { heartRelative: null }, mind: mind('calibrating', 43), out: null, blocks: null, voiced: true };
const at = (o: Partial<OpeningInput>) => openingNow({ ...base, ...o });
const blocks = [{ durationS: 30, feedback: false }, { durationS: 60, feedback: false }, { durationS: 120, feedback: true }, { durationS: 20, feedback: false }];
const out = (blockIndex: number, blockRemainingS: number, raw = 0) => ({ blockIndex, blockRemainingS, reward: { raw } }) as unknown as RunnerOutput;

describe('the opening line of a session with its own goal', () => {
  it('says what it waits for, then when sound can start, then how close the goal is', () => {
    expect(at({ heard: false }).line).toBe('Waiting for a signal');
    expect(at({})).toEqual({ heard: true, settled: false, leftS: 43, word: null, line: 'Learning your resting heart. Sound can start in 43 s' });
    const live = at({ goal: 0.5, inputs: { heartRelative: -3.2 }, mind: mind('tracking', 0) });
    expect(live).toMatchObject({ settled: true, word: 'Heart rate', line: '3 bpm below your start' });
    expect(at({ wasSettled: true, mind: mind('tracking', 0) })).toMatchObject({ word: 'No reading', line: 'Not measured right now' });
  });
  it('an older reference does not count while a new one is being taken', () => {
    expect(at({ goal: 0.4, inputs: { heartRelative: -2 } }).settled).toBe(false);
  });
  it('focus is live as soon as its own reference is, even inside the calibration minute', () => {
    expect(at({ type: 'focus' }).line).toBe('Learning your starting point. Sound can start within 43 s');
    expect(at({ type: 'focus', goal: 0.3 })).toMatchObject({ settled: true, word: 'Above start', line: null });
  });
  it('promises no sound when the session goal is set to Silence', () => {
    expect(at({ voiced: false }).line).toBe('Learning your resting heart');
  });
  it('body counts down without promising a first sound (its drops already follow movement)', () => {
    expect(at({ type: 'body' }).line).toBe('Learning your stillness, 43 s left');
  });
  it('programs count down to the first trained part and rest between parts', () => {
    expect(secondsToFeedback(out(0, 10), blocks)).toBe(70);
    expect(secondsToFeedback(out(3, 10), blocks)).toBeNull();
    const p = (o: Partial<OpeningInput>) => at({ type: 'program', blocks, ...o });
    expect(p({ out: out(0, 10) }).line).toBe('Learning your starting point. Sound can start in 1:10');
    expect(p({ out: out(2, 100), goal: 0 })).toMatchObject({ settled: true, word: 'Not yet', line: 'Not on target yet' });
    expect(p({ out: out(3, 5), wasSettled: true }).line).toBe('Sound rests until the end');
  });
  it('leaves the target as soon as the reading does, while the sound is still fading', () => {
    const p = (raw: number) => at({ type: 'program', blocks, goal: 0.4, out: out(2, 100, raw) }).word;
    expect(p(0.3)).toBe('On target');
    expect(p(0)).toBe('Not yet');
  });
  it('says when gamma adds to a program, and only while it does', () => {
    const p = (reward: number, feedback = true) => at({ type: 'program', blocks, goal: 0.5, out: { ...out(2, 100, 0.5), feedback, targets: [{ id: 'gamma', bonus: true, reward }] } as unknown as RunnerOutput });
    expect(p(0.4)).toMatchObject({ word: 'On target', line: 'Gamma is joining in' });
    expect(p(0)).toMatchObject({ word: 'On target', line: null });
    expect(p(0.4, false)).toMatchObject({ word: 'On target', line: null });
  });
  it('leaves free play, training and breath to their own readouts', () => {
    for (const type of ['free', 'breath'] as const) expect(at({ type }).line).toBeNull();
  });
});
