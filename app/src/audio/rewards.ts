/**
 * Reward and recovery sounds. Played only on reward and recovery events produced by the mind,
 * body, heart and breath measures (packages A and B), never on their own.
 *
 * Every one is soft, low-level and slow to arrive: no strike, no sharp chirp, no beep.
 * Every pitch is a note of the just major chord on the tuning root (the measured alpha rhythm x 16,
 * dsp.ts Tuning), read when the sound starts, so a reward is always in tune with the tones.
 *  harp    three soft plucked notes rising through the chord (320 to 533 Hz for a 160 Hz root), each
 *          with a 150 ms raised-cosine attack and a slow ring: a rising phrase reads as "yes", and a
 *          warm low pluck is the least urgent way to say it.
 *  swell   a warm chord of the root in the chosen sound character, rising over 2.5 s, falling over 5 s.
 *  bowl    one low sustained note with its own soft harmonics, rising over 1.5 s, no strike, a long
 *          smooth decay over 12 s.
 *  settle  (recovery) two still notes of the chord, the upper handing over to the lower (a
 *          crossfade, never a slide), rising over 1 s and releasing over 3 s.
 *
 * Each event kind has its own voicing of the same chord, so the kinds can be told apart.
 */

import { DEFAULT_ROOT_HZ, Partials, Pings, TWO_PI, type Tuning } from './dsp.ts';
import { DEFAULT_CHARACTER, RichNote, type SoundCharacterId, brightnessCap } from './timbre.ts';
import { RECORDED_PARAMS, type Recorded, type Take, TakePlayer, nearestTake } from './recorded.ts';
import type { RewardSound } from './settings.ts';
import type { FeedbackEventKind } from './feedback-types.ts';

/** Provisional reward parameters (README "Rewards"). */
export const REWARD_PARAMS = {
  harp: { level: 0.085, attackS: 0.15, decayS: 1.5, stepS: 0.42, shape: [0.8, 0.9, 1] as const, h2: 0.22, h3: 0.07, send: 0.55 },
  swell: { level: 0.09, riseS: 2.5, holdS: 0.8, releaseS: 5 },
  bowl: { level: 0.08, harmonics: [1, 0.35, 0.19, 0.1, 0.05] as const, maxHz: 330, riseS: 1.5, releaseS: 12 },
  settle: { level: 0.045, riseS: 1, releaseS: 3, glideS: 3.5 },
} as const;

/**
 * The single note each event kind stands on (bowl, settle), as a multiple of the root: all in its chord. Only the
 * open notes (root, fifth, octave): a low third (5/4) or low fifth (3/4) sits 40 Hz from the root at 160 Hz, and
 * two notes that close beat as a buzz against the session chord.
 */
