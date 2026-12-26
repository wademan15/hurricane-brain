import { describe, expect, it } from 'vitest';
import { VIZ_STORM } from '../params.ts';
import { FrameGovernor, Pacer } from './pace.ts';

/** Reports of 0.25 s arriving `every` seconds (with jitter) into a screen drawing at `hz`; what is played in each frame. */
function play(hz: number, every: number, seconds: number, jitter: number[] = [0], stopAt = Infinity) {
  const p = new Pacer();
  let pending = 0, k = 1, nextAt = every;
  const out: number[] = [];
  for (let t = 0; t < seconds; t += 1 / hz) {
    while (t >= nextAt && t < stopAt) { pending = Math.min(VIZ_STORM.BACKLOG_MAX_S, pending + 0.25); k++; nextAt = k * every + jitter[k % jitter.length]!; }
    const s = Math.min(pending, p.advance(1 / hz, pending));
    pending -= s;
    out.push(s);
  }
  return { out, pending };
}

describe('pacing measured time', () => {
  it('moves in every frame at an even speed, at 30, 60 and 240 frames a second, with uneven arrivals', () => {
    for (const hz of [30, 60, 240]) {
      const { out } = play(hz, 0.25, 20, [0, 0.05, -0.03, 0.08, 0.01]);
      const late = out.slice(5 * hz);
      expect(Math.min(...late) * hz).toBeGreaterThan(0.7);
      expect(Math.max(...late) * hz).toBeLessThan(1.35);
      expect(late.reduce((a, b) => a + b, 0) / 15).toBeCloseTo(1, 1);
    }
  });

  it('never plays more than was measured, and stops when nothing is left', () => {
    const { out, pending } = play(60, 0.25, 12, [0], 6);
    expect(pending).toBe(0);
    expect(out.slice(-240).every((s) => s === 0)).toBe(true);
  });

  it('keeps up with a replay at four times the speed', () => {
    const { out } = play(60, 0.0625, 20);
    expect(out.slice(600).reduce((a, b) => a + b, 0) / 10).toBeCloseTo(4, 0);
  });
});

describe('frame governor', () => {
  const feed = (g: FrameGovernor, gaps: number[], seconds: number) => { let ms = 0, k = 0; while (ms < seconds * 1000) { const d = gaps[k++ % gaps.length]!; ms += d; g.push(d); } };
  it('leaves an even picture alone, also at 30 frames a second', () => {
    for (const d of [4.2, 16.7, 33.3]) { const g = new FrameGovernor(); feed(g, [d], 60); expect([g.every, g.scale]).toEqual([1, 1]); }
  });
  it('halves the drawing rate of a fast screen first, then lowers the resolution, no further than the floor', () => {
    const g = new FrameGovernor();
    feed(g, [4.2], 5);
    feed(g, [4.2, 12.5], 5);
    expect([g.every, g.scale]).toEqual([2, 1]);
    feed(g, [12.5], 60);
    expect(g.scale).toBe(VIZ_STORM.LAG_SCALE);
  });
  it('comes back to full resolution after a passing stall', () => {
    const g = new FrameGovernor();
    feed(g, [16.7], 5);
    feed(g, [16.7, 40], 9);
    expect(g.scale).toBeLessThan(1);
    feed(g, [16.7], 60);
    expect(g.scale).toBe(1);
  });
});
