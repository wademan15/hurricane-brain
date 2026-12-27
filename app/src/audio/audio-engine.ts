/**
 * Main-thread audio engine. Owns the AudioContext and the worklet node, runs the frame binder,
 * and keeps the debug snapshot for the tap-to-inspect UI.
 *
 *   const audio = new AudioEngine();
 *   button.onclick = () => audio.start();       // must be called from a user gesture
 *   engineWorker.onFrames = (fs) => fs.forEach((f) => audio.handleFrame(f));
 *   audio.setBaseline({ alphaAboveBgDbMean: 3.1 });
 *   audio.getDebug();                           // every sounding voice and the field driving it
 *
 * The worklet module is bundled by Vite through the `?worker&url` suffix (see README, "Worklet
 * loading"), so the worklet can
import the shared core.
 */

import type { CascadeFrame, Frame, LinkFrame, SlowFrame, StimulusRecord } from '../engine/frames.ts';
import type { AnchorSynthParams } from './anchors.ts';
import { BIO_STALE_S, bloodStrength, flowStrength, linkStrength, syncStrength } from './bio-states.ts';
import { type AudioBaseline, type BindingTrace, FrameBinder } from './bindings.ts';
import { type PacerState, breathTiming, pacerAt } from './breath-pacer.ts';
import { FeedbackBinder, type FeedbackTrace } from './feedback-binder.ts';
import type { FeedbackInputs } from './feedback-types.ts';
import { bedRecording } from './library/beds.ts';
import { LIBRARY_PARAMS } from './library/catalog.ts';
import { LibraryPlayer, type LibraryVoiceDebug } from './library/player.ts';
import { type RecordedVoice, loadRecorded, voicesFor } from './recorded.ts';
import { type CycleBeat, REINFORCE_STATES, ReinforceCycle, type ReinforceParams, type ReinforceState, isReinforceState, perState } from './library/beat-cycle.ts';
import { type FromWorklet, PROCESSOR_NAME, type ToWorklet, type WorkletOptions } from './messages.ts';
import { type AudioSettings, type AudioSettingsPatch, type BioStateKey, type BreathCustomTiming, type BreathPatternId, DEFAULT_AUDIO_SETTINGS, type SoundscapeId, mergeSettings } from './settings.ts';
import type { SynthControl, SynthStatus, VoiceStatus } from './synth-core.ts';
import { setWebCharacter } from './web-voice.ts';
import workletUrl from './worklet.ts?worker&url';

export interface SoundingVoice {
  element: BindingTrace['element'];
  trackId?: number;
  /** Current level 0..1 of this element's presence (from the worklet). */
  level: number;
  /** For tones: the pitch now sounding and its target, Hz. */
  pitchHz?: number;
  targetPitchHz?: number;
  fields: BindingTrace['fields'];
  mapping: string;
  smoothing: string;
  why: BindingTrace['why'];
}

export interface AudioDebug {
  running: boolean;
  sampleRate: number | null;
  /** Context output latency (base + output), seconds. Bluetooth adds more that the browser may not report. */
  outputLatencyS: number | null;
  /** Session clock to audio clock offset in use for heartbeats, seconds. */
  clockOffsetS: number | null;
  droppedLateBeats: number;
  /** Everything currently audible or fading, with the field behind it. */
  sounding: SoundingVoice[];
  /** Every binding, sounding or not, with the reason when not. */
  bindings: BindingTrace[];
  status: SynthStatus | null;
  settings: AudioSettings;
  /** Every headset feedback layer and the input behind it (or why it is silent). */
  feedback: FeedbackTrace[];
  /** Reward and recovery events not played because they were stale (older than feedback.eventMaxAgeS). */
  skippedEvents: number;
  /** Library voices (recorded instruments, tones, chimes, nature) and whether their state is held. */
  library: LibraryVoiceDebug[];
  /** The Reinforce beat (spec 16): where its cycle stands, and the beat playing now, if any. */
  reinforce: { phase: 'idle' | 'on' | 'rest'; beat: CycleBeat | null };
  /** The Eye of the storm scene, once it has been switched on. */
  eye: { running: boolean; loaded: boolean; calm: number; octave: number; breath: number; headYaw: number } | null;
  /** The key the recorded instruments are locked to, Hz. */
  recordingKeyHz: number | null;
  /** The recorded soundscape and wake-up rise of a sleep session. */
  beds: ReturnType<LibraryPlayer['bedsDebug']> | null;
}

