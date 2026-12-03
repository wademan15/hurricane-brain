/**
 * Every sound in the app is held to the sound rules (README "Sound rules"): warm, low, soft and in
 * one key. A sound that is consonant but bright fails here, as it should have before.
 */
import { describe, expect, it } from 'vitest';
import { renderCue } from '../../cues/synth.ts';
import { CUE_EVENT_IDS, CUE_VOICES, DEFAULT_CUE_SETTINGS } from '../../cues/settings.ts';
import { SILENT_FEEDBACK } from '../feedback-types.ts';
import { type AudioSettingsPatch, BUILTIN_STATE_SOUND_IDS, synthVoices } from '../settings.ts';
import { STACK, SynthCore, type SynthControl, type VoiceControl } from '../synth-core.ts';
import { SOUND_CHARACTER_IDS, WARM, brightnessCap, characterOf, toneTable } from '../timbre.ts';
import { SR, slice } from './helpers.ts';
import { MOVE_LIMITS, fastestDrop, flutter, moveFailures, warmFailures, warmScore } from './warm-rules.ts';

const off = { on: false, warmth: 0, artifact: false };
const voice = (id: number, freqHz: number, extra: Partial<VoiceControl> = {}): VoiceControl => ({ id, on: true, freqHz, heightDb: 14, phi: 0, octave: 0, both: 0, ...extra });

/** Render with the settings a person hears by default (space on, stack tuning). */
function render(seconds: number, control: (t: number) => SynthControl, settings: AudioSettingsPatch = {}, each?: (core: SynthCore, t: number) => void): Float32Array {
  const core = new SynthCore(SR, synthVoices(settings));
  const total = Math.round(seconds * SR);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  for (let pos = 0; pos < total; pos += 128) {
    const t = pos / SR;
    core.setControl(control(t));
    each?.(core, t);
    core.render(left, right, pos, Math.min(128, total - pos));
  }
  for (let i = 0; i < total; i++) left[i] = 0.5 * (left[i] + right[i]);
  return left;
}

const alphaBed = { on: true, warmth: 1, artifact: false, freqHz: 10 };
const STATES: Record<string, (t: number) => SynthControl> = {
  alpha: () => ({ voices: [voice(1, 10)], bed: alphaBed }),
  theta: () => ({ voices: [voice(1, 6)], bed: off, theta: 1 }),
  phi: () => ({ voices: [10, 16.18, 26.18].map((f, k) => voice(k + 1, f, { phi: 1 })), bed: alphaBed }),
  octave: () => ({ voices: [10, 20, 40].map((f, k) => voice(k + 1, f, { octave: 1 })), bed: alphaBed }),
  both: () => ({ voices: [10, 16.18, 20, 26.18].map((f, k) => voice(k + 1, f, { phi: 1, octave: 1, both: 1 })), bed: alphaBed }),
  everything: () => ({ voices: [6, 10, 16.18, 20, 26.18, 40].map((f, k) => voice(k + 1, f, { phi: 1, octave: 1, both: 1 })), bed: alphaBed, theta: 1 }),
};

describe('the warm voicing', () => {
  it('no character can put a harmonic above 2 kHz within 30 dB of its strongest, at any chord note', () => {
    const out = new Float64Array(8);
    for (const id of SOUND_CHARACTER_IDS) {
      for (const h of STACK.tones) {
        const hz = (160 * h) / 24;
        toneTable(characterOf(id), hz, { rolloffStartHz: 2000, rollExp: 0, sampleRate: SR }, out);
        const top = Math.max(...out);
        for (let k = 1; k <= 8; k++) {
          if (k * hz >= 2000) expect(20 * Math.log10(out[k - 1] / top + 1e-12), `${id} ${hz.toFixed(0)} Hz harmonic ${k}`).toBeLessThanOrEqual(-30);
          if (k > WARM.harmonics) expect(out[k - 1]).toBe(0);
        }
      }
    }
  });

  it('the brightness cap leaves the warm band alone and closes above it', () => {
    expect(brightnessCap(320)).toBeGreaterThan(0.99);
    expect(20 * Math.log10(brightnessCap(2800))).toBeLessThan(-24);
    expect(20 * Math.log10(brightnessCap(4000))).toBeLessThan(-36);
  });

  it('the measures tell a bright sound from a warm one', () => {
    const tone = (hz: number) => Float32Array.from({ length: 2 * SR }, (_, i) => 0.2 * Math.sin((2 * Math.PI * hz * i) / SR));
    // The tone that was shipped before: a pure 1,280 Hz sine with a partial at 2,560 Hz.
    const shrill = tone(1280).map((v, i) => v + 0.1 * Math.sin((2 * Math.PI * 2560 * i) / SR));
    expect(warmFailures(shrill).join()).toMatch(/centroid.*above 2 kHz/);
    expect(warmScore(tone(3000)).sharpAcum).toBeGreaterThan(warmScore(tone(320)).sharpAcum * 2);
    expect(warmFailures(tone(320))).toEqual([]);
  });
});

