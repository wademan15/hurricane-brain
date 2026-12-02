/**
 * Sound characters: what every pitched sound in Cohereah is made of.
 *
 * A character is a recipe, not a recording: the levels of eight phase-locked harmonics, a gentle
 * formant (a soft resonance that stays put while the pitch moves, as in a voice or a wooden body),
 * the chord of the resonant bed, the size of the space, and the body of the heartbeat. The tracking
 * tones, the three blooms, the bed, the breath guide, the heartbeat, the rewards, the golden ratio
 * tuner and the sentic voice all read the same recipe, so the app has one voice.
 *
 * Rules every character keeps (design bar section 15, CLAUDE.md rules 5 and 6):
 *  - Warm: harmonics 1 to 5 only, falling at least 9 dB per octave, a soft vowel formant, and a
 *    brightness cap that holds everything above 2 kHz at least 30 dB down (WARM below).
 *  - No bare sine: a note always carries its soft harmonics.
 *  - Every partial is an exact whole multiple of one phase, so nothing in a voice beats.
 *  - Nothing in a recipe moves on its own: there is no vibrato, tremolo or chorus. The sound moves
 *    only when a measured value moves.
 *
 * Provisional numbers (spec section 14 style) live in CHARACTERS and TIMBRE_PARAMS.
 */

import { TWO_PI } from './dsp.ts';

export type SoundCharacterId =
  | 'velvet'
  | 'glass'
  | 'cedar'
  | 'halo'
  | 'amber'
  | 'tide'
  | 'silk'
  | 'bronze'
  | 'aurora'
  | 'ember'
  | 'moss'
  | 'zenith';

export const SOUND_CHARACTER_IDS: readonly SoundCharacterId[] = [
  'velvet', 'glass', 'cedar', 'halo', 'amber', 'tide', 'silk', 'bronze', 'aurora', 'ember', 'moss', 'zenith',
];

export interface BedRecipe {
  /** Band centres as exact ratios of the bed root (the measured alpha tone, one octave down). */
  ratios: readonly number[];
  /** Band levels at warmth 0 (thin, airy) and at warmth 1 (full, with a deep body: the centre of the sound falls as alpha rises). */
  calm: readonly number[];
  warm: readonly number[];
  /** Resonance of each band. Low = breathy, high = singing. */
  q: number;
}

export interface SpaceRecipe {
  /** Return level of the tail, 0..1 (multiplied by the user's space amount). */
  amount: number;
  /** Time for the tail to fall by 60 dB, seconds. */
  decayS: number;
  /** The tail is low-passed here on the way in and inside the loop, Hz. */
  dampHz: number;
  /** Gap before the tail starts, seconds (>= 0.08). */
  predelayS: number;
  /** Stereo width of the tail: 1 = fully decorrelated left and right, 0 = mono. Default 1. */
  width?: number;
}

export interface SoundCharacter {
  id: SoundCharacterId;
  name: string;
  /** A few words for the picker. */
  line: string;
  /** Levels of harmonics 1..8 of a tone. */
  partials: readonly number[];
  /** A fixed soft resonance: centre, gain in dB and width in octaves. */
  formantHz: number;
  formantDb: number;
  formantOct: number;
  bed: BedRecipe;
  space: SpaceRecipe;
  /** Heartbeat body: levels of harmonics 1..6 of the pulse. */
  heart: readonly number[];
  /** Brightness: dB per octave given back against the roll-off above `rolloffStartHz` (negative = darker). Default 0. */
  tiltDb?: number;
  /** How much air (turbulence) a tone carries, as a multiple of the engine's. Default 1. */
  air?: number;
  /**
   * Register: how much of a tone is doubled on the chord note an octave below it (`sub`) and an octave above it
   * (`oct`), as amplitudes of the tone, where the chord has that note. Sub makes a character deep, oct makes it
   * tall; both stay notes of the one chord. Default 0.
   */
  sub?: number;
  oct?: number;
  /** Loudness trims, dB, measured so every character's tone and bed play at the same loudness. Default 0. */
  trimDb?: number;
  bedDb?: number;
}

