/**
 * Plays the library sound a person chose for each state, on the main thread with Web Audio.
 *
 * Nothing here plays on its own. A voice sounds only while its state is measured as held (the
 * core reports each state's strength in its status), rises when the state arrives, and falls away
 * when it leaves. With no state held there is silence.
 *
 * Music voices share one chord clock and one key, the key being the measured alpha root, so any
 * set of states sounding together stays in harmony.
 */
import type { JourneyFollow } from '../packages.ts';
import { type EyeSetting, type JourneySetting, SOUND_STATE_KEYS, type SoundStateKey, type StateSoundSetting } from '../settings.ts';
import { EYE_PARAMS, LIBRARY_PARAMS as P, type ChimeSound, type JourneySound, type LibrarySound, type MusicSound, type NatureSound, type ToneSound, libraryFiles, librarySound } from './catalog.ts';
import { Bed } from './beds.ts';
import { EyeScene, type EyeInput, eyeInput } from './eye.ts';
import { BEAT_PARAMS, BeatStage, type BeatStrength } from './beat-stage.ts';
import type { CycleBeat, ReinforceState, StateInput } from './beat-cycle.ts';
import { chordAt, foldPitch, seeded, transposeFor, writePhrase } from './phrases.ts';

export interface StateStrength {
  /** 0..1: is there a measurement behind this state at all. */
  presence: number;
  /** 0..1: how far the state has formed. */
  strength: number;
  /** 0..1 over the wide range a weather journey reads (alpha only); left out where the strength serves. */
  journey?: number;
}
export type LibraryStates = Partial<Record<SoundStateKey | 'session', StateStrength>>;

export interface LibraryPlayerOptions {
  /** Folder the sound files are served from, ending in a slash. */
  baseUrl: string;
  seed?: number;
  /** For tests: fetch and decode a file yourself. */
  loadBuffer?: (url: string) => Promise<AudioBuffer>;
}

export interface LibraryVoiceDebug {
  state: SoundStateKey | 'session' | 'journey' | 'preview';
  sound: string;
  held: boolean;
  level: number;
  loaded: boolean;
}

const KEYS = SOUND_STATE_KEYS;

interface Voice {
  readonly sound: LibrarySound;
  loaded: boolean;
  /** Called about ten times a second while the voice is running. */
  tick(now: number, rootHz: number, held: boolean): void;
  /** The state arrived (again). */
  arrive(now: number): void;
  /** Journeys only: how far the state has formed, 0..1. */
  depth?(now: number, d: number): void;
  shutdown(): void;
}

interface Slot {
  key: SoundStateKey | 'session' | 'journey' | 'preview';
  id: string;
  voice: Voice | null;
  out: GainNode;
  /** The plain path to the master; closed while the sound sits in the Eye of the storm circle. */
  direct: GainNode;
  /** Its place in the circle, once the scene has been switched on. */
  seat: GainNode | null;
  held: boolean;
  level: number;
  leftAt: number;
  running: boolean;
  setting: StateSoundSetting;
  /** The state itself is measured as there (whatever the sound does with that). */
  stateOn: boolean;
  /** What feeds the plain path and the scene's seat: the voice's own output, or the beat stage once there is one. */
  post: AudioNode;
  /** The Reinforce beat stage, made the first time a beat is asked of this state. */
  stage: BeatStage | null;
}

/**
 * The voice that stays when the eye opens: Harmony, else the session's own goal, else the strongest
 * state. It keeps the lead while it is held, so the music does not hand itself round.
 */
export function leadVoice<K extends string>(slots: readonly { key: K; held: boolean }[], was: K | null, strength: (k: Exclude<K, 'preview'>) => number): K | null {
  const held = slots.filter((s) => s.held);
  for (const k of ['both', 'session']) {
    const s = held.find((x) => x.key === k);
    if (s) return s.key;
  }
  if (was !== null && held.some((s) => s.key === was)) return was;
  let best: K | null = null;
  let top = -1;
  for (const s of held) {
    const v = strength(s.key as Exclude<K, 'preview'>);
    if (v > top) [best, top] = [s.key, v];
  }
  return best;
}

/** Share of its level a voice keeps at an eye this open (0..1). `thin` is what Harmony leaves it. */
export function eyeShare(open: number, leads: boolean, thin: number): number {
  return leads ? thin * (1 - (1 - P.eyeLead) * open) : Math.min(thin, 1 - (1 - P.eyeOthers) * open);
}

/**
 * How far a package's journey has come, 0..1: the followed state's own strength, or the storm's open
 * eye. Alpha brings its own wide-range value (`journey`): its sound strength is full a few dB above
 * the background, which closed eyes alone reach, and the weather would have nowhere left to go.
 */
export function journeyDepth(states: LibraryStates | null, follow: JourneyFollow, eyeOpen: number): number {
  const of = (k: SoundStateKey | 'session') => states?.[k]?.journey ?? (states?.[k]?.strength ?? 0) / P.journeyFullAt;
  const v = follow === 'strongest' ? Math.max(...P.journeyStrongest.map(of)) : of(follow);
  return Math.max(eyeOpen, Math.min(1, v));
}

