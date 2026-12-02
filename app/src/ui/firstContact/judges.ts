/**
 * The first-contact judges: pure step functions over engine frames and link events, and the
 * verdict of each step. Every pass or fail is computed from measured values; a step with nothing
 * measured says so ("not measured") instead of passing. Times come from the engine's frame clock
 * (session seconds) or from the wall clock the caller passes in; nothing is assumed in between.
 */
import type { BandName, ChannelQuality, HeartFrame, SlowFrame } from '../../engine/frames';
import { allUsable, fitQuality, muscleOk, NO_HOLD, stepFitHold, type FitHold } from '../state/fit';
import { FC_PARAMS } from './params';

export type StepId = 'prepare' | 'found' | 'table' | 'fit' | 'ear' | 'jaw' | 'blink' | 'eyes' | 'heart' | 'drop';
export type Outcome = 'pass' | 'note' | 'fail' | 'not_measured' | 'skipped';

export interface StepResult {
  id: StepId;
  outcome: Outcome;
  /** One short line for the result card. */
  line: string;
  /** Wall time the step took, ms, or null when it was skipped. */
  ms: number | null;
  /** The measured numbers behind the verdict (null: not measured). */
  numbers: Record<string, number | null>;
}

const fin = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const sec = (s: number) => `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
const WHERE: Record<string, string> = { TP9: 'left ear', AF7: 'left forehead', AF8: 'right forehead', TP10: 'right ear' };
export const whereOf = (name: string) => WHERE[name] ?? name;

/** A channel whose contact was actually judged (not still warming up, not absent). */
const judged = (q: ChannelQuality) => q.why !== 'warming_up' && q.why !== 'no_data';

// ---- 2 Found ---------------------------------------------------------------------------------

/**
 * Time from choosing the headset to its first EEG sample (measured on this screen), or, when the
 * flow opened on a live link, the headset log's time from the tap.
 */
export function judgeFound(m: { chooseToFirstMs: number | null; tapToFirstMs: number | null }): Omit<StepResult, 'ms'> {
  const ms = fin(m.chooseToFirstMs) ? m.chooseToFirstMs : fin(m.tapToFirstMs) ? m.tapToFirstMs : null;
  const numbers = { chooseToFirstMs: m.chooseToFirstMs, tapToFirstMs: m.tapToFirstMs };
  if (ms === null) return { id: 'found', outcome: 'not_measured', line: 'First sample not timed', numbers };
  const s = sec(ms / 1000);
  if (ms < FC_PARAMS.foundPassMs) return { id: 'found', outcome: 'pass', line: `Streaming in ${s}`, numbers };
  if (ms > FC_PARAMS.foundSlowMs) return { id: 'found', outcome: 'note', line: `Streaming in ${s}: replies slow`, numbers };
  return { id: 'found', outcome: 'note', line: `Streaming in ${s}: slower than 5 s`, numbers };
}

// ---- 3 On the table --------------------------------------------------------------------------

export interface TableAcc {
  /** Slow frames in which at least one sensor's contact was judged. */
  judgedFrames: number;
  /** Sensors that turned usable while the headset lay on the table, in order. */
  usable: string[];
}
export const NO_TABLE: TableAcc = { judgedFrames: 0, usable: [] };

export function stepTable(acc: TableAcc, slow: SlowFrame): TableAcc {
  const q = fitQuality(slow);
  if (!q.some(judged)) return acc;
  const usable = [...acc.usable];
  for (const c of q) if (c.usable && !usable.includes(c.name)) usable.push(c.name);
  return { judgedFrames: acc.judgedFrames + 1, usable };
}

export function judgeTable(acc: TableAcc): Omit<StepResult, 'ms'> {
  const numbers = { frames: acc.judgedFrames, usableSensors: acc.usable.length };
  if (acc.usable.length) return { id: 'table', outcome: 'fail', line: `Quality check failed: ${acc.usable.join(', ')} usable off the head`, numbers };
  if (acc.judgedFrames < FC_PARAMS.tableMinFrames) return { id: 'table', outcome: 'not_measured', line: 'Contact not measured', numbers };
  return { id: 'table', outcome: 'pass', line: 'No sensor usable off the head', numbers };
}

// ---- 4 Put it on: fit ------------------------------------------------------------------------

export interface FitAcc {
  t0: number | null;
  /** Frame time all four sensors were first usable together. */
  goodAt: number | null;
}
export const NO_FIT: FitAcc = { t0: null, goodAt: null };

export function stepFit(acc: FitAcc, slow: SlowFrame): FitAcc {
  const t0 = acc.t0 ?? slow.t;
  if (acc.goodAt !== null) return acc;
  return { t0, goodAt: allUsable(slow) ? slow.t : null };
}

export function judgeFit(acc: FitAcc, timedOut: boolean): Omit<StepResult, 'ms'> | null {
  if (acc.goodAt !== null && acc.t0 !== null) {
    const s = acc.goodAt - acc.t0;
    return { id: 'fit', outcome: 'pass', line: `All four usable in ${sec(s)}`, numbers: { toAllUsableS: s } };
  }
  if (!timedOut) return null;
  return { id: 'fit', outcome: acc.t0 === null ? 'not_measured' : 'fail', line: acc.t0 === null ? 'Contact not measured' : 'Not all four usable', numbers: { toAllUsableS: null } };
}

// ---- 4a Lift the left ear pad ---------------------------------------------------------------

export interface EarAcc {
  t0: number | null;
  /** The left ear was seen usable after the prompt (so a later loss is the lift). */
  sawUsable: boolean;
  /** The sensor the hint names first (the first unusable one, in the hint's order), and when. */
  named: string | null;
  namedAt: number | null;
}
export const NO_EAR: EarAcc = { t0: null, sawUsable: false, named: null, namedAt: null };

export function stepEar(acc: EarAcc, slow: SlowFrame): EarAcc {
  const t0 = acc.t0 ?? slow.t;
  if (acc.named !== null) return acc;
  const q = fitQuality(slow);
  const tp9 = q.find((c) => c.name === 'TP9');
  if (!tp9) return { ...acc, t0 };
  if (!acc.sawUsable) return { ...acc, t0, sawUsable: tp9.usable };
  const bad = q.find((c) => !c.usable && judged(c));
  return bad ? { ...acc, t0, named: bad.name, namedAt: slow.t } : { ...acc, t0 };
}

export function judgeEar(acc: EarAcc, timedOut: boolean): Omit<StepResult, 'ms'> | null {
  if (acc.named !== null && acc.namedAt !== null && acc.t0 !== null) {
    const s = acc.namedAt - acc.t0;
    const numbers = { namedAfterS: s };
    if (acc.named === 'TP9') return { id: 'ear', outcome: 'pass', line: `Left ear named after ${sec(s)}`, numbers };
    return { id: 'ear', outcome: 'note', line: `Named the ${whereOf(acc.named)} first`, numbers };
  }
  if (!timedOut) return null;
  if (acc.t0 === null) return { id: 'ear', outcome: 'not_measured', line: 'Contact not measured', numbers: { namedAfterS: null } };
  return { id: 'ear', outcome: 'note', line: acc.sawUsable ? 'Left ear not named' : 'Left ear was not usable to begin with', numbers: { namedAfterS: null } };
}

/** The sensor the fit hint names now (the first unusable judged one), or null. */
export function namedSensor(slow: SlowFrame | null): string | null {
  if (!slow) return null;
  return fitQuality(slow).find((c) => !c.usable && judged(c))?.name ?? null;
}

// ---- 4b Clench the jaw ------------------------------------------------------------------------

/** Highest muscle level over the four sensors, dB above background; null when none was measured. */
export function peakEmg(slow: SlowFrame): number | null {
  const v = fitQuality(slow).map((q) => q.emg_db).filter(fin);
  return v.length ? Math.max(...v) : null;
}

export interface JawAcc {
  /** Muscle levels before the prompt: [frame time, dB]. */
  before: [number, number][];
  promptT: number | null;
  peak: number | null;
  /** Frame time the "soften your jaw" hint would first show, after the prompt. */
  softenAt: number | null;
  muscleSeen: boolean;
}
export const NO_JAW: JawAcc = { before: [], promptT: null, peak: null, softenAt: null, muscleSeen: false };

/** Before the prompt (`prompted` false) frames build the reference; after it they are judged. */
export function stepJaw(acc: JawAcc, slow: SlowFrame, prompted: boolean, maxEmgDb: number): JawAcc {
  const e = peakEmg(slow);
  if (!prompted) {
    if (e === null) return acc;
    const keep = acc.before.filter(([t]) => slow.t - t < FC_PARAMS.jawBaselineS);
    return { ...acc, before: [...keep, [slow.t, e]] };
  }
  const promptT = acc.promptT ?? slow.t;
  const peak = e === null ? acc.peak : acc.peak === null ? e : Math.max(acc.peak, e);
  const soften = fitQuality(slow).some((q) => !muscleOk(q, maxEmgDb));
  const muscle = fitQuality(slow).some((q) => q.artifacts.includes('muscle'));
  return { ...acc, promptT, peak, softenAt: acc.softenAt ?? (soften ? slow.t : null), muscleSeen: acc.muscleSeen || muscle };
}

/**
 * Passes only when the muscle level rose at least `jawMinRiseDb` above the relaxed reference
 * recorded before the prompt and the "soften" hint showed. A jaw that was already tense before the
 * prompt cannot pass on that alone.
 */
export function judgeJaw(acc: JawAcc, timedOut: boolean): Omit<StepResult, 'ms'> | null {
  const ref = acc.before.length ? median(acc.before.map(([, v]) => v)) : null;
  const rise = acc.peak !== null && ref !== null ? acc.peak - ref : null;
  const numbers = { referenceDb: ref, peakDb: acc.peak, riseDb: rise, softenAfterS: acc.softenAt !== null && acc.promptT !== null ? acc.softenAt - acc.promptT : null };
  const up = (r: number) => `Muscle up ${r.toFixed(1)} dB`;
  if (acc.softenAt !== null && rise !== null && rise >= FC_PARAMS.jawMinRiseDb) return { id: 'jaw', outcome: 'pass', line: `${up(rise)}: "soften" shown`, numbers };
  if (!timedOut) return null;
  if (acc.peak === null) return { id: 'jaw', outcome: 'not_measured', line: 'Muscle not measured', numbers };
  if (rise === null) return { id: 'jaw', outcome: 'not_measured', line: 'No relaxed reference', numbers };
  if (rise < FC_PARAMS.jawMinRiseDb) return { id: 'jaw', outcome: 'fail', line: `${up(rise)}, under ${FC_PARAMS.jawMinRiseDb} dB`, numbers };
  return { id: 'jaw', outcome: 'note', line: `${up(rise)}, no "soften"`, numbers };
}

// ---- 4c Blink hard ten times ------------------------------------------------------------------

export interface BlinkAcc {
  hold: FitHold;
  /** The fit hold was running and started again from zero. */
  resets: number;
  frames: number;
  /** Slow frames with a blink flagged at a forehead sensor (AF7 or AF8). */
  blinkFrames: number;
}
export const NO_BLINK: BlinkAcc = { hold: NO_HOLD, resets: 0, frames: 0, blinkFrames: 0 };
const FOREHEAD = ['AF7', 'AF8'];

export function stepBlink(acc: BlinkAcc, slow: SlowFrame, maxEmgDb: number): BlinkAcc {
  const hold = stepFitHold(acc.hold, slow, maxEmgDb);
  const reset = acc.hold.goodSinceT !== null && (hold.goodSinceT === null || hold.goodSinceT !== acc.hold.goodSinceT);
  const blink = slow.quality.some((q) => FOREHEAD.includes(q.name) && q.artifacts.includes('blink'));
  return { hold, resets: acc.resets + (reset ? 1 : 0), frames: acc.frames + 1, blinkFrames: acc.blinkFrames + (blink ? 1 : 0) };
}

/**
 * Blinks must be seen at the forehead (so the detector works) and the fit hold must survive them
 * (so blinking does not throw away a good fit): at most `blinkMaxResets` restarts.
 */
export function judgeBlink(acc: BlinkAcc): Omit<StepResult, 'ms'> {
  const numbers = { ringResets: acc.resets, blinkFrames: acc.blinkFrames };
  if (!acc.frames) return { id: 'blink', outcome: 'not_measured', line: 'Contact not measured', numbers };
  if (acc.blinkFrames < FC_PARAMS.blinkMinFrames) return { id: 'blink', outcome: 'fail', line: 'No blinks seen at the forehead', numbers };
  if (acc.resets > FC_PARAMS.blinkMaxResets) return { id: 'blink', outcome: 'fail', line: `Blinks seen, fit reset ${acc.resets}×`, numbers };
  return { id: 'blink', outcome: 'pass', line: acc.resets ? `Blinks seen, fit reset ${acc.resets}×` : 'Blinks seen, fit held', numbers };
}

// ---- 5 Eyes -----------------------------------------------------------------------------------

export type EyesPhase = 'open' | 'closed' | 'reopen';

/** 8-12 Hz power above the fitted background at the temporal pair (else all sensors), dB, or null. */
export function alphaDb(slow: SlowFrame): number | null {
  return alphaMeasured(slow)?.v ?? null;
}

/** The same value with the engine's standard error (null when it gives none). */
export function alphaMeasured(slow: SlowFrame): { v: number; se: number | null } | null {
  const sp = slow.spectra.find((s) => s.site === 'temporal' && s.why === 'ok') ?? slow.spectra.find((s) => s.site === 'all' && s.why === 'ok');
  const b: BandName = 'alpha';
  const m = (sp?.bands_fixed ?? sp?.bands)?.[b]?.above_bg_db;
  return m && fin(m.v) ? { v: m.v, se: fin(m.se) ? m.se : null } : null;
}

export interface EyesAcc {
  /** `se`: the engine's standard error of that frame's value, dB, when it gives one. */
  samples: { phase: EyesPhase; dt: number; settle: number; v: number; se: number | null }[];
}
export const NO_EYES: EyesAcc = { samples: [] };

/** `phaseT0`: frame time the phase began. A frame counts once the slow window lies wholly inside the phase. */
export function stepEyes(acc: EyesAcc, slow: SlowFrame, phase: EyesPhase, phaseT0: number): EyesAcc {
  const a = alphaMeasured(slow);
  if (a === null) return acc;
  return { samples: [...acc.samples, { phase, dt: slow.t - phaseT0, settle: slow.window_s, v: a.v, se: a.se }] };
}

export interface PhaseStat {
  mean: number;
  /** Frames used (settled ones only). */
  n: number;
  /** Independent windows the frames span: (span + window) / window, at most n. */
  nEff: number;
  /** Standard error of the mean, dB: the larger of the frames' spread and the engine's per-frame error, over sqrt(nEff). */
  se: number;
}

/** Each phase's settled frames: mean, independent sample count, standard error. Null when too few. */
export function eyesStats(acc: EyesAcc): Record<EyesPhase, PhaseStat | null> {
  const out = { open: null, closed: null, reopen: null } as Record<EyesPhase, PhaseStat | null>;
  for (const p of ['open', 'closed', 'reopen'] as EyesPhase[]) {
    const s = acc.samples.filter((x) => x.phase === p && x.dt >= x.settle);
    if (s.length < FC_PARAMS.eyesMinFrames) continue;
    const v = s.map((x) => x.v);
    const m = mean(v);
    const sd = Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length - 1));
    const fse = s.map((x) => x.se).filter(fin);
    const noise = Math.max(sd, fse.length ? median(fse) : 0);
    const w = Math.max(...s.map((x) => x.settle));
    const span = Math.max(...s.map((x) => x.dt)) - Math.min(...s.map((x) => x.dt));
    const nEff = Math.min(s.length, w > 0 ? (span + w) / w : s.length);
    out[p] = { mean: m, n: s.length, nEff, se: noise / Math.sqrt(nEff) };
  }
  return out;
}

export function eyesMeans(acc: EyesAcc): Record<EyesPhase, number | null> {
  const st = eyesStats(acc);
  return { open: st.open?.mean ?? null, closed: st.closed?.mean ?? null, reopen: st.reopen?.mean ?? null };
}

/** A change between two phases and how many standard errors of the difference it is (null when the noise is zero). */
function change(a: PhaseStat, b: PhaseStat): { db: number; se: number; z: number | null } {
  const db = a.mean - b.mean;
  const se = Math.sqrt(a.se ** 2 + b.se ** 2);
  return { db, se, z: se > 0 ? db / se : null };
}

export function judgeEyes(acc: EyesAcc): Omit<StepResult, 'ms'> {
  const st = eyesStats(acc);
  const rise = st.closed && st.open ? change(st.closed, st.open) : null;
  const fall = st.closed && st.reopen ? change(st.closed, st.reopen) : null;
  const numbers = {
    openDb: st.open?.mean ?? null, closedDb: st.closed?.mean ?? null, reopenDb: st.reopen?.mean ?? null,
    riseDb: rise?.db ?? null, fallDb: fall?.db ?? null,
    riseSeDb: rise?.se ?? null, fallSeDb: fall?.se ?? null, riseZ: rise?.z ?? null, fallZ: fall?.z ?? null,
    openN: st.open?.nEff ?? null, closedN: st.closed?.nEff ?? null, reopenN: st.reopen?.nEff ?? null,
  };
  if (!rise || !fall) return { id: 'eyes', outcome: 'not_measured', line: 'Alpha not measured', numbers };
  if (rise.z === null || fall.z === null) return { id: 'eyes', outcome: 'not_measured', line: 'Alpha noise not measured', numbers };
  const sgn = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)} dB`;
  // The size of each change in standard errors; its direction is in the signed dB beside it.
  const times = (z: number) => `${Math.abs(z).toFixed(1)}× noise`;
  const line = `Closed ${sgn(rise.db)}, ${times(rise.z)} · opened ${sgn(-fall.db)}, ${times(fall.z)}`;
  const real = (c: { db: number; z: number | null }) => c.db >= FC_PARAMS.alphaChangeDb && c.z !== null && c.z >= FC_PARAMS.eyesMinZ;
  const r = real(rise);
  const f = real(fall);
  return { id: 'eyes', outcome: r && f ? 'pass' : r || f ? 'note' : 'fail', line, numbers };
}

