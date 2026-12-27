/**
 * Every tunable number of the sound layer, in one place (CLAUDE.md rule 9).
 *
 * Two kinds:
 *  - Declared smoothing (spec section 2, rule 8): the time constants between a measurement and
 *    what the user hears. Each sound element has exactly one, named here, shown in settings and
 *    recorded with the session (`AudioEngine.getDebug().settings`).
 *  - Mapping and design constants: how a measured number becomes a pitch, a level or a timbre.
 *
 * Handover: the smoothing constants belong in the provisional parameter table (spec section 14).
 * The sound layer does not own that file; see app/src/audio/README.md, "Requests".
 */

import type { Site } from '../engine/frames.ts';
import { LIBRARY, LIBRARY_IDS, type LibraryId } from './library/catalog.ts';
import { DEFAULT_REINFORCE, REINFORCE_METHODS, REINFORCE_STRENGTHS, type ReinforceSettings } from './library/beat-cycle.ts';
import type { JourneyFollow, SoundPackageId } from './packages.ts';
import { DEFAULT_CHARACTER, SOUND_CHARACTER_IDS, type SoundCharacterId } from './timbre.ts';

export const AUDIO_SETTINGS_VERSION = 1;

/** Per-layer gains, linear 0..2 (1 = design level). The master ceiling still applies. */
export interface LayerGains {
  tones: number;
  bed: number;
  bloom: number;
  heart: number;
  breath: number;
  anchor: number;
}

export interface BreathGuideSettings {
  /** The breath guide is the one sound that is not a measurement. Off by default. */
  enabled: boolean;
  /**
   * Pacer rate, breaths per minute (2..20), used when `pattern` is 'rate' (the default, and the
   * original API). Must match what the engine was given in setPacer.
   */
  bpm: number;
  /**
   * Breathing pattern. 'rate' = even in and out at `bpm` (the original behaviour). The others fix
   * their own timing (see BREATH_PATTERNS in breath-pacer.ts); 'custom' uses `custom`.
   */
  pattern: BreathPatternId;
  /** Seconds for each stage when `pattern` is 'custom'. In and out 1..20 s, holds 0..20 s. */
  custom: BreathCustomTiming;
  /** What the guide sounds like: soft air (original), a warm low tone, or both. */
  voice: BreathVoice;
}

export type BreathPatternId = 'rate' | 'box' | 'balanced' | '478' | 'resonance' | 'custom';
export const BREATH_PATTERN_IDS: readonly BreathPatternId[] = ['rate', 'box', 'balanced', '478', 'resonance', 'custom'];
export type BreathVoice = 'air' | 'tone' | 'both';
export interface BreathCustomTiming {
  inS: number;
  holdInS: number;
  outS: number;
  holdOutS: number;
}

// --- Headset feedback (package C) ---------------------------------------------------------------

/** Procedural soundscapes. All synthesised in the worklet from seeded noise and sines. */
export type SoundscapeId = 'rain' | 'wind' | 'ocean' | 'stream' | 'campfire' | 'crickets' | 'forest' | 'cavern' | 'drone' | 'bowl' | 'silence';
export const SOUNDSCAPE_IDS: readonly SoundscapeId[] = ['rain', 'wind', 'ocean', 'stream', 'campfire', 'crickets', 'forest', 'cavern', 'drone', 'bowl', 'silence'];

/**
 * State sounds: each measured state can play a sound of its own, chosen by the person.
 *  alpha, theta:        that rhythm's power above background (confirmed rhythm only)
 *  phi, octave, both:   the golden ratio cascade, the octave cascade, and both at once
 * A library id plays that recording or tone while the state holds (library/player.ts, on the main
 * thread). `default` is the engine's own synth voice for that state (the alpha chord for alpha, a deep
 * octave for theta, the chord blooms for the cascades); `none` is silence; a soundscape id is that
 * synth soundscape, as loud as the state is strong. `invert` turns it round: the sound plays while the
 * state is weak and goes quiet as it forms. Nothing plays without a measured value.
 */
export type StateKey = 'alpha' | 'theta' | 'phi' | 'octave' | 'both';
export const STATE_KEYS: readonly StateKey[] = ['alpha', 'theta', 'phi', 'octave', 'both'];
/**
 * Every state a sound can be put on: the five above (the synth core knows these) plus three more
 * rhythms that only the library player follows. Each is that rhythm's power above background, and
 * only while a rhythm is confirmed in that band (rule 2).
 */
