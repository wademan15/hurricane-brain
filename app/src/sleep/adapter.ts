/**
 * The small adapter the session controller calls for a sleep night. The controller runs an
 * ordinary free session (recording, engine, sound) and hands this adapter every frame of it;
 * the adapter owns everything sleep-specific. Controller side: `startSleep(hooks)`, one line in
 * `onFrame`, one call in `finishSession` (see controller.ts, "sleep").
 */
import type { Frame } from '../engine/frames';
import type { Storage } from '../storage/storage';
import type { SleepSettings, StoredSession } from '../storage/types';
import { SleepSession, type SleepNight } from './session';
import { SleepStore } from './store';
import type { SleepOutput } from './types';

/** What the controller calls. Kept minimal so the controller edit stays small. */
export interface SleepRunHooks {
  begin(info: { sessionId: string; tStart: number; startedAt: string; recordingId: string | null }): void;
  push(f: Frame): void;
  end(info: { tEnd: number; endedAt: string; session: StoredSession | null }): Promise<void>;
}

export interface SleepAdapterDeps {
  settings: () => SleepSettings;
  profileId: () => string;
  storage: Storage;
  /** Sound hook: receives every output (asleep for smart fade, wakeRise for the wake-up rise). */
  onOutput?: (o: SleepOutput, settings: SleepSettings) => void;
}

export interface SleepAdapterState {
  running: boolean;
  output: SleepOutput | null;
  windowEndT: number | null;
  tStart: number | null;
  /** The night saved last (for the results screen). */
  lastNightId: string | null;
  error: string | null;
}

export class SleepAdapter implements SleepRunHooks {
  readonly store: SleepStore;
  private readonly deps: SleepAdapterDeps;
  private session: SleepSession | null = null;
  private info: { sessionId: string; tStart: number; startedAt: string; recordingId: string | null } | null = null;
  private settingsAtStart: SleepSettings | null = null;
  private state: SleepAdapterState = { running: false, output: null, windowEndT: null, tStart: null, lastNightId: null, error: null };
  private readonly listeners = new Set<() => void>();
  /** Usual heart rate from earlier nights, looked up before the night starts. */
  private usualHr: number | null = null;

  constructor(deps: SleepAdapterDeps) {
    this.deps = deps;
    this.store = new SleepStore(deps.storage.backend);
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getState = (): SleepAdapterState => this.state;
  private set(p: Partial<SleepAdapterState>): void {
    this.state = { ...this.state, ...p };
    for (const l of [...this.listeners]) l();
  }

  /** Call before `controller.startSleep(adapter)`: looks up the person's usual heart rate. */
  async prepare(): Promise<void> {
    const s = this.deps.settings();
    this.usualHr = s.usualHrBpm ?? (await this.store.usualHr(this.deps.profileId()).catch(() => null));
  }

  begin(info: { sessionId: string; tStart: number; startedAt: string; recordingId: string | null }): void {
    const s = { ...this.deps.settings(), usualHrBpm: this.deps.settings().usualHrBpm ?? this.usualHr };
    this.settingsAtStart = s;
    this.info = info;
    this.session = new SleepSession({ tStart: info.tStart, startedAt: info.startedAt, settings: s });
    let lastSec = -1;
    this.session.subscribe((o) => {
      this.deps.onOutput?.(o, s);
      // The screen needs no more than one update every few seconds overnight.
      const sec = Math.floor(o.t / 5);
      if (sec !== lastSec) {
        lastSec = sec;
        this.set({ output: o });
      }
    });
    this.set({ running: true, output: this.session.output(), windowEndT: this.session.windowEndT, tStart: info.tStart, error: null });
  }

  push(f: Frame): void {
    this.session?.push(f);
  }

  async end(info: { tEnd: number; endedAt: string; session: StoredSession | null }): Promise<void> {
    const ss = this.session;
    const meta = this.info;
    this.session = null;
    this.info = null;
    if (!ss || !meta) return;
    const night: SleepNight = ss.finish(info.tEnd, {
      id: `n_${meta.sessionId}`, profileId: this.deps.profileId(), sessionId: meta.sessionId, endedAt: info.endedAt, recordingId: meta.recordingId,
    });
    try {
      await this.store.save(night);
      if (!(this.settingsAtStart ?? this.deps.settings()).keepRaw && meta.recordingId) await this.releaseRaw(meta.recordingId, info.session);
      this.set({ running: false, lastNightId: night.id });
    } catch (e) {
      this.set({ running: false, error: `The night could not be saved on this device: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  /** Raw keep off: drop the recording, unless another session still refers to it. */
  private async releaseRaw(recordingId: string, session: StoredSession | null): Promise<void> {
    const st = this.deps.storage;
    const others = (await st.listSessions()).filter((x) => x.recordingId === recordingId && x.id !== session?.id);
    if (session) await st.saveSession({ ...session, recordingId: null });
    if (!others.length) await st.deleteRecording(recordingId);
  }
}
