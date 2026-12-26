/**
 * Cue sound settings: which moments get a cue, and how each cue sounds. Every field can be
 * changed by the person; `sanitizeCueSettings` clamps everything into the safe limits.
 */

import { CUE_LIMITS } from './params';

export type CueEventId = 'reminder' | 'listening' | 'ready' | 'block' | 'fit' | 'battery' | 'session_end' | 'mark';
export const CUE_EVENT_IDS: readonly CueEventId[] = ['reminder', 'listening', 'ready', 'block', 'fit', 'battery', 'session_end', 'mark'];

export type CueVoice = 'hum' | 'chord' | 'bowl' | 'breath' | 'flute' | 'strings';
export const CUE_VOICES: readonly CueVoice[] = ['hum', 'chord', 'bowl', 'breath', 'flute', 'strings'];

/** The shape of the pitch over the cue, like the melody of a calm spoken phrase. */
export type CueContour = 'settle' | 'lilt' | 'call' | 'still';
export const CUE_CONTOURS: readonly CueContour[] = ['settle', 'lilt', 'call', 'still'];

export interface CueSound {
  voice: CueVoice;
  contour: CueContour;
  /** Semitones from the voice's root. */
  pitchSt: number;
  /** 0 bright (still soft) .. 1 darkest. */
  warmth: number;
  /** 0..1 of the cue ceiling. */
  volume: number;
  /** Fade-in, s. */
  onsetS: number;
  /** Body length before the fade-out, s. */
  lengthS: number;
}

export interface CueEventSettings extends CueSound {
  on: boolean;
}

export interface CueSettings {
  version: 1;
  /** All cues on or off. */
  enabled: boolean;
  /** Master cue level 0..1. */
  volume: number;
  events: Record<CueEventId, CueEventSettings>;
}

export const DEFAULT_CUE_SETTINGS: CueSettings = {
  version: 1,
  enabled: true,
  volume: 0.7,
  events: {
    reminder: { on: true, voice: 'hum', contour: 'lilt', pitchSt: 4, warmth: 0.4, volume: 0.7, onsetS: 1.2, lengthS: 2.2 },
    // A pair in one voice: the first stays on its note (heard you), the second lifts (now it answers).
    listening: { on: true, voice: 'chord', contour: 'still', pitchSt: 0, warmth: 0.4, volume: 0.7, onsetS: 1.2, lengthS: 1.8 },
    ready: { on: true, voice: 'chord', contour: 'lilt', pitchSt: 0, warmth: 0.4, volume: 0.7, onsetS: 1.2, lengthS: 2.2 },
    block: { on: true, voice: 'bowl', contour: 'still', pitchSt: 4, warmth: 0.4, volume: 0.7, onsetS: 1.5, lengthS: 1.8 },
    fit: { on: true, voice: 'hum', contour: 'call', pitchSt: 4, warmth: 0.45, volume: 0.7, onsetS: 0.8, lengthS: 2.0 },
    battery: { on: true, voice: 'hum', contour: 'settle', pitchSt: 0, warmth: 0.5, volume: 0.7, onsetS: 1.4, lengthS: 2.0 },
    session_end: { on: true, voice: 'chord', contour: 'settle', pitchSt: 0, warmth: 0.4, volume: 0.7, onsetS: 2.2, lengthS: 3.2 },
    mark: { on: true, voice: 'bowl', contour: 'still', pitchSt: 7, warmth: 0.45, volume: 0.65, onsetS: 0.4, lengthS: 0.9 },
  },
};

const clamp = (x: unknown, lo: number, hi: number, d: number): number => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);
const oneOf = <T extends string>(x: unknown, all: readonly T[], d: T): T => (all.includes(x as T) ? (x as T) : d);

/** One cue sound, every value inside the safe limits. */
export function sanitizeCueSound(s: Partial<CueSound> | null | undefined, d: CueSound): CueSound {
  const L = CUE_LIMITS;
  return {
    voice: oneOf(s?.voice, CUE_VOICES, d.voice),
    contour: oneOf(s?.contour, CUE_CONTOURS, d.contour),
    pitchSt: Math.round(clamp(s?.pitchSt, L.minPitchSt, L.maxPitchSt, d.pitchSt)),
    warmth: clamp(s?.warmth, 0, 1, d.warmth),
    volume: clamp(s?.volume, 0, 1, d.volume),
    onsetS: clamp(s?.onsetS, L.minOnsetS, L.maxOnsetS, d.onsetS),
    lengthS: clamp(s?.lengthS, L.minLengthS, L.maxLengthS, d.lengthS),
  };
}

export type CueSettingsPatch = Partial<Omit<CueSettings, 'events'>> & { events?: Partial<Record<CueEventId, Partial<CueEventSettings>>> };

/** Stored (possibly older or partial) settings plus a patch, every field filled and clamped. */
export function sanitizeCueSettings(stored: CueSettingsPatch | null | undefined, patch: CueSettingsPatch = {}): CueSettings {
  const D = DEFAULT_CUE_SETTINGS;
  const events = {} as Record<CueEventId, CueEventSettings>;
  for (const id of CUE_EVENT_IDS) {
    const merged = { ...D.events[id], ...(stored?.events?.[id] ?? {}), ...(patch.events?.[id] ?? {}) };
    events[id] = { on: typeof merged.on === 'boolean' ? merged.on : D.events[id].on, ...sanitizeCueSound(merged, D.events[id]) };
  }
  const enabled = patch.enabled ?? stored?.enabled;
  return { version: 1, enabled: typeof enabled === 'boolean' ? enabled : D.enabled, volume: clamp(patch.volume ?? stored?.volume, 0, 1, D.volume), events };
}