export type BandStateKey = 'delta' | 'beta' | 'gamma';
export const BAND_STATE_KEYS: readonly BandStateKey[] = ['delta', 'beta', 'gamma'];
/** Cross-system biofeedback channels driven by cascade, brain-heart link, and prefrontal optics frames. */
export type BioStateKey = 'flow' | 'link' | 'sync' | 'blood';
export const BIO_STATE_KEYS: readonly BioStateKey[] = ['flow', 'link', 'sync', 'blood'];
export type SoundStateKey = StateKey | BandStateKey | BioStateKey;
export const SOUND_STATE_KEYS: readonly SoundStateKey[] = [...STATE_KEYS, ...BAND_STATE_KEYS, ...BIO_STATE_KEYS];
export type BuiltinStateSoundId = 'default' | 'none' | Exclude<SoundscapeId, 'silence'>;
/** A library sound (recorded instruments, pure tones, chimes, nature: see library/catalog.ts) or one of the engine's own. */
export type StateSoundId = BuiltinStateSoundId | LibraryId;
export const BUILTIN_STATE_SOUND_IDS: readonly BuiltinStateSoundId[] = ['default', 'none', 'rain', 'ocean', 'stream', 'campfire', 'crickets', 'forest', 'drone', 'bowl', 'wind', 'cavern'];
export const STATE_SOUND_IDS: readonly StateSoundId[] = [...LIBRARY_IDS, ...BUILTIN_STATE_SOUND_IDS];
const BUILTIN_STATE_SOUND_NAMES: Record<BuiltinStateSoundId, string> = {
  default: 'Synth chord', none: 'Silence', rain: 'Synth rain', wind: 'Synth wind', ocean: 'Synth ocean', stream: 'Synth stream', campfire: 'Synth campfire',
  crickets: 'Synth night', forest: 'Synth forest', cavern: 'Synth cavern', drone: 'Synth drone', bowl: 'Synth bowl',
};
export const STATE_SOUND_NAMES: Record<string, string> = { ...Object.fromEntries(LIBRARY.map((x) => [x.id, x.name])), ...BUILTIN_STATE_SOUND_NAMES };
/** The sound each state plays until the person chooses another: real instruments, and silence for "both" (its two cascades already sound). */
export const DEFAULT_STATE_SOUNDS: Record<SoundStateKey, StateSoundId> = { alpha: 'music-piano-upright', theta: 'music-harp-concert', phi: 'music-vibraphone', octave: 'music-strings', both: 'music-piano-grand', delta: 'none', beta: 'none', gamma: 'none', flow: 'none', link: 'none', sync: 'none', blood: 'none' };
/** The recorded voice of a session's own goal (Heart, Breath, Body, Mind, Focus, programs): session-goal.ts. */
export const DEFAULT_SESSION_SOUND: StateSoundId = 'music-harp-folk';
export interface StateSoundSetting {
  sound: StateSoundId;
  /** 0..1 of the sound's design level. */
  level: number;
  invert: boolean;
}

/**
 * Which measurement drives the soundscape (see README, "Feedback modes"):
 *  mind: mind index (louder and fuller when active; `mindInvert` rewards calm with richness instead)
 *  heart: heart rate relative to calibration, plus a beat-locked layer on measured beats
 *  body: movement, plus water drops that thicken with movement
 *  breath: breath harmony, plus the pacer and a harmony layer
 *  combined: mind on the soundscape, heart and body on their own layers (breath too if `combinedBreath`)
 *  rhythm: the original rhythm tones, bed and blooms only
 */
export type FeedbackMode = 'mind' | 'heart' | 'body' | 'breath' | 'combined' | 'rhythm' | 'program';
export const FEEDBACK_MODES: readonly FeedbackMode[] = ['mind', 'heart', 'body', 'breath', 'combined', 'rhythm', 'program'];
export type RewardSound = 'harp' | 'swell' | 'bowl' | 'none';
export type RecoverySound = 'settle' | 'none';
/** full: everything for the mode. rewards_only: just the rewards ("just birds"). tracking_only: silent. rhythm_only: rhythm tones, bed, blooms. */
export type OutputMode = 'full' | 'rewards_only' | 'tracking_only' | 'rhythm_only';
export type HeartFeedbackSound = 'crickets' | 'pulse';

/** Per-layer volumes, linear 0..2 (1 = design level). They multiply the older `gains`. */
export interface FeedbackVolumes {
  soundscape: number;
  /** The feedback layers: heart beat layer, body drops, breath harmony. */
  feedback: number;
  /** Rewards and the recovery settle. */
  rewards: number;
  /** The rhythm tones, bed and blooms (multiplies gains.tones, gains.bed, gains.bloom). */
  rhythm: number;
  /** The original heartbeat pulse (multiplies gains.heart). */
  heartbeat: number;
  /** The breath guide (multiplies gains.breath). */
  breathGuide: number;
}

/** Sleep sound behaviour (inputs from the sleep module, package D). */
export interface SleepSoundSettings {
  /** Smart fade: fade out when sleep onset is reported, come back softly on waking. */
  smartFade: boolean;
  /** Fade out over this long once asleep, seconds (30..3600). */
  fadeOutS: number;
  /** Come back over this long on waking, seconds (5..600). */
  returnS: number;
  /** Level it comes back to, 0..1 of normal. */
  returnLevel: number;
  /** Soundscape of the gentle wake-up rise. */
  wakeSoundscape: SoundscapeId;
  /** Loudest the wake rise gets, 0..1 of the soundscape design level. */
  wakeLevel: number;
  /** One-pole smoothing between the wake-rise input and its level, seconds (1..120). */
  wakeTauS: number;
}

/** Linear gains a kind of session puts on its layers, 0..4. The wake-up rise and the cues are not under it. */
export interface SessionMix {
  /** Recorded state and goal sounds (the library player). */
  recordings: number;
  /** The measured feedback layers (drops, heart, harmony). */
  feedback: number;
  /** Above 0: the soundscape and the wake-up rise are real recordings at this level (audio/library/beds.ts), and their computer-made versions stay silent. */
  bed: number;
}

/**
 * Provisional (rule 9; mirrored in spec section 14). A night sits at the level of Night sounds, near
 * -25 dBFS RMS, not at the level of a training session: the state recordings come down, the
 * computer-made drops are off, and the soundscape chosen for the night is a real recording at the level
 * Night sounds starts with, steady whether lying still or not.
 */
export const SLEEP_MIX = { recordings: 0.28, feedback: 0, bed: 0.6, calmLevel: 1 } as const;

