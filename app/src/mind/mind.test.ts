import { describe, expect, it } from 'vitest';
import type { Frame } from '../engine/frames';
import { createRng, heartFrame, slowFrame } from '../training/test-fixtures';
import {
  frameValues, MIND_PARAMS, MindSession, mindConfigFor, normalizeCalibrationSettings, normalizeMindSettings, profileMindBaseline, robustBaseline,
  secondValue, targetZone, type MindConfig, type MindEvent,
} from './index';

const P = MIND_PARAMS;

/** Slow frames at 4 per second from t0, alpha given per second by `alphaAt`. Small deterministic jitter. */
function slowFrames(t0: number, seconds: number, alphaAt: (s: number) => number | null, opts: { beta?: number; emg?: number; seed?: number; usableAt?: (s: number) => boolean } = {}): Frame[] {
  const rng = createRng(opts.seed ?? 1);
  const out: Frame[] = [];
  for (let i = 0; i < seconds * 4; i++) {
    const s = Math.floor(i / 4);
    const a = alphaAt(s);
    const jitter = (rng.next() - 0.5) * 0.4;
    const usable = opts.usableAt ? opts.usableAt(s) : true;
    out.push(slowFrame(t0 + i * 0.25 + 0.01, { bands: a === null ? { alpha: null } : { alpha: a + jitter, beta: opts.beta ?? 0 }, emgDb: opts.emg ?? 0, usable }));
  }
  return out;
}

function cfg(over: Partial<{ on: boolean; lengthS: number; rewardAfterS: number; rewardRepeatS: number; calm: number }> = {}, profile?: MindConfig['profile']): MindConfig {
  const c = mindConfigFor({
    sessionType: 'free',
    calibration: { lengthS: over.lengthS ?? 60, byType: { ...normalizeCalibrationSettings(null).byType, free: over.on ?? true } },
    mind: { rewardAfterS: over.rewardAfterS ?? 5, rewardRepeatS: over.rewardRepeatS ?? 10, calmThresholdZ: over.calm ?? 0.5 },
  });
  return profile ? { ...c, profile } : c;
}

function run(config: MindConfig, frames: Frame[], t0: number, tEnd: number): { s: MindSession; events: MindEvent[] } {
  const s = new MindSession(config, t0);
  const events: MindEvent[] = [];
  for (const f of frames) {
    s.push(f);
    events.push(...s.drainEvents());
  }
  s.finish(tEnd);
  events.push(...s.drainEvents());
  return { s, events };
}

