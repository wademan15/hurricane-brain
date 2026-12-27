import { describe, expect, it } from 'vitest';
import type { HeartFrame, Measured, SlowFrame } from '../engine/frames';
import { createRng } from './math';
import { instantiateProgram, validateProgram, type Program } from './program';
import { COMPASSION } from './programs';
import { createSessionRunner, validateSession, type RunnerOptions } from './runner';
import { heartFrame, slowFrame, type SlowSpec } from './test-fixtures';

const OPTS: RunnerOptions = {
  sessionId: 'compassion-1',
  userId: 'u1',
  startedAt: '2026-12-27T09:00:00Z',
  seed: 42,
  headset: 'muse_2',
  posture: 'upright',
};

function slowWithGamma(t: number, spec: SlowSpec = {}, gammaHeight?: number): SlowFrame {
  const frame = slowFrame(t, spec);
  if (gammaHeight !== undefined) {
    frame.tracks.push({
      id: 99,
      state: 'confirmed',
      site: 'temporal',
      freq: { v: 40, se: 0.2, why: 'ok' },
      freq_integrated: { v: 40, se: 0.1, why: 'ok' },
      height_db: { v: gammaHeight, se: 0.3, why: 'ok' },
      width_hz: { v: 2, se: null, why: 'ok' },
      age_s: 20,
      band: 'gamma',
      harmonic_of: null,
    });
  }
  return frame;
}

function heartWithCoherence(t: number, score: number | null): HeartFrame {
  const m = (v: number | null): Measured => (v === null ? { v: null, se: null, why: 'insufficient_clean' } : { v, se: null, why: 'ok' });
  return {
    ...heartFrame(t),
    coherence: {
      ratio: m(score),
      score: m(score),
      level: m(score === null ? null : score > 1 ? 2 : 0),
      peak_hz: m(0.1),
    },
  };
}

/** Run through settle (30 s) and baseline (60 s), stopping right before the first train block at t = 90. */
function prime(withHeart = false) {
  const plan = instantiateProgram(COMPASSION, {
    values: { settle_s: 30, baseline_s: 60, train_block_s: 120 },
  });
  const r = createSessionRunner(plan, OPTS);
  const rng = createRng(7);
  for (let i = 0; i < 90 * 4; i++) {
    const t = i * 0.25;
    r.push(slowFrame(t, { bands: { alpha: rng.normal() * 0.5, theta: rng.normal() * 0.5 }, emgDb: 0 }));
    if (withHeart && i % 4 === 0) {
      r.push(heartWithCoherence(t, 1.0 + rng.normal() * 0.2));
    }
  }
  r.drainEvents();
  return { plan, r };
}

