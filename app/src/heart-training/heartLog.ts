/**
 * HeartLog: keeps the heart frames of the current session in a compact form, so assessments
 * (readiness, vagal brake, interoception) can be computed when the session finishes. It listens
 * to the FrameHub and never produces, smooths or fills in a value: nulls stay null.
 */
import type { Frame, HeartFrame } from '../engine/frames';

export interface HeartSample {
  t: number;
  source: HeartFrame['source'];
  hr: number | null;
  rmssd: number | null;
  lnRmssd: number | null;
  lnRsa: number | null;
  rsaAmp: number | null;
  vagalIndex: number | null;
  coherence: number | null;
  coherenceLevel: number | null;
  breathBpm: number | null;
  breathPhase: number | null;
  correctedFraction: number;
  /** Beats first reported in this frame. */
  beats: { t: number; ibi: number; flagged: boolean }[];
}

export function sampleOf(f: HeartFrame): HeartSample {
  return {
    t: f.t,
    source: f.source,
    hr: f.hr_bpm.v,
    rmssd: f.rmssd_ms.v,
    lnRmssd: f.vagal?.ln_rmssd.v ?? null,
    lnRsa: f.vagal?.ln_rsa.v ?? null,
    rsaAmp: f.vagal?.rsa_amp_ms.v ?? null,
    vagalIndex: f.vagal?.vagal_index.v ?? null,
    coherence: f.coherence?.score.v ?? null,
    coherenceLevel: f.coherence?.level.v ?? null,
    breathBpm: f.breath_bpm.v,
    breathPhase: f.breath_phase.v,
    correctedFraction: f.corrected_fraction,
    beats: f.beats.map((b) => ({ t: b.t, ibi: b.ibi_ms, flagged: b.flagged })),
  };
}

export interface FrameSourceLike {
  subscribe(listener: (f: Frame) => void): () => void;
}

export class HeartLog {
  private samples: HeartSample[] = [];
  private readonly maxS: number;
  private unsub: (() => void) | null = null;

  /** Keeps at most `maxS` seconds (default 3 hours) so a long free session cannot grow without bound. */
  constructor(source?: FrameSourceLike, maxS = 3 * 3600) {
    this.maxS = maxS;
    if (source) this.unsub = source.subscribe((f) => this.push(f));
  }

  push(f: Frame): void {
    if (f.kind !== 'heart') return;
    const s = sampleOf(f);
    const last = this.samples[this.samples.length - 1];
    // A new link session starts its clock again: begin a fresh log.
    if (last && s.t < last.t - 1) this.samples = [];
    this.samples.push(s);
    const cut = s.t - this.maxS;
    if (this.samples[0] && this.samples[0].t < cut) this.samples = this.samples.filter((x) => x.t >= cut);
  }

  /** Samples with t in [t0, t1] (both inclusive). */
  range(t0: number, t1: number): HeartSample[] {
    return this.samples.filter((s) => s.t >= t0 && s.t <= t1);
  }

  all(): HeartSample[] {
    return this.samples.slice();
  }

  clear(): void {
    this.samples = [];
  }

  dispose(): void {
    this.unsub?.();
    this.unsub = null;
  }
}

/** The valid sample nearest to t within tol seconds, for a field. */
export function nearest(samples: readonly HeartSample[], t: number, tol: number, pick: (s: HeartSample) => number | null): { t: number; v: number } | null {
  let best: { t: number; v: number } | null = null;
  for (const s of samples) {
    const v = pick(s);
    if (v === null || !Number.isFinite(v)) continue;
    const d = Math.abs(s.t - t);
    if (d > tol) continue;
    if (!best || d < Math.abs(best.t - t)) best = { t: s.t, v };
  }
  return best;
}

/** All beats in [t0, t1). */
export function beatsIn(samples: readonly HeartSample[], t0: number, t1: number): { t: number; ibi: number; flagged: boolean }[] {
  const out: { t: number; ibi: number; flagged: boolean }[] = [];
  for (const s of samples) for (const b of s.beats) if (b.t >= t0 && b.t < t1) out.push(b);
  out.sort((a, b) => a.t - b.t);
  return out;
}
