/**
 * Audio feedback presets for the Sound mixer and Settings: two choices that combine.
 *
 *  1. WHAT TO LISTEN FOR (`LISTEN_PRESETS`): which measured states have a voice at all.
 *  2. THE SOUND WORLD (`SOUND_PACK_PRESETS`): what each of those voices is made of.
 *
 * Both follow docs/design/one-work-of-art.md. The app is one storm: the body is the sea, the
 * brain is the air over it, and the golden ratio and octave cascades are what organise that air.
 * So the listening choices are the sea, the air and the order, and every sound world places its
 * voices by the same law the pictures use: frequency is altitude (delta lowest, gamma highest and
 * soft). A preset never invents a signal. It only chooses which measured states sound, and how.
 *
 * Every sound id belongs to the recorded / pure-tone library (audio/library/catalog.ts). The
 * person's rule is warm, no shrill highs: each sound's preview was measured in the app
 * (2026-12-26, share of energy above 4 kHz) and the worlds leave out the ones above one half
 * (wind chimes, crickets, jungle, light rain), except where noted in a reason.
 */
import { SOUND_STATE_KEYS, type SoundStateKey, type StateSoundId, type StateSoundSetting } from './settings.ts';

export type SoundPackId = 'music' | 'nature' | 'tone' | 'chime' | 'silence';

export interface SoundPackPreset {
  id: SoundPackId;
  label: string;
  desc: string;
  sounds: Record<SoundStateKey, StateSoundId>;
  /** Why each state has this sound: what the storm shows for the same state. */
  why: Record<SoundStateKey, string>;
  /** The voice of the session's own goal (heart, breath, body, mind, focus, programs), and why. */
  session: { sound: StateSoundId; why: string };
}

const NO_WHY = Object.fromEntries(SOUND_STATE_KEYS.map((k) => [k, ''])) as Record<SoundStateKey, string>;

