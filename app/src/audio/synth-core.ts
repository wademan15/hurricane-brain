/**
 * The sound of Cohereah: a pure, dependency-free DSP core.
 *
 * It renders audio sample by sample from a stream of control values. It runs unchanged inside the
 * AudioWorkletProcessor (worklet.ts) and in unit tests (offline, in Node). Nothing in here reads a
 * clock, a random source or the DOM: given the same settings, controls and render calls, it writes
 * the same samples, bit for bit.
 *
 * Layers (README.md has the binding table):
 *  a. Tracking tones: one per confirmed, locked track. Pitch = measured frequency x 32 exactly,
 *     one-pole glide on log pitch with the declared `pitchTauS`. Loudness from height above
 *     background. Raised-cosine fade out (>= 1 s) when the measurement goes away; the pitch is never
 *     moved toward anything that was not measured. Each tone is a rich voice: eight harmonics of the
 *     chosen sound character (timbre.ts), all whole multiples of one phase, so nothing in it beats.
 *  b. State bed: a warm resonant chord of air, tuned to the measured alpha rhythm (the alpha tone,
 *     one octave down, followed slowly with the declared `bedPitchTauS`). Its level and fullness
 *     move only with alpha power above background (relative to baseline). The texture inside each
 *     band is a fixed, seeded noise carrier.
 *     Blooms: the measured tones themselves gain a deep sub-octave with a sweet tenth (golden
 *     ratio), hollow upper octaves (octave alignment), or fifths and a ninth (both at once). Every
 *     bloom partial is a whole multiple of the tone's own half-frequency phase, so it is locked to
 *     the tone and cannot beat. They follow the tone's presence with the declared bloomFollowTauS.
 *  c. Heartbeat: a low, soft, felt-drum pulse with a smooth envelope on each scheduled measured beat.
 *  d. Breath guide: a slow swell of soft air at the pacer rate. Off by default. Not a measurement.
 *  e. Personal anchors: a small parametric voice, played only on explicit request.
 *  f. Space (space.ts): one static late tail shared by every layer, at a low level.
 *  g. Per-layer gains, master gain, a peak leveller and a soft clipper under an absolute ceiling.
 *
 * No binaural, monaural or isochronic beat is made here (the optional Reinforce beat lives in
 * library/beat-stage.ts): both output channels carry the same dry signal,
 * the only left/right difference is the decorrelated tail of the static space, and nothing is
 * amplitude-modulated at a brainwave rate.
 */

import { type AnchorSynthParams, sanitizeAnchor } from './anchors.ts';
import { type BreathTiming, type PacerState, breathTiming, cycleSeconds, lungAtSeconds, pacerAt, sameTiming } from './breath-pacer.ts';
import { FeedbackCore, type FeedbackStatus } from './feedback-core.ts';
import { LoopReader, RECORDED_PARAMS, type Recorded, type Take } from './recorded.ts';
import type { FeedbackControl } from './feedback-types.ts';
import { isLibraryId } from './library/catalog.ts';
import { type AudioSettings, type AudioSettingsPatch, DEFAULT_AUDIO_SETTINGS, STATE_KEYS, type SoundscapeId, type StateKey, type StateSoundId, mergeSettings } from './settings.ts';
import { FADE, Fade, Svf } from './dsp.ts';
import { Space } from './space.ts';
import { type Soundscape, createSoundscape } from './soundscapes.ts';
import { type Shape, type SoundCharacter, TIMBRE_PARAMS, brightnessCap, characterOf, interference, laminarTable, partialGain, stateTint, toneTable, vowel } from './timbre.ts';

const TIMBRE_REF_HZ = TIMBRE_PARAMS.refHz;

// ---------------------------------------------------------------------------------------------
// Control stream (what the frame binder sends; everything here is already measured or gated)
// ---------------------------------------------------------------------------------------------

export interface VoiceControl {
  /** Track id from the frames. */
  id: number;
  /** True only when the tone has a measurement behind it (confirmed, locked, not artifact, not null). */
  on: boolean;
  /** Measured instantaneous brain frequency, Hz (NOT multiplied). Null when not measured. */
  freqHz: number | null;
  /** Measured height above background, dB. Null when not measured. */
  heightDb: number | null;
  /** Golden ratio bloom target 0..1 for this tone: cascades.phi.excess_a when the state is active and this track is a member, else 0. */
  phi: number;
  /** Octave bloom target 0..1 for this tone: cascades.octave.excess_a likewise. */
  octave: number;
  /** Combined bloom target 0..1: min(phi excess, octave excess) while states.both is active and this track is in either cascade, else 0. */
  both: number;
  /**
   * Roughness of this partial, 0 (laminar) .. 1 (turbulent), from the shared vortex damping model
   * (docs/spec/vortex-physics.md section 13: n_j, normalised). Optional: without it, the tone's own
   * golden ratio bloom amount is used (roughness = 1 - amount).
   */
  rough?: number | null;
}

export interface BedControl {
  /** True only when alpha power above background is measured at the bed site. */
  on: boolean;
  /** 0..1: alpha above background relative to baseline, mapped by warmthRangeDb. */
  warmth: number;
  /** Fast-frame artifact flag: thin the bed. */
  artifact: boolean;
  /**
   * Measured frequency of the confirmed alpha rhythm the bed stands on, Hz (NOT multiplied).
   * The bed is tuned to it. Null or absent when it has no value: the bed keeps its last tuning.
   */
  freqHz?: number | null;
}

export interface SynthControl {
  voices: VoiceControl[];
  bed: BedControl;
  /**
   * Theta power above background at the bed site, mapped 0..1 like the bed's warmth, while a theta
   * rhythm is confirmed there. Null or absent: no value, so the theta state sound fades out.
   */
  theta?: number | null;
  /**
   * Delta, beta and gamma, each mapped 0..1 like theta and under the same rule: power above
   * background at the bed site while a rhythm is confirmed in that band there. Null: no value.
   * The core itself plays nothing from these; the library player follows them (audio-engine.ts).
   */
  bands?: { /** Alpha above background, dB, while confirmed (carries a weather journey). */ alphaDb?: number | null; delta: number | null; beta: number | null; gamma: number | null };
}

export const SILENT_CONTROL: SynthControl = { voices: [], bed: { on: false, warmth: 0, artifact: false } };

// ---------------------------------------------------------------------------------------------
// Status (for the tap-to-inspect UI and tests)
// ---------------------------------------------------------------------------------------------

export interface VoiceStatus {
  slot: number;
  id: number;
  /** 0..1 presence (raised-cosine fade position). */
  gate: number;
  /** Pitch now sounding and the pitch it is gliding to, Hz. */
  pitchHz: number;
  targetPitchHz: number;
  /** 0..1 loudness from height above background (smoothed). */
  loudness: number;
  phi: number;
  octave: number;
  both: number;
  /** 0..1 presence the blooms of this voice are scaled by (slow follower of gate x loudness). */
  bloomPresence: number;
  fadingOut: boolean;
}

export interface SynthStatus {
  timeS: number;
  voices: VoiceStatus[];
  /** Tracks that wanted a voice when all were busy. */
  droppedVoiceIds: number[];
  bed: { gate: number; warmth: number; steadiness: number; thin: number; rootHz: number };
  heart: { activePulses: number; pending: number; played: number };
  breath: { gate: number; phase: number; enabled: boolean; bpm: number };
  /** The breath pacer as it is running (pattern, stage, lung curve). See breath-pacer.ts. */
  pacer: PacerState;
  /** Headset feedback layers (soundscape, heart layer, drops, harmony, rewards, sleep, session fade). */
  feedback: FeedbackStatus;
  /** Every state's presence (is it measured) and strength (how far it has formed), 0..1. The library player follows these. */
  states: Record<StateKey, { presence: number; strength: number }>;
  anchor: { playing: boolean; level: number };
  /** Peak absolute output sample since the previous status call, and the ceiling. */
  peak: number;
  ceiling: number;
  /** Leveller gain reduction in dB (0 = untouched). */
  limiterDb: number;
  /** True when the watchdog has silenced measured layers for lack of control updates. */
  watchdog: boolean;
}

// ---------------------------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------------------------

const TWO_PI = 2 * Math.PI;
const SNAP = 1e-9;
/**
 * A follower's slowest step: it finishes within this many time constants from full scale. The last part of a
 * fall is a straight line; at 32 that line starts 30 dB down, so the fall stays even to the ear (at 4 it started
 * 12 dB down and the end was heard as a drop).
 */
const FOLLOW_FLOOR = 32;
const FLUSH = 1e-12;

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const dbToAmp = (db: number) => Math.pow(10, db / 20);
/** One-pole coefficient for a time constant in seconds. */
const tauCoef = (tauS: number, sr: number) => 1 - Math.exp(-1 / (tauS * sr));
/** One-pole lowpass coefficient for a cutoff in Hz. */
const lpCoef = (hz: number, sr: number) => 1 - Math.exp((-TWO_PI * hz) / sr);

/** Deterministic xorshift32 white noise in [-1, 1). */
class Noise {
  s: number;
  b0 = 0;
  b1 = 0;
  b2 = 0;
  constructor(seed: number) {
    this.s = (seed >>> 0) || 0x2545f491;
  }
  white(): number {
    let x = this.s;
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    this.s = x;
    return x / 2147483648 - 1;
  }
  /** Pink-ish noise (Kellet's economy filter), RMS about 0.25. */
  pink(w: number): number {
    this.b0 = 0.99765 * this.b0 + w * 0.099046;
    this.b1 = 0.963 * this.b1 + w * 0.2965164;
    this.b2 = 0.57 * this.b2 + w * 1.0526913;
    return (this.b0 + this.b1 + this.b2 + w * 0.1848) * 0.11;
  }
}

// ---------------------------------------------------------------------------------------------
// Voices
// ---------------------------------------------------------------------------------------------

