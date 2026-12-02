/**
 * The device-local store. Typed access to recordings, sessions, profiles and settings,
 * plus export, import and delete-everything. No network, no external service.
 */
import { parseProfile, type UserProfile } from '../training';
import { IdbBackend, type KvBackend } from './backend';
import { sessionSummaryCsv } from './csv';
import { normalizeResults, type Reflection, type SessionResults } from '../results';
import { DEFAULT_APP_SETTINGS, migrateSettings, type Appearance, type AppSettings, type Journal, type RecordingMeta, type RunningCheckpoint, type StoredSession } from './types';

/** Sessions saved before profiles, events and journals existed get safe defaults. */
function normalizeSession(s: StoredSession): StoredSession {
  return { ...s, profileId: s.profileId ?? 'local', cascadeEvents: s.cascadeEvents ?? [], journal: s.journal ?? null };
}

const SETTINGS_KEY = 'app';
/** Running-session checkpoints live in the settings store under this prefix, one per session id. */
const RUNNING_PREFIX = 'running:';

/** The session to keep from an interrupted run: ended at its last checkpoint, not completed. */
export function sessionFromCheckpoint(c: RunningCheckpoint, recordingId: string | null): StoredSession {
  return {
    id: c.id, kind: c.kind, startedAt: c.startedAt, endedAt: c.savedAt, programId: c.programId, programName: c.programName,
    state: null, recordingId, tStart: c.tStart, tEnd: c.tStart + c.elapsedS, record: null, keyRows: c.keyRows,
    settings: c.settings, completed: false, profileId: c.profileId, cascadeEvents: c.cascadeEvents, journal: null, notes: [],
    interrupted: true,
  };
}

export interface StorageUsage {
  recordings: number;
  recordingBytes: number;
  sessions: number;
  profiles: number;
  /** Browser-reported quota, when available. */
  quotaBytes: number | null;
  usedBytes: number | null;
}

export class Storage {
  private readonly kv: KvBackend;
  constructor(kv: KvBackend) {
    this.kv = kv;
  }
  /** The key-value backend, for modules with their own store (sleep nights). */
  get backend(): KvBackend {
    return this.kv;
  }

  // ---- settings -----------------------------------------------------------------------------
  async loadSettings(): Promise<AppSettings> {
    const s = await this.kv.get<Partial<AppSettings>>('settings', SETTINGS_KEY);
    return { ...DEFAULT_APP_SETTINGS, ...migrateSettings(s ?? {}), stream: { ...DEFAULT_APP_SETTINGS.stream, ...(s?.stream ?? {}) }, sleep: { ...DEFAULT_APP_SETTINGS.sleep, ...(s?.sleep ?? {}) }, version: 1 };
  }
  async saveSettings(s: AppSettings): Promise<void> {
    await this.kv.put('settings', SETTINGS_KEY, s);
  }

  // ---- progress (readiness readings, assessments, tags, check-ins) ---------------------------
  /** One record per person, kept in the settings store under `progress:<profileId>`. */
  async loadProgress<T>(profileId: string): Promise<T | null> {
    return (await this.kv.get<T>('settings', `progress:${profileId}`)) ?? null;
  }
  async saveProgress<T>(profileId: string, data: T): Promise<void> {
    await this.kv.put('settings', `progress:${profileId}`, data);
  }

