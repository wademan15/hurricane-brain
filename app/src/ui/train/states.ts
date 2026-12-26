/**
 * The eight states a person can train, in the order the Train screen shows them. One entry per
 * state sound slot (audio/settings.ts SOUND_STATE_KEYS), so every state has its own sound.
 * Words only: what is measured is decided in ui/session/target.ts.
 */
import type { SoundStateKey, StateSoundId } from '../../audio/settings';
import { signalVar } from '../../viz/signals';

export interface TrainState {
  key: SoundStateKey;
  name: string;
  /** How it feels, in a few words (the tile's line). */
  feel: string;
  /** The one instruction shown when the session starts. */
  how: string;
  /** The state's own colour, the same everywhere (viz/signals.ts). */
  tint: string;
  group: 'wave' | 'align' | 'bridge';
}

export const TRAIN_STATES: readonly TrainState[] = [
  { key: 'delta', name: 'Delta', feel: 'Deep, heavy rest', how: 'Lie back, eyes closed, head heavy and still. Sink a little further with every breath out.', tint: signalVar('delta'), group: 'wave' },
  { key: 'theta', name: 'Theta', feel: 'Dreamy, drifting', how: 'Eyes closed. Let images come and go as you drift toward the edge of sleep, staying just aware.', tint: signalVar('theta'), group: 'wave' },
  { key: 'alpha', name: 'Alpha', feel: 'Calm and present', how: 'Eyes closed, face soft. Let your attention rest without holding on to anything.', tint: signalVar('alpha'), group: 'wave' },
  { key: 'beta', name: 'Beta', feel: 'Clear focus', how: 'Eyes open on one point. Count something in silence, face and jaw soft, body still.', tint: signalVar('beta'), group: 'wave' },
  { key: 'gamma', name: 'Gamma', feel: 'Bright, wide awareness', how: 'Eyes closed, jaw hanging. Let a warm, wide awareness fill the room without effort.', tint: signalVar('gamma'), group: 'wave' },
  { key: 'octave', name: 'Octave', feel: 'Rhythms in step', how: 'Eyes closed and still. A gently engaged mind: count breaths or rest on a silent word.', tint: signalVar('octave'), group: 'align' },
  { key: 'phi', name: 'Golden ratio', feel: 'Rhythms in golden steps', how: 'Eyes closed, settled and still. Use your deepest way in, lightly. Nothing to chase.', tint: signalVar('phi'), group: 'align' },
  { key: 'both', name: 'Harmony', feel: 'Golden and octave at once', how: 'Eyes closed, very still. Let everything settle; both kinds of alignment form together.', tint: signalVar('both'), group: 'align' },
  { key: 'flow', name: 'In the flow', feel: 'Quiet forehead, bright back brain', how: 'Soften your forehead and eyes. Let effort drop behind your ears into effortless awareness.', tint: signalVar('flow'), group: 'bridge' },
  { key: 'link', name: 'Brain-heart link', feel: 'Slow brain waves in step with heart', how: 'Breathe slowly and evenly around six breaths a minute with warm appreciation in the chest.', tint: signalVar('link'), group: 'bridge' },
  { key: 'sync', name: 'Hemisphere sync', feel: 'Left and right ears in step', how: 'Listen evenly to both ears at once, balanced in the middle of the head.', tint: signalVar('sync'), group: 'bridge' },
  { key: 'blood', name: 'Blood flow', feel: 'Rising prefrontal oxygenation', how: 'Hold steady, unhurried concentration on one mental task while keeping face and jaw still. Uses Muse S Athena optics.', tint: signalVar('blood'), group: 'bridge' },
];

export const TRAIN_STATE_BY_KEY: Record<SoundStateKey, TrainState> = Object.fromEntries(TRAIN_STATES.map((s) => [s.key, s])) as Record<SoundStateKey, TrainState>;

/**
 * The sound a training session plays for its target until the person chooses one (delta, beta,
 * gamma and harmony start silent in untargeted sessions, where several states can sound
 * together; a training session plays only its target, so it needs one). Any choice the person
 * makes, silence included, wins.
 */
export const TRAINING_FALLBACK_SOUNDS: Record<SoundStateKey, StateSoundId> = {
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
  sync: 'chime-singing-bowl',
  blood: 'music-clarinet',
};

/** Session lengths offered on the Train screen, minutes (null = until you stop). */
export const TRAIN_LENGTHS_MIN: readonly (number | null)[] = [5, 10, 15, 20, 30, null];
export const TRAIN_DEFAULT_MIN = 10;

/**
 * The sound settings a training session lays over the person's own: every other state silent, the
 * target playing the person's sound for it (or the fallback above when that is silence).
 */
export function trainingAudioPatch(target: SoundStateKey, own: Partial<Record<SoundStateKey, { sound?: StateSoundId }>> | undefined): { stateSounds: { [K in SoundStateKey]?: { sound: StateSoundId } } } {
  const out: { [K in SoundStateKey]?: { sound: StateSoundId } } = {};
  for (const s of TRAIN_STATES) {
    if (s.key !== target) out[s.key] = { sound: 'none' };
  }
  // The person's own choice wins, silence included; with no choice made, the training sound above.
  const mine = own?.[target]?.sound;
  out[target] = { sound: mine ?? TRAINING_FALLBACK_SOUNDS[target] };
  return { stateSounds: out };
}

/** The sound a training session will play for this state, by name. */
export function trainingSoundId(target: SoundStateKey, own: Partial<Record<SoundStateKey, { sound?: StateSoundId }>> | undefined): StateSoundId {
  return trainingAudioPatch(target, own).stateSounds[target]!.sound;
}
