import { describe, expect, it } from 'vitest';
import type { FastFrame, Frame, SlowFrame } from '../../../engine/frames.ts';
import { forScoring } from '../../../ui/session/controller.ts';
import { DEFAULT_AUDIO_SETTINGS, mergeSettings } from '../../settings.ts';
import { BEAT_PARAMS } from '../beat-stage.ts';
import { type CycleInput, DEFAULT_REINFORCE_PARAMS as P, ReinforceCycle, type ReinforceParams, type ReinforceSettings, type ReinforceState, perState, reinforceParams } from '../beat-cycle.ts';

const ON: ReinforceSettings = { enabled: true, method: 'binaural', strength: 'light' };

/** Run the cycle at ten steps a second. `at(t)` gives what is measured at second t. */
function run(seconds: number, at: (t: number) => Partial<CycleInput> & Partial<Record<ReinforceState, boolean>> & { rate?: number | null; swellOnly?: boolean }, settings: ReinforceSettings = ON, params: ReinforceParams = P) {
  const c = new ReinforceCycle(params);
  const log: { t: number; phase: string; env: number; rate: number | null; method: string | null }[] = [];
  const records: { at: number; t: number; depth: number; rate: number; method: string; state?: string }[] = [];
  for (let k = 0; k <= seconds * 10; k++) {
    const t = k / 10;
    const m = at(t);
    const st = (held: boolean | undefined) => ({ held: held === true, rateHz: m.rate === undefined ? 10.04 : m.rate, swellOnly: m.swellOnly === true });
    const out = c.step({ now: 100 + t, frameT: Math.floor(t * 4) / 4, tagged: m.tagged === true, live: m.live !== false, settings, states: perState((s) => st(m[s])), prefer: m.prefer });
    for (const r of out.records) records.push({ at: t, t: r.t, depth: r.depth, rate: r.rate_hz, method: r.method, state: r.state });
    log.push({ t, phase: out.phase, env: out.beat?.env ?? 0, rate: out.beat?.rateHz ?? null, method: out.beat?.method ?? null });
  }
  return { log, records, cycle: c };
}

describe('Reinforce is off unless switched on', () => {
  it('is off by default, binaural and light when first switched on', () => {
    expect(DEFAULT_AUDIO_SETTINGS.reinforce).toEqual({ enabled: false, method: 'binaural', strength: 'light' });
    expect(mergeSettings(DEFAULT_AUDIO_SETTINGS, { reinforce: { enabled: true } }).reinforce).toEqual(ON);
    expect(mergeSettings(DEFAULT_AUDIO_SETTINGS, { reinforce: { method: 'loud' as never, strength: 'huge' as never, enabled: 'yes' as never } }).reinforce).toEqual(DEFAULT_AUDIO_SETTINGS.reinforce);
  });
  it('never plays a beat or writes a record while off, however long a state is held', () => {
    const r = run(300, () => ({ alpha: true }), { ...ON, enabled: false });
    expect(r.records).toEqual([]);
    expect(r.log.every((x) => x.env === 0 && x.phase === 'idle')).toBe(true);
  });
  it('never plays without a state, without a measured rate, or above the highest allowed rate', () => {
    expect(run(200, () => ({})).records).toEqual([]);
    expect(run(200, () => ({ alpha: true, rate: null })).records).toEqual([]);
    expect(run(200, () => ({ alpha: true, rate: P.maxRateHz + 0.5 })).records).toEqual([]);
    expect(run(200, () => ({ alpha: true, live: false })).records).toEqual([]);
  });
});

