/**
 * The sentic cycle: a guided sequence of feelings, each expressed by one press per soft cue,
 * cues at seeded random intervals (Clynes: 3 to 15 s, random so the press is not a reflex).
 *
 * Pure and deterministic: the caller passes time, presses and engine frames; the runner returns
 * events and a record. With a headset, each phase's brain and heart measurements become labelled
 * blocks for the existing personal signature learner (training/signatures.ts): every feeling is a
 * 'state' block and the opening stillness is its 'contrast'.
 */
import type { Frame } from '../engine/frames';
import { compileField, createRng, type FrameContext, type Rng, type SignatureBlock } from '../training';
import { F } from '../training/programs/common';
import type { Acton } from './capture';
import { CYCLE_SETS, FEELINGS, type CycleSetId, type SenticFeelingId } from './forms';
import { SENTIC_PARAMS as P } from './params';
import { actonShape, addToPersonal, fidelity, targetShape, type Fidelity, type PersonalForm, type Shape } from './shape';

/** Brain and heart fields recorded per phase (the emotion programs' observed set). */
export const SENTIC_FIELDS: string[] = [F.alphaT, F.thetaT, F.betaT, F.alphaF, F.asymmetry, F.emg, F.hr, F.rmssd, F.resStrength];

export interface CycleOptions {
  set: CycleSetId;
  /** Seconds per feeling. */
  phaseS: number;
  /** Seconds for the opening stillness. */
  neutralS: number;
  /** Cue spacing range, seconds. The lower edge stretches for long forms so each press can finish. */
  cueMinS: number;
  cueMaxS: number;
  seed: number;
  /** The person's own forms so far. */
  personal?: Partial<Record<SenticFeelingId, PersonalForm>>;
  /** Only presses at least this faithful refine the personal form. */
  learnFrom?: number;
}

export type CycleEvent =
  | { type: 'phase'; t: number; index: number; feeling: SenticFeelingId; endsAt: number }
  | { type: 'cue'; t: number; feeling: SenticFeelingId; n: number }
  | { type: 'end'; t: number };

export interface PhaseRecord {
  feeling: SenticFeelingId;
  startT: number;
  endT: number;
  presses: number;
  cues: number;
  meanFidelity: number | null;
  bestFidelity: number | null;
  /** How alike the presses were to each other (mean pairwise correlation of their shapes), -1..1. */
  consistency: number | null;
  meanDurationS: number | null;
  /** Mean of each field over the phase's clean windows. */
  physio: Record<string, number | null>;
  windows: Record<string, number | null>[];
}

interface PhaseAcc {
  feeling: SenticFeelingId;
  startT: number;
  endT: number;
  cues: number;
  shapes: Shape[];
  scores: number[];
  windows: Record<string, number | null>[];
  win: { start: number; sums: Record<string, number>; counts: Record<string, number> } | null;
}

export class SenticCycle {
  readonly feelings: SenticFeelingId[];
  readonly totalS: number;
  private readonly opts: Required<Omit<CycleOptions, 'personal'>>;
  private readonly rng: Rng;
  private readonly phases: PhaseAcc[];
  private personal: Partial<Record<SenticFeelingId, PersonalForm>>;
  private index = -1;
  private nextCueT = 0;
  private cueN = 0;
  private ended = false;
  private readonly events: CycleEvent[] = [];
  private readonly ctx: FrameContext = { now: 0, slow: null, fast: null, heart: null };
  private readonly fields = SENTIC_FIELDS.map((p) => compileField(p));

  constructor(opts: CycleOptions) {
    this.opts = { learnFrom: 0.55, ...opts } as Required<Omit<CycleOptions, 'personal'>>;
    this.rng = createRng(opts.seed);
    this.personal = { ...(opts.personal ?? {}) };
    this.feelings = [...CYCLE_SETS[opts.set].feelings];
    let t = 0;
    this.phases = this.feelings.map((feeling) => {
      const len = feeling === 'neutral' ? opts.neutralS : opts.phaseS;
      const p: PhaseAcc = { feeling, startT: t, endT: t + len, cues: 0, shapes: [], scores: [], windows: [], win: null };
      t += len;
      return p;
    });
    this.totalS = t;
  }

  current(): { index: number; feeling: SenticFeelingId; startT: number; endT: number } | null {
    const p = this.phases[this.index];
    return p ? { index: this.index, feeling: p.feeling, startT: p.startT, endT: p.endT } : null;
  }

  isFinished(): boolean {
    return this.ended;
  }

  /** The target shape for the current feeling (classic blended with personal). */
  target(): Shape | null {
    const p = this.phases[this.index];
    return p ? targetShape(p.feeling, this.personal[p.feeling] ?? null) : null;
  }

  private cueGap(feeling: SenticFeelingId): number {
    const minS = Math.max(this.opts.cueMinS, FEELINGS[feeling].form.durationS * 1.5 + 1.5);
    const maxS = Math.max(minS + 1, this.opts.cueMaxS);
    return minS + this.rng.next() * (maxS - minS);
  }

  /** Move the clock to `t` (seconds since the cycle began) and queue any phase changes and cues. */
  advance(t: number): void {
    if (this.ended) return;
    while (!this.ended) {
      const cur = this.phases[this.index];
      if (!cur || t >= cur.endT) {
        if (cur) this.closeWindow(cur);
        this.index++;
        const next = this.phases[this.index];
        if (!next) {
          this.ended = true;
          this.events.push({ type: 'end', t: this.totalS });
          return;
        }
        this.events.push({ type: 'phase', t: next.startT, index: this.index, feeling: next.feeling, endsAt: next.endT });
        // First cue after a short arrival pause so the feeling can come.
        this.nextCueT = next.startT + Math.min(6, (next.endT - next.startT) / 4);
        continue;
      }
      if (t >= this.nextCueT && this.nextCueT < cur.endT - FEELINGS[cur.feeling].form.durationS) {
        cur.cues++;
        this.events.push({ type: 'cue', t: this.nextCueT, feeling: cur.feeling, n: ++this.cueN });
        this.nextCueT += this.cueGap(cur.feeling);
        continue;
      }
      return;
    }
  }