export const SOUND_PACK_PRESETS: readonly SoundPackPreset[] = [
  {
    id: 'music',
    session: { sound: 'music-harp-folk', why: 'Your goal itself: a small, close harp, rippling while you are meeting it.' },
    label: 'Orchestra',
    desc: 'Recorded instruments in your own alpha key, low to high like the storm',
    sounds: {
      delta: 'music-organ',
      theta: 'music-harp-concert',
      alpha: 'music-piano-upright',
      beta: 'music-marimba',
      gamma: 'music-vibraphone-bowed',
      octave: 'music-strings',
      phi: 'music-vibraphone',
      both: 'music-piano-grand',
      flow: 'music-flute',
      link: 'music-french-horn',
      sync: 'music-violin',
      blood: 'music-clarinet',
    },
    why: {
      delta: 'Deep warm water: the lowest, slowest voice, long organ chords.',
      theta: 'The lit sea surface: rolled harp chords, low and rippling.',
      alpha: 'Home. Every voice is tuned to your own alpha, and the piano states the key.',
      beta: 'Wind: short wooden notes that move.',
      gamma: 'Ice at the cloud tops: the highest voice, bowed so it glows and never strikes.',
      octave: 'The turning of the planet: strings holding one note in stacked octaves.',
      phi: 'The smoothness that lets an eye form: slow vibraphone, each note leaving room for the next.',
      both: 'The open eye: slow, wide grand piano chords. While it plays, every other voice steps back.',
      flow: 'Air streaming aloft: a breathy flute line.',
      link: 'The heat of the sea: French horn, the chest register, distant and warm.',
      sync: 'The balance of the wheel: one singing violin line, centred.',
      blood: 'Oxygenated depth: clarinet, round and low.',
    },
  },
  {
    id: 'nature',
    session: { sound: 'nature-river', why: 'Your goal itself: a river, running while you are meeting it.' },
    label: 'Weather',
    desc: 'Field recordings: each state is the part of the storm it drives',
    sounds: {
      delta: 'nature-ocean-waves',
      theta: 'nature-lake-boat',
      alpha: 'nature-rain-on-window',
      beta: 'nature-wind-in-trees',
      gamma: 'nature-droplets',
      octave: 'nature-beach-waves',
      phi: 'nature-stream',
      both: 'nature-night-village',
      flow: 'nature-wind',
      link: 'nature-whale',
      sync: 'nature-river',
      blood: 'nature-fireplace',
    },
    why: {
      delta: 'Deep warm water: the open ocean.',
      theta: 'The lit sea surface: water lapping.',
      alpha: 'Moist middle air, heard from home: rain on a window.',
      beta: 'Wind: wind in the trees.',
      gamma: 'Ice at the cloud tops: single fine droplets.',
      octave: 'The turning: waves that arrive and return, each a repeat of the last.',
      phi: 'The smoothness that lets an eye form: a stream that runs without breaking.',
      both: 'The open eye: a still night, the quietest recording here.',
      flow: 'Air streaming aloft: open wind.',
      link: 'The heat of the sea: a living voice from the deep.',
      sync: 'Balance: a river held between two banks.',
      blood: 'Warmth: a fire.',
    },
  },
  {
    id: 'tone',
    session: { sound: 'tone-open-chord', why: 'Your goal itself: an open chord, there while you are meeting it.' },
    label: 'Pure tones',
    desc: 'Plain tones on your alpha note: the ratios themselves, nothing added',
    sounds: {
      delta: 'tone-sine-low',
      theta: 'tone-warm',
      alpha: 'tone-sine',
      beta: 'tone-fifth',
      gamma: 'tone-sine-high',
      octave: 'tone-octave',
      phi: 'tone-open-chord',
      both: 'tone-major-chord',
      flow: 'tone-432',
      link: 'tone-528',
      sync: 'tone-fifth',
      blood: 'tone-warm',
    },
    why: {
      delta: 'The lowest tone.',
      theta: 'A warm tone below the tonic.',
      alpha: 'The tonic itself: your own alpha note.',
      beta: 'The tonic with its fifth: a step up.',
      gamma: 'The highest tone.',
      octave: 'The tone with its octave: the 2 to 1 ratio, heard as it is.',
      phi: 'An open chord: wide intervals with room between them.',
      both: 'The full major chord: both orders at once.',
      flow: 'A steady fixed tone.',
      link: 'A steady fixed tone.',
      sync: 'Two notes in balance: tonic and fifth.',
      blood: 'A warm low tone.',
    },
  },
  {
    id: 'chime',
    session: { sound: 'chime-singing-bowl', why: 'Your goal itself: a singing bowl, ringing while you are meeting it.' },
    label: 'Bells',
    desc: 'One soft strike as a state arrives, and again while it holds',
    sounds: {
      delta: 'chime-gong',
      theta: 'chime-singing-bowl',
      alpha: 'chime-piano',
      beta: 'chime-marimba',
      gamma: 'chime-glass',
      octave: 'chime-tubular-bell',
      phi: 'chime-vibraphone',
      both: 'chime-harp-glide',
      flow: 'chime-hand-chime',
      link: 'chime-ocean-drum',
      sync: 'chime-glockenspiel',
      blood: 'chime-kalimba',
    },
    why: {
      delta: 'The lowest and widest strike: a soft gong.',
      theta: 'A deep bowl with a long ring.',
      alpha: 'Home: one open piano chord in your key.',
      beta: 'Wind: three wooden notes.',
      gamma: 'The highest, kept soft: one rubbed glass note.',
      octave: 'One bell whose overtones stack in octaves.',
      phi: 'Three vibraphone notes rising, the same family as the orchestra voice.',
      both: 'One sweep up the whole harp: everything in order at once.',
      flow: 'Two soft notes, one after the other.',
      link: 'The sea: an ocean drum.',
      sync: 'Three small notes, evenly spaced.',
      blood: 'Warm plucked notes.',
    },
  },
  {
    id: 'silence',
    session: { sound: 'none', why: '' },
    label: 'Silence all',
    desc: 'Clear every voice so you can switch on only the states you want',
    sounds: Object.fromEntries(SOUND_STATE_KEYS.map((k) => [k, 'none'])) as Record<SoundStateKey, StateSoundId>,
    why: NO_WHY,
  },
];

export type ListenId = 'everything' | 'settle' | 'sea' | 'air' | 'order';

export interface ListenPreset {
  id: ListenId;
  label: string;
  /** One line shown under the row when chosen. */
  desc: string;
  /** The states that have a voice. */
  states: readonly SoundStateKey[];
}

/**
 * What to listen for. The storm sentence gives the groups: the body is the sea, the brain is the
 * air, the cascades are the order. "Settle" is the first-session set: home (alpha), the step
 * below it (theta) and the three alignments, so a new listener is not met by twelve voices.
 */