describe('mind index: pure parts', () => {
  it('raw value is alpha minus weighted beta and positive muscle', () => {
    const v = frameValues(slowFrame(1, { bands: { alpha: 4, beta: 2 }, emgDb: 3 }), P);
    expect(v.why).toBe('ok');
    expect(v.x).toBeCloseTo(4 - P.betaWeight * 2 - P.emgWeight * 3, 10);
    const neg = frameValues(slowFrame(1, { bands: { alpha: 4, beta: 2 }, emgDb: -3 }), P);
    expect(neg.x).toBeCloseTo(4 - P.betaWeight * 2, 10);
  });
  it('is null with a reason on bad contact, low clean fraction or a null spectrum', () => {
    expect(frameValues(slowFrame(1, { usable: false }), P)).toMatchObject({ x: null, why: 'bad_contact' });
    expect(frameValues(slowFrame(1, { cleanFraction: 0.3 }), P)).toMatchObject({ x: null, why: 'insufficient_clean' });
    expect(frameValues(slowFrame(1, { bands: { alpha: null } }), P)).toMatchObject({ x: null, why: 'insufficient_clean' });
  });
  it('a second needs enough valid frames', () => {
    const ok = { x: 1, why: 'ok' as const, alpha: 1, theta: 0, beta: 0, emg: 0 };
    const bad = { x: null, why: 'artifact' as const, alpha: null, theta: null, beta: null, emg: null };
    expect(secondValue([ok, ok, bad, bad], P)).toEqual({ x: 1, why: 'ok' });
    expect(secondValue([ok, bad, bad, bad], P)).toEqual({ x: null, why: 'artifact' });
    expect(secondValue([], P)).toEqual({ x: null, why: 'no_data' });
  });
  it('robust baseline ignores outliers', () => {
    const b = robustBaseline([1, 1.1, 0.9, 1, 1.05, 0.95, 50], 0.01)!;
    expect(b.median).toBeCloseTo(1, 5);
    expect(b.scale).toBeLessThan(0.2);
    expect(robustBaseline([], 0.5)).toBeNull();
  });
  it('zones have hysteresis', () => {
    expect(targetZone(0.6, null, 0.5, 0.3)).toBe('calm');
    expect(targetZone(0.3, 'calm', 0.5, 0.3)).toBe('calm');
    expect(targetZone(0.1, 'calm', 0.5, 0.3)).toBe('neutral');
    expect(targetZone(0.3, 'neutral', 0.5, 0.3)).toBe('neutral');
    expect(targetZone(-0.3, 'active', 0.5, 0.3)).toBe('active');
    expect(targetZone(-0.6, 'calm', 0.5, 0.3)).toBe('active');
    // the exit threshold never crosses zero
    expect(targetZone(-0.05, 'calm', 0.2, 0.3)).toBe('neutral');
  });
  it('settings normalize missing and out-of-range values', () => {
    expect(normalizeCalibrationSettings(undefined).lengthS).toBe(60);
    expect(normalizeCalibrationSettings({ lengthS: 500 }).lengthS).toBe(120);
    expect(normalizeCalibrationSettings({ byType: { program: true } as never }).byType.program).toBe(true);
    expect(normalizeMindSettings({ rewardAfterS: 1 }).rewardAfterS).toBe(2);
    expect(normalizeMindSettings(null)).toEqual({ enabled: true, calmThresholdZ: 0.5, rewardAfterS: 5, rewardRepeatS: 10 });
  });
});

