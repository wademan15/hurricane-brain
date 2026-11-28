/**
 * Breath pacer timing: patterns, stages and the "lung" curve the breath guide follows.
 *
 * Pure and deterministic. The worklet runs the pacer clock (SynthCore); the main thread reads the
 * phase back through `AudioEngine.getPacer()`, or computes it with `pacerAt()` from the same timing.
 *
 * The breath guide is the one sound that is not a measurement (CLAUDE.md rule 1, labelled).
 */

import type { BreathCustomTiming, BreathGuideSettings, BreathPatternId } from './settings.ts';

/** Seconds per stage of one breath cycle. In and out are >= 1 s; holds may be 0. */
export interface BreathTiming {
  inS: number;
  holdInS: number;
  outS: number;
  holdOutS: number;
}

export type BreathStage = 'in' | 'holdIn' | 'out' | 'holdOut';

/**
 * Fixed patterns. 'rate' (even in and out at a breaths-per-minute rate, the original API) and
 * 'custom' are computed from settings by `breathTiming`.
 *
 *  box        4-4-4-4 (in, hold, out, hold), 16 s, 3.75 per minute
 *  balanced   4-4 (in, out), 8 s, 7.5 per minute
 *  478        4-7-8 (in, hold, out), 19 s, about 3.2 per minute
 *  resonance  5-5 (in, out), 10 s, 6 per minute (the usual resonance-breathing rate; the
 *             paced-breath trainer can pass the person's own rate through 'rate' or 'custom')
 */
export const BREATH_PATTERNS: Record<Exclude<BreathPatternId, 'rate' | 'custom'>, BreathTiming> = {
  box: { inS: 4, holdInS: 4, outS: 4, holdOutS: 4 },
  balanced: { inS: 4, holdInS: 0, outS: 4, holdOutS: 0 },
  '478': { inS: 4, holdInS: 7, outS: 8, holdOutS: 0 },
  resonance: { inS: 5, holdInS: 0, outS: 5, holdOutS: 0 },
};

/** The timing a breath guide setting implies. */
export function breathTiming(g: Pick<BreathGuideSettings, 'pattern' | 'bpm'> & { custom?: BreathCustomTiming }): BreathTiming {
  switch (g.pattern) {
    case 'box':
    case 'balanced':
    case '478':
    case 'resonance':
      return { ...BREATH_PATTERNS[g.pattern] };
    case 'custom': {
      const c = g.custom ?? { inS: 4, holdInS: 0, outS: 6, holdOutS: 0 };
      return { inS: c.inS, holdInS: c.holdInS, outS: c.outS, holdOutS: c.holdOutS };
    }
    default: {
      const half = 30 / g.bpm;
      return { inS: half, holdInS: 0, outS: half, holdOutS: 0 };
    }
  }
}

export const cycleSeconds = (t: BreathTiming): number => t.inS + t.holdInS + t.outS + t.holdOutS;

export interface PacerPhase {
  /** Position in the cycle, 0..1 (0 = start of the in-breath, the quiet point). */
  phase: number;
  stage: BreathStage;
  /** Position within the stage, 0..1. */
  stageProgress: number;
  /** Seconds left in the stage. */
  stageRemainingS: number;
  /**
   * Target lung volume 0..1: a raised cosine up over the in-breath, 1 while holding in, a raised
   * cosine down over the out-breath, 0 while holding out. Smooth (zero slope) at every joint.
   * This is the curve the guide's swell follows and the one a visual pacer should draw.
   */
  lung: number;
  cycleS: number;
  /** Breaths per minute this timing gives. */
  bpm: number;
}

/** The pacer at a position `phase` (0..1) of a cycle with timing `t`. Pure. */
export function pacerAt(t: BreathTiming, phase: number): PacerPhase {
  const cyc = cycleSeconds(t);
  const p = ((phase % 1) + 1) % 1;
  const x = p * cyc;
  let stage: BreathStage;
  let u: number;
  let len: number;
  let lung: number;
  if (x < t.inS) {
    stage = 'in';
    len = t.inS;
    u = x / len;
    lung = 0.5 - 0.5 * Math.cos(Math.PI * u);
  } else if (x < t.inS + t.holdInS) {
    stage = 'holdIn';
    len = t.holdInS;
    u = (x - t.inS) / len;
    lung = 1;
  } else if (x < t.inS + t.holdInS + t.outS) {
    stage = 'out';
    len = t.outS;
    u = (x - t.inS - t.holdInS) / len;
    lung = 0.5 + 0.5 * Math.cos(Math.PI * u);
  } else {
    stage = 'holdOut';
    len = t.holdOutS;
    u = len > 0 ? (x - t.inS - t.holdInS - t.outS) / len : 0;
    lung = 0;
  }
  return { phase: p, stage, stageProgress: u, stageRemainingS: Math.max(0, (1 - u) * len), lung, cycleS: cyc, bpm: 60 / cyc };
}

/** Just the lung value at `x` seconds into a cycle (no allocation; used per sample in the worklet). */
export function lungAtSeconds(t: BreathTiming, x: number): number {
  if (x < t.inS) return 0.5 - 0.5 * Math.cos((Math.PI * x) / t.inS);
  x -= t.inS;
  if (x < t.holdInS) return 1;
  x -= t.holdInS;
  if (x < t.outS) return 0.5 + 0.5 * Math.cos((Math.PI * x) / t.outS);
  return 0;
}

export const sameTiming = (a: BreathTiming, b: BreathTiming): boolean =>
  a.inS === b.inS && a.holdInS === b.holdInS && a.outS === b.outS && a.holdOutS === b.holdOutS;

/** What `AudioEngine.getPacer()` returns: the pacer as the worklet is running it. */
export interface PacerState extends PacerPhase {
  /** True while the guide is asked to sound (setting enabled, or breath feedback mode). */
  enabled: boolean;
  /** 0..1 presence of the guide sound (its on/off fade). */
  gate: number;
  pattern: BreathPatternId;
  timing: BreathTiming;
  /** Audio core time the reading refers to, seconds. */
  timeS: number;
  /** Core time at which the current cycle started (phase 0), seconds. */
  cycleStartS: number;
}
