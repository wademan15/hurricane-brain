/**
 * DepthSession: a deterministic tracker fed the depth frames of one session in order. It sets
 * the person's start (first `baselineS` seconds), smooths each measure with one declared time
 * constant, gives the live view, and sums the session up for the results page.
 */
import type { DepthFrame } from '../engine/frames';
import { DEPTH_PARAMS, type DepthParams } from './params';
import {
  bridgeViews, couplingViews, DEPTH_MEASURES, directionOf, edgeZone, robustBaseline, smooth,
  type Baseline, type DepthMeasure, type DepthView, type MeasureView,
} from './core';

export interface DepthResults {
  /** Measured seconds. */
  seconds: number;
  /** Session means of the raw per-second values (null when never measured). */
  means: Record<DepthMeasure, number | null>;
  /** Start medians (null when the start was never set). */
  start: Record<DepthMeasure, number | null>;
  /** End of session against the start, in start-scale units (mean of the last minute). */
  endZ: Record<DepthMeasure, number | null>;
  /** Highest long-range correlation reached, and seconds poised at the edge. */
  edgeBest: number | null;
  edgePoisedS: number;
  /** Per coupling pair: measured seconds, seconds coupled, best z. */
  coupling: { pair: string; measuredS: number; coupledS: number; bestZ: number | null }[];
  /** Mean left-right and front-back bridges. */
  bridges: { pair: string; mean: number | null }[];
}

export class DepthSession {
  private readonly p: DepthParams;
  private t0: number | null = null;
  private lastT: number | null = null;
  private readonly startVals: Record<DepthMeasure, number[]> = { lzc: [], mse_ci: [], hfd: [], aperiodic: [] };
  private base: Partial<Record<DepthMeasure, Baseline>> = {};
  private baseSet = false;
  private readonly sm: Record<DepthMeasure, number | null> = { lzc: null, mse_ci: null, hfd: null, aperiodic: null };
  private readonly sums: Record<DepthMeasure, { s: number; n: number }> = { lzc: { s: 0, n: 0 }, mse_ci: { s: 0, n: 0 }, hfd: { s: 0, n: 0 }, aperiodic: { s: 0, n: 0 } };
  private readonly recent: { t: number; v: Record<DepthMeasure, number | null> }[] = [];
  private seconds = 0;
  private edgeBest: number | null = null;
  private edgePoisedS = 0;
  private readonly coup = new Map<string, { measuredS: number; coupledS: number; bestZ: number | null }>();
  private readonly br = new Map<string, { s: number; n: number }>();
  private latest: DepthView | null = null;

  constructor(params: DepthParams = DEPTH_PARAMS) {
    this.p = params;
  }

  push(d: DepthFrame): void {
    if (this.lastT !== null && d.t <= this.lastT) return;
    const dt = this.lastT === null ? 0 : d.t - this.lastT;
    this.lastT = d.t;
    if (this.t0 === null) this.t0 = d.t;
    const p = this.p;
    const inStart = d.t - this.t0 < p.baselineS;
    let any = false;
    const raw: Record<DepthMeasure, number | null> = { lzc: null, mse_ci: null, hfd: null, aperiodic: null };
    for (const m of DEPTH_MEASURES) {
      const v = d[m].v;
      raw[m] = v;
      this.sm[m] = smooth(this.sm[m], v, dt, p.tauS);
      if (v === null) continue;
      any = true;
      this.sums[m].s += v;
      this.sums[m].n += 1;
      if (inStart) this.startVals[m].push(v);
    }
    if (any) this.seconds += 1;
    // The start closes on its last second (frames come once a second), so it is set as soon as it is full.
    if (!this.baseSet && d.t - this.t0 >= p.baselineS - 1) this.setBase();
    this.recent.push({ t: d.t, v: raw });
    while (this.recent.length && d.t - this.recent[0].t >= 60) this.recent.shift();

    const ez = edgeZone(d.lrtc.v, p);
    if (d.lrtc.v !== null) {
      this.edgeBest = this.edgeBest === null ? d.lrtc.v : Math.max(this.edgeBest, d.lrtc.v);
      if (ez === 'poised') this.edgePoisedS += 1;
    }
    const cv = couplingViews(d);
    for (const c of cv) {
      const e = this.coup.get(c.pair) ?? { measuredS: 0, coupledS: 0, bestZ: null };
      if (c.z !== null) {
        e.measuredS += 1;
        if (c.coupled) e.coupledS += 1;
        e.bestZ = e.bestZ === null ? c.z : Math.max(e.bestZ, c.z);
      }
      this.coup.set(c.pair, e);
    }
    const bv = bridgeViews(d);
    for (const b of bv) {
      const e = this.br.get(b.pair) ?? { s: 0, n: 0 };
      if (b.wpli !== null) {
        e.s += b.wpli;
        e.n += 1;
      }
      this.br.set(b.pair, e);
    }
    const measures = {} as Record<DepthMeasure, MeasureView>;
    for (const m of DEPTH_MEASURES) {
      const b = this.base[m];
      const v = this.sm[m];
      const z = b && v !== null ? (v - b.median) / b.scale : null;
      measures[m] = { value: v, why: d[m].why, z, direction: directionOf(z, p.movedZ) };
    }
    this.latest = {
      t: d.t,
      measures,
      edge: { value: d.lrtc.v, zone: ez, spanS: d.lrtc_span_s, needS: p.edgeNeedS, why: d.lrtc.why },
      coupling: cv,
      bridges: bv,
      chorus: d.kuramoto.v,
      start: { n: this.startVals.lzc.length, set: this.baseSet },
    };
  }

  private setBase(): void {
    this.baseSet = true;
    for (const m of DEPTH_MEASURES) {
      const vals = this.startVals[m];
      if (vals.length >= this.p.baselineMinN) {
        const b = robustBaseline(vals, this.p.minScale[m]);
        if (b) this.base[m] = b;
      }
    }
  }

  view(): DepthView | null {
    return this.latest;
  }

  summary(): DepthResults | null {
    if (this.lastT === null) return null;
    const means = {} as Record<DepthMeasure, number | null>;
    const start = {} as Record<DepthMeasure, number | null>;
    const endZ = {} as Record<DepthMeasure, number | null>;
    for (const m of DEPTH_MEASURES) {
      means[m] = this.sums[m].n ? this.sums[m].s / this.sums[m].n : null;
      const b = this.base[m];
      start[m] = b ? b.median : null;
      const last = this.recent.map((r) => r.v[m]).filter((v): v is number => v !== null);
      endZ[m] = b && last.length ? (last.reduce((a, c) => a + c, 0) / last.length - b.median) / b.scale : null;
    }
    return {
      seconds: this.seconds,
      means, start, endZ,
      edgeBest: this.edgeBest,
      edgePoisedS: this.edgePoisedS,
      coupling: [...this.coup.entries()].map(([pair, e]) => ({ pair, ...e })),
      bridges: [...this.br.entries()].map(([pair, e]) => ({ pair, mean: e.n ? e.s / e.n : null })),
    };
  }
}
