/**
 * Reward and recovery sounds. Played only on reward and recovery events produced by the mind,
 * body, heart and breath measures (packages A and B), never on their own.
 *
 * Every one is soft, low-level and slow to arrive: no strike, no sharp chirp, no beep.
 * Every pitch is a note of the just major chord on the tuning root (the measured alpha rhythm x 16,
 * dsp.ts Tuning), read when the sound starts, so a reward is always in tune with the tones.
 *  birds   2 to 4 distant whistles on high chord notes (5, 6 and 8 times the root), each with a
 *          raised-cosine window of 180 to 320 ms (attack >= 70 ms), barely bending, the phrase rising
 *          over 0.8 s and over its first notes, low-passed and sent to the room so it sounds far away.
 *  swell   a warm chord of the root in the chosen sound character (eight harmonics a note), rising
 *          over 2.5 s, falling over 5 s.
 *  bowl    a sustained note with its octaves and a shimmer of the root's third and fifth harmonics,
 *          rising over 1.5 s, no strike, a long smooth decay over 12 s. Whole ratios only.
 *  settle  (recovery) two still notes of the chord, the upper handing over to the lower (a
 *          crossfade, never a slide), rising over 1 s and releasing over 3 s.
 *
 * Each event kind has its own voicing of the same chord, so the kinds can be told apart.
 */

import { DEFAULT_ROOT_HZ, OnePole, Partials, Pings, Rng, TWO_PI, type Tuning } from './dsp.ts';
import { DEFAULT_CHARACTER, RichNote, type SoundCharacterId } from './timbre.ts';
import type { RewardSound } from './settings.ts';
import type { FeedbackEventKind } from './feedback-types.ts';

/** Provisional reward parameters (README "Rewards"). */
export const REWARD_PARAMS = {
  birds: { level: 0.26, onsetS: 0.8, notes: [5, 6, 8] as const, bend: [0.985, 1.02] as const, noteS: [0.18, 0.32] as const, gapS: [0.09, 0.22] as const, lpHz: 1800, send: 0.55 },
  swell: { level: 0.09, riseS: 2.5, holdS: 0.8, releaseS: 5 },
  bowl: { level: 0.08, shimmer: [3, 5] as const, riseS: 1.5, releaseS: 12 },
  settle: { level: 0.045, riseS: 1, releaseS: 3, glideS: 3.5 },
} as const;

/** The single note each event kind stands on (bowl, settle, the birds' register), as a multiple of the root: all in its chord. */
export const KIND_RATIO: Record<FeedbackEventKind, number> = { calm: 1, still: 3 / 4, heart: 5 / 4, breath: 3 / 2, focus: 2 };
/** The swell's voicing per event kind: four notes of the root's just major chord. */
export const KIND_CHORD: Record<FeedbackEventKind, readonly number[]> = {
  calm: [1, 3 / 2, 2, 5 / 2],
  still: [3 / 4, 1, 3 / 2, 5 / 2],
  heart: [1, 5 / 4, 3 / 2, 2],
  breath: [1, 3 / 2, 5 / 2, 3],
  focus: [3 / 2, 2, 5 / 2, 3],
};

interface Voice {
  /** Render one sample; returns false once finished (and silent). */
  run(out: { dry: number; send: number }): boolean;
}

/** Raised-cosine rise, hold, raised-cosine release; exact 0 at both ends. */
function envAt(t: number, rise: number, hold: number, release: number, squaredRelease = false): number {
  if (t < rise) return 0.5 - 0.5 * Math.cos((Math.PI * t) / rise);
  if (t < rise + hold) return 1;
  const u = (t - rise - hold) / release;
  if (u >= 1) return 0;
  const c = 0.5 + 0.5 * Math.cos(Math.PI * u);
  return squaredRelease ? c * c : c;
}