export const TIMBRE_PARAMS = {
  /** Loudness reference pitch for levelling the characters against each other, Hz (10 Hz x 32). */
  refHz: 320,
  /** Partials fade out between these fractions of the sample rate, so nothing folds back. */
  aliasFade: [0.36, 0.45] as const,
  /** Partial tables are refreshed this often, samples. */
  controlRate: 32,
} as const;

/**
 * The warm voicing every pitched sound keeps (sound rules 3 to 5, from the polyvagal and timbre
 * research in the audio README): nothing bright can be dialled in by a character or a setting.
 *  - a note carries harmonics 1 to `harmonics` only, each at most k^-slope of the first (9 dB per octave);
 *  - above `capHz` everything falls a further 24 dB per octave, so the band the ear is most
 *    sensitive in (2 to 5 kHz) stays at least 30 dB under the strongest partial;
 *  - a character's formant is a soft vowel: its centre is held inside `formantHz`, its lift under `formantMaxDb`;
 *  - a character can make the roll-off darker (negative tilt), never brighter.
 */
export const WARM = {
  harmonics: 5,
  slope: 1.5,
  capHz: 1400,
  capOrder: 4,
  formantHz: [250, 900] as const,
  formantMaxDb: 6,
} as const;

/** The brightness cap: 1 well below `WARM.capHz`, falling 24 dB per octave above it. */
export function brightnessCap(hz: number): number {
  const x = hz / WARM.capHz;
  const x2 = x * x;
  return 1 / (1 + x2 * x2);
}

/** A soft vowel resonance: `db` of lift at `centreHz`, `oct` octaves wide (a bell on a log axis). */
export function vowel(hz: number, centreHz: number, db: number, oct: number): number {
  const o = Math.log2(hz / centreHz) / oct;
  return 1 + (Math.pow(10, db / 20) - 1) * Math.exp(-0.5 * o * o);
}

const bed = (ratios: number[], calm: number[], warm: number[], q: number): BedRecipe => ({ ratios, calm, warm, q });
const space = (amount: number, decayS: number, dampHz: number, predelayS: number, width = 1): SpaceRecipe => ({ amount, decayS, dampHz, predelayS, width });

/**
 * The twelve characters. `velvet` is the default.
 * Bed ratios are just intervals over the bed root, so each bed is a consonant chord.
 */