describe('every sound keeps the sound rules', () => {
  for (const [name, control] of Object.entries(STATES)) {
    it(`state: ${name}`, () => {
      const x = render(12, control);
      expect(warmFailures(slice(x, 6, 12))).toEqual([]);
      // Held: no buzz, no waver, no sudden drop.
      expect(moveFailures(slice(x, 6, 12))).toEqual([]);
      expect(flutter(slice(x, 6, 12), MOVE_LIMITS.heldHz[0], MOVE_LIMITS.heldHz[1]).depth, 'waver').toBeLessThan(MOVE_LIMITS.flutter);
    });
  }

  it('the whole chord in every sound character', () => {
    for (const id of SOUND_CHARACTER_IDS) {
      const x = render(10, STATES.everything, { character: id });
      expect([...warmFailures(slice(x, 5, 10)), ...moveFailures(slice(x, 5, 10))], id).toEqual([]);
    }
  }, 240_000);

  it('a tone that changes note and a session that ends never drop suddenly', () => {
    // A beta rhythm steps from 14.5 Hz (the 480 Hz note) to 19.5 Hz (640 Hz) at 5 s; every measurement ends at 9 s.
    const x = render(16, (t) => (t < 9 ? { voices: [voice(1, 10), voice(2, t < 5 ? 14.5 : 19.5)], bed: alphaBed, theta: 1 } : { voices: [], bed: off, theta: null }));
    expect(fastestDrop(x)).toBeLessThan(MOVE_LIMITS.dropDbPer100ms.held);
  }, 60_000);

  it('the heartbeat is a soft pulse of the root and the breath guide is heard warm', () => {
    let beat = 0.5;
    const heart = render(9, () => ({ voices: [], bed: off }), {}, (core, t) => {
      while (beat <= t && beat < 8) {
        core.scheduleBeat(beat + 0.3);
        beat += 60 / 62;
      }
    });
    expect(warmFailures(heart), 'heartbeat').toEqual([]);
    expect(fastestDrop(heart), 'heartbeat').toBeLessThan(MOVE_LIMITS.dropDbPer100ms.struck);
    const air = render(14, () => ({ voices: [], bed: off }), { breathGuide: { enabled: true, bpm: 6, voice: 'air' } });
    expect(warmFailures(slice(air, 2, 14), 'nature'), 'breath air').toEqual([]);
    const tone = render(14, () => ({ voices: [], bed: off }), { breathGuide: { enabled: true, bpm: 6, voice: 'tone' } });
    expect([...warmFailures(slice(tone, 2, 14)), ...moveFailures(slice(tone, 2, 14))], 'breath tone').toEqual([]);
  }, 60_000);

  it('every sound character, on a low and a high rhythm', () => {
    for (const id of SOUND_CHARACTER_IDS) {
      const x = render(7, () => ({ voices: [voice(1, 10), voice(2, 15), voice(3, 40)], bed: off }), { character: id });
      expect([...warmFailures(slice(x, 3, 7)), ...moveFailures(slice(x, 3, 7))], id).toEqual([]);
    }
  }, 120_000);

  it('rewards and the recovery', () => {
    for (const sound of ['harp', 'swell', 'bowl'] as const) {
      const x = render(7, () => ({ voices: [], bed: off }), { feedback: { rewardSound: sound } }, (core, t) => core.setFeedback({ ...SILENT_FEEDBACK, rewards: t >= 0.2 && t < 0.2 + 128 / SR ? ['calm'] : [] }));
      expect([...warmFailures(x), ...moveFailures(x, 'struck')], sound).toEqual([]);
    }
    const x = render(6, () => ({ voices: [], bed: off }), {}, (core, t) => core.setFeedback({ ...SILENT_FEEDBACK, recoveries: t >= 0.2 && t < 0.2 + 128 / SR ? ['calm'] : [] }));
    expect([...warmFailures(x), ...moveFailures(x, 'struck')], 'settle').toEqual([]);
  });

  it('cues: every event as shipped and every voice', () => {
    const fails = (x: Float32Array) => [...warmFailures(x), ...moveFailures(x, 'struck')];
    for (const id of CUE_EVENT_IDS) expect(fails(renderCue(DEFAULT_CUE_SETTINGS.events[id], SR)), id).toEqual([]);
    for (const v of CUE_VOICES) expect(fails(renderCue({ ...DEFAULT_CUE_SETTINGS.events.reminder, voice: v }, SR)), v).toEqual([]);
  });

  it('sounds chosen for a state: nature sounds are heard warm, pitched ones keep the tonal rules', () => {
    for (const id of BUILTIN_STATE_SOUND_IDS) {
      if (id === 'default' || id === 'none') continue;
      const x = render(10, () => ({ voices: [], bed: alphaBed }), { stateSounds: { alpha: { sound: id } } });
      expect(warmFailures(slice(x, 4, 10), id === 'drone' || id === 'bowl' ? 'tonal' : 'nature'), id).toEqual([]);
    }
  }, 120_000);
});
