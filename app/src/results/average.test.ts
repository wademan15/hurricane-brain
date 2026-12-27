import { describe, expect, it } from 'vitest';
import { alignmentOf, earlierAverage, lineOf, SpectrumAverager, type SessionAverage } from './average';
import type { SlowFrame } from '../engine/frames';
import { AverageCard, averageNotes } from '../ui/components/AverageCard';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';

const PHI = (1 + Math.sqrt(5)) / 2;
const DF = 0.25;
/** A window of flat background with a little spread, and a rhythm at each given frequency. */
function frame(t: number, at: number[], over: Partial<{ why: string; height: number }> = {}): SlowFrame {
  const flat = Array.from({ length: 200 }, (_, i) => {
    const hz = i * DF;
    const noise = 0.15 * Math.sin(i * 12.9898 + t * 78.233);
    return 1 + noise + at.reduce((a, f) => a + (over.height ?? 3) * Math.exp(-0.5 * ((hz - f) / 0.5) ** 2), 0);
  });
  return { kind: 'slow', t, window_s: 8, spectra: [{ site: 'temporal', why: over.why ?? 'ok', f0: 0, df: DF, flat, psd: flat }] } as unknown as SlowFrame;
}
const session = (at: number[], n = 20, roomHz: number[] = []): SessionAverage | null => {
  const a = new SpectrumAverager();
  for (let i = 0; i < n * 8 * 4; i++) a.push(frame(i / 4, at));
  return a.result(roomHz);
};

describe('whole-session average', () => {
  it('takes each window once and names only the lasting rhythms', () => {
    const r = session([10, 20])!;
    expect(r.windows).toBe(20);
    expect(r.seconds).toBe(160);
    expect(r.peaks.map((p) => p.hz)).toEqual([expect.closeTo(10, 0), expect.closeTo(20, 0)]);
    expect(r.octave).toMatchObject({ hits: 1 });
    expect(r.phi).toMatchObject({ hits: 0 });
    expect(r.octave!.chance).toBeGreaterThan(0);
  });
  it('is null under about a minute, and finds no rhythm in background alone', () => {
    expect(session([10], 7)).toBeNull();
    const flat = session([])!;
    expect(flat.peaks).toEqual([]);
    expect(flat.phi).toBeNull();
    expect(averageNotes(flat, null)[0]).toContain('No single rhythm');
  });
  it('leaves out windows the engine could not measure', () => {
    const a = new SpectrumAverager();
    for (let i = 0; i < 20; i++) a.push(frame(i * 8, [10], { why: i % 2 ? 'artifact' : 'ok' }));
    expect(a.result()!.windows).toBe(10);
  });
  it('counts one peak for golden or octave, never both', () => {
    expect(lineOf(10 * PHI ** 3, 10)).toEqual({ kind: 'phi', steps: 3 });
    expect(lineOf(40, 10)).toEqual({ kind: 'octave', steps: 2 });
    for (let f = 1; f < 45; f += 0.1) {
      const s = alignmentOf(10, [f]);
      expect(s.phi.hits + s.octave.hits).toBeLessThanOrEqual(1);
    }
  });
  it('shows an electrical line but never counts it', () => {
    const r = session([10, 20], 20, [20])!;
    expect(r.peaks.map((p) => p.electrical)).toEqual([false, true]);
    expect(r.octave).toBeNull();
  });
  it('gives the same answer every time', () => {
    expect(session([9.5, 16, 30])).toEqual(session([9.5, 16, 30]));
  });
  it('weighs earlier sessions by their clear time, and the card shows chance beside both', () => {
    const now = session([10, 20])!;
    const b = earlierAverage(now, [{ ...now, alphaHz: 9, seconds: 100 }, { ...now, alphaHz: 11, seconds: 300 }, null, { ...now, df: 1 }])!;
    expect(b).toMatchObject({ sessions: 2, alphaHz: 10.5 });
    const html = renderToStaticMarkup(createElement(AverageCard, { average: now, before: b }));
    expect(html.match(/chance \d/g)).toHaveLength(2);
    expect(html).toContain('across your 2 earlier sessions');
  });
});
