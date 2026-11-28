/**
 * MindSession: the calibration minute and the mind index for one session, fed the engine's
 * frames in order. Deterministic: it reads only frame times and frame values, never a clock.
 *
 * Time is cut into whole seconds from the session start t0 (second k covers [t0 + k, t0 + k + 1)).
 * A second is closed when a slow frame of a later second arrives, or by `finish`. Seconds with
 * no slow frame at all are null ('no_data').
 *
 * Phases:
 *   calibrating  the first `lengthS` seconds (when calibration is on for this session type).
 *                Extended one second at a time, up to `calMaxExtendS`, while fewer than
 *                `calMinValidFraction` of the planned seconds carried a value.
 *   tracking     the index, zones, recoveries and rewards, relative to today's calibration, or
 *                to the stored profile baseline when calibration is off or failed, or null when
 *                neither exists.
 */
import type { Frame, Measured, Reason } from '../engine/frames';
import {
  calm01, compareMeasure, frameValues, heartValues, measured, profileMindBaseline, robustBaseline, secondValue, smoothStep, targetZone, zIndex,
  type FrameValues,
} from './core';
import type { CalibrationResult, CalMeasure, MeasureBaseline, MindConfig, MindEvent, MindSummary, MindView, MindZone, ZoneSeconds } from './types';
import { CAL_MEASURES } from './types';

type HeartSecond = { hr: number | null; breath: number | null; movement: number | null };

export class MindSession {
  readonly config: MindConfig;
  readonly t0: number;
  private bucketK = 0;
  private bucket: FrameValues[] = [];
  private seconds = 0;
  private phase: 'calibrating' | 'tracking';
  private calEnd: number;
  private cal: { x: number[]; alpha: number[]; theta: number[]; beta: number[]; emg: number[] } = { x: [], alpha: [], theta: [], beta: [], emg: [] };
  private heart = new Map<number, HeartSecond>();
  private result: CalibrationResult | null = null;
  private base: MeasureBaseline | null = null;
  private smooth: number | null = null;
  private nullRun = 0;
  private zone: MindZone | null = null;
  private candidate: MindZone | null = null;
  private candidateN = 0;
  private lastActiveK: number | null = null;
  private calmFor = 0;
  private longestCalm = 0;
  private z: number | null = null;
  private why: Reason = 'warming_up';
  private zoneS: ZoneSeconds = { calm: 0, neutral: 0, active: 0, unmeasured: 0 };
  private calibratingS = 0;
  private recoveries: number[] = [];
  private rewards: number[] = [];
  private timeline: string[] = [];
  private events: MindEvent[] = [];
  private finished = false;

  constructor(config: MindConfig, t0: number) {
    this.config = config;
    this.t0 = t0;
    if (config.calibration.on) {
      this.phase = 'calibrating';
      this.calEnd = Math.max(1, Math.round(config.calibration.lengthS));
    } else {
      this.phase = 'tracking';
      this.calEnd = 0;
      this.useFallback('off');
    }
  }

  /** Feed a frame. Frames before t0 are ignored; frames must arrive in time order per kind. */
  push(f: Frame): void {
    if (this.finished || f.t < this.t0) return;
    const k = Math.floor(f.t - this.t0);
    if (f.kind === 'heart') {
      const v = heartValues(f);
      const prev = this.heart.get(k);
      // The latest value in the second wins, but a null never overwrites a measured value.
      this.heart.set(k, { hr: v.hr ?? prev?.hr ?? null, breath: v.breath ?? prev?.breath ?? null, movement: v.movement ?? prev?.movement ?? null });
      return;
    }
    if (f.kind !== 'slow') return;
    if (k < this.bucketK) return;
    while (this.bucketK < k) this.closeSecond();
    this.bucket.push(frameValues(f, this.config.params));
  }

  /** Close every second up to the session end. After this, push does nothing. */
  finish(tEnd: number): void {
    if (this.finished) return;
    const kEnd = Math.floor(tEnd - this.t0);
    while (this.bucketK < kEnd) this.closeSecond();
    this.finished = true;
  }

