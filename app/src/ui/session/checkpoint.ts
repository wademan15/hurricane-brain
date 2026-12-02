/**
 * Keeps a running live session on the device while it runs, so a reload, a pull to refresh or a
 * phone that stops the tab does not throw it away silently (QA review, reload mid-session).
 *
 * Every SESSION_CHECKPOINT_S seconds, and whenever the page is hidden or closed, the session's
 * header, its per-second key rows and its cascade events are written as a checkpoint. When the
 * session ends normally the checkpoint is removed (the controller saves the full session). A
 * checkpoint found at start-up therefore belongs to an interrupted session: Home offers to keep
 * it or discard it.
 *
 * Nothing here measures anything. The key rows and cascade events are built from the engine's
 * frames by the same code the controller uses (KeyRowSampler, CascadeLogger), so a kept
 * interrupted session holds the same values the finished one would have held up to that time.
 * The raw samples are in the session's recording, which the controller writes on the same page
 * events.
 */
import type { AudioEngine } from '../../audio';
import { DEFAULT_AUDIO_SETTINGS, mergeSettings } from '../../audio/settings.ts';
import type { Frame } from '../../engine/frames';
import type { AgeGroup, AppSettings, RunningCheckpoint, SessionSettings } from '../../storage';
import { VIZ_SMOOTHING } from '../../viz';
import { CascadeLogger } from './cascadeLog';
import { KeyRowSampler } from './keyrows';

/** How often a running session is written to storage, seconds. */
export const SESSION_CHECKPOINT_S = 10;

/** The part of the session controller the checkpointer reads. */
export interface CheckpointSource {
  getState(): {
    session: null | {
      id: string; kind: 'program' | 'free'; mode: 'live' | 'replay'; programId: string | null; programName: string;
      tStart: number; elapsedS: number; output: { reward: { level: number | null }; block: { id: string } | null } | null;
    };
    finished: null | { sessionId: string };
    engineInfo: { version: string; params: Record<string, number | string | boolean> } | null;
  };
  subscribe(fn: () => void): () => void;
  hub: { subscribe(fn: (f: Frame) => void): () => void };
  hasAudio(): boolean;
  getAudio(): AudioEngine;
}

export interface CheckpointStore {
  saveRunning(c: RunningCheckpoint): Promise<void>;
  clearRunning(id: string): Promise<void>;
}

export interface CheckpointDeps {
  source: CheckpointSource;
  store: CheckpointStore;
  getSettings: () => AppSettings;
  getProfileId: () => string;
  getAgeGroup: () => AgeGroup | null;
  appVersion: string;
  now?: () => Date;
  /** Timer hooks, for tests. */
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (h: unknown) => void;
  /** Page events (hidden, closing); default the document and window. Returns an unsubscribe. */
  onPageHide?: (fn: () => void) => () => void;
}

/** The settings that affect a measurement or its smoothing, as the controller stores them. */
export function sessionSettingsSnapshot(
  settings: AppSettings,
  audio: AudioEngine | null,
  engineInfo: { version: string; params: Record<string, number | string | boolean> } | null,
  ageGroup: AgeGroup | null,
  appVersion: string,
): SessionSettings {
  return {
    audio: audio?.getSettings() ?? mergeSettings(DEFAULT_AUDIO_SETTINGS, { ...settings.audio, bloomChance: settings.chanceDriver }),
    viz: { quality: settings.vizQuality, rampS: VIZ_SMOOTHING.RAMP_S, slowStaleS: VIZ_SMOOTHING.SLOW_STALE_S, heartStaleS: VIZ_SMOOTHING.HEART_STALE_S },
    mains: settings.mains,
    chanceDriver: settings.chanceDriver,
    responseSpeed: settings.responseSpeed,
    harmonicsCount: settings.harmonicsCount,
    reducedMotion: settings.reducedMotion,
    soundOnly: settings.soundOnly,
    ageGroup,
    engine: { version: engineInfo?.version ?? null, params: engineInfo?.params ?? null },
    engineOverrides: { ...settings.engineOverrides },
    appVersion,
  };
}

function defaultPageHide(fn: () => void): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return () => {};
  const onVis = () => { if (document.visibilityState === 'hidden') fn(); };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pagehide', fn);
  return () => {
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('pagehide', fn);
  };
}

interface Current {
  id: string;
  tStart: number;
  startedAt: string;
  settings: SessionSettings;
  sampler: KeyRowSampler;
  cascades: CascadeLogger;
  timer: unknown;
  offHide: () => void;
}

