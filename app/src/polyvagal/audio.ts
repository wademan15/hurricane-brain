/**
 * Hand-off to the audio engine (owned by the Muse-parity work, app/src/audio).
 * The planned `FeedbackInputs.state` field takes `{ ladder, confidence }`; null fades the layer out.
 * Mapping: settled -> 'ventral' (warm, slow), activated -> 'sympathetic' (soft, wider breath),
 * low -> 'dorsal' (slightly brighter). Unknown -> null. No beeps, no entrainment.
 */
import type { LadderReading } from './types';

export type LadderAudioState = { ladder: 'ventral' | 'sympathetic' | 'dorsal'; confidence: number } | null;

export function toFeedbackState(r: LadderReading | null): LadderAudioState {
  if (!r || r.rung === 'unknown') return null;
  const ladder = r.rung === 'settled' ? 'ventral' : r.rung === 'activated' ? 'sympathetic' : 'dorsal';
  return { ladder, confidence: r.confidence };
}