describe('the cycle: confirmed in quiet first, then beat, then rest', () => {
  it('waits the full dwell of quiet holding before the first beat, at the measured rate', () => {
    const r = run(30, () => ({ alpha: true }));
    expect(r.records.length).toBe(1);
    expect(r.records[0].at).toBeGreaterThanOrEqual(P.dwellS);
    expect(r.records[0].at).toBeLessThan(P.dwellS + 0.3);
    expect(r.records[0]).toMatchObject({ rate: 10.04, method: 'binaural', depth: BEAT_PARAMS.strength.light, state: 'alpha' });
  });
  it('a frame the engine tagged does not count toward the dwell, and no beat starts on one', () => {
    const r = run(60, (t) => ({ alpha: true, tagged: t < 30 }));
    expect(r.records[0].at).toBeGreaterThanOrEqual(30 + P.dwellS - 0.2);
  });
  it('the record reaches the engine before the beat is heard, the beat fades in and out, and the off record follows the silence', () => {
    const r = run(70, () => ({ alpha: true }));
    const on = r.records[0];
    const off = r.records[1];
    expect(off.depth).toBe(0);
    // Nothing is heard at the step the on record is written.
    expect(r.log.find((x) => x.t === on.at)!.env).toBe(0);
    const during = r.log.filter((x) => x.t > on.at && x.t < off.at);
    expect(Math.max(...during.map((x) => x.env))).toBe(1);
    // No step of the fade is larger than a tenth of a second of it.
    for (let i = 1; i < r.log.length; i++) expect(Math.abs(r.log[i].env - r.log[i - 1].env)).toBeLessThanOrEqual(0.1 / P.fadeS + 1e-9);
    expect(off.at - on.at).toBeCloseTo(P.onS, 0);
    expect(r.log.filter((x) => x.t >= off.at).every((x) => x.env === 0)).toBe(true);
    // The off record is placed past the newest frame, so the last of the beat stays inside the tag.
    expect(off.t).toBeGreaterThanOrEqual(Math.floor(off.at * 4) / 4 + P.offGuardS - 1e-9);
  });
  it('rests, and goes on only if the state was still there in beat-free frames', () => {
    // The engine's tag outlives the beat by its tail (9 s here).
    const tagged = (t: number) => t >= P.dwellS + 0.5 && t < P.dwellS + P.onS + 10.5;
    const r = run(100, (t) => ({ alpha: true, tagged: tagged(t) }));
    expect(r.records.length).toBe(3);
    const [, off, again] = r.records;
    expect(again.depth).toBeGreaterThan(0);
    expect(again.at - off.at).toBeGreaterThanOrEqual(P.restS - 0.2);
    expect(again.t).toBeGreaterThanOrEqual(off.t);
  });
  it('a rest with no beat-free measurement in it does not lead to another beat', () => {
    const r = run(200, (t) => ({ alpha: true, tagged: t >= P.dwellS + 0.5 }));
    expect(r.records.length).toBe(2);
  });
  it('a state lost during the rest must be found again in quiet for the whole dwell', () => {
    const lostAt = P.dwellS + P.onS + 5;
    const r = run(lostAt + 5 + P.dwellS + 5, (t) => ({ alpha: t < lostAt || t >= lostAt + 5 }));
    expect(r.records.length).toBe(3);
    expect(r.records[2].at).toBeGreaterThanOrEqual(lostAt + 5 + P.dwellS - 0.2);
  });
  it('fades out at once when the state leaves, and at once when switched off', () => {
    const r = run(60, (t) => ({ alpha: t < 40 }));
    const off = r.records[1];
    expect(off.depth).toBe(0);
    expect(off.at).toBeGreaterThan(40);
    expect(off.at).toBeLessThanOrEqual(40 + P.fadeS + 0.2);
    for (let i = 1; i < r.log.length; i++) expect(Math.abs(r.log[i].env - r.log[i - 1].env)).toBeLessThanOrEqual(0.1 / P.fadeS + 1e-9);
  });
  it('the sound closing ends the beat in the record straight away', () => {
    const r = run(60, (t) => ({ alpha: true, live: t < 35 }));
    expect(r.records[1]).toMatchObject({ depth: 0 });
    expect(r.records[1].at).toBeLessThanOrEqual(35.11);
  });
  it('one beat at a time, alpha before theta, and the rate stays put for the whole beat', () => {
    let k = 0;
    const r = run(55, () => ({ alpha: true, theta: true, rate: 10 + (k++ % 7) * 0.01 }));
    expect(r.records.filter((x) => x.depth > 0).length).toBe(1);
    expect(r.records[0].state).toBe('alpha');
    expect(new Set(r.log.filter((x) => x.rate !== null).map((x) => x.rate)).size).toBe(1);
  });
  it('nature and weather sounds only ever swell', () => {
    const r = run(30, () => ({ theta: true, rate: 6.2, swellOnly: true }));
    expect(r.records[0]).toMatchObject({ method: 'isochronic', state: 'theta', rate: 6.2 });
  });
  it('closing a session with a beat open writes its off record; records never go back in time', () => {
    const r = run(40, () => ({ alpha: true }));
    const off = r.cycle.close();
    expect(off).toMatchObject({ depth: 0 });
    expect(off!.t).toBeGreaterThanOrEqual(r.records[0].t);
    expect(r.cycle.close()).toBeNull();
  });
  it('is deterministic: the same measurements give the same beats', () => {
    const a = run(200, (t) => ({ alpha: t % 90 < 75 }));
    const b = run(200, (t) => ({ alpha: t % 90 < 75 }));
    expect(a.records).toEqual(b.records);
    expect(a.log).toEqual(b.log);
  });
  it("reads its numbers from the engine's parameter table", () => {
    expect(reinforceParams({ reinforce_dwell_s: 25, reinforce_on_s: 30, reinforce_rest_s: 15, reinforce_fade_s: 6, reinforce_max_rate_hz: 18 })).toMatchObject({ dwellS: 25, onS: 30, restS: 15, fadeS: 6, maxRateHz: 18 });
    expect(reinforceParams(null)).toEqual(P);
  });
});

