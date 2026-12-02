/**
 * Renders the listening set: each state's own voice forming from nothing, each reward, and each
 * cue, as stereo WAV files in e2e/out/sound-set/. Scripted controls (labelled as demonstrations on
 * the listening page), not a recording: they are for judging the sounds by ear.
 *
 *   npx vitest run e2e/render-sound-set.test.ts
 */
import { it } from 'vitest';
import { SILENT_FEEDBACK } from '../src/audio/feedback-types.ts';
import type { AudioSettingsPatch } from '../src/audio/settings.ts';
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
  const core = new SynthCore(SR, settings);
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
  const end = 13;
  const out = (t: number) => t < end;

  // Each state on its own: the state forms from 2 s to 9 s, holds, and the measurement ends at 13 s.
  write('state-alpha', render(17, (t) => ({ voices: out(t) ? [voice(1, 10)] : [], bed: out(t) ? { on: true, warmth: ramp(t, 2, 9), artifact: false, freqHz: 10 } : off })));
  write('state-theta', render(17, (t) => ({ voices: out(t) ? [voice(1, 6)] : [], bed: off, theta: out(t) ? ramp(t, 2, 9) : null })));
  const cascade = (key: 'phi' | 'octave' | 'both', freqs: number[]) =>
    render(17, (t) => ({
      voices: out(t) ? freqs.map((f, k) => voice(k + 1, f, { [key]: ramp(t, 2, 9), ...(key === 'both' ? { phi: ramp(t, 2, 9), octave: ramp(t, 2, 9) } : {}) })) : [],
      bed: out(t) ? { on: true, warmth: 0.4, artifact: false, freqHz: 10 } : off,
    }));
  write('state-phi', cascade('phi', [10, 16.18, 26.18]));
  write('state-octave', cascade('octave', [10, 20, 40]));
  write('state-both', cascade('both', [10, 16.18, 20, 26.18]));

  // Rewards and the recovery, alone.
  for (const sound of ['swell', 'bowl', 'birds'] as const) {
    write(`reward-${sound}`, render(sound === 'bowl' ? 15 : 9, () => ({ voices: [], bed: off }), { feedback: { rewardSound: sound } }, (core, t) => core.setFeedback({ ...SILENT_FEEDBACK, rewards: t >= 0.2 && t < 0.2 + 128 / SR ? ['calm'] : [] })));
  }
  write('reward-settle', render(6, () => ({ voices: [], bed: off }), {}, (core, t) => core.setFeedback({ ...SILENT_FEEDBACK, recoveries: t >= 0.2 && t < 0.2 + 128 / SR ? ['calm'] : [] })));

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
