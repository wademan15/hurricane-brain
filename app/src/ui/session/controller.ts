/**
 * SessionController: joins the device layer, the engine, the sound, the visuals, the training
 * runner and storage. A live headset and a replayed recording take exactly the same path:
 *
 *   DeviceSource events -> (LinkRecorder) -> EngineClient pushes
 *   EngineClient frames -> FrameHub -> HurricaneView / SpectrumView / readouts
 *                                   -> AudioEngine.handleFrame
 *                                   -> training runner -> events (guidance, pacer, anchors, ratings)
 *                                   -> key-second sampler
 *   runner markers -> EngineClient.pushMarker and the recording (as NOTE records, so a replay
 *   puts them back in the same place in the sample stream)
 *
 * The controller computes no measurement. It does not smooth, hold or fill in frames.
 */
import { EegScope } from '../state/scope';
import { activeRoomNotchLines, RoomNotchBank } from '../../space/scanner';
import { createSimMuse, SCENE_FOR, type SimModel, type SimMuse, type SimScene } from '../../device/sim/simMuse';
import type { AudioEngine, AudioSoundStatus } from '../../audio';
import { sanitizeAnchor, type AnchorSynthParams } from '../../audio/anchors.ts';
import { DEFAULT_AUDIO_SETTINGS, mergeSettings } from '../../audio/settings.ts';
import { headsetFeedbackToAudioPatch } from '../../audio/settings.ts';
import {
  HeadsetLog, MUSE_SETTLE_SAMPLES, MuseDevice, PolarH10, ReplaySource, SessionClock, bluetoothAdapterAvailable, bluetoothAvailable,
  describeError, headsetLogBaseName, mergeStreams, readRecording, rememberedDevices,
  type BluetoothLike, type ConnectionState, type DeviceInput, type DeviceSource, type LinkConfig, type LinkInfo, type ParsedRecording, type StatusEvent,
} from '../../device';
import type { EngineClient } from '../../engine/client';
import type { CascadeFrame, DepthFrame, EngineConfig, Frame, LinkFrame, Marker, StimulusRecord, StreamDescription, WaveFrame } from '../../engine/frames';
import { cycleSeconds, pacerAt, sameTiming, type BreathTiming, type PacerPhase } from '../../audio/breath-pacer.ts';
import { reinforceParams } from '../../audio/library/beat-cycle.ts';
import { DepthSession, type DepthView } from '../../depth';
import type { AgeGroup, AppSettings, Journal, ProfileInfo, RecordingMeta, RecordingSessionRef, ResponseSpeed, SessionSettings, StoredSession } from '../../storage';
import { StreamOut, type StreamStatus } from '../../stream';
import type { SleepRunHooks } from '../../sleep/adapter';
import { VIZ_SMOOTHING, stormNow, subscribeStorm } from '../../viz';
import {
  createSessionRunner, getProgram, instantiateProgram, SIGNATURE_FIELD, TRAINING_PARAMS,
  type PlannedBlock, type RatingKey, type RunnerEvent, type RunnerOutput, type SessionRecord, type SessionRunner, type UserProfile,
} from '../../training';
import { CascadeLogger } from './cascadeLog';
import { CHILD_ENGINE_PARAMS } from './child';
import { CHILD_RSA_BAND } from '../../heart-training/params';
import { FrameHub } from './hub';
import type { KeyRow } from '../../storage';
import { KeyRowSampler } from './keyrows';
import { LinkRecorder } from './linkRecorder';
import { freeSessionSpec, MODE_NAMES, modeSessionSpec, newSessionId, prepareProgramSession, trainSessionSpec, type ModeRequest, type ModeSpec, type ProgramRequest, type SessionModeId, type SessionSpec, type TrainRequest } from './plan';
import type { Approach } from './approach';
import { openingNow, type Opening } from './opening';
import { TargetTracker } from './target';
import { TRAIN_STATE_BY_KEY, trainingAudioPatch } from '../train/states';
import type { SoundStateKey } from '../../audio/settings';
import { breathTimingFor, eventKindsFor, FeedbackTracker, modeAudioPatch, pacerPattern, sleepSoundscapeId } from './feedback';
import type { FeedbackInputs } from '../../audio/feedback-types';
import { sessionGoal } from '../../audio/session-goal';
import { activePackage, journeyFollow, packageAudio, packageStateSounds } from '../../audio/packages';
import { mergeHeadsetFeedback } from '../../audio/settings';
import type { SleepSoundCommand } from '../../sleep/control';
import { MindSession, mindConfigFor, sessionTypeOf, type MindEvent, type MindView, type SessionType } from '../../mind';
import { buildSessionResults, makeReflection, ResultsCollector, SpectrumAverager, type Reflection, type SessionResults } from '../../results';

export const APP_VERSION = '1.1.0';

/**
 * Alignment response speed as an engine parameter (spec 6.4 and 15): the integration time of the
 * frequency estimate. Steady is the engine default and is not passed. The engine recomputes the
 * chance level for the chosen speed.
 */
export const RESPONSE_SPEED_INTEGRATION_S: Record<ResponseSpeed, number | null> = { quicker: 15, steady: null, slower: 60 };

/** Engine parameters the settings choose (not the tolerance overrides), by name. */
export function enginePrefs(settings: Pick<AppSettings, 'responseSpeed' | 'harmonicsCount'>, ageGroup: AgeGroup | null = null): Record<string, number | boolean> {
  const out: Record<string, number | boolean> = {};
  // A child's profile starts from the engine's child preset, then the speed choice on top (spec 5.4).
  if (ageGroup === 'child') Object.assign(out, CHILD_ENGINE_PARAMS);
  // Children breathe faster, so their vagal (RSA) band sits higher (heart-training params).
  if (ageGroup === 'child') Object.assign(out, CHILD_RSA_BAND);
  const s = RESPONSE_SPEED_INTEGRATION_S[settings.responseSpeed];
  if (s !== null) out.integration_s = s;
  if (settings.harmonicsCount) out.exclude_harmonics = false;
  return out;
}
const ALPHA_FIELD = 'spectra[temporal].bands.alpha.above_bg_db';

export { MODE_NAMES } from './plan';

export interface ControllerDeps {
  createEngine: () => EngineClient;
  createAudio: () => AudioEngine;
  getSettings: () => AppSettings;
  getProfile: () => UserProfile | null;
  getProfileInfo?: () => ProfileInfo | null;
  /** The live stream out (off unless the user turned it on and entered an address). */
  createStream?: () => StreamOut;
  /** Save a recording snapshot and a session; fold a finished program session into the profile. */
  persist: {
    saveRecording: (meta: RecordingMeta, bytes: Uint8Array) => Promise<void>;
    saveSession: (s: StoredSession) => Promise<void>;
    sessionFinished: (record: SessionRecord) => Promise<void>;
    /** The journal entry for a saved session was written; fold it into the profile. */
    sessionJournal?: (sessionId: string, journal: Journal) => Promise<void>;
    /** Save the session's results record (app/src/results); may return it with the person's history added. */
    saveResults?: (r: SessionResults) => Promise<SessionResults | void>;
    /** Save the "how refreshed" reflection of a saved session's results. */
    saveReflection?: (sessionId: string, r: Reflection | null) => Promise<void>;
  };
  now?: () => Date;
  random?: () => number;
  bluetoothAvailable?: () => boolean;
  /** Web Bluetooth for the adapter check and remembered devices; defaults to navigator.bluetooth. Null: none. */
  bluetooth?: BluetoothLike | null;
  /** Test hooks for live devices. `device`: a remembered headset (skips Chrome's list). */
  museFactory?: (clock: SessionClock, device?: BluetoothDevice) => DeviceSource;
  strapFactory?: (clock: SessionClock) => DeviceSource;
  /** How long frames must be quiet before a replay is considered finished, ms. */
  replaySettleMs?: number;
  /** Minimum time between notifications to listeners, ms. */
  notifyMs?: number;
}

/** Raw device samples, as delivered (EEG in microvolts, PPG in sensor units, motion in g and deg/s). */
export type RawTap =
  | { kind: 'eeg'; link: 'live' | 'replay'; firstIndex: number; nChannels: number; samples: Float32Array; rateHz: number; channels: string[] }
  | { kind: 'ppg'; link: 'live' | 'replay'; t: number; nChannels: number; samples: Float32Array; rateHz: number }
  | { kind: 'motion'; link: 'live' | 'replay'; t: number; acc: Float32Array; gyro: Float32Array };

export interface DeviceView {
  state: ConnectionState | 'none';
  detail: string | null;
  attempt: number | null;
  retryInMs: number | null;
  name: string | null;
  battery: number | null;
  /** Firmware version from the device's version reply, when it sent one. */
  firmware?: string | null;
}

export interface SessionView {
  id: string;
  kind: 'program' | 'free';
  mode: 'live' | 'replay';
  programId: string | null;
  programName: string;
  tStart: number;
  /** Seconds since the session started, on the session clock. */
  elapsedS: number;
  output: RunnerOutput | null;
  blockTitle: string | null;
  guidance: string | null;
  tether: string | null;
  checkFit: boolean;
  pacerBpm: number | null;
  /** The breath guide running now: its timing, and when its first breath began (performance.now(), ms). */
  breathGuide: { timing: BreathTiming; startMs: number } | null;
  /** True when a block asks for a breath guide and the guide sound is off. */
  guideOffNotice: boolean;
  ratingRequest: { blockIndex: number; keys: RatingKey[] } | null;
  finished: boolean;
  completed: boolean;
  /** Calibration minute and mind index (app/src/mind). */
  mind?: MindView | null;
  /** Session type (free, program, a headset mode, sleep). */
  sessionType?: SessionType;
  /** Headset session mode and its planned length (null runs until stopped). */
  sessionMode?: SessionModeId | null;
  durationS?: number | null;
  /** The first session after the first run (guided cues on the live screen). */
  firstRun?: boolean;
  /** The program asks for its guidance to be spoken (its "Spoken guidance" choice). */
  spoken?: boolean;
  /** A training session's target state, and its measured hold (ui/session/target.ts). */
  target?: SoundStateKey | null;
  targetHeldS?: number;
  targetLongestS?: number;
  targetHolding?: boolean;
  targetMeasured?: boolean;
  /** How close to the target, and what is missing (ui/session/approach.ts). */
  targetApproach?: Approach | null;
  /** Whether this session has heard its signal, when its sound can start, and how close its goal is (ui/session/opening.ts). */
  opening?: Opening | null;
}

export interface FinishedView {
  sessionId: string;
  kind: 'program' | 'free';
  mode: 'live' | 'replay';
  programId?: string | null;
  programName: string;
  record: SessionRecord | null;
  stored: boolean;
  completed: boolean;
  /** True until a journal entry has been saved or skipped (saved sessions only). */
  journalOpen: boolean;
  journal: Journal | null;
  zone?: number | null;
  elapsedS: number;
  /** Per-second rows (for the alignment chart on the results). */
  keyRows: KeyRow[];
  /** The session's results record (saved for live sessions; computed but not saved for replays). */
  results?: SessionResults | null;
}

