/** The simulator's signal story (not engine parameters: nothing here is measured). */
export const SIM = {
  /** One full story, seconds: alpha alone, partners join, octave chain rises, settles. */
  cycleS: 120,
  /** Alpha amplitude, µV. */
  alphaUv: 14,
  /** Resting heart rate of the simulated pulse, beats a minute. */
  heartBpm: 62,
} as const;