class Birds implements Voice {
  private pings: Pings;
  private lp = new OnePole();
  private notes: { at: number; f: number; amp: number; len: number; glide: number }[] = [];
  private n = 0;
  private end: number;
  private sr: number;
  constructor(sr: number, rng: Rng, rootHz: number, level: number) {
    this.sr = sr;
    const P = REWARD_PARAMS.birds;
    this.pings = new Pings(4, sr);
    this.lp.set(P.lpHz, sr);
    const count = 2 + Math.floor(rng.next() * 3);
    let at = 0;
    const shape = [0.35, 0.7, 1, 0.8];
    for (let k = 0; k < count; k++) {
      const len = rng.range(P.noteS[0], P.noteS[1]);
      const f = P.notes[Math.floor(rng.next() * P.notes.length)] * rootHz;
      this.notes.push({ at: Math.round(at * sr), f: Math.min(f, 1700), amp: level * shape[k], len, glide: rng.range(P.bend[0], P.bend[1]) });
      at += len + rng.range(P.gapS[0], P.gapS[1]);
    }
    this.end = Math.round((at + 0.5) * sr);
  }
  run(out: { dry: number; send: number }): boolean {
    while (this.notes.length && this.notes[0].at <= this.n) {
      const no = this.notes.shift()!;
      // Attack 40% of the note (>= 70 ms): a smooth whistle, never a chirp.
      this.pings.trigger(no.f, no.amp, Math.max(0.07, no.len * 0.4), no.len, 'hann', no.glide, 0.14);
    }
    // Slow onset over the whole phrase (raised cosine over onsetS), on top of each note's own window.
    const on = REWARD_PARAMS.birds.onsetS * this.sr;
    const ph = this.n < on ? 0.5 - 0.5 * Math.cos((Math.PI * this.n) / on) : 1;
    const y = this.lp.run(this.pings.run()) * ph;
    out.dry += y * 0.5;
    out.send += y * REWARD_PARAMS.birds.send;
    this.n++;
    return this.n < this.end || this.pings.active > 0;
  }
}

class Swell implements Voice {
  private notes: RichNote[];
  private t = 0;
  private sr: number;
  constructor(sr: number, rootHz: number, ratios: readonly number[], level: number, character: SoundCharacterId) {
    const P = REWARD_PARAMS.swell;
    this.sr = sr;
    // A just chord in the user's sound character: every note has the character's own harmonics.
    const a = [1, 0.6, 0.4, 0.2];
    this.notes = ratios.map((r, j) => {
      const n = new RichNote(sr, character);
      n.start(rootHz * r, level * a[j] * 0.45, P.riseS, P.holdS, P.releaseS);
      return n;
    });
  }
  run(out: { dry: number; send: number }): boolean {
    const P = REWARD_PARAMS.swell;
    this.t++;
    let y = 0;
    for (const n of this.notes) y += n.run();
    out.dry += y;
    out.send += y * 0.6;
    return this.t < (P.riseS + P.holdS + P.releaseS) * this.sr;
  }
}

class BowlHum implements Voice {
  private partials: Partials;
  private t = 0;
  private sr: number;
  private level: number;
  constructor(sr: number, rootHz: number, ratio: number, level: number) {
    const P = REWARD_PARAMS.bowl;
    this.sr = sr;
    this.level = level;
    const fs = [ratio, 2 * ratio, 4 * ratio, ...P.shimmer].map((r) => rootHz * r);
    this.partials = new Partials(fs, sr, 0.001);
    const a = [1, 0.3, 0.08, 0.14, 0.07];
    for (let j = 0; j < fs.length; j++) this.partials.amps[j] = a[j] * (fs[j] > 700 ? 700 / fs[j] : 1);
  }
  run(out: { dry: number; send: number }): boolean {
    const P = REWARD_PARAMS.bowl;
    const e = envAt(this.t / this.sr, P.riseS, 0, P.releaseS, true);
    this.t++;
    const y = this.level * e * this.partials.run() * 0.6;
    out.dry += y;
    out.send += y * 0.4;
    return this.t < (P.riseS + P.releaseS) * this.sr;
  }
}

