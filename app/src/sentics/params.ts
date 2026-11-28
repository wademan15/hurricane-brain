/**
 * Every provisional number of the sentics layer (CLAUDE.md rule 9). Recorded with each sentic session.
 * Sources for the defaults: Clynes, US patent 3,691,652 (cue spacing 3 to 15 s for practice,
 * 2 to 8 s for measurement; satiation after 3 to 4 min of one feeling), Sentics (1977),
 * Heraz and Clynes 2018 (touches closer than 1 s grouped into one expression).
 */
export const SENTIC_PARAMS = {
  /** Samples per resampled shape (vertical and horizontal each). */
  shapePoints: 32,
  /** A press shorter than this is ignored as a tap or slip, seconds. */
  minActonS: 0.12,
  /** A press longer than this is cut, seconds. */
  maxActonS: 12,
  /** Pressure counts as real when it varies by at least this much within presses (0..1 scale). */
  pressureMinSpread: 0.04,
  /** Pressure stuck at one of these values is treated as fake (common browser defaults). */
  pressureFakeValues: [0, 0.5, 1] as number[],
  /** Presses needed before the pressure source is decided. */
  pressureDecidePresses: 3,
  /** Drag mode: finger or mouse travel that counts as full pressure, CSS px. */
  dragFullPx: 120,
  /** Horizontal travel that counts as full horizontal component, CSS px. */
  horizontalFullPx: 80,
  /** Fidelity weights: vertical shape, horizontal shape, duration. Sum 1. */
  fidelityWeights: { vertical: 0.6, horizontal: 0.15, duration: 0.25 },
  /** Duration match: a factor of this many times too long or short scores 0.5. */
  durationHalfFactor: 1.8,
  /** Actons per feeling before a personal form starts to blend with the classic form. */
  personalMinActons: 8,
  /** Weight of the personal form once it has `personalFullActons` actons. */
  personalMaxWeight: 0.6,
  personalFullActons: 40,
  /** Most actons kept per feeling in the personal form (oldest dropped). */
  personalKeep: 120,
  /** Physiology: seconds skipped at the start of each phase while the feeling arrives. */
  phaseSettleS: 20,
  /** Physiology window length for signature blocks, seconds. */
  physioWindowS: 10,
  /** Minimum valid windows for a phase to become a signature block. */
  physioMinWindows: 3,
  /** Most sentic session summaries kept in the profile. */
  sessionsKeep: 200,
  /** Sound: peak gain of a swell, and of a cue relative to it. */
  swellPeakGain: 0.16,
  cueLevel: 0.35,
  /** Sound: shortest edge of any swell (raised cosine), seconds, so nothing clicks. */
  swellMinEdgeS: 0.06,
  /** Sound: smoothing of live pressure to gain, seconds. */
  liveTauS: 0.05,
  /** Sound: lowpass corner range, Hz (warm register). */
  lowpassHz: [520, 1100] as [number, number],
} as const;

export type SenticParams = typeof SENTIC_PARAMS;
