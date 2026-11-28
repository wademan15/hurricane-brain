import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SLEEP_SETTINGS } from '../../storage/types';
import { analyseFrames } from '../session';
import { NightView, SleepInfo } from '../ui/Sleep';
import { expand, synthFrames, typicalNight } from './synthetic';

// Synthetic nights take a few seconds each to generate.
vi.setConfig({ testTimeout: 60_000 });

const nightOf = (stages: ReturnType<typeof expand>, opt: Parameters<typeof synthFrames>[1] = {}) =>
  analyseFrames(synthFrames(stages, opt), { tStart: 0, startedAt: '2026-11-28T22:00:00', settings: DEFAULT_SLEEP_SETTINGS }, stages.length * 30);

/** Every "not measured" must carry its reason. */
function bare(html: string): string[] {
  const text = html.replace(/not measured<small>[^<]+<\/small>/g, '').replace(/not measured this night \([^)]+\)/g, '').replace(/<[^>]+>/g, ' ');
  return text.match(/.{0,30}not measured.{0,30}/gi) ?? [];
}

describe('night results screen', () => {
  it('shows the score, its parts, the hypnogram, the numbers and the night signals, with no hedge wording on screen', () => {
    const html = renderToStaticMarkup(<NightView n={nightOf(typicalNight(), { seed: 3 })} showFrontier onBack={() => {}} onDelete={() => {}} />);
    expect(html).toContain('/ 100');
    expect(html).toContain('Duration');
    expect(html).toContain('Hypnogram:');
    expect(html).toContain('Night signals');
    // Owner rule: caveats live in the Info section and the docs, never on the results screens.
    expect(html).not.toMatch(/frontier|estimate|medical|diagnos|exploratory|contested/i);
    expect(html).toContain('Deep sleep points');
    expect(bare(html)).toEqual([]);
  });

  it('a night with no usable signal shows reasons, never zeros, and hides the night signals when off', () => {
    const st = expand([['light', 30]]);
    const html = renderToStaticMarkup(<NightView n={nightOf(st, { badEpochs: new Set(st.map((_, i) => i)), noHeart: true, body: false })} showFrontier={false} onBack={() => {}} onDelete={() => {}} />);
    expect(html).toContain('not enough usable signal');
    expect(html).not.toContain('Night signals');
    expect(html).not.toMatch(/0 \/ 100/);
    expect(bare(html)).toEqual([]);
  });

  it('keeps the method and its limits in the Info section', () => {
    const html = renderToStaticMarkup(<SleepInfo />);
    expect(html).toContain('not a medical sleep test');
    expect(html).toContain('exploratory');
  });
});
