/**
 * Results per mode from headset frames, the live headset readouts and the stream fields.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildSessionResults, ResultsCollector, type SessionResults } from '../../results';
import { encodeHeart } from '../../stream/protocol';
import { LiveHeadset } from '../components/LiveHeadset';
import { headsetReadouts } from '../components/headsetReadouts';
import { SessionResultsView } from '../components/ResultsView';
import { heartFrame } from '../../training/test-fixtures';
import { headsetHeart } from './headsetFrames';

const meta = (sessionType: SessionResults['sessionType'], tEnd: number) => ({
  sessionId: 's', profileId: 'p', startedAt: '2026-11-28T10:00:00.000Z', endedAt: null, kind: 'free' as const, programId: null, programName: 'x',
  sessionType, completed: true, tStart: 0, tEnd,
});

describe('results from headset frames', () => {
  it('heart zones, body zones and rewards, focus score and blood oxygen range', () => {
    const c = new ResultsCollector(0);
    for (let t = 0; t < 20; t++) {
      c.push(headsetHeart(t + 0.5, {
        hr: 60 + (t % 3), hrZone: t < 10 ? 'low' : 'high', hrEvents: t === 4 ? [{ t: 4, kind: 'new_low' }] : t === 15 ? [{ t: 15, kind: 'recovery' }] : [],
        bodyEvents: t === 8 ? [{ t: 8, kind: 'reward' }] : [], still: t % 2 === 0,
        focus: 40 + t, focusScore: 60, focusEvents: t === 12 ? [{ t: 12, kind: 'boost' }] : [], spo2: t < 5 ? null : 95 + (t % 3),
      }));
    }
    const r = buildSessionResults({ meta: meta('focus', 20), mind: null, collector: c });
    expect(r.heart?.zones).toMatchObject({ measuredS: 20, lowS: 10, highS: 10, pctLow: 50, newLows: 1, recoveries: 1 });
    expect(r.body?.pctStill).toBe(50);
    expect(r.body?.zones?.rewards).toBe(1);
    expect(r.focus).toMatchObject({ measuredS: 20, score: 60, peakLevel: 59, boosts: 1 });
    expect(r.spo2).toMatchObject({ measuredS: 15, minPct: 95, maxPct: 97 });
    expect(r.totals.focusScore).toBe(60);
    const html = renderToStaticMarkup(<SessionResultsView results={r} />);
    expect(html).toContain('data-lead="focus"');
    expect(html).toContain('60 of 100');
    expect(html).toContain('95 to 97%');
    expect(html).toContain('Below your calibration level');
  });
  it('a session without optics has no focus or oxygen part (null, not zero)', () => {
    const c = new ResultsCollector(0);
    for (let t = 0; t < 5; t++) c.push(heartFrame(t + 0.5));
    const r = buildSessionResults({ meta: meta('heart', 5), mind: null, collector: c });
    expect(r.focus).toBeNull();
    expect(r.spo2).toBeNull();
    expect(r.heart?.zones).toBeNull();
    const html = renderToStaticMarkup(<SessionResultsView results={r} />);
    expect(html).toContain('data-lead="heart"');
    expect(html).not.toContain('Blood oxygen');
  });
  it('breath sessions show harmony bands, and leave the section off when nothing was measured', () => {
    const c = new ResultsCollector(0);
    for (let t = 0; t < 10; t++) c.push(headsetHeart(t + 0.5, { harmony: t < 5 ? 0.95 : 0.3 }));
    const r = buildSessionResults({ meta: meta('breath', 10), mind: null, collector: c });
    expect(r.breath).toMatchObject({ pctHigh: 50, pctLow: 50 });
    expect(renderToStaticMarkup(<SessionResultsView results={r} />)).toContain('Average harmony');
    const empty = buildSessionResults({ meta: meta('breath', 10), mind: null, collector: new ResultsCollector(0) });
    expect(renderToStaticMarkup(<SessionResultsView results={empty} />)).not.toContain('Breath harmony');
  });
});

describe('live headset readouts', () => {
  it('shows each measured value and a dash for null, never a held number', () => {
    const items = headsetReadouts(headsetHeart(10, { hr: null, ppgQuality: 0.2, stillness: 0.9, breathBpm: 6.2, harmony: 0.93, position: null, focus: 71, spo2: 97 }), 'breath');
    const by = Object.fromEntries(items.map((i) => [i.key, i]));
    expect(by.heart.value).toBeNull();
    expect(by.heart.sub).toBe('pulse faint');
    expect(by.stillness.value).toBe('90%');
    expect(by.breath.value).toBe('6.2');
    expect(by.harmony).toMatchObject({ value: '93%', sub: 'high' });
    expect(by.position.value).toBeNull();
    expect(by.focus.value).toBe('71');
    expect(by.oxygen.value).toBe('97%');
    expect(headsetReadouts(null)).toEqual([]);
    const html = renderToStaticMarkup(<LiveHeadset heart={headsetHeart(10, { hr: null })} sessionType="heart" />);
    expect(html).toContain('aria-label="not measured"');
  });
  it('the stillness percent and its word come from the same score (never "100%" over "moving")', () => {
    const h = headsetHeart(10, { stillness: 1, still: false });
    const tile = (zone: 'relaxed' | 'neutral' | 'active' | null, v: number | null) => {
      const f = { ...h, body: { ...h.body!, zone, stillness: v === null ? { v: null, why: 'warming_up' as const } : { v, se: null, why: 'ok' as const } } };
      return headsetReadouts(f).find((i) => i.key === 'stillness')!;
    };
    expect(tile('relaxed', 1)).toMatchObject({ value: '100%', sub: 'still' });
    expect(tile('active', 0.1)).toMatchObject({ value: '10%', sub: 'moving' });
    expect(tile('neutral', 0.5)).toMatchObject({ value: '50%', sub: 'settling' });
    expect(tile(null, null)).toMatchObject({ value: null, sub: null });
  });
  it('a missing oxygen reading is left out rather than shown', () => {
    expect(headsetReadouts(headsetHeart(10, { focus: 50, spo2: null })).some((i) => i.key === 'oxygen')).toBe(false);
  });
});

describe('stream out', () => {
  it('adds the headset block, with reasons for nulls', () => {
    const m = encodeHeart(headsetHeart(3, { stillness: 0.7, harmony: null, focus: 55, spo2: 96, position: 'back' }));
    expect(m.headset).toMatchObject({ body_stillness: 0.7, still: true, harmony: 'not_available', position: 'back', focus_level: 55, spo2_pct: 96 });
    expect(encodeHeart(heartFrame(3)).headset).toBeUndefined();
  });
});

describe('mode availability', async () => {
  const { modeAvailability } = await import('../state/modes');
  const base = { link: { kind: 'live' as const, heartOnly: false }, engine: 'ready' as const, session: null,
    muse: { state: 'streaming' as const, detail: null, attempt: null, retryInMs: null, name: 'Muse', battery: 80 },
    strap: { state: 'none' as const, detail: null, attempt: null, retryInMs: null, name: null, battery: null } };
  it('headset only: everything but Focus on a Muse 2, Focus on an Athena, nothing before connecting', () => {
    const m2 = modeAvailability({ ...base, streams: { eeg: null, ppg: { channels: ['ambient', 'infrared', 'red'], rate_hz: 64 }, motion: { rate_hz: 52 }, chest_strap: null } });
    expect(Object.entries(m2).filter(([, v]) => v === null).map(([k]) => k)).toEqual(['mind', 'heart', 'body', 'breath', 'timer']);
    const ath = modeAvailability({ ...base, streams: { eeg: null, ppg: { channels: ['LO_NIR', 'LO_IR'], rate_hz: 64 }, motion: { rate_hz: 52 }, chest_strap: null } });
    expect(ath.focus).toBeNull();
    const none = modeAvailability({ ...base, link: null, engine: 'none', streams: null, muse: { ...base.muse, state: 'none' } } as never);
    expect(Object.values(none).every((v) => v !== null)).toBe(true);
  });
});
