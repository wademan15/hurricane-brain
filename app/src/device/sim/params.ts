/**
 * The simulator's settings (not engine parameters: nothing here is measured).
 * The planted properties of the signal are in signal.ts (SIM); how the link behaves is in
 * headset.ts (LINK).
 */
export { SIM } from './signal';
export { LINK } from './headset';

/** The simulator always plays the same head. */
export const SIM_SEED = 20261201;

/** The simulator's link: shuffled notifications and a rare lost one (about one a minute). */
export const SIM_LINK = {
  shuffle: true,
  lossRate: 0.0002,
} as const;
