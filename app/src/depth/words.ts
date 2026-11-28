/**
 * The words the live Depths screen and the results page use. Immersive: they name what is
 * measured, in the app's own voice. The science behind each lives in ./info.ts (Learn only).
 */
import type { DepthMeasure, Direction, EdgeZone } from './core';

export const MEASURE_NAME: Record<DepthMeasure, string> = {
  lzc: 'Richness',
  mse_ci: 'Layering',
  hfd: 'Texture',
  aperiodic: 'Tide',
};

export const MEASURE_LINE: Record<DepthMeasure, string> = {
  lzc: 'How many new patterns your brainwaves keep making.',
  mse_ci: 'How much structure holds across fast and slow time scales.',
  hfd: 'How finely grained the waveform is, from smooth (1) to fine (2).',
  aperiodic: 'The slope under your rhythms: steeper is a deeper, quieter tide.',
};

export const DIRECTION_WORD: Record<DepthMeasure, Record<Direction, string>> = {
  lzc: { up: 'richer than when you began', level: 'as rich as when you began', down: 'simpler and more settled than when you began' },
  mse_ci: { up: 'more layered than when you began', level: 'as layered as when you began', down: 'less layered than when you began' },
  hfd: { up: 'finer than when you began', level: 'the same texture as when you began', down: 'smoother than when you began' },
  aperiodic: { up: 'a deeper tide than when you began', level: 'the same tide as when you began', down: 'a brighter tide than when you began' },
};

export const EDGE_NAME = 'Edge';
export const EDGE_LINE = 'Whether your alpha rhythm carries memory over tens of seconds, the mark of a brain poised between order and freedom.';
export const EDGE_WORD: Record<EdgeZone, string> = {
  poised: 'Poised at the edge',
  near: 'Close to the edge',
  free: 'Free-running',
};

export const NESTING_NAME = 'Nesting';
export const NESTING_LINE = 'A slow rhythm carrying a fast one in its waves. Shown beside the level that shifted copies of the same signal reach.';
export const BRIDGE_NAME = 'Bridges';
export const BRIDGE_LINE = 'Lagged coordination between sides and between front and back, 0 to 1.';
export const CHORUS_NAME = 'Chorus';
export const CHORUS_LINE = 'How closely all four alpha waves move together, 0 to 1.';

export function pairWords(pair: string): string {
  const [a, b] = pair.split('-');
  return `${a} carrying ${b}`;
}

export function bridgeWords(pair: string): string {
  const map: Record<string, string> = { 'TP9-TP10': 'Left and right, behind the ears', 'AF7-AF8': 'Left and right, forehead', 'AF7-TP9': 'Front to back, left', 'AF8-TP10': 'Front to back, right' };
  return map[pair] ?? pair;
}