interface ToneVoice {
  id: number | null;
  gate: Fade;
  logF: number;
  logFTarget: number;
  /** Phase in cycles of the tone, kept in [0, 2) so the sub-octave stays continuous. */
  phase: number;
  loud: number;
  loudTarget: number;
  phi: number;
  phiTarget: number;
  oct: number;
  octTarget: number;
  both: number;
  bothTarget: number;
  /** Bloom presence: the tone's gate x loudness, followed with the declared bloomFollowTauS. */
  pres: number;
  /** Levels of harmonics 1..8 of the tone at its pitch now (refreshed at control rate). */
  tt: Float64Array;
  /** The golden-damped levels of the same harmonics (what the tone moves toward as its golden ratio alignment forms). */
  lt: Float64Array;
  /** Shaping of the bloom partials m = 1..16 of the half-frequency phase at the pitch now. */
  bt: Float64Array;
  /** Samples until the tables are refreshed. */
  tick: number;
  /** Turbulence: a band of air around the tone's pitch. */
  air: Svf;
  /** Smoothness 0..1 now, and the roughness target from the vortex model (-1: none, use the bloom amount). */
  lam: number;
  roughTarget: number;
  /** stack tuning: the note this tone stands on, as a whole harmonic of a twenty-fourth of the root, the note it is moving to, and the dip between them. */
  h: number;
  hTarget: number;
  /** The note it is leaving while `tune` runs from 0 to 1 (a crossfade). */
  hOld: number;
  tune: Fade;
}

interface Pulse {
  age: number;
  phase: number;
  level: number;
}

/**
 * Bloom recipes: which whole multiples m of the tone's half-frequency phase each bloom adds. Each
 * partial's strength is the harmonic interference function at m (the square of m over the mth
 * Fibonacci number, `interference` in timbre.ts), scaled so the whole bloom has the level given
 * here. The three sets share no partial, so the blooms are told apart by ear and by spectrum.
 *  golden ratio: m 3 and 5 make a 5 to 3 major sixth, the place of greatest resonance beside the
 *                golden ratio's damping, over the sub-octave (m 1) and with the tenth doubled (m 10)
 *  octave:       hollow upper octaves (m 4, 8, 16; m 16 is past the twelfth partial, so it is silent)
 *  both:         built on partial 9, the harmonic centre, with the twelfths either side (m 6, 12)
 */
export const BLOOM_SETS = {
  phi: { m: [1, 3, 5, 10], level: 0.65 },
  octave: { m: [4, 8, 16], level: 0.579 },
  both: { m: [6, 9, 12], level: 0.616 },
} as const;

function bloomAmps(set: { m: readonly number[]; level: number }): { m: readonly number[]; a: number[] } {
  const y = set.m.map((m) => interference(m));
  const norm = Math.sqrt(y.reduce((s2, v) => s2 + v * v, 0));
  return { m: set.m, a: y.map((v) => (set.level * v) / norm) };
}

export const BLOOM_PARTIALS = {
  phi: bloomAmps(BLOOM_SETS.phi),
  octave: bloomAmps(BLOOM_SETS.octave),
  both: bloomAmps(BLOOM_SETS.both),
};

/**
 * Stack tuning (settings.tuning = 'stack'): one chord, and every state is a voice in it.
 *
 * The root is the measured alpha rhythm x 16 (the alpha tone, one octave down; 160 Hz for a 10 Hz
 * alpha), found in the first seconds of alpha and then held. One master phase runs at a
 * twenty-fourth of the root; every tone and every state voice reads its phase from it, so all of
 * them are locked together and nothing can beat.
 *
 * The chord is the root's major sixth chord in a warm register (root to two octaves above it):
 * `tones` lists its notes as harmonics of root / 24 (root 24, fifth 36, octave 48, third 60,
 * fifth 72, sixth 80, top octave 96). No two notes below 400 Hz are closer than a fourth.
 *
 *  tones:   a measured rhythm x 32 stands on the nearest chord note (brought down by octaves).
 *  theta:   a deep closed hum ("mm") on the root: the floor of the chord.
 *  alpha:   a soft round choir ("oo") on the alpha tone itself (the octave) with the fifth beneath,
 *           fuller as alpha rises.
 *  golden ratio: warm strings ("ah") on the third and the sixth above it. Their ratios to the alpha
 *           note are 5:4 and 5:3, neighbours in the Fibonacci series that closes on the golden ratio.
 *  octave:  a soft flute on the top octave over the two octaves beneath it: hollow and clear.
 *  both:    the upper fifth, the one note still missing, and the whole chord lifts a little.
 *
 * Each voice is a note with harmonics 1 to 5 (`h`), a soft vowel (`vowelHz`, `vowelDb`, one octave
 * wide) and the brightness cap of timbre.ts. All of them sounding at once are one chord.
 */
export const STACK = {
  tones: [24, 36, 48, 60, 72, 80, 96],
  /** A tone leaves its note only when another is nearer by more than this, octaves. */
  hysteresisOct: 0.06,
  /**
   * While anything sounds, the root moves toward the settled alpha reading no faster than this, cents per second:
   * too slow to hear as a slide. In silence it jumps.
   */
  rootDriftCentsPerS: 1.5,
  /** The root stays where it is while the settled reading is within this of it, cents (0.35%: finer than an alpha peak is known). */
  rootDeadbandCents: 6,
  /**
   * A settled root further than this from the key the chord started in is reached by one retune (everything
   * fades out and back over `rootRetuneFadeS` each way) instead of a drift, cents.
   */
  rootRetuneCents: 50,
  rootRetuneFadeS: 2.5,
  /**
   * Tones above the alpha note are softer by this power of the pitch ratio (1 = 6 dB per octave), so
   * the chord is always heaviest at the bottom. Tones that share a note add as powers, not as
   * amplitudes: two rhythms on one note make it a little fuller, never twice as loud.
   */
  toneTilt: 1,
  theta: { notes: [24], calm: [1], warm: [1], h: [1, 0.35, 0.19, 0.08, 0.03], vowelHz: 300, vowelDb: 4 },
  alpha: { notes: [48, 36], calm: [1, 0.4], warm: [1, 0.8], h: [1, 0.3, 0.1, 0.04, 0.015], vowelHz: 340, vowelDb: 4 },
  phi: { notes: [60, 80], calm: [1, 0.8], warm: [1, 0.8], h: [1, 0.35, 0.18, 0.1, 0.05], vowelHz: 700, vowelDb: 4 },
  octave: { notes: [96, 48, 24], calm: [1, 0.3, 0.3], warm: [1, 0.3, 0.3], h: [1, 0.12, 0.04, 0.012, 0.004], vowelHz: 600, vowelDb: 2 },
  both: { notes: [72], calm: [1], warm: [1], h: [1, 0.3, 0.12, 0.05, 0.02], vowelHz: 520, vowelDb: 3 },
  /**
   * The heartbeat: a soft pulse of the root itself (never a low thump, which reads as threat). Harmonics 1 to 3,
   * rise and fall seconds, design level. The fall is exponential (FADE), so each beat swells and ebbs.
   */
  heart: { h: [1, 0.35, 0.19], attackS: 0.15, fallS: 1.6, level: 0.06 },
  /** With both cascades aligned the whole chord rises by this, dB. */
  bothLiftDb: 1,
  /** Design levels (amplitude of the whole voice) at gain 1. */
  levels: { alpha: 0.048, theta: 0.085, phi: 0.042, octave: 0.028, both: 0.028 },
  /** Level of the tones in the chord, relative to their level with exact tuning. */
  toneLevel: 0.55,
  /** Design level of a soundscape chosen as a state's sound. */
  scapeLevel: 0.35,
} as const;

/** Order of the chord notes in the per-sample sine bank. */
/** The histogram the root's median is taken from: 1 cent bins from 40 Hz up, six octaves. */
const ROOT_HIST = { lo: Math.log(40), step: Math.LN2 / 1200, bins: 7200 } as const;
const NOTE_SLOT: Record<number, number> = { 24: 0, 36: 1, 48: 2, 60: 3, 72: 4, 80: 5, 96: 6 };
const STACK_VOICES = ['alpha', 'theta', 'phi', 'octave', 'both'] as const;
/** For each chord note (by slot): the slot of the chord note an octave below and above it, or -1. */
const NOTE_BELOW = [-1, -1, 0, -1, 1, -1, 2] as const;
const NOTE_ABOVE = [2, 4, 6, -1, -1, -1, -1] as const;
/**
 * A fixed phase for each chord note, in cycles. With every note starting in step the chord's
 * waveform would pile up into one tall peak per cycle; these offsets (found by search, for the full
 * chord) spread it, so the same loudness needs 3 dB less headroom and the peak leveller stays idle.
 */
const NOTE_PHASE = [0.413, 0.021, 0.794, 0.921, 0.856, 0.285, 0.832] as const;

/** The note of the root's chord nearest `hz`, as a harmonic of root / 24. Keeps `current` inside the hysteresis. */
export function stackNote(hz: number, rootHz: number, current = 0): number {
  let x = Math.log2((24 * hz) / rootHz);
  const top = Math.log2(STACK.tones[STACK.tones.length - 1]) + 0.13;
  while (x > top) x -= 1;
  let best: number = STACK.tones[0];
  let bd = Infinity;
  for (const h of STACK.tones) {
    const d = Math.abs(Math.log2(h) - x);
    if (d < bd) {
      bd = d;
      best = h;
    }
  }
  if (current > 0 && best !== current && Math.abs(Math.log2(current) - x) - bd < STACK.hysteresisOct) return current;
  return best;
}

interface StateLayer {
  id: StateSoundId;
  scape: Soundscape | null;
  g: number;
}

/** How much of each layer goes to the space (the space's own return level is set by the character). */
export const SPACE_SENDS = { tone: 0.45, bloom: 0.15, stack: 0.45, bed: 1, heart: 0.3, breath: 1 } as const;

/** Provisional constants of the resonant bed, heartbeat and breath guide voices. */
export const VOICE_PARAMS = {
  /** Bed root when no alpha frequency has ever been measured in this session, Hz (10 Hz x 32 / 2). */
  bedDefaultRootHz: 160,
  /** The bed root is the alpha tone divided by this (one octave down). */
  bedOctaveDown: 2,
  /** Steadiness adds this much to the two lowest bed bands (the "held" body). */
  bedBody: 1.4,
  /** Bed bands above this are lifted by this factor, so the bed is still there on a phone speaker. */
  bedPresenceHz: 300,
  bedPresence: 1.6,
  /** Heartbeat: raised-cosine attack, seconds, and which harmonics of the pulse pitch the six recipe levels are. */
  heartAttackS: 0.06,
  heartHarmonics: [1, 2, 3, 4, 6, 8, 10, 12],
  /** The two highest harmonics (what a phone speaker can give of a heartbeat) as fractions of the recipe's sixth level. */
  heartTop: [0.9, 0.6],
  /** Upper harmonics of the pulse die away faster: harmonic h follows the envelope to the power 1 + heartDamp x (h - 1). */
  heartDamp: 0.3,
  /**
   * Turbulence: each tone carries a band of air around its own pitch (resonance `airQ`), at
   * `airLevel` of the tone when nothing is aligned. A tone's golden ratio bloom amount damps its
   * air (level x (1 - amount)^1.5): rough flow turns smooth as the golden ratio forms.
   */
  airQ: 5,
  /** The air's carrier is high-passed here (12 dB per octave), Hz. */
  airLowCutHz: 70,
  airLevel: 3,
  /** Breath guide air: centre of the soft band at empty and full lungs, Hz, its resonance, and the upper "ah" band. */
  breathAirHz: [330, 760],
  breathAirQ: 1.3,
  breathAir2Ratio: 1.7,
  breathAir2Q: 2.2,
  breathAir2Level: 0.18,
  /** Breath guide air is low-passed here (12 dB per octave), Hz. */
  breathAirCutHz: 1300,
  /** Breath guide tone: root, Hz. Its fifth swells in with the breath. */
  breathToneHz: 110,
} as const;

