import { describe, expect, it } from 'vitest';
import { DEFAULT_AUDIO_SETTINGS, DEFAULT_STATE_SOUNDS, STATE_KEYS, STATE_SOUND_NAMES, mergeSettings, synthVoices } from '../../settings.ts';
import { SynthCore } from '../../synth-core.ts';
import { FrameBinder } from '../../bindings.ts';
import { slowFrame } from '../../test/helpers.ts';
import { EYE_PARAMS, LIBRARY, LIBRARY_PARAMS, isLibraryId, libraryByCategory, libraryFiles, librarySound } from '../catalog.ts';
import { LibraryPlayer, journeyMix } from '../player.ts';
import { HeadYaw, bandHz, breathSwell, eyeCalm, eyeInput, eyeMix, orbitRate } from '../eye.ts';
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

describe('weather journeys', () => {
  it('there are at least eight, each made of three nature recordings that exist', () => {
    const js = libraryByCategory('journey');
    expect(js.length).toBeGreaterThanOrEqual(8);
    for (const s of js) {
      if (s.category !== 'journey') continue;
      for (const id of [s.away, s.near, s.home]) expect(librarySound(id)?.category, `${s.id} ${id}`).toBe('nature');
      expect(new Set([s.away, s.near, s.home]).size).toBe(3);
      expect(libraryFiles(s).length).toBe(3);
    }
  });
  it('the weather is rough with the state away, calm with it held, and crosses at even loudness', () => {
    expect(journeyMix(0)).toEqual([1, 0, 0]);
    const full = journeyMix(1);
    expect(full[0]).toBe(0);
    expect(full[1]).toBeCloseTo(0, 9);
    expect(full[2]).toBeCloseTo(1, 9);
    let prevHome = -1;
    let prevAway = 2;
    for (let d = 0; d <= 1.0001; d += 0.01) {
      const m = journeyMix(d);
      expect(m[0] * m[0] + m[1] * m[1] + m[2] * m[2]).toBeCloseTo(1, 9);
      expect(m[2]).toBeGreaterThanOrEqual(prevHome);
      expect(m[0]).toBeLessThanOrEqual(prevAway);
      prevHome = m[2];
      prevAway = m[0];
    }
    // Out of range is held at the ends, never extrapolated.
    expect(journeyMix(-1)).toEqual(journeyMix(0));
    expect(journeyMix(2)).toEqual(journeyMix(1));
  });
});

describe('delta, beta and gamma states', () => {
  const bandsOf = (spec: Parameters<typeof slowFrame>[1]) => new FrameBinder(DEFAULT_AUDIO_SETTINGS).handleFrame(slowFrame(1, spec), 1).control.bands;
  it('a band has a value only with power above background AND a confirmed rhythm in that band', () => {
    const power = { delta: 4, beta: 3, gamma: 6 };
    // Power but no rhythm: nothing.
    expect(bandsOf({ alphaDb: 0, bandDb: power, tracks: [{ id: 1, freq: 10 }] })).toMatchObject({ delta: null, beta: null, gamma: null });
    const b = bandsOf({ alphaDb: 0, bandDb: power, tracks: [{ id: 1, freq: 3 }, { id: 2, freq: 20 }, { id: 3, freq: 38 }] });
    const range = DEFAULT_AUDIO_SETTINGS.warmthRangeDb;
    expect(b?.delta).toBeCloseTo(4 / range, 9);
    expect(b?.beta).toBeCloseTo(3 / range, 9);
    expect(b?.gamma).toBeCloseTo(Math.min(1, 6 / range), 9);
    // A rhythm but no measurable power: nothing.
    expect(bandsOf({ alphaDb: 0, bandDb: { beta: null }, tracks: [{ id: 2, freq: 20 }] })?.beta).toBeNull();
  });
  it('are silent until the person gives them a sound', () => {
    for (const k of ['delta', 'beta', 'gamma'] as const) expect(DEFAULT_AUDIO_SETTINGS.stateSounds[k].sound).toBe('none');
  });
});

