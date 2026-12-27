import { describe, expect, it } from 'vitest';
import { BrainAgeReader, rangeOf, shownAge } from '..';
import reference from './reference.json';

const CH = ['TP9', 'AF7', 'AF8', 'TP10'];
const total = reference.samples[0].length;

/** Interleaved samples from..to, in the order of `names` (an extra channel reads 999). */
function chunk(from: number, to: number, names = CH): Float32Array {
  const out = new Float32Array((to - from) * names.length);
  for (let i = from; i < to; i++) names.forEach((n, c) => { out[(i - from) * names.length + c] = CH.includes(n) ? reference.samples[CH.indexOf(n)][i] : 999; });
  return out;
}

describe('brain age', () => {
  it('reads what the training script reads', () => {
    const r = new BrainAgeReader();
    for (let i = 0; i < total; i += 12) r.push(i, chunk(i, Math.min(total, i + 12)), CH, 256);
    expect(r.clean / 9).toBeCloseTo(reference.clean, 6);
    expect(r.result(1)!.age).toBeCloseTo(reference.age, 2);
    expect(r.seconds).toBeCloseTo(total / 256, 6);
  });

  it('finds the four sensors by name, whatever else the headset sends', () => {
    const names = ['AUX1', 'TP10', 'AF7', 'TP9', 'AF8'];
    const r = new BrainAgeReader();
    r.push(0, chunk(0, total, names), names, 256);
    expect(r.result(1)!.age).toBeCloseTo(reference.age, 2);
  });

  it('gives nothing without enough clean time, contact or signal', () => {
    const r = new BrainAgeReader();
    r.push(0, chunk(0, total), CH, 256);
    expect(r.result()).toBeNull();
    const off = new BrainAgeReader();
    off.push(0, chunk(0, total), CH, 256, false);
    expect(off.result(1)).toBeNull();
    const flat = new BrainAgeReader();
    flat.push(0, new Float32Array(4 * 2048), CH, 256);
    expect(flat.result(1)).toBeNull();
  });

  it('never builds a window across a dropout', () => {
    const r = new BrainAgeReader();
    r.push(0, chunk(0, 1000), CH, 256);
    r.push(1100, chunk(1100, 2000), CH, 256);
    expect(r.clean).toBe(0);
  });

  it('shows the average of the last five, inside its range', () => {
    expect(shownAge([])).toBeNull();
    const e = [90, 40, 42, 44, 46, 48].map((age, i) => ({ day: `2027-01-0${i + 1}`, at: '', age }));
    const s = shownAge(e)!;
    expect(s.age).toBeCloseTo(44, 9);
    expect(s.of).toBe(5);
    for (const a of [20, 45, 70]) {
      const g = rangeOf(a);
      expect(g.low).toBeLessThanOrEqual(a);
      expect(g.high).toBeGreaterThan(a);
    }
  });
});
