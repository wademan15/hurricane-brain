import { describe, expect, it } from 'vitest';
import type { DepthFrame, Measured } from '../engine/frames';
import { DepthSession, DEPTH_PARAMS, robustBaseline, smooth, edgeZone } from '.';

const ok = (v: number): Measured => ({ v, why: 'ok' });
const nul = (why: Measured['why'] = 'insufficient_clean'): Measured => ({ v: null, why });

function frame(t: number, lzc: number | null, extra: Partial<DepthFrame> = {}): DepthFrame {
  return {
    kind: 'depth', schema: 1, t, window_s: 4, channels: [],
    lzc: lzc === null ? nul() : ok(lzc), mse_ci: ok(6), hfd: ok(1.5), aperiodic: ok(1.2),
    lrtc: nul('insufficient_clean'), lrtc_span_s: t,
    coupling: [{ phase_band: 'theta', amp_band: 'beta', mi: ok(0.01), chance: ok(0.004), z: ok(t > 100 ? 4 : 1), coupled: t > 100 }],
    sync: [{ a: 'TP9', b: 'TP10', wpli: ok(0.3) }],
    kuramoto: ok(0.7),
    ...extra,
  };
}

describe('depth core', () => {
  it('robust baseline and smoothing', () => {
    const b = robustBaseline([1, 2, 3, 4, 100], 0.01)!;
    expect(b.median).toBe(3);
    expect(b.scale).toBeCloseTo(1.4826, 4);
    expect(smooth(null, 2, 1, 5)).toBe(2);
    expect(smooth(2, null, 1, 5)).toBeNull();
    expect(smooth(0, 1, 5, 5)).toBeCloseTo(1 - Math.exp(-1), 9);
  });
  it('edge zones', () => {
    expect(edgeZone(null, DEPTH_PARAMS)).toBeNull();
    expect(edgeZone(0.5, DEPTH_PARAMS)).toBe('free');
    expect(edgeZone(0.6, DEPTH_PARAMS)).toBe('near');
    expect(edgeZone(0.7, DEPTH_PARAMS)).toBe('poised');
  });
});

describe('DepthSession', () => {
  it('sets the start after the first minute, then compares with it', () => {
    const s = new DepthSession();
    for (let t = 8; t < 8 + 59; t++) s.push(frame(t, 0.5 + 0.01 * ((t % 3) - 1)));
    expect(s.view()!.start.set).toBe(false);
    expect(s.view()!.measures.lzc.z).toBeNull();
    s.push(frame(67, 0.5));
    expect(s.view()!.start.set).toBe(true);
    for (let t = 68; t < 140; t++) s.push(frame(t, 0.7));
    const v = s.view()!;
    expect(v.start.set).toBe(true);
    expect(v.measures.lzc.direction).toBe('up');
    expect(v.coupling[0].coupled).toBe(true);
    const sum = s.summary()!;
    expect(sum.seconds).toBe(132);
    expect(sum.start.lzc).toBeCloseTo(0.5, 6);
    expect(sum.endZ.lzc!).toBeGreaterThan(1);
    expect(sum.coupling[0].coupledS).toBe(39);
    expect(sum.bridges[0].mean).toBeCloseTo(0.3, 9);
    expect(sum.edgeBest).toBeNull();
  });

  it('a null is not filled in and resets smoothing', () => {
    const s = new DepthSession();
    s.push(frame(1, 0.5));
    s.push(frame(2, null));
    expect(s.view()!.measures.lzc.value).toBeNull();
    expect(s.view()!.measures.lzc.why).toBe('insufficient_clean');
    s.push(frame(3, 0.9));
    expect(s.view()!.measures.lzc.value).toBe(0.9);
  });

  it('is deterministic and ignores out-of-order frames', () => {
    const run = () => {
      const s = new DepthSession();
      for (let t = 1; t < 200; t++) s.push(frame(t, 0.4 + 0.001 * t, { lrtc: t > 150 ? ok(0.7) : nul() }));
      s.push(frame(50, 0.1));
      return JSON.stringify(s.summary());
    };
    expect(run()).toBe(run());
    const s = JSON.parse(run());
    expect(s.edgePoisedS).toBe(49);
    expect(s.edgeBest).toBe(0.7);
  });
});
