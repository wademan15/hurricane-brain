/**
 * Kid co-regulation: the child wears the headset, the adult gets one quiet prompt at a time.
 *
 * Grounded in parent-child physiological linkage research (grade B): calm adult voice, slow
 * out-breaths and closeness are offered, never instructions to the child. Prompts are text for a
 * screen the adult glances at; nothing is spoken and nothing beeps. Deterministic: prompts rotate
 * in order, no randomness.
 */
import { LADDER_PARAMS, type LadderParams } from './params';
import type { LadderReading, Rung } from './types';

export interface CoregPrompt {
  key: string;
  text: string;
  rung: Rung;
  t: number;
}

export const COREG_PROMPTS: Record<Exclude<Rung, 'unknown'>, { key: string; text: string }[]> = {
  activated: [
    { key: 'voice', text: 'Slow your voice and soften your face.' },
    { key: 'outbreath', text: 'Breathe out long and slow where they can hear it.' },
    { key: 'close', text: 'Sit close. No need to talk.' },
    { key: 'name', text: 'Name it gently: "Your body is busy. I am here."' },
  ],
  low: [
    { key: 'warm', text: 'Warm, quiet words. Ask how they feel.' },
    { key: 'stretch', text: 'Invite a small stretch or a sip of water.' },
    { key: 'rest', text: 'If they are drifting to sleep, let them rest.' },
  ],
  settled: [
    { key: 'enjoy', text: 'This is calm. Stay with it together.' },
    { key: 'notice', text: 'Notice what helped, so you can find it again.' },
  ],
};

export class CoregCoach {
  private lastPromptT: number | null = null;
  private counters: Record<string, number> = {};
  private lastRung: Rung | null = null;

  private readonly p: LadderParams;
  constructor(p: LadderParams = LADDER_PARAMS) {
    this.p = p;
  }

  /** A prompt to show now, or null. At most one per `promptGapS`, and only after the rung has held. */
  next(r: LadderReading): CoregPrompt | null {
    if (r.rung === 'unknown' || r.forS < this.p.promptAfterS) return null;
    const rungChanged = r.rung !== this.lastRung;
    if (!rungChanged && this.lastPromptT !== null && r.t - this.lastPromptT < this.p.promptGapS) return null;
    // A settled child needs fewer words: one prompt each time they arrive, then quiet.
    if (r.rung === 'settled' && !rungChanged) return null;
    const list = COREG_PROMPTS[r.rung];
    const i = this.counters[r.rung] ?? 0;
    this.counters[r.rung] = i + 1;
    this.lastPromptT = r.t;
    this.lastRung = r.rung;
    const pick = list[i % list.length];
    return { ...pick, rung: r.rung, t: r.t };
  }
}

/**
 * Shared calm between two people (Frontier, for a later two-headset mode): Pearson correlation of
 * two equally sampled heart-rate series, with a chance level from circular time shifts of one series
 * (the same surrogate idea the engine uses for brain-heart coupling). Null when too short.
 */
export function sharedCalm(a: number[], b: number[], minShift = 10): { r: number; chance: number; p: number } | null {
  const n = Math.min(a.length, b.length);
  if (n < 3 * minShift) return null;
  const corr = (x: number[], y: number[]) => {
    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) { mx += x[i]; my += y[i]; }
    mx /= n; my /= n;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
    return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
  };
  const A = a.slice(0, n), B = b.slice(0, n);
  const r = corr(A, B);
  const shifts: number[] = [];
  for (let s = minShift; s <= n - minShift; s++) shifts.push(corr(A, B.slice(s).concat(B.slice(0, s))));
  const chance = shifts.reduce((u, v) => u + v, 0) / shifts.length;
  const p = (shifts.filter((v) => v >= r).length + 1) / (shifts.length + 1);
  return { r, chance, p };
}
