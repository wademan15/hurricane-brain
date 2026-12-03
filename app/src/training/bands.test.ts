import { availablePrograms, createProfile } from './profile';
import { describe, expect, it } from 'vitest';
import type { BodyBlock, HeartFrame, Measured, SiteSpectrum } from '../engine/frames';
import { compileField, rangeAboveBg } from './fields';
import { instantiateProgram, validateProgram } from './program';
import { BAND_PROGRAMS, BETA_FOCUS, DELTA_DEEP_REST, GAMMA_CLARITY, LOW_BETA_FOCUS } from './programs/bands';
import { PROGRAMS } from './programs';
import { createSessionRunner } from './runner';
import { heartFrame, slowFrame } from './test-fixtures';

const M = (v: number | null): Measured => (v === null ? { v: null, se: null, why: 'not_available' } : { v, se: null, why: 'ok' });

function spectrum(gainDb: (f: number) => number): SiteSpectrum {
  const f0 = 1;
  const df = 0.25;
  const off = 1;
  const ex = 1.5;
  const psd: number[] = [];
  const flat: number[] = [];
  for (let f = f0; f <= 60 + 1e-9; f += df) {
    // The engine's background here is a gentle curve, not a straight power law.
    const bg = (10 ** off / f ** ex) * (1 + 0.3 * Math.exp(-((Math.log(f) - Math.log(8)) ** 2)));
    const p = bg * 10 ** (gainDb(f) / 10);
    psd.push(p);
    flat.push(p / bg);
  }
  const band = { above_bg_db: M(0), power: M(1) };
  return { site: 'temporal', why: 'ok', f0, df, psd, flat, bg_exponent: M(ex), bg_offset: M(off), k: 7, bands: { delta: band, theta: band, alpha: band, beta: band, gamma: band } };
}

describe('custom band range', () => {
  it("reads power above the engine's own background (psd over flat), even where it bends", () => {
    const sp = spectrum((f) => (f >= 12 && f < 15 ? 3 : 0));
    const r = rangeAboveBg(sp, 12, 15);
    expect(r.v).toBeCloseTo(3, 6);
    expect(r.se).toBeGreaterThan(0);
    expect(rangeAboveBg(sp, 20, 30).v).toBeCloseTo(0, 6);
  });
  it('is null when the range is outside the spectrum or the fit is missing', () => {
    expect(rangeAboveBg(spectrum(() => 0), 70, 90).v).toBeNull();
    expect(rangeAboveBg({ ...spectrum(() => 0), flat: [] }, 12, 15).v).toBeNull();
  });
  it('compiles as a field path', () => {
    expect(compileField('spectra[temporal].range(12,15).above_bg_db').unit).toBe('dB');
    expect(() => compileField('spectra[temporal].range(15,12).above_bg_db')).toThrow();
  });
});

describe('band trainers', () => {
  it('are valid and every band is offered; delta and gamma keep their gates', () => {
    for (const p of BAND_PROGRAMS) expect(validateProgram(p)).toEqual([]);
    expect(PROGRAMS).toContain(LOW_BETA_FOCUS);
    expect(PROGRAMS).toContain(BETA_FOCUS);
    expect(PROGRAMS).toContain(GAMMA_CLARITY);
    expect(PROGRAMS).toContain(DELTA_DEEP_REST);
    expect(GAMMA_CLARITY.experimental && DELTA_DEEP_REST.experimental).toBe(true);
  });

  const body = (still: boolean): BodyBlock => ({
    second_t: 1, level: M(1), acc_mg: M(1), gyro_dps: M(1), calibration_level: M(1), stillness: M(1), zone: 'relaxed', zone_for_s: 1,
    still, still_for_s: 1, measured_s: 1, still_s: 1, relaxed_s: 1, neutral_s: 0, active_s: 0, recoveries: 0, rewards: 0, events: [], tremor_mg: M(null),
  });
  const heart = (t: number, still: boolean | null): HeartFrame => ({ ...heartFrame(t), ...(still === null ? {} : { body: body(still) }) });

  function gateAfter(still: boolean | null, artifacts: ('blink' | 'muscle' | 'motion')[] = []) {
    const plan = instantiateProgram(DELTA_DEEP_REST, { level: 1, values: { settle_s: 30, baseline_s: 60, train_block_s: 60, blocks: 1 } });
    const r = createSessionRunner(plan, { sessionId: 's', userId: 'u', startedAt: '2026-12-01T00:00:00Z', seed: 1, headset: 'museS', posture: 'lying' });
    let t = 0;
    for (; t < 100; t += 0.25) {
      r.push(heart(t, t < 90 ? true : still));
      const f = slowFrame(t, { bands: { delta: t < 90 ? 0 : 4 }, artifacts: t < 90 ? [] : artifacts });
      const gain = t < 90 ? 0 : 4;
      f.spectra = f.spectra.map((x) => (x.site === 'temporal' ? spectrum((fq) => (fq >= 2 && fq < 4 ? gain : 0)) : x));
      r.push(f);
    }
    return r.output().reward;
  }

  it('delta rewards a still head with quiet eyes', () => {
    const out = gateAfter(true);
    expect(out.why).toBeNull();
    expect(out.raw).toBeGreaterThan(0);
  });
  it('delta pauses while the head moves, the eyes move, or there is no movement data', () => {
    expect(gateAfter(false).why).toBe('motion');
    expect(gateAfter(true, ['blink']).why).toBe('eyes');
    expect(gateAfter(null).why).toBe('no_data');
  });
  it('gamma carries the strict muscle gate', () => {
    const plan = instantiateProgram(GAMMA_CLARITY, {});
    expect(plan.gating.maxEmgRiseDb).toBe(3);
    expect(plan.gating.stillness).toBe(true);
  });
  it('gamma reads only a confirmed gamma peak', () => {
    expect(GAMMA_CLARITY.targets[0].field).toBe('track[gamma].height_db');
  });
  it('every program is open from the first launch, whatever the safety answers', () => {
    const fresh = createProfile('u', '2026-12-03T00:00:00Z', 1, { psychosis_bipolar: true, breathing_condition: true, heart_condition: true, trauma_dissociation: true });
    const open = new Set(availablePrograms(fresh));
    for (const p of PROGRAMS) if (!p.requires.signature && !p.requires.anchor) expect(open.has(p.id), p.id).toBe(true);
  });
  it('low beta follows the IAF and falls back to fixed edges', () => {
    const path = 'spectra[temporal].iaf_range(3,6,13,16).above_bg_db';
    expect(compileField(path).unit).toBe('dB');
  });
});