interface AnchorVoice {
  p: AnchorSynthParams;
  t: number;
  releaseAt: number | null;
  releaseLevel: number;
  env: number;
  phases: Float64Array;
  freqs: Float64Array;
  amps: Float64Array;
  lp1: number;
  lp2: number;
  hp: number;
  lpA: number;
  hpA: number;
  done: boolean;
}

/** Design levels (amplitude) for each layer at gain 1. Chosen so a busy session sits near -12 dBFS. */
export const LAYER_LEVELS = {
  tone: 0.09,
  bloom: 0.1,
  bed: 0.32,
  heart: 0.2,
  breath: 0.52,
  breathTone: 0.042,
  anchor: 0.14,
} as const;

// ---------------------------------------------------------------------------------------------
// The core
// ---------------------------------------------------------------------------------------------

export class SynthCore {
  readonly sampleRate: number;
  private s: AudioSettings;
  private n = 0;
  private voices: ToneVoice[] = [];
  private dropped: number[] = [];
  private lastControlN = -1;
  private watchdog = false;
  private lastControl: SynthControl = SILENT_CONTROL;

  // coefficients
  private kPitch = 0;
  private kLoud = 0;
  private kWarm = 0;
  private kSteady = 0;
  private kBloomUp = 0;
  private kBloomDown = 0;
  private kBothUp = 0;
  private kPres = 0;
  private floorUp = 0;
  private floorDown = 0;
  private floorBoth = 0;
  private floorPres = 0;
  private retiredId = -1;
  private kGain = 0;
  private rollExp = 0;

  // bed
  private noise: Noise;
  private bedGate = new Fade(true);
  private thin = new Fade();
  private warm = 0;
  private warmTarget = 0;
  private steady = 0;
  private bedBands: Svf[] = [];
  private bedLv = new Float64Array(6);
  private bedLogRoot = Math.log(VOICE_PARAMS.bedDefaultRootHz);
  private bedLogRootTarget = Math.log(VOICE_PARAMS.bedDefaultRootHz);
  private kBedPitch = 0;
  private ch: SoundCharacter;
  private shape: Shape;
  private heartNorm = 1;
  private heartLv = new Float64Array(8);
  private bloomNorm = { phi: 1, octave: 1, both: 1 };
  private sH = new Float64Array(17);

  // heart
  private pending: { at: number; level: number }[] = [];
  private pulses: Pulse[] = [];
  private beatsPlayed = 0;

  // breath
  private breathGate = new Fade(true);
  /** A real wind for the breath guide's air, once it has been read (recorded.ts). */
  private brTake: Take | null = null;
  private brLoop = new LoopReader();
  private breathPhase = 0;
  private breathTiming: BreathTiming = { inS: 5, holdInS: 0, outS: 5, holdOutS: 0 };
  private breathCycleN = 480000;
  private pendingTiming: BreathTiming | null = null;
  private breathCycleStartN = 0;
  private brTonePh = 0;
  /** Consecutive exactly-silent output samples (a new core is silent). */
  private silentRun = 128;
  private fb: FeedbackCore;
  private brAir = new Svf();
  private brAir2 = new Svf();
  private brLp = new Svf();
  private brTable = new Float64Array(8);

  // anchors
  private anchors: AnchorVoice[] = [];
  private bedTick = 0;

  // stack tuning and state sounds
  /** Master phase, cycles of root / 24, kept in [0, 2). */
  private mph = 0;
  /** sin of harmonics 1..5 of each of the seven chord notes, this sample. */
  private sN = new Float64Array(35);
  /** Summed power of the tones standing on each chord note this sample, and each note's harmonic levels in the character. */
  private noteP = new Float64Array(7);
  private noteT = new Float64Array(35);
  private noteTick = 0;
  private noteD = new Float64Array(7);
  private tt8 = new Float64Array(8);
  private stackTick = 0;
  /** Levels of harmonics 1..5 of each note of each state voice (notes x 5), refreshed at control rate. */
  private stLv = { alpha: new Float64Array(10), theta: new Float64Array(5), phi: new Float64Array(10), octave: new Float64Array(15), both: new Float64Array(5) };
  private thetaGate = new Fade(true);
  private theta = 0;
  private thetaTarget = 0;
  private layers: Record<StateKey, StateLayer>;
  /** Each state's presence and strength at the last rendered sample (alpha, theta, phi, octave, both). */
  private stPres = new Float64Array(5);
  private stStr = new Float64Array(5);
  private kState = 0;
  /** Smoothed level of each state's built-in voice (0 while another sound is chosen for it). */
  private sk = { alpha: 1, theta: 1 };
  /** Samples of measured alpha the root has followed in this session (it holds after settings.rootSettleS). */
  private rootSettleN = 0;
  /** Sum and count of the log alpha readings the root's mean is taken over while it settles. */
  private rootStep = 0;
  private rootDead = 0;
  private rootMoving = false;
  private rootCount = 0;
  private rootHist = new Uint32Array(ROOT_HIST.bins);
  private rootHistSum = new Float64Array(ROOT_HIST.bins);
  private rootBinLo: number = ROOT_HIST.bins;
  private rootBinHi = -1;
  /** The one retune of a session: everything fades out, the root takes its settled value, everything fades back. */
  private retune = new Fade(true);
  private retuning = false;
  private rootJump = 0;
  /** The stack blooms' amounts: the strongest among the tones, followed once more so a change of leader is never heard as a step. */
  private am = { phi: 0, octave: 0, both: 0 };

  // mix
  private space: Space;
  private spaceAmt = 1;
  private turb = 1;
  private airLp1 = 0;
  private airLp2 = 0;
  private airHpA = 0;
  private g = { tones: 1, bed: 1, bloom: 1, heart: 1, breath: 1, anchor: 1, master: 1, bPhi: 1, bOct: 1, bBoth: 1 };
  private env = 0;
  private envAtk = 0;
  private envRel = 0;
  private ceiling = 0.5;
  private peak = 0;
  private minGain = 1;

  constructor(sampleRate: number, settings: AudioSettingsPatch = {}) {
    this.sampleRate = sampleRate;
    this.s = mergeSettings(DEFAULT_AUDIO_SETTINGS, settings);
    this.noise = new Noise(this.s.seed * 2654435761);
    this.ch = characterOf(this.s.character);
    this.shape = { rolloffStartHz: this.s.rolloffStartHz, rollExp: 1, sampleRate };
    this.space = new Space(sampleRate, this.ch.space);
    for (let j = 0; j < 6; j++) this.bedBands.push(new Svf());
    this.thin.reset(1);
    this.fb = new FeedbackCore(sampleRate, this.s);
    this.layers = {} as Record<StateKey, StateLayer>;
    for (const k of STATE_KEYS) this.layers[k] = { id: 'default', scape: null, g: 0 };
    this.breathTiming = breathTiming(this.s.breathGuide);
    this.breathCycleN = cycleSeconds(this.breathTiming) * sampleRate;
    this.applySettings(true);
  }

  get timeS(): number {
    return this.n / this.sampleRate;
  }
  get sampleIndex(): number {
    return this.n;
  }
  get settings(): AudioSettings {
    return this.s;
  }

  setSettings(patch: AudioSettingsPatch): void {
    const wasEnabled = this.s.breathGuide.enabled;
    this.s = mergeSettings(this.s, patch);
    this.applySettings(false);
    if (this.s.breathGuide.enabled && !wasEnabled && this.breathGate.idle) this.breathPhase = 0;
  }

