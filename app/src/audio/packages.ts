/**
 * Sound packages: one named choice for everything a session sounds like.
 *
 * A journey package is weather. It sounds from the start of a session and one measured thing
 * carries it from the storm to the calm: the state being trained, the session's own goal, or, in
 * free play, the strongest of the settling rhythms. The storm's open eye on screen completes it, so
 * picture and sound arrive together. An instrument package is silent until a state holds, as before.
 * "My own mix" is the full mixer: a sound per state, the Eye of the storm scene and the beats.
 *
 * The person's own mix is never overwritten by a package: a package is laid over it when a session
 * sounds, so going back to "My own mix" brings back exactly what was there.
 */
import type { SessionType } from '../mind/settings.ts';
import type { LibraryId } from './library/catalog.ts';
import { SOUND_PACK_PRESETS, type SoundPackId } from './presets.ts';
import { type AudioSettingsPatch, DEFAULT_AUDIO_SETTINGS, mergeSettings, SOUND_STATE_KEYS, type SoundStateKey, type StateSoundId } from './settings.ts';

export type SoundPackageId = 'storm' | 'sea' | 'falls' | 'fire' | 'orchestra' | 'bells' | 'own';
/** What carries a journey: a state, the session's own goal, or the strongest settling state. Null: this session has no journey. */
export type JourneyFollow = SoundStateKey | 'session' | 'strongest';

export interface SoundPackage {
  id: SoundPackageId;
  label: string;
  line: string;
  journey?: LibraryId;
  world?: SoundPackId;
  /** What the play button plays. */
  sample?: LibraryId;
}

/** The first one is what a new user gets. */
export const SOUND_PACKAGES: readonly SoundPackage[] = [
  { id: 'storm', label: 'Storm to calm', line: 'A storm that clears as you settle, down to birdsong in the eye', journey: 'journey-eye-of-the-storm', sample: 'journey-eye-of-the-storm' },
  { id: 'sea', label: 'Sea to shore', line: 'Rough water that eases onto a quiet beach', journey: 'journey-rough-sea-to-shore', sample: 'journey-rough-sea-to-shore' },
  { id: 'falls', label: 'Waterfall to stream', line: 'Rushing water that thins to a small stream', journey: 'journey-falls-to-stream', sample: 'journey-falls-to-stream' },
  { id: 'fire', label: 'Fireside', line: 'A storm outside, and the fire comes closer as you settle', journey: 'journey-storm-to-fireside', sample: 'journey-storm-to-fireside' },
  { id: 'orchestra', label: 'Orchestra', line: 'Quiet until a state holds, then its own instrument joins in', world: 'music', sample: 'music-piano-upright' },
  { id: 'bells', label: 'Bells', line: 'Quiet, with one soft bell when a state arrives', world: 'chime', sample: 'chime-piano' },
  { id: 'own', label: 'My own mix', line: 'Choose the sound of every state yourself' },
];

/** True when these settings hold a sound the person picked by hand. */
export function hasOwnSounds(a: AudioSettingsPatch | undefined): boolean {
  if (!a) return false;
  return SOUND_STATE_KEYS.some((k) => a.stateSounds?.[k]?.sound !== undefined) || a.sessionSound?.sound !== undefined || a.eye?.on === true || a.reinforce?.enabled === true;
}

/** The package these stored settings mean: the one picked, else the person's own earlier sounds, else the storm. */
export function activePackage(a: AudioSettingsPatch | undefined): SoundPackage {
  const picked = SOUND_PACKAGES.find((p) => p.id === a?.soundPackage);
  return picked ?? SOUND_PACKAGES.find((p) => p.id === (hasOwnSounds(a) ? 'own' : 'storm'))!;
}

/** The instruments under a package: its own world, the orchestra when music is added to a journey, else none. */
const worldOf = (p: SoundPackage, a: AudioSettingsPatch | undefined) =>
  SOUND_PACK_PRESETS.find((w) => w.id === (p.world ?? (a?.packageMusic ? 'music' : 'silence')))!;

type OwnSounds = { [K in SoundStateKey]?: { sound?: StateSoundId } };

/** The state sounds chosen by hand or by the package. A state left out was never chosen (training then uses its own default). */
export function packageStateSounds(a: AudioSettingsPatch | undefined): OwnSounds | undefined {
  const p = activePackage(a);
  if (p.id === 'own') return a?.stateSounds;
  const world = worldOf(p, a);
  return Object.fromEntries(SOUND_STATE_KEYS.map((k) => [k, { sound: world.sounds[k] }])) as OwnSounds;
}

export function journeyFollow(type: SessionType, train: SoundStateKey | null): JourneyFollow | null {
  if (train) return train;
  if (type === 'sleep' || type === 'timer') return null;
  return type === 'free' ? 'strongest' : 'session';
}

/** The audio settings a session plays with: the stored ones with the package laid over them. */
export function packageAudio(a: AudioSettingsPatch | undefined, follow: JourneyFollow | null): AudioSettingsPatch {
  const stored = a ?? {};
  const p = activePackage(stored);
  // Every sound field is written out in full, so changing package mid-session leaves nothing behind.
  const full = mergeSettings(DEFAULT_AUDIO_SETTINGS, stored);
  const board = { stateSounds: full.stateSounds, sessionSound: full.sessionSound, eye: full.eye, reinforce: full.reinforce };
  const out: AudioSettingsPatch = { ...stored, ...board, soundPackage: p.id, journey: { sound: p.journey ?? null, follow: p.journey ? follow : null } };
  if (p.id === 'own') return out;
  const world = worldOf(p, stored);
  const plain = (sound: StateSoundId) => ({ sound, level: 1, invert: false });
  out.stateSounds = Object.fromEntries(SOUND_STATE_KEYS.map((k) => [k, plain(world.sounds[k])])) as AudioSettingsPatch['stateSounds'];
  out.sessionSound = plain(world.session.sound);
  out.eye = { ...full.eye, on: false };
  out.reinforce = { ...full.reinforce, enabled: false };
  return out;
}