  // ---- profiles -----------------------------------------------------------------------------
  async listProfiles(): Promise<UserProfile[]> {
    return this.kv.getAll<UserProfile>('profiles');
  }
  async getProfile(userId: string): Promise<UserProfile | null> {
    return (await this.kv.get<UserProfile>('profiles', userId)) ?? null;
  }
  async saveProfile(p: UserProfile): Promise<void> {
    await this.kv.put('profiles', p.userId, p);
  }
  /** Delete a profile and every session that belongs to it (recordings go with their last session). */
  async deleteProfile(userId: string): Promise<void> {
    for (const s of await this.listSessions(userId)) await this.deleteSession(s.id);
    await this.kv.delete('settings', `progress:${userId}`);
    await this.kv.delete('profiles', userId);
  }
  exportProfileJson(p: UserProfile, appearance?: Partial<Appearance>): string {
    // The look travels with the person; the training profile format is unchanged.
    return JSON.stringify(appearance ? { ...p, hbAppearance: appearance } : p, null, 2);
  }
  /** The look stored in a profile file, if it has one. */
  static appearanceOf(text: string): Partial<Appearance> | null {
    try {
      const a = (JSON.parse(text) as { hbAppearance?: unknown }).hbAppearance;
      return a && typeof a === 'object' ? (a as Partial<Appearance>) : null;
    } catch {
      return null;
    }
  }
  /** Parse and store a profile file. Throws with a plain message if it is not a profile. */
  async importProfileJson(text: string): Promise<UserProfile> {
    let p: UserProfile;
    try {
      p = parseProfile(text);
    } catch (e) {
      throw new Error(e instanceof Error ? e.message : 'not a Cohereah profile');
    }
    if (typeof p.userId !== 'string' || !p.userId) throw new Error('the profile file has no user id');
    await this.saveProfile(p);
    return p;
  }

  // ---- recordings ---------------------------------------------------------------------------
  async saveRecording(meta: RecordingMeta, bytes: Uint8Array): Promise<void> {
    // Both writes start at once: a page that is closing (reload, Android stopping a hidden tab)
    // may get only one turn of the event loop, and the second of two chained writes would be lost.
    await Promise.all([this.kv.put('recordings', meta.id, bytes), this.kv.put('recordingMeta', meta.id, { ...meta, bytes: bytes.length })]);
  }
  async listRecordings(): Promise<RecordingMeta[]> {
    const all = await this.kv.getAll<RecordingMeta>('recordingMeta');
    return all.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }
  async getRecordingMeta(id: string): Promise<RecordingMeta | null> {
    return (await this.kv.get<RecordingMeta>('recordingMeta', id)) ?? null;
  }
  async getRecordingBytes(id: string): Promise<Uint8Array | null> {
    const b = await this.kv.get<Uint8Array>('recordings', id);
    return b ? new Uint8Array(b) : null;
  }
  async deleteRecording(id: string): Promise<void> {
    await this.kv.delete('recordings', id);
    await this.kv.delete('recordingMeta', id);
  }

