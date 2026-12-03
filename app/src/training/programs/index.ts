/**
 * The program library.
 *
 * Every classic band has a trainer: delta, theta, alpha, low beta (12 to 15 Hz), beta and gamma
 * (bands.ts), each gated so only clean brain signal is rewarded. Frontal-midline theta needs Fz.
 * Upper-alpha "Clear Mind" (design P4) is waiting for an upper-alpha band field (NOTES.md).
 * No rhythmic entrainment anywhere (rule 6).
 */

import type { Program } from '../program';
import { GOLDEN_CASCADE, GOLDEN_RATIO_ALIGNMENT, FRONTAL_BALANCE, HEMISPHERE_BALANCE, OCTAVE_ALIGNMENT } from './alignment';
import { ALPHA_EYES_CLOSED, ALPHA_EYES_OPEN, STILLNESS } from './alpha';
import { ALPHA_THETA, SLEEP_ONSET, THETA } from './deep';
import { ANCHOR_PAIRING, ANCHOR_PROBE, EMOTION_PRACTICE, SIGNATURE_PRACTICE } from './emotion';
import { BRAIN_HEART, HIGH_HRV, RESONANCE_BREATHING, RESONANCE_FINDING } from './heart';
import { CALIBRATION, DISCOVERY } from './profiling';
import { DAILY_PROGRAMS } from './daily';
import { QUICK_CALM } from './quick';
import { OFFERED_BAND_PROGRAMS, BETA_FOCUS, DELTA_DEEP_REST, GAMMA_CLARITY, LOW_BETA_FOCUS } from './bands';

export const PROGRAMS: Program[] = [
  QUICK_CALM,
  CALIBRATION,
  DISCOVERY,
  STILLNESS,
  ALPHA_EYES_CLOSED,
  ALPHA_EYES_OPEN,
  THETA,
  ALPHA_THETA,
  SLEEP_ONSET,
  ...OFFERED_BAND_PROGRAMS,
  GOLDEN_RATIO_ALIGNMENT,
  GOLDEN_CASCADE,
  OCTAVE_ALIGNMENT,
  HEMISPHERE_BALANCE,
  FRONTAL_BALANCE,
  RESONANCE_FINDING,
  RESONANCE_BREATHING,
  HIGH_HRV,
  BRAIN_HEART,
  EMOTION_PRACTICE,
  SIGNATURE_PRACTICE,
  ANCHOR_PAIRING,
  ANCHOR_PROBE,
  ...DAILY_PROGRAMS,
];

const BY_ID = new Map(PROGRAMS.map((p) => [p.id, p]));

export function getProgram(id: string): Program | undefined {
  return BY_ID.get(id);
}

/** Targets we will not offer, with the reason shown if a user asks. */
export const NOT_OFFERED: { target: string; reason: string }[] = [
  { target: 'frontal_midline_theta', reason: 'Focus-related theta sits at the top-centre of the forehead (Fz); the forehead sensors here mostly pick up eye movement in that range.' },
  { target: 'upper_alpha', reason: 'Calm-focus upper-alpha practice needs an upper-alpha band measurement that the engine does not provide yet.' },
  { target: 'waking_delta', reason: 'Held until a real recording shows 2 to 4 Hz at the ear sensors does not follow slow eye rolls.' },
  { target: 'gamma', reason: 'Held until confirmed 30 to 45 Hz peaks are seen on real heads with the jaw quiet.' },
  { target: 'entrainment', reason: 'No program trains with binaural, monaural or isochronic stimulation. Reinforce in the sound mixer is a separate option that only joins a state you already hold.' },
];

export { BETA_FOCUS, DELTA_DEEP_REST, GAMMA_CLARITY, LOW_BETA_FOCUS, QUICK_CALM };
export { ALPHA_EYES_CLOSED, ALPHA_EYES_OPEN, ALPHA_THETA, ANCHOR_PAIRING, ANCHOR_PROBE, BRAIN_HEART, CALIBRATION, DISCOVERY, EMOTION_PRACTICE, FRONTAL_BALANCE, GOLDEN_CASCADE, GOLDEN_RATIO_ALIGNMENT, HEMISPHERE_BALANCE, HIGH_HRV, OCTAVE_ALIGNMENT, RESONANCE_BREATHING, RESONANCE_FINDING, SIGNATURE_PRACTICE, SLEEP_ONSET, STILLNESS, THETA };
