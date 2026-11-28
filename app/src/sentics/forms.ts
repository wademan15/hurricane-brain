/**
 * The essentic forms: each feeling's time-shape of an expressive press (Clynes, Sentics, 1977).
 *
 * A form has two components over its own duration, as on Clynes' sentograph:
 *  - vertical: pressure into the surface, 0..1
 *  - horizontal: motion away from the body (+) or toward it (-), -1..1
 * The shapes are parametric summaries of the published sentograms, not traces copied from them.
 * Anger (sharp, brief) and grief (short burst then a slow heavy fade) follow the primary
 * descriptions; the others follow secondary summaries (see docs/research/sentics.md).
 */

export type SenticFeelingId =
  | 'neutral'
  | 'anger'
  | 'hate'
  | 'grief'
  | 'love'
  | 'desire'
  | 'joy'
  | 'reverence'
  // gentle and kid sets
  | 'awe'
  | 'stormy'
  | 'rainy'
  | 'hug'
  | 'bouncy'
  | 'starry';

export interface FormSpec {
  /** Typical duration of one expression, seconds. */
  durationS: number;
  /** Peak vertical pressure, 0..1. */
  peak: number;
  /** Fraction of the duration at which the peak is reached. */
  peakAt: number;
  /** Rise sharpness: 1 smooth, >1 steeper late rise, <1 fast early rise. */
  riseExp: number;
  /** Fall: 'smooth' raised cosine, or 'slow' exponential with a long tail (grief, reverence). */
  fall: 'smooth' | 'slow' | 'sustain';
  /** Exponential fall rate for 'slow' (per unit time). */
  fallRate?: number;
  /** A second lighter bump (joy's rebound): centre fraction, width fraction, height relative to peak. */
  rebound?: { at: number; width: number; height: number };
  /** Horizontal amplitude: + away from the body, - toward it. */
  horizontal: number;
}

export interface Feeling {
  id: SenticFeelingId;
  /** Shown name. Immersive, plain: no science labels here (immersion rule). */
  name: string;
  /** One line of guidance shown when the phase begins. */
  invite: string;
  form: FormSpec;
  /** Sound colour of this feeling: base pitch Hz (warm register) and just ratios. */
  tone: { baseHz: number; ratios: number[]; brightness: number };
  /** Visual hue, degrees. */
  hue: number;
}

const f = (x: Feeling) => x;

