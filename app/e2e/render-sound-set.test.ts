/**
 * Renders the listening set: each state's own voice forming from nothing, each reward, and each
 * cue, as stereo WAV files in e2e/out/sound-set/. Scripted controls (labelled as demonstrations on
 * the listening page), not a recording: they are for judging the sounds by ear.
 *
 *   npx vitest run e2e/render-sound-set.test.ts
 */
import { it } from 'vitest';
import { SILENT_FEEDBACK } from '../src/audio/feedback-types.ts';
import { type AudioSettingsPatch, BUILTIN_STATE_SOUND_IDS, synthVoices } from '../src/audio/settings.ts';
import { SOUND_CHARACTER_IDS } from '../src/audio/timbre.ts';
import { SynthCore, type SynthControl, type VoiceControl } from '../src/audio/synth-core.ts';
import { renderCueStereo } from '../src/cues/synth.ts';
import { CUE_EVENT_IDS, CUE_VOICES, DEFAULT_CUE_SETTINGS } from '../src/cues/settings.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fs: any = await import('node:' + 'fs');
const outDir = new URL('out/sound-set/', new URL('.', import.meta.url));
const SR = 48000;

function wav(left: Float32Array, right: Float32Array): Uint8Array {
  const n = left.length;
  const buf = new ArrayBuffer(44 + n * 4);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, SR, true); v.setUint32(28, SR * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) {
    v.setInt16(44 + i * 4, Math.max(-32768, Math.min(32767, Math.round(left[i] * 32767))), true);
    v.setInt16(46 + i * 4, Math.max(-32768, Math.min(32767, Math.round(right[i] * 32767))), true);
  }
  return new Uint8Array(buf);
}

const ramp = (t: number, from: number, to: number) => Math.min(1, Math.max(0, (t - from) / (to - from)));
const voice = (id: number, freqHz: number, extra: Partial<VoiceControl> = {}): VoiceControl => ({ id, on: true, freqHz, heightDb: 14, phi: 0, octave: 0, both: 0, ...extra });

function render(seconds: number, control: (t: number) => SynthControl, settings: AudioSettingsPatch = {}, each?: (core: SynthCore, t: number) => void): { left: Float32Array; right: Float32Array } {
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
  const n = Math.round(0.4 * SR);
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / n);
    left[total - 1 - i] *= w;
    right[total - 1 - i] *= w;
  }
  return { left, right };
}