export interface FeedbackSettings {
  soundscape: SoundscapeId;
  mode: FeedbackMode;
  /** Mix the original rhythm tones, bed and blooms into any mode (the 'rhythm' mode is them alone). */
  mixRhythm: boolean;
  /** In combined mode, also run the breath pacer and harmony layer. */
  combinedBreath: boolean;
  /** Mind mode: reward calm with a richer soundscape instead of a quieter one. */
  mindInvert: boolean;
  heartSound: HeartFeedbackSound;
  rewardSound: RewardSound;
  recoverySound: RecoverySound;
  outputMode: OutputMode;
  volumes: FeedbackVolumes;
  /** The kind of session's own balance, on top of the person's volumes (set by the session, not by a slider). */
  mix: SessionMix;
  /** Session fade in and out, seconds (1..120). */
  sessionFadeInS: number;
  sessionFadeOutS: number;
  /** THE declared smoothing between a feedback input and the soundscape's calm/active position, seconds (1..30). */
  activityTauS: number;
  /** Fade of a feedback layer when its input appears or becomes null, and of output-mode and mode changes, seconds (1..20). */
  layerFadeS: number;
  /** Crossfade when the soundscape is changed, seconds (1..20). */
  crossfadeS: number;
  /** Soundscape level at full calm, 0..1 of its level at full activity (Muse-style: quieter when calm). */
  calmLevel: number;
  /** Heart mode: heart rate this far above (below) calibration is fully active (calm), bpm (2..40). */
  heartRangeBpm: number;
  /** Shortest gap between two reward sounds; extra rewards are counted, not played, seconds (1..60). */
  rewardGapS: number;
  /** Reward and recovery events older than this (against `FeedbackInputs.t`) are not played, seconds. */
  eventMaxAgeS: number;
  /** If setFeedback is not called for this long, every measured feedback layer fades, seconds. */
  watchdogS: number;
  sleep: SleepSoundSettings;
}

export const DEFAULT_FEEDBACK_SETTINGS: FeedbackSettings = {
  // Silence unless a state holds: no soundscape and no synth tones until the person turns them on.
  soundscape: 'silence',
  mode: 'mind',
  mixRhythm: false,
  combinedBreath: false,
  mindInvert: false,
  heartSound: 'crickets',
  rewardSound: 'harp',
  recoverySound: 'settle',
  outputMode: 'full',
  volumes: { soundscape: 1, feedback: 1, rewards: 1, rhythm: 1, heartbeat: 1, breathGuide: 1 },
  mix: { recordings: 1, feedback: 1, bed: 0 },
  sessionFadeInS: 8,
  sessionFadeOutS: 10,
  activityTauS: 4,
  layerFadeS: 3,
  crossfadeS: 4,
  calmLevel: 0.4,
  heartRangeBpm: 10,
  rewardGapS: 4,
  eventMaxAgeS: 5,
  watchdogS: 3,
  sleep: { smartFade: true, fadeOutS: 600, returnS: 60, returnLevel: 0.6, wakeSoundscape: 'forest', wakeLevel: 0.8, wakeTauS: 10 },
};

export type FeedbackSettingsPatch = Partial<Omit<FeedbackSettings, 'volumes' | 'mix' | 'sleep'>> & {
  mix?: Partial<SessionMix>;
  volumes?: Partial<FeedbackVolumes>;
  sleep?: Partial<SleepSoundSettings>;
};

/** Mute and level of one state bloom. */
export interface BloomSetting {
  /** false mutes this bloom (ramped over gainTauS). */
  on: boolean;
  /** Level 0..2 (1 = design level). */
  level: number;
}

/** The three state blooms, each separately mutable. All on by default. */
export interface BloomSettings {
  /** Golden ratio aligned state. */
  phi: BloomSetting;
  /** Octave aligned state. */
  octave: BloomSetting;
  /** Combined state: both at once (`states.both`). */
  both: BloomSetting;
}

export type BloomName = keyof BloomSettings;

/** The shared space (space.ts). */
export interface SpaceSettings {
  /** How much of the space is heard, 0..2 (1 = as the sound character was designed, 0 = dry). */
  amount: number;
}

/** Turbulence: the air each tone carries until its golden ratio alignment damps it. */
export interface TurbulenceSettings {
  /** 0..2 (1 = as designed, 0 = none). */
  amount: number;
}

/** Eye of the storm: the optional spatial scene (library/eye.ts). Off unless the person turns it on. */
export interface JourneySetting {
  sound: LibraryId | null;
  follow: JourneyFollow | null;
}
export interface EyeSetting {
  on: boolean;
  /** Headphones place sound all around the head; speakers use plain left to right placement. */
  output: 'headphones' | 'speakers';
  /** 0..1. */
  level: number;
  /** Headphones only: the scene stays put in the room as the head turns (headset motion sensor). */
  headTracking: boolean;
}
export const DEFAULT_EYE: EyeSetting = { on: false, output: 'headphones', level: 0.8, headTracking: true };

export interface AudioSettings {
  // --- Sound character ------------------------------------------------------------------------
  /** The recipe every pitched sound reads: harmonics, formant, bed chord, space (timbre.ts). */
  character: SoundCharacterId;
  space: SpaceSettings;
  turbulence: TurbulenceSettings;