  /** Stop early: keep what was done, without walking through the remaining feelings. */
  end(): void {
    if (this.ended) return;
    const cur = this.phases[this.index];
    if (cur) this.closeWindow(cur);
    this.ended = true;
  }

  drainEvents(): CycleEvent[] {
    return this.events.splice(0, this.events.length);
  }

  /** Score one press against the current feeling. Null outside a phase. */
  press(a: Acton): Fidelity | null {
    const p = this.phases[this.index];
    if (!p || this.ended) return null;
    const s = actonShape(a);
    const fid = fidelity(s, targetShape(p.feeling, this.personal[p.feeling] ?? null));
    p.shapes.push(s);
    p.scores.push(fid.score);
    if (fid.score >= this.opts.learnFrom) this.personal[p.feeling] = addToPersonal(this.personal[p.feeling] ?? null, s);
    return fid;
  }

  /** Feed an engine frame, stamped with cycle time `t`. */
  pushFrame(frame: Frame, t: number): void {
    if (frame.kind === 'slow') this.ctx.slow = frame;
    else if (frame.kind === 'heart') this.ctx.heart = frame;
    else if (frame.kind === 'fast') this.ctx.fast = frame;
    else return;
    this.ctx.now = frame.t;
    if (frame.kind === 'fast') return;
    const p = this.phases[this.index];
    if (!p || t < p.startT + Math.min(P.phaseSettleS, (p.endT - p.startT) / 3)) return;
    if (p.win && t - p.win.start >= P.physioWindowS) this.closeWindow(p);
    if (!p.win) p.win = { start: t, sums: {}, counts: {} };
    for (const f of this.fields) {
      if (!f.kinds.includes(frame.kind)) continue;
      const m = f.resolve(this.ctx);
      if (m.v === null || !Number.isFinite(m.v)) continue;
      p.win.sums[f.path] = (p.win.sums[f.path] ?? 0) + m.v;
      p.win.counts[f.path] = (p.win.counts[f.path] ?? 0) + 1;
    }
  }

  private closeWindow(p: PhaseAcc): void {
    if (!p.win) return;
    const w: Record<string, number | null> = {};
    let any = false;
    for (const f of this.fields) {
      const c = p.win.counts[f.path] ?? 0;
      w[f.path] = c ? p.win.sums[f.path] / c : null;
      if (c) any = true;
    }
    if (any) p.windows.push(w);
    p.win = null;
  }

  personalForms(): Partial<Record<SenticFeelingId, PersonalForm>> {
    return { ...this.personal };
  }

  phaseRecords(): PhaseRecord[] {
    return this.phases.filter((_, i) => i <= this.index).map((p) => {
      const n = p.scores.length;
      const meanOf = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
      const physio: Record<string, number | null> = {};
      for (const f of this.fields) physio[f.path] = meanOf(p.windows.map((w) => w[f.path]).filter((x): x is number => x !== null));
      return {
        feeling: p.feeling, startT: p.startT, endT: p.endT, presses: n, cues: p.cues,
        meanFidelity: meanOf(p.scores), bestFidelity: n ? Math.max(...p.scores) : null,
        consistency: shapeConsistency(p.shapes), meanDurationS: meanOf(p.shapes.map((s) => s.durationS)),
        physio, windows: p.windows,
      };
    });
  }

  /**
   * Labelled blocks for the signature learner, keyed by state id `sentic_<feeling>`.
   * Each feeling phase is a 'state' block; the opening stillness is the 'contrast' for each.
   */
  signatureBlocks(sessionId: string, day: string): Record<string, SignatureBlock[]> {
    const recs = this.phaseRecords().filter((r) => r.windows.length >= P.physioMinWindows);
    const neutral = recs.find((r) => r.feeling === 'neutral');
    const out: Record<string, SignatureBlock[]> = {};
    if (!neutral) return out;
    const block = (r: PhaseRecord, label: 'state' | 'contrast'): SignatureBlock => ({ sessionId, day, label, features: r.physio, windows: r.windows });
    for (const r of recs) {
      if (r.feeling === 'neutral') continue;
      out[senticState(r.feeling)] = [block(neutral, 'contrast'), block(r, 'state')];
    }
    return out;
  }
}

export const senticState = (f: SenticFeelingId) => `sentic_${f}`;

function shapeConsistency(shapes: Shape[]): number | null {
  if (shapes.length < 2) return null;
  let sum = 0, n = 0;
  for (let i = 0; i < shapes.length; i++) for (let j = i + 1; j < shapes.length; j++) {
    const a = shapes[i].v, b = shapes[j].v;
    const ma = a.reduce((s, x) => s + x, 0) / a.length, mb = b.reduce((s, x) => s + x, 0) / b.length;
    let sab = 0, saa = 0, sbb = 0;
    for (let k = 0; k < a.length; k++) { const da = a[k] - ma, db = b[k] - mb; sab += da * db; saa += da * da; sbb += db * db; }
    if (saa > 1e-9 && sbb > 1e-9) { sum += sab / Math.sqrt(saa * sbb); n++; }
  }
  return n ? sum / n : null;
}

/** Rng is re-exported for tests that need the same cue schedule. */
export type { Rng };