it('renders the listening set', () => {
  fs.mkdirSync(outDir, { recursive: true });
  const write = (name: string, x: { left: Float32Array; right: Float32Array }) => fs.writeFileSync(new URL(`${name}.wav`, outDir), wav(x.left, x.right));
  const off = { on: false, warmth: 0, artifact: false };
  // Clips run until the sound has faded by itself: nothing is cut off by the end of the file.
  const STATE_S = 28;
  const SCAPE_S = 34;
  const end = 13;
  const out = (t: number) => t < end;

  // Each state on its own: the state forms from 2 s to 9 s, holds, and the measurement ends at 13 s.
  write('state-alpha', render(STATE_S, (t) => ({ voices: out(t) ? [voice(1, 10)] : [], bed: out(t) ? { on: true, warmth: ramp(t, 2, 9), artifact: false, freqHz: 10 } : off })));
  write('state-theta', render(STATE_S, (t) => ({ voices: out(t) ? [voice(1, 6)] : [], bed: off, theta: out(t) ? ramp(t, 2, 9) : null })));
  const cascade = (key: 'phi' | 'octave' | 'both', freqs: number[]) =>
    render(STATE_S, (t) => ({
      voices: out(t) ? freqs.map((f, k) => voice(k + 1, f, { [key]: ramp(t, 2, 9), ...(key === 'both' ? { phi: ramp(t, 2, 9), octave: ramp(t, 2, 9) } : {}) })) : [],
      bed: out(t) ? { on: true, warmth: 0.4, artifact: false, freqHz: 10 } : off,
    }));
  write('state-phi', cascade('phi', [10, 16.18, 26.18]));
  write('state-octave', cascade('octave', [10, 20, 40]));
  write('state-both', cascade('both', [10, 16.18, 20, 26.18]));

  // Everything at once: theta, alpha, the golden ratio cascade, the octave cascade and both, entering
  // one after another over six measured rhythms, with a reward near the end. One chord.
  // theta from 1 s, alpha from 7 s, the golden ratio cascade from 13 s, the octave cascade from 20 s, both from 27 s.
  const all: [number, number][] = [[6, 1], [10, 7], [16.18, 13], [26.18, 13], [20, 20], [40, 20]];
  const endAll = 40;
  write(
    'all-at-once',
    render(
      52,
      (t) => ({
        voices: all.flatMap(([f, from], k) => (t >= from && t < endAll ? [voice(k + 1, f, { phi: k >= 1 && k <= 3 ? ramp(t, 13, 18) : 0, octave: k === 1 || k >= 4 ? ramp(t, 20, 25) : 0, both: k > 0 ? ramp(t, 27, 32) : 0 })] : [])),
        bed: t >= 7 && t < endAll ? { on: true, warmth: ramp(t, 7, 12), artifact: false, freqHz: 10 } : off,
        theta: t >= 1 && t < endAll ? ramp(t, 1, 6) : null,
      }),
      {},
      (core, t) => core.setFeedback({ ...SILENT_FEEDBACK, rewards: t >= 34 && t < 34 + 128 / SR ? ['calm'] : [] }),
    ),
  );

  // A nature sound chosen as the alpha state's sound (the choice is the same for every state).
  for (const id of BUILTIN_STATE_SOUND_IDS) {
    if (id === 'default' || id === 'none') continue;
    write(`scape-${id}`, render(SCAPE_S, (t) => ({ voices: [], bed: out(t) ? { on: true, warmth: ramp(t, 2, 9), artifact: false, freqHz: 10 } : off }), { stateSounds: { alpha: { sound: id } } }));
  }

  // One measured alpha and beta tone in each sound character.
  for (const id of SOUND_CHARACTER_IDS) {
    write(`voice-${id}`, render(12, (t) => ({ voices: t < 8 ? [voice(1, 10), voice(2, 15)] : [], bed: off }), { character: id }));
  }

  // Rewards and the recovery, alone.
  for (const sound of ['harp', 'swell', 'bowl'] as const) {
    write(`reward-${sound}`, render(sound === 'bowl' ? 15 : 9, () => ({ voices: [], bed: off }), { feedback: { rewardSound: sound } }, (core, t) => core.setFeedback({ ...SILENT_FEEDBACK, rewards: t >= 0.2 && t < 0.2 + 128 / SR ? ['calm'] : [] })));
  }
  write('reward-settle', render(6, () => ({ voices: [], bed: off }), {}, (core, t) => core.setFeedback({ ...SILENT_FEEDBACK, recoveries: t >= 0.2 && t < 0.2 + 128 / SR ? ['calm'] : [] })));

  // The heartbeat (measured beats at 62 a minute) and the breath guide (air, and the tone), alone.
  let beat = 0.5;
  write('heartbeat', render(12, () => ({ voices: [], bed: off }), {}, (core, t) => {
    while (beat <= t && beat < 9) {
      core.scheduleBeat(beat + 0.3);
      beat += 60 / 62;
    }
  }));
  for (const v of ['air', 'tone'] as const) {
    write(`breath-${v}`, render(24, () => ({ voices: [], bed: off }), { breathGuide: { enabled: true, bpm: 6, voice: v } }, (core, t) => {
      if (t >= 20) core.setSettings({ breathGuide: { enabled: false } });
    }));
  }

  // Cues: the six events as shipped, and every voice on the same phrase.
  for (const id of CUE_EVENT_IDS) {
    const c = renderCueStereo(DEFAULT_CUE_SETTINGS.events[id], SR);
    write(`cue-${id}`, { left: c.l, right: c.r });
  }
  for (const v of CUE_VOICES) {
    const c = renderCueStereo({ ...DEFAULT_CUE_SETTINGS.events.reminder, voice: v }, SR);
    write(`cue-voice-${v}`, { left: c.l, right: c.r });
  }
}, 240_000);