export interface ControllerState {
  bluetooth: boolean;
  /** True only when the browser says the Bluetooth adapter is off or missing (getAvailability() returned false). */
  bluetoothOff: boolean;
  /** Name of a headset this site was given before (navigator.bluetooth.getDevices()), offered as "Reconnect <name>". */
  rememberedMuse: string | null;
  link: null | { kind: 'live' | 'replay'; heartOnly: boolean };
  muse: DeviceView;
  strap: DeviceView;
  engine: 'none' | 'starting' | 'ready' | 'error';
  engineError: string | null;
  engineInfo: { version: string; params: Record<string, number | string | boolean> } | null;
  streams: StreamDescription | null;
  gaps: number;
  /** Session clock seconds of the latest EEG (or latest frame in a heart-only link). */
  clockS: number | null;
  session: SessionView | null;
  finished: FinishedView | null;
  replay: null | { label: string; speed: 1 | 4 | 'fast'; ended: boolean; error: string | null };
  stream: StreamStatus;
  notice: string | null;
  soundOn: boolean;
}

/** Source states that no longer hold the slot: a new connect may start. */
const DEAD_STATES = new Set<ConnectionState>(['idle', 'stopped', 'failed']);

const emptyDevice = (): DeviceView => ({ state: 'none', detail: null, attempt: null, retryInMs: null, name: null, battery: null });

/** Only if the engine never answers the end-of-feed barrier: how long without frames before a replay counts as ended. */
const REPLAY_END_FALLBACK_MS = 5000;

interface Link {
  kind: 'live' | 'replay';
  heartOnly: boolean;
  clock: SessionClock | null;
  recorder: LinkRecorder | null;
  recordingId: string;
  createdAt: string;
  streams: StreamDescription;
  seed: number;
  mainsHz: 50 | 60 | null;
  overrides: Record<string, number | boolean>;
  engine: EngineClient;
  unsubEngine: () => void;
  engineReady: boolean;
  queue: ((e: EngineClient) => void)[];
  initChain: Promise<void>;
  initGen: number;
  sources: DeviceSource[];
  offs: (() => void)[];
  eegT: number;
  eegRate: number;
  sessions: RecordingSessionRef[];
  lastSavedBytes: number;
}

/** The sound settings this session plays with: the person's package laid over their stored settings. */
function sessionAudio(s: AppSettings, a: ActiveSession | null) {
  return packageAudio(s.audio, a && !a.finishing ? journeyFollow(a.view.sessionType ?? 'free', a.spec.train?.target ?? null) : 'strongest');
}
/** What the opening line may promise about sound. */
function openingSound(audio: AppSettings['audio'] | undefined): { voiced: boolean; weather: boolean } {
  const weather = activePackage(audio).journey !== undefined;
  return { weather, voiced: weather || packageAudio(audio, null).sessionSound?.sound !== 'none' };
}

interface ActiveSession {
  spec: SessionSpec;
  id: string;
  mode: 'live' | 'replay';
  startedAtIso: string;
  tStart: number;
  runner: SessionRunner | null;
  programName: string;
  sampler: KeyRowSampler;
  cascades: CascadeLogger;
  /** The whole-session average spectrum (results/average.ts). */
  average: SpectrumAverager;
  /** A Reinforce beat played at some point in this session. */
  reinforced?: boolean;
  /** Depth readings of this session (once a second, on their own channel). */
  depth: DepthSession;
  sentMarkers: Set<string>;
  notes: { t: number; text: string }[];
  sessionSettings: SessionSettings | null;
  view: SessionView;
  lastRunnerT: number;
  tetherUntil: number;
  finishing: boolean;
  /** Calibration minute and mind index, and the per-second results samples. */
  mind?: MindSession | null;
  collector?: ResultsCollector | null;
  /** Headset feedback inputs for the sound (ui/session/feedback.ts). */
  feedback?: FeedbackTracker | null;
  /** Session clock time at which a timed mode ends, or null. */
  endAtT?: number | null;
  /** A training session's target tracker. */
  target?: TargetTracker | null;
  /** The signal this session listens to has been measured since it began. */
  heard?: boolean;
  /** A program's planned blocks, for when its sound can start. */
  blocks?: readonly PlannedBlock[] | null;
}

/** Engine calls the controller makes during a session. Written into the recording, so a replay makes them at the same place. */
export type EngineCall =
  | { op: 'calibration'; t0: number; t1: number }
  | { op: 'rest'; t0: number }
  | { op: 'baseline'; t0: number; t1: number }
  | { op: 'pacer_pattern'; pattern: [number, number, number, number] | null }
  | { op: 'optics_effort'; effort: boolean | null }
  /** A change of the Reinforce beat (spec 16.3): the engine tags the frames it touches. */
  | { op: 'stimulus'; record: StimulusRecord };

/**
 * The frame as scores, bests, baselines and training may see it (spec 16.3, rule 6). A frame the
 * Reinforce beat touched is tagged by the engine: its slow frame is withheld (to every score it is
 * a gap, like a dropped packet), and its fast frame counts as an artifact, which no reward or
 * threshold reads. Heart frames carry no brain measure and pass.
 */
export function forScoring(f: Frame): Frame | null {
  if (f.kind === 'heart' || !f.stimulus) return f;
  return f.kind === 'fast' ? { ...f, artifact: true } : null;
}

export function applyEngineCall(en: EngineClient, c: EngineCall): void {
  switch (c.op) {
    case 'calibration': en.markCalibration?.(c.t0, c.t1); break;
    case 'rest': en.beginRest?.(c.t0); break;
    case 'baseline': en.markHeartBaseline(c.t0, c.t1); break;
    case 'pacer_pattern': en.setPacerPattern?.(c.pattern); break;
    case 'optics_effort': en.setOpticsEffort?.(c.effort); break;
    case 'stimulus': en.pushStimulus?.(c.record); break;
  }
}

export class SessionController {
  readonly hub: FrameHub;
  /** The last few seconds of raw EEG per sensor (Full data view). */
  readonly scope = new EegScope();
  private readonly roomNotch = new RoomNotchBank();
  private sim: SimMuse | null = null;
  private readonly deps: ControllerDeps;
  private audio: AudioEngine | null = null;
  private listeners = new Set<() => void>();
  private notifyTimer: ReturnType<typeof setTimeout> | null = null;
  private state: ControllerState;
  private link: Link | null = null;
  private active: ActiveSession | null = null;
  private lastFrameT = -Infinity;
  private lastDataWall = 0;
  private tick: ReturnType<typeof setInterval> | null = null;
  private autosave: ReturnType<typeof setInterval> | null = null;
  private offHide: (() => void) | null = null;
  private audioActive = false;
  private stream: StreamOut | null = null;
  private streamOff: (() => void) | null = null;
  private lastReplayInput: { parsed: ParsedRecording; label: string; sessionId: string | null } | null = null;
  private finishedCtx: { runner: SessionRunner | null; stored: StoredSession; t: number } | null = null;
  private replayTimer: ReturnType<typeof setInterval> | null = null;
  private lastFrameWall = 0;
  /** A replay link whose recording has ended: its late frames are dropped so nothing is shown after the end banner. */
  private replayClosed: Link | null = null;
  private replayNotes: { tUs: number; json: Record<string, unknown> }[] = [];
  private replayWanted: string | null = null;
  /** A sleep night riding on the current free session (app/src/sleep). */
  private sleepRun: SleepRunHooks | null = null;
  /**
   * The headset log (Settings > Headset, or a long press on the first-run info button): device
   * events, commands and counts across connections, for diagnosing a first contact.
   */
  readonly headsetLog = new HeadsetLog();
  /** The raw recording of the last closed live connection, kept for "Save headset log". */
  private lastLinkBytes: Uint8Array | null = null;
  private rememberedMuseDevice: BluetoothDevice | null = null;

  constructor(deps: ControllerDeps) {
    this.deps = deps;
    this.hub = new FrameHub();
    // The calm eye sounds calm: the sound reads the eye of the storm on screen.
    subscribeStorm((s) => this.audio?.setShownEye?.(s?.eye ?? null));
    this.state = {
      bluetooth: (deps.bluetoothAvailable ?? bluetoothAvailable)(),
      bluetoothOff: false, rememberedMuse: null,
      link: null, muse: emptyDevice(), strap: emptyDevice(), engine: 'none', engineError: null, engineInfo: null,
      streams: null, gaps: 0, clockS: null, session: null, finished: null, replay: null, notice: null, soundOn: true,
      stream: { state: 'idle' },
    };
    if (this.state.bluetooth) {
      void this.checkAdapter();
      void this.findRememberedMuse();
      const bt = this.bt() as (BluetoothLike & Partial<EventTarget>) | null;
      bt?.addEventListener?.('availabilitychanged', () => void this.checkAdapter());
    }
  }

  // ---- Bluetooth adapter and remembered headset ------------------------------------------------
  private bt(): BluetoothLike | null {
    if (this.deps.bluetooth !== undefined) return this.deps.bluetooth;
    return bluetoothAvailable() ? (navigator.bluetooth as BluetoothLike) : null;
  }

  /** Ask the browser whether the adapter is on; sets `bluetoothOff`. */
  async checkAdapter(): Promise<boolean | null> {
    const available = await bluetoothAdapterAvailable(this.bt());
    this.headsetLog.setAdapterAvailable(available);
    if ((available === false) !== this.state.bluetoothOff) this.set({ bluetoothOff: available === false });
    return available;
  }

  /** Look for a headset this site was given before; sets `rememberedMuse`. */
  async findRememberedMuse(): Promise<string | null> {
    const found = (await rememberedDevices('Muse', this.bt()))[0] ?? null;
    this.rememberedMuseDevice = found;
    const name = found ? (found.name ?? 'Muse') : null;
    if (name !== this.state.rememberedMuse) this.set({ rememberedMuse: name });
    return name;
  }

  // ---- headset link info (read-only, for the UI) -----------------------------------------------
  /** Device name, battery, firmware, link state, notification counts, time to first sample, stats. */
  linkInfo = (): LinkInfo => this.headsetLog.linkInfo();
  /** Called when linkInfo() may have changed (input counts at most twice a second). */
  subscribeLinkInfo = (fn: () => void): (() => void) => this.headsetLog.subscribe(fn);

  /**
   * The headset log files: the raw recording of the current live connection from its connect
   * (or of the last closed one), and the JSON summary. Null bytes when there was no connection.
   */
  headsetLogFiles(env: { userAgent: string; platform: string }): { baseName: string; hbraw: Uint8Array | null; json: string } {
    const baseName = headsetLogBaseName(this.now().getTime());
    const live = this.link?.kind === 'live' ? this.link.recorder : null;
    const hbraw = live ? live.snapshot() : this.lastLinkBytes;
    const json = this.headsetLog.exportJson({ ...env, recordingFile: hbraw ? `${baseName}.hbraw` : null, recordingBytes: hbraw?.length ?? null });
    return { baseName, hbraw, json: JSON.stringify(json, null, 2) };
  }

  // ---- observable state ---------------------------------------------------------------------
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getState = (): ControllerState => this.state;