  private applySettings(initial: boolean): void {
    const sr = this.sampleRate;
    const s = this.s;
    this.kPitch = tauCoef(s.pitchTauS, sr);
    this.kLoud = tauCoef(s.toneLoudnessTauS, sr);
    this.kWarm = tauCoef(s.warmthTauS, sr);
    this.kSteady = tauCoef(s.steadyTauS, sr);
    this.kBloomUp = tauCoef(s.bloomTauS, sr);
    this.kBloomDown = tauCoef(s.bloomReleaseTauS, sr);
    this.kBothUp = tauCoef(s.combinedBloomTauS, sr);
    this.kPres = tauCoef(s.bloomFollowTauS, sr);
    // Finite-time landing: below a quarter of full scale the approach becomes linear at 1/(4 tau)
    // per second, so a bloom reaches its target (and exact zero) instead of creeping for minutes.
    // The rate never exceeds 1/tau per second of full scale.
    this.floorUp = 1 / (FOLLOW_FLOOR * s.bloomTauS * sr);
    this.floorDown = 1 / (FOLLOW_FLOOR * s.bloomReleaseTauS * sr);
    this.floorBoth = 1 / (FOLLOW_FLOOR * s.combinedBloomTauS * sr);
    this.floorPres = 1 / (FOLLOW_FLOOR * s.bloomFollowTauS * sr);
    this.kGain = tauCoef(s.gainTauS, sr);
    this.rollExp = s.rolloffDbPerOctave / (20 * Math.log10(2));
    this.bedGate.setDuration(s.bedFadeS, sr);
    this.thetaGate.setDuration(s.bedFadeS, sr);
    this.kState = tauCoef(s.stateSoundTauS, sr);
    for (const v of this.voices) v.tune.setDuration(2 * s.noteFadeS, sr);
    this.thin.setDuration(s.thinFadeS, sr);
    this.breathGate.setDuration(s.breathFadeS, sr);
    this.breathGate.setLevel(s.breathGuide.enabled || this.fb.pacerWanted ? 1 : 0);
    this.fb.setSettings(s);
    const timing = breathTiming(s.breathGuide);
    if (!sameTiming(timing, this.breathTiming)) {
      // A new pattern or rate takes effect at the next cycle start (never mid-breath), or at once while silent.
      if (this.breathGate.idle) this.setBreathTiming(timing);
      else this.pendingTiming = timing;
    }
    while (this.voices.length < s.maxVoices) {
      const gate = new Fade(true);
      this.voices.push({ id: null, gate, logF: 0, logFTarget: 0, phase: 0, loud: 0, loudTarget: 0, phi: 0, phiTarget: 0, oct: 0, octTarget: 0, both: 0, bothTarget: 0, pres: 0, tt: new Float64Array(8), lt: new Float64Array(8), bt: new Float64Array(17), tick: 0, air: new Svf(), lam: 0, roughTarget: -1, h: 48, hOld: 48, hTarget: 48, tune: new Fade() });
    }
    // Sound character: the recipe every pitched layer reads. A change is heard as the partial
    // tables refresh (within a millisecond, each partial moving a little) and the space swapping.
    this.ch = characterOf(s.character);
    this.shape = { rolloffStartHz: s.rolloffStartHz, rollExp: this.rollExp, sampleRate: sr };
    this.space.setRecipe(this.ch.space);
    for (const v of this.voices) v.tick = 0;
    this.kBedPitch = tauCoef(s.bedPitchTauS, sr);
    this.rootStep = (STACK.rootDriftCentsPerS / 1200) * Math.LN2 / sr;
    this.rootDead = (STACK.rootDeadbandCents / 1200) * Math.LN2;
    this.rootJump = (STACK.rootRetuneCents / 1200) * Math.LN2;
    this.retune.setDuration(STACK.rootRetuneFadeS, sr);
    if (!this.retuning) this.retune.reset(1);
    this.airHpA = lpCoef(VOICE_PARAMS.airLowCutHz, sr);
    let hn = 0;
    for (let j = 0; j < 8; j++) {
      this.heartLv[j] = j < 6 ? this.ch.heart[j] : this.ch.heart[5] * VOICE_PARAMS.heartTop[j - 6];
      hn += this.heartLv[j];
    }
    this.heartNorm = 1.3 / hn;
    // Level each bloom per character: the formant must colour a bloom, not make it louder.
    const half = 0.5 * TIMBRE_REF_HZ;
    for (const k of ['phi', 'octave', 'both'] as const) {
      const B = BLOOM_PARTIALS[k];
      let raw = 0;
      let shaped = 0;
      for (let j = 0; j < B.m.length; j++) {
        raw += B.a[j] * B.a[j];
        const a = B.a[j] * partialGain(this.ch, B.m[j] * half, { ...this.shape, sampleRate: 48000 });
        shaped += a * a;
      }
      this.bloomNorm[k] = Math.sqrt(raw / shaped);
    }
    toneTable(this.ch, VOICE_PARAMS.breathToneHz, this.shape, this.brTable);
    // Voices beyond a reduced maxVoices fade out and are not reused.
    for (let i = s.maxVoices; i < this.voices.length; i++) this.voices[i].gate.setLevel(0);
    for (const v of this.voices) {
      v.gate.setDuration(s.toneFadeS, sr);
      v.tune.setDuration(2 * s.noteFadeS, sr);
    }
    this.ceiling = dbToAmp(s.ceilingDb);
    this.envAtk = tauCoef(0.002, sr);
    this.envRel = tauCoef(0.4, sr);
    if (initial) {
      const g = s.gains;
      this.g = { ...g, master: dbToAmp(s.masterDb), ...bloomGains(s) };
      this.spaceAmt = s.space.amount;
      this.turb = s.turbulence.amount;
      this.sk = builtinGains(s);
      this.brAir.set(VOICE_PARAMS.breathAirHz[0], VOICE_PARAMS.breathAirQ, sr);
      this.brAir2.set(VOICE_PARAMS.breathAirHz[0] * VOICE_PARAMS.breathAir2Ratio, VOICE_PARAMS.breathAir2Q, sr);
      this.brLp.set(VOICE_PARAMS.breathAirCutHz, 0.6, sr);
    }
  }

  private setBreathTiming(t: BreathTiming): void {
    this.breathTiming = t;
    this.breathCycleN = cycleSeconds(t) * this.sampleRate;
    this.pendingTiming = null;
  }

  /** Headset feedback targets (from FeedbackBinder). Events in it play now. */
  /** Real recordings for the heart note, drops, rewards and settle; each replaces its computed voice. */
  setRecorded(takes: Recorded): void {
    this.fb.setRecorded(takes);
    this.brTake = takes.air?.[0] ?? this.brTake;
  }

  setFeedback(c: FeedbackControl): void {
    this.fb.setControl(c);
  }

  /** Session fade-in over feedback.sessionFadeInS (from silence if the output is silent now). */
  beginSession(fadeS?: number): void {
    this.fb.beginSession(this.silentRun >= 128, fadeS);
  }

  /** Session fade-out over feedback.sessionFadeOutS. */
  endSession(): void {
    this.fb.endSession();
  }

  /** Preview a soundscape (Settings screen): sweeps calm to active and back over `seconds`. Labelled, not a measurement. */
  previewSoundscape(id: SoundscapeId, seconds = 10): void {
    this.fb.preview(id, seconds);
  }

  stopPreview(): void {
    this.fb.stopPreview();
  }

  /** The pacer now (pattern, stage, lung). */
  pacer(): PacerState {
    const ph = pacerAt(this.breathTiming, this.breathPhase);
    return {
      ...ph,
      enabled: this.s.breathGuide.enabled || this.fb.pacerWanted,
      gate: this.breathGate.value,
      pattern: this.s.breathGuide.pattern,
      timing: { ...this.breathTiming },
      timeS: this.timeS,
      cycleStartS: this.breathCycleStartN / this.sampleRate,
    };
  }

  /** New control targets from the binder. Takes effect smoothly inside render(). */
  setControl(c: SynthControl): void {
    this.lastControlN = this.n;
    this.watchdog = false;
    this.lastControl = c;
    this.applyControl(c);
  }

  private applyControl(c: SynthControl): void {
    // Bed
    const b = c.bed;
    const bedValid = b.on && Number.isFinite(b.warmth);
    if (bedValid) {
      const w = clamp01(b.warmth);
      const f = b.freqHz;
      const tuned = typeof f === 'number' && Number.isFinite(f) && f > 0;
      // The bed is tuned to the measured alpha rhythm. Without a value it keeps its last tuning.
      // With stack tuning it follows only while the root is settling; after that the chord holds still.
      if (tuned && this.s.tuning !== 'stack') {
        this.bedLogRootTarget = Math.log(((f as number) * this.s.pitchMultiplier) / VOICE_PARAMS.bedOctaveDown);
      } else if (tuned && this.rootSettleN < this.s.rootSettleS * this.sampleRate) {
        // The root is the median of the alpha readings while it settles: early readings that jump about (a tracker
        // finding its peak) cannot pull the chord. Readings are counted in 1 cent bins; the median bin's mean is used.
        const lf = Math.log(((f as number) * this.s.pitchMultiplier) / VOICE_PARAMS.bedOctaveDown);
        const bins = this.rootHist.length;
        const b = Math.max(0, Math.min(bins - 1, Math.round((lf - ROOT_HIST.lo) / ROOT_HIST.step)));
        this.rootHist[b]++;
        this.rootHistSum[b] += lf;
        this.rootCount++;
        if (b < this.rootBinLo) this.rootBinLo = b;
        if (b > this.rootBinHi) this.rootBinHi = b;
        let acc = 0;
        let m = this.rootBinLo;
        for (; m <= this.rootBinHi; m++) {
          acc += this.rootHist[m];
          if (2 * acc >= this.rootCount) break;
        }
        this.bedLogRootTarget = this.rootHistSum[m] / this.rootHist[m];
      }
      if (this.bedGate.idle) {
        this.warm = w;
        this.steady = 0;
        // Silent: start exactly at the measured tuning (no glide from a stale one). With stack
        // tuning the tones stand on the same root, so it jumps only while they are silent too.
        if (this.s.tuning !== 'stack' || this.voices.every((x) => x.id === null)) this.bedLogRoot = this.bedLogRootTarget;
        this.bedTick = 0;
      }
      this.warmTarget = w;
      this.bedGate.setLevel(1);
    } else {
      this.bedGate.setLevel(0);
    }
    this.thin.setLevel(b.artifact ? this.s.thinLevel : 1);
    // Theta state: its power above background, only while it has a value.
    const th = c.theta;
    if (typeof th === 'number' && Number.isFinite(th)) {
      if (this.thetaGate.idle) this.theta = clamp01(th);
      this.thetaTarget = clamp01(th);
      this.thetaGate.setLevel(1);
    } else this.thetaGate.setLevel(0);
    const used = new Set<ToneVoice>();
    const active = this.voices.slice(0, this.s.maxVoices);
    this.dropped = [];
    for (const vc of c.voices) {
      let v = this.voices.find((x) => x.id === vc.id);
      const valid = vc.on && vc.freqHz !== null && Number.isFinite(vc.freqHz) && vc.freqHz > 0 && vc.heightDb !== null && Number.isFinite(vc.heightDb);
      if (!v) {
        if (!valid) continue;
        v = active.find((x) => x.id === null);
        if (!v) {
          this.dropped.push(vc.id);
          continue;
        }
        v.id = vc.id;
      }
      used.add(v);
      if (valid) {
        const hz = (vc.freqHz as number) * this.s.pitchMultiplier;
        const stack = this.s.tuning === 'stack';
        const silent = v.gate.idle && v.pres === 0;
        // The note is chosen against the root that is sounding (the key the chord is in now).
        const rootT = Math.exp(this.bedLogRoot);
        if (stack) v.hTarget = stackNote(hz, rootT, silent ? 0 : v.hTarget);
        const lf = stack ? Math.log((rootT * v.hTarget) / 24) : Math.log(hz);
        if (silent) {
          // Silent: start exactly at the measured pitch (no glide from a stale or default pitch).
          v.logF = lf;
          v.h = v.hTarget;
          v.hOld = v.h;
          v.tune.reset(1);
          v.phase = 0;
          v.air.reset();
          v.tick = 0;
          v.lam = 0;
          v.loud = 0;
          v.phi = 0;
          v.oct = 0;
          v.both = 0;
        }
        v.logFTarget = lf;
        const range = this.s.heightFullDb - this.s.heightFloorDb;
        v.loudTarget = clamp01(((vc.heightDb as number) - this.s.heightFloorDb) / range);
        v.phiTarget = clamp01(Number.isFinite(vc.phi) ? vc.phi : 0);
        v.octTarget = clamp01(Number.isFinite(vc.octave) ? vc.octave : 0);
        v.bothTarget = clamp01(Number.isFinite(vc.both) ? vc.both : 0);
        v.roughTarget = typeof vc.rough === 'number' && Number.isFinite(vc.rough) ? clamp01(vc.rough) : -1;
        v.gate.setLevel(this.voices.indexOf(v) < this.s.maxVoices ? 1 : 0);
      } else {
        // Measurement gone: fade at the last measured pitch, never move the pitch.
        v.gate.setLevel(0);
        v.phiTarget = 0;
        v.octTarget = 0;
        v.bothTarget = 0;
      }
    }
    for (const v of this.voices) {
      if (v.id !== null && !used.has(v)) {
        v.gate.setLevel(0);
        v.phiTarget = 0;
        v.octTarget = 0;
        v.bothTarget = 0;
      }
    }
  }

