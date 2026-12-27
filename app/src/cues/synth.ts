/**
 * Cue sound synthesis: a pure, deterministic render of one cue into a mono buffer.
 *
 * Designed as a safety signal (polyvagal: warm, low, slow-onset, prosodic), never an alarm:
 *  - every note rises on a raised-cosine fade of at least CUE_LIMITS.minOnsetS and falls on a
 *    raised-cosine fade of at least minReleaseS, so the cue starts and ends at exact zero;
 *  - fundamentals stay between 110 and 440 Hz and everything passes two low-pass stages capped at
 *    2.2 kHz, so there is nothing piercing;
 *  - the notes follow a spoken-phrase contour (a gentle step down, a soft rise and return, or a
 *    two-note "mm-hm"), the melody of a calm voice. Every note is a note of the just major chord on
 *    the cue root (4 : 5 : 6 in any octave) and is held still: no slides, no clashing intervals;
 *  - nothing is amplitude-modulated at a steady rate and no two partials are detuned against each
 *    other, so nothing pulses or beats;
 *  - the result is normalized to the person's volume under a hard ceiling.
 */

import { FADE, OnePole, Pink, Rng, Svf, TWO_PI } from '../audio/dsp';
import { type Recorded, type RecordedVoice, nearestTake } from '../audio/recorded';
import { CUE_LIMITS, CUE_ROOT_HZ } from './params';
import { sanitizeCueSound, type CueContour, type CueSound, type CueVoice } from './settings';

interface Note {
  /** Start, s. */
  at: number;
  /** Body length, s (release follows). */
  len: number;
  /** Pitch, in steps up the chord from the cue's own note (root, third, fifth, root ...). */
  step: number;
  /** Peak level of this note relative to the cue. */
  amp: number;
}

/** The notes of a contour over a body of `len` seconds. */
export function contourNotes(contour: CueContour, len: number): Note[] {
  switch (contour) {
    case 'settle':
      // The note above, easing down onto the cue's own note: a relaxed out-breath "mmm".
      return [{ at: 0, len: len * 0.45, step: 1, amp: 0.85 }, { at: len * 0.38, len: len * 0.62, step: 0, amp: 1 }];
    case 'lilt':
      // Up one note of the chord and home again: a warm "hmm".
      return [{ at: 0, len: len * 0.36, step: 0, amp: 1 }, { at: len * 0.3, len: len * 0.36, step: 1, amp: 0.9 }, { at: len * 0.6, len: len * 0.4, step: 0, amp: 0.9 }];
    case 'call':
      // Two soft notes, the second one note lower: "mm-hm", the sound of someone listening.
      return [{ at: 0, len: len * 0.5, step: 1, amp: 1 }, { at: len * 0.42, len: len * 0.58, step: 0, amp: 0.85 }];
    case 'still':
    default:
      return [{ at: 0, len, step: 0, amp: 1 }];
  }
}

/**
 * The notes a cue may stand on, as ratios to the root: root, fifth, octave and the third above it (160, 240, 320,
 * 400 Hz). An open ladder: neighbours stand half the root apart, so two overlapping notes never beat as a buzz
 * (a third voiced low, 200 against 160 or 240 Hz, beats at 40 Hz).
 */
const LADDER = [1, 3 / 2, 2, 5 / 2] as const;

/** A ladder note by index: 0 is the root. Indices past either end hold the end note. */
export function chordNote(index: number): number {
  return LADDER[Math.max(0, Math.min(LADDER.length - 1, index))];
}