// ---- 6 Heart ----------------------------------------------------------------------------------

export interface HeartAcc {
  t0: number | null;
  t1: number | null;
  bpm: number[];
}
export const NO_HEART: HeartAcc = { t0: null, t1: null, bpm: [] };

/** Collect the engine's measured heart rate of frames inside [t0, t1] (session seconds). */
export function stepHeart(acc: HeartAcc, heart: HeartFrame): HeartAcc {
  if (acc.t0 === null || heart.t < acc.t0 || (acc.t1 !== null && heart.t > acc.t1)) return acc;
  return fin(heart.hr_bpm.v) ? { ...acc, bpm: [...acc.bpm, heart.hr_bpm.v] } : acc;
}

export function heartMean(acc: HeartAcc): number | null {
  return acc.bpm.length ? mean(acc.bpm) : null;
}

export function judgeHeart(acc: HeartAcc, countBpm: number | null): Omit<StepResult, 'ms'> {
  const m = heartMean(acc);
  const diff = m !== null && fin(countBpm) ? countBpm - m : null;
  const numbers = { engineBpm: m, countBpm: fin(countBpm) ? countBpm : null, diffBpm: diff };
  if (m === null) return { id: 'heart', outcome: 'not_measured', line: 'Pulse not measured', numbers };
  if (diff === null) return { id: 'heart', outcome: 'skipped', line: `Engine ${Math.round(m)} bpm, no count`, numbers };
  const line = `Engine ${Math.round(m)} bpm, you ${Math.round(countBpm as number)}`;
  return { id: 'heart', outcome: Math.abs(diff) <= FC_PARAMS.heartToleranceBpm ? 'pass' : 'fail', line, numbers };
}