  /**
   * A new session starts (explicit, or the binder saw session time jump backwards). Everything
   * measured from the previous session fades out over its own declared fade and is never reused:
   * old voices are retired (a new session's track ids cannot pick them up), the bed fades, pending
   * beats are cleared. Anchors and the breath guide are not measurements and are left alone.
   */
  newSession(): void {
    for (const v of this.voices) {
      if (v.id === null) continue;
      v.id = this.retiredId--;
      v.gate.setLevel(0);
      v.phiTarget = 0;
      v.octTarget = 0;
      v.bothTarget = 0;
    }
    this.bedGate.setLevel(0);
    this.thetaGate.setLevel(0);
    this.thin.setLevel(1);
    this.rootSettleN = 0;
    this.rootCount = 0;
    this.rootHist.fill(0);
    this.rootHistSum.fill(0);
    this.rootBinLo = ROOT_HIST.bins;
    this.rootBinHi = -1;
    this.rootMoving = false;
    this.pending = [];
    this.lastControl = SILENT_CONTROL;
    this.lastControlN = this.n;
    this.watchdog = false;
    this.fb.newSession();
  }

  /**
   * Schedule a measured heartbeat at core time `atS` (seconds). Beats in the past play now.
   * The caller (binder) has already applied the declared latency and dropped beats that are too late.
   */
  scheduleBeat(atS: number, flagged = false): void {
    if (!Number.isFinite(atS)) return;
    const at = Math.max(this.n, Math.round(atS * this.sampleRate));
    const level = flagged ? this.s.heartFlaggedLevel : 1;
    if (level <= 0) return;
    let i = this.pending.length;
    while (i > 0 && this.pending[i - 1].at > at) i--;
    this.pending.splice(i, 0, { at, level });
    if (this.pending.length > 16) this.pending.splice(0, this.pending.length - 16);
  }

  /** Play an anchor now (or at core time `atS`). A playing anchor is released smoothly. */
  playAnchor(params: AnchorSynthParams): void {
    const p = sanitizeAnchor(params);
    this.stopAnchor();
    const freqs: number[] = [];
    const ratios = p.intervals;
    for (let i = 0; i < ratios.length; i++) for (let k = 1; k <= 4; k++) freqs.push(p.basePitchHz * ratios[i] * k);
    const geo = Math.exp(ratios.reduce((s, x) => s + Math.log(x), 0) / ratios.length);
    const centre = p.basePitchHz * geo * (1 + p.brightness);
    this.anchors.push({
      p,
      t: 0,
      releaseAt: null,
      releaseLevel: 0,
      env: 0,
      phases: new Float64Array(freqs.length),
      freqs: Float64Array.from(freqs),
      amps: new Float64Array(freqs.length),
      lp1: 0,
      lp2: 0,
      hp: 0,
      lpA: lpCoef(centre * 1.5, this.sampleRate),
      hpA: lpCoef(centre * 0.6, this.sampleRate),
      done: false,
    });
    if (this.anchors.length > 3) this.anchors.splice(0, this.anchors.length - 3);
  }

  /** Release any playing anchor over its own release time. */
  stopAnchor(): void {
    for (const a of this.anchors) {
      if (a.releaseAt === null) {
        a.releaseAt = a.t;
        a.releaseLevel = a.env;
      }
    }
  }

  status(): SynthStatus {
    const out: VoiceStatus[] = [];
    this.voices.forEach((v, slot) => {
      if (v.id === null) return;
      out.push({
        slot,
        id: v.id,
        gate: v.gate.value,
        pitchHz: Math.exp(v.logF),
        targetPitchHz: this.s.tuning === 'stack' ? (Math.exp(this.bedLogRootTarget) * v.hTarget) / 24 : Math.exp(v.logFTarget),
        loudness: v.loud,
        phi: v.phi,
        octave: v.oct,
        both: v.both,
        bloomPresence: v.pres,
        fadingOut: v.gate.target === 0,
      });
    });
    const peak = this.peak;
    this.peak = 0;
    const minGain = this.minGain;
    this.minGain = 1;
    const anchorLevel = this.anchors.reduce((m, a) => Math.max(m, a.env), 0);
    return {
      timeS: this.timeS,
      voices: out,
      droppedVoiceIds: [...this.dropped],
      bed: { gate: this.bedGate.value, warmth: this.warm, steadiness: this.steady, thin: this.thin.value, rootHz: Math.exp(this.bedLogRoot) },
      heart: { activePulses: this.pulses.length, pending: this.pending.length, played: this.beatsPlayed },
      breath: { gate: this.breathGate.value, phase: this.breathPhase, enabled: this.s.breathGuide.enabled, bpm: this.s.breathGuide.bpm },
      pacer: this.pacer(),
      feedback: this.fb.status(),
      states: Object.fromEntries(STATE_KEYS.map((k, i) => [k, { presence: this.stPres[i], strength: this.stStr[i] }])) as SynthStatus['states'],
      anchor: { playing: this.anchors.length > 0, level: anchorLevel },
      peak,
      ceiling: this.ceiling,
      limiterDb: 20 * Math.log10(minGain),
      watchdog: this.watchdog,
    };
  }

