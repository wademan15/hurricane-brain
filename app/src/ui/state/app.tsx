/**
 * Wiring of the app's services, and the hooks the screens use. `createServices` is the one
 * place that imports the real engine client.
 */
import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AudioEngine } from '../../audio';
import { createEngineClient } from '../../engine';
import { createStorage, heartTrainingSettings, type Appearance, type AppSettings, type Storage } from '../../storage';
import { ProgressService } from '../../progress';
import type { UserProfile } from '../../training';
import { getProgram } from '../../training';
import { APP_VERSION, SessionController } from '../session/controller';
import { SessionCheckpointer } from '../session/checkpoint';
import { withHistory } from '../../results';
import { CouplingService } from '../../coupling';
import { setSideBusLevels } from '../../audio/side-bus';
import { DEFAULT_AUDIO_SETTINGS } from '../../audio/settings';
import { ClenchDetector, sanitizeHandsFree, CueBridge, CuePlayer, MediaBridge, ReminderService, VoiceBridge, keepVoiceOffline, moodForFamily, VOICE_PARAMS, moodForTarget, sanitizeCueSettings, speaker, sanitizeMediaFeedback, sanitizeReminders, sanitizeVoiceGuide } from '../../cues';
import type { FrameHub } from '../session/hub';
import type { PendingStart } from './start';
import { ProfileStore, Store, SettingsStore, profileAfterSession, profileWithJournal, type ProfileEntry } from './stores';

export interface Services {
  controller: SessionController;
  storage: Storage;
  settings: SettingsStore;
  profile: ProfileStore;
  /** Frames as the hurricane and spectrum read them. */
  view: FrameHub;
  /** A session waiting on the get-ready (fit coaching) screen. */
  pending: Store<PendingStart | null>;
  /** Morning readings, assessments, tags, check-ins (heart training and progress). */
  progress: ProgressService;
  /** Gentle cue sounds (app/src/cues). */
  cues: CuePlayer;
  /** Practice reminders. */
  reminders: ReminderService;
  /** Heart-brain coupling, live (app/src/coupling). */
  coupling: CouplingService;
}