/** The ladder note a cue starts from for a pitch offset in semitones: the nearest one that leaves a note above it. */
export function chordIndex(pitchSt: number): number {
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < LADDER.length - 1; i++) {
    const d = Math.abs(Math.log2(LADDER[i]) - pitchSt / 12);
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

/** Partials (ratio, level) of each voice. No detuned pairs, so nothing beats. Bowl and chord also sound the next chord notes (see render). */
const PARTIALS: Record<Exclude<CueVoice, 'breath'>, [number, number][]> = {
  hum: [[1, 1], [2, 0.35], [3, 0.19], [4, 0.1], [5, 0.05]],
  flute: [[1, 1], [2, 0.18], [3, 0.06]],
  // The fullest cue voice. Its upper harmonics stay soft: two overlapping notes a fifth apart put their 3rd and 4th
  // harmonics 80 Hz from each other, which is rough when they are strong.
  strings: [[1, 1], [2, 0.35], [3, 0.15], [4, 0.07], [5, 0.03]],
  // A singing bowl: its low hum, the warm fundamental and its octaves; its shimmer is the next two chord notes, an octave up.
  bowl: [[0.5, 0.22], [1, 1], [2, 0.34], [4, 0.1]],
  // The note with a soft octave beneath and above; the next two chord notes complete the chord.
  chord: [[0.5, 0.45], [1, 1], [2, 0.18]],
};

/** The recording each cue voice plays: the same notes under the same envelope. "Exhale" is breath on a note, which no recording in the library is. */
export const CUE_RECORDING: Record<CueVoice, RecordedVoice | null> = { hum: 'clarinet', flute: 'recorder', strings: 'strings', chord: 'strings', bowl: 'bowl', breath: null };

/** Raised-cosine rise and an even (exponential) release around a body; exact zero at both ends. */
function env(t: number, rise: number, body: number, release: number): number {
  if (t <= 0) return 0;
  if (t < rise) return 0.5 - 0.5 * Math.cos((Math.PI * t) / rise);
  // The release starts when the rise is over, even where the rise is longer than the body: never a step.
  const hold = Math.max(body, rise);
  if (t < hold) return 1;
  const u = (t - hold) / release;
  if (u >= 1) return 0;
  // An exponential fall (audio/dsp.ts FADE): even to the ear, and exactly zero at its end.
  return (Math.exp(FADE.fallK * (1 - u)) - 1) / (Math.exp(FADE.fallK) - 1);
}

/** Small room: four combs into two allpasses (Schroeder), deterministic. Two with different lengths make a stereo space. */
class Room {
  private combs: { buf: Float32Array; i: number; lp: number }[];
  private aps: { buf: Float32Array; i: number }[];
  private decay: number;
  constructor(sr: number, decay: number, spread = 0) {
    this.decay = decay;
    this.combs = [0.0297, 0.0371, 0.0411, 0.0437].map((s) => ({ buf: new Float32Array(Math.round((s + spread) * sr)), i: 0, lp: 0 }));
    this.aps = [0.005, 0.0017].map((s) => ({ buf: new Float32Array(Math.max(1, Math.round((s + spread * 0.3) * sr))), i: 0 }));
  }
  run(x: number): number {
    let y = 0;
    for (const c of this.combs) {
      const o = c.buf[c.i];
      c.lp = o * 0.6 + c.lp * 0.4;
      c.buf[c.i] = x + c.lp * this.decay;
      c.i = (c.i + 1) % c.buf.length;
      y += o;
    }
    y *= 0.25;
    for (const a of this.aps) {
      const o = a.buf[a.i];
      const v = y + o * 0.5;
      a.buf[a.i] = v;
      a.i = (a.i + 1) % a.buf.length;
      y = o - v * 0.5;
    }
    return y;
  }
}

export interface RenderOptions {
  /** Master cue level 0..1 multiplied into the cue's own volume. */
  master?: number;
  seed?: number;
  /** Real recordings, when they have been read. A voice without one is computed. */
  recorded?: Recorded;
}

/** Total length of a cue, s: body plus release plus room tail. */
export function cueDurationS(s: CueSound): number {
  const c = sanitizeCueSound(s, s);
  return c.lengthS + Math.max(CUE_LIMITS.minReleaseS, c.lengthS * 0.6) + CUE_LIMITS.roomTailS;
}

/** Render one cue, mono (the middle of the stereo render), at `sr`. */
export function renderCue(sound: CueSound, sr: number, opts: RenderOptions = {}): Float32Array {
  const { l, r } = renderCueStereo(sound, sr, opts);
  const m = new Float32Array(l.length);
  for (let i = 0; i < m.length; i++) m[i] = 0.5 * (l[i] + r[i]);
  return m;
}

/** Render one cue in stereo at `sr`. The same inputs always give the same samples (rule 4). */
export function renderCueStereo(sound: CueSound, sr: number, opts: RenderOptions = {}): { l: Float32Array; r: Float32Array } {
  const s = sanitizeCueSound(sound, sound);
  const L = CUE_LIMITS;
  const release = Math.max(L.minReleaseS, s.lengthS * 0.6);
  const n = Math.round(cueDurationS(s) * sr);
  const out = new Float32Array(n);
  const base = chordIndex(s.pitchSt);
  /** A chord note in Hz, brought into the allowed range by whole octaves (never detuned). */
  const noteHz = (index: number): number => {
    let f = CUE_ROOT_HZ * chordNote(index);
    while (f > L.maxRootHz) f /= 2;
    while (f < L.minRootHz) f *= 2;
    return f;
  };
  const notes = contourNotes(s.contour, s.lengthS);
  const rng = new Rng(opts.seed ?? 7);
  const lpHz = L.maxLowpassHz - (L.maxLowpassHz - L.minLowpassHz) * s.warmth;
  const lp1 = new OnePole();
  const lp2 = new OnePole();
  lp1.set(lpHz, sr);
  lp2.set(lpHz * 1.2, sr);

  for (const note of notes) {
    const start = Math.round(note.at * sr);
    // Strings swell like a slow bow.
    const rise = Math.min(s.onsetS, note.len * 0.9) * (s.voice === 'strings' ? 1.3 : 1);
    const noteRelease = note === notes[notes.length - 1] ? release : Math.max(L.minReleaseS, note.len * 0.6);
    const total = Math.max(note.len, rise) + noteRelease;
    const len = Math.round(total * sr);
    if (s.voice === 'breath') {
      // A soft round note with a hint of air through a gentle band around it.
      const pink = new Pink();
      const bp = new Svf();
      let ph = 0;
      for (let i = 0; i < len && start + i < n; i++) {
        const t = i / sr;
        const f = noteHz(base + note.step);
        if (i === 0) bp.set(f * 3, 0.9, sr);
        bp.run(pink.run(rng.white()));
        ph += (TWO_PI * f) / sr;
        // Mostly a soft round note; the air is only a hint of breath on it.
        out[start + i] += (bp.bp * 0.3 + Math.sin(ph) + 0.2 * Math.sin(2 * ph)) * env(t, rise, note.len, noteRelease) * note.amp;
      }
      continue;
    }
    const f = noteHz(base + note.step);
    // Bowl and chord add the next two notes of the chord, an octave up: an open voicing, never a close low cluster.
    const up = 2;
    const parts: [number, number][] =
      s.voice === 'bowl' || s.voice === 'chord'
        ? [...PARTIALS[s.voice], [(up * CUE_ROOT_HZ * LADDER[(base + note.step + 1) % LADDER.length]) / f, s.voice === 'bowl' ? 0.3 : 0.4], [(up * CUE_ROOT_HZ * LADDER[(base + note.step + 2) % LADDER.length]) / f, s.voice === 'bowl' ? 0.16 : 0.3]]
        : PARTIALS[s.voice];
    const voice = CUE_RECORDING[s.voice];
    const takes = voice && opts.recorded?.[voice];
    if (takes) {
      // One recorded note, or for the chord voice the note with the next two of the chord above it.
      const sung = s.voice === 'chord' ? [[f, 1], ...parts.slice(-2).map(([r, a]) => [f * r, a])] : [[f, 1]];
      for (const [hz0, amp] of sung) {
        let hz = hz0;
        // Never slowed so far that the instrument is no longer itself: the same note, an octave up.
        while (hz < 0.6 * takes[0].hz) hz *= 2;
        const take = nearestTake(takes, hz);
        const step = ((hz / take.hz) * take.sr) / sr;
        const lastS = (take.data.length - 2) / step / sr;
        for (let i = 0; i < len && start + i < n; i++) {
          const t = i / sr;
          if (t >= lastS) break;
          const k = Math.floor(i * step);
          const u = i * step - k;
          const x = take.data[k] * (1 - u) + take.data[k + 1] * u;
          out[start + i] += x * amp * env(t, rise, note.len, noteRelease) * Math.min(1, (lastS - t) / 0.5) * note.amp;
        }
      }
      continue;
    }
    const phases = parts.map(() => rng.next() * TWO_PI);
    const breathy = s.voice === 'flute' ? new Pink() : null;
    const breathBp = breathy ? new Svf() : null;
    // Bowl partials ring a little longer than the body; strings swell like a slow bow.
    for (let i = 0; i < len && start + i < n; i++) {
      const t = i / sr;
      let y = 0;
      for (let k = 0; k < parts.length; k++) {
        const pf = f * parts[k][0];
        // Nothing bright and nothing that rumbles: partials outside the warm band are left out.
        if (pf > L.maxLowpassHz * 1.6 || pf < L.minPartialHz) continue;
        phases[k] += (TWO_PI * pf) / sr;
        if (phases[k] > TWO_PI) phases[k] -= TWO_PI;
        // Upper partials of a bowl fade sooner, like a real bowl after the hand lifts.
        const decay = s.voice === 'bowl' ? Math.exp(-t * (0.25 + 0.22 * k)) : 1;
        y += parts[k][1] * decay * Math.sin(phases[k]);
      }
      if (breathy && breathBp) {
        if (i === 0) breathBp.set(f * 2, 1.2, sr);
        breathBp.run(breathy.run(rng.white()));
        y += breathBp.bp * 0.35;
      }
      const e = env(t, rise, note.len, noteRelease);
      out[start + i] += y * e * note.amp;
    }
  }

  // Warmth: two low-pass stages, then a stereo room for distance and softness: the dry tone sits
  // in the middle, each side gets its own room, so the cue sounds as if it is in a quiet space.
  const roomL = new Room(sr, L.roomDecay, 0);
  const roomR = new Room(sr, L.roomDecay, 0.0023);
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const dry = lp2.run(lp1.run(out[i])) * (1 - L.roomWet);
    l[i] = dry + roomL.run(dry) * L.roomWet * 2;
    r[i] = dry + roomR.run(dry) * L.roomWet * 2;
  }

  // Fade the last 0.5 s of the tail to exact zero (the room may still ring).
  const tail = Math.round(0.5 * sr);
  for (let i = 0; i < tail && n - 1 - i >= 0; i++) {
    const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / tail);
    l[n - 1 - i] *= w;
    r[n - 1 - i] *= w;
  }
  l[0] = 0;
  r[0] = 0;

  // Level by loudness, not by peak: the RMS of the sounding part (body and release) meets one
  // target for every voice, then the hard ceiling still holds.
  const sounding = Math.min(n, Math.round((s.lengthS + release) * sr));
  let sum = 0;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    if (i < sounding) sum += 0.5 * (l[i] * l[i] + r[i] * r[i]);
    peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
  }
  const rms = Math.sqrt(sum / Math.max(1, sounding));
  const level = s.volume * Math.min(1, Math.max(0, opts.master ?? 1));
  let g = rms > 0 ? (L.maxPeak * L.targetRmsRel * level) / rms : 0;
  if (peak * g > L.maxPeak * level) g = (L.maxPeak * level) / peak;
  for (let i = 0; i < n; i++) {
    l[i] *= g;
    r[i] *= g;
  }
  return { l, r };
}