  // --- Tracking tones -------------------------------------------------------------------------
  /** Exact multiplier from brain frequency to tone pitch. Five octaves. Not user-editable. */
  readonly pitchMultiplier: 32;
  /**
   * THE declared pitch smoothing (portamento): one-pole time constant applied to log pitch, seconds.
   * After 7 time constants the tone is within 0.1 cent of a 1-semitone step. Range 0.02..4.
   * 0.8 s by default: the fast frequency estimate wanders by hundreds of cents within a second, and a
   * tone that follows all of it sounds unsteady; this follows the rhythm, not its jitter.
   */
  pitchTauS: number;
  /** Fade out when a tone loses its measurement (null, unlocked, unconfirmed, artifact), and fade in on return. Raised cosine, seconds, >= 1. */
  toneFadeS: number;
  /** One-pole smoothing between fast-frame height above background and tone loudness, seconds. */
  toneLoudnessTauS: number;
  /** Height above background (dB) at which a tone is silent, and at which it reaches full level. */
  heightFloorDb: number;
  heightFullDb: number;
  /** Gentle loudness roll-off above this pitch, dB per octave, so beta tones are never piercing. */
  rolloffStartHz: number;
  rolloffDbPerOctave: number;
  /** Most tracking tones at once. */
  maxVoices: number;

  // --- State bed and blooms -------------------------------------------------------------------
  /** Spectrum site whose alpha power above background drives the bed. */
  bedSite: Site;
  /** Alpha above background, relative to baseline, that gives full warmth, dB. */
  warmthRangeDb: number;
  /** One-pole smoothing of warmth, seconds (>= 1). */
  warmthTauS: number;
  /** One-pole smoothing of steadiness, seconds. This is the "how long it has held" integrator. */
  steadyTauS: number;
  /** One-pole smoothing between the measured alpha frequency and the bed's tuning (on log pitch), seconds (>= 1). */
  bedPitchTauS: number;
  /**
   * How the tones are tuned.
   *  stack: one root follows the measured alpha rhythm (alpha x 16, slowly). Every tone stands on
   *         the note of that root's just major chord nearest its measured frequency x 32, and
   *         every state sound is made of whole harmonics of the root. Nothing can clash.
   *  exact: each tone sounds at its measured frequency x 32 exactly.
   */
  tuning: 'stack' | 'exact';
  /**
   * stack tuning: the root follows the measured alpha rhythm for this many seconds of alpha in a session, then
   * holds for the rest of the session (10..600). A chord that keeps sinking or rising is uneasy; after this the
   * alpha tone moves between chord notes like every other tone.
   */
  rootSettleS: number;
  /** stack tuning: a tone moving to another note crossfades at equal power over twice this, seconds (>= 0.3). */
  noteFadeS: number;
  /** The sound each measured state plays (see StateSoundSetting). */
  stateSounds: Record<SoundStateKey, StateSoundSetting>;
  /** The voice of the session's own goal: plays while the goal is measurably met. */
  sessionSound: StateSoundSetting;
  /** Reinforce (spec section 16): an optional soft beat laid into a held state's sound. Off by default. */
  reinforce: ReinforceSettings;
  /** Continuously retune an active Reinforce beat to follow the live measured peak frequency (default on). */
  reinforceTrackLive: boolean;
  eye: EyeSetting;
  /** The sound package in use (packages.ts); null: none picked. */
  soundPackage: SoundPackageId | null;
  /** A journey package also plays the orchestra's voice of each held state. */
  packageMusic: boolean;
  /** The weather journey a package plays, and the measured thing that carries it. Set for each session, never by hand. */
  journey: JourneySetting;
  /** One-pole smoothing between a state's strength and its sound's level, seconds (1..30). */
  stateSoundTauS: number;
  /** Bed presence fade (on/off with the alpha measurement), raised cosine, seconds (>= 1). */
  bedFadeS: number;
  /** Artifact thinning: bed level multiplier while the fast frame flags artifact, and its fade, seconds (>= 1). */
  thinLevel: number;
  thinFadeS: number;
  /** One-pole smoothing of the golden ratio and octave bloom levels, seconds (>= 1). Rising. */
  bloomTauS: number;
  /** One-pole smoothing when a bloom thins (state left), seconds (>= 1). */
  bloomReleaseTauS: number;
  /**
   * One-pole follower between a tone's presence x loudness and the presence of its blooms,
   * seconds (>= 1). Keeps the state sounds slow when a tone's lock or loudness flickers.
   */
  bloomFollowTauS: number;
  /** One-pole smoothing of the combined (both) bloom rising, seconds (>= 1). Slower: it gathers. */
  combinedBloomTauS: number;
  /** Mute and level per state bloom. */
  blooms: BloomSettings;
  /** Which chance level's excess scales the blooms: 'a' reads cascades.*.excess_a, 'b' reads excess_b. */
  bloomChance: 'a' | 'b';

  // --- Heart ----------------------------------------------------------------------------------
  /**
   * Fixed latency from Beat.t (session clock) to the pulse in the ear, seconds. It has to be longer than the engine
   * takes to be sure of a beat, or every beat is dropped as late: 1.0 to 1.5 s for the headset's optical pulse
   * (measured in the simulator), up to 1.3 s for the strap (rr_latency_max_s). The rhythm heard is exact, only later.
   */
  heartLatencyS: number;
  /** A beat that would play later than its slot by more than this is dropped, never shifted. */
  heartLateToleranceS: number;
  /** Pulse pitch, Hz (glides down 20% across the pulse). */
  heartPitchHz: number;
  /** Pulse length, seconds. */
  heartPulseS: number;
  /** Level of beats the engine flagged (missed, extra, ectopic), 0..1 of normal. */
  heartFlaggedLevel: number;

  // --- Breath guide ---------------------------------------------------------------------------
  breathGuide: BreathGuideSettings;
  /** Breath guide on/off fade, seconds (>= 1). */
  breathFadeS: number;

