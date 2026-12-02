/** Athena in 8-channel mode: the AUX inputs never hold the fit back (P1-1). */
import { describe, expect, it } from 'vitest';
import type { SlowFrame } from '../../engine/frames';
import { slowFrame } from '../../training/test-fixtures';
import { allUsable, fitGood, fitQuality, NO_CONTACT_WATCH, NO_HOLD, stepContactWatch, stepFitHold } from '../state/fit';

function withAux(t: number, auxUsable: boolean): SlowFrame {
  const f = slowFrame(t);
  const aux = ['AUX1', 'AUX2', 'AUX3', 'AUX4'].map((name) => ({ ...f.quality[0], name, usable: auxUsable, why: auxUsable ? 'ok' : 'bad_contact', emg_db: 99 }));
  return { ...f, quality: [...f.quality, ...aux] } as SlowFrame;
}

describe('fit on an 8-channel Athena', () => {
  it('judges TP9, AF7, AF8 and TP10 only', () => {
    const f = withAux(0, false);
    expect(fitQuality(f).map((q) => q.name)).toEqual(['TP9', 'AF7', 'AF8', 'TP10']);
    expect(allUsable(f)).toBe(true);
    expect(fitGood(f, 10)).toBe(true); // AUX muscle level is not checked either
    let h = NO_HOLD;
    for (let t = 0; t <= 10; t += 0.25) h = stepFitHold(h, withAux(t, false), 10);
    expect(h.goodForS).toBe(10);
    let w = NO_CONTACT_WATCH;
    for (let t = 0; t <= 20; t += 0.25) w = stepContactWatch(w, withAux(t, false), 3);
    expect(w.lost).toEqual([]);
  });

  it('a headset reporting none of the four sites still counts every channel', () => {
    const f = slowFrame(0);
    const other = { ...f, quality: f.quality.map((q, i) => ({ ...q, name: `X${i}`, usable: i !== 2 })) } as SlowFrame;
    expect(allUsable(other)).toBe(false);
  });
});
