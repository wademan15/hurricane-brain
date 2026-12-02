/**
 * Your own music as feedback: during a program session, a track the person chooses plays and its
 * loudness follows the session's reward level. Reach the target and the music swells to full;
 * drift away and it settles to a soft floor. It moves only when the reward level moves, and it
 * rests at the floor whenever the reward is paused or null.
 *
 * The chosen file is kept on this device (IndexedDB) and never leaves it.
 */

export interface MediaFeedbackSettings {
  on: boolean;
  /** Loudness when the reward is at zero, 0..0.8 of full. */
  floor: number;
  /** Full loudness, 0..1. */
  volume: number;
  /** File name shown in Settings (the file itself is stored separately). */
  fileName: string | null;
}

export const DEFAULT_MEDIA_FEEDBACK: MediaFeedbackSettings = { on: false, floor: 0.2, volume: 0.8, fileName: null };

const clamp = (x: unknown, lo: number, hi: number, d: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);

export function sanitizeMediaFeedback(s: Partial<MediaFeedbackSettings> | null | undefined): MediaFeedbackSettings {
  const D = DEFAULT_MEDIA_FEEDBACK;
  return { on: s?.on === true, floor: clamp(s?.floor, 0, 0.8, D.floor), volume: clamp(s?.volume, 0, 1, D.volume), fileName: typeof s?.fileName === 'string' ? s.fileName : null };
}

/** Loudness for a reward level (0..1) or null (paused). */
export function mediaGain(level: number | null, s: MediaFeedbackSettings): number {
  const l = level === null || !Number.isFinite(level) ? 0 : Math.min(1, Math.max(0, level));
  return s.volume * (s.floor + (1 - s.floor) * l);
}

// ---------------------------------------------------------------- the file, kept on the device
const DB = 'cohereah-media';
const STORE = 'files';
const KEY = 'feedback-track';

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export async function saveMediaFile(file: Blob): Promise<void> {
  const db = await open();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(file, KEY);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
  db.close();
}

export async function loadMediaFile(): Promise<Blob | null> {
  if (typeof indexedDB === 'undefined') return null;
  const db = await open();
  const out = await new Promise<Blob | null>((res, rej) => {
    const r = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
    r.onsuccess = () => res((r.result as Blob | undefined) ?? null);
    r.onerror = () => rej(r.error);
  });
  db.close();
  return out;
}

export async function clearMediaFile(): Promise<void> {
  const db = await open();
  await new Promise<void>((res) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(KEY);
    tx.oncomplete = () => res();
    tx.onerror = () => res();
  });
  db.close();
}

export interface MediaWatchState {
  sessionId: string | null;
  /** The program session's smoothed reward level, or null when paused, gated or not a program. */
  level: number | null;
  program: boolean;
}

export interface MediaBridgeDeps {
  subscribe: (fn: () => void) => () => void;
  read: () => MediaWatchState;
  settings: () => MediaFeedbackSettings;
}

/** Plays the person's track during program sessions, its loudness following the reward. */
export class MediaBridge {
  private el: HTMLAudioElement | null = null;
  private url: string | null = null;
  private session: string | null = null;
  private startedAt = 0;
  private off: (() => void) | null = null;
  private readonly deps: MediaBridgeDeps;
  constructor(deps: MediaBridgeDeps) {
    this.deps = deps;
  }
  start(): void {
    if (this.off) return;
    this.off = this.deps.subscribe(() => void this.update());
  }
  stop(): void {
    this.off?.();
    this.off = null;
    this.end();
  }
  private end(): void {
    if (this.el) {
      const el = this.el;
      // Fade out over two seconds, never a cut.
      const v0 = el.volume;
      const t0 = performance.now();
      const step = () => {
        const u = Math.min(1, (performance.now() - t0) / 2000);
        el.volume = v0 * (1 - u) * (1 - u);
        if (u < 1) requestAnimationFrame(step);
        else el.pause();
      };
      requestAnimationFrame(step);
    }
    this.el = null;
    if (this.url) setTimeout((u: string) => URL.revokeObjectURL(u), 3000, this.url);
    this.url = null;
    this.session = null;
  }
  private async update(): Promise<void> {
    const st = this.deps.read();
    const s = this.deps.settings();
    if (!s.on || !st.sessionId || !st.program) {
      if (this.session) this.end();
      return;
    }
    if (this.session !== st.sessionId) {
      this.end();
      this.session = st.sessionId;
      const file = await loadMediaFile().catch(() => null);
      if (!file || this.session !== st.sessionId) return;
      this.url = URL.createObjectURL(file);
      const el = new Audio(this.url);
      el.loop = true;
      el.volume = 0;
      this.el = el;
      this.startedAt = performance.now();
      void el.play().catch(() => undefined);
    }
    // The track arrives over four seconds, then follows the reward.
    const u = Math.min(1, (performance.now() - this.startedAt) / 4000);
    if (this.el) this.el.volume = mediaGain(st.level, s) * (0.5 - 0.5 * Math.cos(Math.PI * u));
  }
}