export class LibraryPlayer {
  private ctx: BaseAudioContext;
  private master: GainNode;
  private room: ConvolverNode;
  private beds: { night: Bed; wake: Bed };
  private roomReturn: GainNode;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private slots: Slot[] = [];
  private preview: Slot;
  /** The package's weather journey: one voice of its own, beside the state slots. */
  private journey: Slot;
  private journeySet: JourneySetting = { sound: null, follow: null };
  private previewUntil = 0;
  private previewFrom = 0;
  private t0: number;
  private seed: number;
  private rootHz: number = P.defaultRootHz;
  private opts: LibraryPlayerOptions;
  private disposed = false;
  private eye: EyeScene | null = null;
  private eyeSet: EyeSetting = { on: false, output: 'headphones', level: 0.8, headTracking: true };
  /** The key the recordings play in: the calibrated alpha note, else the root as it stood when the first recording sounded. Never moves within a session. */
  private keyHz: number | null = null;
  private heldKeyHz: number | null = null;
  private shownEye: number | null = null;
  private eyeOpen = 0;
  private lead: Slot['key'] | null = null;
  private eyePreviewFrom = -Infinity;
  private eyePreviewUntil = -Infinity;

  constructor(ctx: BaseAudioContext, dest: AudioNode, opts: LibraryPlayerOptions) {
    this.ctx = ctx;
    this.opts = opts;
    this.seed = opts.seed ?? 1;
    this.t0 = ctx.currentTime;
    // A soft ceiling: many voices at once never push past it.
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -14;
    limit.knee.value = 10;
    limit.ratio.value = 8;
    limit.attack.value = 0.01;
    limit.release.value = 0.4;
    this.beds = { night: new Bed(ctx, limit, (f) => this.load(f)), wake: new Bed(ctx, limit, (f) => this.load(f)) };
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(limit).connect(dest);
    this.room = ctx.createConvolver();
    this.room.buffer = roomImpulse(ctx, this.seed);
    const ret = (this.roomReturn = ctx.createGain());
    ret.gain.value = P.roomLevel;
    this.room.connect(ret).connect(this.master);
    for (const key of KEYS) this.slots.push(this.makeSlot(key));
    this.slots.push(this.makeSlot('session'));
    this.preview = this.makeSlot('preview');
    this.journey = this.makeSlot('journey');
  }

  private makeSlot(key: Slot['key']): Slot {
    const out = this.ctx.createGain();
    out.gain.value = 0;
    const direct = this.ctx.createGain();
    out.connect(direct).connect(this.master);
    return { key, id: 'none', voice: null, out, post: out, direct, seat: null, held: false, level: 0, leftAt: -Infinity, running: false, setting: { sound: 'none', level: 1, invert: false }, stateOn: false, stage: null };
  }

  /** The person's choice for each state. A state's sound is swapped while that state is silent, or at once when it is not held. */
  setSounds(s: Record<SoundStateKey, StateSoundSetting>, session?: StateSoundSetting): void {
    for (const slot of this.slots) {
      if (slot.key === 'preview' || slot.key === 'journey') continue;
      if (slot.key === 'session') {
        if (session) slot.setting = session;
        continue;
      }
      slot.setting = s[slot.key];
    }
  }

  /** The package's weather journey and what carries it. */
  setJourney(j: JourneySetting): void {
    this.journeySet = j;
  }

  /** The optional Eye of the storm scene: on or off, headphones or speakers, and its level. */
  setEye(e: EyeSetting): void {
    this.eyeSet = e;
    this.eye?.setOutput(e.output);
    this.eye?.setHeadTracking(e.headTracking);
  }
  /** The person's calibrated alpha frequency, Hz (null when never calibrated). Recorded instruments and chimes are tuned to it once, not to the live rhythm. */
  setKeyAlphaHz(hz: number | null): void {
    this.keyHz = hz !== null && hz > 4 && hz < 16 ? hz * 16 : null;
  }
  /** Measured breath and head motion, for the Eye of the storm scene. */
  setBreath(phase: number | null, rsaBpm: number | null, share: number | null = null): void {
    this.eye?.setBreath(phase, rsaBpm, share);
  }
  headMotion(acc: ArrayLike<number>, gyro: ArrayLike<number>): void {
    this.eye?.headMotion(acc, gyro);
  }
  /** Hear the scene walk from storm to open eye and back (the mixer's play button). Not a measurement: used only while choosing. */
  previewEye(): void {
    if (this.disposed) return;
    this.eyePreviewFrom = this.ctx.currentTime;
    this.eyePreviewUntil = this.eyePreviewFrom + EYE_PARAMS.previewS;
  }
  stopEyePreview(): void {
    this.eyePreviewUntil = -Infinity;
  }
  eyePreviewing(): boolean {
    return this.ctx.currentTime < this.eyePreviewUntil;
  }