/** The chord note above a chord note (as ratios to the root): root to third, third to fifth, fifth to octave. */
function noteAbove(ratio: number): number {
  const oct = 2 ** Math.floor(Math.log2(ratio) + 1e-9);
  const deg = ratio / oct;
  return oct * (deg < 1.1 ? 5 / 4 : deg < 1.4 ? 3 / 2 : 2);
}

class Settle implements Voice {
  private t = 0;
  private ph = 0;
  private sr: number;
  private level: number;
  private lo: number;
  private hi: number;
  constructor(sr: number, rootHz: number, ratio: number, level: number) {
    this.sr = sr;
    this.level = level;
    this.lo = rootHz * ratio;
    this.hi = rootHz * noteAbove(ratio);
  }
  run(out: { dry: number; send: number }): boolean {
    const P = REWARD_PARAMS.settle;
    const ts = this.t / this.sr;
    const total = P.riseS + P.releaseS;
    const e = envAt(ts, P.riseS, 0, P.releaseS);
    // Two still notes of the chord: the upper one hands over to the lower (a crossfade, not a slide).
    const g = Math.min(1, ts / P.glideS);
    const x = 0.5 - 0.5 * Math.cos(Math.PI * g);
    // One phase at 1 Hz steps keeps both notes and their octaves exact.
    this.ph += 1 / this.sr;
    const a = TWO_PI * this.ph;
    const y = this.level * e * 1.6 * ((1 - x) * 0.7 * Math.sin(a * this.hi) + (0.3 + 0.7 * x) * (Math.sin(a * this.lo) + 0.25 * Math.sin(2 * a * this.lo)));
    this.t++;
    out.dry += y;
    out.send += y * 0.45;
    return ts < total;
  }
}

/** Plays rewards and recoveries; at most 3 at once (an extra one replaces nothing: it is skipped). */
export class RewardBank {
  private voices: Voice[] = [];
  private rng: Rng;
  private acc = { dry: 0, send: 0 };
  played = 0;
  private sr: number;
  /** The sound character the pitched rewards are voiced in (set by the feedback core from settings). */
  character: SoundCharacterId = DEFAULT_CHARACTER;
  private tuning: Tuning;
  constructor(sr: number, seed: number, tuning: Tuning = { rootHz: DEFAULT_ROOT_HZ }) {
    this.sr = sr;
    this.rng = new Rng(seed ^ 0x7e3a);
    this.tuning = tuning;
  }
  get active(): number {
    return this.voices.length;
  }
  /** Start a reward sound. Returns false when it was not started (sound 'none' or 3 already playing). */
  reward(kind: FeedbackEventKind, sound: RewardSound): boolean {
    if (sound === 'none' || this.voices.length >= 3) return false;
    const r = KIND_RATIO[kind] ?? 1;
    const P = REWARD_PARAMS;
    const root = this.tuning.rootHz;
    this.voices.push(
      sound === 'birds'
        ? new Birds(this.sr, this.rng, root, P.birds.level)
        : sound === 'swell'
          ? new Swell(this.sr, root, KIND_CHORD[kind] ?? KIND_CHORD.calm, P.swell.level, this.character)
          : new BowlHum(this.sr, root, r, P.bowl.level),
    );
    this.played++;
    return true;
  }
  /** Start the recovery settle. */
  recovery(kind: FeedbackEventKind): boolean {
    if (this.voices.length >= 3) return false;
    this.voices.push(new Settle(this.sr, this.tuning.rootHz, KIND_RATIO[kind] ?? 1, REWARD_PARAMS.settle.level));
    this.played++;
    return true;
  }
  /** One sample: dry and room send. */
  run(): { dry: number; send: number } {
    const a = this.acc;
    a.dry = 0;
    a.send = 0;
    for (let k = this.voices.length - 1; k >= 0; k--) {
      if (!this.voices[k].run(a)) this.voices.splice(k, 1);
    }
    return a;
  }
}