describe('more states: delta and beta, the trained state first, cascades held back', () => {
  it('delta and beta carry a beat at their own measured rate', () => {
    expect(run(30, () => ({ delta: true, rate: 2.6 })).records[0]).toMatchObject({ state: 'delta', rate: 2.6, method: 'binaural' });
    expect(run(30, () => ({ beta: true, rate: 12.5 })).records[0]).toMatchObject({ state: 'beta', rate: 12.5 });
  });
  it('a fast beat is always light, whatever strength was chosen, and nothing above 20 Hz ever plays', () => {
    const full = { ...ON, strength: 'full' as const };
    expect(run(30, () => ({ beta: true, rate: 17 }), full).records[0]).toMatchObject({ state: 'beta', depth: BEAT_PARAMS.strength.light });
    expect(run(30, () => ({ alpha: true, rate: 10 }), full).records[0]).toMatchObject({ depth: BEAT_PARAMS.strength.full });
    expect(run(200, () => ({ beta: true, rate: 24 }), full).records).toEqual([]);
    expect(P.maxRateHz).toBeLessThanOrEqual(20);
  });
  it('the state being trained gets the beat before the others', () => {
    expect(run(30, () => ({ alpha: true, theta: true, beta: true })).records[0].state).toBe('alpha');
    expect(run(30, () => ({ alpha: true, theta: true, beta: true, prefer: 'theta' as const })).records[0].state).toBe('theta');
  });
  it('golden ratio and octave beats stay off until they are switched on in the parameters', () => {
    expect(P.cascades).toBe(false);
    expect(run(200, () => ({ phi: true, octave: true, rate: 10 })).records).toEqual([]);
    expect(run(30, () => ({ phi: true, rate: 10 }), ON, { ...P, cascades: true }).records[0]).toMatchObject({ state: 'phi', rate: 10 });
  });
});

describe('the beat itself stays gentle', () => {
  it('moves only the low band, and the swell is never deeper than 3 dB', () => {
    expect(Math.max(...Object.values(BEAT_PARAMS.bandHz), BEAT_PARAMS.monauralCutHz, BEAT_PARAMS.bandMaxHz)).toBeLessThanOrEqual(700);
    expect(BEAT_PARAMS.amMaxDb).toBeLessThanOrEqual(3);
    expect(BEAT_PARAMS.strength.light).toBeLessThan(BEAT_PARAMS.strength.medium);
  });
});

describe('frames a beat touched stay out of every score (spec 16.3)', () => {
  const tag = { method: 'binaural' as const, rate_hz: 10, depth: 0.35, tail: false };
  it('a tagged slow frame is withheld, a tagged fast frame counts as an artifact, the rest pass untouched', () => {
    const slow = { kind: 'slow', t: 5 } as SlowFrame;
    const fast = { kind: 'fast', t: 5, artifact: false } as FastFrame;
    const heart = { kind: 'heart', t: 5 } as Frame;
    expect(forScoring(slow)).toBe(slow);
    expect(forScoring(fast)).toBe(fast);
    expect(forScoring(heart)).toBe(heart);
    expect(forScoring({ ...slow, stimulus: tag })).toBeNull();
    expect(forScoring({ ...slow, stimulus: { ...tag, depth: 0, tail: true } })).toBeNull();
    expect(forScoring({ ...fast, stimulus: tag })).toMatchObject({ kind: 'fast', artifact: true });
  });
});

describe('live peak tracking (trackLive: true)', () => {
  it('smoothly retunes an active beat as the measured brainwave peak shifts and tags shifts in the engine', () => {
    const c = new ReinforceCycle(P);
    const ratesSeen: number[] = [];
    const records: { t: number; rate_hz: number; depth: number }[] = [];
    for (let k = 0; k <= 400; k++) {
      const t = k / 10;
      // Start at 10.0 Hz during dwell, then drift up to 10.8 Hz and 14.5 Hz while active
      const rateHz = t < 25 ? 10.0 : t < 32 ? 10.8 : 14.5;
      const out = c.step({
        now: 100 + t,
        frameT: Math.floor(t * 4) / 4,
        tagged: false,
        live: true,
        settings: { enabled: true, method: 'binaural', strength: 'full' },
        states: perState((s) => ({ held: s === 'alpha', rateHz, swellOnly: false })),
        trackLive: true,
      });
      for (const r of out.records) records.push({ t: r.t, rate_hz: r.rate_hz, depth: r.depth });
      if (out.beat) ratesSeen.push(out.beat.rateHz);
    }
    expect(ratesSeen).toContain(10);
    expect(ratesSeen).toContain(10.8);
    expect(ratesSeen).toContain(14.5);
    // Initial on-record at 10 Hz (full strength), retune record at 10.8 Hz, and retune at 14.5 Hz dropped to light strength.
    const onRecs = records.filter((r) => r.depth > 0);
    expect(onRecs.map((r) => r.rate_hz)).toEqual([10, 10.8, 14.5]);
    expect(onRecs[0].depth).toBe(BEAT_PARAMS.strength.full);
    expect(onRecs[2].depth).toBe(BEAT_PARAMS.strength.light);
  });
});