export const LISTEN_PRESETS: readonly ListenPreset[] = [
  { id: 'settle', label: 'Settle', desc: 'Alpha, theta and the alignments: the way in to calm.', states: ['alpha', 'theta', 'phi', 'octave', 'both'] },
  { id: 'everything', label: 'Everything', desc: 'The whole storm: every measured state has its voice.', states: SOUND_STATE_KEYS },
  { id: 'sea', label: 'The sea', desc: 'The body and the slow rhythms that warm the water: delta, theta, heart link, blood flow.', states: ['delta', 'theta', 'link', 'blood'] },
  { id: 'air', label: 'The air', desc: 'The waking mind: alpha, beta, gamma and flow.', states: ['alpha', 'beta', 'gamma', 'flow'] },
  { id: 'order', label: 'The order', desc: 'Only what organises the storm: octave, golden ratio, Harmony and left-right sync.', states: ['octave', 'phi', 'both', 'sync'] },
];

type Board = Record<SoundStateKey, Pick<StateSoundSetting, 'sound'>>;
type SoundPatch = { stateSounds: { [K in SoundStateKey]: { sound: StateSoundId } }; sessionSound?: { sound: StateSoundId } };

const pack = (id: SoundPackId): SoundPackPreset => SOUND_PACK_PRESETS.find((p) => p.id === id) ?? SOUND_PACK_PRESETS[0];

/**
 * The sound world the board is in: every voiced state uses that world's sound for it. Null when
 * the person has mixed worlds by hand. An all-silent board is 'silence'.
 */
export function activeSoundPack(current: Board): SoundPackId | null {
  const voiced = SOUND_STATE_KEYS.filter((k) => (current[k]?.sound ?? 'none') !== 'none');
  if (voiced.length === 0) return 'silence';
  for (const p of SOUND_PACK_PRESETS) {
    if (p.id !== 'silence' && voiced.every((k) => current[k].sound === p.sounds[k])) return p.id;
  }
  return null;
}

/** The listening choice the board matches: exactly that set of states is voiced. Null otherwise. */
export function activeListen(current: Board): ListenId | null {
  const voiced = new Set(SOUND_STATE_KEYS.filter((k) => (current[k]?.sound ?? 'none') !== 'none'));
  for (const l of LISTEN_PRESETS) {
    if (l.states.length === voiced.size && l.states.every((k) => voiced.has(k))) return l.id;
  }
  return null;
}

/**
 * Choose a sound world. The states that are voiced now stay voiced and the silent ones stay
 * silent, so the listening choice survives; from an all-silent board the whole world is switched on.
 */
export function soundPackPatch(id: SoundPackId, current?: Board): SoundPatch {
  const preset = pack(id);
  const voiced = current ? SOUND_STATE_KEYS.filter((k) => (current[k]?.sound ?? 'none') !== 'none') : [];
  const keep = id !== 'silence' && voiced.length > 0 ? new Set<SoundStateKey>(voiced) : null;
  const stateSounds = {} as SoundPatch['stateSounds'];
  for (const k of SOUND_STATE_KEYS) stateSounds[k] = { sound: keep && !keep.has(k) ? 'none' : preset.sounds[k] };
  return { stateSounds, sessionSound: { sound: preset.session.sound } };
}

/**
 * Choose what to listen for. Voices keep the sound they have; a state that was silent takes its
 * sound from the current world (the orchestra when the board is mixed or silent).
 */
export function listenPatch(id: ListenId, current: Board): SoundPatch {
  const l = LISTEN_PRESETS.find((x) => x.id === id) ?? LISTEN_PRESETS[0];
  const world = activeSoundPack(current);
  const from = pack(world === null || world === 'silence' ? 'music' : world);
  const stateSounds = {} as SoundPatch['stateSounds'];
  for (const k of SOUND_STATE_KEYS) {
    const now = current[k]?.sound ?? 'none';
    stateSounds[k] = { sound: !l.states.includes(k) ? 'none' : now !== 'none' ? now : from.sounds[k] };
  }
  return { stateSounds };
}

/** Why this state has this sound, when the sound is the one a world gives it. Empty otherwise. */
export function soundReason(state: SoundStateKey | 'session', sound: StateSoundId): string {
  if (sound === 'none') return '';
  if (state === 'session') return SOUND_PACK_PRESETS.find((p) => p.session.sound === sound)?.session.why ?? '';
  for (const p of SOUND_PACK_PRESETS) if (p.sounds[state] === sound) return p.why[state];
  return '';
}
