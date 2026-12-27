/** Provisional numbers of the brain age reading (spec section 14). The model's own numbers are in model.json. */
export const BRAIN_AGE_PARAMS = {
  /** Length of a reading, s: the length of the recordings the model learned from. */
  durationS: 180,
  /** Clean 4 s windows needed, of the 89 a full reading holds. Recordings under half clean were left out of training too. */
  minCleanWindows: 45,
  /** Youngest age in the training recordings, years. The range shown never starts below it. */
  youngest: 20,
  /** The number shown is the average of up to this many latest readings. */
  averageOf: 5,
} as const;
