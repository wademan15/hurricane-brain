import { describe, expect, it } from 'vitest';
import { eyeMix } from '../library/eye';
import { eyeShare, leadVoice } from '../library/player';

describe('the calm eye sounds calm', () => {
  it('no eye changes nothing; an open eye leaves one leading voice and quiets the rest', () => {
    expect(eyeShare(0, false, 1)).toBe(1);
    expect(eyeShare(0, true, 0.55)).toBe(0.55);
    expect(eyeShare(1, false, 1)).toBeLessThan(0.5 * eyeShare(1, true, 1));
    for (let e = 0.1; e <= 1; e += 0.1) expect(eyeShare(e, false, 1)).toBeLessThan(eyeShare(e - 0.1, false, 1));
  });
  it('the lead is Harmony, then the goal, then the strongest, and is kept while held', () => {
    const s = (...held: string[]) => ['alpha', 'theta', 'both', 'session', 'preview'].map((key) => ({ key, held: held.includes(key) }));
    const str = (k: string) => (k === 'theta' ? 0.9 : 0.4);
    expect(leadVoice(s('alpha', 'theta'), null, str)).toBe('theta');
    expect(leadVoice(s('alpha', 'theta'), 'alpha', str)).toBe('alpha');
    expect(leadVoice(s('alpha', 'session'), 'alpha', str)).toBe('session');
    expect(leadVoice(s('both', 'session'), null, str)).toBe('both');
    expect(leadVoice(s(), 'alpha', str)).toBeNull();
  });
  it('an eye open on screen hushes the wall but sings nothing without a measured lock', () => {
    expect(eyeMix(1, 0, 0, 0).singGain).toBe(0);
    expect(eyeMix(1, 0, 0, 0).wallGain).toBeLessThan(0.2 * eyeMix(0, 0, 0).wallGain);
    expect(eyeMix(1, 0, 0)).toEqual(eyeMix(1, 0, 0, 1));
  });
});
