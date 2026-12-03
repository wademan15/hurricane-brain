import { describe, expect, it } from 'vitest';
import { DEFAULT_AUDIO_SETTINGS, DEFAULT_STATE_SOUNDS, STATE_KEYS, STATE_SOUND_NAMES, synthVoices } from '../../settings.ts';
import { SynthCore } from '../../synth-core.ts';
import { LIBRARY, LIBRARY_PARAMS, isLibraryId, libraryByCategory, libraryFiles, librarySound } from '../catalog.ts';
import { CHORDS, LINES, MELODIES, PROGRESSIONS, chordAt, foldPitch, seeded, transposeFor, writePhrase, type ChordName } from '../phrases.ts';

const FILES = new Set(Object.keys(import.meta.glob('../../../../public/sounds/**/*.ogg')).map((k) => k.split('/public/sounds/')[1]));
/** Pitch classes of E major, and of its five-note scale (E F# G# B C#). */
const MAJOR = new Set([4, 6, 8, 9, 11, 1, 3]);
const FIVE = new Set([4, 6, 8, 11, 1]);
const pc = (m: number) => ((m % 12) + 12) % 12;

describe('sound library catalog', () => {
  it('has plenty to choose from in every category, each with a unique id and a name', () => {
    expect(libraryByCategory('music').length).toBeGreaterThanOrEqual(20);
    expect(libraryByCategory('tone').length).toBeGreaterThanOrEqual(10);
    expect(libraryByCategory('chime').length).toBeGreaterThanOrEqual(15);
    expect(libraryByCategory('nature').length).toBeGreaterThanOrEqual(25);
    expect(new Set(LIBRARY.map((s) => s.id)).size).toBe(LIBRARY.length);
    for (const s of LIBRARY) {
      expect(s.name.length, s.id).toBeGreaterThan(2);
      expect(isLibraryId(s.id)).toBe(true);
      expect(STATE_SOUND_NAMES[s.id]).toBe(s.name);
    }
    expect(isLibraryId('default')).toBe(false);
    expect(librarySound('music-nothing')).toBeNull();
  });
  it('every file a sound needs is in the app', () => {
    for (const s of LIBRARY) for (const f of libraryFiles(s)) expect(FILES.has(f), f).toBe(true);
  });
  it('every instrument has a recording within half an octave of any note it can be asked for', () => {
    for (const s of LIBRARY) {
      // The glockenspiel is lowered an octave on purpose (its own notes are too bright for this app).
      if (s.category !== 'music' || s.id === 'music-glockenspiel') continue;
      const rnd = seeded(5);
      for (const chord of Object.keys(CHORDS) as ChordName[]) {
        for (let n = 0; n < 12; n++) {
          for (const ev of writePhrase(s.pattern, s.params, chord, n, rnd).notes) {
            for (const tr of [-6, -3, 0, 3, 5.9]) {
              const p = foldPitch(ev.midi + s.shift + tr, s.lo, s.hi);
              const d = Math.min(...s.keys.map((k) => Math.abs(k - p)));
              expect(d, `${s.id} note ${p}`).toBeLessThanOrEqual(6.01);
            }
          }
        }
      }
    }
  });
  it('by default every state plays a real instrument or nothing, and nothing plays without a state', () => {
    for (const k of STATE_KEYS) {
      const id = DEFAULT_AUDIO_SETTINGS.stateSounds[k].sound;
      expect(id).toBe(DEFAULT_STATE_SOUNDS[k]);
      expect(id === 'none' || librarySound(id)?.category === 'music', k).toBe(true);
    }
    expect(DEFAULT_AUDIO_SETTINGS.feedback.soundscape).toBe('silence');
    expect(DEFAULT_AUDIO_SETTINGS.feedback.mixRhythm).toBe(false);
    expect(DEFAULT_AUDIO_SETTINGS.turbulence.amount).toBe(0);
  });
});