export class SessionCheckpointer {
  private readonly deps: CheckpointDeps;
  private cur: Current | null = null;
  /** Writes and removals run one after another, so a late write never lands after a removal. */
  private chain: Promise<void> = Promise.resolve();
  private readonly offState: () => void;
  private readonly offFrames: () => void;

  constructor(deps: CheckpointDeps) {
    this.deps = deps;
    this.offState = deps.source.subscribe(() => this.sync());
    this.offFrames = deps.source.hub.subscribe((f) => this.onFrame(f));
  }

  /** Wait for every queued write (tests). */
  flush(): Promise<void> {
    return this.chain;
  }

  dispose(): void {
    this.offState();
    this.offFrames();
    this.stopTimers();
    this.cur = null;
  }

  private now(): Date {
    return (this.deps.now ?? (() => new Date()))();
  }

  /** Follow the controller: begin on a new live session, end when it is gone. */
  private sync(): void {
    const st = this.deps.source.getState();
    const s = st.session && st.session.mode === 'live' ? st.session : null;
    if (this.cur && (!s || s.id !== this.cur.id)) this.end(this.cur.id);
    if (s && !this.cur) this.begin(s);
  }

  private begin(s: NonNullable<ReturnType<CheckpointSource['getState']>['session']>): void {
    const d = this.deps;
    const st = d.source.getState();
    const sampler = new KeyRowSampler();
    sampler.start(s.tStart);
    const startedAt = new Date(this.now().getTime() - Math.max(0, s.elapsedS) * 1000).toISOString();
    const settings = sessionSettingsSnapshot(d.getSettings(), d.source.hasAudio() ? d.source.getAudio() : null, st.engineInfo, d.getAgeGroup(), d.appVersion);
    const setI = d.setInterval ?? ((fn: () => void, ms: number) => setInterval(fn, ms));
    const cur: Current = {
      id: s.id, tStart: s.tStart, startedAt, settings, sampler, cascades: new CascadeLogger(),
      timer: null, offHide: () => {},
    };
    this.cur = cur;
    cur.timer = setI(() => this.write(), SESSION_CHECKPOINT_S * 1000);
    // A closing page may get only one more turn of the event loop: start that write at once rather
    // than behind a write still in flight. No removal can race it (the session is still running).
    cur.offHide = (d.onPageHide ?? defaultPageHide)(() => this.write(true));
    this.write();
  }

  private end(id: string): void {
    this.stopTimers();
    this.cur = null;
    this.chain = this.chain.then(() => this.deps.store.clearRunning(id)).catch(() => {});
  }

  private stopTimers(): void {
    const c = this.cur;
    if (!c) return;
    (this.deps.clearInterval ?? ((h: unknown) => clearInterval(h as ReturnType<typeof setInterval>)))(c.timer);
    c.offHide();
  }

  private onFrame(f: Frame): void {
    // The controller's state is current even before it notifies, so a session's first frames are kept.
    this.sync();
    const c = this.cur;
    if (!c || f.kind === 'fast' || f.t < c.tStart) return;
    const out = this.deps.source.getState().session?.output ?? null;
    c.sampler.reward = out ? out.reward.level : null;
    c.sampler.block = out?.block?.id ?? null;
    c.sampler.push(f);
    if (f.kind === 'slow') c.cascades.push(f);
  }

  /** The checkpoint for the session now running, or null. */
  checkpoint(): RunningCheckpoint | null {
    const c = this.cur;
    const s = this.deps.source.getState().session;
    if (!c || !s || s.id !== c.id) return null;
    return {
      version: 1, id: c.id, kind: s.kind, programId: s.programId, programName: s.programName, startedAt: c.startedAt,
      savedAt: this.now().toISOString(), tStart: c.tStart, elapsedS: Math.max(0, s.elapsedS), profileId: this.deps.getProfileId(),
      settings: c.settings, keyRows: c.sampler.rows.slice(), cascadeEvents: c.cascades.snapshot(),
    };
  }

  private write(now = false): void {
    const cp = this.checkpoint();
    if (!cp) return;
    if (now) {
      const p = this.deps.store.saveRunning(cp).catch((e) => console.warn('[checkpoint] could not save the running session', e));
      this.chain = Promise.all([this.chain, p]).then(() => {});
      return;
    }
    this.chain = this.chain.then(() => this.deps.store.saveRunning(cp)).catch((e) => console.warn('[checkpoint] could not save the running session', e));
  }
}
