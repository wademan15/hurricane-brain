import { describe, expect, it } from 'vitest';
import type { Frame, HeartFrame } from '../engine/frames';
import { MindSession, mindConfigFor } from '../mind';
import { MemoryBackend, Storage } from '../storage';
import type { CascadeEvent } from '../storage/types';
import { heartFrame, slowFrame } from '../training/test-fixtures';
import { buildSessionResults, makeReflection, ResultsCollector, withHistory, type ResultsMeta, type SessionResults } from './index';

const M = (v: number | null) => (v === null ? { v: null, se: null, why: 'no_data' as const } : { v, se: null, why: 'ok' as const });

/** A heart frame carrying package A's assumed extras. */
function heartWith(t: number, hr: number | null, extras: { still?: boolean | null; harmony?: number | null } = {}): HeartFrame {
  const f = heartFrame(t, { hr }) as unknown as Record<string, unknown>;
  if (extras.still !== undefined) f.body = { movement: M(extras.still ? 0.1 : 2), stillness: M(extras.still ? 0.9 : 0.2), still: extras.still };
  if (extras.harmony !== undefined) f.breath_harmony = M(extras.harmony);
  return f as unknown as HeartFrame;
}

function meta(over: Partial<ResultsMeta> = {}): ResultsMeta {
  return {
    sessionId: 's1', profileId: 'p1', startedAt: '2026-11-28T10:00:00.000Z', endedAt: '2026-11-28T10:02:00.000Z', kind: 'free', programId: null,
    programName: 'Free session', sessionType: 'free', completed: true, tStart: 0, tEnd: 120, ...over,
  };
}

