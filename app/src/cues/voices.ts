/**
 * The guidance voices: five recorded-ahead characters, and the mood each kind of session is read in.
 *
 * Every spoken line is a file made ahead of time (tools/voice), so nothing is synthesised on the
 * device, it sounds the same everywhere and it plays offline. A line with no file stays on screen
 * as text: the device's own speech is never used.
 *
 * The characters are original. They were designed from a written description, not copied from any
 * person. The descriptions and moods the files are made from live in tools/voice/voices.json.
 */

import type { ProgramFamily } from '../training/program';
import type { SoundStateKey } from '../audio/settings';

export type VoiceMood = 'calm' | 'drift' | 'sleep' | 'focus' | 'heart';
export const VOICE_MOODS: readonly VoiceMood[] = ['calm', 'drift', 'sleep', 'focus', 'heart'];

export type GuideVoiceId = 'mountain' | 'river' | 'pine' | 'moon' | 'ember';
export interface GuideVoice {
  id: GuideVoiceId;
  name: string;
  /** How the voice feels, in a few words. */
  feel: string;
}

export const GUIDE_VOICES: readonly GuideVoice[] = [
  { id: 'mountain', name: 'Mountain', feel: 'An old man, deep and still. Few words, long silences.' },
  { id: 'river', name: 'River', feel: 'An older woman, warm and flowing, with a smile in it.' },
  { id: 'pine', name: 'Pine', feel: 'A man in his forties, clear and simple. Awake and gentle.' },
  { id: 'moon', name: 'Moon', feel: 'A young woman, hushed and close, like a quiet room at night.' },
  { id: 'ember', name: 'Ember', feel: 'A grandfather by the fire, husky and tender.' },
];
export const DEFAULT_GUIDE_VOICE: GuideVoiceId = 'river';

/** Every program family has a mood, so a new family cannot be added without choosing one. */
const FAMILY_MOOD: Record<ProgramFamily, VoiceMood> = {
  stillness: 'calm',
  alpha: 'calm',
  theta: 'drift',
  alpha_theta: 'drift',
  sleep_onset: 'sleep',
  alignment: 'calm',
  hemisphere: 'calm',
  asymmetry: 'heart',
  delta: 'sleep',
  beta: 'focus',
  gamma: 'calm',
  flow: 'focus',
  heart: 'heart',
  brain_heart: 'heart',
  emotion: 'heart',
  signature: 'heart',
  anchor: 'heart',
  profiling: 'calm',
  calibration: 'focus',
  assessment: 'calm',
};
export const moodForFamily = (f: ProgramFamily): VoiceMood => FAMILY_MOOD[f] ?? 'calm';

const TARGET_MOOD: Record<SoundStateKey, VoiceMood> = {
  delta: 'sleep',
  theta: 'drift',
  alpha: 'calm',
  beta: 'focus',
  gamma: 'calm',
  octave: 'calm',
  phi: 'calm',
  both: 'calm',
  flow: 'calm',
  link: 'heart',
  sync: 'calm',
  blood: 'focus',
};
export const moodForTarget = (t: SoundStateKey): VoiceMood => TARGET_MOOD[t] ?? 'calm';

/** The line the Settings screen plays for each voice. */
export const VOICE_SAMPLE = 'Let your eyes close. Breathe out slowly, and let the sound find you.';

/** A short stable name for a line, from its words (cyrb53). The same words always give the same file. */
export function lineKey(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** Path of a line under the app's sounds folder. */
export const clipPath = (voice: GuideVoiceId, mood: VoiceMood, text: string): string => `voice/${voice}/${mood}/${lineKey(text)}.mp3`;
