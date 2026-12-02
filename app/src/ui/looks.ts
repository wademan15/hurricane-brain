/** The twelve looks the person picks from in Settings, Appearance. Tokens live in looks.css. */
import type { LookId } from '../storage';
import type { SpectrumTrace } from '../viz';

/**
 * The live screen's structure. 'top': the spectrum across the top. 'dial': a round dial with the
 * spectrum around its rim and each cascade drawn as arcs between its peaks. 'gram': a full-bleed
 * spectrogram (frequency up the side, measured frames across) with the numerals over it.
 */
export type LiveLayout = 'top' | 'dial' | 'gram';

export interface LookInfo {
  id: LookId;
  name: string;
  /** A light look sets the root to light mode (glass, shadows and the logo follow). */
  light: boolean;
  feel: string;
  layout: LiveLayout;
  /** How this look draws the measured spectrum. */
  trace: SpectrumTrace;
}

export const LOOKS: LookInfo[] = [
  { id: 'still-water', name: 'Still Water', light: false, feel: 'Night lake, cream type, brand gold.', layout: 'top', trace: 'area' },
  { id: 'observatory', name: 'Observatory', light: false, feel: 'Black sky, italic serif, fine instrument type.', layout: 'dial', trace: 'dots' },
  { id: 'aurora', name: 'Aurora', light: false, feel: 'Frosted glass over northern light.', layout: 'gram', trace: 'curtain' },
  { id: 'porcelain', name: 'Porcelain', light: true, feel: 'Soft ceramic, raised and pressed.', layout: 'top', trace: 'bars' },
  { id: 'bloom', name: 'Bloom', light: false, feel: 'Warm dusk, petals of colour.', layout: 'dial', trace: 'area' },
  { id: 'monolith', name: 'Monolith', light: false, feel: 'Pure black and white, huge type.', layout: 'gram', trace: 'bars' },
  { id: 'tide', name: 'Tide', light: true, feel: 'Paper and ink, quiet lines.', layout: 'top', trace: 'line' },
  { id: 'prism', name: 'Prism', light: false, feel: 'Dark glass with a spectrum edge.', layout: 'gram', trace: 'bars' },
  { id: 'ember', name: 'Ember', light: false, feel: 'Firelight and italic serif.', layout: 'dial', trace: 'ridge' },
  { id: 'hurricane', name: 'Hurricane', light: false, feel: 'The eye of the storm, deep blue.', layout: 'dial', trace: 'curtain' },
  { id: 'daybreak', name: 'Daybreak', light: true, feel: 'Sunrise peach, bold and friendly.', layout: 'top', trace: 'ridge' },
  { id: 'signal', name: 'Signal', light: false, feel: 'Terminal green, all monospace.', layout: 'gram', trace: 'dots' },
];
export const lookOf = (id: LookId): LookInfo => LOOKS.find((l) => l.id === id) ?? LOOKS[0];
