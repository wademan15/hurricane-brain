/**
 * The sound character for sounds made with the browser's own oscillators (the golden ratio tuner,
 * the sentic voice), and playback of clips rendered ahead of time (the character demo).
 * The session engine calls `setWebCharacter` whenever the user's character changes, so these
 * sounds are in the same voice as the session.
 */

import { renderCharacterDemo } from './demo.ts';
import type { AudioSettingsPatch } from './settings.ts';
import { DEFAULT_CHARACTER, type SoundCharacterId, characterOf, periodicWaveTables } from './timbre.ts';

let current: SoundCharacterId = DEFAULT_CHARACTER;

export function setWebCharacter(id: SoundCharacterId | undefined): void {
  current = characterOf(id).id;
}
export function webCharacter(): SoundCharacterId {
  return current;
}

/** Give an oscillator the character's harmonics (shaped for a tone near `hz`). Never a bare sine. */
export function voiceOscillator(ctx: BaseAudioContext, osc: OscillatorNode, hz: number, character: SoundCharacterId = current): void {
  const { real, imag } = periodicWaveTables(character, hz, ctx.sampleRate);
  // Unnormalised: the tables are already levelled against each other.
  osc.setPeriodicWave(ctx.createPeriodicWave(real, imag, { disableNormalization: true }));
}

let demoCtx: AudioContext | null = null;
let demoSrc: AudioBufferSourceNode | null = null;
let demoGain: GainNode | null = null;

/** Stop a playing demo with a short fade. */
export function stopCharacterDemo(): void {
  if (!demoCtx || !demoSrc || !demoGain) return;
  const t = demoCtx.currentTime;
  demoGain.gain.setTargetAtTime(0, t, 0.08);
  demoSrc.stop(t + 0.5);
  demoSrc = null;
  demoGain = null;
}

/** Play the demonstration of a character (call from a tap). Resolves with its length in seconds. */
export async function playCharacterDemo(character: SoundCharacterId, settings: AudioSettingsPatch = {}): Promise<number> {
  const AC = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
  if (!AC) throw new Error('no audio');
  demoCtx ??= new AC();
  if (demoCtx.state === 'suspended') await demoCtx.resume();
  stopCharacterDemo();
  const { left, right } = renderCharacterDemo(character, demoCtx.sampleRate, settings);
  const buf = demoCtx.createBuffer(2, left.length, demoCtx.sampleRate);
  buf.getChannelData(0).set(left);
  buf.getChannelData(1).set(right);
  const src = demoCtx.createBufferSource();
  const g = demoCtx.createGain();
  src.buffer = buf;
  src.connect(g).connect(demoCtx.destination);
  src.start();
  demoSrc = src;
  demoGain = g;
  src.onended = () => {
    if (demoSrc === src) {
      demoSrc = null;
      demoGain = null;
    }
  };
  return buf.duration;
}
