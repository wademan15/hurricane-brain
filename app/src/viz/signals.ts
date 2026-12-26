/**
 * The colour of each brain and heart signal, the same in every picture and on every screen
 * (docs/design/one-work-of-art.md, law 3). The values live in ui/signals.css, so a look or light
 * mode can change the shade; the fallbacks here are the dark-screen values.
 */
export type SignalKey = 'delta' | 'theta' | 'alpha' | 'beta' | 'gamma' | 'phi' | 'octave' | 'both' | 'heart' | 'link' | 'flow' | 'sync' | 'blood';

export const SIGNAL_FALLBACK: Record<SignalKey, string> = {
  delta: '#5C8CF0', theta: '#3FB4E8', alpha: '#3FD0B4', beta: '#A3D65C', gamma: '#EAF4FF',
  phi: '#E2BA68', octave: '#8F8CEE', both: '#CDB2F8',
  heart: '#FF7A6B', link: '#FF7A6B', flow: '#8FE6E0', sync: '#A9B8FF', blood: '#FF9F5A',
};

/** For React styles and SVG. */
export const signalVar = (key: SignalKey): string => `var(--sig-${key})`;

/** For canvas and WebGL: the colour in force at `el`. Read it when the look changes, not every frame. */
export function signalColour(el: Element, key: SignalKey): string {
  return getComputedStyle(el).getPropertyValue(`--sig-${key}`).trim() || SIGNAL_FALLBACK[key];
}