  // --- Headset feedback: soundscapes, feedback modes, rewards, output modes, sleep -------------
  feedback: FeedbackSettings;

  // --- Mix ------------------------------------------------------------------------------------
  gains: LayerGains;
  /** One-pole smoothing of gain and master changes, seconds. */
  gainTauS: number;
  /** Master gain, dB (-60..+6). */
  masterDb: number;
  /** Absolute peak ceiling, dBFS (-40..-1). No output sample ever exceeds it. */
  ceilingDb: number;

  // --- Safety ---------------------------------------------------------------------------------
  /**
   * New-session detection: when a frame's time is earlier than the latest frame time seen by more
   * than this, the binder treats it as a new session and starts clean. Seconds.
   */
  sessionJumpS: number;
  /** Freshness: fast frames older than this are not used. Seconds. */
  staleFastS: number;
  /** Freshness: slow frames older than this are not used. Seconds. */
  staleSlowS: number;
  /** Worklet watchdog: if no control update arrives for this long, every measured layer fades. */
  watchdogS: number;

  /** Seed for the bed's fixed noise carrier (determinism). */
  seed: number;
}

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  character: DEFAULT_CHARACTER,
  space: { amount: 1 },
  turbulence: { amount: 0 },

  pitchMultiplier: 32,
  pitchTauS: 0.8,
  toneFadeS: 3,
  toneLoudnessTauS: 1,
  heightFloorDb: 0,
  heightFullDb: 15,
  rolloffStartHz: 700,
  rolloffDbPerOctave: 6,
  maxVoices: 6,

  bedSite: 'temporal',
  warmthRangeDb: 6,
  warmthTauS: 2,
  steadyTauS: 8,
  bedPitchTauS: 4,
  rootSettleS: 30,
  stateSounds: { alpha: { sound: DEFAULT_STATE_SOUNDS.alpha, level: 1, invert: false }, theta: { sound: DEFAULT_STATE_SOUNDS.theta, level: 1, invert: false }, phi: { sound: DEFAULT_STATE_SOUNDS.phi, level: 1, invert: false }, octave: { sound: DEFAULT_STATE_SOUNDS.octave, level: 1, invert: false }, both: { sound: DEFAULT_STATE_SOUNDS.both, level: 1, invert: false }, delta: { sound: DEFAULT_STATE_SOUNDS.delta, level: 1, invert: false }, beta: { sound: DEFAULT_STATE_SOUNDS.beta, level: 1, invert: false }, gamma: { sound: DEFAULT_STATE_SOUNDS.gamma, level: 1, invert: false }, flow: { sound: DEFAULT_STATE_SOUNDS.flow, level: 1, invert: false }, link: { sound: DEFAULT_STATE_SOUNDS.link, level: 1, invert: false }, sync: { sound: DEFAULT_STATE_SOUNDS.sync, level: 1, invert: false }, blood: { sound: DEFAULT_STATE_SOUNDS.blood, level: 1, invert: false } },
  sessionSound: { sound: DEFAULT_SESSION_SOUND, level: 1, invert: false },
  reinforce: { ...DEFAULT_REINFORCE },
  reinforceTrackLive: true,
  eye: DEFAULT_EYE,
  soundPackage: null,
  packageMusic: false,
  journey: { sound: null, follow: null },
  stateSoundTauS: 3,
  tuning: 'stack',
  noteFadeS: 0.7,
  bedFadeS: 3,
  thinLevel: 0.35,
  thinFadeS: 1,
  bloomTauS: 3,
  bloomReleaseTauS: 2,
  combinedBloomTauS: 5,
  bloomFollowTauS: 1.5,
  blooms: { phi: { on: true, level: 1 }, octave: { on: true, level: 1 }, both: { on: true, level: 1 } },
  bloomChance: 'a',

  heartLatencyS: 1.6,
  heartLateToleranceS: 0.1,
  heartPitchHz: 76,
  heartPulseS: 0.42,
  heartFlaggedLevel: 0.5,

  breathGuide: { enabled: false, bpm: 6, pattern: 'rate', custom: { inS: 4, holdInS: 0, outS: 6, holdOutS: 0 }, voice: 'air' },
  breathFadeS: 2.5,

  feedback: DEFAULT_FEEDBACK_SETTINGS,

  gains: { tones: 1, bed: 1, bloom: 1, heart: 1, breath: 1, anchor: 1 },
  gainTauS: 0.25,
  masterDb: 0,
  ceilingDb: -6,

  sessionJumpS: 2,
  staleFastS: 0.25,
  staleSlowS: 1.0,
  watchdogS: 0.5,

  seed: 1,
};

/** Input to setSettings: any subset, gains and breath guide may be partial too. */
export type AudioSettingsPatch = Partial<Omit<AudioSettings, 'gains' | 'breathGuide' | 'blooms' | 'pitchMultiplier' | 'feedback' | 'space' | 'turbulence' | 'stateSounds' | 'sessionSound' | 'reinforce' | 'eye'>> & {
  reinforce?: Partial<ReinforceSettings>;
  eye?: Partial<EyeSetting>;
  stateSounds?: { [K in SoundStateKey]?: Partial<StateSoundSetting> };
  sessionSound?: Partial<StateSoundSetting>;
  space?: Partial<SpaceSettings>;
  turbulence?: Partial<TurbulenceSettings>;
  gains?: Partial<LayerGains>;
  breathGuide?: Partial<Omit<BreathGuideSettings, 'custom'>> & { custom?: Partial<BreathCustomTiming> };
  blooms?: { [K in BloomName]?: Partial<BloomSetting> };
  feedback?: FeedbackSettingsPatch;
};

