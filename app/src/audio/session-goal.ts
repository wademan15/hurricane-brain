/**
 * How well a session is meeting its own goal, 0..1, from the measure the session is about.
 *
 * The state sounds follow brain rhythms. A Heart, Breath, Body, Mind, Focus or program session is
 * about something else, so without a voice of its own it could only be heard when alpha or theta
 * happened to be up. This is that voice's input: measured or null (rule 1), no timers, no events.
 *
 *  - mind: the calm index, counted only while the index is in the calm zone.
 *  - heart: how far the heart rate sits below the calibration minute.
 *  - body: stillness, its upper half.
 *  - breath: how closely the measured breath follows the pacer, from "medium" upward.
 *  - focus: the optics focus level, its upper half.
 *  - program: the program's own reward level, nothing while its gate withholds the reward.
 *  - free, training, timer and sleep sessions have no goal voice: null.
 */
import type { SessionType } from '../mind/settings.ts';
import type { FeedbackInputs } from './feedback-types.ts';

/** Provisional numbers (rule 9; mirrored in spec section 14). */
export const SESSION_GOAL_PARAMS = {
  /** Body, breath and focus values count from here (0..1); the strength grows from 0 there to 1 at the top. */
  halfAt: 0.5,
  /** Heart rate this far below calibration is full strength, bpm. */
  heartFullBpm: 6,
} as const;

const fin = (x: number | null | undefined): x is number => typeof x === 'number' && Number.isFinite(x);
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const upper = (x: number | null | undefined): number | null => (fin(x) ? clamp01((x - SESSION_GOAL_PARAMS.halfAt) / (1 - SESSION_GOAL_PARAMS.halfAt)) : null);

export function sessionGoal(type: SessionType, i: FeedbackInputs): number | null {
  switch (type) {
    case 'mind': return !fin(i.mindIndex) || !i.mindZone ? null : i.mindZone === 'calm' ? clamp01(i.mindIndex) : 0;
    case 'heart': return fin(i.heartRelative) ? clamp01(-i.heartRelative / SESSION_GOAL_PARAMS.heartFullBpm) : null;
    case 'body': return upper(i.stillness);
    case 'breath': return upper(i.breathHarmony);
    case 'focus': return upper(i.mindIndex);
    case 'program': return i.programGated ? 0 : fin(i.programReward) ? clamp01(i.programReward) : null;
    default: return null;
  }
}