export const CHARACTERS: Record<SoundCharacterId, SoundCharacter> = {
  // Round and close: a full, even voice over a mid chord, a small warm room.
  velvet: {
    id: 'velvet', name: 'Velvet', line: 'Round, warm, close',
    partials: [1, 0.5, 0.3, 0.17, 0.1, 0.06, 0.035, 0.02],
    formantHz: 520, formantDb: 4, formantOct: 0.9,
    bed: bed([1, 1.5, 2, 3, 4, 6], [0.12, 0.2, 0.3, 0.3, 0.2, 0.1], [1, 0.9, 0.8, 0.5, 0.25, 0.1], 14),
    space: space(0.55, 2.8, 2600, 0.09),
    heart: [1, 0.55, 0.3, 0.16, 0.08, 0.04],
    tiltDb: 0, air: 1, trimDb: 1, bedDb: -0.9,
  },
  // Clear and light: an octave-heavy voice over a bed of octaves, in a soft open room.
  glass: {
    id: 'glass', name: 'Glass', line: 'Clear, soft, floating',
    partials: [1, 0.62, 0.08, 0.4, 0.04, 0.2, 0.02, 0.16],
    formantHz: 640, formantDb: 5, formantOct: 1.0,
    bed: bed([1, 2, 3, 4, 6, 8], [0.05, 0.2, 0.25, 0.35, 0.3, 0.2], [0.5, 0.7, 0.5, 0.5, 0.4, 0.25], 48),
    space: space(0.7, 4.2, 3200, 0.11, 0.8),
    heart: [1, 0.4, 0.12, 0.2, 0.04, 0.06],
    tiltDb: 0, sub: 0, oct: 0.9, air: 0.4, trimDb: 0.5, bedDb: -3.6,
  },
  // Hollow and dry: odd harmonics only, a breathy bed of twelfths, a short dark room.
  cedar: {
    id: 'cedar', name: 'Cedar', line: 'Hollow, woody, calm',
    partials: [1, 0.08, 0.55, 0.12, 0.3, 0.01, 0.14, 0.005],
    formantHz: 800, formantDb: 6, formantOct: 0.5,
    bed: bed([1, 3, 5, 6, 9, 10], [0.08, 0.3, 0.25, 0.1, 0.12, 0.06], [0.9, 0.8, 0.45, 0.18, 0.2, 0.08], 18),
    space: space(0.3, 1.5, 2200, 0.08),
    heart: [1, 0.2, 0.45, 0.08, 0.18, 0.03],
    tiltDb: -1, sub: 0.25, oct: 0, air: 0.9, trimDb: -0.6, bedDb: -1.3,
  },
  // A far choir: a soft open vowel, a long room held narrow.
  halo: {
    id: 'halo', name: 'Halo', line: 'A far choir, open and soft',
    partials: [1, 0.72, 0.5, 0.36, 0.26, 0.18, 0.12, 0.08],
    formantHz: 800, formantDb: 6, formantOct: 0.6,
    bed: bed([1, 2, 3, 4, 6, 8], [0.08, 0.2, 0.3, 0.25, 0.3, 0.2], [0.6, 0.75, 0.7, 0.5, 0.45, 0.3], 10),
    space: space(0.8, 5.0, 3000, 0.12, 0.6),
    heart: [1, 0.5, 0.25, 0.12, 0.06, 0.03],
    tiltDb: 0, sub: 0, oct: 0.6, air: 0.8, trimDb: 0.6, bedDb: -3.7,
  },
  // A soft reed organ: full, even harmonics over a major chord.
  amber: {
    id: 'amber', name: 'Amber', line: 'Glowing, full, like a reed organ',
    partials: [1, 0.8, 0.6, 0.5, 0.3, 0.3, 0.16, 0.16],
    formantHz: 850, formantDb: 6, formantOct: 0.6,
    bed: bed([2, 2.5, 3, 4, 5, 6], [0.1, 0.12, 0.25, 0.25, 0.18, 0.15], [0.9, 0.6, 0.8, 0.55, 0.35, 0.25], 40),
    space: space(0.45, 3.2, 3400, 0.09),
    heart: [1, 0.6, 0.36, 0.22, 0.1, 0.06],
    tiltDb: 0, sub: 0.4, oct: 0.3, air: 0.6, trimDb: 1.2, bedDb: -1.8,
  },
  // Deep and slow: the one character that lives low, a broad surf of air in a long dark room.
  tide: {
    id: 'tide', name: 'Tide', line: 'Deep, dark, slow',
    partials: [1, 0.46, 0.26, 0.16, 0.08, 0.04, 0.02, 0.01],
    formantHz: 260, formantDb: 6, formantOct: 1.0,
    bed: bed([0.75, 1, 1.5, 2, 3, 4], [0.05, 0.2, 0.3, 0.2, 0.12, 0.06], [0.6, 1, 0.7, 0.4, 0.2, 0.1], 4),
    space: space(0.7, 5.5, 1500, 0.13),
    heart: [1, 0.62, 0.34, 0.14, 0.06, 0.02],
    tiltDb: -3, sub: 0.8, oct: 0, air: 1.5, trimDb: -0.8, bedDb: -2.3,
  },
  // A low flute: nearly pure, wrapped in a lot of breath.
  silk: {
    id: 'silk', name: 'Silk', line: 'Soft and breathy, like a low flute',
    partials: [1, 0.3, 0.12, 0.05, 0.02, 0.01, 0.004, 0.002],
    formantHz: 600, formantDb: 4, formantOct: 1.6,
    bed: bed([1.5, 2, 3, 4, 6, 8], [0.1, 0.2, 0.3, 0.25, 0.2, 0.14], [0.8, 0.75, 0.65, 0.4, 0.25, 0.15], 2.5),
    space: space(0.55, 3.0, 3000, 0.1),
    heart: [1, 0.35, 0.14, 0.06, 0.03, 0.01],
    tiltDb: 0, sub: 0, oct: 0.3, air: 1.5, trimDb: 0.9, bedDb: -3.6,
  },
  // A singing bowl: the bed rings on a bowl's own overtones, long and still.
  bronze: {
    id: 'bronze', name: 'Bronze', line: 'A singing bowl, long and still',
    partials: [1, 0.12, 0.5, 0.04, 0.28, 0.03, 0.12, 0.06],
    formantHz: 780, formantDb: 4, formantOct: 0.7,
    bed: bed([1, 2, 3, 4, 5, 6], [0.1, 0.05, 0.35, 0.25, 0.15, 0.08], [1, 0.3, 0.8, 0.5, 0.3, 0.15], 40),
    space: space(0.7, 6.0, 3000, 0.1, 0.85),
    heart: [1, 0.3, 0.4, 0.1, 0.15, 0.04],
    tiltDb: 0, sub: 0.3, oct: 0, air: 0.5, trimDb: 0, bedDb: -1.6,
  },
  // Wide and glowing: the richest voice the warm voicing allows, in a long wide room.
  aurora: {
    id: 'aurora', name: 'Aurora', line: 'Wide, rich, glowing',
    partials: [1, 0.7, 0.6, 0.5, 0.42, 0.36, 0.3, 0.26],
    formantHz: 900, formantDb: 6, formantOct: 1.1,
    bed: bed([1, 2, 3, 4, 5, 6], [0.05, 0.15, 0.3, 0.22, 0.2, 0.1], [0.5, 0.6, 0.6, 0.4, 0.3, 0.15], 26),
    space: space(0.8, 5.4, 3200, 0.13, 0.65),
    heart: [1, 0.5, 0.3, 0.22, 0.14, 0.1],
    tiltDb: 0, sub: 0.3, oct: 0.6, air: 1, trimDb: 0.7, bedDb: -2.3,
  },
  // Low strings, near: a bowed, harmonic-rich voice, almost no room.
  ember: {
    id: 'ember', name: 'Ember', line: 'Low strings, near and tender',
    partials: [1, 0.85, 0.6, 0.45, 0.36, 0.28, 0.2, 0.16],
    formantHz: 420, formantDb: 7, formantOct: 0.6,
    bed: bed([1, 2, 3, 4, 5, 6], [0.05, 0.25, 0.3, 0.25, 0.18, 0.12], [0.6, 0.9, 0.8, 0.6, 0.4, 0.28], 24),
    space: space(0.2, 1.2, 2400, 0.08),
    heart: [1, 0.7, 0.45, 0.28, 0.14, 0.07],
    tiltDb: 0, sub: 0.5, oct: 0, air: 0.5, trimDb: 0.6, bedDb: -4.4,
  },
  // Almost nothing: a near-pure tone and two soft bands of air.
  moss: {
    id: 'moss', name: 'Moss', line: 'Very soft, very simple',
    partials: [1, 0.32, 0.16, 0.1, 0.03, 0.01, 0.003, 0.001],
    formantHz: 450, formantDb: 2, formantOct: 1.2,
    bed: bed([1.5, 3, 2, 4, 6, 8], [0.15, 0.3, 0, 0, 0, 0], [1, 0.4, 0, 0, 0, 0], 12),
    space: space(0.4, 2.4, 1900, 0.09),
    heart: [1, 0.45, 0.2, 0.09, 0.04, 0.015],
    tiltDb: -2, air: 0.7, trimDb: 1, bedDb: 0.9,
  },
  // A cathedral: nothing but octaves, in the voice and the bed, in the longest room.
  zenith: {
    id: 'zenith', name: 'Zenith', line: 'A cathedral of octaves',
    partials: [1, 0.8, 0.02, 0.6, 0.01, 0.02, 0.005, 0.45],
    formantHz: 760, formantDb: 3, formantOct: 1.3,
    bed: bed([0.5, 1, 2, 3, 4, 8], [0.02, 0.1, 0.35, 0.3, 0.25, 0.15], [0.25, 0.8, 0.8, 0.55, 0.4, 0.25], 34),
    space: space(0.85, 7.0, 3600, 0.14, 0.6),
    heart: [1, 0.6, 0.2, 0.3, 0.06, 0.1],
    tiltDb: 0, sub: 0.6, oct: 0.7, air: 0.8, trimDb: 1.2, bedDb: 1.5,
  },
};