describe('MindSession', () => {
  it('calibrates for the set length, then tracks relative to it', () => {
    const t0 = 100;
    // 60 s mind wandering around 2 dB, then 40 s calm (alpha 6), then 30 s active (alpha -2), then 30 s calm.
    const alpha = (s: number) => (s < 60 ? 2 + Math.sin(s) * 0.5 : s < 100 ? 6 : s < 130 ? -2 : 6);
    const { s, events } = run(cfg(), slowFrames(t0, 160, alpha), t0, t0 + 160);
    const sum = s.summary();
    expect(sum.calibration?.status).toBe('done');
    expect(sum.calibration?.baselineSource).toBe('today');
    expect(sum.calibratingS).toBe(60);
    expect(sum.timeline.slice(0, 60)).toBe('k'.repeat(60));
    expect(sum.zoneS.calm).toBeGreaterThan(55);
    expect(sum.zoneS.active).toBeGreaterThan(20);
    expect(sum.recoveries).toBe(1);
    expect(sum.rewards).toBeGreaterThan(4);
    expect(events.filter((e) => e.kind === 'calibration_done')).toHaveLength(1);
    expect(events.find((e) => e.kind === 'calibration_done')!.t).toBe(t0 + 60);
    const total = sum.calibratingS + sum.zoneS.calm + sum.zoneS.neutral + sum.zoneS.active + sum.zoneS.unmeasured;
    expect(total).toBe(160);
    expect(sum.timeline).toHaveLength(160);
  });

  it('gives the first reward after the set seconds of calm and repeats at the set interval', () => {
    const t0 = 0;
    const alpha = (s: number) => (s < 30 ? Math.sin(s * 1.7) * 0.5 : 8);
    const { s, events } = run(cfg({ lengthS: 30, rewardAfterS: 5, rewardRepeatS: 10 }), slowFrames(t0, 30 + 40, alpha), t0, 70);
    const rewards = events.filter((e) => e.kind === 'reward') as Extract<MindEvent, { kind: 'reward' }>[];
    expect(rewards[0].calmForS).toBe(5);
    expect(rewards.map((r) => r.calmForS)).toEqual(rewards.map((_, i) => 5 + i * 10));
    const once = run(cfg({ lengthS: 30, rewardAfterS: 5, rewardRepeatS: 0 }), slowFrames(t0, 70, alpha), t0, 70).s.summary();
    expect(once.rewards).toBe(1);
    expect(s.summary().longestCalmS).toBeGreaterThan(30);
  });

  it('is null (not zero) while the signal is unusable, and no zone time is counted then', () => {
    const t0 = 0;
    const alpha = (s: number) => (s < 30 ? Math.sin(s) * 0.5 : 6);
    const usableAt = (s: number) => !(s >= 40 && s < 50);
    const sess = new MindSession(cfg({ lengthS: 30 }), t0);
    let sawNull = false;
    for (const f of slowFrames(t0, 60, alpha, { usableAt })) {
      sess.push(f);
      const v = sess.view();
      if (f.t > 42 && f.t < 49) {
        expect(v.index.v).toBeNull();
        expect(v.zone).toBeNull();
        sawNull = true;
      }
    }
    expect(sawNull).toBe(true);
    sess.finish(60);
    expect(sess.summary().zoneS.unmeasured).toBe(10);
    expect(sess.summary().timeline.slice(40, 50)).toBe('-'.repeat(10));
  });

  it('extends the calibration while the signal is poor, then fails and falls back to the profile baseline', () => {
    const t0 = 0;
    const usableAt = () => false;
    const profile = {
      alpha: { field: 'a', mean: 2, sd: 1, n: 100, eyes: 'closed' as const, at: null },
      beta: { field: 'b', mean: 0, sd: 1, n: 100, eyes: 'closed' as const, at: null },
      emg: { field: 'e', mean: 0, sd: 1, n: 100, eyes: 'closed' as const, at: null },
    };
    const { s } = run(cfg({ lengthS: 30 }, profile), slowFrames(t0, 200, () => 2, { usableAt }), t0, 200);
    const c = s.summary().calibration!;
    expect(c.status).toBe('failed');
    expect(c.usedS).toBe(30 + P.calMaxExtendS);
    expect(c.baselineSource).toBe('profile');
    expect(c.mind).toEqual(profileMindBaseline(profile, P));
  });

  it('with calibration off, uses the profile baseline at once, or stays null without one', () => {
    const off = run(cfg({ on: false }), slowFrames(0, 20, () => 3), 0, 20).s.summary();
    expect(off.calibration?.status).toBe('off');
    expect(off.calibration?.baselineSource).toBe('none');
    expect(off.zoneS.unmeasured).toBe(20);
    expect(off.calibratingS).toBe(0);
  });

  it('compares today with the Discovery baseline and flags a large difference', () => {
    const profile = { alpha: { field: 'spectra[temporal].bands.alpha.above_bg_db', mean: 8, sd: 1, n: 200, eyes: 'closed' as const, at: '2026-11-01' } };
    const { s } = run(cfg({ lengthS: 30 }, profile), slowFrames(0, 40, () => 2), 0, 40);
    const c = s.summary().calibration!;
    const a = c.comparisons.find((x) => x.measure === 'alpha')!;
    expect(a.differs).toBe(true);
    expect(a.direction).toBe('lower');
    expect(c.differs).toBe(true);
    expect(c.baselineSource).toBe('today');
  });

  it('records heart rate in the calibration baseline from heart frames', () => {
    const frames: Frame[] = [...slowFrames(0, 35, () => 2)];
    for (let s = 0; s < 35; s++) frames.push(heartFrame(s + 0.5, { hr: 62 + (s % 3) }));
    frames.sort((a, b) => a.t - b.t);
    const c = run(cfg({ lengthS: 30 }), frames, 0, 35).s.summary().calibration!;
    expect(c.today.hr?.median).toBe(63);
    expect(c.today.hr?.n).toBe(30);
  });

  it('is deterministic: the same frames give the same summary and events', () => {
    const alpha = (s: number) => (s < 60 ? Math.cos(s * 0.7) : s % 40 < 20 ? 5 : -3);
    const a = run(cfg(), slowFrames(0, 200, alpha, { seed: 7 }), 0, 200);
    const b = run(cfg(), slowFrames(0, 200, alpha, { seed: 7 }), 0, 200);
    expect(JSON.stringify(a.s.summary())).toBe(JSON.stringify(b.s.summary()));
    expect(JSON.stringify(a.events)).toBe(JSON.stringify(b.events));
  });
});
