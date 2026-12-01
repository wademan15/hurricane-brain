/** The twelve looks the person picks from in Settings, Appearance. Tokens live in looks.css. */
import type { LookId } from '../storage';

export interface LookInfo {
  id: LookId;
  name: string;
  /** A light look sets the root to light mode (glass, shadows and the logo follow). */
  light: boolean;
  feel: string;
}

export const LOOKS: LookInfo[] = [
  { id: 'still-water', name: 'Still Water', light: false, feel: 'Night lake, cream type, brand gold.' },
  { id: 'observatory', name: 'Observatory', light: false, feel: 'Black sky, italic serif, fine instrument type.' },
  { id: 'aurora', name: 'Aurora', light: false, feel: 'Frosted glass over northern light.' },
  { id: 'porcelain', name: 'Porcelain', light: true, feel: 'Soft ceramic, raised and pressed.' },
  { id: 'bloom', name: 'Bloom', light: false, feel: 'Warm dusk, petals of colour.' },
  { id: 'monolith', name: 'Monolith', light: false, feel: 'Pure black and white, huge type.' },
  { id: 'tide', name: 'Tide', light: true, feel: 'Paper and ink, quiet lines.' },
  { id: 'prism', name: 'Prism', light: false, feel: 'Dark glass with a spectrum edge.' },
  { id: 'ember', name: 'Ember', light: false, feel: 'Firelight and italic serif.' },
  { id: 'hurricane', name: 'Hurricane', light: false, feel: 'The eye of the storm, deep blue.' },
  { id: 'daybreak', name: 'Daybreak', light: true, feel: 'Sunrise peach, bold and friendly.' },
  { id: 'signal', name: 'Signal', light: false, feel: 'Terminal green, all monospace.' },
];
export const lookOf = (id: LookId): LookInfo => LOOKS.find((l) => l.id === id) ?? LOOKS[0];