  private set(patch: Partial<ControllerState>): void {
    this.state = { ...this.state, ...patch };
    this.scheduleNotify();
  }
  private scheduleNotify(): void {
    if (this.notifyTimer !== null) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      for (const l of [...this.listeners]) l();
    }, this.deps.notifyMs ?? 120);
  }
  private now(): Date {
    return (this.deps.now ?? (() => new Date()))();
  }
  private rand(): number {
    return (this.deps.random ?? Math.random)();
  }
  private readonly rawListeners = new Set<(e: RawTap) => void>();
  /** Raw samples as they arrive from the devices, for the Signal screen. Returns unsubscribe. */
  subscribeRaw(fn: (e: RawTap) => void): () => void {
    this.rawListeners.add(fn);
    return () => {
      this.rawListeners.delete(fn);
    };
  }
  private tapRaw(e: RawTap): void {
    for (const fn of this.rawListeners) {
      try {
        fn(e);
      } catch (err) {
        console.error('raw listener failed', err);
      }
    }
  }

  private readonly inputListeners = new Set<(i: DeviceInput) => void>();
  /** The headset's link configuration from its latest 'connected' input (null before one). */
  private lastMuseConfig: LinkConfig | null = null;
  /**
   * Every raw decoder input (notification bytes with arrival stamp, link changes) from the live
   * devices, for the calibration recorder. Returns unsubscribe.
   */
  subscribeInput(fn: (i: DeviceInput) => void): () => void {
    this.inputListeners.add(fn);
    return () => {
      this.inputListeners.delete(fn);
    };
  }
  private tapInput(i: DeviceInput): void {
    if (i.type === 'link' && i.slot === 0 && i.state === 'connected') this.lastMuseConfig = i.config ?? null;
    for (const fn of this.inputListeners) {
      try {
        fn(i);
      } catch (err) {
        console.error('input listener failed', err);
      }
    }
  }
  /** The live headset's link configuration, or null when no headset link is open. */
  museLinkConfig(): LinkConfig | null {
    return this.link?.kind === 'live' ? this.lastMuseConfig : null;
  }
  /** Now as an arrival stamp on the live session clock (integer µs), or null without a live link. */
  arrivalNowUs(): number | null {
    const c = this.link?.kind === 'live' ? this.link.clock : null;
    return c ? c.stampUs(performance.now()) : null;
  }

  dismissNotice(): void {
    this.set({ notice: null });
  }
  dismissFinished(): void {
    this.finishedCtx = null;
    this.set({ finished: null });
  }

  // ---- links --------------------------------------------------------------------------------
  private newLink(kind: 'live' | 'replay', heartOnly: boolean, hdr?: { seed: number; mains: 50 | 60 | null; overrides: Record<string, number | boolean> }): Link {
    const settings = this.deps.getSettings();
    const clock = kind === 'live' ? new SessionClock({ eegRateHz: heartOnly ? null : 256, hostOriginMs: performance.now() }) : null;
    const seed = hdr?.seed ?? Math.floor(this.rand() * 2 ** 31);
    const mains = hdr ? hdr.mains : settings.mains === 'auto' ? null : settings.mains;
    const overrides = hdr?.overrides ?? { ...settings.engineOverrides, ...enginePrefs(settings, this.deps.getProfileInfo?.()?.ageGroup ?? null) };
    const created = this.now().toISOString();
    const engine = this.deps.createEngine();
    const link: Link = {
      kind, heartOnly, clock,
      recorder: kind === 'live'
        ? new LinkRecorder({
            clock: { eegRateHz: heartOnly ? null : 256, settleSamples: MUSE_SETTLE_SAMPLES },
            devices: [],
            meta: { seed, mains_hz: mains, engineOverrides: overrides, appVersion: APP_VERSION, heartOnly },
            createdAt: created,
          })
        : null,
      recordingId: `r_${created.replace(/[-:.TZ]/g, '').slice(0, 14)}_${Math.floor(this.rand() * 36 ** 3).toString(36)}`,
      createdAt: created,
      streams: { eeg: null, ppg: null, motion: null, chest_strap: null },
      seed, mainsHz: mains, overrides, engine,
      unsubEngine: () => {},
      engineReady: false, queue: [], initChain: Promise.resolve(), initGen: 0,
      sources: [], offs: [], eegT: 0, eegRate: 256, sessions: [], lastSavedBytes: 0,
    };
    const offFrames = engine.subscribe((f) => this.onFrame(link, f));
    const offDepth = engine.subscribeDepth?.((d) => this.onDepth(link, d)) ?? (() => {});
    const offWave = engine.subscribeWave?.((w) => this.onWave(link, w)) ?? (() => {});
    const offCascade = engine.subscribeCascade?.((c) => this.onCascade(link, c)) ?? (() => {});
    const offLink = engine.subscribeLink?.((l) => this.onLink(link, l)) ?? (() => {});
    link.unsubEngine = () => {
      offFrames();
      offDepth();
      offWave();
      offCascade();
      offLink();
    };
    this.link = link;
    this.hub.reset();
    this.replayClosed = null;
    this.lastFrameT = -Infinity;
    this.set({ link: { kind, heartOnly }, engine: 'none', engineError: null, engineInfo: null, streams: null, gaps: 0, clockS: null });
    return link;
  }

  private ensureLiveLink(heartOnly: boolean): Link {
    if (this.link && this.link.kind === 'replay') throw new Error('A replay is open. Close it first.');
    if (this.link && this.link.heartOnly !== heartOnly && !this.active) {
      this.set({ notice: 'The connection was restarted. Connect the headset first, then the chest strap.' });
      void this.disposeLink();
    } else if (this.link && this.link.heartOnly !== heartOnly) {
      throw new Error('A session is running with a different kind of connection.');
    }
    return this.link ?? this.newLink('live', heartOnly);
  }

  /** True while the connected headset is the built-in simulator. */
  get simulating(): boolean {
    return this.sim !== null;
  }

  /** The simulator's scene, or null when the headset is real. */
  get simScene(): SimScene | null {
    return this.sim?.scene ?? null;
  }
  /** The simulator's hardware model ('classic' | 'athena'), or null when not simulating. */
  get simModel(): SimModel | null {
    return this.sim?.model ?? null;
  }
  setSimScene(scene: SimScene): void {
    this.scenePicked = true;
    this.sim?.setScene(scene);
    this.set({});
  }
  /** True once the person has picked a scene: from then on training never changes it for them. */
  private scenePicked = false;
  /** Switch the running simulator between Classic Muse 2 and Muse S Athena 16-channel fNIRS. */
  async setSimModel(model: SimModel): Promise<void> {
    if (this.active) throw new Error('Stop the session before switching simulator hardware.');
    const scene = this.sim?.scene ?? 'realistic';
    await this.disposeLink();
    await this.connectMuse({ simulate: scene, simModel: model });
  }

  /**
   * Connect the headset. Call from a tap. `simulate`: the in-app simulator (true for its default
   * scene, or a scene). `remembered`: connect the headset offered as `rememberedMuse` without
   * Chrome's list; if that fails, Chrome's list opens instead.
   */
  async connectMuse(opts: { simulate?: boolean | SimScene; simModel?: SimModel; remembered?: boolean } = {}): Promise<void> {
    // A source left idle (chooser closed), stopped or failed does not block a new try.
    if (this.link?.sources.some((s) => s.kind === 'muse' && !DEAD_STATES.has(s.state))) return;
    // A new try: the last one's message no longer applies.
    this.set({ notice: null });
    const link = this.ensureLiveLink(false);
    link.sources = link.sources.filter((s) => !(s.kind === 'muse' && s.state === 'idle'));
    const clock = link.clock as SessionClock;
    if (opts.simulate) {
      this.sim?.stop();
      this.scenePicked = typeof opts.simulate === 'string';
      this.sim = createSimMuse({
        ...(typeof opts.simulate === 'string' ? { scene: opts.simulate } : {}),
        ...(opts.simModel ? { model: opts.simModel } : {}),
      });
    }
    const device = opts.remembered && !opts.simulate ? (this.rememberedMuseDevice ?? undefined) : undefined;
    const dev = opts.simulate
      ? new MuseDevice({ clock, bluetooth: this.sim!.bluetooth })
      : this.deps.museFactory ? this.deps.museFactory(clock, device) : new MuseDevice({ clock, device, ...(this.deps.bluetooth ? { bluetooth: this.deps.bluetooth } : {}) });
    this.wire(link, dev);
    try {
      await dev.start();
    } catch (e) {
      if (device) {
        // The remembered headset did not answer: fall back to Chrome's list. If the tap has
        // expired by now, Chrome refuses the list (SecurityError) and one more tap opens it.
        const name = this.state.rememberedMuse ?? 'The headset';
        this.rememberedMuseDevice = null;
        this.set({ rememberedMuse: null });
        try {
          return await this.connectMuse();
        } catch (e2) {
          if (e2 instanceof Error && e2.name === 'SecurityError') this.set({ notice: `${name} did not answer. Tap Connect headset to pick it from the list.` });
          throw e2;
        }
      }
      this.set({ notice: describeError(e) });
      void this.checkAdapter();
      throw e;
    }
  }

  async connectStrap(opts: { heartOnly?: boolean } = {}): Promise<void> {
    if (this.link?.sources.some((s) => s.kind === 'chest_strap' && !DEAD_STATES.has(s.state))) return;
    const link = this.ensureLiveLink(opts.heartOnly ?? (this.link?.heartOnly ?? false));
    const clock = link.clock as SessionClock;
    const dev = this.deps.strapFactory ? this.deps.strapFactory(clock) : new PolarH10({ clock });
    this.wire(link, dev);
    try {
      await dev.start();
    } catch (e) {
      this.set({ notice: describeError(e) });
      void this.checkAdapter();
      throw e;
    }
  }

  /** Disconnect devices and drop the connection (the recording is kept only if a session ran). */
  async disconnect(): Promise<void> {
    if (this.active) throw new Error('Stop the session first.');
    await this.disposeLink();
  }

  private wire(link: Link, src: DeviceSource): void {
    // The recorder attaches first so it sees every event before anything that might transfer a buffer.
    if (link.recorder) link.offs.push(link.recorder.attach(src));
    // The headset log writes its NOTE records (commands, status changes, errors) into the same recording.
    if (link.kind === 'live') link.offs.push(this.headsetLog.attach(src, link.recorder));
    link.sources.push(src);
    const slotKey = src.kind === 'muse' ? 'muse' : src.kind === 'chest_strap' ? 'strap' : null;
    const offs = [
      src.on('status', (s: StatusEvent) => this.onStatus(link, slotKey, src, s)),
      src.on('streams', (s) => this.onStreams(link, s)),
      src.on('eeg', (e) => {
        link.eegRate = link.eegRate || 256;
        const t = (e.firstIndex + e.nSamples) / link.eegRate;
        if (t > link.eegT) link.eegT = t;
        this.lastDataWall = performance.now();
        // Raw tap sees untouched device microvolts (Space & Field Scanner).
        this.tapRaw({ kind: 'eeg', link: link.kind, firstIndex: e.firstIndex, nChannels: e.nChannels, samples: e.samples, rateHz: link.eegRate, channels: link.streams.eeg?.channels ?? [] });
        // Optional narrowband room-hum notch bank (Q=35) captured in Space & Field Scanner.
        const notchLines = link.kind === 'live' ? activeRoomNotchLines() : [];
        const eegSamples = notchLines.length > 0
          ? this.roomNotch.process(e.samples, e.nChannels, link.eegRate, notchLines)
          : e.samples;
        if (link.streams.eeg) {
          this.scope.configure(link.streams.eeg.channels, link.streams.eeg.rate_hz);
          this.scope.push(e.firstIndex, e.nSamples, eegSamples);
        }
        if (this.streamRaw()) this.stream?.handleEeg(e.firstIndex, eegSamples);
        this.push(link, (en) => en.pushEeg(e.firstIndex, eegSamples));
        this.set({ clockS: link.eegT });
      }),
      src.on('ppg', (e) => {
        if (this.streamRaw()) this.stream?.handlePpg(e.t, e.samples);
        this.push(link, (en) => en.pushPpg(e.t, e.samples));
        this.tapRaw({ kind: 'ppg', link: link.kind, t: e.t, nChannels: e.nChannels, samples: e.samples, rateHz: link.streams.ppg?.rate_hz ?? 64 });
      }),
      src.on('motion', (e) => {
        if (this.streamRaw()) this.stream?.handleMotion(e.t, e.acc, e.gyro);
        this.push(link, (en) => en.pushMotion(e.t, e.acc, e.gyro));
        if (this.audioActive) this.audio?.handleMotion?.(e.acc, e.gyro);
        this.tapRaw({ kind: 'motion', link: link.kind, t: e.t, acc: e.acc, gyro: e.gyro });
      }),
      src.on('rr', (e) => {
        this.lastDataWall = performance.now();
        if (link.heartOnly && e.t > link.eegT) link.eegT = e.t;
        if (this.streamRaw()) this.stream?.handleRr(e.t, e.rrMs);
        this.push(link, (en) => en.pushRr(e.t, e.rrMs));
      }),
      src.on('battery', (b) => {
        const key = b.slot === 1 ? 'strap' : 'muse';
        this.set({ [key]: { ...this.state[key], battery: b.percent } } as Partial<ControllerState>);
      }),
      src.on('info', (i) => {
        const fw = (i.json as { fw?: unknown }).fw;
        if (typeof fw !== 'string' || !fw) return;
        const key = i.slot === 1 ? 'strap' : 'muse';
        if (this.state[key].firmware !== fw) this.set({ [key]: { ...this.state[key], firmware: fw } } as Partial<ControllerState>);
      }),
      src.on('gap', () => this.set({ gaps: this.state.gaps + 1 })),
      // Link hiccups are shown by the connection status line; the technical text goes to the
      // console and to the headset log (attached above, with a NOTE record in the recording).
      src.on('error', (e) => console.warn('[device]', e.message)),
    ];
    if (link.kind === 'replay') offs.push(src.on('input', (i) => this.flushNotes(link, i.tUs)));
    if (link.kind === 'live') offs.push(src.on('input', (i) => this.tapInput(i)));
    link.offs.push(...offs);
  }

  private onStatus(link: Link, key: 'muse' | 'strap' | null, src: DeviceSource, s: StatusEvent): void {
    if (key) {
      const name = (src as unknown as { deviceName?: string | null }).deviceName ?? this.state[key].name;
      this.set({
        [key]: { state: s.state, detail: s.detail ?? null, attempt: s.attempt ?? null, retryInMs: s.retryInMs ?? null, name, battery: this.state[key].battery, firmware: this.state[key].firmware ?? null },
      } as Partial<ControllerState>);
      if (s.state === 'failed' && s.detail) this.set({ notice: s.detail });
    }
    void link;
  }

  private onStreams(link: Link, s: StreamDescription): void {
    const merged = mergeStreams(link.streams, s);
    if (JSON.stringify(merged) === JSON.stringify(link.streams)) return;
    link.streams = merged;
    this.stream?.setStreams(merged);
    if (merged.eeg) link.eegRate = merged.eeg.rate_hz;
    this.set({ streams: merged });
    this.initEngine(link);
  }

  private initEngine(link: Link): void {
    const gen = ++link.initGen;
    link.engineReady = false;
    this.set({ engine: 'starting', engineError: null });
    const config: EngineConfig = {
      streams: link.streams,
      seed: link.seed,
      mains_hz: link.mainsHz,
      ...(Object.keys(link.overrides).length ? { params: { ...link.overrides } } : {}),
    };
    link.initChain = link.initChain
      .then(async () => {
        if (gen !== link.initGen || this.link !== link) return;
        await link.engine.init(config);
        const info = await link.engine.info();
        if (gen !== link.initGen || this.link !== link) return;
        const iaf = this.deps.getProfile()?.calibrations.at(-1)?.iafHz ?? null;
        link.engine.setIaf(iaf);
        link.engineReady = true;
        for (const fn of link.queue.splice(0)) fn(link.engine);
        this.set({ engine: 'ready', engineInfo: info });
      })
      .catch((e: unknown) => {
        // A connection that was closed while its engine was still starting is not an error to show.
        if (this.link !== link || gen !== link.initGen) return;
        link.queue.length = 0;
        this.set({ engine: 'error', engineError: e instanceof Error ? e.message : String(e), notice: `The signal engine could not start: ${e instanceof Error ? e.message : String(e)}` });
      });
  }

  /** Engine input is queued until init has finished; nothing is dropped or invented meanwhile. */
  private push(link: Link, fn: (e: EngineClient) => void): void {
    if (this.link !== link) return;
    if (link.engineReady) fn(link.engine);
    else if (this.state.engine !== 'error' && link.queue.length < 20000) link.queue.push(fn);
  }

  private async disposeLink(): Promise<void> {
    const link = this.link;
    if (!link) return;
    this.link = null;
    this.lastMuseConfig = null;
    this.scope.clear();
    this.roomNotch.reset();
    this.sim?.stop();
    this.sim = null;
    if (this.replayTimer) clearInterval(this.replayTimer);
    this.replayTimer = null;
    link.initGen++;
    for (const s of link.sources) {
      try {
        await s.stop();
      } catch {
        /* already gone */
      }
    }
    link.offs.forEach((o) => o());
    link.unsubEngine();
    try {
      link.engine.dispose();
    } catch {
      /* ignore */
    }
    // Kept for "Save headset log" until the next connection, whether or not a session ran.
    if (link.recorder) this.lastLinkBytes = link.recorder.finish();
    this.hub.reset();
    this.releaseAudio();
    this.set({ link: null, muse: emptyDevice(), strap: emptyDevice(), engine: 'none', engineInfo: null, streams: null, clockS: null, replay: null });
  }

  /** Best estimate of "now" on the session clock. Never moves backwards. */
  private sessionNow(link: Link): number {
    let t = Math.max(link.eegT, Number.isFinite(this.lastFrameT) ? this.lastFrameT : 0);
    if (link.kind === 'live' && this.lastDataWall > 0) {
      const quiet = (performance.now() - this.lastDataWall) / 1000;
      if (quiet > 1) t += quiet;
    }
    return t;
  }

  // ---- frames -------------------------------------------------------------------------------
  private onDepth(link: Link, d: DepthFrame): void {
    if (this.link !== link || this.replayClosed === link) return;
    const a = this.active;
    if (a && !a.finishing) a.depth.push(d);
    this.hub.emitDepth(d);
  }

  /** Cascade frames and their five uniforms: straight to the hub (storm, sound and readouts). */
  private onCascade(link: Link, c: CascadeFrame): void {
    if (this.link !== link || this.replayClosed === link) return;
    const a = this.active;
    if (a && !a.finishing) {
      a.target?.pushCascade(c);
    }
    if (this.audioActive && this.audio) this.audio.handleCascade?.(c);
    this.hub.emitCascade(c);
  }

  /** Brain-heart link frames: straight to the hub (storm, sound and readouts). */
  private onLink(link: Link, l: LinkFrame): void {
    if (this.link !== link || this.replayClosed === link) return;
    const a = this.active;
    if (a && !a.finishing) {
      a.target?.pushLink(l);
    }
    if (this.audioActive && this.audio) this.audio.handleLink?.(l);
    this.hub.emitLink(l);
  }

  /** The display trace: straight to the hub, for the live EEG rows (nothing else reads it). */
  private onWave(link: Link, w: WaveFrame): void {
    if (this.link !== link || this.replayClosed === link) return;
    this.hub.emitWave(w);
  }

  private onFrame(link: Link, f: Frame): void {
    if (this.link !== link || this.replayClosed === link) return;
    if (f.t > this.lastFrameT) this.lastFrameT = f.t;
    this.lastFrameWall = performance.now();
    const a = this.active;
    // What the scores see (spec 16.3). The picture and the sound get every frame as it is.
    const sf = forScoring(f);
    if (sf?.kind === 'slow' && a && !a.finishing) {
      a.cascades.push(sf);
      a.average.push(sf);
      a.target?.push(sf);
    }
    if (f.kind === 'heart' && a && !a.finishing) {
      a.target?.pushHeart(f);
    }
    if (sf && a && !a.finishing) this.pushMind(a, sf);
    if (sf && a && !a.finishing && this.sleepRun) this.sleepRun.push(sf);
    if (a && !a.finishing) this.pushFeedback(a, f);
    this.stream?.handleFrame(f);
    if (a?.runner) {
      if (sf) a.runner.push(sf);
      this.afterRunner(link, a);
    }
    if (a && !a.finishing) {
      if (a.runner && f.kind !== 'fast') {
        const out = a.runner.output();
        a.sampler.reward = out.reward.level;
        a.sampler.block = out.block?.id ?? null;
        a.view = { ...a.view, output: out };
      }
      if (sf) a.sampler.push(sf);
    }
    this.hub.emit(f);
    if (this.audioActive && this.audio) {
      // No beat while the session takes its own reference (spec 16.2).
      if (f.kind === 'slow') this.audio.setReinforcePrefer?.(a && !a.finishing ? (a.spec.train?.target ?? null) : null);
      if (f.kind === 'slow') this.audio.setReinforceHold?.(!!a && (a.mind?.view().phase === 'calibrating' || a.runner?.output().block?.kind === 'baseline'));
      this.audio.handleFrame(f);
    }
    if (a && !a.finishing && f.kind === 'slow') this.refreshView(link, a, f.t);
  }

  // ---- sessions -----------------------------------------------------------------------------
  /** Prepare and start a program session. Call from a tap (audio and Bluetooth need a gesture). */
  async startProgram(req: ProgramRequest): Promise<void> {
    const link = this.requireLive();
    const profile = this.deps.getProfile();
    if (!profile) throw new Error('Set up a profile first.');
    const program = getProgram(req.programId);
    if (!program) throw new Error(`unknown program '${req.programId}'`);
    this.checkRequirements(program.requires, link);
    const now = this.now();
    const sessionId = this.nextSessionId(now, program.id);
    const headset = this.state.muse.name ?? link.streams.eeg?.model ?? null;
    const spec = prepareProgramSession(req, { profile, startedAtIso: now.toISOString(), sessionId, headset, engine: this.state.engineInfo ?? { version: null, params: null } });
    await this.beginSession(link, spec, sessionId, 'live');
  }

  /** A free session. `first`: the hand-off from the first run (no calibration minute, fixed length, guided cues). */
  async startFree(opts: { first?: boolean; durationS?: number | null } = {}): Promise<void> {
    const link = this.requireLive();
    const now = this.now();
    await this.beginSession(link, freeSessionSpec(opts), this.nextSessionId(now, null), 'live');
  }

  /**
   * A headset session mode (Mind, Heart, Body, Breath, Focus, Timer), from the Sessions screen.
   * Works with the headset alone: heart from its pulse sensor, body and breath from its movement
   * sensor, focus from Athena's optics.
   */
  async startMode(req: ModeRequest): Promise<void> {
    const link = this.requireLive();
    this.checkModeRequirements(req.mode, link);
    const now = this.now();
    await this.beginSession(link, modeSessionSpec(req), this.nextSessionId(now, null), 'live');
  }

  /** One tap on a Train tile: a session that trains one state, with only that state's sound. */
  async startTraining(req: TrainRequest): Promise<void> {
    const link = this.requireLive();
    if (link.heartOnly || !this.state.muse.state.match(/streaming|reconnecting/)) throw new Error('Training needs the headset. Connect it first.');
    await this.beginSession(link, trainSessionSpec(req), this.nextSessionId(this.now(), null), 'live');
  }

  private checkModeRequirements(mode: SessionModeId, link: Link): void {
    const museOn = !!this.state.muse.state.match(/streaming|reconnecting/);
    const strapOn = !!this.state.strap.state.match(/streaming|reconnecting/);
    if (mode === 'mind' && (link.heartOnly || !museOn)) throw new Error('Mind sessions need the headset. Connect it first.');
    if ((mode === 'body' || mode === 'breath' || mode === 'focus' || mode === 'timer') && !museOn) throw new Error('Connect the headset first.');
    if (mode === 'heart' && !strapOn && !(museOn && link.streams.ppg)) throw new Error('Heart sessions need a pulse. Connect a headset with a pulse sensor.');
    if (mode === 'focus' && !(link.streams.ppg?.channels ?? []).some((c) => /NIR/i.test(c))) throw new Error('Focus sessions need a Muse S Athena headset.');
  }

  /** A sleep night: a session whose frames also go to the sleep adapter. */
  async startSleep(run: SleepRunHooks, opts: { soundscape?: string; fadeS?: number } = {}): Promise<void> {
    this.primeAudio();
    const link = this.requireLive();
    await this.beginSession(link, { ...freeSessionSpec(), sessionType: 'sleep' }, this.nextSessionId(this.now(), null), 'live');
    const a = this.active;
    if (!a) return;
    if (opts.soundscape !== undefined) this.setSleepSound({ soundscape: opts.soundscape, fadedOut: null, fadeS: opts.fadeS ?? 900, wakeRise: 0 });
    this.sleepRun = run;
    run.begin({ sessionId: a.id, tStart: a.tStart, startedAt: a.startedAtIso, recordingId: this.link?.recordingId ?? null });
  }

  /** A session id that cannot repeat within this page load, whatever the clock and the random source do. */
  private sessionCount = 0;
  private nextSessionId(now: Date, programId: string | null): string {
    return `${newSessionId(now, () => this.rand(), programId)}_${++this.sessionCount}`;
  }

  private requireLive(): Link {
    const link = this.link;
    if (!link || link.kind !== 'live') throw new Error('Connect a headset or chest strap first, or open a recording to replay.');
    if (this.active) throw new Error('A session is already running.');
    if (this.state.engine === 'error') throw new Error('The signal engine is not running.');
    return link;
  }

  private checkRequirements(req: { eeg: boolean; heart: 'none' | 'optional' | 'required' }, link: Link): void {
    if (req.eeg && link.heartOnly) throw new Error('This program needs the headset. You are connected to the chest strap only.');
    if (req.eeg && !this.state.muse.state.match(/streaming|reconnecting/)) throw new Error('Connect the headset first.');
    if (req.heart === 'required') {
      const strap = !!this.state.strap.state.match(/streaming|reconnecting/);
      // The headset's own pulse sensor counts as a heart source (Muse 2, Muse S, Athena).
      const headsetPulse = !!link.streams.ppg && !!this.state.muse.state.match(/streaming|reconnecting/);
      if (!strap && !headsetPulse) throw new Error('This program needs a heart signal. Connect a headset with a pulse sensor, or the chest strap.');
    }
  }

  private async beginSession(link: Link, spec: SessionSpec, id: string, mode: 'live' | 'replay', startT?: number): Promise<void> {
    const settings = this.deps.getSettings();
    let runner: SessionRunner | null = null;
    let programName = 'Free session';
    let spoken = true;
    let blocks: readonly PlannedBlock[] | null = null;
    if (spec.kind === 'program' && spec.programId && spec.runner) {
      const program = getProgram(spec.programId);
      if (!program) throw new Error(`unknown program '${spec.programId}'`);
      programName = program.name;
      const plan = instantiateProgram(program, spec.instantiate ?? {});
      spoken = plan.variables.voice !== false;
      runner = createSessionRunner(plan, spec.runner);
      blocks = plan.blocks;
    }
    if (mode === 'live') {
      if (settings.soundOn) await this.startAudio(settings);
      link.engine.setPacer(null);
    }
    const t0 = startT ?? this.sessionNow(link);
    // The calibration minute and mind index config is fixed now and kept in the spec (so a replay is identical).
    if (!spec.mind) {
      spec = { ...spec, mind: mindConfigFor({ sessionType: sessionTypeOf(spec), calibration: mode === 'live' ? settings.calibration : null, mind: mode === 'live' ? settings.mind : null, profile: mode === 'live' ? this.deps.getProfile() : null }) };
      // The first session goes straight to the person's own rhythms: no calibration minute.
      if (spec.firstRun && spec.mind) spec = { ...spec, mind: { ...spec.mind, calibration: { ...spec.mind.calibration, on: false } } };
    }
    const sampler = new KeyRowSampler();
    sampler.start(t0);
    this.finishedCtx = null;
    const view: SessionView = {
      id, kind: spec.kind, mode, programId: spec.programId, programName, tStart: t0, elapsedS: 0, output: null, blockTitle: null,
      guidance: null, tether: null, checkFit: false, pacerBpm: null, breathGuide: null, guideOffNotice: false, ratingRequest: null, finished: false, completed: false, spoken,
    };
    const a: ActiveSession = {
      spec, id, mode, startedAtIso: this.now().toISOString(), tStart: t0, runner, programName, sampler, cascades: new CascadeLogger(), average: new SpectrumAverager(), depth: new DepthSession(), sentMarkers: new Set(), notes: [],
      sessionSettings: null, view, lastRunnerT: t0, tetherUntil: 0, finishing: false, blocks,
    };
    a.mind = spec.mind ? new MindSession(spec.mind, t0) : null;
    a.collector = new ResultsCollector(t0);
    a.view.mind = a.mind?.view() ?? null;
    const sessionType = sessionTypeOf(spec);
    const modeSpec: ModeSpec | null = spec.mode ?? null;
    a.view.sessionType = sessionType;
    a.view.sessionMode = modeSpec?.mode ?? null;
    a.view.durationS = modeSpec?.durationS ?? spec.freeDurationS ?? null;
    a.endAtT = modeSpec?.durationS ? t0 + modeSpec.durationS : spec.freeDurationS ? t0 + spec.freeDurationS : null;
    if (spec.firstRun) {
      a.view.firstRun = true;
      a.view.durationS = TRAINING_PARAMS.firstSessionS;
      a.endAtT = t0 + TRAINING_PARAMS.firstSessionS;
      programName = 'First session';
    }
    const hf = mergeHeadsetFeedback(settings.headsetFeedback);
    a.feedback = new FeedbackTracker({ kinds: eventKindsFor(sessionType, hf.mode), focusDrivesIndex: sessionType === 'focus' });
    if (programName === 'Free session' && modeSpec) programName = MODE_NAMES[modeSpec.mode];
    if (spec.train) {
      a.view.durationS = spec.train.durationS;
      a.endAtT = spec.train.durationS ? t0 + spec.train.durationS : null;
      a.target = new TargetTracker(spec.train.target, t0);
      // The simulator's ordinary head has no golden ratio, octave, delta or gamma rhythm to train on.
      if (this.sim && !this.scenePicked) this.sim.setScene(SCENE_FOR[spec.train.target] ?? 'realistic');
      a.sampler.target = a.target;
      a.view.target = spec.train.target;
      a.view.targetHeldS = 0;
      a.view.targetLongestS = 0;
      a.view.targetHolding = false;
      a.view.targetMeasured = false;
      a.view.guidance = TRAIN_STATE_BY_KEY[spec.train.target]?.how ?? null;
      if (programName === 'Free session') programName = TRAIN_STATE_BY_KEY[spec.train.target]?.name ?? programName;
    }
    if (programName === 'Free session' && sessionType === 'sleep') programName = 'Sleep';
    a.programName = programName;
    a.view.programName = programName;
    this.lastSleepScape = null;
    this.active = a;
    if (this.audio) {
      this.audio.setSettings(sessionAudio(settings, a));
      this.audio.setSettings(modeAudioPatch(sessionType, modeSpec, mergeHeadsetFeedback(settings.headsetFeedback).mindInvert));
      if (a.spec.train) this.audio.setSettings(trainingAudioPatch(a.spec.train.target, packageStateSounds(settings.audio)));
    }
    if (mode === 'live') {
      link.recorder?.note({ type: 'session_start', id, t: t0, spec, startedAt: a.startedAtIso, programName });
      link.sessions.push({ sessionId: id, kind: spec.kind, programId: spec.programId, programName, tStart: t0, tEnd: null });
      a.sessionSettings = this.snapshotSettings(settings);
      this.tick = setInterval(() => this.onTick(link), 500);
      this.autosave = setInterval(() => void this.saveRecordingSnapshot(link, true), 60_000);
      // Android may stop a hidden tab without warning (screen off, app switch); keep what was
      // recorded so far whenever the page is hidden.
      if (typeof document !== 'undefined') {
        const onHide = () => { if (document.visibilityState === 'hidden' && this.active === a) void this.saveRecordingSnapshot(link, true); };
        document.addEventListener('visibilitychange', onHide);
        const onLeave = () => { if (this.active === a) void this.saveRecordingSnapshot(link, true); };
        window.addEventListener('pagehide', onLeave);
        // A reload or a closed tab ends a running session: ask first (the browser shows its own prompt).
        const onBefore = (e: BeforeUnloadEvent) => { if (this.active === a) { void this.saveRecordingSnapshot(link, true); e.preventDefault(); e.returnValue = ''; } };
        window.addEventListener('beforeunload', onBefore);
        this.offHide = () => { document.removeEventListener('visibilitychange', onHide); window.removeEventListener('pagehide', onLeave); window.removeEventListener('beforeunload', onBefore); };
      }
    }
    this.audioActive = mode === 'live' ? settings.soundOn : this.audioActive;
    if (mode === 'live') {
      // The engine measures breath harmony against the pacer the person hears.
      if (sessionType === 'breath') {
        a.view.pacerBpm = null;
        this.guideBreath(link, a, this.breathTimingNow(a, null));
      }
      // Focus sessions: the whole session is the effort, so the score counts all of it.
      if (sessionType === 'focus') this.engineCall(link, { op: 'optics_effort', effort: true });
    }
    // The person's own first minute is what a quiet forehead is measured against.
    this.engineCall(link, { op: 'rest', t0 });
    if (runner) {
      runner.start(t0);
      this.afterRunner(link, a);
    }
    this.set({ session: a.view, finished: null });
  }

  /** Make an engine call now, and in a live session write it into the recording for the replay. */
  private engineCall(link: Link, c: EngineCall): void {
    if (link.kind !== 'live') return; // a replay makes the recorded calls at their recorded place (flushNotes)
    this.push(link, (en) => applyEngineCall(en, c));
    link.recorder?.note({ type: 'engine', call: c });
  }

  /** The breath timing the guide plays now: a breath session's own pattern, else the person's breath settings at `bpm`. */
  private breathTimingNow(a: ActiveSession, bpm: number | null) {
    const settings = this.deps.getSettings();
    const hf = mergeHeadsetFeedback(settings.headsetFeedback);
    const defBpm = bpm ?? mergeSettings(DEFAULT_AUDIO_SETTINGS, settings.audio ?? {}).breathGuide.bpm;
    const m = a.spec.mode;
    if (m?.mode === 'breath' && m.breathPattern) return breathTimingFor(m.breathPattern, m.breathCustom ?? hf.breath.custom, defBpm);
    return breathTimingFor(hf.breath.pattern, hf.breath.custom, defBpm);
  }

  /** Start, change or stop the breath guide, for the engine that measures against it and the screen that shows it. */
  private guideBreath(link: Link, a: ActiveSession, timing: BreathTiming | null): void {
    this.engineCall(link, { op: 'pacer_pattern', pattern: timing && pacerPattern(timing) });
    const was = a.view.breathGuide;
    if (timing && was && sameTiming(was.timing, timing)) return;
    a.view.breathGuide = timing && a.mode === 'live' ? { timing, startMs: performance.now() } : null;
  }

  /** Where the breath guide is now: the sound's own clock while it plays, else the time since it began. */
  breathNow(): PacerPhase | null {
    const g = this.active?.view.breathGuide;
    if (!g || this.active?.finishing) return null;
    const heard = this.audioActive ? this.audio?.getPacer() : null;
    if (heard?.enabled && sameTiming(heard.timing, g.timing)) return heard;
    return pacerAt(g.timing, (performance.now() - g.startMs) / 1000 / cycleSeconds(g.timing));
  }

  /** Keep the engine's pacer in step with the guide sound (breath sessions, and any running guide). */
  private syncPacer(link: Link, a: ActiveSession): void {
    if (a.mode !== 'live' || a.finishing) return;
    if (a.view.sessionType === 'breath') this.guideBreath(link, a, this.breathTimingNow(a, null));
    else if (a.view.pacerBpm !== null) this.guideBreath(link, a, this.breathTimingNow(a, a.view.pacerBpm));
  }

  // ---- headset feedback (ui/session/feedback.ts) ----------------------------------------------
  private feedbackListeners = new Set<(i: FeedbackInputs) => void>();
  private lastSleepScape: string | null = null;

  /** The feedback inputs handed to the sound, about once a second (for tests and the stream). */
  subscribeFeedback(fn: (i: FeedbackInputs) => void): () => void {
    this.feedbackListeners.add(fn);
    return () => {
      this.feedbackListeners.delete(fn);
    };
  }

  private pushFeedback(a: ActiveSession, f: Frame): void {
    const fb = a.feedback;
    if (!fb) return;
    fb.pushFrame(f);
    // Heart sessions listen to the pulse; every other session to a usable sensor (or a pulse, on a strap alone).
    if (!a.heard && f.t >= a.tStart) {
      if (f.kind === 'heart') a.heard = (a.view.sessionType === 'heart' || !!this.link?.heartOnly) && f.hr_bpm.v !== null;
      else if (f.kind === 'slow') a.heard = a.view.sessionType !== 'heart' && f.quality.some((q) => q.usable);
    }
    // Programs send their reward on every frame, fast frames included, so the sound follows the
    // target within the reward's own time constant rather than the once-a-second input cadence.
    const programLive = !!a.runner && a.view.sessionType === 'program';
    if (f.t >= a.tStart && (fb.due(f.t) || programLive)) {
      const built = fb.build(f.t, a.mind?.view() ?? null);
      const out = a.runner && a.view.sessionType === 'program' ? a.runner.output() : null;
      const measured = out ? { ...built, programReward: out.reward.level, programGated: out.reward.gated && !out.reward.easing } : built;
      // A training session is heard through its target state alone; every other goal has its own voice.
      const inputs = { ...measured, goal: a.spec.train ? null : sessionGoal(a.view.sessionType ?? 'free', measured) };
      this.updateOpening(a, inputs, out);
      if (this.audioActive && this.audio) this.audio.setFeedback(inputs);
      for (const l of [...this.feedbackListeners]) l(inputs);
    }
    if (a.endAtT != null && f.t >= a.endAtT && a.mode === 'live' && !a.finishing) void this.finishSession(true);
  }

  /** The session's opening state (ui/session/opening.ts): what it waits for, and when its sound can start. */
  private updateOpening(a: ActiveSession, inputs: FeedbackInputs, out: RunnerOutput | null): void {
    const type = a.view.sessionType ?? 'free';
    if (type === 'sleep') return;
    const was = a.view.opening;
    const opening = openingNow({
      type, heard: !!a.heard, wasSettled: !!was?.settled, goal: inputs.goal ?? null, inputs, mind: a.mind?.view() ?? null, out,
      blocks: a.blocks ?? null, ...openingSound(this.deps.getSettings().audio),
    });
    if (was && was.heard === opening.heard && was.settled === opening.settled && was.word === opening.word && was.line === opening.line) return;
    a.view = { ...a.view, opening };
    this.set({ session: a.view });
  }

  /** The sleep adapter's sound command (smart fade, wake rise, the night's soundscape). */
  setSleepSound(cmd: SleepSoundCommand): void {
    const a = this.active;
    if (!a) return;
    a.feedback?.setSleep({ asleep: cmd.fadedOut, wakeRise: cmd.wakeRise });
    const key = `${cmd.soundscape}|${cmd.fadeS}`;
    if (key !== this.lastSleepScape) {
      this.lastSleepScape = key;
      this.audio?.setSettings({ feedback: { soundscape: sleepSoundscapeId(cmd.soundscape), sleep: { fadeOutS: cmd.fadeS } } });
    }
  }

  private snapshotSettings(settings: AppSettings): SessionSettings {
    const info = this.state.engineInfo;
    return {
      audio: this.audio?.getSettings() ?? mergeSettings(DEFAULT_AUDIO_SETTINGS, { ...sessionAudio(settings, this.active), bloomChance: settings.chanceDriver }),
      viz: { quality: settings.vizQuality, rampS: VIZ_SMOOTHING.RAMP_S, slowStaleS: VIZ_SMOOTHING.SLOW_STALE_S, heartStaleS: VIZ_SMOOTHING.HEART_STALE_S },
      mains: settings.mains,
      chanceDriver: settings.chanceDriver,
      responseSpeed: settings.responseSpeed,
      harmonicsCount: settings.harmonicsCount,
      reducedMotion: settings.reducedMotion,
      ageGroup: this.deps.getProfileInfo?.()?.ageGroup ?? null,
      engine: { version: info?.version ?? null, params: info?.params ?? null },
      engineOverrides: { ...settings.engineOverrides },
      appVersion: APP_VERSION,
    };
  }

  /**
   * Sound for one session. The audio engine is created fresh for every session (and dropped when
   * the session ends), so no smoothing state, frame clock or voice carries over from the last one.
   */
  private async startAudio(settings: AppSettings): Promise<void> {
    if (!this.audio) this.audio = this.deps.createAudio();
    this.audio.setShownEye?.(stormNow()?.eye ?? null);
    this.audio.setKeyAlphaHz?.(this.deps.getProfile()?.calibrations.at(-1)?.iafHz ?? null);
    this.audio.setSettings({ ...sessionAudio(settings, this.active), bloomChance: settings.chanceDriver });
    this.audio.setSettings(headsetFeedbackToAudioPatch(settings.headsetFeedback));
    this.audio.setSettings({ breathGuide: { enabled: false } });
    const a = this.active;
    if (a && !a.finishing) this.audio.setSettings(modeAudioPatch(a.view.sessionType ?? 'free', a.spec.mode ?? null, mergeHeadsetFeedback(settings.headsetFeedback).mindInvert));
    if (a && !a.finishing && a.spec.train) this.audio.setSettings(trainingAudioPatch(a.spec.train.target, packageStateSounds(settings.audio)));
    const au = this.audio;
    // Reinforce: every change of the beat goes to the engine and into the recording before it is heard.
    // A replay hears no new beat: its recorded ones are already in its frames.
    au.onStimulus?.(
      this.link?.kind === 'live'
        ? (record) => {
            const link = this.link;
            if (link) this.engineCall(link, { op: 'stimulus', record });
            if (record.depth > 0 && this.active && !this.active.finishing) this.active.reinforced = true;
          }
        : null,
    );
    au.setReinforceParams?.(reinforceParams(this.state.engineInfo?.params));
    au.setReinforcePrefer?.(a && !a.finishing ? (a.spec.train?.target ?? null) : null);
    await this.audio.start();
  }

  /** Fade the current session's sound out and forget the engine. */
  private releaseAudio(gentle = false): void {
    const au = this.audio;
    this.audio = null;
    this.audioActive = false;
    if (!au) return;
    // At the end of a session the sound fades out over feedback.sessionFadeOutS, then stops.
    if (gentle && typeof au.endSession === 'function') void au.endSession().catch(() => {}).then(() => au.stop()).catch(() => {});
    else void au.stop().catch(() => {});
  }

  /** Settings changed: apply the sound settings to a sound that is running. */
  applyAudioSettings(): void {
    const s = this.deps.getSettings();
    this.audio?.setSettings({ ...sessionAudio(s, this.active), bloomChance: s.chanceDriver });
    this.audio?.setSettings(headsetFeedbackToAudioPatch(s.headsetFeedback));
    const a = this.active;
    if (a && !a.finishing) {
      this.audio?.setSettings(modeAudioPatch(a.view.sessionType ?? 'free', a.spec.mode ?? null, mergeHeadsetFeedback(s.headsetFeedback).mindInvert));
      if (a.spec.train) this.audio?.setSettings(trainingAudioPatch(a.spec.train.target, packageStateSounds(s.audio)));
      if (this.lastSleepScape) {
        const [scape, fade] = this.lastSleepScape.split('|');
        this.audio?.setSettings({ feedback: { soundscape: sleepSoundscapeId(scape), sleep: { fadeOutS: Number(fade) } } });
      }
      if (this.link) this.syncPacer(this.link, a);
    }
  }

  /** Prime and unlock AudioContext synchronously inside a user tap gesture (before #/ready auto-start). */
  primeAudio(): void {
    if (!this.deps.getSettings().soundOn) return;
    if (!this.audio) this.audio = this.deps.createAudio();
    this.audio.prime?.();
  }

  /** Attempt to resume a browser-suspended AudioContext from a tap on the live sound-status notice. */
  async unlockAudio(): Promise<boolean> {
    if (!this.deps.getSettings().soundOn) return false;
    if (!this.audio) await this.ensureAudio();
    return (await this.audio?.unlock?.()) ?? false;
  }

  /** Live diagnostic state for why audio is playing or silent. */
  soundStatus(): AudioSoundStatus {
    return this.audio?.soundState?.() ?? { ctxState: 'none', loading: false, playing: [], error: null };
  }

  /** Called from a tap on the live screen to make sure sound is running (for example after a reload). */
  async ensureAudio(): Promise<void> {
    if (!this.deps.getSettings().soundOn) return;
    await this.startAudio(this.deps.getSettings());
    this.audioActive = !!this.active || !!this.state.replay;
  }

  getAudio(): AudioEngine {
    if (!this.audio) this.audio = this.deps.createAudio();
    return this.audio;
  }

  /** Audition sound (anchors) outside a session: uses its own engine, released afterwards. */
  hasAudio(): boolean {
    return this.audio !== null;
  }

  setSoundOn(on: boolean): void {
    this.set({ soundOn: on });
    if (!on) this.releaseAudio();
    else if (this.active) void this.ensureAudio();
  }

  private onTick(link: Link): void {
    const a = this.active;
    if (!a || this.link !== link) return;
    if (a.endAtT != null && !a.finishing && this.sessionNow(link) >= a.endAtT) {
      void this.finishSession(true);
      return;
    }
    if (a.runner && !a.finishing) {
      const t = Math.max(this.sessionNow(link), a.lastRunnerT);
      // With no frames arriving the session clock still moves, and values are then null.
      if (performance.now() - this.lastFrameWall > 1500) {
        a.runner.advance(t);
        a.lastRunnerT = t;
        this.afterRunner(link, a);
      }
    }
    this.refreshView(link, a);
  }

  /** Drain runner events and forward its markers. */
  private afterRunner(link: Link, a: ActiveSession, canFinish = true): void {
    const r = a.runner;
    if (!r) return;
    const events = r.drainEvents();
    for (const e of events) this.onRunnerEvent(link, a, e);
    if (events.length) {
      a.view = { ...a.view, output: r.output() };
      if (this.active === a) this.set({ session: a.view });
    }
    for (const m of r.markers()) {
      const key = `${m.t}|${m.type}|${m.label ?? ''}|${JSON.stringify(m.data ?? null)}`;
      if (a.sentMarkers.has(key)) continue;
      a.sentMarkers.add(key);
      this.sendMarker(link, m);
    }
    if (canFinish && r.isFinished() && !a.finishing) void this.finishSession(true);
  }

  private sendMarker(link: Link, m: Marker): void {
    this.stream?.handleMarker(m);
    this.push(link, (en) => en.pushMarker(m));
    if (link.kind === 'live') link.recorder?.note({ type: 'marker', marker: m });
  }

  private onRunnerEvent(link: Link, a: ActiveSession, e: RunnerEvent): void {
    const v = a.view;
    switch (e.type) {
      case 'block_start':
        v.blockTitle = e.block.guidance.title;
        v.guidance = e.block.guidance.start;
        v.ratingRequest = null;
        v.checkFit = false;
        break;
      case 'instruction':
        v.guidance = e.text;
        break;
      case 'block_end':
        this.updateAudioBaseline(a);
        break;
      case 'pacer': {
        v.pacerBpm = e.bpm;
        link.engine.setPacer(e.bpm);
        const guideOn = !!this.deps.getSettings().audio.breathGuide?.enabled;
        if (this.audio && this.audioActive) {
          this.audio.setSettings({ breathGuide: { enabled: e.bpm !== null && guideOn, ...(e.bpm !== null ? { bpm: e.bpm } : {}) } });
        }
        v.guideOffNotice = e.bpm !== null && !guideOn;
        this.guideBreath(link, a, e.bpm === null ? null : this.breathTimingNow(a, e.bpm));
        break;
      }
      case 'play_anchor':
      case 'play_control': {
        const id = e.type === 'play_anchor' ? e.anchorId : e.controlId;
        const prof = this.deps.getProfile();
        const rec = prof?.anchors.find((x) => (e.type === 'play_anchor' ? x.id === id : x.control.id === id));
        if (rec && this.audio && this.audioActive) {
          const synth = (e.type === 'play_anchor' ? rec.synth : rec.control.synth) as unknown as AnchorSynthParams;
          this.audio.playAnchor(sanitizeAnchor(synth));
        }
        break;
      }
      case 'rating_request':
        v.ratingRequest = { blockIndex: e.blockIndex, keys: e.keys };
        break;
      case 'tether':
        v.tether = e.text;
        a.tetherUntil = e.t + 20;
        break;
      case 'check_fit':
        v.checkFit = true;
        break;
      case 'session_end':
        break;
    }
  }

  private updateAudioBaseline(a: ActiveSession): void {
    if (!this.audio || !a.runner) return;
    const b = a.runner.record().baselines[ALPHA_FIELD] ?? this.deps.getProfile()?.baselines[`${ALPHA_FIELD}|closed`];
    if (b && b.field !== SIGNATURE_FIELD) this.audio.setBaseline({ alphaAboveBgDbMean: b.mean, alphaAboveBgDbSd: b.sd });
  }

  private refreshView(link: Link, a: ActiveSession, frameT?: number): void {
    const t = frameT ?? Math.max(this.sessionNow(link), a.lastRunnerT);
    const tether = a.view.tether && t > a.tetherUntil ? null : a.view.tether;
    a.view = { ...a.view, tether, elapsedS: Math.max(0, t - a.tStart) };
    if (a.mind) a.view = { ...a.view, mind: a.mind.view() };
    if (a.target) a.view = { ...a.view, targetHeldS: a.target.heldS, targetLongestS: a.target.longestS, targetHolding: a.target.holding, targetMeasured: a.target.strength !== null, targetApproach: a.target.approach };
    if (this.active === a) this.set({ session: a.view });
  }

  // ---- user actions during a session --------------------------------------------------------
  rate(ratings: Partial<Record<RatingKey, number>>): void {
    const a = this.active;
    if (!a?.runner || !this.link) return;
    a.runner.rate(this.sessionNow(this.link), ratings);
    a.view = { ...a.view, ratingRequest: null };
    this.afterRunner(this.link, a);
    this.set({ session: a.view });
  }

  skipBlock(): void {
    const a = this.active;
    if (!a?.runner || !this.link) return;
    a.runner.skipBlock(this.sessionNow(this.link));
    this.afterRunner(this.link, a);
  }

  /** A free-text note or a mark ("now") at the current time. Written to the engine and the recording. */
  addNote(text: string): void {
    const a = this.active;
    const link = this.link;
    if (!a || !link) return;
    const t = this.sessionNow(link);
    a.notes.push({ t, text });
    if (a.runner) {
      a.runner.report(t, text);
      this.afterRunner(link, a);
    } else {
      this.sendMarker(link, { t, type: 'note', label: text });
    }
  }

  /** Free sessions: switch the breath guide on or off at a chosen rate. The guide is not a measurement. */
  setFreeBreathGuide(bpm: number | null): void {
    const link = this.link;
    if (!link || !this.active || this.active.spec.kind !== 'free') return;
    link.engine.setPacer(bpm);
    this.audio?.setSettings({ breathGuide: { enabled: bpm !== null, ...(bpm !== null ? { bpm } : {}) } });
    this.sendMarker(link, { t: this.sessionNow(link), type: 'instruction', label: bpm === null ? 'breath guide off' : `breath guide ${bpm} breaths per minute`, data: { guide: true } });
    this.guideBreath(link, this.active, bpm === null ? null : this.breathTimingNow(this.active, bpm));
    this.active.view = { ...this.active.view, pacerBpm: bpm };
    this.set({ session: this.active.view });
  }

  async stop(): Promise<void> {
    if (this.active) await this.finishSession(false);
  }

  // ---- finishing and saving -----------------------------------------------------------------
  private async finishSession(completed: boolean): Promise<void> {
    const a = this.active;
    const link = this.link;
    if (!a || !link || a.finishing) return;
    a.finishing = true;
    const t = Math.max(this.sessionNow(link), a.lastRunnerT);
    if (a.runner && !a.runner.isFinished()) a.runner.stop(t);
    if (a.runner) this.afterRunner(link, a, false);
    if (this.tick) clearInterval(this.tick);
    if (this.autosave) clearInterval(this.autosave);
    this.tick = this.autosave = null;
    this.offHide?.();
    this.offHide = null;
    const record = a.runner ? a.runner.record() : null;
    const done = record ? record.completed : completed;
    const endIso = this.now().toISOString();
    a.mind?.finish(t);
    let results: SessionResults | null = null;
    if (a.mode === 'live') {
      if (a.view.sessionType === 'breath' || a.view.pacerBpm !== null) this.engineCall(link, { op: 'pacer_pattern', pattern: null });
      if (a.view.sessionType === 'focus') this.engineCall(link, { op: 'optics_effort', effort: null });
      link.recorder?.note({ type: 'session_end', id: a.id, t, completed: done });
      const ref = link.sessions.find((s) => s.sessionId === a.id);
      if (ref) ref.tEnd = t;
      this.audio?.stopAnchor();
      link.engine.setPacer(null);
      const stored: StoredSession = {
        id: a.id, kind: a.spec.kind, startedAt: a.startedAtIso, endedAt: endIso, programId: a.spec.programId, programName: a.programName,
        state: record?.program.state ?? null, recordingId: link.recordingId, tStart: a.tStart, tEnd: t, record, keyRows: a.sampler.rows,
        settings: a.sessionSettings ?? this.snapshotSettings(this.deps.getSettings()), completed: done, notes: a.notes,
        profileId: this.deps.getProfile()?.userId ?? 'local', cascadeEvents: a.cascades.finish(), journal: null, ...(a.reinforced ? { reinforced: true } : {}), ...(this.simulating ? { simulated: true } : {}),
      };
      this.finishedCtx = { runner: a.runner, stored, t };
      results = this.sessionResults(a, stored.profileId, endIso, done, t, stored.cascadeEvents);
      try {
        await this.saveRecordingSnapshot(link, false);
        await this.deps.persist.saveSession(stored);
        if (results && this.deps.persist.saveResults) results = (await this.deps.persist.saveResults(results)) ?? results;
        if (record) await this.deps.persist.sessionFinished(record);
      } catch (e) {
        this.set({ notice: `The session could not be saved on this device: ${e instanceof Error ? e.message : String(e)}` });
      }
      this.releaseAudio(true);
    } else {
      results = this.sessionResults(a, this.deps.getProfile()?.userId ?? 'local', endIso, done, t, a.cascades.finish());
    }
    const sleepRun = this.sleepRun;
    this.sleepRun = null;
    if (sleepRun) await sleepRun.end({ tEnd: t, endedAt: endIso, session: this.finishedCtx?.stored ?? null }).catch(() => {});
    this.active = null;
    this.set({
      session: null,
      finished: {
        sessionId: a.id, kind: a.spec.kind, mode: a.mode, programId: a.spec.programId, programName: a.programName, record, stored: a.mode === 'live', completed: done,
        journalOpen: a.mode === 'live', journal: null, zone: null, elapsedS: Math.max(0, t - a.tStart), results, keyRows: a.sampler.rows,
      },
    });
  }

  /**
   * The short entry after a session. Saved with the session. Ratings go to the training runner
   * through its own `rate` and `report` calls (so the block record and the profile see them);
   * the profile is updated through the `sessionJournal` hook. Pass null to skip.
   */
  async submitJournal(journal: Journal | null): Promise<void> {
    const ctx = this.finishedCtx;
    const fin = this.state.finished;
    if (!ctx || !fin || fin.sessionId !== ctx.stored.id) {
      this.set({ finished: fin ? { ...fin, journalOpen: false } : fin });
      return;
    }
    if (!journal) {
      this.set({ finished: { ...fin, journalOpen: false } });
      return;
    }
    let record = ctx.stored.record;
    if (ctx.runner) {
      const ratings: Partial<Record<RatingKey, number>> = {};
      if (journal.ease !== null) ratings.ease = journal.ease;
      if (journal.depth !== null) ratings.depth = journal.depth;
      if (journal.mood !== null) ratings.pleasantness = journal.mood;
      if (Object.keys(ratings).length) ctx.runner.rate(ctx.t, ratings);
      if (journal.note.trim()) ctx.runner.report(ctx.t, journal.note.trim());
      record = ctx.runner.record();
    }
    const stored: StoredSession = { ...ctx.stored, journal, record };
    this.finishedCtx = { ...ctx, stored };
    try {
      await this.deps.persist.saveSession(stored);
      await this.deps.persist.sessionJournal?.(stored.id, journal);
    } catch (e) {
      this.set({ notice: `The journal entry could not be saved on this device: ${e instanceof Error ? e.message : String(e)}` });
    }
    const curFin = this.state.finished;
    if (curFin && curFin.sessionId === stored.id) this.set({ finished: { ...curFin, journalOpen: false, journal, record } });
  }

  /** Single 1 to 5 "in the zone" rating after Flow and Drift. Pass null to clear it. */
  async submitZone(zone: number | null): Promise<void> {
    const ctx = this.finishedCtx;
    const fin = this.state.finished;
    if (!ctx || !fin || fin.sessionId !== ctx.stored.id) return;
    if (zone !== null && !(Number.isInteger(zone) && zone >= 1 && zone <= 5)) return;
    const stored: StoredSession = { ...ctx.stored, zone };
    this.finishedCtx = { ...ctx, stored };
    try {
      await this.deps.persist.saveSession(stored);
    } catch (e) {
      this.set({ notice: `The rating could not be saved on this device: ${e instanceof Error ? e.message : String(e)}` });
    }
    const curFin = this.state.finished;
    if (curFin && curFin.sessionId === stored.id) this.set({ finished: { ...curFin, zone } });
  }

  // ---- calibration minute, mind index and results (app/src/mind, app/src/results) --------------
  private mindListeners = new Set<(e: MindEvent) => void>();

  /** Mind events (calibration done, zone changes, recoveries, rewards) as they happen; for the sound layer. */
  subscribeMind(fn: (e: MindEvent) => void): () => void {
    this.mindListeners.add(fn);
    return () => {
      this.mindListeners.delete(fn);
    };
  }

  private pushMind(a: ActiveSession, f: Frame): void {
    a.collector?.push(f);
    if (!a.mind) return;
    a.mind.push(f);
    const events = a.mind.drainEvents();
    if (!events.length) return;
    for (const e of events) {
      a.feedback?.pushMind(e);
      // The calibration window is the session's own reference for body stillness, heart rate
      // zones and (through the heart baseline) the optics.
      if (e.kind === 'calibration_done' && e.result.status !== 'off' && this.link && e.result.tEnd > e.result.tStart) {
        this.engineCall(this.link, { op: 'calibration', t0: e.result.tStart, t1: e.result.tEnd });
        this.engineCall(this.link, { op: 'baseline', t0: e.result.tStart, t1: e.result.tEnd });
      }
    }
    for (const e of events) for (const l of [...this.mindListeners]) l(e);
    a.view = { ...a.view, mind: a.mind.view() };
    if (this.active === a) this.set({ session: a.view });
  }

  private sessionResults(a: ActiveSession, profileId: string, endIso: string, completed: boolean, t: number, cascadeEvents: StoredSession['cascadeEvents']): SessionResults {
    return buildSessionResults({
      meta: {
        sessionId: a.id, profileId, startedAt: a.startedAtIso, endedAt: endIso, kind: a.spec.kind, programId: a.spec.programId, programName: a.programName,
        sessionType: sessionTypeOf(a.spec), completed, tStart: a.tStart, tEnd: t,
      },
      mind: a.mind?.summary() ?? null,
      collector: a.collector ?? null,
      cascadeEvents,
      depth: a.depth.summary(),
      target: a.target?.summary() ?? null,
      average: a.average.result(a.mode === 'live' ? activeRoomNotchLines() : []),
    });
  }

  /** The running session's depth view (start comparison included), or null outside a session. */
  depthView(): DepthView | null {
    return this.active?.depth.view() ?? null;
  }

  /** The "how refreshed" slider after a session (0 stressed .. 100 calm, or null to clear). */
  async submitReflection(feeling: number | null): Promise<void> {
    const fin = this.state.finished;
    if (!fin?.results) return;
    const reflection = feeling === null ? null : makeReflection(feeling, this.now().toISOString());
    const results = { ...fin.results, reflection };
    this.set({ finished: { ...fin, results } });
    if (!fin.stored) return;
    try {
      await this.deps.persist.saveReflection?.(fin.sessionId, reflection);
    } catch (e) {
      this.set({ notice: `The reflection could not be saved on this device: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  // ---- live stream out ------------------------------------------------------------------------
  private streamRaw(): boolean {
    return !!this.stream && this.deps.getSettings().stream.rawEeg;
  }

  /** Apply the stream settings: connect to the address the person entered, or disconnect. */
  applyStreamSettings(): void {
    const st = this.deps.getSettings().stream;
    if (!st.enabled) {
      if (this.stream) {
        this.stream.disconnect();
        this.streamOff?.();
        this.streamOff = null;
        this.stream = null;
      }
      if (this.state.stream.state !== 'idle') this.set({ stream: { state: 'idle' } });
      return;
    }
    if (!this.stream) {
      this.stream = (this.deps.createStream ?? (() => new StreamOut()))();
      this.streamOff = this.stream.on('status', (status) => this.set({ stream: status }));
      if (this.link?.streams) this.stream.setStreams(this.link.streams);
    }
    this.stream.connect(st.url);
  }

  private async saveRecordingSnapshot(link: Link, quiet: boolean): Promise<void> {
    if (!link.recorder) return;
    try {
      const bytes = link.recorder.snapshot();
      const meta: RecordingMeta = {
        id: link.recordingId, createdAt: link.createdAt, endedAt: this.now().toISOString(), durationS: link.eegT || null, bytes: bytes.length,
        headset: this.state.muse.name ?? link.streams.eeg?.model ?? null,
        hasHeart: !!link.streams.chest_strap || !!link.streams.ppg,
        sessions: link.sessions.map((s) => ({ ...s })),
        label: this.state.muse.name ?? (link.heartOnly ? 'Chest strap' : 'Session'),
        imported: false,
      };
      await this.deps.persist.saveRecording(meta, bytes);
      link.lastSavedBytes = bytes.length;
    } catch (e) {
      if (!quiet) throw e;
    }
  }

  // ---- replay -------------------------------------------------------------------------------
  /**
   * Replay a recording through the real engine, by the same path as a live headset. `sessionId`
   * selects which stored session's runner to rebuild (default: the first in the file).
   */
  async startReplay(bytes: Uint8Array | ParsedRecording, opts: { label: string; sessionId?: string | null; speed?: 1 | 4 | 'fast' } = { label: 'Recording' }): Promise<void> {
    if (this.active) throw new Error('Stop the session first.');
    if ((opts.speed ?? this.deps.getSettings().replaySpeed) === 1) this.primeAudio();
    if (this.link) await this.disposeLink();
    const parsed = bytes instanceof Uint8Array ? readRecording(bytes) : bytes;
    const speed = opts.speed ?? this.deps.getSettings().replaySpeed;
    this.lastReplayInput = { parsed, label: opts.label, sessionId: opts.sessionId ?? null };
    const meta = (parsed.header.meta ?? {}) as { seed?: number; mains_hz?: 50 | 60 | null; engineOverrides?: Record<string, number | boolean>; heartOnly?: boolean };
    const link = this.newLink('replay', !!meta.heartOnly, { seed: typeof meta.seed === 'number' ? meta.seed : 1, mains: meta.mains_hz ?? null, overrides: meta.engineOverrides ?? {} });
    link.eegRate = parsed.header.clock.eegRateHz ?? 256;
    this.replayNotes = parsed.records
      .filter((r): r is Extract<typeof r, { kind: 'note' }> => r.kind === 'note')
      .map((r) => ({ tUs: r.tUs, json: (r.json ?? {}) as Record<string, unknown> }))
      .filter((n) => typeof n.json.type === 'string');
    this.replayWanted = opts.sessionId ?? null;
    if (this.replayWanted === null) {
      const first = this.replayNotes.find((n) => n.json.type === 'session_start');
      this.replayWanted = first ? String(first.json.id) : null;
    }
    const src = new ReplaySource(parsed, { speed });
    this.wire(link, src);
    this.lastDataWall = 0;
    this.set({ replay: { label: opts.label, speed, ended: false, error: null }, finished: null, notice: null });
    if (speed === 1 && this.deps.getSettings().soundOn) {
      try {
        await this.startAudio(this.deps.getSettings());
        this.audioActive = true;
      } catch {
        this.set({ notice: 'Sound could not start. The replay continues without it.' });
      }
    }
    void (async () => {
      try {
        await src.start();
        this.flushNotes(link, Infinity);
        this.waitForReplayToSettle(link);
      } catch (e) {
        this.set({ replay: { label: opts.label, speed, ended: true, error: e instanceof Error ? e.message : String(e) } });
      }
    })();
  }

  private flushNotes(link: Link, untilTUs: number): void {
    if (this.link !== link) return;
    while (this.replayNotes.length && this.replayNotes[0].tUs < untilTUs) {
      const n = this.replayNotes.shift() as { tUs: number; json: Record<string, unknown> };
      const j = n.json;
      if (j.type === 'marker' && j.marker) {
        this.push(link, (en) => en.pushMarker(j.marker as Marker));
      } else if (j.type === 'engine' && j.call) {
        this.push(link, (en) => applyEngineCall(en, j.call as EngineCall));
      } else if (j.type === 'session_start' && String(j.id) === this.replayWanted && !this.active) {
        const spec = j.spec as SessionSpec;
        void this.beginSession(link, spec, String(j.id), 'replay', Number(j.t)).catch((e: unknown) => this.set({ notice: e instanceof Error ? e.message : String(e) }));
      } else if (j.type === 'session_end' && this.active && String(j.id) === this.active.id) {
        if (this.active.runner && !this.active.runner.isFinished()) this.active.runner.stop(Number(j.t));
        void this.finishReplaySession();
      }
    }
  }

  /**
   * The replay has ended when the feed is finished AND the engine has handed back everything it was
   * sent. The worker answers messages in order, so an `info` request sent after the last push is a
   * barrier: its reply arrives after every frame those pushes produced. A timing guess (no frames
   * for a while, capped) remains only as a fallback for an engine that never answers.
   */
  private waitForReplayToSettle(link: Link): void {
    const settleMs = this.deps.replaySettleMs ?? 800;
    const fallbackMs = Math.max(settleMs, REPLAY_END_FALLBACK_MS);
    if (this.replayTimer) clearInterval(this.replayTimer);
    this.lastFrameWall = performance.now();
    let drained = false;
    this.push(link, (en) => {
      en.info().then(() => { drained = true; }, () => { drained = true; });
    });
    this.replayTimer = setInterval(() => {
      if (this.link !== link) return;
      if (!drained && performance.now() - this.lastFrameWall < fallbackMs) return;
      if (this.replayTimer) clearInterval(this.replayTimer);
      this.replayTimer = null;
      if (this.active) void this.finishReplaySession();
      this.releaseAudio();
      // From here every readout, the picture and the sound see no data: later frames are dropped.
      this.replayClosed = link;
      this.hub.reset();
      const r = this.state.replay;
      if (r) this.set({ replay: { ...r, ended: true } });
    }, 50);
  }

  private async finishReplaySession(): Promise<void> {
    if (this.active && this.active.mode === 'replay') await this.finishSession(false);
  }

  /** Play the same recording again, at another speed (1x with sound, 4x, or as fast as possible with no sound). */
  async replayAgain(speed: 1 | 4 | 'fast'): Promise<void> {
    const last = this.lastReplayInput;
    if (!last) return;
    await this.disposeLink();
    await this.startReplay(last.parsed, { label: last.label, sessionId: last.sessionId, speed });
  }

  /** Close a replay and return to the idle state. */
  async closeReplay(): Promise<void> {
    if (this.active?.mode === 'replay') {
      this.active.finishing = true;
      this.active = null;
    }
    this.replayNotes = [];
    this.lastReplayInput = null;
    await this.disposeLink();
    this.set({ session: null, finished: null, replay: null });
  }

  /** The engine's version and parameters, for the settings screen. Null until an engine is running. */
  getEngineInfo(): ControllerState['engineInfo'] {
    return this.state.engineInfo;
  }

  async shutdown(): Promise<void> {
    if (this.active) await this.finishSession(false);
    await this.disposeLink();
    this.releaseAudio();
    this.stream?.disconnect();
  }
}
