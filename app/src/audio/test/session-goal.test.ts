import { describe, expect, it } from 'vitest';
import { sessionGoal } from '../session-goal.ts';
import { DEFAULT_AUDIO_SETTINGS, mergeSettings } from '../settings.ts';
import { librarySound } from '../library/catalog.ts';

describe('the session goal voice', () => {
  it('is null whenever its own measure is null', () => {
    for (const t of ['mind', 'heart', 'body', 'breath', 'focus', 'program'] as const) expect(sessionGoal(t, {}), t).toBeNull();
    expect(sessionGoal('mind', { mindIndex: 0.9, mindZone: null })).toBeNull();
  });
  it('free, timer and sleep sessions have no goal voice, whatever is measured', () => {
    const all = { mindIndex: 1, mindZone: 'calm' as const, stillness: 1, heartRelative: -9, breathHarmony: 1, programReward: 1 };
    for (const t of ['free', 'timer', 'sleep'] as const) expect(sessionGoal(t, all), t).toBeNull();
  });
  it('follows the measure each session is about, and only that one', () => {
    expect(sessionGoal('mind', { mindIndex: 0.8, mindZone: 'calm' })).toBeCloseTo(0.8, 9);
    expect(sessionGoal('mind', { mindIndex: 0.6, mindZone: 'neutral' })).toBe(0);
    expect(sessionGoal('heart', { heartRelative: -3 })).toBeCloseTo(0.5, 9);
    expect(sessionGoal('heart', { heartRelative: 4 })).toBe(0);
    expect(sessionGoal('body', { stillness: 0.75 })).toBeCloseTo(0.5, 9);
    expect(sessionGoal('body', { stillness: 0.4 })).toBe(0);
    expect(sessionGoal('breath', { breathHarmony: 1 })).toBe(1);
    expect(sessionGoal('focus', { mindIndex: 0.75, mindZone: null })).toBeCloseTo(0.5, 9);
    expect(sessionGoal('program', { programReward: 0.4, programGated: false })).toBeCloseTo(0.4, 9);
    expect(sessionGoal('program', { programReward: 0.4, programGated: true })).toBe(0);
  });
  it('ships with a recorded voice and keeps the person\'s choice', () => {
    expect(librarySound(DEFAULT_AUDIO_SETTINGS.sessionSound.sound)?.category).toBe('music');
    const m = mergeSettings(DEFAULT_AUDIO_SETTINGS, { sessionSound: { sound: 'nature-river' } });
    expect(mergeSettings(m, { sessionSound: { level: 0.4 } }).sessionSound).toEqual({ sound: 'nature-river', level: 0.4, invert: false });
  });
});