  /**
   * Render `count` samples into `left` (and `right`, if given) starting at `offset`.
   * Overwrites the buffers.
   */
  render(left: Float32Array, right?: Float32Array | null, offset = 0, count = left.length - offset): void {
    const sr = this.sampleRate;
    const s = this.s;
    const inv = 1 / sr;
    const end = offset + count;

    // Watchdog: with no control update for watchdogS, every measured layer fades.
    if (!this.watchdog && this.n - this.lastControlN > s.watchdogS * sr) {
      this.watchdog = true;
      this.applyControl({
        voices: this.lastControl.voices.map((v) => ({ ...v, on: false })),
        bed: { on: false, warmth: 0, artifact: false },
      });
    }

    const voices = this.voices;
    const kPitch = this.kPitch;
    const kLoud = this.kLoud;
    const kGain = this.kGain;
    const tg = s.gains;
    const masterT = dbToAmp(s.masterDb);
    const bloomT = bloomGains(s);
    const ceiling = this.ceiling;
    const thr = ceiling * 0.8;
    const knee = ceiling * 0.6;
    const fb = this.fb;
    const pacerOn = s.breathGuide.enabled || fb.pacerWanted;
    this.breathGate.setLevel(pacerOn ? 1 : 0);
    const voice = s.breathGuide.voice;
    const settleN = s.rootSettleS * sr;
    const pulseLen = (this.s.tuning === 'stack' ? STACK.heart.attackS + STACK.heart.fallS : s.heartPulseS) * sr;
    const pulseAtk = (this.s.tuning === 'stack' ? STACK.heart.attackS : Math.min(VOICE_PARAMS.heartAttackS, s.heartPulseS * 0.4)) * sr;
    const hf0 = s.heartPitchHz;
    const ch = this.ch;
    const shape = this.shape;
    const sH = this.sH;
    const BP = BLOOM_PARTIALS;
    const spaceT = s.space.amount;
    const turbT = s.turbulence.amount;
    const airK = ((ch.air ?? 1) * VOICE_PARAMS.airLevel) / Math.sqrt(VOICE_PARAMS.airQ);
    const trim = Math.pow(10, (ch.trimDb ?? 0) / 20);
    const bedTrim = Math.pow(10, (ch.bedDb ?? 0) / 20);
    const heartH = VOICE_PARAMS.heartHarmonics;
    const brT = this.brTable;
    const bn = this.bloomNorm;
    const heartLv = this.heartLv;
    const stack = s.tuning === 'stack';
    const skT = builtinGains(s);
    const sN = this.sN;
    const bothLift = dbToAmp(STACK.bothLiftDb) - 1;
    const SL = STACK.levels;
    const lay = this.layers;
    const stPres = this.stPres;
    const stStr = this.stStr;
    const ss = s.stateSounds;
    const kState = this.kState;
    // A state's chosen sound is swapped only while that state's layer is silent.
    for (const k of STATE_KEYS) {
      const L = lay[k];
      if (L.id !== ss[k].sound && L.g === 0) {
        L.id = ss[k].sound;
        // Library sounds are played on the main thread (library/player.ts); here they are silence.
        L.scape = L.id === 'default' || L.id === 'none' || isLibraryId(L.id) ? null : createSoundscape(L.id, sr, (s.seed + 101 * (STATE_KEYS.indexOf(k) + 1)) >>> 0, fb.tuning);
      }
    }

    for (let i = offset; i < end; i++) {
      // ---- gains (smoothed) ----
      const g = this.g;
      g.tones += (tg.tones - g.tones) * kGain;
      g.bed += (tg.bed - g.bed) * kGain;
      g.bloom += (tg.bloom - g.bloom) * kGain;
      g.heart += (tg.heart - g.heart) * kGain;
      g.breath += (tg.breath - g.breath) * kGain;
      g.anchor += (tg.anchor - g.anchor) * kGain;
      g.master += (masterT - g.master) * kGain;
      g.bPhi += (bloomT.bPhi - g.bPhi) * kGain;
      g.bOct += (bloomT.bOct - g.bOct) * kGain;
      g.bBoth += (bloomT.bBoth - g.bBoth) * kGain;
      if (g.bPhi < SNAP && bloomT.bPhi === 0) g.bPhi = 0;
      if (g.bOct < SNAP && bloomT.bOct === 0) g.bOct = 0;
      if (g.bBoth < SNAP && bloomT.bBoth === 0) g.bBoth = 0;
      this.turb += (turbT - this.turb) * kGain;
      if (this.turb < SNAP && turbT === 0) this.turb = 0;
      this.spaceAmt += (spaceT - this.spaceAmt) * kGain;
      if (this.spaceAmt < SNAP && spaceT === 0) this.spaceAmt = 0;
      const sk = this.sk;
      sk.alpha += (skT.alpha - sk.alpha) * kGain;
      sk.theta += (skT.theta - sk.theta) * kGain;
      if (sk.alpha < SNAP && skT.alpha === 0) sk.alpha = 0;
      if (sk.theta < SNAP && skT.theta === 0) sk.theta = 0;
      // The root: the measured alpha rhythm, followed slowly. Every stack sound stands on it.
      let rootHz = 0;
      let rg = 1;
      if (stack) {
        // While the root settles (and anything sounds) the chord holds the key it started in. Once settled:
        // within the dead band it stays; a small error is closed by a drift far too slow to hear as a slide; a
        // large one by a single retune, in which everything fades out, the root jumps in silence, and everything
        // fades back in the settled key. Never a slide.
        const dr = this.bedLogRootTarget - this.bedLogRoot;
        if (dr !== 0 && !this.retuning && this.rootSettleN >= settleN) {
          if (dr > this.rootJump || dr < -this.rootJump) {
            this.retuning = true;
            this.retune.setLevel(0);
          } else if (this.rootMoving || dr > this.rootDead || dr < -this.rootDead) {
            this.bedLogRoot += dr > this.rootStep ? this.rootStep : dr < -this.rootStep ? -this.rootStep : dr;
            this.rootMoving = this.bedLogRoot !== this.bedLogRootTarget;
          }
        }
        rg = this.retune.tick();
        if (this.retuning && this.retune.pos === 0) {
          this.bedLogRoot = this.bedLogRootTarget;
          this.retuning = false;
          this.rootMoving = false;
          this.retune.setLevel(1);
        }
        rootHz = Math.exp(this.bedLogRoot);
        this.mph += (rootHz * inv) / 24;
        if (this.mph >= 2) this.mph -= 2;
        // Soundscapes, feedback layers and rewards stand on the same root.
        fb.tuning.rootHz = rootHz;
      }
      const noteP = this.noteP;
      if (stack) {
        // sin of harmonics 1..5 of the seven chord notes, each from the master phase by recurrence.
        const T = STACK.tones;
        for (let q = 0; q < 7; q++) {
          noteP[q] = 0;
          const th = TWO_PI * (((this.mph * T[q]) % 1) + NOTE_PHASE[q]);
          const c2 = 2 * Math.cos(th);
          let s0 = 0;
          let s1 = Math.sin(th);
          const o = 5 * q;
          sN[o] = s1;
          for (let k = 1; k < 5; k++) {
            const s2 = c2 * s1 - s0;
            s0 = s1;
            s1 = s2;
            sN[o + k] = s2;
          }
        }
      }
      // Strongest cascade amounts among the tones, and the strongest tone presence (for the state sounds).
      let aPhi = 0;
      let aOct = 0;
      let aBoth = 0;
      let aPres = 0;

      let dry = 0;
      let send = 0;
      fb.tick();
      const mR = fb.mRhythm;

      // ---- shared noise (a fixed, seeded carrier) ----
      const w = this.noise.white();
      const pink = this.noise.pink(w);
      // The air every resonant layer is carved from: the same carrier with its rumble taken out
      // (two one-pole high-passes), so a band of air never brings a low roar with it.
      this.airLp1 += (pink - this.airLp1) * this.airHpA;
      const a1 = pink - this.airLp1;
      this.airLp2 += (a1 - this.airLp2) * this.airHpA;
      const air = a1 - this.airLp2;

      // ---- a + b(blooms): tracking tones ----
      for (let vi = 0; vi < voices.length; vi++) {
        const v = voices[vi];
        if (v.id === null) continue;
        const gate = v.gate.tick();
        // Bloom presence follows the tone's own presence and loudness, but slowly: a state sound
        // never inherits the tone's faster loudness or a flicker of its lock (rule 5).
        v.pres = follow(v.pres, gate * v.loud, this.kPres, this.floorPres);
        if (v.gate.idle && v.pres === 0) {
          // Fully faded, tone and bloom: release the slot. Nothing about it is kept.
          v.id = null;
          v.phi = 0;
          v.oct = 0;
          v.both = 0;
          continue;
        }
        const tv = 1;
        // Share of the tone on its new note while it moves between chord notes (1 when it is not moving).
        let cross = 1;
        if (stack) {
          // The tone stands on a note of the root's chord. Moving to another note is a crossfade at
          // equal power: the old note thins as the new one fills. Never a slide, never a drop to silence.
          cross = v.tune.tick();
          if (v.h !== v.hTarget && v.tune.pos === 1) {
            v.hOld = v.h;
            v.h = v.hTarget;
            v.tick = 0;
            v.tune.reset(0);
            v.tune.setLevel(1);
            cross = 0;
          }
          v.logF = this.bedLogRoot + Math.log(v.h / 24);
        } else v.logF += (v.logFTarget - v.logF) * kPitch;
        v.loud += (v.loudTarget - v.loud) * kLoud;
        v.phi = v.phiTarget > v.phi ? follow(v.phi, v.phiTarget, this.kBloomUp, this.floorUp) : follow(v.phi, v.phiTarget, this.kBloomDown, this.floorDown);
        v.oct = v.octTarget > v.oct ? follow(v.oct, v.octTarget, this.kBloomUp, this.floorUp) : follow(v.oct, v.octTarget, this.kBloomDown, this.floorDown);
        v.both = v.bothTarget > v.both ? follow(v.both, v.bothTarget, this.kBothUp, this.floorBoth) : follow(v.both, v.bothTarget, this.kBloomDown, this.floorDown);
        // Smoothness: from the vortex model's roughness when it is given, else the golden ratio bloom amount.
        v.lam = v.roughTarget < 0 ? v.phi : follow(v.lam, 1 - v.roughTarget, this.kBloomUp, this.floorUp);
        let f: number;
        if (stack) {
          f = (rootHz * v.h) / 24;
          v.phase = (this.mph * v.h) % 2;
          if (v.pres * v.phi > aPhi) aPhi = v.pres * v.phi;
          if (v.pres * v.oct > aOct) aOct = v.pres * v.oct;
          if (v.pres * v.both > aBoth) aBoth = v.pres * v.both;
          if (v.pres > aPres) aPres = v.pres;
        } else {
          f = Math.exp(v.logF);
          v.phase += f * inv;
          if (v.phase >= 2) v.phase -= 2;
        }
        if (v.tick-- <= 0) {
          // Control rate: the character's harmonic levels at the pitch now. The pitch moves slowly
          // (pitchTauS), so each refresh is a tiny step.
          v.tick = 31;
          toneTable(ch, f, shape, v.tt);
          laminarTable(ch, f, shape, v.lt);
          const half = 0.5 * f;
          for (let m = 1; m <= 16; m++) v.bt[m] = partialGain(ch, m * half, shape);
          v.air.set(Math.min(f, 0.4 * sr), VOICE_PARAMS.airQ, sr);
        }
        // sin(m x) for m = 1..16 of the half-frequency phase, by recurrence: one phase, so every
        // partial of the tone and of its blooms is locked to it and nothing beats.
        const th = Math.PI * v.phase;
        const c2 = 2 * Math.cos(th);
        let s0 = 0;
        let s1 = Math.sin(th);
        sH[1] = s1;
        for (let m = 2; m <= 16; m++) {
          const s2 = c2 * s1 - s0;
          s0 = s1;
          s1 = s2;
          sH[m] = s2;
        }
        const tt = v.tt;
        const tone = tt[0] * sH[2] + tt[1] * sH[4] + tt[2] * sH[6] + tt[3] * sH[8] + tt[4] * sH[10] + tt[5] * sH[12] + tt[6] * sH[14] + tt[7] * sH[16];
        const tb = g.tones * mR * LAYER_LEVELS.tone * gate * v.loud * tv;
        let voiced = tone;
        if (v.lam > 0 && this.turb > 0) {
          // Golden ratio damping: the harmonics move toward the golden-damped series as this tone's
          // alignment forms (as far as the turbulence setting allows: at 0 the voicing never changes).
          const lt = v.lt;
          const lam = lt[0] * sH[2] + lt[1] * sH[4] + lt[2] * sH[6] + lt[3] * sH[8] + lt[4] * sH[10] + lt[5] * sH[12] + lt[6] * sH[14] + lt[7] * sH[16];
          voiced += (lam - tone) * v.lam * (this.turb > 1 ? 1 : this.turb);
        }
        if (stack) {
          // The tone joins its chord note; the note is voiced once, below, for all the tones on it.
          const p = gate * v.loud * gate * v.loud;
          noteP[NOTE_SLOT[v.h]] += p * cross;
          if (cross < 1) noteP[NOTE_SLOT[v.hOld]] += p * (1 - cross);
        } else {
          const tl = tb * voiced;
          dry += tl;
          send += tl * SPACE_SENDS.tone;
        }
        if (this.turb > 0 && v.lam < 1) {
          // Turbulence: air around the tone, damped by the tone's own golden ratio alignment.
          v.air.run(air);
          const lam = 1 - v.lam;
          const al = tb * this.turb * airK * lam * Math.sqrt(lam) * v.air.bp;
          dry += al;
          send += al;
        }
        if (!stack && (v.phi > 0 || v.oct > 0 || v.both > 0)) {
          const bt = v.bt;
          let bloom = 0;
          if (v.phi > 0 && g.bPhi > 0) {
            const a = BP.phi.a;
            bloom += g.bPhi * bn.phi * v.phi * (a[0] * bt[1] * sH[1] + a[1] * bt[3] * sH[3] + a[2] * bt[5] * sH[5] + a[3] * bt[10] * sH[10]);
          }
          if (v.oct > 0 && g.bOct > 0) {
            const a = BP.octave.a;
            bloom += g.bOct * bn.octave * v.oct * (a[0] * bt[4] * sH[4] + a[1] * bt[8] * sH[8]);
          }
          if (v.both > 0 && g.bBoth > 0) {
            const a = BP.both.a;
            bloom += g.bBoth * bn.both * v.both * (a[0] * bt[6] * sH[6] + a[1] * bt[9] * sH[9] + a[2] * bt[12] * sH[12]);
          }
          const bl = g.bloom * mR * LAYER_LEVELS.bloom * v.pres * bloom;
          dry += bl;
          send += bl * SPACE_SENDS.bloom;
        }
      }

      if (stack && noteP[0] + noteP[1] + noteP[2] + noteP[3] + noteP[4] + noteP[5] + noteP[6] > 0) {
        // ---- the tones, one voice per chord note ----
        const nt = this.noteT;
        if (this.noteTick-- <= 0) {
          this.noteTick = 31;
          const T = STACK.tones;
          for (let q = 0; q < 7; q++) {
            toneTable(ch, (rootHz * T[q]) / 24, shape, this.tt8);
            const tilt = T[q] > 48 ? Math.pow(48 / T[q], STACK.toneTilt) : 1;
            for (let k = 0; k < 5; k++) nt[5 * q + k] = tilt * this.tt8[k];
          }
        }
        // The character's register: part of each tone doubled on the chord note an octave below and above it.
        const sub = ch.sub ?? 0;
        const oct = ch.oct ?? 0;
        if (sub > 0 || oct > 0) {
          // Each tone keeps its power: it is shared between its note and the doublings its note has in the chord.
          const dp = this.noteD;
          dp.fill(0);
          for (let q = 0; q < 7; q++) {
            const p = noteP[q];
            if (p <= 0) continue;
            const below = NOTE_BELOW[q];
            const above = NOTE_ABOVE[q];
            const ws = below >= 0 ? sub * sub : 0;
            const wo = above >= 0 ? oct * oct : 0;
            const n = p / (1 + ws + wo);
            dp[q] += n;
            if (below >= 0) dp[below] += n * ws;
            if (above >= 0) dp[above] += n * wo;
          }
          for (let q = 0; q < 7; q++) noteP[q] = dp[q];
        }
        let y = 0;
        for (let q = 0; q < 7; q++) {
          if (noteP[q] <= 0) continue;
          const o = 5 * q;
          y += Math.sqrt(noteP[q]) * (nt[o] * sN[o] + nt[o + 1] * sN[o + 1] + nt[o + 2] * sN[o + 2] + nt[o + 3] * sN[o + 3] + nt[o + 4] * sN[o + 4]);
        }
        y *= g.tones * mR * LAYER_LEVELS.tone * STACK.toneLevel;
        dry += y;
        send += y * SPACE_SENDS.tone;
      }

      // The character's loudness trim for what it voices up to here: tones, air and blooms.
      dry *= trim;
      send *= trim;

      // ---- b: state bed (a resonant chord of air, tuned to the measured alpha rhythm) ----
      const bedG = this.bedGate.tick();
      const thin = this.thin.tick();
      if (bedG > 0) {
        this.warm += (this.warmTarget - this.warm) * this.kWarm;
        this.steady += (this.warmTarget - this.steady) * this.kSteady;
        if (!stack) this.bedLogRoot += (this.bedLogRootTarget - this.bedLogRoot) * this.kBedPitch;
        else if (this.bedGate.target > 0) this.rootSettleN++;
      }
      const thG = this.thetaGate.tick();
      if (thG > 0) this.theta += (this.thetaTarget - this.theta) * this.kWarm;
      if (stack) {
        // ---- the stack: one chord on the root; each state is a voice in it ----
        const pAlpha = bedG * thin * (0.55 + 0.45 * this.warm) * sk.alpha;
        const pTheta = thG * this.theta * sk.theta;
        const am = this.am;
        am.phi = follow(am.phi, aPhi, this.kPres, this.floorPres);
        am.octave = follow(am.octave, aOct, this.kPres, this.floorPres);
        am.both = follow(am.both, aBoth, this.kPres, this.floorPres);
        const pPhi = am.phi * g.bPhi;
        const pOct = am.octave * g.bOct;
        const pBoth = am.both * g.bBoth;
        if (pAlpha > 0 || pTheta > 0 || pPhi > 0 || pOct > 0 || pBoth > 0) {
          const lv = this.stLv;
          if (this.stackTick-- <= 0) {
            this.stackTick = 31;
            // Each voice: its notes, each with harmonics 1..5 under its vowel and the brightness cap,
            // levelled so the whole voice has amplitude 1 whatever the root.
            for (const key of STACK_VOICES) {
              const V = STACK[key];
              const out = lv[key];
              const w = key === 'alpha' ? this.warm : 0;
              let e = 0;
              for (let j = 0; j < V.notes.length; j++) {
                const f = (rootHz * V.notes[j]) / 24;
                const a = V.calm[j] + (V.warm[j] - V.calm[j]) * w;
                for (let k = 0; k < 5; k++) {
                  const hz = f * (k + 1);
                  const x = a * V.h[k] * stateTint(ch, k + 1, hz) * vowel(hz, V.vowelHz, V.vowelDb, 1) * brightnessCap(hz);
                  out[5 * j + k] = x;
                  e += x * x;
                }
              }
              const norm = e > 0 ? 1 / Math.sqrt(e) : 0;
              for (let q = 0; q < out.length; q++) out[q] *= norm;
            }
          }
          let y = 0;
          for (let vi = 0; vi < 5; vi++) {
            const key = STACK_VOICES[vi];
            const p = vi === 0 ? g.bed * SL.alpha * pAlpha : vi === 1 ? g.bed * SL.theta * pTheta : vi === 2 ? g.bloom * SL.phi * pPhi : vi === 3 ? g.bloom * SL.octave * pOct : g.bloom * SL.both * pBoth;
            if (p <= 0) continue;
            const notes = STACK[key].notes;
            const a = lv[key];
            let x = 0;
            for (let j = 0; j < notes.length; j++) {
              const o = 5 * NOTE_SLOT[notes[j]];
              const b = 5 * j;
              x += a[b] * sN[o] + a[b + 1] * sN[o + 1] + a[b + 2] * sN[o + 2] + a[b + 3] * sN[o + 3] + a[b + 4] * sN[o + 4];
            }
            y += p * x;
          }
          // Both cascades aligned: the whole chord rises a little.
          y *= mR * (1 + bothLift * pBoth);
          dry += y;
          // The root holds still once it has settled, so held notes can stand in the room without their level wandering.
          send += y * SPACE_SENDS.stack;
        }
      }
      // ---- state sounds the person chose (a soundscape as loud as its state is strong, or the other way round) ----
      for (let ki = 0; ki < 5; ki++) {
        const key = STATE_KEYS[ki];
        const L = lay[key];
        const set = ss[key];
        let target = 0;
        // Presence (is there a measurement) and strength (how far the state has formed), both 0..1.
        let p: number;
        let st: number;
        if (ki === 0) {
          p = bedG;
          st = bedG * this.warm;
        } else if (ki === 1) {
          p = thG;
          st = thG * this.theta;
        } else {
          p = aPres;
          st = ki === 2 ? aPhi : ki === 3 ? aOct : aBoth;
        }
        stPres[ki] = p;
        stStr[ki] = st;
        if (L.scape !== null && L.id === set.sound) target = set.level * (set.invert ? (p > st ? p - st : 0) : st);
        if (L.g !== target) {
          L.g += (target - L.g) * kState;
          if (target === 0 && L.g < 1e-5) L.g = 0;
        }
        if (L.g > 0 && L.scape !== null) {
          const yy = STACK.scapeLevel * L.g * mR * L.scape.run(L.g);
          dry += yy;
          send += yy * L.scape.send;
        }
      }
      if (bedG > 0 && (!stack || this.turb > 0)) {
        const B = ch.bed;
        if (this.bedTick-- <= 0) {
          this.bedTick = 31;
          const root = Math.exp(this.bedLogRoot);
          const qn = 1 / Math.sqrt(B.q);
          for (let j = 0; j < 6; j++) {
            const hz = Math.min(0.4 * sr, Math.max(30, root * B.ratios[j]));
            this.bedBands[j].set(hz, B.q, sr);
            // Fuller as alpha rises; the two lowest bands gain a body as it holds.
            let lv = B.calm[j] + (B.warm[j] - B.calm[j]) * this.warm;
            if (j < 2) lv *= 1 + VOICE_PARAMS.bedBody * this.steady;
            if (hz > VOICE_PARAMS.bedPresenceHz) lv *= VOICE_PARAMS.bedPresence;
            this.bedLv[j] = lv * qn * partialGain(ch, hz, shape);
          }
        }
        let y = 0;
        for (let j = 0; j < 6; j++) {
          this.bedBands[j].run(air);
          y += this.bedLv[j] * this.bedBands[j].bp;
        }
        // With stack tuning the alpha chord is the bed; the bed of air is only as loud as the air setting.
        const bd = bedTrim * g.bed * sk.alpha * (stack ? Math.min(1, this.turb) : 1) * mR * LAYER_LEVELS.bed * bedG * thin * (0.55 + 0.45 * this.warm) * y;
        dry += bd;
        send += bd * SPACE_SENDS.bed;
      }

      // ---- c: heartbeat (a soft felt drum: harmonics of the pulse pitch, the upper ones dying first) ----
      while (this.pending.length > 0 && this.pending[0].at <= this.n) {
        const b = this.pending.shift() as { at: number; level: number };
        if (this.pulses.length < (stack ? 5 : 3)) this.pulses.push({ age: 0, phase: 0, level: b.level });
        this.beatsPlayed++;
        fb.onBeat(b.level);
      }
      let hE1 = 0;
      for (let k = this.pulses.length - 1; k >= 0; k--) {
        const pu = this.pulses[k];
        if (pu.age >= pulseLen) {
          this.pulses.splice(k, 1);
          continue;
        }
        let e: number;
        if (pu.age < pulseAtk) e = 0.5 - 0.5 * Math.cos((Math.PI * pu.age) / pulseAtk);
        else {
          const c = 0.5 + 0.5 * Math.cos((Math.PI * (pu.age - pulseAtk)) / (pulseLen - pulseAtk));
          e = c * c;
        }
        if (stack) {
          // A soft pulse of the root, read from the master phase: no pitch of its own, no fall in pitch.
          if (pu.age >= pulseAtk) e = (Math.exp(FADE.fallK * (1 - (pu.age - pulseAtk) / (pulseLen - pulseAtk))) - 1) / (Math.exp(FADE.fallK) - 1);
          hE1 += pu.level * e;
          pu.age++;
          continue;
        }
        // The felt drum sits on a low fifth of the root with stack tuning (3/8 of it: 60 Hz for a 10 Hz alpha).
        const f = (stack ? 0.375 * rootHz : hf0) * (1 - 0.2 * (pu.age / pulseLen));
        pu.phase += f * inv;
        if (pu.phase >= 1) pu.phase -= 1;
        const ph = TWO_PI * pu.phase;
        const c2 = 2 * Math.cos(ph);
        let s0 = 0;
        let s1 = Math.sin(ph);
        sH[1] = s1;
        for (let m = 2; m <= 12; m++) {
          const s2 = c2 * s1 - s0;
          s0 = s1;
          s1 = s2;
          sH[m] = s2;
        }
        // e^(1 + d (h - 1)) by repeated multiplication with e^d.
        const ed = Math.pow(e, VOICE_PARAMS.heartDamp);
        let y = 0;
        let eh = e;
        let hPrev = 1;
        for (let j = 0; j < 8; j++) {
          const h = heartH[j];
          for (; hPrev < h; hPrev++) eh *= ed;
          y += heartLv[j] * eh * sH[h];
        }
        const hb = g.heart * fb.mHeartbeat * LAYER_LEVELS.heart * pu.level * this.heartNorm * y;
        dry += hb;
        send += hb * SPACE_SENDS.heart;
        pu.age++;
      }

      if (hE1 > 0) {
        const H = STACK.heart;
        const hb = g.heart * fb.mHeartbeat * H.level * hE1 * (H.h[0] * sN[0] + H.h[1] * sN[1] + H.h[2] * sN[2]);
        dry += hb;
        send += hb * SPACE_SENDS.heart;
      }

      // ---- d: breath guide (not a measurement) ----
      const brG = this.breathGate.tick();
      if (brG > 0) {
        this.breathPhase += 1 / this.breathCycleN;
        if (this.breathPhase >= 1) {
          this.breathPhase -= 1;
          this.breathCycleStartN = this.n;
          if (this.pendingTiming) {
            this.setBreathTiming(this.pendingTiming);
            this.breathPhase = 0;
          }
        }
        // The lung curve: raised cosine up (in), 1 (hold), raised cosine down (out), 0 (hold).
        const a = lungAtSeconds(this.breathTiming, this.breathPhase * cycleSeconds(this.breathTiming));
        const bl = g.breath * fb.mBreath * brG * a;
        let y = 0;
        if (voice !== 'tone') {
          // Soft air: a wide low band that opens as the lungs fill, with a quiet upper band (an "ah").
          if ((i & 31) === 0) {
            const P = VOICE_PARAMS;
            const hz = P.breathAirHz[0] + (P.breathAirHz[1] - P.breathAirHz[0]) * a;
            this.brAir.set(hz, P.breathAirQ, sr);
            this.brAir2.set(hz * P.breathAir2Ratio, P.breathAir2Q, sr);
          }
          const wind = this.brTake ? RECORDED_PARAMS.airLevel * this.brLoop.run(this.brTake, this.brTake.sr / sr) : air;
          this.brAir.run(wind);
          this.brAir2.run(wind);
          // Heard warm: the hiss above the warm band is taken out, like every other sound of air in the app.
          this.brLp.run(this.brAir.bp + VOICE_PARAMS.breathAir2Level * a * this.brAir2.bp);
          y += LAYER_LEVELS.breath * this.brLp.lp;
        }
        if (voice !== 'air') {
          // A warm low note in the sound character, with its fifth swelling in on the in-breath.
          // One phase at half the root, so the root's harmonics (even m) and the fifth (m 3, 6, 9) are locked.
          // With stack tuning the note is the root itself, read from the master phase.
          this.brTonePh += 0.5 * VOICE_PARAMS.breathToneHz * inv;
          if (this.brTonePh >= 1) this.brTonePh -= 1;
          const ph = stack ? TWO_PI * 12 * this.mph : TWO_PI * this.brTonePh;
          const c2 = 2 * Math.cos(ph);
          let s0 = 0;
          let s1 = Math.sin(ph);
          sH[1] = s1;
          for (let m = 2; m <= 16; m++) {
            const s2 = c2 * s1 - s0;
            s0 = s1;
            s1 = s2;
            sH[m] = s2;
          }
          const root = brT[0] * sH[2] + brT[1] * sH[4] + a * (brT[2] * sH[6] + brT[3] * sH[8] + brT[4] * sH[10] + brT[5] * sH[12] + brT[6] * sH[14] + brT[7] * sH[16]);
          const fifth = brT[0] * a * (0.4 * sH[3] + 0.16 * sH[6] + 0.06 * sH[9]);
          y += LAYER_LEVELS.breathTone * (root + fifth);
        }
        dry += bl * y;
        send += bl * y * SPACE_SENDS.breath;
      } else if (this.breathGate.idle && !pacerOn) {
        this.breathPhase = 0;
        this.breathCycleStartN = this.n;
        if (this.pendingTiming) this.setBreathTiming(this.pendingTiming);
      }

      // ---- e: anchors ----
      for (let k = this.anchors.length - 1; k >= 0; k--) {
        const an = this.anchors[k];
        const out = this.renderAnchor(an, pink);
        if (an.done) {
          this.anchors.splice(k, 1);
          continue;
        }
        const lvl = g.anchor * fb.mAnchor * LAYER_LEVELS.anchor * an.p.level;
        dry += lvl * out;
        send += lvl * out * an.p.space * 0.8;
      }

      // ---- headset feedback: soundscape, feedback layers, rewards, wake rise ----
      fb.renderLayers();
      dry += fb.dry;
      send += fb.send;
      // Session fade (fade-in at start, fade-out at end) over everything but the preview.
      const sg = fb.sessionGain;
      if (sg !== 1) {
        dry *= sg;
        send *= sg;
      }
      if (rg !== 1) {
        dry *= rg;
        send *= rg;
      }
      dry += fb.previewDry;
      send += fb.previewSend;

      // ---- f: space (one static late tail for every layer) ----
      this.space.run(send);
      const wet = this.spaceAmt;

      // ---- g: master, leveller, soft clip under the ceiling ----
      let l = (dry + wet * this.space.outL) * g.master;
      let r = (dry + wet * this.space.outR) * g.master;
      const pk = Math.max(Math.abs(l), Math.abs(r));
      this.env += (pk - this.env) * (pk > this.env ? this.envAtk : this.envRel);
      if (this.env < FLUSH) this.env = 0;
      if (this.env > thr) {
        const gr = thr / this.env;
        l *= gr;
        r *= gr;
        if (gr < this.minGain) this.minGain = gr;
      }
      l = softClip(l, knee, ceiling);
      r = softClip(r, knee, ceiling);
      const ap = Math.max(Math.abs(l), Math.abs(r));
      if (ap > this.peak) this.peak = ap;
      this.silentRun = ap === 0 ? this.silentRun + 1 : 0;
      left[i] = l;
      if (right) right[i] = r;
      this.n++;
    }
  }

