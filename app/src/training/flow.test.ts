import { describe, expect, it } from 'vitest';
import { createRng } from './math';
import { instantiateProgram, validateProgram } from './program';
import { ALPHA_THETA, COMPASSION, FLOW, PROGRAMS, THETA } from './programs';
import { createSessionRunner, validateSession, type RunnerOptions } from './runner';
import { fastFrame, slowFrame } from './test-fixtures';

const OPTS: RunnerOptions = {
  sessionId: 'flow-1',
  userId: 'u1',
  startedAt: '2026-12-27T09:00:00Z',
  seed: 42,
  headset: 'muse_2',
  posture: 'upright',
};

/** Run through settle (30 s) and baseline (60 s), stopping right before the train block at t = 90. */
function primeFlow() {
  const plan = instantiateProgram(FLOW, {
    values: { settle_s: 30, baseline_s: 60, train_block_s: 300 },
  });
  const r = createSessionRunner(plan, OPTS);
  const rng = createRng(7);
  for (let i = 0; i < 90 * 4; i++) {
    const t = i * 0.25;
    r.push(slowFrame(t, { bands: { alpha: rng.normal() * 0.5, theta: rng.normal() * 0.5 }, emgDb: 0 }));
  }
  r.drainEvents();
  return { plan, r };
}

function primeCompassion() {
  const plan = instantiateProgram(COMPASSION, {
    values: { settle_s: 30, baseline_s: 60, train_block_s: 120, muscle_gate_db: 4 },
  });
  const r = createSessionRunner(plan, { ...OPTS, sessionId: 'compassion-ease-check' });
  const rng = createRng(7);
  for (let i = 0; i < 90 * 4; i++) {
    const t = i * 0.25;
    r.push(slowFrame(t, { bands: { alpha: rng.normal() * 0.5, theta: rng.normal() * 0.5 }, emgDb: 0 }));
  }
  r.drainEvents();
  return { plan, r };
}

