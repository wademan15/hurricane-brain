/**
 * What the storm on screen is doing, for anything that should say the same thing as the picture
 * (sound, readouts). Published by StormView each time it reads the model's own numbers
 * (VIZ_STORM.READOUT_EVERY_S); null while there is no storm view or it has just started again.
 * Every number here is read from the model or is the smoothed measured input it was driven with:
 * nothing is invented, and with no frames arriving it does not change.
 */
import type { StormInputs } from './inputs.ts';

export interface StormNow {
  /** Strongest surface wind, m/s (0 still air, 33 a hurricane, about 70 the strongest this model reaches). */
  windMs: number;
  /** Radius of the ring of strongest wind, km (meaningful once windMs is over 10; about 25 to 120). */
  ringKm: number;
  /** Fall of pressure at the centre, hPa (0 to about 80). */
  pressureFallHpa: number;
  /**
   * How open and calm the eye is, 0..1, measured from the model's own wind and rain (eye.ts): 0 no eye, 1 a dry
   * still centre inside a closed ring of hurricane wind. Never set to suit the sound.
   */
  eye: number;
  /** Storm hours simulated since still air. */
  hours: number;
  /** Stage name as shown ('Still air' ... 'Hurricane, category 5'). */
  stage: string;
  /**
   * How open and calm the eye is, 0..1, read from the model's own fields: 0 with no eye, 1 for a clear,
   * still centre inside a strong ring. The sound calms by it. Absent or null: not worked out.
   */
  eye?: number | null;
  /** The smoothed measured inputs of the last step (each strength 0..1). */
  inputs: StormInputs;
}

let now: StormNow | null = null;
const subs = new Set<(s: StormNow | null) => void>();

export function stormNow(): StormNow | null {
  return now;
}

export function subscribeStorm(cb: (s: StormNow | null) => void): () => void {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
}

export function publishStorm(s: StormNow | null): void {
  if (s === null && now === null) return;
  now = s;
  for (const cb of subs) cb(s);
}

/**
 * Which picture this device is showing, in plain facts, so a person can tell the model from the fallback.
 * `kept` is the share of session time the model simulated in the last check window (1 = keeping up), null
 * before the first window.
 */
export interface StormPicture {
  running: 'model' | 'fallback';
  /** Why the fallback is showing; empty while the model runs. */
  reason: '' | 'no WebGL 2' | 'no float colour buffer' | 'no graphics chip (software drawing)' | 'too slow to keep up';
  /** The graphics chip as the browser names it, or '' when it does not say. */
  chip: string;
  kept: number | null;
  /** Pictures drawn per second in the last check window; null while nothing moves (no frames arriving). */
  fps: number | null;
  /** True once the picture was drawn coarser to keep up. */
  coarse: boolean;
}

let picture: StormPicture | null = null;
const picSubs = new Set<() => void>();

export function stormPicture(): StormPicture | null {
  return picture;
}

export function subscribeStormPicture(cb: () => void): () => void {
  picSubs.add(cb);
  return () => {
    picSubs.delete(cb);
  };
}

export function publishStormPicture(p: StormPicture | null): void {
  picture = p;
  for (const cb of picSubs) cb();
}

/** "Run the storm model anyway": the person asked for the model even where it was judged too slow. Kept on the device. */
const FORCE_KEY = 'cohereah.vortex.force';
const forceSubs = new Set<() => void>();
export function stormForced(): boolean {
  try {
    return localStorage.getItem(FORCE_KEY) === '1';
  } catch {
    return false;
  }
}
export function subscribeStormForced(cb: () => void): () => void {
  forceSubs.add(cb);
  return () => {
    forceSubs.delete(cb);
  };
}
export function setStormForced(on: boolean): void {
  try {
    if (on) localStorage.setItem(FORCE_KEY, '1');
    else localStorage.removeItem(FORCE_KEY);
  } catch {
    // Storage is blocked: nothing to remember.
  }
  for (const cb of forceSubs) cb();
}