  private renderAnchor(an: AnchorVoice, pink: number): number {
    const sr = this.sampleRate;
    const p = an.p;
    const tS = an.t / sr;
    // Envelope: raised-cosine attack, hold, raised-cosine release (from wherever it was).
    let env: number;
    if (an.releaseAt !== null) {
      const u = (an.t - an.releaseAt) / (p.releaseS * sr);
      if (u >= 1) {
        an.done = true;
        an.env = 0;
        return 0;
      }
      env = an.releaseLevel * (0.5 + 0.5 * Math.cos(Math.PI * u));
    } else if (tS < p.attackS) env = 0.5 - 0.5 * Math.cos((Math.PI * tS) / p.attackS);
    else if (tS < p.attackS + p.sustainS) env = 1;
    else {
      an.releaseAt = an.t;
      an.releaseLevel = 1;
      env = 1;
    }
    an.env = env;
    if ((an.t & 63) === 0) {
      const n = p.intervals.length;
      const tilt = 3.2 - 2.4 * p.brightness;
      for (let j = 0; j < an.freqs.length; j++) {
        const voice = Math.floor(j / 4);
        const k = (j % 4) + 1;
        const f = an.freqs[j];
        const roll = f > this.s.rolloffStartHz ? Math.pow(this.s.rolloffStartHz / f, this.rollExp) : 1;
        const motion = k > 1 ? 1 + p.motionDepth * Math.sin(TWO_PI * p.motionRateHz * tS + 1.7 * voice + 0.9 * k) : 1;
        an.amps[j] = (Math.pow(k, -tilt) * motion * roll) / (1.3 * Math.sqrt(n));
      }
    }
    let tonal = 0;
    if (p.noise < 1) {
      const inv = 1 / sr;
      for (let j = 0; j < an.freqs.length; j++) {
        let ph = an.phases[j] + an.freqs[j] * inv;
        if (ph >= 1) ph -= 1;
        an.phases[j] = ph;
        tonal += an.amps[j] * Math.sin(TWO_PI * ph);
      }
    }
    an.lp1 += (pink - an.lp1) * an.lpA;
    an.lp2 += (an.lp1 - an.lp2) * an.lpA;
    an.hp += (an.lp2 - an.hp) * an.hpA;
    const air = (an.lp2 - an.hp) * 10.8;
    an.t++;
    return env * ((1 - p.noise) * tonal + p.noise * air);
  }
}

