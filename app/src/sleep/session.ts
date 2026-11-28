/**
 * SleepSession: the live overnight pipeline. Frames in (time order), epoch features, online
 * stages, onset/wake and the smart wake-up ramp out; at the end, the final hypnogram and the
 * night results. Driven only by frame times, so a replayed night gives identical output.
 */
import type { Frame } from '../engine/frames';
import type { SleepSettings } from '../storage/types';
import { OnsetDetector, SmartWake } from './control';
import { EpochAccumulator, readBody } from './features';
import { SLEEP_PARAMS, SLEEP_PARAMS_ID } from './params';
import { nightResults } from './results';
import { OnlineStager, stageNight } from './staging';
import type { EpochFeatures, NightResults, SleepOutput, SleepStage, StagedEpoch } from './types';

export const SLEEP_RECORD_VERSION = 1;

/** One night as stored ('sleepNights' store). Per-epoch features only; raw stays in the recording when kept. */
export interface SleepNight {
  id: string;
  version: number;
  profileId: string;
  /** The free session the controller ran for this night. */
  sessionId: string | null;
  startedAt: string;
  endedAt: string | null;
  tStart: number;
  tEnd: number | null;
  paramsId: string;
  params: typeof SLEEP_PARAMS;
  settings: SleepSettings;
  epochs: EpochFeatures[];
  /** Online stages as they were decided during the night (what the sound followed). */
  online: { stage: SleepStage | null; confidence: number }[];
  /** Final hypnogram. */
  staged: StagedEpoch[];
  results: NightResults;
  /** Live events: asleep changes, wake rise start, lucid cues. */
  events: { t: number; type: 'asleep' | 'awake' | 'unknown' | 'wake_rise' | 'lucid_cue'; detail?: string }[];
  recordingId: string | null;
  rawKept: boolean;
}

/**
 * Session seconds at which the wake window ends: the first local `HH:MM` after the start.
 * Uses the device's local time zone. Null if `wakeAt` does not parse.
 */
export function wakeWindowEndT(startedAtIso: string, tStart: number, wakeAt: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(wakeAt.trim());
  const start = new Date(startedAtIso);
  if (!m || Number.isNaN(start.getTime())) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  const wake = new Date(start);
  wake.setHours(h, min, 0, 0);
  if (wake.getTime() <= start.getTime()) wake.setDate(wake.getDate() + 1);
  return tStart + (wake.getTime() - start.getTime()) / 1000;
}

export interface SleepSessionInit {
  tStart: number;
  startedAt: string;
  settings: SleepSettings;
  /** Overrides the wake window end (session seconds); otherwise computed from settings.wakeAt. */
  windowEndT?: number | null;
}

export class SleepSession {
  readonly init: SleepSessionInit;
  private readonly acc: EpochAccumulator;
  private readonly stager = new OnlineStager();
  private readonly onset = new OnsetDetector();
  private readonly wake: SmartWake;
  private readonly endT: number | null;
  private readonly feats: EpochFeatures[] = [];
  private readonly online: { stage: SleepStage | null; confidence: number }[] = [];
  private readonly events: SleepNight['events'] = [];
  private remRun = 0;
  private lucid = false;
  private lastT: number;
  private lastEmitSec = -Infinity;
  private out: SleepOutput;
  private readonly listeners = new Set<(o: SleepOutput) => void>();

  constructor(init: SleepSessionInit) {
    this.init = init;
    this.acc = new EpochAccumulator(init.tStart);
    const s = init.settings;
    const end = init.windowEndT !== undefined ? init.windowEndT : s.smartWake ? wakeWindowEndT(init.startedAt, init.tStart, s.wakeAt) : null;
    this.endT = end;
    this.wake = new SmartWake({ windowEndT: end, windowS: s.wakeWindowMin * 60, riseS: s.riseMin * 60 });
    this.lastT = init.tStart;
    this.out = { t: init.tStart, stage: null, confidence: 0, asleep: null, wakeRise: 0, wakeReason: null, lucidCue: false, epochs: 0 };
  }

