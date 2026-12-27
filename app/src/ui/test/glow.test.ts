import { describe, expect, it } from 'vitest';
import type { HeartFrame } from '../../engine/frames';
import { heartFrame } from '../../training/test-fixtures';
import { GLOW, GlowState } from '../session/glow';

describe('GlowState', () => {
  it('starts at the floor and is still', () => {
    const g = new GlowState();
    expect(g.light).toBe(GLOW.floor);
    expect(g.scale).toBe(1);
  });

  it('approaches 1 at reward 1 and returns to the floor on null reward', () => {
    const g = new GlowState();
    g.setReward(1);
    for (let i = 0; i < 200; i++) g.advance(0.1);
    expect(g.light).toBeGreaterThan(0.99);
    expect(g.light).toBeLessThanOrEqual(1);

    g.setReward(null);
    for (let i = 0; i < 200; i++) g.advance(0.1);
    expect(g.light).toBeCloseTo(GLOW.floor, 2);
  });

  it('stays still when breath is not measured', () => {
    const g = new GlowState();
    for (let i = 0; i < 100; i++) g.advance(0.1);
    expect(g.scale).toBe(1);

    const noBreath: HeartFrame = {
      ...heartFrame(1),
      breath_phase: { v: null, se: null, why: 'no_data' },
      breath_bpm: { v: null, se: null, why: 'no_data' },
    };
    g.pushHeart(noBreath);
    for (let i = 0; i < 50; i++) g.advance(0.1);
    expect(g.scale).toBe(1);
  });

  it('moves scale with a measured breath and returns to 1 within a few seconds after heart frames stop', () => {
    const g = new GlowState();
    g.pushHeart(heartFrame(0));
    const scales: number[] = [];
    for (let i = 0; i < 20; i++) {
      g.advance(0.1);
      scales.push(g.scale);
    }
    expect(Math.max(...scales)).toBeGreaterThan(1.05);

    for (let i = 0; i < 70; i++) g.advance(0.1);
    expect(g.scale).toBeCloseTo(1, 3);
  });

  it('clamps dt to [0, maxStepS]', () => {
    const a = new GlowState();
    const b = new GlowState();
    a.setReward(1);
    b.setReward(1);
    a.advance(10);
    b.advance(GLOW.maxStepS);
    expect(a.light).toBe(b.light);

    const c = new GlowState();
    c.setReward(1);
    c.advance(-1);
    expect(c.light).toBe(GLOW.floor);
  });

  it('is deterministic for identical inputs', () => {
    const run = () => {
      const g = new GlowState();
      const out: [number, number][] = [];
      g.setReward(0.75);
      g.pushHeart(heartFrame(0));
      for (let i = 0; i < 40; i++) {
        if (i === 15) g.setReward(0.2);
        if (i === 20) g.pushHeart(heartFrame(2));
        g.advance(0.1);
        out.push([g.light, g.scale]);
      }
      return out;
    };
    expect(run()).toEqual(run());
  });

  it('never changes brightness by more than 0.1 in 0.1 s', () => {
    const g = new GlowState();
    g.setReward(1);
    for (let i = 0; i < 100; i++) {
      const prev = g.light;
      g.advance(0.1);
      expect(Math.abs(g.light - prev)).toBeLessThanOrEqual(0.1);
    }
    g.setReward(0);
    for (let i = 0; i < 100; i++) {
      const prev = g.light;
      g.advance(0.1);
      expect(Math.abs(g.light - prev)).toBeLessThanOrEqual(0.1);
    }
  });
});

describe('a jittery breath reading', () => {
  it('bends the glow toward each new phase instead of jumping to it', () => {
    const g = new GlowState();
    const heart = (phase: number) => ({ breath_phase: { v: phase }, breath_bpm: { v: 6 } }) as unknown as HeartFrame;
    g.pushHeart(heart(0));
    let prev = g.scale;
    let biggest = 0;
    for (let i = 1; i <= 600; i++) {
      // Every second a new phase arrives, up to half a radian off the true one.
      if (i % 60 === 0) g.pushHeart(heart((2 * Math.PI * 6 * i) / 3600 + (i % 120 ? 0.5 : -0.5)));
      g.advance(1 / 60);
      if (i > 120) biggest = Math.max(biggest, Math.abs(g.scale - prev));
      prev = g.scale;
    }
    expect(biggest).toBeLessThan(0.0025);
  });
});
