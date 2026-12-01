import { describe, expect, it } from 'vitest';
import { slowFrame } from '../../training/test-fixtures';
import { TRAINING_PARAMS } from '../../training';
import { FIRST_CUE_START, stepFirstCue, strongestPairRatio } from '../state/firstCues';

const p = TRAINING_PARAMS;

describe('first session cues', () => {
  it('a blink on a brow sensor moves Blink on, once the cue has been up a moment', () => {
    expect(stepFirstCue(FIRST_CUE_START(10), slowFrame(10.5, { artifacts: ['blink'] })).cue).toBe('blink');
    const s = stepFirstCue(FIRST_CUE_START(10), slowFrame(10 + p.firstBlinkMinS, { artifacts: ['blink'] }));
    expect(s.cue).toBe('soften');
    expect(s.since).toBe(10 + p.firstBlinkMinS);
  });
  it('without a blink, Blink moves on after its wait on the session clock', () => {
    let s = FIRST_CUE_START(10);
    s = stepFirstCue(s, slowFrame(10 + p.firstBlinkWaitS - 0.5));
    expect(s.cue).toBe('blink');
    s = stepFirstCue(s, slowFrame(10 + p.firstBlinkWaitS));
    expect(s.cue).toBe('soften');
  });
  it('Soften waits for a quiet face, and gives up after its longest wait', () => {
    let s = { cue: 'soften' as const, since: 0, lastMuscleT: null };
    let q = stepFirstCue(s, slowFrame(2, { artifacts: ['muscle'] }));
    expect(q.cue).toBe('soften');
    q = stepFirstCue(q, slowFrame(2 + p.firstSoftenQuietS - 0.5));
    expect(q.cue).toBe('soften');
    q = stepFirstCue(q, slowFrame(2 + p.firstSoftenQuietS));
    expect(q.cue).toBe('eyes');
    let tense = { ...s };
    for (let t = 1; t <= p.firstSoftenMaxS; t++) tense = stepFirstCue(tense, slowFrame(t, { artifacts: ['muscle'] })) as typeof s;
    expect(tense.cue).toBe('eyes');
    expect(s.lastMuscleT).toBeNull(); // the input is not changed
  });
  it('Close your eyes ends on the first alignment state, or after its hold', () => {
    const eyes = { cue: 'eyes' as const, since: 0, lastMuscleT: null };
    const f = slowFrame(3);
    f.states.phi.active = true;
    expect(stepFirstCue(eyes, f).cue).toBe('done');
    expect(stepFirstCue(eyes, slowFrame(p.firstEyesHoldS - 1)).cue).toBe('eyes');
    expect(stepFirstCue(eyes, slowFrame(p.firstEyesHoldS)).cue).toBe('done');
  });
});

describe('the rings follow the two strongest confirmed peaks', () => {
  it('is null with fewer than two, and higher over lower with two', () => {
    expect(strongestPairRatio(slowFrame(1, { alphaTrack: { freq: 10, height: 6 } }).tracks)).toBeNull();
    const r = strongestPairRatio(slowFrame(1, { alphaTrack: { freq: 9.7, height: 6 }, thetaTrack: { freq: 6, height: 4 } }).tracks);
    expect(r).toBeCloseTo(9.7 / 6);
  });
  it('ignores new and fading tracks, and picks the tallest', () => {
    const f = slowFrame(1, { alphaTrack: { freq: 10, height: 6 }, thetaTrack: { freq: 5, height: 4 } });
    f.tracks.push({ ...f.tracks[0], id: 3, freq: { v: 20, why: 'ok' }, height_db: { v: 9, why: 'ok' }, state: 'new' });
    f.tracks.push({ ...f.tracks[0], id: 4, freq: { v: 16.2, why: 'ok' }, height_db: { v: 5, why: 'ok' } });
    expect(strongestPairRatio(f.tracks)).toBeCloseTo(16.2 / 10);
  });
});