export const DEFAULT_CHARACTER: SoundCharacterId = 'velvet';

/**
 * How a character colours a state voice (the hum, the choir, the strings, the flute): its own harmonic balance
 * and vowel, relative to the default character, so the default leaves a state voice exactly as designed and
 * every other character moves the whole chord toward its own colour. Never above 1 x the default's cap.
 */
export function stateTint(c: SoundCharacter, k: number, hz: number): number {
  const cap = Math.pow(k, -WARM.slope);
  const own = 0.35 + 0.65 * (harmonicLevel(c, k) / cap);
  const d = CHARACTERS[DEFAULT_CHARACTER];
  const v = (x: SoundCharacter) => vowel(hz, Math.min(WARM.formantHz[1], Math.max(WARM.formantHz[0], x.formantHz)), Math.min(WARM.formantMaxDb, x.formantDb), x.formantOct);
  return (own * v(c)) / v(d);
}

export function characterOf(id: unknown): SoundCharacter {
  return typeof id === 'string' && id in CHARACTERS ? CHARACTERS[id as SoundCharacterId] : CHARACTERS[DEFAULT_CHARACTER];
}

// ---------------------------------------------------------------------------------------------
// Spectral shaping
// ---------------------------------------------------------------------------------------------

/** IEC A-weighting, linear gain (1 at 1 kHz). Used only to level the characters against each other. */
export function aWeight(hz: number): number {
  const f2 = hz * hz;
  const n = 12194 * 12194 * f2 * f2;
  const d = (f2 + 20.6 * 20.6) * Math.sqrt((f2 + 107.7 * 107.7) * (f2 + 737.9 * 737.9)) * (f2 + 12194 * 12194);
  return (n / d) * 1.2589;
}