  /** The night's soundscape and the wake-up rise of a sleep session: which recording, and how much of it now (every fade already in it). */
  setBeds(night: { id: string | null; level: number }, wake: { id: string | null; level: number }): void {
    if (this.disposed) return;
    const now = this.ctx.currentTime;
    const file = (id: string | null) => {
      const s = id === null ? null : librarySound(id);
      return s?.category === 'nature' ? s.file : null;
    };
    this.beds.night.update(now, file(night.id), night.level);
    this.beds.wake.update(now, file(wake.id), wake.level);
  }
  bedsDebug() {
    return { night: this.beds.night.now(), wake: this.beds.wake.now() };
  }

  /** How open the eye on screen is, 0..1 (null: no storm in view). It makes the music simpler, softer and wider. */
  setShownEye(eye: number | null): void {
    this.shownEye = eye;
  }

  private driveEye(states: LibraryStates | null, live: boolean, now: number): void {
    const set = this.eyeSet;
    const sampling = now < this.eyePreviewUntil;
    if (!this.eye && (set.on || sampling)) {
      this.eye = new EyeScene({ ctx: this.ctx, out: this.master, room: this.room, load: (f) => this.load(f), seed: this.seed });
      this.eye.setOutput(set.output);
      this.eye.setHeadTracking(set.headTracking);
    }
    if (!this.eye) return;
    let input: EyeInput | null = set.on && live && states ? eyeInput(states) : null;
    if (sampling) {
      // The sample opens the eye over its first half, holds it, and lets the storm back in at the end.
      const t = (now - this.eyePreviewFrom) / EYE_PARAMS.previewS;
      const lock = t < 0.1 ? 0 : t < 0.8 ? 1 : 0;
      input = { lock, shear: 0, octave: 0, floor: 0, canopy: lock, turn: 1 };
    }
    this.eye.update(now, input, this.rootHz, sampling ? Math.max(0.4, set.level) : set.on ? set.level : 0, sampling ? null : this.shownEye);
    // The chosen state sounds take their places in the circle while the scene is on.
    this.slots.forEach((slot, i) => {
      if (set.on && !slot.seat) {
        slot.seat = this.eye!.seat(i);
        slot.seat.gain.value = 0;
        slot.post.connect(slot.seat);
      }
      slot.direct.gain.setTargetAtTime(set.on ? 0 : 1, now, 0.4);
      slot.seat?.gain.setTargetAtTime(set.on ? 1 : 0, now, 0.4);
    });
  }

  /**
   * Call on every status from the core (about ten a second). `gain` is the session's own gain
   * (fade in, fade out, sleep, output mode), 0..1, times the master level.
   */
  update(states: LibraryStates | null, rootHz: number | null, gain: number, live: boolean = states !== null): void {
    if (this.disposed) return;
    const now = this.ctx.currentTime;
    if (rootHz !== null && rootHz > 20) this.rootHz = rootHz;
    this.master.gain.setTargetAtTime(Math.max(0, gain) * P.level, now, 0.2);
    this.driveEye(states, live, now);
    // Harmony thins the rest: how far its own voice has risen (0..1, from the last tick) sets how
    // far the other voices step back, at the same pace, so the two are heard as one change.
    const summit = this.slots.find((x) => x.key === 'both');
    const summitUp = summit && summit.voice !== null && summit.setting.level > 0 ? Math.min(1, summit.level / summit.setting.level) : 0;
    const thin = 1 - (1 - P.harmonyThin) * summitUp;
    // The calm eye sounds calm: as the storm's eye opens, one voice leads and the rest step back.
    this.eyeOpen += (Math.min(1, Math.max(0, this.shownEye ?? 0)) - this.eyeOpen) * (1 - Math.exp(-0.1 / P.eyeTauS));
    this.lead = leadVoice(this.slots, this.lead, (k) => states?.[k as SoundStateKey | 'session']?.strength ?? 0);
    this.roomReturn.gain.setTargetAtTime(P.roomLevel * (1 + (P.eyeRoom - 1) * this.eyeOpen), now, 0.4);
    for (const slot of this.slots) {
      const key = slot.key as SoundStateKey | 'session';
      const set = slot.setting;
      const st = states?.[key];
      const v = st ? (set.invert ? Math.max(0, st.presence - st.strength) : st.strength) : 0;
      const raw = st ? st.strength : 0;
      slot.stateOn = slot.stateOn ? raw >= P.offAt : raw >= P.onAt;
      if (librarySound(set.sound)?.category === 'journey') {
        // A journey sounds for as long as the session is measuring: rough weather is the state being away.
        this.drive(slot, set.sound, live && states !== null ? 1 : 0, set.level, now, Math.max(this.eyeOpen, Math.min(1, v / P.journeyFullAt)));
      } else this.drive(slot, set.sound, v, set.level * eyeShare(this.eyeOpen, slot.key === this.lead, key === 'both' ? 1 : thin), now);
    }
    const j = this.journeySet;
    if (j.sound !== null || this.journey.id !== 'none') {
      const on = j.follow !== null && live && states !== null;
      this.drive(this.journey, j.sound ?? 'none', on ? 1 : 0, 1, now, on ? journeyDepth(states, j.follow!, this.eyeOpen) : 0);
    }
    if (this.preview.id !== 'none') {
      const on = now < this.previewUntil;
      // A journey sample walks from rough weather to calm, so both ends are heard.
      const walked = Math.min(1, Math.max(0, (now - this.previewFrom - 2) / (P.journeyPreviewS - 8)));
      this.drive(this.preview, this.preview.id, on ? 1 : 0, 1, now, walked);
      if (!on && !this.preview.running) this.preview.id = 'none';
    }
  }

