/**
 * Standalone tap-unlocked preview player for the recorded sound library.
 *
 * Works anywhere (Settings, SoundMixer with session sound muted or stopped, Train) without
 * depending on the session's AudioWorklet. Creates and resumes its AudioContext synchronously
 * inside the user's tap so mobile browsers (Android Chrome) allow playback immediately.
 */
import { librarySound } from './catalog.ts';
import { LibraryPlayer } from './player.ts';

export interface LibraryPreviewState {
  id: string | null;
  status: 'idle' | 'loading' | 'playing';
}

const IDLE: LibraryPreviewState = { id: null, status: 'idle' };

let ctx: AudioContext | null = null;
let player: LibraryPlayer | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let state: LibraryPreviewState = IDLE;
const subs = new Set<() => void>();

function emit(next: LibraryPreviewState): void {
  if (state.id === next.id && state.status === next.status) return;
  state = next;
  for (const cb of subs) cb();
}

function baseUrl(): string {
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  return `${base}sounds/`;
}

function ensurePlayer(): LibraryPlayer | null {
  if (typeof AudioContext === 'undefined') return null;
  if (!ctx || ctx.state === 'closed') {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    player = null;
  }
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
  if (!player) {
    player = new LibraryPlayer(ctx, ctx.destination, { baseUrl: baseUrl(), seed: 7 });
  }
  return player;
}

function stopTimer(): void {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

function tick(): void {
  if (!player) {
    stopTimer();
    emit(IDLE);
    return;
  }
  player.update(null, null, 1, false);
  const active = player.previewing();
  if (!active) {
    stopTimer();
    emit(IDLE);
    return;
  }
  const entry = player.debug().find((v) => v.state === 'preview' && v.sound === active);
  const status: LibraryPreviewState['status'] = entry && entry.loaded ? 'playing' : 'loading';
  emit({ id: active, status });
}

/** Toggle preview of a recorded library sound without selecting it. Call from a user click/tap. */
export function toggleLibraryPreview(id: string, seconds?: number): void {
  if (state.id === id && state.status !== 'idle') {
    stopLibraryPreview();
    return;
  }
  if (!librarySound(id)) {
    stopLibraryPreview();
    return;
  }
  const p = ensurePlayer();
  if (!p) return;
  p.previewSound(id, seconds);
  p.update(null, null, 1, false);
  const entry = p.debug().find((v) => v.state === 'preview' && v.sound === id);
  emit({ id, status: entry && entry.loaded ? 'playing' : 'loading' });
  stopTimer();
  timer = setInterval(tick, 100);
}

/** Stop any active preview cleanly. */
export function stopLibraryPreview(): void {
  stopTimer();
  if (player) {
    player.stopPreview();
    player.update(null, null, 0, false);
  }
  emit(IDLE);
}

export function libraryPreviewState(): LibraryPreviewState {
  return state;
}

export function subscribeLibraryPreview(cb: () => void): () => void {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
}