export interface Shape {
  /** Gentle loudness roll-off above this pitch (settings.rolloffStartHz). */
  rolloffStartHz: number;
  /** Exponent of the roll-off: dB per octave / 6.0206. */
  rollExp: number;
  sampleRate: number;
}

/**
 * Gain of a partial at `hz` for a character: the roll-off above `rolloffStartHz`, the character's
 * formant (held to a soft vowel), the brightness cap, and a fade to zero before the top of the band
 * (no partial ever folds back).
 */
export function partialGain(c: SoundCharacter, hz: number, sh: Shape): number {
  const lo = TIMBRE_PARAMS.aliasFade[0] * sh.sampleRate;
  const hi = TIMBRE_PARAMS.aliasFade[1] * sh.sampleRate;
  if (hz >= hi) return 0;
  const roll = sh.rollExp - Math.min(0, c.tiltDb ?? 0) / 6.0206;
  let g = hz > sh.rolloffStartHz ? Math.pow(sh.rolloffStartHz / hz, roll) : 1;
  const centre = Math.min(WARM.formantHz[1], Math.max(WARM.formantHz[0], c.formantHz));
  g *= vowel(hz, centre, Math.min(WARM.formantMaxDb, c.formantDb), c.formantOct);
  g *= brightnessCap(hz);
  if (hz > lo) g *= (hi - hz) / (hi - lo);
  return g;
}

/** Level of harmonic k (1..8) of a character's note: its recipe, held under the warm slope; nothing above `WARM.harmonics`. */
export function harmonicLevel(c: SoundCharacter, k: number): number {
  if (k > WARM.harmonics) return 0;
  return Math.min(c.partials[k - 1], Math.pow(k, -WARM.slope));
}

const NORM_SHAPE: Shape = { rolloffStartHz: 700, rollExp: 1, sampleRate: 48000 };
const normCache = new Map<SoundCharacterId, number>();

/**
 * Levelling factor of a character: its tone at the reference pitch is as loud (A-weighted) as a
 * plain tone of amplitude 1 at that pitch. Fixed per character, computed once.
 */
export function characterNorm(c: SoundCharacter): number {
  const hit = normCache.get(c.id);
  if (hit !== undefined) return hit;
  const f0 = TIMBRE_PARAMS.refHz;
  let p = 0;
  for (let k = 1; k <= 8; k++) {
    const a = harmonicLevel(c, k) * partialGain(c, k * f0, NORM_SHAPE) * aWeight(k * f0);
    p += a * a;
  }
  const n = aWeight(f0) / Math.sqrt(p);
  normCache.set(c.id, n);
  return n;
}