export async function createServices(storage: Storage = createStorage()): Promise<Services> {
  const loaded = await storage.loadSettings();
  const profiles = await storage.listProfiles();
  const settings = new SettingsStore(loaded, (s) => storage.saveSettings(s));
  const profile = new ProfileStore(profiles, settings, { save: (p) => storage.saveProfile(p), remove: (id) => storage.deleteProfile(id) });
  // Created before the controller so its heart log is listening; the hub is attached below.
  let progress: ProgressService | null = null;
  const controller: SessionController = new SessionController({
    createEngine: createEngineClient,
    createAudio: () => new AudioEngine({ settings: { ...settings.get().audio, bloomChance: settings.get().chanceDriver } }),
    getSettings: settings.get,
    getProfile: profile.get,
    getProfileInfo: () => profile.info(profile.get()?.userId),
    persist: {
      saveRecording: (meta, bytes) => storage.saveRecording(meta, bytes),
      saveSession: (s) => storage.saveSession(s),
      sessionFinished: async (record) => {
        const p = profile.get();
        if (p) await profile.put(profileAfterSession(p, record, new Date().toISOString()));
        await progress?.sessionFinished(record).catch((e) => console.error('could not save progress', e));
      },
      sessionJournal: async (sessionId, journal) => {
        const p = profile.get();
        if (p) await profile.put(profileWithJournal(p, sessionId, journal));
      },
      saveResults: async (r) => {
        const full = withHistory(r, await storage.listResults(r.profileId));
        await storage.saveResults(full);
        return full;
      },
      saveReflection: async (sessionId, r) => {
        await storage.saveReflection(sessionId, r);
      },
    },
  });
  let last = settings.get();
  const busLevels = (a: typeof last.audio) => setSideBusLevels(a?.masterDb ?? DEFAULT_AUDIO_SETTINGS.masterDb, a?.ceilingDb ?? DEFAULT_AUDIO_SETTINGS.ceilingDb);
  busLevels(last.audio);
  settings.subscribe(() => {
    const now = settings.get();
    if (now.audio !== last.audio) busLevels(now.audio);
    if (now.audio !== last.audio || now.chanceDriver !== last.chanceDriver || now.headsetFeedback !== last.headsetFeedback) controller.applyAudioSettings();
    if (now.stream !== last.stream) controller.applyStreamSettings();
    last = now;
  });
  controller.applyStreamSettings();
  // A running live session is written every few seconds, so a reload does not lose it.
  new SessionCheckpointer({
    source: controller,
    store: storage,
    getSettings: settings.get,
    getProfileId: () => profile.get()?.userId ?? 'local',
    getAgeGroup: () => profile.info(profile.get()?.userId)?.ageGroup ?? null,
    appVersion: APP_VERSION,
  });
  const view = controller.hub;
  progress = new ProgressService(storage, () => profile.get()?.userId ?? null, controller.hub, () => heartTrainingSettings(settings.get()).coherenceLevel);
  void progress.load();
  let lastProfile = profile.get()?.userId ?? null;
  profile.subscribe(() => {
    const id = profile.get()?.userId ?? null;
    if (id !== lastProfile) {
      lastProfile = id;
      void progress?.load();
    }
  });
  const cues = new CuePlayer(() => sanitizeCueSettings(settings.get().cues));
  const bridge = new CueBridge({
    subscribe: controller.subscribe,
    read: () => {
      const st = controller.getState();
      const live = st.session && st.session.mode === 'live' ? st.session : null;
      return { sessionId: live?.id ?? null, heard: !!live?.opening?.heard && st.soundOn, settled: !!live?.opening?.settled && st.soundOn, blockIndex: live?.output?.blockIndex ?? null, checkFit: live?.checkFit ?? false, battery: st.muse.battery, completed: live?.completed ?? false };
    },
    lowBatteryPct: () => settings.get().fitCheck?.lowBatteryPct ?? 20,
    play: (id) => void cues.play(id),
  });
  bridge.start();
  let preparedFor: string | null = null;
  controller.subscribe(() => {
    const id = controller.getState().session?.id ?? null;
    if (id !== null && id !== preparedFor) void cues.prepare();
    preparedFor = id;
  });
  const liveSession = () => {
    const st = controller.getState().session;
    return st && st.mode === 'live' ? st : null;
  };
  const voiceMood = (v: ReturnType<typeof liveSession>) => {
    if (v?.target) return moodForTarget(v.target);
    const program = v?.programId ? getProgram(v.programId) : undefined;
    return program ? moodForFamily(program.family) : 'calm';
  };
  new VoiceBridge({
    subscribe: controller.subscribe,
    read: () => {
      const v = liveSession();
      return { sessionId: v?.id ?? null, spoken: v?.spoken !== false && !!v, guidance: v ? (v.tether ?? v.guidance) : null, mood: voiceMood(v) };
    },
    settings: () => sanitizeVoiceGuide(settings.get().voiceGuide),
  }).start();
  // Hands-free: jaw-clench gestures during live sessions.
  let clench: { det: ClenchDetector; sens: number } | null = null;
  controller.subscribeRaw((e) => {
    if (e.kind !== 'eeg' || e.link !== 'live') return;
    const hf = sanitizeHandsFree(settings.get().handsFree);
    const v = liveSession();
    if (!hf.on || !v) return;
    if (!clench || clench.sens !== hf.sensitivity) clench = { det: new ClenchDetector(hf.sensitivity), sens: hf.sensitivity };
    for (const g of clench.det.push(e.firstIndex / e.rateHz, e.rateHz, e.nChannels, e.samples)) {
      const act = g === 'double' ? hf.double : hf.hold;
      if (act === 'mark') {
        controller.addNote('marked moment');
        void cues.play('mark');
      } else if (act === 'repeat_guidance') {
        const text = v.tether ?? v.guidance;
        if (text) void speaker.say(text, voiceMood(v), { ...sanitizeVoiceGuide(settings.get().voiceGuide), on: true });
      }
    }
  });
  new MediaBridge({
    subscribe: controller.subscribe,
    read: () => {
      const v = liveSession();
      const r = v?.output?.reward;
      return { sessionId: v && !v.completed ? v.id : null, program: v?.kind === 'program', level: r && !r.gated ? r.level : null };
    },
    settings: () => sanitizeMediaFeedback(settings.get().mediaFeedback),
  }).start();
  const reminders = new ReminderService({ getReminders: () => sanitizeReminders(settings.get().reminders), playCue: () => void cues.play('reminder'), title: 'Cohereah', icon: './icon-192.png' });
  reminders.refresh();
  let keptVoice = '';
  let keepTimer: ReturnType<typeof setTimeout> | null = null;
  const keepVoice = () => {
    const v = sanitizeVoiceGuide(settings.get().voiceGuide);
    const now = v.on ? v.voice : '';
    if (now === keptVoice) return;
    keptVoice = now;
    if (keepTimer) clearTimeout(keepTimer);
    keepTimer = setTimeout(() => keepVoiceOffline(v), VOICE_PARAMS.keepAfterS * 1000);
  };
  keepVoice();
  settings.subscribe(keepVoice);
  let lastReminders = settings.get().reminders;
  settings.subscribe(() => {
    if (settings.get().reminders !== lastReminders) {
      lastReminders = settings.get().reminders;
      reminders.refresh();
    }
  });
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && reminders.refresh());
  const coupling = new CouplingService({ subscribeFrames: (fn) => controller.hub.subscribe(fn), subscribeRaw: (fn) => controller.subscribeRaw(fn) });
  return { controller, storage, settings, profile, view, pending: new Store<PendingStart | null>(null), progress, cues, reminders, coupling };
}