const clamp = (x: number, lo: number, hi: number, fallback: number): number =>
  Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : fallback;

/** Merge a patch into settings and clamp every value to its safe range. Pure. */
export function mergeSettings(base: AudioSettings, patch: AudioSettingsPatch = {}): AudioSettings {
  const d = DEFAULT_AUDIO_SETTINGS;
  const bgBase = { ...DEFAULT_AUDIO_SETTINGS.breathGuide, ...base.breathGuide };
  const m = {
    ...base,
    ...patch,
    gains: { ...base.gains, ...patch.gains },
    breathGuide: { ...bgBase, ...patch.breathGuide, custom: { ...bgBase.custom, ...patch.breathGuide?.custom } },
  };
  const g = m.gains;
  const gain = (x: number, f: number) => clamp(x, 0, 2, f);
  const bloom = (k: BloomName): BloomSetting => {
    // Stored settings from before blooms existed lack the field: fall back to defaults.
    const merged = { ...(base.blooms?.[k] ?? DEFAULT_AUDIO_SETTINGS.blooms[k]), ...patch.blooms?.[k] };
    return { on: merged.on !== false, level: gain(merged.level, 1) };
  };
  return {
    character: oneOf(m.character, SOUND_CHARACTER_IDS, d.character),
    space: { amount: clamp({ ...d.space, ...base.space, ...patch.space }.amount, 0, 2, d.space.amount) },
    turbulence: { amount: clamp({ ...d.turbulence, ...base.turbulence, ...patch.turbulence }.amount, 0, 2, d.turbulence.amount) },
    pitchMultiplier: 32,
    pitchTauS: clamp(m.pitchTauS, 0.02, 4, d.pitchTauS),
    toneFadeS: clamp(m.toneFadeS, 1, 10, d.toneFadeS),
    toneLoudnessTauS: clamp(m.toneLoudnessTauS, 0.05, 2, d.toneLoudnessTauS),
    heightFloorDb: clamp(m.heightFloorDb, -10, 20, d.heightFloorDb),
    heightFullDb: Math.max(clamp(m.heightFloorDb, -10, 20, d.heightFloorDb) + 1, clamp(m.heightFullDb, -9, 40, d.heightFullDb)),
    rolloffStartHz: clamp(m.rolloffStartHz, 200, 2000, d.rolloffStartHz),
    rolloffDbPerOctave: clamp(m.rolloffDbPerOctave, 0, 18, d.rolloffDbPerOctave),
    maxVoices: Math.round(clamp(m.maxVoices, 1, 8, d.maxVoices)),
    bedSite: typeof m.bedSite === 'string' ? m.bedSite : d.bedSite,
    warmthRangeDb: clamp(m.warmthRangeDb, 1, 30, d.warmthRangeDb),
    warmthTauS: clamp(m.warmthTauS, 1, 10, d.warmthTauS),
    steadyTauS: clamp(m.steadyTauS, 1, 60, d.steadyTauS),
    bedPitchTauS: clamp(m.bedPitchTauS, 1, 60, d.bedPitchTauS),
    stateSounds: mergeStateSounds(patch.stateSounds, base.stateSounds ?? d.stateSounds),
    sessionSound: mergeOneSound(patch.sessionSound, base.sessionSound ?? d.sessionSound),
    reinforce: mergeReinforce(base.reinforce, patch.reinforce),
    reinforceTrackLive: m.reinforceTrackLive !== false,
    eye: mergeEye({ ...base.eye, ...patch.eye }),
    soundPackage: m.soundPackage ?? null,
    packageMusic: m.packageMusic === true,
    journey: m.journey ?? d.journey,
    stateSoundTauS: clamp(m.stateSoundTauS, 1, 30, d.stateSoundTauS),
    tuning: m.tuning === 'exact' ? 'exact' : m.tuning === 'stack' ? 'stack' : d.tuning,
    noteFadeS: clamp(m.noteFadeS, 0.3, 5, d.noteFadeS),
    rootSettleS: clamp(m.rootSettleS, 10, 600, d.rootSettleS),
    bedFadeS: clamp(m.bedFadeS, 1, 10, d.bedFadeS),
    thinLevel: clamp(m.thinLevel, 0, 1, d.thinLevel),
    thinFadeS: clamp(m.thinFadeS, 1, 10, d.thinFadeS),
    bloomTauS: clamp(m.bloomTauS, 1, 10, d.bloomTauS),
    bloomReleaseTauS: clamp(m.bloomReleaseTauS, 1, 10, d.bloomReleaseTauS),
    bloomFollowTauS: clamp(m.bloomFollowTauS, 1, 10, d.bloomFollowTauS),
    combinedBloomTauS: clamp(m.combinedBloomTauS, 1, 15, d.combinedBloomTauS),
    blooms: { phi: bloom('phi'), octave: bloom('octave'), both: bloom('both') },
    bloomChance: m.bloomChance === 'b' ? 'b' : 'a',
    heartLatencyS: clamp(m.heartLatencyS, 0, 2, d.heartLatencyS),
    heartLateToleranceS: clamp(m.heartLateToleranceS, 0, 0.5, d.heartLateToleranceS),
    heartPitchHz: clamp(m.heartPitchHz, 35, 110, d.heartPitchHz),
    heartPulseS: clamp(m.heartPulseS, 0.2, 0.8, d.heartPulseS),
    heartFlaggedLevel: clamp(m.heartFlaggedLevel, 0, 1, d.heartFlaggedLevel),
    breathGuide: {
      enabled: m.breathGuide.enabled === true,
      bpm: clamp(m.breathGuide.bpm, 2, 20, d.breathGuide.bpm),
      pattern: oneOf(m.breathGuide.pattern, BREATH_PATTERN_IDS, d.breathGuide.pattern),
      custom: {
        inS: clamp(m.breathGuide.custom.inS, 1, 20, d.breathGuide.custom.inS),
        holdInS: clamp(m.breathGuide.custom.holdInS, 0, 20, d.breathGuide.custom.holdInS),
        outS: clamp(m.breathGuide.custom.outS, 1, 20, d.breathGuide.custom.outS),
        holdOutS: clamp(m.breathGuide.custom.holdOutS, 0, 20, d.breathGuide.custom.holdOutS),
      },
      voice: oneOf(m.breathGuide.voice, ['air', 'tone', 'both'] as const, d.breathGuide.voice),
    },
    breathFadeS: clamp(m.breathFadeS, 1, 10, d.breathFadeS),
    feedback: mergeFeedbackSettings(base.feedback ?? DEFAULT_FEEDBACK_SETTINGS, patch.feedback),
    gains: {
      tones: gain(g.tones, 1), bed: gain(g.bed, 1), bloom: gain(g.bloom, 1),
      heart: gain(g.heart, 1), breath: gain(g.breath, 1), anchor: gain(g.anchor, 1),
    },
    gainTauS: clamp(m.gainTauS, 0.02, 2, d.gainTauS),
    masterDb: clamp(m.masterDb, -60, 6, d.masterDb),
    ceilingDb: clamp(m.ceilingDb, -40, -1, d.ceilingDb),
    sessionJumpS: clamp(m.sessionJumpS, 0.5, 60, d.sessionJumpS),
    staleFastS: clamp(m.staleFastS, 0.05, 1, d.staleFastS),
    staleSlowS: clamp(m.staleSlowS, 0.3, 3, d.staleSlowS),
    watchdogS: clamp(m.watchdogS, 0.1, 5, d.watchdogS),
    seed: Number.isFinite(m.seed) ? Math.floor(m.seed) >>> 0 : d.seed,
  };
}