  private drive(slot: Slot, wanted: string, value: number, level: number, now: number, depth: number = 0): void {
    // A new choice: the old sound falls away quickly, then the new one takes its place.
    let swapping = false;
    if (slot.id !== wanted) {
      if (slot.voice !== null && slot.running && slot.level > 0.003) {
        value = 0;
        swapping = true;
      } else {
        slot.voice?.shutdown();
        slot.id = wanted;
        const sound = librarySound(wanted);
        slot.voice = sound ? this.makeVoice(sound, slot) : null;
        slot.running = false;
        slot.held = false;
        slot.level = 0;
      }
    }
    const was = slot.held;
    slot.held = slot.voice !== null && (slot.held ? value >= P.offAt : value >= P.onAt);
    if (slot.voice === null) return;
    const target = slot.held ? level * (P.floorLevel + (1 - P.floorLevel) * Math.min(1, value)) : 0;
    const tau = slot.held ? P.riseTauS : swapping ? P.swapTauS : P.fallTauS;
    slot.out.gain.setTargetAtTime(target, now, tau);
    // Our own copy of the level, for the debug view and for knowing when the fall has finished.
    slot.level += (target - slot.level) * (1 - Math.exp(-0.1 / tau));
    if (slot.held && !was) {
      slot.running = true;
      slot.voice.arrive(now);
    }
    if (!slot.held && was) slot.leftAt = now;
    if (slot.running) {
      slot.voice.depth?.(now, depth);
      // Pure tones glide with the live alpha root. Recordings keep one key for the whole session:
      // moving a recording's pitch with a wandering rhythm makes it warble.
      const live = slot.voice.sound.category === 'tone';
      if (!live && slot.held) this.heldKeyHz ??= this.rootHz;
      slot.voice.tick(now, live ? this.rootHz : (this.keyHz ?? this.heldKeyHz ?? this.rootHz), slot.held);
      if (!slot.held && now - slot.leftAt > P.tailS) {
        slot.voice.shutdown();
        slot.running = false;
        slot.level = 0;
      }
    }
  }

  /**
   * Reinforce: what the cycle needs to know about a state's sound. `held` is true only while the
   * state is measured as there and its own chosen sound is sounding for it.
   */
  reinforceState(key: ReinforceState): StateInput {
    const slot = this.slots.find((s) => s.key === key);
    const sound = slot ? librarySound(slot.id) : null;
    if (!slot || !sound || slot.voice === null || !slot.voice.loaded || slot.setting.invert || slot.id !== slot.setting.sound) return { held: false, rateHz: null, swellOnly: false };
    const swellOnly = sound.category === 'nature' || sound.category === 'journey';
    return { held: slot.stateOn && slot.held && slot.running, rateHz: null, swellOnly };
  }

  private addStage(slot: Slot): void {
    // Below any beat the stage passes the sound through as it is, so it can be put in while the sound plays.
    const stage = new BeatStage(this.ctx);
    slot.out.disconnect(slot.direct);
    if (slot.seat) slot.out.disconnect(slot.seat);
    slot.out.connect(stage.input);
    stage.output.connect(slot.direct);
    if (slot.seat) stage.output.connect(slot.seat);
    slot.post = stage.output;
    slot.stage = stage;
  }

  /**
   * Reinforce: lay this beat into its state's sound now (about ten times a second), or none.
   * `listen` (Reinforce is switched on) puts a stage on every sounding state that could carry a beat,
   * so the stage knows the sound before it is asked to move part of it.
   */
  setBeat(beat: CycleBeat | null, listen: readonly ReinforceState[] = []): void {
    if (this.disposed) return;
    const now = this.ctx.currentTime;
    for (const slot of this.slots) {
      const mine = beat !== null && slot.key === beat.state;
      const wanted = mine || (slot.running && (listen as readonly string[]).includes(slot.key));
      if (wanted && slot.stage === null) this.addStage(slot);
      if (slot.stage && slot.running && slot.level > 0.01) slot.stage.listen(now);
      if (!mine) {
        if (slot.voice instanceof ToneVoice) slot.voice.setDirectBeat(now, null);
        slot.stage?.drive(now, null);
        continue;
      }
      if (beat.method === 'binaural' && slot.voice instanceof ToneVoice) {
        // Pure tones use exact stereo carrier separation (L = f + peakHz, R = f) with zero Hilbert ripple.
        slot.stage?.drive(now, null);
        slot.voice.setDirectBeat(now, { rateHz: beat.rateHz, strength: beat.strength, env: beat.env });
        continue;
      }
      if (slot.voice instanceof ToneVoice) slot.voice.setDirectBeat(now, null);
      if (slot.stage === null) continue;
      const sound = librarySound(slot.id);
      const toneHz = sound?.category === 'tone' ? (sound.fixedHz ?? this.rootHz * 2) * Math.min(...sound.partials.map(([m]) => m)) : undefined;
      slot.stage.drive(now, { method: beat.method, rateHz: beat.rateHz, strength: beat.strength, env: beat.env, toneHz });
    }
  }