describe('Compassion program', () => {
  it('validates and instantiates at all five ladder levels', () => {
    expect(validateProgram(COMPASSION)).toEqual([]);
    for (const level of [1, 2, 3, 4, 5]) {
      const plan = instantiateProgram(COMPASSION, { level });
      expect(plan.level).toBe(level);
      expect(plan.blocks.length).toBeGreaterThan(0);
      expect(plan.targets.find((t) => t.id === 'heart')?.whenMissing).toBe('skip');
      expect(plan.targets.find((t) => t.id === 'gamma')?.bonus).toBe(true);
      expect(plan.targets.find((t) => t.id === 'alpha')?.whenMissing).toBeNull();
      expect(plan.targets.find((t) => t.id === 'alpha')?.bonus).toBe(false);
    }
  });

  it('rejects invalid whenMissing and bonus target configurations', () => {
    const badSkip: Program = { ...COMPASSION, combine: 'all' };
    expect(validateProgram(badSkip).some((i) => /whenMissing/.test(i.message))).toBe(true);

    const badBonusRule: Program = {
      ...COMPASSION,
      targets: COMPASSION.targets.map((t) => (t.id === 'gamma' ? { ...t, threshold: { ...t.threshold, initial: { rule: 'baseline_quantile', q: 0.3 } } } : t)),
    };
    expect(validateProgram(badBonusRule).some((i) => /bonus/.test(i.message))).toBe(true);

    const badBonusAdapt: Program = {
      ...COMPASSION,
      targets: COMPASSION.targets.map((t) => (t.id === 'gamma' ? { ...t, threshold: { ...t.threshold, adapt: { enabled: true, band: [0.6, 0.8] } } } : t)),
    };
    expect(validateProgram(badBonusAdapt).some((i) => /bonus/.test(i.message))).toBe(true);

    const noRequired: Program = {
      ...COMPASSION,
      targets: COMPASSION.targets.filter((t) => t.whenMissing === 'skip' || t.bonus),
    };
    expect(validateProgram(noRequired).some((i) => /neither bonus nor skippable/.test(i.message))).toBe(true);
  });

  it('with no heart frames at all, high alpha and theta give raw reward 1, reward.gated false, and no check_fit over 60 s', () => {
    const { r } = prime(false);
    for (let i = 0; i <= 60 * 4; i++) {
      const t = 90 + i * 0.25;
      r.push(slowFrame(t, { bands: { alpha: 3, theta: 3 }, emgDb: 0 }));
    }
    const o = r.output();
    expect(o.block?.id).toBe('someone');
    expect(o.reward.raw).toBe(1);
    expect(o.reward.gated).toBe(false);
    expect(o.targets.find((x) => x.id === 'heart')?.value.v).toBeNull();
    expect(r.drainEvents().some((e) => e.type === 'check_fit')).toBe(false);
  });

  it('with a heart coherence reading below threshold the reward is lower than with it above threshold', () => {
    const { r } = prime(true);
    r.push(slowFrame(90, { bands: { alpha: 3, theta: 3 }, emgDb: 0 }));
    r.push(heartWithCoherence(90, 0.1));
    const lowHeart = r.output().reward.raw;

    r.push(slowFrame(91, { bands: { alpha: 3, theta: 3 }, emgDb: 0 }));
    r.push(heartWithCoherence(91, 2.5));
    const highHeart = r.output().reward.raw;

    expect(lowHeart).toBeLessThan(highHeart);
    expect(highHeart).toBe(1);
  });

  it('gamma peak with relaxed face raises a partial reward; with EMG 4 dB over baseline it adds nothing while alpha and theta still earn their reward', () => {
    const { r } = prime(false);
    r.push(slowFrame(90, { bands: { alpha: 0, theta: 0 }, emgDb: 0 }));
    const thrAlpha = r.output().targets.find((x) => x.id === 'alpha')!.threshold!;
    const thrTheta = r.output().targets.find((x) => x.id === 'theta')!.threshold!;
    const partial = { alpha: thrAlpha + 0.2, theta: thrTheta + 0.2 };

    r.push(slowFrame(90.25, { bands: partial, emgDb: 0 }));
    const baseRaw = r.output().reward.raw;
    expect(baseRaw).toBeGreaterThan(0);
    expect(baseRaw).toBeLessThan(0.8);

    // Relaxed face (EMG 0 dB <= baseline 0 + 2 dB) with gamma height 3 dB -> gamma reward 0.5 -> +0.125 bonus.
    r.push(slowWithGamma(90.5, { bands: partial, emgDb: 0 }, 3));
    const boosted = r.output();
    expect(boosted.reward.raw).toBeGreaterThan(baseRaw);
    expect(boosted.reward.raw).toBeCloseTo(Math.min(1, baseRaw + 0.25 * 0.5), 5);
    const gammaBoosted = boosted.targets.find((x) => x.id === 'gamma')!;
    expect(gammaBoosted.bonus).toBe(true);
    expect(gammaBoosted.reward).toBeCloseTo(0.5, 5);

    // Same gamma with EMG 4 dB over baseline (> 2 dB bonus limit, <= 6 dB normal muscle gate).
    r.push(slowWithGamma(90.75, { bands: partial, emgDb: 4 }, 3));
    const tense = r.output();
    expect(tense.reward.raw).toBeCloseTo(baseRaw, 5);
    expect(tense.reward.raw).toBeGreaterThan(0);
    expect(tense.reward.gated).toBe(false);
    const gammaTense = tense.targets.find((x) => x.id === 'gamma')!;
    expect(gammaTense.reward).toBe(0);
    expect(gammaTense.inTarget).toBeNull();

    // Verify no success samples are recorded for gamma while the face is not relaxed.
    const { r: rTense } = prime(false);
    for (let i = 0; i < 40; i++) {
      rTense.push(slowWithGamma(90 + i * 0.25, { bands: partial, emgDb: 4 }, 3));
    }
    rTense.stop(105);
    const rec = rTense.record();
    expect(validateSession(rec)).toEqual([]);
    const someone = rec.blocks.find((blk) => blk.id === 'someone')!;
    expect(someone.success.gamma).toBeNull();
  });

  it('gamma alone, with alpha and theta low, never exceeds 0.25', () => {
    const { r } = prime(false);
    r.push(slowWithGamma(90, { bands: { alpha: -5, theta: -5 }, emgDb: 0 }, 20));
    const o = r.output();
    expect(o.reward.raw).toBeLessThanOrEqual(0.25);
    expect(o.reward.raw).toBeCloseTo(0.25, 5);
  });

  it('alpha null withholds everything even with gamma present', () => {
    const { r } = prime(false);
    r.push(slowWithGamma(90, { bands: { alpha: null }, emgDb: 0 }, 12));
    const o = r.output();
    expect(o.reward.raw).toBe(0);
    expect(o.reward.gated).toBe(true);
  });

  it('missing gamma never lowers the reward', () => {
    const { r } = prime(false);
    r.push(slowFrame(90, { bands: { alpha: 3, theta: 3 }, emgDb: 0 }));
    expect(r.output().reward.raw).toBe(1);

    const thrAlpha = r.output().targets.find((x) => x.id === 'alpha')!.threshold!;
    const thrTheta = r.output().targets.find((x) => x.id === 'theta')!.threshold!;
    const partial = { alpha: thrAlpha + 0.2, theta: thrTheta + 0.2 };

    r.push(slowFrame(90.25, { bands: partial, emgDb: 0 }));
    const withoutGamma = r.output().reward.raw;
    r.push(slowWithGamma(90.5, { bands: partial, emgDb: 0 }, 0));
    const zeroGamma = r.output().reward.raw;
    expect(withoutGamma).toBeCloseTo(zeroGamma, 5);
  });
});
