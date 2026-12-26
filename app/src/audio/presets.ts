/**
 * One-tap sound pack presets for the Sound mixer and Settings.
 * Every sound ID belongs to the verified recorded / pure-tone library (audio/library/catalog.ts).
 */
import { SOUND_STATE_KEYS, type SoundStateKey, type StateSoundId, type StateSoundSetting } from './settings.ts';

export type SoundPackId = 'music' | 'nature' | 'tone' | 'chime' | 'silence';

export interface SoundPackPreset {
  id: SoundPackId;
  label: string;
  desc: string;
  sounds: Record<SoundStateKey, StateSoundId>;
}

export const SOUND_PACK_PRESETS: readonly SoundPackPreset[] = [
  {
    id: 'music',
    label: 'Music',
    desc: 'Recorded acoustic instruments locked to your alpha key',
    sounds: {
      delta: 'music-organ',
      theta: 'music-harp-concert',
      alpha: 'music-piano-upright',
      beta: 'music-marimba',
      gamma: 'music-vibraphone-bowed',
      octave: 'music-strings',
      phi: 'music-vibraphone',
      both: 'none',
      flow: 'music-flute',
      link: 'music-french-horn',
      sync: 'music-violin',
      blood: 'music-clarinet',
    },
  },
  {
    id: 'nature',
    label: 'Nature',
    desc: 'Field recordings of water, rain, birds, wind, and hearth',
    sounds: {
      delta: 'nature-night-crickets',
      theta: 'nature-ocean-waves',
      alpha: 'nature-forest-birds',
      beta: 'nature-river',
      gamma: 'nature-birds-morning',
      octave: 'nature-light-rain',
      phi: 'nature-stream',
      both: 'none',
      flow: 'nature-wind-in-trees',
      link: 'nature-lake-boat',
      sync: 'nature-beach-waves',
      blood: 'nature-fireplace',
    },
  },
  {
    id: 'tone',
    label: 'Pure tones',
    desc: 'Clean sine and harmonic tones tuned to your alpha note',
    sounds: {
      delta: 'tone-sine-low',
      theta: 'tone-warm',
      alpha: 'tone-sine',
      beta: 'tone-fifth',
      gamma: 'tone-sine-high',
      octave: 'tone-octave',
      phi: 'tone-open-chord',
      both: 'none',
      flow: 'tone-432',
      link: 'tone-528',
      sync: 'tone-major-chord',
      blood: 'tone-warm',
    },
  },
  {
    id: 'chime',
    label: 'Chimes',
    desc: 'Singing bowls, bells, wind chimes, and resonant strikes',
    sounds: {
      delta: 'chime-gong',
      theta: 'chime-singing-bowl',
      alpha: 'chime-bell-tree',
      beta: 'chime-kalimba',
      gamma: 'chime-glockenspiel',
      octave: 'chime-tubular-bell',
      phi: 'chime-wind-chimes',
      both: 'none',
      flow: 'chime-glass',
      link: 'chime-ocean-drum',
      sync: 'chime-hand-chime',
      blood: 'chime-marimba',
    },
  },
  {
    id: 'silence',
    label: 'Silence all',
    desc: 'Clear every channel so you can arm only the states you want',
    sounds: {
      delta: 'none',
      theta: 'none',
      alpha: 'none',
      beta: 'none',
      gamma: 'none',
      octave: 'none',
      phi: 'none',
      both: 'none',
      flow: 'none',
      link: 'none',
      sync: 'none',
      blood: 'none',
    },
  },
];

/** Build an AudioSettingsPatch applying a sound pack across all 12 state channels. */
export function soundPackPatch(id: SoundPackId): { stateSounds: { [K in SoundStateKey]: { sound: StateSoundId } } } {
  const preset = SOUND_PACK_PRESETS.find((p) => p.id === id) ?? SOUND_PACK_PRESETS[0];
  const stateSounds = {} as { [K in SoundStateKey]: { sound: StateSoundId } };
  for (const k of SOUND_STATE_KEYS) stateSounds[k] = { sound: preset.sounds[k] };
  return { stateSounds };
}

/** Return the matching preset ID if the current state sound board matches one cleanly, else null. */
export function activeSoundPack(current: Record<SoundStateKey, Pick<StateSoundSetting, 'sound'>>): SoundPackId | null {
  for (const p of SOUND_PACK_PRESETS) {
    if (SOUND_STATE_KEYS.every((k) => current[k]?.sound === p.sounds[k])) return p.id;
  }
  return null;
}
