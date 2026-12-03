import { describe, expect, it } from 'vitest';
import { slowFrame } from '../../training/test-fixtures';
import { TargetTracker, targetStrength } from '../session/target';
import { trainSessionSpec } from '../session/plan';
import { TRAIN_STATES, trainingAudioPatch } from '../train/states';
import { SOUND_STATE_KEYS } from '../../audio/settings';
import { OFFERED_BAND_PROGRAMS, DELTA_DEEP_REST, GAMMA_CLARITY } from '../../training/programs/bands';

const alphaOn = (t: number) => slowFrame(t, { bands: { alpha: 4, theta: 1, beta: 0 }, alphaTrack: { freq: 10, height: 8 } });
const alphaNoPeak = (t: number) => slowFrame(t, { bands: { alpha: 4, theta: 1, beta: 0 } });

describe('training: one entry per state', () => {
  it('has the eight states, one per state sound', () => {
    expect(TRAIN_STATES.map((s) => s.key).sort()).toEqual([...SOUND_STATE_KEYS].sort());
  });
  it('a training session plays only its target, with a sound until the person chooses one', () => {
    const p = trainingAudioPatch('delta', { delta: { sound: 'none' } });
    expect(p.stateSounds.delta?.sound).toBe('none');
    expect(trainingAudioPatch('delta', {}).stateSounds.delta?.sound).not.toBe('none');
    for (const k of SOUND_STATE_KEYS) if (k !== 'delta') expect(p.stateSounds[k]?.sound).toBe('none');
    expect(trainingAudioPatch('alpha', { alpha: { sound: 'music-flute' } }).stateSounds.alpha?.sound).toBe('music-flute');
  });
  it('the spec carries the target and a bounded length', () => {
    expect(trainSessionSpec({ target: 'theta', durationS: 600 }).train).toEqual({ target: 'theta', durationS: 600 });
    expect(trainSessionSpec({ target: 'theta', durationS: null }).train?.durationS).toBeNull();
  });
  it('delta and gamma trainers are offered', () => {
    expect(OFFERED_BAND_PROGRAMS).toContain(DELTA_DEEP_REST);
    expect(OFFERED_BAND_PROGRAMS).toContain(GAMMA_CLARITY);
  });
});

describe('target hold, measured or null', () => {
  it('no frame is null', () => {
    expect(targetStrength(null, 'alpha')).toBeNull();
  });
  it('band power without a confirmed peak does not count (rule 2)', () => {
    expect(targetStrength(alphaNoPeak(1), 'alpha')).toBe(0);
    expect(targetStrength(alphaOn(1), 'alpha')).toBeGreaterThan(0.12);
  });
  it('sums held time from frame times, deterministically', () => {
    const run = () => {
      const tr = new TargetTracker('alpha', 0);
      for (let t = 0; t <= 10; t++) tr.push(t < 6 ? alphaOn(t) : alphaNoPeak(t));
      return tr.summary();
    };
    const a = run();
    expect(a.heldS).toBe(6);
    expect(a.longestS).toBe(6);
    expect(a.measuredS).toBe(10);
    expect(run()).toEqual(a);
  });
  it('a dropout gap is not counted as held', () => {
    const tr = new TargetTracker('alpha', 0);
    tr.push(alphaOn(0));
    tr.push(alphaOn(10));
    expect(tr.heldS).toBe(0);
  });
});
