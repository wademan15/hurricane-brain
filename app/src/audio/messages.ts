/** Messages between the main thread (audio-engine.ts) and the worklet (worklet.ts). */

import type { AnchorSynthParams } from './anchors.ts';
import type { AudioSettingsPatch } from './settings.ts';
import type { Recorded } from './recorded.ts';
import type { FeedbackControl } from './feedback-types.ts';
import type { SoundscapeId } from './settings.ts';
import type { SynthControl, SynthStatus } from './synth-core.ts';

export const PROCESSOR_NAME = 'hurricane-brain-synth';

export type ToWorklet =
  | { type: 'settings'; patch: AudioSettingsPatch }
  | { type: 'control'; control: SynthControl }
  | { type: 'beat'; atS: number; flagged: boolean }
  | { type: 'anchor'; params: AnchorSynthParams }
  | { type: 'anchorStop' }
  /** A new session: retire everything measured from the previous one (fades, no click). */
  | { type: 'reset' }
  /** Headset feedback targets (FeedbackBinder output). */
  | { type: 'feedback'; control: FeedbackControl }
  /** Session fade-in (feedback.sessionFadeInS, or `fadeS` when given, e.g. the first-run tuner). */
  | { type: 'sessionStart'; fadeS?: number }
  /** Session fade-out (feedback.sessionFadeOutS). */
  | { type: 'sessionEnd' }
  /** Preview a soundscape for `seconds` (Settings screen). */
  | { type: 'preview'; id: SoundscapeId; seconds: number }
  | { type: 'previewStop' }
  /** Real recordings for the short sounds the core times itself (recorded.ts). */
  | { type: 'recorded'; takes: Recorded };

export type FromWorklet = { type: 'status'; status: SynthStatus };

/** processorOptions passed when the AudioWorkletNode is created. */
export interface WorkletOptions {
  settings: AudioSettingsPatch;
  /** How often the worklet posts a status snapshot, seconds. */
  statusEveryS: number;
}