export const FEELINGS: Record<SenticFeelingId, Feeling> = {
  neutral: f({
    id: 'neutral', name: 'Stillness', invite: 'Touch lightly, with no feeling at all. Just the touch.',
    form: { durationS: 1.0, peak: 0.3, peakAt: 0.3, riseExp: 1, fall: 'sustain', horizontal: 0 },
    tone: { baseHz: 220, ratios: [1], brightness: 0.1 }, hue: 210,
  }),
  anger: f({
    id: 'anger', name: 'Anger', invite: 'Let anger move through the finger: a sharp, strong push, then let go.',
    form: { durationS: 0.55, peak: 1.0, peakAt: 0.22, riseExp: 0.7, fall: 'smooth', horizontal: 0.7 },
    tone: { baseHz: 110, ratios: [1, 3 / 2], brightness: 0.55 }, hue: 8,
  }),
  hate: f({
    id: 'hate', name: 'Hate', invite: 'Heavy and slow. Press down and pull inward, holding.',
    form: { durationS: 1.9, peak: 0.9, peakAt: 0.4, riseExp: 1.3, fall: 'sustain', horizontal: -0.6 },
    tone: { baseHz: 98, ratios: [1, 6 / 5], brightness: 0.35 }, hue: 330,
  }),
  grief: f({
    id: 'grief', name: 'Grief', invite: 'A small first weight, then let it sink, slowly, a long way down.',
    form: { durationS: 5.0, peak: 0.6, peakAt: 0.1, riseExp: 0.8, fall: 'slow', fallRate: 3.2, horizontal: -0.25 },
    tone: { baseHz: 130.81, ratios: [1, 6 / 5, 3 / 2], brightness: 0.15 }, hue: 230,
  }),
  love: f({
    id: 'love', name: 'Love', invite: 'Warm and round. A soft swell toward someone, and a gentle release.',
    form: { durationS: 3.4, peak: 0.55, peakAt: 0.45, riseExp: 1, fall: 'smooth', horizontal: 0.3 },
    tone: { baseHz: 174.61, ratios: [1, 5 / 4, 3 / 2], brightness: 0.25 }, hue: 345,
  }),
  desire: f({
    id: 'desire', name: 'Desire', invite: 'Draw it in. A press that builds and deepens, pulling close.',
    form: { durationS: 2.6, peak: 0.8, peakAt: 0.62, riseExp: 1.6, fall: 'smooth', horizontal: -0.5 },
    tone: { baseHz: 146.83, ratios: [1, 4 / 3, 5 / 3], brightness: 0.35 }, hue: 300,
  }),
  joy: f({
    id: 'joy', name: 'Joy', invite: 'Light, and lifting. Touch and spring up and away.',
    form: { durationS: 1.5, peak: 0.6, peakAt: 0.18, riseExp: 0.8, fall: 'smooth', rebound: { at: 0.62, width: 0.14, height: 0.45 }, horizontal: 0.6 },
    tone: { baseHz: 196, ratios: [1, 5 / 4, 3 / 2, 2], brightness: 0.4 }, hue: 45,
  }),
  reverence: f({
    id: 'reverence', name: 'Reverence', invite: 'Barely touching. Slow, long, very still, as if before something vast.',
    form: { durationS: 6.0, peak: 0.28, peakAt: 0.3, riseExp: 1.2, fall: 'slow', fallRate: 1.4, horizontal: -0.15 },
    tone: { baseHz: 98, ratios: [1, 3 / 2, 2, 3], brightness: 0.12 }, hue: 265,
  }),
  awe: f({
    id: 'awe', name: 'Awe', invite: 'Open and wide. A slow rising touch that hangs, then softly lifts away.',
    form: { durationS: 4.0, peak: 0.4, peakAt: 0.5, riseExp: 1.1, fall: 'smooth', horizontal: 0.35 },
    tone: { baseHz: 130.81, ratios: [1, 3 / 2, 9 / 4], brightness: 0.2 }, hue: 190,
  }),
  // Kid set: the same forms, child words. Anger becomes a storm; grief becomes rain.
  stormy: f({
    id: 'stormy', name: 'Stormy', invite: 'Be a quick thunder-poke! Push fast and let go.',
    form: { durationS: 0.6, peak: 0.9, peakAt: 0.22, riseExp: 0.7, fall: 'smooth', horizontal: 0.6 },
    tone: { baseHz: 110, ratios: [1, 3 / 2], brightness: 0.45 }, hue: 15,
  }),
  rainy: f({
    id: 'rainy', name: 'Rainy', invite: 'Like a slow raindrop sliding down. Press, then sink slowly.',
    form: { durationS: 4.0, peak: 0.55, peakAt: 0.12, riseExp: 0.8, fall: 'slow', fallRate: 3.0, horizontal: -0.2 },
    tone: { baseHz: 130.81, ratios: [1, 6 / 5, 3 / 2], brightness: 0.15 }, hue: 225,
  }),
  hug: f({
    id: 'hug', name: 'Warm hug', invite: 'Give the screen a soft, warm hug with your finger.',
    form: { durationS: 3.0, peak: 0.55, peakAt: 0.45, riseExp: 1, fall: 'smooth', horizontal: 0.25 },
    tone: { baseHz: 174.61, ratios: [1, 5 / 4, 3 / 2], brightness: 0.25 }, hue: 345,
  }),
  bouncy: f({
    id: 'bouncy', name: 'Bouncy', invite: 'Boing! Touch and bounce up, light as a ball.',
    form: { durationS: 1.4, peak: 0.6, peakAt: 0.18, riseExp: 0.8, fall: 'smooth', rebound: { at: 0.62, width: 0.14, height: 0.45 }, horizontal: 0.55 },
    tone: { baseHz: 196, ratios: [1, 5 / 4, 3 / 2, 2], brightness: 0.4 }, hue: 45,
  }),
  starry: f({
    id: 'starry', name: 'Starry', invite: 'Touch as softly as starlight. Slow, slow, and still.',
    form: { durationS: 5.0, peak: 0.28, peakAt: 0.3, riseExp: 1.2, fall: 'slow', fallRate: 1.4, horizontal: -0.1 },
    tone: { baseHz: 98, ratios: [1, 3 / 2, 2, 3], brightness: 0.12 }, hue: 265,
  }),
};

