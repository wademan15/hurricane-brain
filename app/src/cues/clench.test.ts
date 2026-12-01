import { describe, expect, it } from 'vitest';
import { Rng } from '../audio/dsp';
import { ClenchDetector, type Gesture } from './clench';

/** Four channels of resting EEG (10 Hz plus a little noise) with muscle bursts at the given spans. */
function signal(seconds: number, bursts: [number, number][], seed = 1): Float32Array {
  const fs = 256;
  const rng = new Rng(seed);
  const n = fs * seconds;
  const x = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const burst = bursts.some(([a, b]) => t >= a && t < b);
    for (let c = 0; c < 4; c++) x[i * 4 + c] = 15 * Math.sin(2 * Math.PI * 10 * t + c) + 2 * rng.white() + (burst ? 40 * rng.white() : 0);
  }
  return x;
}

function gestures(x: Float32Array): Gesture[] {
  const d = new ClenchDetector();
  const out: Gesture[] = [];
  const chunk = 12 * 4;
  for (let i = 0; i < x.length; i += chunk) out.push(...d.push(i / 4 / 256, 256, 4, x.subarray(i, i + chunk)));
  return out;
}

describe('jaw clench gestures', () => {
  it('two short clenches make a double', () => {
    expect(gestures(signal(10, [[6, 6.3], [6.7, 7.0]]))).toEqual(['double']);
  });
  it('a long clench makes a hold', () => {
    expect(gestures(signal(10, [[6, 8]]))).toEqual(['hold']);
  });
  it('one short clench, or none, does nothing', () => {
    expect(gestures(signal(10, [[6, 6.3]]))).toEqual([]);
    expect(gestures(signal(10, []))).toEqual([]);
  });
  it('two clenches far apart are not a double', () => {
    expect(gestures(signal(12, [[5, 5.3], [8, 8.3]]))).toEqual([]);
  });
});