describe('eye of the storm', () => {
  const st = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { presence: 1, strength: v }]));
  it('is off by default, and its setting survives a merge and clamps', () => {
    expect(DEFAULT_AUDIO_SETTINGS.eye).toEqual({ on: false, output: 'headphones', level: 0.8, headTracking: true });
    const m = mergeSettings(DEFAULT_AUDIO_SETTINGS, { eye: { on: true, level: 7 } });
    expect(m.eye).toEqual({ on: true, output: 'headphones', level: 1, headTracking: true });
    expect(mergeSettings(m, { eye: { output: 'speakers', headTracking: false } }).eye).toEqual({ on: true, output: 'speakers', level: 1, headTracking: false });
    expect(mergeSettings(m, { masterDb: -10 }).eye.on).toBe(true);
  });
  it('every recording it needs is in the app, and none is a chime', () => {
    for (const f of [EYE_PARAMS.wallFile, EYE_PARAMS.windFile, EYE_PARAMS.floorFile, EYE_PARAMS.canopyFile, ...EYE_PARAMS.rainFiles]) {
      expect(FILES.has(f), f).toBe(true);
      expect(f.startsWith('nature/')).toBe(true);
    }
  });
  it('the eye opens only with a measured lock, and beta closes it again', () => {
    expect(eyeCalm(eyeInput({}))).toBe(0);
    expect(eyeCalm(eyeInput(st({ alpha: 0, phi: 0, octave: 0 })))).toBe(0);
    expect(eyeCalm(eyeInput(st({ phi: EYE_PARAMS.fullAt })))).toBe(1);
    expect(eyeCalm(eyeInput(st({ octave: 1 })))).toBe(1);
    expect(eyeCalm(eyeInput(st({ alpha: 1 })))).toBeCloseTo(EYE_PARAMS.alphaShare);
    const sheared = eyeCalm(eyeInput(st({ phi: 1, beta: 1 })));
    expect(sheared).toBeCloseTo(1 - EYE_PARAMS.shearShare);
    // More lock never closes the eye.
    let last = -1;
    for (let v = 0; v <= 1; v += 0.05) {
      const c = eyeCalm(eyeInput(st({ phi: v })));
      expect(c).toBeGreaterThanOrEqual(last);
      last = c;
    }
  });
  it('the tuning follows which cascade locked: golden ratio steps, or whole-number harmony for octave', () => {
    expect(eyeInput(st({ phi: 0.5 })).octave).toBe(0);
    expect(eyeInput(st({ octave: 0.5 })).octave).toBe(1);
    const phi = (1 + Math.sqrt(5)) / 2;
    for (let i = 0; i < 5; i++) {
      expect(bandHz(i, 160, 0)).toBeCloseTo(160 * phi ** i, 6);
      expect(bandHz(i, 160, 1)).toBeCloseTo(160 * EYE_PARAMS.justRatios[i], 6);
      // Every note stays in the warm range.
      expect(bandHz(i, 176, 0)).toBeLessThan(1500);
    }
  });
  it('as the eye opens the storm falls back and darkens, the bands move out, and the rain sings only with a lock', () => {
    const shut = eyeMix(0, 0, 0);
    const open = eyeMix(1, 0, 0);
    expect(shut.singGain).toBe(0);
    expect(shut.canopyGain).toBe(0);
    expect(shut.floorGain).toBe(0);
    expect(open.singGain).toBeGreaterThan(1);
    expect(open.wallGain).toBeLessThan(shut.wallGain * 0.2);
    expect(open.wallCutHz).toBeLessThan(shut.wallCutHz);
    expect(open.radius).toBeGreaterThan(shut.radius * 3);
    expect(open.airCutHz).toBeLessThan(shut.airCutHz);
    let last = eyeMix(0, 0, 0);
    for (let c = 0.05; c <= 1.001; c += 0.05) {
      const m = eyeMix(c, 0, 0);
      expect(m.wallGain).toBeLessThanOrEqual(last.wallGain);
      expect(m.singGain).toBeGreaterThanOrEqual(last.singGain);
      expect(m.radius).toBeGreaterThanOrEqual(last.radius);
      // Never a bright filter anywhere in the scene.
      expect(Math.max(m.wallCutHz, m.airCutHz)).toBeLessThanOrEqual(2600);
      last = m;
    }
  });
  it('the canopy needs a gamma rhythm inside an open eye, and the sea floor follows delta', () => {
    expect(eyeMix(0, 0, 1).canopyGain).toBe(0);
    expect(eyeMix(1, 0, 0).canopyGain).toBe(0);
    expect(eyeMix(1, 0, 1).canopyGain).toBeGreaterThan(0);
    expect(eyeMix(0, 1, 0).floorGain).toBeGreaterThan(eyeMix(0, 0.3, 0).floorGain);
  });
  it('the circle turns only while an alpha rhythm is measured, at a pace set by its frequency', () => {
    expect(orbitRate(10, 0)).toBe(0);
    expect(orbitRate(10, 1)).toBeCloseTo((2 * Math.PI) / EYE_PARAMS.orbitS);
    expect(orbitRate(12, 1)).toBeGreaterThan(orbitRate(9, 1));
  });
  it('the breath moves the circle only when a breath is measured', () => {
    expect(breathSwell(null, 6)).toBe(0);
    expect(breathSwell(0, 0)).toBe(0);
    expect(breathSwell(0, EYE_PARAMS.breathFullBpm)).toBe(1);
    expect(breathSwell(Math.PI, 100)).toBe(-1);
    expect(breathSwell(0, null)).toBe(EYE_PARAMS.breathPhaseOnlyDepth);
  });
  it('head tracking follows a real turn about the vertical, ignores drift and tilt, and re-centres', () => {
    const n = EYE_PARAMS.motionRateHz;
    const rep = (v: number[], k: number) => Array.from({ length: 3 * k }, (_, i) => v[i % 3]);
    // One second turning left at 30 degrees a second, headset upright (gravity on z).
    const h = new HeadYaw();
    h.push(rep([0, 0, 1], n), rep([0, 0, 30], n));
    expect((h.yaw * 180) / Math.PI).toBeGreaterThan(27);
    expect((h.yaw * 180) / Math.PI).toBeLessThan(30.01);
    // The same turn with the headset sitting on its side reads the same.
    const side = new HeadYaw();
    side.push(rep([1, 0, 0], n), rep([30, 0, 0], n));
    expect(side.yaw).toBeCloseTo(h.yaw, 6);
    // A nod (rotation about a level axis) and slow sensor drift do not turn the scene.
    const nod = new HeadYaw();
    nod.push(rep([0, 0, 1], n), rep([40, 0, 0], n));
    nod.push(rep([0, 0, 1], 60 * n), rep([0, 0, 1], 60 * n));
    expect(nod.yaw).toBe(0);
    // Holding still, the scene comes back to centre.
    h.push(rep([0, 0, 1], 120 * n), rep([0, 0, 0], 120 * n));
    expect(Math.abs(h.yaw)).toBeLessThan(0.01);
    // Never past the cap, and the same samples always give the same turn.
    const far = new HeadYaw();
    far.push(rep([0, 0, 1], 20 * n), rep([0, 0, 200], 20 * n));
    expect((far.yaw * 180) / Math.PI).toBeLessThanOrEqual(EYE_PARAMS.headMaxDeg);
    const again = new HeadYaw();
    again.push(rep([0, 0, 1], n), rep([0, 0, 30], n));
    expect(again.yaw).toBeGreaterThan(0);
  });
});