export interface AudioSoundStatus {
  ctxState: AudioContextState | 'none';
  loading: boolean;
  playing: string[];
  error: string | null;
}

export interface AudioEngineOptions {
  settings?: AudioSettingsPatch;
  /** For tests: supply a context factory. */
  createContext?: () => AudioContext;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private binder: FrameBinder;
  private feedbackBinder: FeedbackBinder;
  private pacerListeners = new Set<(p: PacerState) => void>();
  private settings: AudioSettings;
  private status: SynthStatus | null = null;
  /** ctx.currentTime minus core time (min over status messages). */
  private coreOffset = Infinity;
  private startedAt = 0;
  private createContext: () => AudioContext;
  private starting: Promise<void> | null = null;
  private library: LibraryPlayer | null = null;
  private keyAlphaHz: number | null = null;
  /** The session's own goal (session-goal.ts) and when it was last measured; stale after feedback.watchdogS. */
  private goal: { v: number | null; at: number } = { v: null, at: -Infinity };
  private bands: NonNullable<SynthControl['bands']> | null = null;
  private shownEye: number | null = null;
  private linkFrame: LinkFrame | null = null;
  private bio: Record<BioStateKey, { v: number | null; at: number }> = {
    flow: { v: null, at: -Infinity },
    link: { v: null, at: -Infinity },
    sync: { v: null, at: -Infinity },
    blood: { v: null, at: -Infinity },
  };
  private cycle = new ReinforceCycle();
  private stimulusSink: ((rec: StimulusRecord) => void) | null = null;
  /** From the newest slow frame: its time, whether a beat touched it, and each state's own rhythm from untouched frames. */
  private slowT: number | null = null;
  private slowTagged = false;
  private cleanRate: Record<ReinforceState, number | null> = perState(() => null);
  private liveRate: Record<ReinforceState, number | null> = perState(() => null);
  private reinforcePrefer: ReinforceState | null = null;
  private reinforceNow: AudioDebug['reinforce'] = { phase: 'idle', beat: null };
  private reinforceHold = false;
  private unlockCleanup: (() => void) | null = null;
  private startError: string | null = null;

  constructor(opts: AudioEngineOptions = {}) {
    this.settings = mergeSettings(DEFAULT_AUDIO_SETTINGS, opts.settings ?? {});
    this.binder = new FrameBinder(this.settings);
    this.feedbackBinder = new FeedbackBinder(stripReadonly(this.settings));
    this.createContext = opts.createContext ?? (() => new AudioContext({ latencyHint: 'interactive' }));
  }

  get running(): boolean {
    return this.node !== null;
  }

  /** Create the context and worklet. Call from a click or key handler (autoplay policy). Idempotent. */
  /**
   * Begin a new session: forget the previous session's frames, clock mapping and beats, and let
   * its sounds fade out over their declared fades. Called by start() and stop(); a backwards jump
   * in frame time also triggers it automatically (settings.sessionJumpS).
   */
  reset(): void {
    this.closeBeat();
    this.cycle.reset();
    this.slowT = null;
    this.slowTagged = false;
    this.cleanRate = perState(() => null);
    this.liveRate = perState(() => null);
    this.binder.reset();
    this.bands = null;
    this.goal = { v: null, at: -Infinity };
    this.bio = {
      flow: { v: null, at: -Infinity },
      link: { v: null, at: -Infinity },
      sync: { v: null, at: -Infinity },
      blood: { v: null, at: -Infinity },
    };
    this.feedbackBinder.reset();
    this.post({ type: 'reset' });
  }

  /**
   * Synchronously create and resume the AudioContext inside a user tap gesture (for example,
   * tapping a Train tile before #/ready waits for headband fit and auto-starts outside a gesture).
   */
  prime(): void {
    try {
      const ctx = this.ctx ?? this.createContext();
      this.ctx = ctx;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      this.watchUnlock();
    } catch (err) {
      this.startError = err instanceof Error ? err.message : String(err);
    }
  }

