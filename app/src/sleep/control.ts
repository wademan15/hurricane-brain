/**
 * Live decisions for the sleep sound: sleep onset and wake detection (smart fade) and the smart
 * wake-up ramp. Both are driven only by the online staging and the body block's stillness, and
 * only by frame times (never the wall clock), so a replayed night gives the same decisions.
 */
import type { SleepSettings } from '../storage/types';
import { SLEEP_PARAMS } from './params';
import type { SleepOutput, SleepStage, StagedEpoch } from './types';

const P = SLEEP_PARAMS;
const isSleep = (s: SleepStage | null) => s === 'light' || s === 'deep' || s === 'rem';

/**
 * asleep: null until the first staged epoch (and again when the data has been unstageable for
 * more than `null_hold_epochs`); false at the start; true after `onset_epochs` consecutive sleep
 * epochs with mean confidence >= onset_conf; false again after `wake_epochs` consecutive wake
 * epochs, or at once after `move_wake_s` of continuous body movement.
 */
export class OnsetDetector {
  private state: boolean | null = null;
  private sleepRun: StagedEpoch[] = [];
  private wakeRun = 0;
  private unknownRun = 0;
  private movingSince: number | null = null;
  /** Session seconds of the latest change to `asleep`, and of the first onset. */
  changedAt: number | null = null;
  firstOnsetT: number | null = null;

  get asleep(): boolean | null {
    return this.state;
  }

  pushEpoch(s: StagedEpoch): void {
    if (s.stage === null) {
      this.unknownRun++;
      if (this.unknownRun > P.null_hold_epochs) this.set(null, s.t1);
      return;
    }
    this.unknownRun = 0;
    if (this.state === null) this.set(false, s.t1);
    if (isSleep(s.stage)) {
      this.sleepRun.push(s);
      if (this.sleepRun.length > P.onset_epochs) this.sleepRun.shift();
      this.wakeRun = 0;
      const meanConf = this.sleepRun.reduce((a, x) => a + x.confidence, 0) / this.sleepRun.length;
      if (!this.state && this.sleepRun.length >= P.onset_epochs && meanConf >= P.onset_conf) {
        this.set(true, s.t1);
        if (this.firstOnsetT === null) this.firstOnsetT = this.sleepRun[0].t0;
      }
    } else {
      this.sleepRun = [];
      this.wakeRun++;
      if (this.state && this.wakeRun >= P.wake_epochs) this.set(false, s.t1);
    }
  }

  /** Body stillness reading (per heart frame). Continuous movement while asleep wakes at once. */
  pushStill(t: number, still: boolean | null): void {
    if (still === false) {
      if (this.movingSince === null) this.movingSince = t;
      if (this.state === true && t - this.movingSince >= P.move_wake_s) {
        this.set(false, t);
        this.sleepRun = [];
      }
    } else if (still === true) this.movingSince = null;
  }

  private set(v: boolean | null, t: number): void {
    if (v !== this.state) {
      this.state = v;
      this.changedAt = t;
    }
  }
}

export interface SmartWakeConfig {
  /** Session seconds at which the wake window ends (the latest wake time), or null for off. */
  windowEndT: number | null;
  /** Window length, seconds. */
  windowS: number;
  /** Rise length, seconds: wakeRise goes 0 -> 1 over this time. */
  riseS: number;
}

/** Smootherstep: zero slope at both ends, so the rise starts and ends without a step. */
export const smootherstep = (x: number): number => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * u * (u * (u * 6 - 15) + 10);
};

/**
 * Smart wake-up. Inside the window [end - windowS, end], the rise starts at the first epoch the
 * online stager calls light (or wake): never from deep sleep or REM. If none comes, it starts at
 * the window end. wakeRise then follows a smootherstep over riseS seconds.
 */
export class SmartWake {
  private readonly cfg: SmartWakeConfig;
  riseStartT: number | null = null;
  reason: 'light_sleep' | 'awake' | 'window_end' | null = null;

  constructor(cfg: SmartWakeConfig) {
    this.cfg = cfg;
  }

  get windowStartT(): number | null {
    return this.cfg.windowEndT === null ? null : this.cfg.windowEndT - this.cfg.windowS;
  }

  pushEpoch(s: StagedEpoch): void {
    const ws = this.windowStartT;
    if (this.riseStartT !== null || ws === null || this.cfg.windowEndT === null) return;
    if (s.t1 < ws || s.t1 > this.cfg.windowEndT) return;
    if (s.stage === 'light') this.start(s.t1, 'light_sleep');
    else if (s.stage === 'wake') this.start(s.t1, 'awake');
  }

  /** Advance time (any frame). Starts the rise at the window end if nothing started it earlier. */
  tick(t: number): void {
    if (this.riseStartT === null && this.cfg.windowEndT !== null && t >= this.cfg.windowEndT) this.start(this.cfg.windowEndT, 'window_end');
  }

  rise(t: number): number {
    if (this.riseStartT === null || t <= this.riseStartT) return 0;
    return this.cfg.riseS > 0 ? smootherstep((t - this.riseStartT) / this.cfg.riseS) : 1;
  }

  private start(t: number, why: 'light_sleep' | 'awake' | 'window_end'): void {
    this.riseStartT = t;
    this.reason = why;
  }
}

/**
 * What the sleep sound should do now, for the sound module's sleep behaviour (package C, item 6).
 * Targets only: the sound module owns the fade itself, with `fadeS` as its declared time constant.
 *  - fadedOut: true while asleep with smart fade on (fade the soundscape out over fadeS); false when
 *    awake or not yet asleep (bring it back softly). Null when sleep is not known: hold the current
 *    level, never jump.
 *  - wakeRise: 0..1 level of the gentle wake-up rise (already smooth; see SmartWake).
 */
export interface SleepSoundCommand {
  soundscape: string;
  fadedOut: boolean | null;
  fadeS: number;
  wakeRise: number;
}

export function sleepSoundCommand(o: SleepOutput, s: SleepSettings): SleepSoundCommand {
  return {
    soundscape: s.soundscape,
    fadedOut: !s.smartFade ? false : o.asleep === null ? null : o.asleep && o.wakeRise === 0,
    fadeS: s.fadeMin * 60,
    wakeRise: o.wakeRise,
  };
}