describe('Flow and Drift programs', () => {
  it('validates Flow and Drift, checks block structure, pacers, ids, names and unique program names', () => {
    expect(validateProgram(FLOW)).toEqual([]);
    expect(validateProgram(ALPHA_THETA)).toEqual([]);

    const flowPlan = instantiateProgram(FLOW);
    expect(flowPlan.gating.easeOut).toBe(true);
    expect(flowPlan.blocks.filter((b) => b.kind === 'train')).toHaveLength(1);
    expect(flowPlan.blocks.every((b) => !b.guidance.cues?.length)).toBe(true);
    expect(flowPlan.blocks.every((b) => b.ratings.length === 0)).toBe(true);

    const driftPlan = instantiateProgram(ALPHA_THETA);
    expect(driftPlan.blocks.every((b) => b.ratings.length === 0)).toBe(true);
    expect(driftPlan.blocks[0].pacerBpm).toBe(6);
    expect(driftPlan.blocks.slice(1).every((b) => b.pacerBpm === null)).toBe(true);

    expect(FLOW.id).toBe('flow');
    expect(FLOW.name).toBe('Flow');
    expect(FLOW.asksZone).toBe(true);
    expect(ALPHA_THETA.id).toBe('alpha_theta_twilight');
    expect(ALPHA_THETA.name).toBe('Drift');
    expect(ALPHA_THETA.asksZone).toBe(true);
    expect(THETA.id).toBe('theta_drift');
    expect(THETA.name).toBe('Deep Theta');

    expect(new Set(PROGRAMS.map((p) => p.name)).size).toBe(PROGRAMS.length);
  });

  it('rises when theta and alpha are both above baseline and earns at most half when only one is up', () => {
    const { r: both } = primeFlow();
    const { r: thetaOnly } = primeFlow();
    const { r: alphaOnly } = primeFlow();

    for (let i = 0; i <= 20 * 4; i++) {
      const t = 90 + i * 0.25;
      both.push(slowFrame(t, { bands: { theta: 3, alpha: 3 }, emgDb: 0 }));
      thetaOnly.push(slowFrame(t, { bands: { theta: 3, alpha: -2 }, emgDb: 0 }));
      alphaOnly.push(slowFrame(t, { bands: { theta: -2, alpha: 3 }, emgDb: 0 }));
    }

    expect(both.output().reward.raw).toBe(1);
    expect(both.output().reward.level).toBeGreaterThan(0.7);
    expect(thetaOnly.output().reward.raw).toBe(0.5);
    expect(thetaOnly.output().reward.level).toBeLessThanOrEqual(0.5);
    expect(alphaOnly.output().reward.raw).toBe(0.5);
    expect(alphaOnly.output().reward.level).toBeLessThanOrEqual(0.5);
  });

  it('earns nothing extra above moderate alpha: +3 dB and +9 dB give the same level', () => {
    const { r: moderate } = primeFlow();
    const { r: veryHigh } = primeFlow();

    for (let i = 0; i <= 20 * 4; i++) {
      const t = 90 + i * 0.25;
      moderate.push(slowFrame(t, { bands: { theta: 3, alpha: 3 }, emgDb: 0 }));
      veryHigh.push(slowFrame(t, { bands: { theta: 3, alpha: 9 }, emgDb: 0 }));
    }

    expect(moderate.output().reward.level).toBeGreaterThan(0.7);
    expect(veryHigh.output().reward.level).toBeCloseTo(moderate.output().reward.level, 10);
  });

  it('does not gate Flow on a fast frame with artifact true', () => {
    const { r } = primeFlow();
    r.push(slowFrame(90, { bands: { theta: 3, alpha: 3 }, emgDb: 0 }));
    r.push(fastFrame(90.1, { artifact: true }));
    r.push(slowFrame(90.25, { bands: { theta: 3, alpha: 3 }, emgDb: 0 }));

    const o = r.output();
    expect(o.reward.gated).toBe(false);
    expect(o.reward.raw).toBe(1);
  });

  it('eases smoothly on a 6 dB muscle rise and recovers when the face relaxes', () => {
    const { r } = primeFlow();
    for (let i = 0; i <= 20 * 4; i++) {
      r.push(slowFrame(90 + i * 0.25, { bands: { theta: 3, alpha: 3 }, emgDb: 0 }));
    }
    let prev = r.output().reward.level;
    expect(prev).toBeGreaterThan(0.7);

    for (let i = 1; i <= 10 * 4; i++) {
      r.push(slowFrame(110 + i * 0.25, { bands: { theta: 3, alpha: 3 }, emgDb: 6 }));
      const o = r.output();
      expect(o.reward.gated).toBe(true);
      expect(o.reward.why).toBe('muscle');
      expect(o.reward.easing).toBe(true);
      expect(o.reward.level).toBeLessThan(prev);
      expect(prev - o.reward.level).toBeLessThanOrEqual(0.05);
      prev = o.reward.level;
    }
    const dipped = prev;

    for (let i = 1; i <= 15 * 4; i++) {
      r.push(slowFrame(120 + i * 0.25, { bands: { theta: 3, alpha: 3 }, emgDb: 0 }));
    }
    const recovered = r.output();
    expect(recovered.reward.gated).toBe(false);
    expect(recovered.reward.easing).toBe(false);
    expect(recovered.reward.level).toBeGreaterThan(dipped + 0.3);
  });

  it('keeps easing false for Compassion under the same muscle rise', () => {
    const { r } = primeCompassion();
    for (let i = 0; i <= 10 * 4; i++) {
      r.push(slowFrame(90 + i * 0.25, { bands: { theta: 3, alpha: 3 }, emgDb: 0 }));
    }
    expect(r.output().reward.level).toBeGreaterThan(0.7);

    for (let i = 1; i <= 10 * 4; i++) {
      r.push(slowFrame(100 + i * 0.25, { bands: { theta: 3, alpha: 3 }, emgDb: 6 }));
      const o = r.output();
      expect(o.reward.gated).toBe(true);
      expect(o.reward.why).toBe('muscle');
      expect(o.reward.easing).toBe(false);
    }
  });

  it('produces an identical session record for identical frames', () => {
    const runOnce = () => {
      const { r } = primeFlow();
      for (let i = 0; i <= 20 * 4; i++) {
        const t = 90 + i * 0.25;
        if (i === 10) r.push(fastFrame(t - 0.1, { artifact: true }));
        r.push(slowFrame(t, { bands: { theta: 3, alpha: 3 }, emgDb: i >= 40 && i < 60 ? 6 : 0 }));
      }
      r.stop(111);
      const rec = r.record();
      expect(validateSession(rec)).toEqual([]);
      return rec;
    };

    expect(JSON.stringify(runOnce())).toBe(JSON.stringify(runOnce()));
  });
});