function mergeReinforce(base: Partial<ReinforceSettings> | undefined, patch: Partial<ReinforceSettings> | undefined): ReinforceSettings {
  const m = { ...DEFAULT_REINFORCE, ...base, ...patch };
  return { enabled: m.enabled === true, method: oneOf(m.method, REINFORCE_METHODS, DEFAULT_REINFORCE.method), strength: oneOf(m.strength, REINFORCE_STRENGTHS, DEFAULT_REINFORCE.strength) };
}

function oneOf<T extends string>(x: unknown, allowed: readonly T[], fallback: T): T {
  return typeof x === 'string' && (allowed as readonly string[]).includes(x) ? (x as T) : fallback;
}

/** Merge a patch into feedback settings and clamp every value. Pure. Missing or unknown values fall back to defaults. */
export function mergeFeedbackSettings(base: Partial<FeedbackSettings> | null | undefined, patch: FeedbackSettingsPatch = {}): FeedbackSettings {
  const d = DEFAULT_FEEDBACK_SETTINGS;
  const b = base ?? {};
  const m = { ...d, ...b, ...patch };
  const v = { ...d.volumes, ...b.volumes, ...patch.volumes };
  const mix = { ...d.mix, ...b.mix, ...patch.mix };
  const sl = { ...d.sleep, ...b.sleep, ...patch.sleep };
  const vol = (x: number, f: number) => clamp(x, 0, 2, f);
  return {
    soundscape: oneOf(m.soundscape, SOUNDSCAPE_IDS, d.soundscape),
    mode: oneOf(m.mode, FEEDBACK_MODES, d.mode),
    mixRhythm: m.mixRhythm !== false,
    combinedBreath: m.combinedBreath === true,
    mindInvert: m.mindInvert === true,
    heartSound: oneOf(m.heartSound, ['crickets', 'pulse'] as const, d.heartSound),
    rewardSound: oneOf((m.rewardSound as string) === 'birds' ? 'harp' : m.rewardSound, ['harp', 'swell', 'bowl', 'none'] as const, d.rewardSound),
    recoverySound: oneOf(m.recoverySound, ['settle', 'none'] as const, d.recoverySound),
    outputMode: oneOf(m.outputMode, ['full', 'rewards_only', 'tracking_only', 'rhythm_only'] as const, d.outputMode),
    volumes: {
      soundscape: vol(v.soundscape, 1), feedback: vol(v.feedback, 1), rewards: vol(v.rewards, 1),
      rhythm: vol(v.rhythm, 1), heartbeat: vol(v.heartbeat, 1), breathGuide: vol(v.breathGuide, 1),
    },
    mix: { recordings: clamp(mix.recordings, 0, 4, 1), feedback: clamp(mix.feedback, 0, 4, 1), bed: clamp(mix.bed, 0, 1, 0) },
    sessionFadeInS: clamp(m.sessionFadeInS, 1, 120, d.sessionFadeInS),
    sessionFadeOutS: clamp(m.sessionFadeOutS, 1, 120, d.sessionFadeOutS),
    activityTauS: clamp(m.activityTauS, 1, 30, d.activityTauS),
    layerFadeS: clamp(m.layerFadeS, 1, 20, d.layerFadeS),
    crossfadeS: clamp(m.crossfadeS, 1, 20, d.crossfadeS),
    calmLevel: clamp(m.calmLevel, 0, 1, d.calmLevel),
    heartRangeBpm: clamp(m.heartRangeBpm, 2, 40, d.heartRangeBpm),
    rewardGapS: clamp(m.rewardGapS, 1, 60, d.rewardGapS),
    eventMaxAgeS: clamp(m.eventMaxAgeS, 0.5, 60, d.eventMaxAgeS),
    watchdogS: clamp(m.watchdogS, 0.5, 30, d.watchdogS),
    sleep: {
      smartFade: sl.smartFade !== false,
      fadeOutS: clamp(sl.fadeOutS, 30, 3600, d.sleep.fadeOutS),
      returnS: clamp(sl.returnS, 5, 600, d.sleep.returnS),
      returnLevel: clamp(sl.returnLevel, 0, 1, d.sleep.returnLevel),
      wakeSoundscape: oneOf(sl.wakeSoundscape, SOUNDSCAPE_IDS, d.sleep.wakeSoundscape),
      wakeLevel: clamp(sl.wakeLevel, 0, 1, d.sleep.wakeLevel),
      wakeTauS: clamp(sl.wakeTauS, 1, 120, d.sleep.wakeTauS),
    },
  };
}