export type CycleSetId = 'classic' | 'gentle' | 'kid';

/** The order is Clynes' cycle: from the hard feelings toward joy and reverence. */
export const CYCLE_SETS: Record<CycleSetId, { name: string; feelings: SenticFeelingId[] }> = {
  classic: { name: 'The full cycle', feelings: ['neutral', 'anger', 'hate', 'grief', 'love', 'desire', 'joy', 'reverence'] },
  gentle: { name: 'The gentle cycle', feelings: ['neutral', 'grief', 'love', 'joy', 'awe', 'reverence'] },
  kid: { name: 'Weather of feelings', feelings: ['neutral', 'stormy', 'rainy', 'hug', 'bouncy', 'starry'] },
};

/** Free-touch recognition compares a press with these forms (no duplicates of the kid words). */
export const RECOGNISABLE: SenticFeelingId[] = ['neutral', 'anger', 'hate', 'grief', 'love', 'desire', 'joy', 'reverence', 'awe'];

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Vertical envelope of a form at normalised time u in [0, 1]. 0 at both ends. */
export function formVertical(spec: FormSpec, u: number): number {
  const x = clamp01(u);
  const p = spec.peakAt;
  let v: number;
  if (x < p) {
    const r = Math.sin((Math.PI / 2) * (x / p));
    v = Math.pow(r * r, spec.riseExp);
  } else {
    const w = (x - p) / (1 - p);
    if (spec.fall === 'smooth') v = 0.5 * (1 + Math.cos(Math.PI * w));
    else if (spec.fall === 'sustain') v = w < 0.7 ? 1 - 0.15 * (w / 0.7) : 0.85 * 0.5 * (1 + Math.cos(Math.PI * ((w - 0.7) / 0.3)));
    else v = Math.exp(-(spec.fallRate ?? 2) * w) * (w < 0.85 ? 1 : 0.5 * (1 + Math.cos(Math.PI * ((w - 0.85) / 0.15))));
  }
  if (spec.rebound) {
    const { at, width, height } = spec.rebound;
    v += height * Math.exp(-0.5 * ((x - at) / width) ** 2) * Math.sin(Math.PI * x);
  }
  return clamp01(spec.peak * Math.min(1, v));
}

/** Horizontal component: follows the pressure envelope, scaled by the form's direction. */
export function formHorizontal(spec: FormSpec, u: number): number {
  if (spec.peak <= 0) return 0;
  return (spec.horizontal * formVertical(spec, u)) / spec.peak;
}

/** A form sampled at `n` evenly spaced points. */
export function sampleForm(spec: FormSpec, n: number): { v: number[]; h: number[] } {
  const v: number[] = [];
  const h: number[] = [];
  for (let i = 0; i < n; i++) {
    const u = n === 1 ? 0.5 : i / (n - 1);
    v.push(formVertical(spec, u));
    h.push(formHorizontal(spec, u));
  }
  return { v, h };
}

export const feeling = (id: SenticFeelingId): Feeling => FEELINGS[id];