describe('recorded sustained instruments obey AudioScheduledSourceNode lifecycle', () => {
  function makeStrictContext() {
    let startCalls = 0;
    let stopCalls = 0;
    const param = () => ({
      value: 0,
      setValueAtTime: () => {},
      linearRampToValueAtTime: () => {},
      setTargetAtTime: () => {},
      cancelScheduledValues: () => {},
    });
    const node = () => ({
      connect(dest: unknown) { return dest; },
      disconnect() {},
    });
    const ctx = {
      currentTime: 0,
      sampleRate: 48000,
      destination: node(),
      createGain: () => ({ ...node(), gain: param() }),
      createStereoPanner: () => ({ ...node(), pan: param() }),
      createConvolver: () => ({ ...node(), buffer: null }),
      createDynamicsCompressor: () => ({ ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }),
      createBuffer: (ch: number, len: number, sr: number) => {
        const chans = Array.from({ length: ch }, () => new Float32Array(len));
        return { duration: len / sr, sampleRate: sr, length: len, numberOfChannels: ch, getChannelData: (i: number) => chans[i] } as unknown as AudioBuffer;
      },
      createBufferSource: () => {
        let started = false;
        return {
          ...node(),
          buffer: null,
          loop: false,
          playbackRate: param(),
          onended: null as (() => void) | null,
          start() {
            started = true;
            startCalls++;
          },
          stop() {
            if (!started) {
              throw new DOMException(
                "Failed to execute 'stop' on 'AudioScheduledSourceNode': cannot call stop without calling start first.",
                'InvalidStateError',
              );
            }
            stopCalls++;
          },
        };
      },
    };
    return {
      ctx: ctx as unknown as BaseAudioContext,
      setTime: (t: number) => { ctx.currentTime = t; },
      counts: () => ({ startCalls, stopCalls }),
    };
  }

  it('calls start() before stop() on every sustained music instrument', async () => {
    const sustained = LIBRARY.filter((s) => s.category === 'music' && s.kind === 'sustain');
    expect(sustained.length).toBeGreaterThan(0);
    const { ctx, setTime, counts } = makeStrictContext();
    const fakeBuf = ctx.createBuffer(1, 48000 * 12, 48000);
    const player = new LibraryPlayer(ctx, ctx.destination, {
      baseUrl: '/sounds/',
      loadBuffer: async () => fakeBuf,
    });
    for (const s of sustained) {
      setTime(ctx.currentTime + 1);
      player.previewSound(s.id, 6);
      // Flush async buffer loading so voice.loaded becomes true before ticking.
      await new Promise((r) => setTimeout(r, 0));
      player.update({}, 160, 1, true);
      setTime(ctx.currentTime + 0.5);
      player.update({}, 160, 1, true);
    }
    const { startCalls, stopCalls } = counts();
    expect(startCalls).toBeGreaterThan(0);
    expect(stopCalls).toBeGreaterThan(0);
    player.dispose();
  });

  it('while Harmony sounds, every other voice steps back to the declared share, and returns after', async () => {
    const { ctx, setTime } = makeStrictContext();
    const fakeBuf = ctx.createBuffer(1, 48000 * 12, 48000);
    const player = new LibraryPlayer(ctx, ctx.destination, { baseUrl: '/sounds/', loadBuffer: async () => fakeBuf });
    player.setSounds(mergeSettings(DEFAULT_AUDIO_SETTINGS, { stateSounds: { alpha: { sound: 'music-piano-upright' }, both: { sound: 'music-piano-grand' } } }).stateSounds);
    const on = { presence: 1, strength: 1 };
    const off = { presence: 1, strength: 0 };
    const run = (both: typeof on, s: number) => {
      for (let i = 0; i < s * 10; i++) {
        setTime(ctx.currentTime + 0.1);
        player.update({ alpha: on, both } as never, 160, 1, true);
      }
      return player.debug().find((v) => v.state === 'alpha')!.level;
    };
    await new Promise((r) => setTimeout(r, 0));
    expect(run(off, 12)).toBeCloseTo(1, 2);
    expect(run(on, 20)).toBeCloseTo(LIBRARY_PARAMS.harmonyThin, 2);
    expect(run(off, 25)).toBeCloseTo(1, 2);
    player.dispose();
  });
});
