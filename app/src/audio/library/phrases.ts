/**
 * The notes of the library's music. Pure: the same chord, pattern and random stream give the same
 * phrase, so a replayed session plays the same music.
 *
 * One major key. Chords are the home, fourth, fifth and sixth; melodies use the five-note major
 * scale. Every phrase ends in a rest, so the music breathes and never becomes one held sound.
 * Notes are MIDI numbers in the written key (tonic E); the player moves them to the alpha root.
 */
import type { PatternName, PatternParams } from './catalog.ts';

export type ChordName = 'I' | 'IV' | 'vi' | 'V';
/** Bass note and triad of each chord. */
export const CHORDS: Record<ChordName, { bass: number; triad: readonly [number, number, number] }> = {
  I: { bass: 40, triad: [56, 59, 64] },
  IV: { bass: 45, triad: [57, 61, 64] },
  vi: { bass: 49, triad: [56, 61, 64] },
  V: { bass: 47, triad: [54, 59, 63] },
};
/** Chord orders. Each starts or ends at home. */
export const PROGRESSIONS: readonly (readonly ChordName[])[] = [
  ['I', 'IV', 'vi', 'V', 'I'],
  ['I', 'IV', 'I', 'V', 'I'],
  ['I', 'vi', 'IV', 'V', 'I'],
  ['IV', 'I', 'V', 'vi', 'I'],
];
/** Short melodies on the five-note scale. */
export const MELODIES: readonly (readonly number[])[] = [
  [71, 68, 64], [66, 68, 73, 71], [76, 73, 71, 68], [64, 66, 68], [68, 71, 76], [73, 71, 68, 64],
  [64, 68, 71], [71, 73, 76], [68, 66, 64], [76, 71, 68], [66, 71, 68], [73, 76, 71, 68],
];
/** Long sung lines: [note or rest, seconds]. */
export const LINES: readonly (readonly (readonly [number | null, number])[])[] = [
  [[64, 3], [68, 3], [71, 4.5], [null, 2.2], [73, 3], [71, 3], [68, 5], [null, 2.5], [66, 3], [64, 6], [null, 3]],
  [[71, 4], [73, 2.5], [76, 5], [null, 2.5], [73, 3], [71, 2.5], [68, 5], [null, 2.2], [64, 6], [null, 3]],
  [[68, 3.5], [66, 2.5], [64, 5], [null, 2.5], [68, 3], [71, 3], [73, 5], [null, 2], [71, 3], [68, 6], [null, 3]],
  [[76, 4], [73, 3], [71, 5], [null, 2.4], [68, 3], [71, 3.5], [64, 6], [null, 3]],
  [[64, 4], [66, 2.5], [68, 3], [71, 5.5], [null, 2.5], [73, 3], [68, 6], [null, 3]],
  [[71, 3], [68, 3], [66, 4.5], [null, 2.2], [64, 3], [68, 3], [71, 6], [null, 3]],
  [[73, 4], [76, 3], [73, 2.5], [71, 5], [null, 2.5], [68, 3], [66, 3], [64, 6], [null, 3]],
  [[68, 4.5], [71, 3], [76, 5.5], [null, 2.5], [73, 3.5], [71, 6], [null, 3]],
];

export interface NoteEvent {
  /** Seconds from the start of the phrase. */
  t: number;
  midi: number;
  /** 0..1 before the instrument's own level. */
  gain: number;
  /** -1 left .. 1 right. */
  pan: number;
  /** Sustained notes only: seconds held, and the swell and release times. */
  dur?: number;
  att?: number;
  rel?: number;
}
export interface Phrase {
  notes: NoteEvent[];
  /** Seconds until the next phrase may start (the rest is inside this). */
  lengthS: number;
}

/** Small seeded generator (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Timing is played by hand: each note lands up to this far from the written time, seconds. */
const HUMAN_S = 0.018;
/** The note a third under, inside the key: a major third under the third and sixth of the scale, a minor third under the rest. */
const under = (m: number) => {
  const d = (((m - 64) % 12) + 12) % 12;
  return m - (d === 4 || d === 9 ? 4 : 3);
};

/**
 * One phrase of `pattern` over `chord`. `n` counts this voice's phrases from 0, so written
 * variations come round in order; `rnd` supplies the melody choice and the hand timing.
 */