  // ---- sessions -----------------------------------------------------------------------------
  async saveSession(s: StoredSession): Promise<void> {
    await this.kv.put('sessions', s.id, s);
  }
  /** Sessions, newest first. Pass a profile id to list one person's sessions only. */
  async listSessions(profileId?: string): Promise<StoredSession[]> {
    const all = (await this.kv.getAll<StoredSession>('sessions')).map(normalizeSession);
    const mine = profileId === undefined ? all : all.filter((x) => x.profileId === profileId);
    return mine.sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
  }
  async getSession(id: string): Promise<StoredSession | null> {
    const s = await this.kv.get<StoredSession>('sessions', id);
    return s ? normalizeSession(s) : null;
  }
  /** Save the journal entry of a session (null removes it). */
  async saveJournal(id: string, journal: Journal | null): Promise<StoredSession | null> {
    const s = await this.getSession(id);
    if (!s) return null;
    const next = { ...s, journal };
    await this.saveSession(next);
    return next;
  }
  /** Delete a session; its recording goes too when no other session refers to it. */
  async deleteSession(id: string): Promise<void> {
    const s = await this.getSession(id);
    await this.kv.delete('sessions', id);
    await this.kv.delete('results', id);
    if (s?.recordingId) {
      const others = (await this.listSessions()).filter((x) => x.recordingId === s.recordingId);
      if (!others.length) await this.deleteRecording(s.recordingId);
    }
  }
  // ---- running-session checkpoints (an interrupted session survives a reload) ----------------
  async saveRunning(c: RunningCheckpoint): Promise<void> {
    await this.kv.put('settings', RUNNING_PREFIX + c.id, c);
  }
  async clearRunning(id: string): Promise<void> {
    await this.kv.delete('settings', RUNNING_PREFIX + id);
  }
  /** Checkpoints left behind, newest first. Pass a profile id for one person's only. */
  async listRunning(profileId?: string): Promise<RunningCheckpoint[]> {
    const keys = (await this.kv.keys('settings')).filter((k) => k.startsWith(RUNNING_PREFIX));
    const out: RunningCheckpoint[] = [];
    for (const k of keys) {
      const c = await this.kv.get<RunningCheckpoint>('settings', k);
      if (c && c.version === 1 && (profileId === undefined || c.profileId === profileId)) out.push(c);
    }
    return out.sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
  }
  /** The recording that holds a session, by the session refs in the recording metadata. */
  private async recordingOf(sessionId: string): Promise<RecordingMeta | null> {
    const metas = await this.kv.getAll<RecordingMeta>('recordingMeta');
    return metas.find((m) => m.sessions.some((s) => s.sessionId === sessionId)) ?? null;
  }
  /** Keep an interrupted session: saved as a session marked interrupted, and the checkpoint removed. */
  async keepInterrupted(id: string): Promise<StoredSession | null> {
    const c = await this.kv.get<RunningCheckpoint>('settings', RUNNING_PREFIX + id);
    if (!c) return null;
    const rec = await this.recordingOf(id);
    const s = sessionFromCheckpoint(c, rec?.id ?? null);
    await this.saveSession(s);
    await this.clearRunning(id);
    return s;
  }
  /**
   * Discard an interrupted session. Its recording goes too when it holds no other session and no
   * saved session refers to it.
   */
  async discardInterrupted(id: string): Promise<void> {
    const rec = await this.recordingOf(id);
    await this.clearRunning(id);
    if (rec && rec.sessions.every((s) => s.sessionId === id)) {
      const users = (await this.listSessions()).filter((x) => x.recordingId === rec.id);
      if (!users.length) await this.deleteRecording(rec.id);
    }
  }

  // ---- session results (app/src/results; a stable record the progress module reads) ----------
  async saveResults(r: SessionResults): Promise<void> {
    await this.kv.put('results', r.sessionId, r);
  }
  async getResults(sessionId: string): Promise<SessionResults | null> {
    const r = await this.kv.get<SessionResults>('results', sessionId);
    return r ? normalizeResults(r) : null;
  }
  /** Results records, newest first. Pass a profile id for one person's only. */
  async listResults(profileId?: string): Promise<SessionResults[]> {
    const all = (await this.kv.getAll<SessionResults>('results')).map(normalizeResults);
    const mine = profileId === undefined ? all : all.filter((x) => x.profileId === profileId);
    return mine.sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
  }
  /** Save the "how refreshed" reflection of a session's results (null removes it). */
  async saveReflection(sessionId: string, reflection: Reflection | null): Promise<SessionResults | null> {
    const r = await this.getResults(sessionId);
    if (!r) return null;
    const next = { ...r, reflection };
    await this.saveResults(next);
    return next;
  }

  sessionCsv(s: StoredSession): string {
    return sessionSummaryCsv(s);
  }

  // ---- data management ----------------------------------------------------------------------
  async usage(): Promise<StorageUsage> {
    const metas = await this.kv.getAll<RecordingMeta>('recordingMeta');
    let quotaBytes: number | null = null;
    let usedBytes: number | null = null;
    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        quotaBytes = est.quota ?? null;
        usedBytes = est.usage ?? null;
      }
    } catch {
      /* not available */
    }
    return {
      recordings: metas.length,
      recordingBytes: metas.reduce((a, m) => a + m.bytes, 0),
      sessions: (await this.kv.keys('sessions')).length,
      profiles: (await this.kv.keys('profiles')).length,
      quotaBytes,
      usedBytes,
    };
  }
  /** Remove every recording, session, profile and setting from this device. */
  async deleteEverything(): Promise<void> {
    await this.kv.clearAll();
  }
}

export function createStorage(): Storage {
  return new Storage(new IdbBackend());
}