  drainEvents(): MindEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  view(): MindView {
    const planned = this.config.calibration.on ? Math.round(this.config.calibration.lengthS) : 0;
    const zIdx: Measured = this.z === null ? measured(null, this.why) : { v: this.z, se: null, why: 'ok' };
    const c01: Measured = this.z === null ? measured(null, this.why) : { v: calm01(this.z, this.config.params.levelSpanZ), se: null, why: 'ok' };
    return {
      phase: this.phase,
      calibration: {
        plannedS: planned,
        elapsedS: Math.min(this.seconds, this.calEnd),
        leftS: this.phase === 'calibrating' ? Math.max(0, this.calEnd - this.seconds) : 0,
        extended: this.calEnd > planned && planned > 0,
        validS: this.result?.validS ?? this.cal.x.length,
      },
      result: this.result,
      index: zIdx,
      calm01: c01,
      zone: this.zone,
      calmForS: this.calmFor,
      recoveries: this.recoveries.length,
      rewards: this.rewards.length,
      zoneS: { ...this.zoneS },
      seconds: this.seconds,
    };
  }

  summary(): MindSummary {
    return {
      config: this.config,
      calibration: this.result,
      zoneS: { ...this.zoneS },
      calibratingS: this.calibratingS,
      recoveries: this.recoveries.length,
      rewards: this.rewards.length,
      longestCalmS: this.longestCalm,
      rewardTimes: [...this.rewards],
      recoveryTimes: [...this.recoveries],
      timeline: this.timeline.join(''),
    };
  }

  // ---- internals ------------------------------------------------------------------------------

  private closeSecond(): void {
    const k = this.bucketK;
    const { x, why } = secondValue(this.bucket, this.config.params);
    const vals = this.bucket;
    this.bucket = [];
    this.bucketK = k + 1;
    this.seconds = k + 1;
    if (this.phase === 'calibrating') {
      this.calibrateSecond(k, x, vals);
      return;
    }
    this.trackSecond(k, x, why);
  }

  private calibrateSecond(k: number, x: number | null, vals: FrameValues[]): void {
    this.calibratingS++;
    this.timeline.push('k');
    this.z = null;
    this.why = 'warming_up';
    if (x !== null) {
      this.cal.x.push(x);
      const avg = (key: 'alpha' | 'theta' | 'beta' | 'emg') => {
        const v = vals.map((f) => f[key]).filter((n): n is number => n !== null);
        return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
      };
      for (const key of ['alpha', 'theta', 'beta', 'emg'] as const) {
        const a = avg(key);
        if (a !== null) this.cal[key].push(a);
      }
    }
    if (k + 1 < this.calEnd) return;
    const p = this.config.params;
    const planned = Math.round(this.config.calibration.lengthS);
    if (this.cal.x.length >= p.calMinValidFraction * planned) {
      this.finishCalibration('done', k);
    } else if (this.calEnd - planned < p.calMaxExtendS) {
      this.calEnd++;
    } else {
      this.finishCalibration('failed', k);
    }
  }

  private heartSeries(fromK: number, toK: number, key: keyof HeartSecond): number[] {
    const out: number[] = [];
    for (let k = fromK; k < toK; k++) {
      const v = this.heart.get(k)?.[key];
      if (v !== null && v !== undefined) out.push(v);
    }
    return out;
  }

  private finishCalibration(status: 'done' | 'failed', lastK: number): void {
    const p = this.config.params;
    const today: Partial<Record<CalMeasure, MeasureBaseline>> = {};
    const put = (m: CalMeasure, xs: number[], minScale: number) => {
      const b = robustBaseline(xs, minScale);
      if (b) today[m] = b;
    };
    put('mind', this.cal.x, p.minScaleDb);
    put('alpha', this.cal.alpha, p.minScaleDb);
    put('theta', this.cal.theta, p.minScaleDb);
    put('beta', this.cal.beta, p.minScaleDb);
    put('emg', this.cal.emg, p.minScaleDb);
    put('hr', this.heartSeries(0, lastK + 1, 'hr'), p.minProfileSd);
    put('breath', this.heartSeries(0, lastK + 1, 'breath'), p.minProfileSd);
    put('movement', this.heartSeries(0, lastK + 1, 'movement'), 1e-6);
    const comparisons = CAL_MEASURES.filter((m) => m !== 'mind').map((m) =>
      compareMeasure(m, today[m] ?? null, this.config.profile[m] ?? null, this.config.calibration.differenceSd, p.minProfileSd),
    );
    let mind: MeasureBaseline | null = status === 'done' ? (today.mind ?? null) : null;
    let source: CalibrationResult['baselineSource'] = mind ? 'today' : 'none';
    if (!mind) {
      mind = profileMindBaseline(this.config.profile, p);
      source = mind ? 'profile' : 'none';
    }
    this.result = {
      status,
      tStart: this.t0,
      tEnd: this.t0 + lastK + 1,
      plannedS: Math.round(this.config.calibration.lengthS),
      usedS: lastK + 1,
      validS: this.cal.x.length,
      baselineSource: source,
      mind,
      today,
      comparisons,
      differs: comparisons.some((c) => c.differs),
    };
    this.base = mind;
    this.phase = 'tracking';
    this.events.push({ t: this.t0 + lastK + 1, kind: 'calibration_done', result: this.result });
  }

