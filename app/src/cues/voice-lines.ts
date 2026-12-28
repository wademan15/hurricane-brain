/**
 * Every line the app can speak, with the mood it is spoken in. The files in public/sounds/voice are
 * made from this list (tools/voice/README.md), and voice-lines.test.ts fails when a line has none.
 * Used by the test and the tool only; the app itself just asks for a line's file.
 */

import { PROGRAMS } from '../training/programs';
import { instantiateProgram, type Program } from '../training/program';
import { TRAIN_STATES } from '../ui/train/states';
import { STORIES } from './stories';
import { lineKey, moodForFamily, moodForTarget, VOICE_SAMPLE, type VoiceMood } from './voices';

export interface VoiceLine {
  key: string;
  mood: VoiceMood;
  /** The words as the app has them (and shows them). */
  text: string;
  /** The words as they should be read, where they differ. */
  say?: string;
}

const LEVELS = [1, 2, 3, 4, 5];

function programLines(p: Program): string[] {
  const out: string[] = [];
  for (const level of p.ladder ? LEVELS : [1]) {
    const plan = instantiateProgram(p, { level, strategySlots: Array<string>(24).fill('none') });
    for (const b of plan.blocks) out.push(b.guidance.start, ...(b.guidance.cues ?? []).map((c) => c.text));
  }
  out.push(...p.watches.map((w) => w.text));
  return out;
}

/** Digits as words, and a homophone the word check can only write the common way. */
const READ_AS: [RegExp, string][] = [
  [/\b1000\b/g, 'one thousand'],
  [/\b7\b/g, 'seven'],
  [/\b6\.5\b/g, 'six and a half'],
  [/\b5\.5\b/g, 'five and a half'],
  [/\b4\.5\b/g, 'four and a half'],
  [/\b6\b/g, 'six'],
  [/\b5\b/g, 'five'],
  [/\bbrake\b/g, 'break'],
];
export const asRead = (text: string): string => READ_AS.reduce((s, [re, w]) => s.replace(re, w), text);

export function voiceLines(): VoiceLine[] {
  const seen = new Map<string, VoiceLine>();
  const add = (mood: VoiceMood, text: string) => {
    if (!text) return;
    const key = lineKey(text);
    const say = asRead(text);
    seen.set(`${mood}/${key}`, { key, mood, text, ...(say !== text ? { say } : {}) });
  };
  add('calm', VOICE_SAMPLE);
  for (const p of PROGRAMS) for (const t of programLines(p)) add(moodForFamily(p.family), t);
  for (const s of TRAIN_STATES) add(moodForTarget(s.key), s.how);
  for (const s of STORIES) for (const t of s.passages) add('sleep', t);
  return [...seen.values()].sort((a, b) => (a.mood + a.key < b.mood + b.key ? -1 : 1));
}
