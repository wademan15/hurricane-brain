/**
 * A short demonstration of a sound character, for the picker in Settings. It is a preview, like the
 * soundscape preview: a scripted alpha tone with a partner at the golden ratio, the bed warming, and
 * the golden ratio bloom forming half way, so both the rough and the smooth voicing are heard.
 * Rendered offline by the same core that plays a session. Deterministic.
 */

import { type AudioSettingsPatch, DEFAULT_AUDIO_SETTINGS, mergeSettings } from './settings.ts';
import { type SynthControl, SynthCore } from './synth-core.ts';
import { PHI, type SoundCharacterId } from './timbre.ts';

export const DEMO_PARAMS = {
  seconds: 9,
  /** The demonstration tones, Hz (before x 32), and their heights above background, dB. */
  alphaHz: 10,
  heightDb: 12,
  partnerHeightDb: 9,
  /** The bloom starts forming here, seconds. */
  alignAtS: 3,
  /** The tones and bed let go here, seconds; the rest is the tail. */
  releaseAtS: 6,
} as const;

export function renderCharacterDemo(character: SoundCharacterId, sampleRate: number, settings: AudioSettingsPatch = {}): { left: Float32Array; right: Float32Array } {
  const P = DEMO_PARAMS;
  const s = mergeSettings(DEFAULT_AUDIO_SETTINGS, { ...settings, character, feedback: { mode: 'rhythm', outputMode: 'rhythm_only' }, toneFadeS: 1, bedFadeS: 1, bloomTauS: 1, bloomFollowTauS: 1, warmthTauS: 1 });
  const core = new SynthCore(sampleRate, s);
  const n = Math.round(P.seconds * sampleRate);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const block = 128;
  for (let pos = 0; pos < n; pos += block) {
    const t = pos / sampleRate;
    const on = t < P.releaseAtS;
    const phi = on && t >= P.alignAtS ? 1 : 0;
    const control: SynthControl = {
      voices: [
        { id: 1, on, freqHz: on ? P.alphaHz : null, heightDb: on ? P.heightDb : null, phi, octave: 0, both: 0 },
        { id: 2, on, freqHz: on ? P.alphaHz * PHI : null, heightDb: on ? P.partnerHeightDb : null, phi, octave: 0, both: 0 },
      ],
      bed: { on, warmth: Math.min(1, t / 4), artifact: false, freqHz: P.alphaHz },
    };
    core.setControl(control);
    core.render(left, right, pos, Math.min(block, n - pos));
  }
  // The clip ends on zero whatever is left of the tail.
  const fade = Math.round(0.4 * sampleRate);
  for (let i = 0; i < fade; i++) {
    const w = 0.5 + 0.5 * Math.cos((Math.PI * (i + 1)) / fade);
    left[n - fade + i] *= w;
    right[n - fade + i] *= w;
  }
  return { left, right };
}