export const ServicesContext = createContext<Services | null>(null);

export function ServicesProvider({ services, children }: { services: Services; children: ReactNode }) {
  return <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>;
}

/** The active person's progress data (null before it loads or with no profile). */
export function useProgress() {
  const { progress } = useServices();
  return useSyncExternalStore(progress.subscribe, progress.get);
}

export function useCoupling() {
  const { coupling } = useServices();
  return useSyncExternalStore(coupling.subscribe, coupling.get);
}

export function useServices(): Services {
  const s = useContext(ServicesContext);
  if (!s) throw new Error('ServicesProvider is missing');
  return s;
}

export function useController() {
  const { controller } = useServices();
  return useSyncExternalStore(controller.subscribe, controller.getState);
}

export function useSettings(): AppSettings {
  const { settings } = useServices();
  return useSyncExternalStore(settings.subscribe, settings.get);
}

export function useProfile(): UserProfile | null {
  const { profile } = useServices();
  return useSyncExternalStore(profile.subscribe, profile.get);
}

/** Everyone who uses this device, with their names and age groups. */
export function useProfiles(): ProfileEntry[] {
  const { profile } = useServices();
  return useSyncExternalStore(profile.all.subscribe, profile.all.get);
}

/** The active person's name and age group (a default when there is no profile yet). */
/** The active person's look, every default filled in. */
export function useAppearance(): Appearance {
  const { profile } = useServices();
  const p = useProfile();
  const s = useSettings();
  return useMemo(() => profile.appearance(p?.userId), [profile, p?.userId, s.profileInfo, s.appearanceBase]);
}

export function useProfileInfo() {
  const { profile } = useServices();
  const p = useProfile();
  const s = useSettings();
  void s.profileInfo;
  return profile.info(p?.userId);
}

/** Load something async once (and again when `deps` change). */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    load().then(
      (data) => alive && setState({ data, error: null, loading: false }),
      (e: unknown) => alive && setState({ data: null, error: e instanceof Error ? e.message : String(e), loading: false }),
    );
    return () => {
      alive = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}