export function writePhrase(pattern: PatternName, params: PatternParams, chord: ChordName, n: number, rnd: () => number): Phrase {
  const { bass: b, triad } = CHORDS[chord];
  const h = () => (rnd() * 2 - 1) * HUMAN_S;
  const lv = () => 0.9 + rnd() * 0.15;
  const pick = () => MELODIES[Math.floor(rnd() * MELODIES.length) % MELODIES.length];
  const notes: NoteEvent[] = [];
  const put = (t: number, midi: number, gain: number, pan = 0) => notes.push({ t: Math.max(0, t + h()), midi, gain: gain * lv(), pan });
  switch (pattern) {
    case 'roll': {
      const gap = params.gap ?? 0.36;
      const ch = [b, b + 7, b + 12, ...triad];
      ch.forEach((m, i) => put(gap * i, m, 0.5 * (0.8 + 0.04 * i), -0.3 + 0.1 * i));
      const e = gap * ch.length;
      pick().slice(0, 3).forEach((m, i) => put(e + 0.5 + i * 1.1, m, 0.6, 0.15));
      return { notes, lengthS: params.bar ?? 9.5 };
    }
    case 'bass': {
      put(0, b, 0.6, -0.2);
      triad.forEach((m, i) => put(1.5 + 0.045 * i, m, 0.42));
      pick().slice(0, n % 3 === 2 ? 2 : 1).forEach((m, i) => put(3.0 + i * 0.75, m, 0.55, 0.2));
      // A longer breath after every fourth bar.
      return { notes, lengthS: (params.bar ?? 4.5) + (n % 3 === 2 ? 0.75 : 0) + (n % 4 === 3 ? 3.5 : 0) };
    }
    case 'wave': {
      const step = params.step ?? 0.6;
      const g = params.g ?? 0.5;
      const up = [b + 12, triad[0], triad[1], triad[2], triad[0] + 12, triad[2], triad[1]];
      const alt = [b + 12, triad[1], triad[2], triad[0] + 12, triad[1] + 12, triad[0] + 12, triad[2]];
      (n % 3 === 2 ? alt : up).forEach((m, i) => put(step * i, m, g * (i === 0 || i === 4 ? 1 : 0.8), -0.3 + 0.1 * i));
      return { notes, lengthS: params.bar ?? 6.5 };
    }
    case 'sparse': {
      const step = params.step ?? 1.8;
      const g = params.g ?? 0.6;
      const mel = pick();
      if (params.bass !== false) put(0, b + 12, g * 0.8, -0.2);
      mel.forEach((m, i) => {
        put(0.3 + step * i, m, g, -0.2 + 0.15 * i);
        if (params.dyad && i === mel.length - 1) put(0.35 + step * i, under(m), g * 0.7);
      });
      return { notes, lengthS: 0.3 + step * mel.length + 2.6 };
    }
    case 'line': {
      const g = params.g ?? 0.6;
      const att = params.att ?? 0.9;
      const line = LINES[((params.which ?? 0) + n) % LINES.length];
      let t = 0;
      for (const [m, d] of line) {
        if (m !== null) {
          notes.push({ t, midi: m, gain: g, pan: 0, dur: d - 0.6, att, rel: 1.8 });
          if (params.second && d >= 4) notes.push({ t: t + 0.4, midi: under(m), gain: g * 0.6, pan: 0.3, dur: d - 1.0, att, rel: 1.8 });
        }
        t += d;
      }
      return { notes, lengthS: t };
    }
    case 'swells': {
      const g = params.g ?? 0.5;
      const d = 5.5;
      const sw = (t: number, midi: number, gain: number, pan: number) => notes.push({ t, midi, gain, pan, dur: d, att: 1.6, rel: 2.4 });
      // Three voicings of the same chord come round in turn, so a held state hears the harmony move.
      const v = n % 3;
      const lift = params.high ? (v === 2 ? 2 : 1) : v === 1 ? 2 : -1;
      sw(0, b + 12, g, -0.3);
      if (v !== 1) sw(0.1, b + 19, g * 0.8, -0.1);
      triad.forEach((m, i) => sw(0.15 + 0.1 * i, m + (i === lift ? 12 : 0), g * 0.8, 0.1 + 0.15 * i));
      if (v === 1) sw(0.5, triad[0] + 12, g * 0.6, 0.35);
      // Chords come in pairs, with a longer breath after each pair.
      return { notes, lengthS: n % 2 === 1 ? 9.5 : 6.5 };
    }
  }
}

/** Fold a pitch by octaves into [lo, hi]. */
export function foldPitch(m: number, lo: number, hi: number): number {
  while (m < lo) m += 12;
  while (m > hi) m -= 12;
  return m;
}

/** Semitones from the written key to a root in Hz, wrapped to within half an octave either way. */
export function transposeFor(rootHz: number, tonicHz: number): number {
  let s = 12 * Math.log2(rootHz / tonicHz);
  while (s >= 6) s -= 12;
  while (s < -6) s += 12;
  return s;
}

/** The shared chord at `timeS` since the player started: every voice hears the same harmony. */
export function chordAt(timeS: number, chordS: number, seed: number): ChordName {
  const bar = Math.max(0, Math.floor(timeS / chordS));
  const cycle = Math.floor(bar / 5);
  const prog = PROGRESSIONS[cycle === 0 ? 0 : Math.floor(seeded(seed + 7919 * cycle)() * PROGRESSIONS.length) % PROGRESSIONS.length];
  return prog[bar % 5];
}