describe('results', () => {
  it('heart high, low and average come from per-second measured values only', () => {
    const c = new ResultsCollector(0);
    for (let s = 0; s < 120; s++) c.push(heartWith(s + 0.5, s < 10 ? null : 60 + (s % 10)));
    const r = buildSessionResults({ meta: meta(), mind: null, collector: c });
    expect(r.heart).toMatchObject({ measuredS: 110, highBpm: 69, lowBpm: 60 });
    expect(r.heart!.avgBpm).toBeCloseTo(64.5, 6);
    expect(r.mind).toBeNull();
    expect(r.body).toBeNull();
    expect(r.breath).toBeNull();
    expect(r.totals).toMatchObject({ minutes: 2, recoveries: 0, rewards: 0, pctCalm: null, pctStill: null, harmony: null });
  });

  it('% still and body recoveries from the assumed body block', () => {
    const c = new ResultsCollector(0);
    // 0-29 still, 30-39 moving, 40-89 still, 90-99 moving, 100-119 not measured
    for (let s = 0; s < 120; s++) c.push(heartWith(s + 0.2, 60, { still: s >= 100 ? null : !((s >= 30 && s < 40) || (s >= 90 && s < 100)) }));
    const r = buildSessionResults({ meta: meta(), mind: null, collector: c });
    expect(r.body).toMatchObject({ measuredS: 100, stillS: 80, pctStill: 80, recoveries: 1 });
    expect(r.totals.pctStill).toBe(80);
  });

  it('breath harmony bands follow the Muse edges', () => {
    const c = new ResultsCollector(0);
    const hs = [0.2, 0.49, 0.5, 0.89, 0.9, 1];
    for (let s = 0; s < 6; s++) c.push(heartWith(s + 0.5, 60, { harmony: hs[s] }));
    const r = buildSessionResults({ meta: meta({ tEnd: 6 }), mind: null, collector: c });
    expect(r.breath).toMatchObject({ measuredS: 6, lowS: 2, mediumS: 2, highS: 2 });
    expect(r.breath!.pctHigh).toBeCloseTo(100 / 3, 6);
  });

  it('mind percentages are of measured seconds, and totals carry rewards and recoveries', () => {
    const s = new MindSession(mindConfigFor({ sessionType: 'free', calibration: { lengthS: 30 } }), 0);
    const frames: Frame[] = [];
    for (let i = 0; i < 100 * 4; i++) {
      const sec = Math.floor(i / 4);
      const alpha = sec < 30 ? Math.sin(sec) * 0.5 : sec < 50 ? -4 : 6;
      frames.push(slowFrame(i * 0.25 + 0.01, { bands: { alpha } }));
    }
    for (const f of frames) s.push(f);
    s.finish(100);
    const r = buildSessionResults({ meta: meta({ tEnd: 100 }), mind: s.summary(), collector: new ResultsCollector(0) });
    const m = r.mind!;
    expect(m.calibratingS).toBe(30);
    expect(m.measuredS).toBe(70);
    expect((m.pctCalm ?? 0) + (m.pctNeutral ?? 0) + (m.pctActive ?? 0)).toBeCloseTo(100, 6);
    expect(m.recoveries).toBe(1);
    expect(r.totals.rewards).toBe(m.rewards);
    expect(r.totals.pctCalm).toBe(m.pctCalm);
  });

  it('alignment totals come from the cascade events', () => {
    const ev: CascadeEvent[] = [
      { kind: 'phi', tStart: 0, tEnd: 10, durationS: 10, parts: [{ target: 'phi', members: [], steps: 2, maxSteps: 3, ratios: [], closeness: { v: 1, why: 'ok' }, chanceA: { v: 0, why: 'ok' }, chanceB: { v: 0, why: 'ok' }, pA: { v: 0, why: 'ok' }, excessA: { v: 0, why: 'ok' }, excessB: { v: 0, why: 'ok' } }] },
      { kind: 'both', tStart: 20, tEnd: 25, durationS: 5, parts: [] },
    ];
    const r = buildSessionResults({ meta: meta(), mind: null, collector: null, cascadeEvents: ev });
    expect(r.alignment).toEqual({ phiS: 10, octaveS: 0, bothS: 5, events: 2, maxPhiSteps: 3, maxOctaveSteps: 0 });
  });

  it('historical heart high and low come from earlier records of the same person', () => {
    const c = new ResultsCollector(0);
    for (let s = 0; s < 10; s++) c.push(heartWith(s + 0.5, 50 + s));
    const r = buildSessionResults({ meta: meta({ tEnd: 10 }), mind: null, collector: c });
    const first = withHistory(r, []);
    expect(first.heart!.history).toEqual({ highBpm: null, lowBpm: null, sessions: 0 });
    expect(first.heart!.newLow).toBe(false);
    const earlier = { ...r, sessionId: 's0', heart: { ...r.heart!, highBpm: 70, lowBpm: 52 } } as SessionResults;
    const other = { ...earlier, sessionId: 'x', profileId: 'p2', heart: { ...r.heart!, highBpm: 200, lowBpm: 30 } } as SessionResults;
    const next = withHistory(r, [earlier, other]);
    expect(next.heart!.history).toEqual({ highBpm: 70, lowBpm: 52, sessions: 1 });
    expect(next.heart!.newLow).toBe(true);
    expect(next.heart!.newHigh).toBe(false);
  });

  it('reflection bands and clamping', () => {
    expect(makeReflection(10, 'x')).toEqual({ feeling: 10, label: 'stressed', writtenAt: 'x' });
    expect(makeReflection(50, 'x').label).toBe('neutral');
    expect(makeReflection(140, 'x')).toMatchObject({ feeling: 100, label: 'calm' });
    expect(makeReflection(null, 'x')).toMatchObject({ feeling: null, label: null });
  });

  it('is saved and listed through storage, with the reflection, and goes with its session', async () => {
    const st = new Storage(new MemoryBackend());
    const r1 = buildSessionResults({ meta: meta(), mind: null, collector: null });
    const r2 = buildSessionResults({ meta: meta({ sessionId: 's2', startedAt: '2026-11-28T11:00:00.000Z' }), mind: null, collector: null });
    await st.saveResults(r1);
    await st.saveResults(r2);
    expect((await st.listResults('p1')).map((r) => r.sessionId)).toEqual(['s2', 's1']);
    expect(await st.listResults('nobody')).toEqual([]);
    const withR = await st.saveReflection('s1', makeReflection(80, '2026-11-28T10:03:00.000Z'));
    expect(withR?.reflection?.label).toBe('calm');
    expect((await st.getResults('s1'))?.reflection?.feeling).toBe(80);
    expect(await st.saveReflection('missing', null)).toBeNull();
    await st.deleteSession('s1');
    expect(await st.getResults('s1')).toBeNull();
  });

  it('old saved settings load with the new blocks filled with defaults', async () => {
    const kv = new MemoryBackend();
    await kv.put('settings', 'app', { version: 1, onboarded: true, fitHoldS: 12, mind: { rewardAfterS: 9 } });
    const s = await new Storage(kv).loadSettings();
    expect(s.fitHoldS).toBe(12);
    expect(s.calibration.lengthS).toBe(60);
    expect(s.calibration.byType.free).toBe(true);
    expect(s.mind).toEqual({ enabled: true, calmThresholdZ: 0.5, rewardAfterS: 9, rewardRepeatS: 10 });
    expect(s.fitCheck).toEqual({ required: false, maxEmgDb: 8, contactLossS: 10, lowBatteryPct: 20 });
  });
});