describe('the music is real harmony with room to breathe', () => {
  it('chords are major-key triads and melodies stay on the five-note scale', () => {
    for (const c of Object.values(CHORDS)) for (const m of [c.bass, ...c.triad]) expect(MAJOR.has(pc(m))).toBe(true);
    for (const mel of MELODIES) for (const m of mel) expect(FIVE.has(pc(m))).toBe(true);
    for (const line of LINES) for (const [m] of line) if (m !== null) expect(FIVE.has(pc(m))).toBe(true);
    for (const p of PROGRESSIONS) expect(p[p.length - 1]).toBe('I');
  });
  it('every phrase of every instrument stays in the key, never sounds a semitone clash at once, and ends in a rest', () => {
    for (const s of LIBRARY) {
      if (s.category !== 'music') continue;
      const rnd = seeded(11);
      for (const chord of Object.keys(CHORDS) as ChordName[]) {
        for (let n = 0; n < 10; n++) {
          const ph = writePhrase(s.pattern, s.params, chord, n, rnd);
          expect(ph.notes.length, s.id).toBeGreaterThan(0);
          for (const ev of ph.notes) expect(MAJOR.has(pc(ev.midi)), `${s.id} ${ev.midi}`).toBe(true);
          const lastOn = Math.max(...ph.notes.map((e) => e.t));
          expect(ph.lengthS - lastOn, `${s.id} rest`).toBeGreaterThanOrEqual(1.4);
          // Notes struck within 60 ms of each other are heard as one chord: no minor second or tritone among them.
          for (const a of ph.notes) for (const b of ph.notes) {
            if (a !== b && Math.abs(a.t - b.t) < 0.06) {
              const iv = Math.abs(a.midi - b.midi) % 12;
              expect([1, 6, 11].includes(iv), `${s.id} ${a.midi}+${b.midi}`).toBe(false);
            }
          }
        }
      }
    }
  });
  it('the phrases keep changing: an instrument does not repeat itself bar after bar', () => {
    for (const s of LIBRARY) {
      if (s.category !== 'music') continue;
      const rnd = seeded(3);
      const seen = new Set<string>();
      for (let n = 0; n < 40; n++) {
        const chord = chordAt(n * 7, LIBRARY_PARAMS.chordS, 1);
        seen.add(writePhrase(s.pattern, s.params, chord, n, rnd).notes.map((e) => e.midi).join(','));
      }
      expect(seen.size, s.id).toBeGreaterThanOrEqual(8);
    }
  });
  it('the same seed writes the same music (a replayed session sounds the same)', () => {
    const a = writePhrase('roll', {}, 'I', 0, seeded(9));
    const b = writePhrase('roll', {}, 'I', 0, seeded(9));
    expect(a).toEqual(b);
    expect(chordAt(0, 12, 1)).toBe('I');
    expect(chordAt(100, 12, 4)).toBe(chordAt(100, 12, 4));
  });
  it('the key follows the alpha root, within half an octave of the written key', () => {
    expect(transposeFor(LIBRARY_PARAMS.tonicHz, LIBRARY_PARAMS.tonicHz)).toBe(0);
    for (const hz of [128, 150, 163.2, 180, 208]) expect(Math.abs(transposeFor(hz, LIBRARY_PARAMS.tonicHz))).toBeLessThanOrEqual(6);
    expect(transposeFor(LIBRARY_PARAMS.tonicHz * 2, LIBRARY_PARAMS.tonicHz)).toBeCloseTo(0, 9);
  });
});

describe('the core reports each state for the library to follow', () => {
  it('alpha strength rises with a measured alpha bed and is zero without one; the core itself stays silent', () => {
    const core = new SynthCore(48000, {});
    const buf = new Float32Array(12000);
    const run = (c: SynthCore, seconds: number, on: boolean) => {
      let peak = 0;
      for (let i = 0; i < seconds * 4; i++) {
        c.setControl({ voices: [], bed: on ? { on: true, warmth: 0.9, artifact: false, freqHz: 10 } : { on: false, warmth: 0, artifact: false } });
        c.render(buf);
        for (const v of buf) peak = Math.max(peak, Math.abs(v));
      }
      return peak;
    };
    // The default alpha sound is a library instrument, so the worklet adds nothing of its own.
    expect(run(core, 12, true)).toBe(0);
    const held = core.status().states;
    expect(held.alpha.strength).toBeGreaterThan(0.5);
    expect(held.phi.strength).toBe(0);
    run(core, 20, false);
    expect(core.status().states.alpha.strength).toBe(0);
    // The old synth voice is still there for anyone who asks for it.
    const synth = new SynthCore(48000, synthVoices({}));
    expect(run(synth, 12, true)).toBeGreaterThan(0.001);
  });
});