  private useFallback(status: 'off'): void {
    const mind = profileMindBaseline(this.config.profile, this.config.params);
    this.result = {
      status, tStart: this.t0, tEnd: this.t0, plannedS: 0, usedS: 0, validS: 0,
      baselineSource: mind ? 'profile' : 'none', mind, today: {}, comparisons: [], differs: false,
    };
    this.base = mind;
  }

  private setZone(k: number, zone: MindZone | null): void {
    if (zone === this.zone) return;
    const from = this.zone;
    this.zone = zone;
    const t = this.t0 + k + 1;
    this.events.push({ t, kind: 'zone', zone, from });
    if (zone === 'calm') {
      this.calmFor = 0;
      if (this.lastActiveK !== null && k - this.lastActiveK <= this.config.params.recoveryWindowS) {
        this.recoveries.push(k + 1);
        this.events.push({ t, kind: 'recovery' });
        this.lastActiveK = null;
      }
    }
  }

  private trackSecond(k: number, x: number | null, why: Reason): void {
    const p = this.config.params;
    const s = this.config.mind;
    if (!s.enabled || !this.base || x === null) {
      this.smooth = null;
      this.z = null;
      this.why = !s.enabled ? 'not_available' : !this.base ? 'not_available' : why;
      this.nullRun++;
      if (this.nullRun > p.gapResetS) this.lastActiveK = null;
      this.candidate = null;
      this.candidateN = 0;
      this.calmFor = 0;
      this.setZone(k, null);
      this.zoneS.unmeasured++;
      this.timeline.push('-');
      return;
    }
    this.nullRun = 0;
    this.smooth = smoothStep(this.smooth, x, p.indexTauS);
    const z = zIndex(this.smooth as number, this.base);
    this.z = z;
    this.why = 'ok';
    const target = targetZone(z, this.zone, s.calmThresholdZ, p.hysteresisZ);
    if (this.zone === null) {
      this.setZone(k, target);
      this.candidate = null;
      this.candidateN = 0;
    } else if (target !== this.zone) {
      if (target === this.candidate) this.candidateN++;
      else {
        this.candidate = target;
        this.candidateN = 1;
      }
      if (this.candidateN >= p.zoneDwellS) {
        this.setZone(k, target);
        this.candidate = null;
        this.candidateN = 0;
      }
    } else {
      this.candidate = null;
      this.candidateN = 0;
    }
    const zone = this.zone as MindZone;
    this.zoneS[zone]++;
    this.timeline.push(zone === 'calm' ? 'c' : zone === 'neutral' ? 'n' : 'a');
    if (zone === 'active') this.lastActiveK = k;
    if (zone === 'calm') {
      this.calmFor++;
      if (this.calmFor > this.longestCalm) this.longestCalm = this.calmFor;
      const after = Math.max(1, Math.round(s.rewardAfterS));
      const rep = Math.round(s.rewardRepeatS);
      if (this.calmFor === after || (rep > 0 && this.calmFor > after && (this.calmFor - after) % rep === 0)) {
        this.rewards.push(k + 1);
        this.events.push({ t: this.t0 + k + 1, kind: 'reward', calmForS: this.calmFor });
      }
    } else {
      this.calmFor = 0;
    }
  }
}