/**
 * Fill `out[k-1]` with the levelled amplitude of harmonic k = 1..8 of a tone at `hz` (harmonics 6 to 8 are silent: WARM).
 */
export function toneTable(c: SoundCharacter, hz: number, sh: Shape, out: Float64Array): void {
  const n = characterNorm(c);
  for (let k = 1; k <= 8; k++) out[k - 1] = n * harmonicLevel(c, k) * partialGain(c, k * hz, sh);
}

/** The golden ratio. */
export const PHI = (1 + Math.sqrt(5)) / 2;

let laminarNorm = 0;
/** The golden-damped level of harmonic k, held under the warm slope like every other voice. */
const laminarLevel = (k: number): number => (k > WARM.harmonics ? 0 : Math.min(fibonacciDamping(k), Math.pow(k, -WARM.slope)));
/** The first twelve Fibonacci numbers: the damping series of the harmonic interference model. */
export const FIBONACCI = [1, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144] as const;

/**
 * The harmonic interference function (Merrick, Interference Theory, principle 6): the square of
 * harmonic n over the nth Fibonacci number, n = 1..12. Resonance (n squared) held by golden ratio
 * damping (the Fibonacci series). It peaks at harmonic 4 and returns to 1 at harmonic 12; from
 * harmonic 13 up, partials die out (principle 15), so it is 0 there.
 */
export function interference(n: number): number {
  return n >= 1 && n <= 12 ? (n * n) / FIBONACCI[n - 1] : 0;
}

/** Golden ratio damping of harmonic n on its own: 1 over the nth Fibonacci number (0 above 12). */
export function fibonacciDamping(n: number): number {
  return n >= 1 && n <= 12 ? 1 / FIBONACCI[n - 1] : 0;
}

/**
 * The golden-damped voicing: each harmonic is the one below it divided by the golden ratio
 * (1, 0.618, 0.382, 0.236, ...), the smoothest roll-off a harmonic series can have. A tone moves
 * from its character's own recipe toward this as its golden ratio alignment forms: the rough
 * partials are damped and the tone turns smooth (harmonic damping by the golden ratio, after
 * Merrick's harmonic interference model, where Fibonacci proportions are the damping side of a
 * resonance). Levelled like a character, so the change is one of colour, not of loudness.
 * Fill `out[k-1]` for harmonic k = 1..8 of a tone at `hz`.
 */
export function laminarTable(c: SoundCharacter, hz: number, sh: Shape, out: Float64Array): void {
  if (laminarNorm === 0) {
    const f0 = TIMBRE_PARAMS.refHz;
    let p = 0;
    for (let k = 1; k <= 8; k++) {
      const hzK = k * f0;
      const roll = hzK > NORM_SHAPE.rolloffStartHz ? NORM_SHAPE.rolloffStartHz / hzK : 1;
      const a = laminarLevel(k) * roll * brightnessCap(hzK) * aWeight(hzK);
      p += a * a;
    }
    laminarNorm = aWeight(f0) / Math.sqrt(p);
  }
  const lo = TIMBRE_PARAMS.aliasFade[0] * sh.sampleRate;
  const hi = TIMBRE_PARAMS.aliasFade[1] * sh.sampleRate;
  void c;
  for (let k = 1; k <= 8; k++) {
    const hzK = k * hz;
    let g = hzK >= hi ? 0 : hzK > sh.rolloffStartHz ? Math.pow(sh.rolloffStartHz / hzK, sh.rollExp) : 1;
    if (hzK > lo && hzK < hi) g *= (hi - hzK) / (hi - lo);
    out[k - 1] = laminarNorm * laminarLevel(k) * g * brightnessCap(hzK);
  }
}

// ---------------------------------------------------------------------------------------------
// A single rich note (rewards, cues, breath harmony, breath guide tone)
// ---------------------------------------------------------------------------------------------

/**
 * One sustained note in a character: eight phase-locked harmonics, a raised-cosine attack (never
 * under 50 ms), an optional hold, and a raised-cosine release that lands on exact zero.
 * The pitch may be set every sample (`setFreq`), so it can glide. Deterministic.
 */