// ---- 7 Drop -----------------------------------------------------------------------------------

/** What the drop judge reads: the link state, the gap count and the lost EEG samples, at a wall time. */
export interface LinkSample {
  wallMs: number;
  state: string;
  gaps: number;
  gapSamples: number | null;
}

export interface DropAcc {
  start: LinkSample | null;
  leftAt: number | null;
  sawReconnecting: boolean;
  backAt: number | null;
  last: LinkSample | null;
}
export const NO_DROP: DropAcc = { start: null, leftAt: null, sawReconnecting: false, backAt: null, last: null };

export function stepDrop(acc: DropAcc, s: LinkSample): DropAcc {
  const start = acc.start ?? s;
  const leftAt = acc.leftAt ?? (s.state !== 'streaming' ? s.wallMs : null);
  const sawReconnecting = acc.sawReconnecting || s.state === 'reconnecting';
  const backAt = acc.backAt ?? (leftAt !== null && sawReconnecting && s.state === 'streaming' ? s.wallMs : null);
  return { start, leftAt, sawReconnecting, backAt, last: s };
}

/** Gaps counted since the step began (gap events), and EEG samples lost. */
export function dropGaps(acc: DropAcc): { gaps: number; samples: number | null } {
  if (!acc.start || !acc.last) return { gaps: 0, samples: null };
  const a = acc.start.gapSamples;
  const b = acc.last.gapSamples;
  return { gaps: acc.last.gaps - acc.start.gaps, samples: a !== null && b !== null ? b - a : null };
}

