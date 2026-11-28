import { describe, expect, it } from 'vitest';
import {
  CoregCoach, RecoveryLog, StateLadder, sharedCalm, toFeedbackState, ladderInput, rungLabel,
  type LadderInput, type LadderReading,
} from './index';
import { heartFrame, slowFrame } from '../training/test-fixtures';

const BASE = { hrBpm: 70, lnRsa: 7, breathBpm: 12, thetaAlphaDb: -3, seconds: 90 };
const inp = (t: number, o: Partial<LadderInput> = {}): LadderInput => ({ t, hrBpm: 70, lnRsa: 7, breathBpm: 12, thetaAlphaDb: -3, ...o });

function run(l: StateLadder, from: number, to: number, o: Partial<LadderInput>, sink?: LadderReading[]): LadderReading {
  let r!: LadderReading;
  for (let t = from; t < to; t++) { r = l.update(inp(t, o)); sink?.push(r); }
  return r;
}

describe('state ladder', () => {
  it('is unknown until a baseline forms, then settled', () => {
    const l = new StateLadder();
    expect(l.update(inp(0)).rung).toBe('unknown');
    expect(run(l, 1, 80, {}).why).toBe('no_baseline');
    const r = run(l, 80, 100, {});
    expect(r.rung).toBe('settled');
    expect(l.getBaseline()?.hrBpm).toBe(70);
  });

  it('moves to activated only after the dwell, and back with hysteresis', () => {
    const l = new StateLadder({ baseline: BASE });
    run(l, 0, 5, {});
    // HR +15 %, RSA -1 ln: clearly revved up.
    expect(run(l, 5, 15, { hrBpm: 80.5, lnRsa: 6 }).rung).toBe('settled');
    const a = run(l, 15, 25, { hrBpm: 80.5, lnRsa: 6 });
    expect(a.rung).toBe('activated');
    expect(a.confidence).toBeGreaterThan(0);
    // Between exit (0.6) and enter (1.0): stays activated.
    expect(run(l, 25, 60, { hrBpm: 76, lnRsa: 6.6 }).rung).toBe('activated');
    expect(run(l, 60, 90, {}).rung).toBe('settled');
  });

  it('enters low only with EEG drowsiness, so deep calm trance stays settled', () => {
    const noEeg = new StateLadder({ baseline: BASE });
    expect(run(noEeg, 0, 40, { lnRsa: 6.2, thetaAlphaDb: null }).rung).toBe('settled');
    // High theta but steady RSA (a calm trance): settled.
    const trance = new StateLadder({ baseline: BASE });
    expect(run(trance, 0, 40, { thetaAlphaDb: 3 }).rung).toBe('settled');
    const low = new StateLadder({ baseline: BASE });
    run(low, 0, 3, {});
    expect(run(low, 3, 40, { lnRsa: 6.2, thetaAlphaDb: 1 }).rung).toBe('low');
  });

  it('goes unknown when heart data stops, and is deterministic', () => {
    const a = new StateLadder({ baseline: BASE });
    run(a, 0, 10, {});
    expect(run(a, 10, 20, { hrBpm: null }).rung).toBe('unknown');
    const seq = (l: StateLadder) => { const s: LadderReading[] = []; run(l, 0, 50, { hrBpm: 82, lnRsa: 6.1 }, s); return JSON.stringify(s); };
    expect(seq(new StateLadder({ baseline: BASE }))).toBe(seq(new StateLadder({ baseline: BASE })));
  });
});

describe('recovery log', () => {
  it('logs an episode with recovery time and a glimmer', () => {
    const l = new StateLadder({ baseline: BASE });
    const log = new RecoveryLog();
    const all: LadderReading[] = [];
    run(l, 0, 10, {}, all);
    run(l, 10, 30, { hrBpm: 80, lnRsa: 6 }, all);
    run(l, 30, 60, { hrBpm: 84, lnRsa: 5.8 }, all); // peak
    run(l, 60, 120, {}, all);
    all.forEach((r) => log.add(r));
    const s = log.summary();
    expect(s.episodes).toHaveLength(1);
    expect(s.glimmers).toBe(1);
    expect(s.episodes[0].recoveryS).toBeGreaterThan(0);
    expect(s.medianRecoveryS).toBe(s.episodes[0].recoveryS);
    expect(s.timeOn.activated).toBeGreaterThan(30);
  });
});

describe('kid co-regulation', () => {
  it('prompts after the rung holds, rate-limited, rotating', () => {
    const c = new CoregCoach();
    const r = (t: number, rung: LadderReading['rung'], forS: number): LadderReading =>
      ({ t, rung, forS, confidence: 1, activation: 1.2, why: 'ok', used: { hr: true, rsa: true, breath: true, eeg: true } });
    expect(c.next(r(10, 'activated', 5))).toBeNull();
    const p1 = c.next(r(30, 'activated', 25));
    expect(p1?.key).toBe('voice');
    expect(c.next(r(50, 'activated', 45))).toBeNull();
    expect(c.next(r(95, 'activated', 90))?.key).toBe('outbreath');
    expect(c.next(r(120, 'settled', 25))?.key).toBe('enjoy');
    expect(c.next(r(200, 'settled', 105))).toBeNull();
    expect(c.next(r(220, 'unknown', 30))).toBeNull();
  });

  it('shared calm finds linked heart series above chance', () => {
    const a = Array.from({ length: 120 }, (_, i) => 70 + 5 * Math.sin(i / 7) + (i % 3));
    const b = a.map((v, i) => v + 2 + ((i * 7) % 5) * 0.2);
    const s = sharedCalm(a, b)!;
    expect(s.r).toBeGreaterThan(0.9);
    expect(s.r).toBeGreaterThan(s.chance);
    expect(sharedCalm([1, 2], [1, 2])).toBeNull();
  });
});

describe('hand-offs', () => {
  it('maps to the audio state and labels', () => {
    const base = { t: 0, forS: 0, confidence: 0.7, activation: 0, why: 'ok' as const, used: { hr: true, rsa: true, breath: true, eeg: true } };
    expect(toFeedbackState({ ...base, rung: 'settled' })).toEqual({ ladder: 'ventral', confidence: 0.7 });
    expect(toFeedbackState({ ...base, rung: 'unknown' })).toBeNull();
    expect(rungLabel('activated', 'kid').name).toBe('Busy body');
  });

  it('builds inputs from frames, null when stale', () => {
    const h = heartFrame(10, { rmssd: 50 });
    const s = slowFrame(10, { bands: { alpha: 4, theta: 1 } });
    const x = ladderInput(10.5, h, s);
    expect(x.thetaAlphaDb).toBe(-3);
    expect(ladderInput(30, h, s)).toMatchObject({ hrBpm: null, lnRsa: null, thetaAlphaDb: null });
  });
});