export class RichNote {
  private c: SoundCharacter;
  private sh: Shape;
  private sr: number;
  private ph = 0;
  private hz = 0;
  private amps = new Float64Array(8);
  private level = 0;
  private t = 0;
  private atk = 1;
  private hold = 0;
  private rel = 1;
  private relFrom = -1;
  private relLevel = 1;
  private tick = 0;
  /** True once the note has ended (and until the next start). */
  done = true;
  /** The envelope now, 0..1. */
  env = 0;

  constructor(sr: number, character: SoundCharacter | SoundCharacterId, rolloffStartHz = 700, rolloffDbPerOctave = 6) {
    this.sr = sr;
    this.c = typeof character === 'string' ? characterOf(character) : character;
    this.sh = { rolloffStartHz, rollExp: rolloffDbPerOctave / (20 * Math.log10(2)), sampleRate: sr };
  }

  setCharacter(character: SoundCharacter | SoundCharacterId): void {
    this.c = typeof character === 'string' ? characterOf(character) : character;
    this.tick = 0;
  }

  /**
   * Start the note. `holdS` Infinity sustains until `release()`.
   * The attack is at least 50 ms and the release at least 100 ms, whatever is asked.
   */
  start(freqHz: number, level: number, attackS: number, holdS: number, releaseS: number): void {
    this.hz = freqHz;
    this.level = level;
    this.atk = Math.max(0.05, attackS) * this.sr;
    this.hold = holdS * this.sr;
    this.rel = Math.max(0.1, releaseS) * this.sr;
    this.t = 0;
    this.relFrom = -1;
    this.relLevel = 1;
    this.ph = 0;
    this.tick = 0;
    this.done = false;
    this.env = 0;
  }

  setFreq(hz: number): void {
    this.hz = hz;
  }

  setLevel(level: number): void {
    this.level = level;
  }

  /** Begin the release now, from wherever the envelope is. */
  release(releaseS?: number): void {
    if (this.done || this.relFrom >= 0) return;
    if (releaseS !== undefined) this.rel = Math.max(0.1, releaseS) * this.sr;
    this.relFrom = this.t;
    this.relLevel = this.env;
  }

  run(): number {
    if (this.done) return 0;
    const t = this.t++;
    let e: number;
    if (this.relFrom >= 0) {
      const u = (t - this.relFrom) / this.rel;
      if (u >= 1) {
        this.done = true;
        this.env = 0;
        return 0;
      }
      e = this.relLevel * (0.5 + 0.5 * Math.cos(Math.PI * u));
    } else if (t < this.atk) e = 0.5 - 0.5 * Math.cos((Math.PI * t) / this.atk);
    else {
      e = 1;
      if (t >= this.atk + this.hold) {
        this.relFrom = t;
        this.relLevel = 1;
      }
    }
    this.env = e;
    if (this.tick-- <= 0) {
      toneTable(this.c, this.hz, this.sh, this.amps);
      this.tick = TIMBRE_PARAMS.controlRate - 1;
    }
    this.ph += this.hz / this.sr;
    if (this.ph >= 1) this.ph -= 1;
    const th = TWO_PI * this.ph;
    const c2 = 2 * Math.cos(th);
    let s0 = 0;
    let s1 = Math.sin(th);
    const a = this.amps;
    let out = a[0] * s1;
    for (let k = 1; k < 8; k++) {
      const s2 = c2 * s1 - s0;
      s0 = s1;
      s1 = s2;
      out += a[k] * s2;
    }
    return this.level * e * out;
  }
}

/**
 * Harmonic levels of a character for the browser's own oscillators (the golden ratio tuner, the
 * sentic voice): `real` and `imag` for `AudioContext.createPeriodicWave`, shaped at `hz`.
 */
export function periodicWaveTables(character: SoundCharacter | SoundCharacterId, hz: number, sampleRate = 48000): { real: Float32Array; imag: Float32Array } {
  const c = typeof character === 'string' ? characterOf(character) : character;
  const t = new Float64Array(8);
  toneTable(c, hz, { ...NORM_SHAPE, sampleRate }, t);
  const imag = new Float32Array(9);
  for (let k = 1; k <= 8; k++) imag[k] = t[k - 1];
  return { real: new Float32Array(9), imag };
}