// --- The stored user block (AppSettings.headsetFeedback) -----------------------------------------

/**
 * What the Settings screen stores under `settings.headsetFeedback` (app/src/storage/types.ts):
 * the feedback settings plus the breath pattern the guide uses. `headsetFeedbackToAudioPatch`
 * turns it into an AudioEngine.setSettings patch.
 */
export interface HeadsetFeedbackSettings extends FeedbackSettings {
  breath: { pattern: BreathPatternId; custom: BreathCustomTiming; voice: BreathVoice };
}

export const DEFAULT_HEADSET_FEEDBACK: HeadsetFeedbackSettings = {
  ...DEFAULT_FEEDBACK_SETTINGS,
  breath: { pattern: 'rate', custom: { inS: 4, holdInS: 0, outS: 6, holdOutS: 0 }, voice: 'air' },
};

export type HeadsetFeedbackPatch = FeedbackSettingsPatch & {
  breath?: { pattern?: BreathPatternId; custom?: Partial<BreathCustomTiming>; voice?: BreathVoice };
};

/** Merge and clamp the stored block (tolerates missing or older stored values). Pure. */
export function mergeHeadsetFeedback(base: Partial<HeadsetFeedbackSettings> | null | undefined, patch: HeadsetFeedbackPatch = {}): HeadsetFeedbackSettings {
  const { breath: pb, ...pf } = patch;
  const fb = mergeFeedbackSettings(base, pf);
  const b0 = { ...DEFAULT_HEADSET_FEEDBACK.breath, ...base?.breath };
  const bg = mergeSettings(DEFAULT_AUDIO_SETTINGS, {
    breathGuide: { pattern: pb?.pattern ?? b0.pattern, voice: pb?.voice ?? b0.voice, custom: { ...b0.custom, ...pb?.custom } },
  }).breathGuide;
  return { ...fb, breath: { pattern: bg.pattern, custom: bg.custom, voice: bg.voice } };
}

/** The AudioEngine.setSettings patch for a stored headset feedback block. */
export function headsetFeedbackToAudioPatch(h: Partial<HeadsetFeedbackSettings> | null | undefined): AudioSettingsPatch {
  const m = mergeHeadsetFeedback(h);
  const { breath, ...feedback } = m;
  return { feedback, breathGuide: { pattern: breath.pattern, custom: breath.custom, voice: breath.voice } };
}

function mergeEye(e: Partial<EyeSetting>): EyeSetting {
  return { on: e.on === true, output: e.output === 'speakers' ? 'speakers' : 'headphones', level: clamp(e.level ?? DEFAULT_EYE.level, 0, 1, DEFAULT_EYE.level), headTracking: e.headTracking !== false };
}

function mergeStateSounds(m: unknown, d: Record<SoundStateKey, StateSoundSetting>): Record<SoundStateKey, StateSoundSetting> {
  const src = (m && typeof m === 'object' ? m : {}) as Partial<Record<SoundStateKey, Partial<StateSoundSetting>>>;
  const out = {} as Record<SoundStateKey, StateSoundSetting>;
  for (const k of SOUND_STATE_KEYS) out[k] = mergeOneSound(src[k], d[k]);
  return out;
}

function mergeOneSound(v: Partial<StateSoundSetting> | undefined, d: StateSoundSetting): StateSoundSetting {
  const level = typeof v?.level === 'number' && Number.isFinite(v.level) ? Math.min(1, Math.max(0, v.level)) : d.level;
  return { sound: STATE_SOUND_IDS.includes(v?.sound as StateSoundId) ? (v!.sound as StateSoundId) : d.sound, level, invert: v?.invert === true };
}

/**
 * The engine's own synth voices, as they were before the sound library: the alpha chord, the theta
 * hum and the cascade blooms for the states, the rhythm tones mixed in, and the rain soundscape.
 * The patch's own choices win. Used by the synth tests and renders.
 */
export function synthVoices(patch: AudioSettingsPatch = {}): AudioSettingsPatch {
  const ss: NonNullable<AudioSettingsPatch['stateSounds']> = {};
  for (const k of STATE_KEYS) ss[k] = { sound: 'default', ...patch.stateSounds?.[k] };
  return { ...patch, stateSounds: ss, feedback: { soundscape: 'rain', mixRhythm: true, ...patch.feedback } };
}