  /** Hear a sound for a few seconds (the picker's play button). Not a measurement: used only while choosing. */
  previewSound(id: string, seconds?: number): void {
    const sound = librarySound(id);
    if (!sound || this.disposed) return;
    seconds ??= sound.category === 'journey' ? P.journeyPreviewS : P.previewS;
    if (this.preview.id !== id) {
      this.preview.voice?.shutdown();
      this.preview.id = id;
      this.preview.voice = this.makeVoice(sound, this.preview);
      this.preview.running = false;
      this.preview.held = false;
      this.preview.level = 0;
    }
    this.previewFrom = this.ctx.currentTime;
    this.previewUntil = this.previewFrom + seconds;
  }
  stopPreview(): void {
    this.previewUntil = 0;
  }
  previewing(): string | null {
    return this.preview.id !== 'none' && this.ctx.currentTime < this.previewUntil ? this.preview.id : null;
  }

  /** The key the recordings are playing in, Hz (null before any has sounded and with no calibration). */
  recordingKeyHz(): number | null {
    return this.keyHz ?? this.heldKeyHz;
  }
  eyeDebug(): ReturnType<EyeScene['debug']> | null {
    return this.eye?.debug() ?? null;
  }

  debug(): LibraryVoiceDebug[] {
    return [...this.slots, this.journey, this.preview]
      .filter((s) => s.voice !== null)
      .map((s) => ({ state: s.key, sound: s.id, held: s.held, level: s.level, loaded: s.voice!.loaded }));
  }

  dispose(): void {
    this.disposed = true;
    for (const s of [...this.slots, this.journey, this.preview]) {
      s.voice?.shutdown();
      s.stage?.dispose();
    }
    this.eye?.dispose();
    this.beds.night.stop();
    this.beds.wake.stop();
    try {
      this.master.disconnect();
    } catch {
      // already gone with its context
    }
  }

  // ---- loading ----

  private load(file: string): Promise<AudioBuffer | null> {
    let p = this.buffers.get(file);
    if (!p) {
      const url = this.opts.baseUrl + file;
      const get = this.opts.loadBuffer ?? (async (u: string) => this.ctx.decodeAudioData(await (await fetch(u)).arrayBuffer()));
      p = get(url).catch(() => null);
      this.buffers.set(file, p);
    }
    return p;
  }

  /** Read and decode a recording without keeping it, for a caller that cuts its own notes from it. */
  read(file: string): Promise<AudioBuffer | null> {
    const get = this.opts.loadBuffer ?? (async (u: string) => this.ctx.decodeAudioData(await (await fetch(u)).arrayBuffer()));
    return get(this.opts.baseUrl + file).catch(() => null);
  }

  private makeVoice(sound: LibrarySound, slot: Slot): Voice {
    const wet = this.ctx.createGain();
    slot.out.connect(wet);
    wet.connect(this.room);
    const index = this.slots.indexOf(slot);
    const env: VoiceEnv = { ctx: this.ctx, out: slot.out, wet, load: (f) => this.load(f), seed: this.seed + 1009 * (index + 2), clock: () => this.ctx.currentTime - this.t0, chordSeed: this.seed };
    let v: Voice;
    if (sound.category === 'music') v = new MusicVoice(sound, env);
    else if (sound.category === 'tone') v = new ToneVoice(sound, env);
    else if (sound.category === 'chime') v = new ChimeVoice(sound, env);
    else if (sound.category === 'journey') v = new JourneyVoice(sound, env);
    else v = new NatureVoice(sound, env);
    const shutdown = v.shutdown.bind(v);
    v.shutdown = () => {
      shutdown();
      try {
        slot.out.disconnect(wet);
        wet.disconnect();
      } catch {
        // already disconnected
      }
    };
    return v;
  }
}

interface VoiceEnv {
  ctx: BaseAudioContext;
  out: GainNode;
  wet: GainNode;
  load(file: string): Promise<AudioBuffer | null>;
  seed: number;
  clock(): number;
  chordSeed: number;
}