  /** Listen to outputs (at most one per second of session time, plus one at each epoch close). */
  subscribe(fn: (o: SleepOutput) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  output(): SleepOutput {
    return this.out;
  }
  get windowEndT(): number | null {
    return this.endT;
  }

  push(f: Frame): void {
    if (f.t < this.lastT) return; // frames must arrive in time order; a late one is ignored
    this.lastT = f.t;
    let closed = false;
    for (const e of this.acc.push(f)) {
      this.onEpoch(e);
      closed = true;
    }
    if (f.kind === 'heart') {
      const before = this.onset.asleep;
      this.onset.pushStill(f.t, readBody(f).still);
      if (before !== this.onset.asleep) this.logAsleep(f.t);
    }
    const rising = this.wake.riseStartT;
    this.wake.tick(f.t);
    if (rising === null && this.wake.riseStartT !== null) this.events.push({ t: this.wake.riseStartT, type: 'wake_rise', detail: this.wake.reason ?? undefined });
    const sec = Math.floor(f.t);
    if (closed || sec !== this.lastEmitSec) {
      this.lastEmitSec = sec;
      this.emit(f.t);
    }
  }

  private onEpoch(e: EpochFeatures): void {
    this.feats.push(e);
    const s = this.stager.push(e);
    this.online.push({ stage: s.stage, confidence: s.confidence });
    const before = this.onset.asleep;
    this.onset.pushEpoch(s);
    if (before !== this.onset.asleep) this.logAsleep(e.t1);
    const rising = this.wake.riseStartT;
    this.wake.pushEpoch(s);
    if (rising === null && this.wake.riseStartT !== null) this.events.push({ t: this.wake.riseStartT, type: 'wake_rise', detail: this.wake.reason ?? undefined });
    // Frontier: lucid-dream window cue (online), a detection only.
    this.remRun = s.stage === 'rem' ? this.remRun + 1 : 0;
    const P = SLEEP_PARAMS;
    const onsetT = this.onset.firstOnsetT;
    const was = this.lucid;
    this.lucid = this.init.settings.lucidCue && this.remRun >= P.lucid_min_rem_run && (e.eyeMoveFrac ?? 0) >= P.lucid_eye_frac && onsetT !== null && e.t0 - onsetT >= P.lucid_after_onset_s;
    if (this.lucid && !was) this.events.push({ t: e.t1, type: 'lucid_cue' });
  }

  private logAsleep(t: number): void {
    const a = this.onset.asleep;
    this.events.push({ t, type: a === true ? 'asleep' : a === false ? 'awake' : 'unknown' });
  }

  private emit(t: number): void {
    const last = this.stager.epochs[this.stager.epochs.length - 1];
    this.out = {
      t,
      stage: last?.stage ?? null,
      confidence: last?.confidence ?? 0,
      asleep: this.onset.asleep,
      wakeRise: this.wake.rise(t),
      wakeReason: this.wake.reason,
      lucidCue: this.lucid,
      epochs: this.feats.length,
    };
    for (const fn of [...this.listeners]) {
      try {
        fn(this.out);
      } catch (err) {
        console.error('sleep listener failed', err);
      }
    }
  }

  /** End of night: close full epochs up to tEnd, stage the whole night and compute the results. */
  finish(tEnd: number, meta: { id: string; profileId: string; sessionId: string | null; endedAt: string | null; recordingId: string | null }): SleepNight {
    for (const e of this.acc.flushUntil(tEnd)) this.onEpoch(e);
    const staged = stageNight(this.feats);
    const s = this.init.settings;
    const results = nightResults(this.feats, staged, { usualHrBpm: s.usualHrBpm, targetHours: s.targetHours });
    return {
      id: meta.id, version: SLEEP_RECORD_VERSION, profileId: meta.profileId, sessionId: meta.sessionId,
      startedAt: this.init.startedAt, endedAt: meta.endedAt, tStart: this.init.tStart, tEnd,
      paramsId: SLEEP_PARAMS_ID, params: SLEEP_PARAMS, settings: { ...s },
      epochs: this.feats.slice(), online: this.online.slice(), staged, results, events: this.events.slice(),
      recordingId: s.keepRaw ? meta.recordingId : null, rawKept: s.keepRaw && meta.recordingId !== null,
    };
  }
}

/**
 * Re-stage a stored night with the current method (for example after the parameter table changed).
 * The live record (`online`, `events`) is kept as it was.
 */
export function restageNight(n: SleepNight): SleepNight {
  const staged = stageNight(n.epochs);
  return { ...n, staged, results: nightResults(n.epochs, staged, { usualHrBpm: n.settings.usualHrBpm, targetHours: n.settings.targetHours }), paramsId: SLEEP_PARAMS_ID, params: SLEEP_PARAMS };
}

/** Offline: run a whole list of frames (a replayed recording) through a sleep session. */
export function analyseFrames(frames: Frame[], init: SleepSessionInit, tEnd?: number): SleepNight {
  const s = new SleepSession(init);
  for (const f of frames) s.push(f);
  const end = tEnd ?? (frames.length ? frames[frames.length - 1].t : init.tStart);
  return s.finish(end, { id: 'offline', profileId: 'local', sessionId: null, endedAt: null, recordingId: null });
}