export function judgeDrop(acc: DropAcc, timedOut: boolean): Omit<StepResult, 'ms'> | null {
  const g = dropGaps(acc);
  const offS = acc.leftAt !== null && acc.backAt !== null ? (acc.backAt - acc.leftAt) / 1000 : null;
  const numbers = { offlineS: offS, gaps: g.gaps, gapSamples: g.samples };
  if (acc.backAt !== null && g.gaps > 0) {
    const lost = g.samples !== null ? `, ${(g.samples / 256).toFixed(1)} s gap counted` : ', gap counted';
    return { id: 'drop', outcome: 'pass', line: `Back after ${sec(offS as number)}${lost}`, numbers };
  }
  if (!timedOut) return null;
  if (acc.leftAt === null) return { id: 'drop', outcome: 'fail', line: 'The link never dropped', numbers };
  if (!acc.sawReconnecting) return { id: 'drop', outcome: 'fail', line: 'No reconnect seen', numbers };
  if (acc.backAt === null) return { id: 'drop', outcome: 'fail', line: 'Did not come back', numbers };
  return { id: 'drop', outcome: 'fail', line: 'Back, but no gap counted', numbers };
}

// ---- the result card ----------------------------------------------------------------------------

/** The one number a result tile shows, from the step's measured numbers ("—" when not measured). */
export function keyNumber(r: Pick<StepResult, 'id' | 'outcome' | 'numbers'>): string {
  const n = r.numbers;
  const s = (v: number | null | undefined) => (fin(v) ? sec(v) : '—');
  const db = (v: number | null | undefined) => (fin(v) ? `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)} dB` : '—');
  if (r.outcome === 'skipped' && r.id !== 'heart') return '—';
  switch (r.id) {
    case 'found': return fin(n.chooseToFirstMs) ? sec(n.chooseToFirstMs / 1000) : fin(n.tapToFirstMs) ? sec(n.tapToFirstMs / 1000) : '—';
    case 'table': return fin(n.usableSensors) && fin(n.frames) && n.frames > 0 ? `${n.usableSensors} usable` : '—';
    case 'fit': return s(n.toAllUsableS);
    case 'ear': return s(n.namedAfterS);
    case 'jaw': return db(n.riseDb);
    case 'blink': return fin(n.ringResets) ? `${n.ringResets} ${n.ringResets === 1 ? 'reset' : 'resets'}` : '—';
    case 'eyes': return db(n.riseDb);
    case 'heart': return fin(n.engineBpm) ? `${Math.round(n.engineBpm)}${fin(n.countBpm) ? `\u2009/\u2009${Math.round(n.countBpm)}` : ''} bpm` : '—';
    case 'drop': return fin(n.offlineS) ? sec(n.offlineS) : '—';
    default: return '—';
  }
}
