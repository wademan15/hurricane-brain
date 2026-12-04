/**
 * Design directions. A direction is (1) a token set: a CSS block keyed on
 * :root[data-direction='<id>'] that overrides the tokens in theme.css and brand.css, and (2) the
 * hero visuals below, swapped by id. Screens never import a hero visual directly: they ask for it
 * here, so a picked direction replaces the orb or the headband drawing without touching a screen.
 * Every visual gets the same measured props; none may invent or animate a value (rule 1).
 */
import type { ComponentType } from 'react';
import type { LiveSignal } from './state/liveSignal';

export interface OrbProps {
  sig: LiveSignal | null;
  state: 'rest' | 'busy' | 'live';
  onClick?: () => void;
  /** Primary action label integrated inside the orb button (e.g. "Connect", "Train Alpha"). */
  label?: string;
  /** Optional subtle second line under the primary label (e.g. "headset", device name). */
  sublabel?: string;
  disabled?: boolean;
  testId?: string;
}
export interface HeadDiagramProps { usable: Record<string, boolean | undefined> }

export interface HeroVisuals {
  Orb: ComponentType<OrbProps>;
  HeadDiagram: ComponentType<HeadDiagramProps>;
}

const registry = new Map<string, Partial<HeroVisuals>>();
let fallback: HeroVisuals | null = null;

/** The default visuals (registered once by the app). */
export function setDefaultVisuals(v: HeroVisuals): void {
  fallback = v;
}

/** A direction registers the visuals it replaces; the rest fall back to the default. */
export function registerDirection(id: string, v: Partial<HeroVisuals>): void {
  registry.set(id, v);
}

/** The visual for the direction on the root (data-direction), else the default, else `dflt`. */
export function visual<K extends keyof HeroVisuals>(name: K, dflt: HeroVisuals[K]): HeroVisuals[K] {
  const id = typeof document !== 'undefined' ? document.documentElement.dataset.direction : undefined;
  const own = id ? registry.get(id)?.[name] : undefined;
  return (own as HeroVisuals[K] | undefined) ?? fallback?.[name] ?? dflt;
}
