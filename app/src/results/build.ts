/**
 * Building the results record. `ResultsCollector` is fed the session's frames (deterministic, by
 * frame time); `buildSessionResults` and `withHistory` are pure.
 */
import { earlierAverage, type SessionAverage } from './average';
import type { DepthResults } from '../depth/session';
import type { Frame } from '../engine/frames';
import { heartExtras, mv, type MindSummary, type SessionType } from '../mind';
import type { CascadeEvent } from '../storage/types';
import { RESULTS_SCHEMA, type AlignmentResults, type BodyResults, type BreathResults, type FocusResults, type HeartResults, type MindResults, type ProgressTotals, type Reflection, type SessionResults, type Spo2Results, type TargetResults } from './types';

/** Breath harmony band edges (Muse's published bands). */
export const HARMONY_BANDS = { medium: 0.5, high: 0.9 } as const;

interface Sec {
  hr: number | null;
  still: boolean | null;
  harmony: number | null;
  /** Heart rate zone and body zone relative to the calibration minute (engine), focus level and blood oxygen. */
  hrZone?: 'low' | 'neutral' | 'high' | null;
  bodyZone?: 'relaxed' | 'neutral' | 'active' | null;
  focus?: number | null;
  spo2?: number | null;
}

/** Zone and focus events counted from the session's heart frames (each frame carries the events since the previous one). */
export interface EventCounts {
  hrRewards: number;
  hrNewLows: number;
  hrRecoveries: number;
  bodyRewards: number;
  focusBoosts: number;
  focusRecoveries: number;
  /** The engine's focus score in the latest frame that measured it. */
  focusScore: number | null;
  /** True once a frame carried an optics block (Athena or a Classic red/infrared sensor). */
  optics: boolean;
}

const EMPTY: Sec = { hr: null, still: null, harmony: null, hrZone: null, bodyZone: null, focus: null, spo2: null };

/** Per-second heart, stillness and breath-harmony samples from heart frames. */
export class ResultsCollector {
  readonly t0: number;
  private secs = new Map<number, Sec>();
  readonly counts: EventCounts = { hrRewards: 0, hrNewLows: 0, hrRecoveries: 0, bodyRewards: 0, focusBoosts: 0, focusRecoveries: 0, focusScore: null, optics: false };
  constructor(t0: number) {
    this.t0 = t0;
  }
  push(f: Frame): void {
    if (f.kind !== 'heart' || f.t < this.t0) return;
    const k = Math.floor(f.t - this.t0);
    const x = heartExtras(f);
    const prev = this.secs.get(k);
    const hr = mv(f.hr_bpm);
    const harmony = mv(x.breath_harmony);
    const still = x.body?.still;
    // Within one second the latest measured value counts; a second never borrows from another.
    const focus = f.optics ? mv(f.optics.focus.level) : null;
    const spo2 = f.optics ? mv(f.optics.spo2.pct) : null;
    this.secs.set(k, {
      hr: hr ?? prev?.hr ?? null,
      harmony: harmony ?? prev?.harmony ?? null,
      still: typeof still === 'boolean' ? still : (prev?.still ?? null),
      hrZone: f.hr_zone?.zone ?? prev?.hrZone ?? null,
      bodyZone: f.body?.zone ?? prev?.bodyZone ?? null,
      focus: focus ?? prev?.focus ?? null,
      spo2: spo2 ?? prev?.spo2 ?? null,
    });
    const c = this.counts;
    for (const e of f.hr_zone?.events ?? []) {
      if (e.kind === 'reward') c.hrRewards++;
      else if (e.kind === 'new_low') c.hrNewLows++;
      else if (e.kind === 'recovery') c.hrRecoveries++;
    }
    for (const e of f.body?.events ?? []) if (e.kind === 'reward') c.bodyRewards++;
    if (f.optics) {
      c.optics = true;
      for (const e of f.optics.focus.events) {
        if (e.kind === 'boost') c.focusBoosts++;
        else c.focusRecoveries++;
      }
      const sc = mv(f.optics.focus.score);
      if (sc !== null) c.focusScore = sc;
    }
  }
  /** Samples in second order, up to (not including) the end second. */
  samples(tEnd: number): Sec[] {
    const kEnd = Math.max(0, Math.floor(tEnd - this.t0));
    const out: Sec[] = [];
    for (let k = 0; k < kEnd; k++) out.push(this.secs.get(k) ?? EMPTY);
    return out;
  }
}

const pct = (n: number, d: number): number | null => (d > 0 ? (100 * n) / d : null);

export function heartResults(secs: readonly Sec[], counts?: EventCounts): HeartResults | null {
  const hr = secs.map((s) => s.hr).filter((v): v is number => v !== null);
  if (!hr.length) return null;
  const z = secs.map((s) => s.hrZone ?? null).filter((v): v is 'low' | 'neutral' | 'high' => v !== null);
  const lowS = z.filter((v) => v === 'low').length;
  const highS = z.filter((v) => v === 'high').length;
  return {
    measuredS: hr.length,
    avgBpm: hr.reduce((a, b) => a + b, 0) / hr.length,
    highBpm: Math.max(...hr),
    lowBpm: Math.min(...hr),
    history: null,
    newHigh: false,
    newLow: false,
    zones: z.length
      ? { measuredS: z.length, lowS, neutralS: z.length - lowS - highS, highS, pctLow: pct(lowS, z.length), rewards: counts?.hrRewards ?? 0, newLows: counts?.hrNewLows ?? 0, recoveries: counts?.hrRecoveries ?? 0 }
      : null,
  };
}