/**
 * One-pole approach with a floor speed: moves by at least `floor` per sample toward the target
 * and lands on it exactly. Never overshoots.
 */
function follow(v: number, target: number, k: number, floor: number): number {
  const d = target - v;
  if (d === 0) return v;
  let step = d * k;
  if (Math.abs(step) < floor) step = d > 0 ? floor : -floor;
  return Math.abs(step) >= Math.abs(d) ? target : v + step;
}

function bloomGains(s: AudioSettings): { bPhi: number; bOct: number; bBoth: number } {
  const b = s.blooms;
  const k = (key: StateKey) => (s.stateSounds[key].sound === 'default' ? s.stateSounds[key].level : 0);
  return { bPhi: b.phi.on ? b.phi.level * k('phi') : 0, bOct: b.octave.on ? b.octave.level * k('octave') : 0, bBoth: b.both.on ? b.both.level * k('both') : 0 };
}

/** Level of the built-in alpha and theta voices: 0 while the person has chosen another sound for that state. */
function builtinGains(s: AudioSettings): { alpha: number; theta: number } {
  const k = (key: StateKey) => (s.stateSounds[key].sound === 'default' ? s.stateSounds[key].level : 0);
  return { alpha: k('alpha'), theta: k('theta') };
}

/** Linear below the knee, then a smooth tanh shoulder that approaches but never reaches the ceiling. */
export function softClip(x: number, knee: number, ceiling: number): number {
  const a = Math.abs(x);
  if (a <= knee) return x;
  const room = ceiling - knee;
  const y = knee + room * Math.tanh((a - knee) / room);
  // tanh rounds to 1 for very large inputs in floating point; keep strictly at or under the ceiling.
  // The small margin also survives rounding to Float32 in the output buffer.
  const c = Math.min(y, ceiling * 0.99999);
  return x < 0 ? -c : c;
}