/** Real instruments: phrases written note by note, each note the nearest recording moved to pitch. */
class MusicVoice implements Voice {
  loaded = false;
  private bufs: (AudioBuffer | null)[] = [];
  private nextAt = 0;
  private n = 0;
  private rnd: () => number;
  private live = new Set<AudioBufferSourceNode>();
  readonly sound: MusicSound;
  private env: VoiceEnv;
  constructor(sound: MusicSound, env: VoiceEnv) {
    this.sound = sound;
    this.env = env;
    this.rnd = seeded(env.seed);
    env.wet.gain.value = sound.wet;
    void Promise.all(libraryFiles(sound).map((f) => env.load(f))).then((b) => {
      this.bufs = b;
      this.loaded = b.some((x) => x !== null);
    });
  }
  arrive(now: number): void {
    // A phrase already on its way keeps its place; otherwise the music starts with the state.
    if (this.nextAt < now) this.nextAt = now + P.leadS;
  }
  tick(now: number, rootHz: number, held: boolean): void {
    if (!held || !this.loaded) {
      if (held) this.nextAt = Math.max(this.nextAt, now + P.leadS);
      return;
    }
    while (this.nextAt - now < P.leadS + 0.15) {
      const start = Math.max(this.nextAt, now + 0.05);
      const s = this.sound;
      const chord = chordAt(this.env.clock() + (start - now), P.chordS, this.env.chordSeed);
      const ph = writePhrase(s.pattern, s.params, chord, this.n++, this.rnd);
      const tr = transposeFor(rootHz, P.tonicHz);
      for (const ev of ph.notes) this.play(start + ev.t, ev.midi + s.shift + tr, ev);
      this.nextAt = start + ph.lengthS;
    }
  }
  private play(at: number, pitch: number, ev: { gain: number; pan: number; dur?: number; att?: number; rel?: number }): void {
    const s = this.sound;
    const p = foldPitch(pitch, s.lo, s.hi);
    let best = 0;
    for (let i = 1; i < s.keys.length; i++) if (Math.abs(s.keys[i] - p) < Math.abs(s.keys[best] - p)) best = i;
    const buf = this.bufs[best];
    if (!buf) return;
    const { ctx } = this.env;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const rate = Math.pow(2, (p - s.keys[best]) / 12);
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    const level = ev.gain * s.gain;
    let stopAt: number | null = null;
    if (s.kind === 'sustain') {
      const att = ev.att ?? 1.2;
      const rel = ev.rel ?? 2;
      const dur = Math.max(att, Math.min(ev.dur ?? 4, buf.duration / rate - rel - 0.3));
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(level * 0.35, at + att * 0.5);
      g.gain.linearRampToValueAtTime(level, at + att);
      g.gain.setValueAtTime(level, at + dur);
      g.gain.linearRampToValueAtTime(level * 0.3, at + dur + rel * 0.5);
      g.gain.linearRampToValueAtTime(0, at + dur + rel);
      stopAt = at + dur + rel + 0.05;
    } else {
      g.gain.value = level;
    }
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, ev.pan));
    src.connect(g).connect(pan).connect(this.env.out);
    this.live.add(src);
    src.onended = () => {
      this.live.delete(src);
      pan.disconnect();
    };
    src.start(at);
    if (stopAt !== null) src.stop(stopAt);
  }
  shutdown(): void {
    for (const s of this.live) {
      try {
        s.stop();
      } catch {
        // not started yet
      }
    }
    this.live.clear();
    this.nextAt = 0;
  }
}