export function focusResults(secs: readonly Sec[], counts?: EventCounts): FocusResults | null {
  const lv = secs.map((s) => s.focus ?? null).filter((v): v is number => v !== null);
  if (!lv.length && (counts?.focusScore ?? null) === null) return null;
  return {
    measuredS: lv.length,
    score: counts?.focusScore ?? null,
    meanLevel: lv.length ? lv.reduce((a, b) => a + b, 0) / lv.length : null,
    peakLevel: lv.length ? Math.max(...lv) : null,
    boosts: counts?.focusBoosts ?? 0,
    recoveries: counts?.focusRecoveries ?? 0,
  };
}

export function spo2Results(secs: readonly Sec[]): Spo2Results | null {
  const v = secs.map((s) => s.spo2 ?? null).filter((x): x is number => x !== null);
  if (!v.length) return null;
  return { measuredS: v.length, minPct: Math.min(...v), maxPct: Math.max(...v), meanPct: v.reduce((a, b) => a + b, 0) / v.length };
}

export function bodyResults(secs: readonly Sec[], counts?: EventCounts): BodyResults | null {
  let measured = 0;
  let still = 0;
  let recoveries = 0;
  let prev: boolean | null = null;
  for (const s of secs) {
    if (s.still === null) continue;
    measured++;
    if (s.still) still++;
    if (prev === false && s.still) recoveries++;
    prev = s.still;
  }
  if (!measured) return null;
  const z = secs.map((s) => s.bodyZone ?? null).filter((v): v is 'relaxed' | 'neutral' | 'active' => v !== null);
  const relaxedS = z.filter((v) => v === 'relaxed').length;
  const activeS = z.filter((v) => v === 'active').length;
  return {
    measuredS: measured, stillS: still, pctStill: pct(still, measured), recoveries,
    zones: z.length ? { measuredS: z.length, relaxedS, neutralS: z.length - relaxedS - activeS, activeS, pctRelaxed: pct(relaxedS, z.length), rewards: counts?.bodyRewards ?? 0 } : null,
  };
}

export function breathResults(secs: readonly Sec[]): BreathResults | null {
  const h = secs.map((s) => s.harmony).filter((v): v is number => v !== null);
  if (!h.length) return null;
  const lowS = h.filter((v) => v < HARMONY_BANDS.medium).length;
  const highS = h.filter((v) => v >= HARMONY_BANDS.high).length;
  const mediumS = h.length - lowS - highS;
  return {
    measuredS: h.length,
    mean: h.reduce((a, b) => a + b, 0) / h.length,
    lowS, mediumS, highS,
    pctLow: pct(lowS, h.length), pctMedium: pct(mediumS, h.length), pctHigh: pct(highS, h.length),
  };
}

export function mindResults(m: MindSummary | null): MindResults | null {
  if (!m) return null;
  const z = m.zoneS;
  const measured = z.calm + z.neutral + z.active;
  return {
    measuredS: measured, calmS: z.calm, neutralS: z.neutral, activeS: z.active, unmeasuredS: z.unmeasured, calibratingS: m.calibratingS,
    pctCalm: pct(z.calm, measured), pctNeutral: pct(z.neutral, measured), pctActive: pct(z.active, measured),
    recoveries: m.recoveries, rewards: m.rewards, longestCalmS: m.longestCalmS,
    rewardTimes: m.rewardTimes, recoveryTimes: m.recoveryTimes, timeline: m.timeline, calibration: m.calibration,
  };
}

export function alignmentResults(events: readonly CascadeEvent[] | null | undefined): AlignmentResults | null {
  if (!events) return null;
  const out: AlignmentResults = { phiS: 0, octaveS: 0, bothS: 0, events: events.length, maxPhiSteps: 0, maxOctaveSteps: 0 };
  for (const e of events) {
    if (e.kind === 'phi') out.phiS += e.durationS;
    else if (e.kind === 'octave') out.octaveS += e.durationS;
    else out.bothS += e.durationS;
    for (const p of e.parts) {
      if (p.target === 'phi') out.maxPhiSteps = Math.max(out.maxPhiSteps, p.maxSteps);
      else out.maxOctaveSteps = Math.max(out.maxOctaveSteps, p.maxSteps);
    }
  }
  return out;
}