  /** Attempt to resume a suspended AudioContext (call from a tap on the live sound-status banner). */
  async unlock(): Promise<boolean> {
    const ctx = this.ctx;
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      try {
        await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 1200))]);
      } catch {
        // Browser still requires another user gesture.
      }
    }
    return ctx.state === 'running';
  }

  /** Live diagnostic status for why audio is playing or silent. */
  soundState(): AudioSoundStatus {
    const ctxState: AudioContextState | 'none' = this.ctx ? this.ctx.state : 'none';
    const voices = this.library?.debug() ?? [];
    const loading = voices.some((v) => v.state !== 'preview' && v.held && !v.loaded);
    const playing = voices.filter((v) => v.state !== 'preview' && v.held && v.loaded && v.level > 0.01).map((v) => v.sound);
    return { ctxState, loading, playing, error: this.startError };
  }

  /** Retry ctx.resume() on any tap, key press, or tab return while a session is active. */
  private watchUnlock(): void {
    if (this.unlockCleanup || typeof window === 'undefined') return;
    const kick = () => {
      const ctx = this.ctx;
      if (!ctx) return;
      // Stay armed for the whole session: a screen lock, a call or a tab switch can suspend a
      // context that was running, and the next touch or return should bring the sound back.
      if (ctx.state === 'running' || ctx.state === 'closed') return;
      void ctx.resume().catch(() => {});
    };
    const onVis = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') kick();
    };
    window.addEventListener('pointerdown', kick, { passive: true });
    window.addEventListener('keydown', kick, { passive: true });
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);
    this.unlockCleanup = () => {
      window.removeEventListener('pointerdown', kick);
      window.removeEventListener('keydown', kick);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
    };
  }

  private unwatchUnlock(): void {
    this.unlockCleanup?.();
    this.unlockCleanup = null;
  }

  /**
   * Create the context and worklet. Call from a click or key handler (autoplay policy).
   * Each call begins a new session (reset()); the context is created only once.
   */
  start(opts: { fadeS?: number } = {}): Promise<void> {
    this.reset();
    if (this.node) {
      if (this.ctx && this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
      this.watchUnlock();
      this.post({ type: 'sessionStart', fadeS: opts.fadeS });
      return Promise.resolve();
    }
    if (this.starting) return this.starting;
    const p = (async () => {
      this.startError = null;
      const ctx = this.ctx ?? this.createContext();
      this.ctx = ctx;
      if (ctx.state === 'suspended') {
        // Never hang indefinitely if started outside a user gesture (e.g. #/ready auto-start on mobile Chrome):
        // race resume() briefly so worklet + library still wire up, and watchUnlock() wakes it on the next tap.
        await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 1200))]);
      }
      this.watchUnlock();
      await ctx.audioWorklet.addModule(workletUrl);
      const processorOptions: WorkletOptions = { settings: stripReadonly(this.settings), statusEveryS: 0.1 };
      const node = new AudioWorkletNode(ctx, PROCESSOR_NAME, {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions,
      });
      node.port.onmessage = (e: MessageEvent<FromWorklet>) => {
        if (e.data.type === 'status') {
          this.status = e.data.status;
          this.driveLibrary(e.data.status);
          const off = ctx.currentTime - e.data.status.timeS;
          if (off < this.coreOffset) this.coreOffset = off;
          if (this.pacerListeners.size) {
            const p = e.data.status.pacer;
            for (const l of [...this.pacerListeners]) l(p);
          }
        }
      };
      node.connect(ctx.destination);
      this.library = makeLibrary(ctx, this.settings);
      this.sentTakes.clear();
      this.sendRecorded();
      this.library?.setShownEye(this.shownEye);
      this.library?.setKeyAlphaHz(this.keyAlphaHz);
      this.startedAt = ctx.currentTime;
      this.bio = {
        flow: { v: null, at: -Infinity },
        link: { v: null, at: -Infinity },
        sync: { v: null, at: -Infinity },
        blood: { v: null, at: -Infinity },
      };
      this.node = node;
      // Session fade-in (feedback.sessionFadeInS, or opts.fadeS) from silence.
      this.post({ type: 'sessionStart', fadeS: opts.fadeS });
    })();
    p.catch((err) => {
      this.startError = err instanceof Error ? err.message : String(err);
    });
    this.starting = p;
    const clear = () => {
      this.starting = null;
    };
    p.then(clear, clear);
    return p;
  }

  /** The library voices follow the core's own account of each state, about ten times a second. */
  private driveLibrary(status: SynthStatus): void {
    const lib = this.library;
    if (!lib) return;
    const f = status.feedback;
    const open = f.outputMode === 'full' && !status.watchdog ? 1 : 0;
    const gain = open * f.sessionGain * f.sleep.gain * this.settings.feedback.mix.recordings * Math.pow(10, this.settings.masterDb / 20);
    // Delta, beta, gamma and the four cross-system channels come from live frames; freshness + watchdog close stale channels.
    const b = this.bands;
    const now = this.coreNow();
    const band = (v: number | null | undefined) => (v === null || v === undefined ? { presence: 0, strength: 0 } : { presence: 1, strength: v });
    const bioSlot = (k: BioStateKey) => {
      const e = this.bio[k];
      const age = now - e.at;
      return age >= -0.5 && age <= BIO_STALE_S ? band(e.v) : { presence: 0, strength: 0 };
    };
    const states = status.states
      ? {
          ...status.states,
          alpha: { ...status.states.alpha, journey: Math.max(0, b?.alphaDb ?? 0) / LIBRARY_PARAMS.journeyAlphaDb },
          delta: band(b?.delta),
          beta: band(b?.beta),
          gamma: band(b?.gamma),
          flow: bioSlot('flow'),
          link: bioSlot('link'),
          sync: bioSlot('sync'),
          blood: bioSlot('blood'),
          session: now - this.goal.at <= this.settings.feedback.watchdogS ? band(this.goal.v) : { presence: 0, strength: 0 },
        }
      : null;
    lib.update(states, status.bed.rootHz, gain, open === 1);
    // A sleep session's soundscape and wake-up rise are recordings; the core says how much of each.
    const fs = this.settings.feedback;
    const bed = fs.mix.bed * fs.volumes.soundscape * f.sessionGain * Math.pow(10, this.settings.masterDb / 20);
    lib.setBeds(
      { id: bed > 0 ? bedRecording(f.soundscape) : null, level: bed * f.scape.level * f.masks.scape * f.sleep.gain },
      { id: bed > 0 ? bedRecording(fs.sleep.wakeSoundscape) : null, level: bed * f.masks.wake * fs.sleep.wakeLevel * Math.pow(f.wake.level, 1.5) },
    );
    this.driveReinforce(lib, open === 1 && gain > 0 && states !== null);
  }

  /**
   * Reinforce (spec 16): the cycle decides from what was measured; the engine and the recording are
   * told of every change before the sound makes it.
   */
  private driveReinforce(lib: LibraryPlayer, live: boolean): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const rf = this.settings.reinforce;
    // A two-ear beat needs each ear to get its own channel: not on speakers, and not through the scene's placed seats.
    const twoEarsLost = this.settings.eye.output === 'speakers' || this.settings.eye.on;
    const trackLive = this.settings.reinforceTrackLive !== false;
    const activeBeat = this.reinforceNow.phase === 'on';
    const st = (k: ReinforceState) => ({
      ...lib.reinforceState(k),
      rateHz: activeBeat && trackLive ? (this.liveRate[k] ?? this.cleanRate[k]) : this.cleanRate[k],
    });
    const out = this.cycle.step({
      now: ctx.currentTime,
      frameT: this.slowT,
      tagged: this.slowTagged,
      live: live && this.stimulusSink !== null,
      settings: { ...rf, enabled: rf.enabled && !this.reinforceHold, method: rf.method === 'binaural' && twoEarsLost ? 'monaural' : rf.method },
      states: perState(st),
      prefer: this.reinforcePrefer,
      trackLive,
    });
    for (const rec of out.records) this.stimulusSink?.(rec);
    lib.setBeat(out.beat, rf.enabled ? REINFORCE_STATES : []);
    this.reinforceNow = { phase: out.phase, beat: out.beat };
  }

  /** A beat still open is closed in the engine's record before the sound goes. */
  private closeBeat(): void {
    const rec = this.cycle.close();
    if (rec) this.stimulusSink?.(rec);
    this.library?.setBeat(null);
    this.reinforceNow = { phase: 'idle', beat: null };
  }

  /**
   * Where Reinforce records go: the engine (which tags the frames a beat touches) and the session's
   * recording. Without a sink no beat ever plays.
   */
  onStimulus(sink: ((rec: StimulusRecord) => void) | null): void {
    this.stimulusSink = sink;
  }

  /** Where the Reinforce cycle stands now, and the beat being played, if any (the mixer shows it). */
  getReinforce(): AudioDebug['reinforce'] {
    return this.reinforceNow;
  }

  /** Latest confirmed measured peak rates (Hz) for each beat-capable state, for live beat readouts. */
  getLiveRates(): Record<ReinforceState, number | null> {
    return { ...this.liveRate };
  }

  /**
   * No beat while a reference is being taken (the calibration minute, a baseline block): a beat there
   * would become part of what later scores are judged against. A beat already playing fades out.
   */
  setReinforceHold(hold: boolean): void {
    this.reinforceHold = hold;
  }

  /** The state this session trains: it gets the beat before any other held state. */
  setReinforcePrefer(state: string | null): void {
    this.reinforcePrefer = isReinforceState(state) ? state : null;
  }

  /** The cycle's numbers from the engine's parameter table (spec 14). */
  setReinforceParams(p: ReinforceParams): void {
    this.cycle.setParams(p);
  }

  private noteSlow(f: SlowFrame): void {
    this.slowT = f.t;
    this.slowTagged = f.stimulus !== undefined && f.stimulus !== null;
    const good = (t: SlowFrame['tracks'][number]) => (t.state === 'confirmed' || t.state === 'fading') && !t.at_stimulus && !t.low_confidence;
    const height = (t: SlowFrame['tracks'][number]) => t.height_db.v ?? -Infinity;
    const max = this.cycle.maxRateHz;
    for (const k of REINFORCE_STATES) {
      // A band's beat follows its strongest confirmed rhythm. A cascade's follows its strongest member
      // slow enough to play: one beat at a time, and it is that member's own measured rate.
      const pool = k === 'phi' || k === 'octave' ? f.tracks.filter((t) => f.cascades[k].tracks.includes(t.id)) : f.tracks.filter((t) => t.band === k);
      const tr = pool.filter((t) => good(t) && (t.freq_integrated.v ?? t.freq.v ?? Infinity) <= max).sort((a, b) => height(b) - height(a))[0];
      const v = tr ? (tr.freq_integrated.v ?? tr.freq.v) : null;
      const hz = v !== null && Number.isFinite(v) ? v : null;
      this.liveRate[k] = hz;
      if (!this.slowTagged) this.cleanRate[k] = hz;
    }
  }

  /** Hear a library sound for a few seconds while choosing it. Needs a running engine. */
  previewLibrarySound(id: string, seconds?: number): void {
    this.library?.previewSound(id, seconds);
  }
  /** The person's calibrated alpha frequency (null when never calibrated): the key of the recorded instruments. */
  setKeyAlphaHz(hz: number | null): void {
    this.keyAlphaHz = hz;
    this.library?.setKeyAlphaHz(hz);
  }
  /** Headset motion samples (g, degrees per second), for head tracking in the Eye of the storm scene. */
  handleMotion(acc: ArrayLike<number>, gyro: ArrayLike<number>): void {
    this.library?.headMotion(acc, gyro);
  }
  /** Hear the Eye of the storm scene walk from storm to open eye. Needs a running engine. */
  previewEye(on: boolean): void {
    if (on) this.library?.previewEye();
    else this.library?.stopEyePreview();
  }
  eyePreviewing(): boolean {
    return this.library?.eyePreviewing() ?? false;
  }
  stopLibraryPreview(): void {
    this.library?.stopPreview();
  }
  /** The library sound being previewed now, if any. */
  libraryPreviewing(): string | null {
    return this.library?.previewing() ?? null;
  }

  /** Core time now, seconds. */
  private coreNow(): number {
    if (!this.ctx) return 0;
    const off = Number.isFinite(this.coreOffset) ? this.coreOffset : this.startedAt;
    return this.ctx.currentTime - off;
  }

  /**
   * The first-run tuner, played through the session's own tone voice (same harmonics, room and
   * ceiling). Two tones: a base of 261.6 Hz and base x ratio. `phi` and `octave` (0..1) are the
   * landings, which bloom as the golden ratio shimmer or the octave voicing. This is the person's
   * finger, not a measurement, and it is used only on the tuner screen; pass null to let the
   * tones fade out. Call start() first, from the gesture.
   */
  tuner(c: { ratio: number; phi: number; octave: number } | null): void {
    if (!this.node) return;
    const base = 261.6 / this.settings.pitchMultiplier;
    const voices: SynthControl['voices'] = c
      ? [
          { id: 900001, on: true, freqHz: base, heightDb: 12, phi: c.phi, octave: c.octave, both: 0 },
          { id: 900002, on: true, freqHz: base * c.ratio, heightDb: 10, phi: c.phi, octave: c.octave, both: 0 },
        ]
      : [];
    this.post({ type: 'control', control: { voices, bed: { on: false, warmth: 0, artifact: false } } });
  }

  /** How open the eye on screen is, 0..1, from the storm's own model (viz/storm/state.ts); null when none is in view. */
  setShownEye(eye: number | null): void {
    this.shownEye = eye !== null && Number.isFinite(eye) ? eye : null;
    this.library?.setShownEye(this.shownEye);
  }

  /** Feed cascade frames for the In the flow and Hemisphere sync sound channels. */
  handleCascade(c: CascadeFrame): void {
    const now = this.coreNow();
    this.bio.flow = { v: flowStrength(c), at: now };
    this.bio.sync = { v: syncStrength(c), at: now };
  }

  /** Feed brain-heart link frames for the 0.1 Hz Brain-heart link sound channel. */
  handleLink(l: LinkFrame): void {
    this.linkFrame = l;
    this.bio.link = { v: linkStrength(l), at: this.coreNow() };
  }

  /** Feed every frame from the engine, in order. Cheap; safe to call before start(). */
  handleFrame(frame: Frame): void {
    if (frame.kind === 'slow') this.noteSlow(frame);
    if (frame.kind === 'heart') {
      // The same breath the storm leans with (viz/storm/inputs.ts): the heart's own 0.1 Hz wave while the link measures it.
      const l = this.linkFrame && Math.abs(frame.t - this.linkFrame.t) <= BIO_STALE_S ? this.linkFrame : null;
      const wave = l?.mayer_cos.v ?? null;
      if (wave !== null) this.library?.setBreath(Math.acos(Math.min(1, Math.max(-1, wave))), null, l?.mayer.v ?? null);
      else this.library?.setBreath(frame.respiration?.phase.v ?? frame.breath_phase.v ?? null, frame.rsa_bpm?.v ?? null);
      this.bio.blood = { v: bloodStrength(frame), at: this.coreNow() };
    }
    const out = this.binder.handleFrame(frame, this.coreNow());
    this.bands = out.reset ? null : (out.control.bands ?? null);
    if (!this.node) return;
    if (out.reset) this.post({ type: 'reset' });
    this.post({ type: 'control', control: out.control });
    for (const b of out.beats) this.post({ type: 'beat', atS: b.atS, flagged: b.flagged });
  }

  setSettings(patch: AudioSettingsPatch): void {
    if (patch.character !== undefined) setWebCharacter(patch.character);
    this.settings = mergeSettings(this.settings, patch);
    this.binder.setSettings(patch);
    this.feedbackBinder.setSettings(patch);
    this.library?.setSounds(this.settings.stateSounds, this.settings.sessionSound);
    this.library?.setJourney(this.settings.journey);
    this.library?.setEye(this.settings.eye);
    this.post({ type: 'settings', patch });
    this.sendRecorded();
  }

  /** Recordings the worklet has, or is about to be sent. */
  private sentTakes = new Set<RecordedVoice>();

  /** Give the worklet the real recordings its short sounds can call on under these settings. */
  private sendRecorded(): void {
    const lib = this.library;
    if (!lib) return;
    const want = voicesFor(this.settings).filter((v) => !this.sentTakes.has(v));
    if (want.length === 0) return;
    for (const v of want) this.sentTakes.add(v);
    void loadRecorded(want, (f) => lib.read(f)).then((takes) => {
      // A recording that could not be read is asked for again at the next change of settings.
      for (const v of want) if (!takes[v]) this.sentTakes.delete(v);
      if (this.library === lib) this.post({ type: 'recorded', takes });
    });
  }

  /**
   * Headset feedback inputs (mind index, zone, stillness, movement, heart, breath harmony, reward
   * and recovery events, sleep). Every field is nullable; a null input fades its layer out over
   * feedback.layerFadeS. Call on every change, about once per second; if it stops for
   * feedback.watchdogS, every measured feedback layer fades. Safe before start().
   */
  setFeedback(inputs: FeedbackInputs): void {
    const control = this.feedbackBinder.handle(inputs);
    this.post({ type: 'feedback', control });
    this.goal = { v: inputs.goal ?? null, at: this.coreNow() };
  }

  /**
   * Choose the breath pattern the guide (and the pacer clock) follows. Keeps `enabled` and `bpm`
   * as they are. The new timing starts at the next cycle start, never mid-breath.
   */
  setBreathPattern(pattern: BreathPatternId, custom?: Partial<BreathCustomTiming>): void {
    this.setSettings({ breathGuide: { pattern, ...(custom ? { custom } : {}) } });
  }

  /**
   * The breath pacer as the worklet runs it, extrapolated to now from the last status (sent every
   * 100 ms). null before start(). Use `lung` (0..1) for a visual pacer and `stage` for its label.
   */
  getPacer(): PacerState | null {
    const st = this.status;
    if (!st || !this.ctx) return null;
    const p = st.pacer;
    const nowCore = this.coreNow();
    const dt = Math.max(0, nowCore - st.timeS);
    if (p.gate === 0 && !p.enabled) return { ...p, timeS: nowCore };
    const phase = p.phase + dt / p.cycleS;
    const wraps = Math.floor(phase);
    return { ...p, ...pacerAt(p.timing, phase), timeS: nowCore, cycleStartS: p.cycleStartS + wraps * p.cycleS };
  }

  /** Subscribe to pacer updates (every status message, about 10 per second). Returns an unsubscribe function. */
  onPacer(listener: (p: PacerState) => void): () => void {
    this.pacerListeners.add(listener);
    return () => this.pacerListeners.delete(listener);
  }

  /** The timing the current breath settings imply (no engine needed). */
  breathTiming() {
    return breathTiming(this.settings.breathGuide);
  }

  /** Preview a soundscape (Settings screen). Sweeps calm to active and back over `seconds` (default 10). */
  previewSoundscape(id: SoundscapeId, seconds = 10): void {
    this.post({ type: 'preview', id, seconds });
  }

  /** Fade the preview out. */
  stopPreview(): void {
    this.post({ type: 'previewStop' });
  }

  /**
   * Fade the whole session out over feedback.sessionFadeOutS. Resolves when the fade has finished.
   * Call before stop() for a long, gentle ending (stop() alone fades over about 1.5 s).
   */
  async endSession(): Promise<void> {
    if (!this.node) return;
    this.post({ type: 'sessionEnd' });
    await new Promise((r) => setTimeout(r, this.settings.feedback.sessionFadeOutS * 1000 + 100));
  }

  getSettings(): AudioSettings {
    return this.settings;
  }

  setBaseline(b: AudioBaseline | null): void {
    this.binder.setBaseline(b);
  }

  /** Play a personal anchor (or a neutral control). Fades in and out on its own envelope. */
  playAnchor(params: AnchorSynthParams): void {
    this.post({ type: 'anchor', params });
  }

  stopAnchor(): void {
    this.post({ type: 'anchorStop' });
  }

  /** Fade everything, then close the context. */
  async stop(): Promise<void> {
    this.unwatchUnlock();
    const node = this.node;
    const ctx = this.ctx;
    this.binder.reset();
    this.bands = null;
    this.goal = { v: null, at: -Infinity };
    this.bio = {
      flow: { v: null, at: -Infinity },
      link: { v: null, at: -Infinity },
      sync: { v: null, at: -Infinity },
      blood: { v: null, at: -Infinity },
    };
    this.node = null;
    this.ctx = null;
    this.status = null;
    this.coreOffset = Infinity;
    this.closeBeat();
    const lib = this.library;
    this.library = null;
    if (!node || !ctx) return;
    lib?.update(null, null, 0);
    // Gentle exit: master to silence over 1.5 s before the context closes (never a click).
    node.port.postMessage({ type: 'settings', patch: { masterDb: -60, gainTauS: 0.3 } } satisfies ToWorklet);
    await new Promise((r) => setTimeout(r, 1600));
    node.port.postMessage({ type: 'dispose' });
    lib?.dispose();
    node.disconnect();
    await ctx.close();
  }

  getDebug(): AudioDebug {
    const st = this.status;
    const traces = this.binder.traceAll();
    const sounding: SoundingVoice[] = [];
    if (st) {
      const byId = new Map<number, VoiceStatus>(st.voices.map((v) => [v.id, v]));
      for (const tr of traces) {
        if (tr.element === 'tone' && tr.trackId !== undefined) {
          const v = byId.get(tr.trackId);
          if (v && v.gate > 0) sounding.push({ ...tr, level: v.gate * v.loudness, pitchHz: v.pitchHz, targetPitchHz: v.targetPitchHz });
        } else if ((tr.element === 'bloom_phi' || tr.element === 'bloom_octave' || tr.element === 'bloom_both') && tr.trackId !== undefined) {
          const v = byId.get(tr.trackId);
          const amt = !v ? 0 : tr.element === 'bloom_phi' ? v.phi : tr.element === 'bloom_octave' ? v.octave : v.both;
          const lvl = v ? amt * v.gate : 0;
          if (lvl > 0 && tr.why !== 'muted') sounding.push({ ...tr, level: lvl });
        } else if (tr.element === 'bed' && st.bed.gate > 0) {
          sounding.push({ ...tr, level: st.bed.gate * st.bed.thin });
        } else if (tr.element === 'heart' && st.heart.activePulses > 0) {
          sounding.push({ ...tr, level: 1 });
        } else if (tr.element === 'breath_guide' && st.breath.gate > 0) {
          sounding.push({ ...tr, level: st.breath.gate });
        }
      }
      if (st.anchor.playing) {
        sounding.push({ element: 'anchor', level: st.anchor.level, fields: {}, mapping: 'personal anchor, explicitly played (not a measurement)', smoothing: 'its own attack and release', why: 'ok' }); // immersion-ok: debug trace, never shown
      }
    }
    return {
      running: this.running,
      sampleRate: this.ctx ? this.ctx.sampleRate : null,
      outputLatencyS: this.ctx ? (this.ctx.baseLatency ?? 0) + (this.ctx.outputLatency ?? 0) : null,
      clockOffsetS: this.binder.clockOffsetS,
      droppedLateBeats: this.binder.droppedLateBeats,
      sounding,
      bindings: traces,
      status: st,
      settings: this.settings,
      feedback: this.feedbackBinder.traceAll(),
      skippedEvents: this.feedbackBinder.skippedEvents,
      library: this.library?.debug() ?? [],
      reinforce: this.reinforceNow,
      eye: this.library?.eyeDebug() ?? null,
      beds: this.library?.bedsDebug() ?? null,
      recordingKeyHz: this.library?.recordingKeyHz() ?? null,
    };
  }

  private post(m: ToWorklet): void {
    this.node?.port.postMessage(m);
  }
}

function stripReadonly(s: AudioSettings): AudioSettingsPatch {
  const { pitchMultiplier: _ignored, ...rest } = s;
  return rest;
}

/** The library player, or null where the context cannot host it (a test double without Web Audio nodes). */
function makeLibrary(ctx: AudioContext, settings: AudioSettings): LibraryPlayer | null {
  try {
    if (typeof ctx.createConvolver !== 'function') return null;
    const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
    const lib = new LibraryPlayer(ctx, ctx.destination, { baseUrl: `${base}sounds/`, seed: settings.seed });
    lib.setSounds(settings.stateSounds, settings.sessionSound);
    lib.setJourney(settings.journey);
    lib.setEye(settings.eye);
    return lib;
  } catch {
    return null;
  }
}