/** Pure tones on the alpha note (or a fixed pitch). Supports direct true-stereo binaural carrier splitting. */
class ToneVoice implements Voice {
  loaded = true;
  private osc: OscillatorNode[] = [];
  private shiftOsc: OscillatorNode[] = [];
  private rMix: GainNode | null = null;
  private lDry: GainNode | null = null;
  private lShift: GainNode | null = null;
  private merge: ChannelMergerNode | null = null;
  private lastF0 = 320;
  private beatHz = 0;
  readonly sound: ToneSound;
  private env: VoiceEnv;
  constructor(sound: ToneSound, env: VoiceEnv) {
    this.sound = sound;
    this.env = env;
    env.wet.gain.value = 0.15;
  }
  private base(rootHz: number): number {
    return this.sound.fixedHz ?? rootHz * 2;
  }
  arrive(): void {
    // tick() starts the oscillators at the current root
  }
  tick(now: number, rootHz: number): void {
    const { ctx } = this.env;
    const f0 = this.base(rootHz);
    this.lastF0 = f0;
    if (this.rMix === null) {
      const sum = Math.sqrt(this.sound.partials.reduce((a, [, lv]) => a + lv * lv, 0));
      const baseGain = P.toneLevel / sum;
      this.rMix = ctx.createGain();
      this.rMix.gain.value = baseGain;
      this.lDry = ctx.createGain();
      this.lDry.gain.value = 1;
      this.lShift = ctx.createGain();
      this.lShift.gain.value = 0;
      this.merge = ctx.createChannelMerger(2);
      // Right ear always hears unshifted partials; left ear crossfades cleanly to shifted partials during binaural beats.
      this.rMix.connect(this.merge, 0, 1);
      this.rMix.connect(this.lDry);
      this.lDry.connect(this.merge, 0, 0);
      this.lShift.connect(this.merge, 0, 0);
      this.merge.connect(this.env.out);
      for (const [mult, lv] of this.sound.partials) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f0 * mult;
        const g = ctx.createGain();
        // Higher tones are turned down a little so the ear hears them as equally soft.
        g.gain.value = lv * Math.min(1, Math.sqrt(330 / (f0 * mult)));
        o.connect(g).connect(this.rMix);
        o.start(now);
        this.osc.push(o);
      }
      return;
    }
    this.sound.partials.forEach(([mult], i) => {
      const f = f0 * mult;
      this.osc[i]?.frequency.setTargetAtTime(f, now, P.toneGlideTauS);
      this.shiftOsc[i]?.frequency.setTargetAtTime(f + this.beatHz, now, BEAT_PARAMS.tauS);
    });
  }
  setDirectBeat(now: number, beat: { rateHz: number; strength: BeatStrength; env: number } | null): void {
    if (!this.rMix || !this.lDry || !this.lShift) return;
    const tau = BEAT_PARAMS.tauS;
    if (!beat || beat.env <= 0 || !(beat.rateHz > 0)) {
      this.beatHz = 0;
      this.lDry.gain.setTargetAtTime(1, now, tau);
      this.lShift.gain.setTargetAtTime(0, now, tau);
      this.env.wet.gain.setTargetAtTime(0.15, now, tau);
      return;
    }
    const { ctx } = this.env;
    this.beatHz = beat.rateHz;
    if (this.shiftOsc.length === 0) {
      const sum = Math.sqrt(this.sound.partials.reduce((a, [, lv]) => a + lv * lv, 0));
      const baseGain = P.toneLevel / sum;
      for (const [mult, lv] of this.sound.partials) {
        const f = this.lastF0 * mult;
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f + beat.rateHz;
        const g = ctx.createGain();
        g.gain.value = baseGain * lv * Math.min(1, Math.sqrt(330 / f));
        o.connect(g).connect(this.lShift);
        o.start(now);
        this.shiftOsc.push(o);
      }
    } else {
      this.sound.partials.forEach(([mult], i) => {
        this.shiftOsc[i]?.frequency.setTargetAtTime(this.lastF0 * mult + beat.rateHz, now, tau);
      });
    }
    const depth = Math.min(1, beat.env) * BEAT_PARAMS.strength[beat.strength];
    this.lDry.gain.setTargetAtTime(1 - depth, now, tau);
    this.lShift.gain.setTargetAtTime(depth, now, tau);
    // Reduce shared reverb while direct stereo binaural is active so ear separation stays crisp.
    this.env.wet.gain.setTargetAtTime(0.15 * (1 - depth), now, tau);
  }
  shutdown(): void {
    for (const o of [...this.osc, ...this.shiftOsc]) {
      try {
        o.stop();
        o.disconnect();
      } catch {
        // already stopped
      }
    }
    this.osc = [];
    this.shiftOsc = [];
    this.rMix?.disconnect();
    this.lDry?.disconnect();
    this.lShift?.disconnect();
    this.merge?.disconnect();
    this.rMix = null;
    this.lDry = null;
    this.lShift = null;
    this.merge = null;
    this.beatHz = 0;
  }
}

/** One strike when the state arrives, and again every chimeRepeatS while it holds. */
class ChimeVoice implements Voice {
  loaded = false;
  private buf: AudioBuffer | null = null;
  private nextAt = Infinity;
  private pending = false;
  private live = new Set<AudioBufferSourceNode>();
  readonly sound: ChimeSound;
  private env: VoiceEnv;
  constructor(sound: ChimeSound, env: VoiceEnv) {
    this.sound = sound;
    this.env = env;
    env.wet.gain.value = P.chimeWet;
    void env.load(sound.file).then((b) => {
      this.buf = b;
      this.loaded = b !== null;
    });
  }
  arrive(now: number): void {
    this.nextAt = now + 0.05;
    this.pending = true;
  }
  tick(now: number, rootHz: number, held: boolean): void {
    if (!held || !this.buf || now < this.nextAt - 0.1) return;
    if (!this.pending && P.chimeRepeatS <= 0) return;
    const src = this.env.ctx.createBufferSource();
    src.buffer = this.buf;
    if (this.sound.pitched) {
      let r = rootHz / P.tonicHz;
      while (r >= Math.SQRT2) r /= 2;
      while (r < Math.SQRT1_2) r *= 2;
      src.playbackRate.value = r;
    }
    src.connect(this.env.out);
    src.start(Math.max(now + 0.02, this.nextAt));
    this.live.add(src);
    src.onended = () => this.live.delete(src);
    this.pending = false;
    this.nextAt = P.chimeRepeatS > 0 ? Math.max(now, this.nextAt) + Math.max(P.chimeRepeatS, this.sound.seconds + 2) : Infinity;
  }
  shutdown(): void {
    for (const s of this.live) {
      try {
        s.stop();
      } catch {
        // not started yet
      }
    }
    this.live.clear();
    this.nextAt = Infinity;
  }
}

