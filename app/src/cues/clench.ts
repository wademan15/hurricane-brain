/**
 * Hands-free control by jaw clench. A clench makes a burst of muscle activity above 35 Hz at
 * every Muse sensor (the jaw and temple muscles sit right under them). The detector follows the
 * high-band power of all four channels in 50 ms blocks against the person's own resting level,
 * and turns bursts into gestures:
 *   double   two short clenches close together
 *   hold     one clench held for a second and a half
 * Deterministic: the same samples give the same gestures.
 */

import { Svf } from '../audio/dsp';

export const CLENCH_PARAMS = {
  hpHz: 35,
  blockS: 0.05,
  /** Rise over the resting level that starts a clench, dB (the sensitivity setting moves this). */
  onDb: 10,
  /** Hysteresis below the on level that ends it, dB. */
  offHysteresisDb: 3,
  /** Resting level smoothing, s (only learned while not clenching). */
  restTauS: 20,
  /** Seconds of signal before any gesture is reported. */
  warmupS: 4,
  shortMinS: 0.1,
  shortMaxS: 0.9,
  holdMinS: 1.5,
  /** Second clench must start within this of the first's start, s. */
  doubleWindowS: 1.4,
  /** No gesture again for this long after one, s. */
  refractoryS: 1.5,
} as const;

export type Gesture = 'double' | 'hold';

export class ClenchDetector {
  private filters: Svf[] = [];
  private fs = 0;
  private blockN = 1;
  private acc = 0;
  private accN = 0;
  private t = 0;
  private rest: number | null = null;
  private on = false;
  private onAt = 0;
  private holdSent = false;
  private lastShortAt: number | null = null;
  private lastGestureAt = -Infinity;
  private onDb: number;

  /** `sensitivity` 0..1 (0.5 default): higher catches lighter clenches. */
  constructor(sensitivity = 0.5) {
    this.onDb = CLENCH_PARAMS.onDb + (0.5 - Math.min(1, Math.max(0, sensitivity))) * 8;
  }

  private setup(fs: number, channels: number): void {
    this.fs = fs;
    this.filters = Array.from({ length: channels }, () => {
      const f = new Svf();
      f.set(CLENCH_PARAMS.hpHz, 0.707, fs);
      return f;
    });
    this.blockN = Math.max(1, Math.round(CLENCH_PARAMS.blockS * fs));
  }

  /** Interleaved samples, µV. Returns the gestures completed in this chunk. */
  push(t0: number, fs: number, nChannels: number, samples: Float32Array): Gesture[] {
    if (fs !== this.fs || nChannels !== this.filters.length) this.setup(fs, nChannels);
    const out: Gesture[] = [];
    const ns = samples.length / nChannels;
    for (let i = 0; i < ns; i++) {
      let p = 0;
      for (let c = 0; c < nChannels; c++) {
        const x = samples[i * nChannels + c];
        const f = this.filters[c];
        f.run(Number.isFinite(x) ? x : 0);
        p += f.hp * f.hp;
      }
      this.acc += p / nChannels;
      if (++this.accN >= this.blockN) {
        this.t = t0 + (i + 1) / fs;
        const g = this.block(10 * Math.log10(this.acc / this.accN + 1e-6));
        if (g) out.push(g);
        this.acc = 0;
        this.accN = 0;
      }
    }
    return out;
  }

  private block(db: number): Gesture | null {
    const P = CLENCH_PARAMS;
    const t = this.t;
    if (this.rest === null) this.rest = db;
    const rise = db - this.rest;
    if (!this.on) {
      const a = 1 - Math.exp(-P.blockS / P.restTauS);
      // Learn the resting level quickly at first, then slowly, never from a clench.
      const k = t < P.warmupS ? 0.2 : a;
      if (rise < this.onDb) this.rest += k * (db - this.rest);
      if (t >= P.warmupS && rise >= this.onDb) {
        this.on = true;
        this.onAt = t;
        this.holdSent = false;
      }
      return null;
    }
    const dur = t - this.onAt;
    if (!this.holdSent && dur >= P.holdMinS) {
      this.holdSent = true;
      this.lastShortAt = null;
      return this.emit('hold');
    }
    if (rise < this.onDb - P.offHysteresisDb) {
      this.on = false;
      if (this.holdSent) return null;
      if (dur >= P.shortMinS && dur <= P.shortMaxS) {
        if (this.lastShortAt !== null && this.onAt - this.lastShortAt <= P.doubleWindowS) {
          this.lastShortAt = null;
          return this.emit('double');
        }
        this.lastShortAt = this.onAt;
      } else this.lastShortAt = null;
    }
    return null;
  }

  private emit(g: Gesture): Gesture | null {
    if (this.t - this.lastGestureAt < CLENCH_PARAMS.refractoryS) return null;
    this.lastGestureAt = this.t;
    return g;
  }
}

export type HandsFreeAction = 'mark' | 'repeat_guidance' | 'off';

export interface HandsFreeSettings {
  on: boolean;
  sensitivity: number;
  double: HandsFreeAction;
  hold: HandsFreeAction;
}

export const DEFAULT_HANDS_FREE: HandsFreeSettings = { on: true, sensitivity: 0.5, double: 'mark', hold: 'repeat_guidance' };

export function sanitizeHandsFree(s: Partial<HandsFreeSettings> | null | undefined): HandsFreeSettings {
  const acts: HandsFreeAction[] = ['mark', 'repeat_guidance', 'off'];
  const D = DEFAULT_HANDS_FREE;
  return {
    on: typeof s?.on === 'boolean' ? s.on : D.on,
    sensitivity: typeof s?.sensitivity === 'number' && Number.isFinite(s.sensitivity) ? Math.min(1, Math.max(0, s.sensitivity)) : D.sensitivity,
    double: acts.includes(s?.double as HandsFreeAction) ? (s!.double as HandsFreeAction) : D.double,
    hold: acts.includes(s?.hold as HandsFreeAction) ? (s!.hold as HandsFreeAction) : D.hold,
  };
}