export function totalsOf(r: Pick<SessionResults, 'durationS' | 'mind' | 'body' | 'breath'> & { focus?: FocusResults | null }): ProgressTotals {
  return {
    minutes: r.durationS / 60,
    recoveries: (r.mind?.recoveries ?? 0) + (r.body?.recoveries ?? 0),
    rewards: r.mind?.rewards ?? 0,
    pctCalm: r.mind?.pctCalm ?? null,
    pctStill: r.body?.pctStill ?? null,
    harmony: r.breath?.mean ?? null,
    pctHarmonyHigh: r.breath?.pctHigh ?? null,
    focusScore: r.focus?.score ?? null,
  };
}

export interface ResultsMeta {
  sessionId: string;
  profileId: string;
  startedAt: string;
  endedAt: string | null;
  kind: 'program' | 'free';
  programId: string | null;
  programName: string;
  sessionType: SessionType;
  completed: boolean;
  tStart: number;
  tEnd: number;
}

export function buildSessionResults(args: {
  meta: ResultsMeta;
  mind: MindSummary | null;
  collector: ResultsCollector | null;
  cascadeEvents?: readonly CascadeEvent[] | null;
  depth?: DepthResults | null;
  target?: TargetResults | null;
  average?: SessionAverage | null;
}): SessionResults {
  const { meta } = args;
  const secs = args.collector ? args.collector.samples(meta.tEnd) : [];
  const base = {
    schema: RESULTS_SCHEMA,
    sessionId: meta.sessionId, profileId: meta.profileId, startedAt: meta.startedAt, endedAt: meta.endedAt,
    kind: meta.kind, programId: meta.programId, programName: meta.programName, sessionType: meta.sessionType, completed: meta.completed,
    durationS: Math.max(0, meta.tEnd - meta.tStart),
    mind: mindResults(args.mind),
    heart: heartResults(secs, args.collector?.counts),
    body: bodyResults(secs, args.collector?.counts),
    breath: breathResults(secs),
    alignment: alignmentResults(args.cascadeEvents ?? null),
    reflection: null,
    focus: focusResults(secs, args.collector?.counts),
    spo2: spo2Results(secs),
    depth: args.depth ?? null,
    target: args.target ?? null,
    average: args.average ?? null,
  };
  return { ...base, totals: totalsOf(base) };
}

/** Add the person's earlier heart-rate extremes and target-state longest-hold bests to this record. Pure. */
export function withHistory(r: SessionResults, earlier: readonly SessionResults[]): SessionResults {
  let out = r;
  if (r.average) {
    out = { ...out, averageBefore: earlierAverage(r.average, earlier.filter((x) => x.profileId === r.profileId && x.sessionId !== r.sessionId).map((x) => x.average)) };
  }
  if (r.heart) {
    const prior = earlier.filter((x) => x.profileId === r.profileId && x.sessionId !== r.sessionId && x.heart);
    if (!prior.length) {
      out = { ...out, heart: { ...r.heart, history: { highBpm: null, lowBpm: null, sessions: 0 }, newHigh: false, newLow: false } };
    } else {
      const highs = prior.map((x) => x.heart!.highBpm).filter((v): v is number => v !== null);
      const lows = prior.map((x) => x.heart!.lowBpm).filter((v): v is number => v !== null);
      const high = highs.length ? Math.max(...highs) : null;
      const low = lows.length ? Math.min(...lows) : null;
      out = {
        ...out,
        heart: {
          ...r.heart,
          history: { highBpm: high, lowBpm: low, sessions: prior.length },
          newHigh: high !== null && r.heart.highBpm !== null && r.heart.highBpm > high,
          newLow: low !== null && r.heart.lowBpm !== null && r.heart.lowBpm < low,
        },
      };
    }
  }
  if (r.target) {
    const priorTargets = earlier
      .filter((x) => x.profileId === r.profileId && x.sessionId !== r.sessionId && x.target?.state === r.target!.state && (x.target.measuredS ?? 0) > 0)
      .map((x) => x.target!.longestS);
    const prevBest = priorTargets.length ? Math.max(...priorTargets) : null;
    out = {
      ...out,
      target: {
        ...r.target,
        previousBestLongestS: prevBest,
        newLongestBest: prevBest !== null && r.target.longestS > prevBest && r.target.longestS >= 5,
      },
    };
  }
  return out;
}

export function reflectionLabel(feeling: number | null): Reflection['label'] {
  if (feeling === null) return null;
  return feeling < 34 ? 'stressed' : feeling > 66 ? 'calm' : 'neutral';
}

export function makeReflection(feeling: number | null, writtenAt: string): Reflection {
  const f = feeling === null ? null : Math.min(100, Math.max(0, Math.round(feeling)));
  return { feeling: f, label: reflectionLabel(f), writtenAt };
}

/** Defaults for records written by an older schema (none yet). Safe to run twice. */
export function normalizeResults(r: SessionResults): SessionResults {
  const base = { ...r, reflection: r.reflection ?? null, alignment: r.alignment ?? null, mind: r.mind ?? null, heart: r.heart ?? null, body: r.body ?? null, breath: r.breath ?? null, focus: r.focus ?? null, spo2: r.spo2 ?? null, depth: r.depth ?? null, target: r.target ?? null, average: r.average ?? null, averageBefore: r.averageBefore ?? null };
  return { ...base, totals: r.totals ?? totalsOf(base) };
}