/** A looped recording; the file's end is folded into its start, so the loop has no seam. */
class NatureVoice implements Voice {
  loaded = false;
  private buf: AudioBuffer | null = null;
  private src: AudioBufferSourceNode | null = null;
  readonly sound: NatureSound;
  private env: VoiceEnv;
  constructor(sound: NatureSound, env: VoiceEnv) {
    this.sound = sound;
    this.env = env;
    env.wet.gain.value = P.natureWet;
    void env.load(sound.file).then((b) => {
      this.buf = b;
      this.loaded = b !== null;
    });
  }
  arrive(): void {
    // tick() starts the loop once the file is in
  }
  tick(now: number): void {
    if (this.src !== null || !this.buf) return;
    const src = this.env.ctx.createBufferSource();
    src.buffer = this.buf;
    src.loop = true;
    src.connect(this.env.out);
    src.start(now);
    this.src = src;
  }
  shutdown(): void {
    try {
      this.src?.stop();
      this.src?.disconnect();
    } catch {
      // already stopped
    }
    this.src = null;
  }
}

/**
 * Weather that follows a state. Three looped recordings, each behind its own gain: `away` is loudest
 * at depth 0, `near` around `journeyNearAt`, `home` at depth 1. Depth is the state's measured
 * strength, so the weather moves only when the measurement moves.
 */
export function journeyMix(d: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, d));
  const n = P.journeyNearAt;
  // Equal-power crossings: away to near over 0..n, near to home over n..1.
  if (x <= n) {
    const a = (x / n) * (Math.PI / 2);
    return [Math.cos(a), Math.sin(a), 0];
  }
  const a = ((x - n) / (1 - n)) * (Math.PI / 2);
  return [0, Math.cos(a), Math.sin(a)];
}
class JourneyVoice implements Voice {
  loaded = false;
  private bufs: (AudioBuffer | null)[] = [];
  private src: (AudioBufferSourceNode | null)[] = [null, null, null];
  private gains: GainNode[] = [];
  private d = 0;
  private started = false;
  readonly sound: JourneySound;
  private env: VoiceEnv;
  constructor(sound: JourneySound, env: VoiceEnv) {
    this.sound = sound;
    this.env = env;
    env.wet.gain.value = P.natureWet;
    void Promise.all(libraryFiles(sound).map((f) => env.load(f))).then((b) => {
      this.bufs = b;
      this.loaded = b.every((x) => x !== null);
    });
  }
  arrive(): void {
    // tick() starts the loops once the files are in
  }
  depth(now: number, d: number): void {
    // Our own slow copy of the depth (called about ten times a second): the sky clears at one pace and
    // closes in at a slower one, so a brief dip in the state does not bring the storm lurching back.
    const tau = d >= this.d ? P.journeyTauS : P.journeyBackTauS;
    this.d += (d - this.d) * (1 - Math.exp(-0.1 / tau));
    if (!this.started) return;
    const m = journeyMix(this.d);
    for (let i = 0; i < 3; i++) this.gains[i].gain.setTargetAtTime(m[i] * this.sound.mix[i], now, 0.3);
  }
  tick(now: number): void {
    if (this.started || !this.loaded) return;
    const m = journeyMix(this.d);
    for (let i = 0; i < 3; i++) {
      const src = this.env.ctx.createBufferSource();
      src.buffer = this.bufs[i];
      src.loop = true;
      const g = this.env.ctx.createGain();
      g.gain.value = m[i] * this.sound.mix[i];
      src.connect(g).connect(this.env.out);
      src.start(now);
      this.src[i] = src;
      this.gains[i] = g;
    }
    this.started = true;
  }
  shutdown(): void {
    for (let i = 0; i < 3; i++) {
      try {
        this.src[i]?.stop();
        this.src[i]?.disconnect();
        this.gains[i]?.disconnect();
      } catch {
        // already stopped
      }
      this.src[i] = null;
    }
    this.gains = [];
    this.started = false;
  }
}

/** A plain warm room: seeded noise that dies away, with the top and the rumble taken off. */
function roomImpulse(ctx: BaseAudioContext, seed: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.floor(P.roomS * sr);
  const buf = ctx.createBuffer(2, n, sr);
  const k = 1 - Math.exp((-2 * Math.PI * P.roomCutHz) / sr);
  const kh = 1 - Math.exp((-2 * Math.PI * 180) / sr);
  for (let c = 0; c < 2; c++) {
    const rnd = seeded(seed * 31 + c + 1);
    const d = buf.getChannelData(c);
    let lp = 0;
    let lp2 = 0;
    let low = 0;
    let e = 0;
    for (let i = 0; i < n; i++) {
      const x = i < 0.004 * sr ? 0 : (rnd() * 2 - 1) * Math.exp((-6.9 * i) / n);
      lp += (x - lp) * k;
      lp2 += (lp - lp2) * k;
      low += (lp2 - low) * kh;
      d[i] = lp2 - low;
      e += d[i] * d[i];
    }
    const norm = 1 / Math.sqrt(e || 1);
    for (let i = 0; i < n; i++) d[i] *= norm;
  }
  return buf;
}