export const KIND_RATIO: Record<FeedbackEventKind, number> = { calm: 1, still: 1, heart: 3 / 2, breath: 3 / 2, focus: 2 };
/** The harp's rising phrase per event kind: three notes of the root's major sixth chord. */
export const KIND_PHRASE: Record<FeedbackEventKind, readonly number[]> = {
  calm: [2, 5 / 2, 10 / 3],
  still: [3 / 2, 2, 5 / 2],
  heart: [2, 5 / 2, 3],
  breath: [3 / 2, 2, 3],
  focus: [5 / 2, 3, 10 / 3],
};
/** The swell's voicing per event kind: four notes of the root's just major chord, open (no two closer than half the root). */
export const KIND_CHORD: Record<FeedbackEventKind, readonly number[]> = {
  calm: [1, 3 / 2, 2, 5 / 2],
  still: [1, 2, 5 / 2, 3],
  heart: [1, 3 / 2, 2, 3],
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

/** Three soft plucked notes rising through the chord, each a warm note with two quiet harmonics, ringing out slowly. */
class Harp implements Voice {
  private pings: Pings;
  private notes: { at: number; f: number; amp: number }[] = [];
  private n = 0;
  private end: number;
  constructor(sr: number, rootHz: number, phrase: readonly number[], level: number) {
    const P = REWARD_PARAMS.harp;
    this.pings = new Pings(2 * phrase.length, sr);
    phrase.forEach((r, k) => this.notes.push({ at: Math.round(k * P.stepS * sr), f: rootHz * r, amp: level * P.shape[k] }));
    this.end = Math.round((phrase.length * P.stepS + 6 * P.decayS) * sr);
  }
  run(out: { dry: number; send: number }): boolean {
    const P = REWARD_PARAMS.harp;
    while (this.notes.length && this.notes[0].at <= this.n) {
      const no = this.notes.shift()!;
      // The note with its octave, and a quieter twelfth that dies sooner: a soft pluck, never a strike.
      this.pings.trigger(no.f, no.amp, P.attackS, P.decayS, 'exp', 1, P.h2 * brightnessCap(2 * no.f));
      this.pings.trigger(3 * no.f, no.amp * P.h3 * brightnessCap(3 * no.f), P.attackS, P.decayS * 0.5, 'exp', 1, 0);
    }
    const y = this.pings.run();
    out.dry += y * 0.6;
    out.send += y * P.send;
    this.n++;
    return this.n < this.end;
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
    // One warm note, brought down by octaves into the low register, with its own soft harmonics.
    let f0 = rootHz * ratio;
    while (f0 > P.maxHz) f0 /= 2;
    const fs = P.harmonics.map((_, k) => f0 * (k + 1));
    this.partials = new Partials(fs, sr, 0.001);
    for (let j = 0; j < fs.length; j++) this.partials.amps[j] = P.harmonics[j] * brightnessCap(fs[j]);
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

/**
 * The chord note above a chord note (as ratios to the root) that stands at least half the root away from it, so the
 * two never beat slower than 80 Hz at a 160 Hz root: root to fifth, fifth to octave, third to octave.
 */
export function noteAbove(ratio: number): number {
  for (let oct = 0.5; oct <= 8; oct *= 2) for (const d of [1, 5 / 4, 3 / 2]) if (oct * d - ratio >= 0.5 - 1e-9) return oct * d;
  return ratio * 2;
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
    const y = this.level * e * 1.6 * ((1 - x) * 0.7 * (Math.sin(a * this.hi) + 0.2 * Math.sin(2 * a * this.hi)) + (0.3 + 0.7 * x) * (Math.sin(a * this.lo) + 0.35 * Math.sin(2 * a * this.lo) + 0.19 * Math.sin(3 * a * this.lo)));
    this.t++;
    out.dry += y;
    out.send += y * 0.45;
    return ts < total;
  }
}

/** One note of a recorded phrase. */
interface PhraseNote {
  at: number;
  hz: number;
  amp: number;
  riseS: number;
  holdS: number;
  releaseS: number;
}

/** A reward or settle voiced by a recording: the same notes, moments and levels as the computed one. */
class RecordedPhrase implements Voice {
  private player: TakePlayer;
  private n = 0;
  private notes: PhraseNote[];
  private takes: readonly Take[];
  private sr: number;
  private send: number;
  constructor(sr: number, takes: readonly Take[], notes: PhraseNote[], send: number) {
    this.sr = sr;
    this.takes = takes;
    this.notes = notes;
    this.send = send;
    this.player = new TakePlayer(sr, notes.length);
  }
  run(out: { dry: number; send: number }): boolean {
    while (this.notes.length && this.notes[0].at * this.sr <= this.n) {
      const p = this.notes.shift()!;
      this.player.trigger(nearestTake(this.takes, p.hz), p.hz, p.amp, p.riseS, p.holdS, p.releaseS);
    }
    const y = this.player.run();
    out.dry += y * 0.6;
    out.send += y * this.send;
    this.n++;
    return this.notes.length > 0 || this.player.active > 0;
  }
}

/** The recorded voice of a reward, or null where its recording has not been read. */
function recordedReward(sr: number, rec: Recorded, root: number, kind: FeedbackEventKind, sound: Exclude<RewardSound, 'none'>): Voice | null {
  const P = REWARD_PARAMS;
  if (sound === 'harp') {
    const R = RECORDED_PARAMS.harp;
    return rec.harp ? new RecordedPhrase(sr, rec.harp, (KIND_PHRASE[kind] ?? KIND_PHRASE.calm).map((r, k) => ({ at: k * P.harp.stepS, hz: root * r, amp: P.harp.level * P.harp.shape[k], riseS: R.attackS, holdS: R.ringS, releaseS: R.releaseS })), P.harp.send) : null;
  }
  if (sound === 'swell') {
    const a = [1, 0.6, 0.4, 0.2];
    return rec.strings ? new RecordedPhrase(sr, rec.strings, (KIND_CHORD[kind] ?? KIND_CHORD.calm).map((r, k) => ({ at: 0, hz: root * r, amp: P.swell.level * a[k], riseS: P.swell.riseS, holdS: P.swell.holdS, releaseS: P.swell.releaseS })), 0.4) : null;
  }
  let hz = root * (KIND_RATIO[kind] ?? 1);
  while (hz > P.bowl.maxHz) hz /= 2;
  return rec.bowl ? new RecordedPhrase(sr, rec.bowl, [{ at: 0, hz, amp: P.bowl.level, riseS: P.bowl.riseS, holdS: 0, releaseS: P.bowl.releaseS }], 0.4) : null;
}

/** Plays rewards and recoveries; at most 3 at once (an extra one replaces nothing: it is skipped). */
export class RewardBank {
  private voices: Voice[] = [];
  private acc = { dry: 0, send: 0 };
  played = 0;
  private sr: number;
  /** The sound character the pitched rewards are voiced in (set by the feedback core from settings). */
  character: SoundCharacterId = DEFAULT_CHARACTER;
  private tuning: Tuning;
  /** Real recordings, when they have been read (recorded.ts). */
  recorded: Recorded = {};
  constructor(sr: number, seed: number, tuning: Tuning = { rootHz: DEFAULT_ROOT_HZ }) {
    this.sr = sr;
    void seed;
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
      recordedReward(this.sr, this.recorded, root, kind, sound) ??
      (sound === 'harp'
        ? new Harp(this.sr, root, KIND_PHRASE[kind] ?? KIND_PHRASE.calm, P.harp.level)
        : sound === 'swell'
          ? new Swell(this.sr, root, KIND_CHORD[kind] ?? KIND_CHORD.calm, P.swell.level, this.character)
          : new BowlHum(this.sr, root, r, P.bowl.level)),
    );
    this.played++;
    return true;
  }
  /** Start the recovery settle. */
  recovery(kind: FeedbackEventKind): boolean {
    if (this.voices.length >= 3) return false;
    const ratio = KIND_RATIO[kind] ?? 1;
    const strings = this.recorded.strings;
    const S = RECORDED_PARAMS.settle;
    const root = this.tuning.rootHz;
    const note = (at: number, r: number, amp: number): PhraseNote => ({ at, hz: root * r, amp: REWARD_PARAMS.settle.level * 1.6 * amp, riseS: S.riseS, holdS: S.holdS, releaseS: S.releaseS });
    this.voices.push(
      strings
        ? new RecordedPhrase(this.sr, strings, [note(0, noteAbove(ratio), 0.7), note(S.handS, ratio, 1)], 0.45)
        : new Settle(this.sr, root, ratio, REWARD_PARAMS.settle.level),
    );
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
