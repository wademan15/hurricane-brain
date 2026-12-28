/**
 * Spoken guidance: the session's guidance read aloud by the chosen voice (voices.ts), so eyes-closed
 * practice needs no screen. Every line is a file made ahead of time and played through the shared
 * bus, under the person's master volume, with a little of the room every other sound sits in.
 * A line with no file stays on screen as text.
 */

import { resumeSideBus, sideBus } from '../audio/side-bus';
import { clipPath, DEFAULT_GUIDE_VOICE, GUIDE_VOICES, type GuideVoiceId, type VoiceMood } from './voices';

export const VOICE_PARAMS = {
  /** Share of the voice sent into the shared room. */
  spaceSend: 0.08,
  /** A line that is cut short by the next one, or by the end of the session, fades over this, s. */
  hushS: 0.5,
  /** A voice is stored for offline use once it has been the choice for this long, so trying all five does not download all five, s. */
  keepAfterS: 20,
  /** Lines kept decoded. */
  cache: 24,
} as const;

export interface VoiceGuideSettings {
  on: boolean;
  voice: GuideVoiceId;
  /** 0..1. */
  volume: number;
}

export const DEFAULT_VOICE_GUIDE: VoiceGuideSettings = { on: true, voice: DEFAULT_GUIDE_VOICE, volume: 0.85 };

export function sanitizeVoiceGuide(s: Partial<VoiceGuideSettings> | null | undefined): VoiceGuideSettings {
  const D = DEFAULT_VOICE_GUIDE;
  return {
    on: typeof s?.on === 'boolean' ? s.on : D.on,
    voice: GUIDE_VOICES.find((v) => v.id === s?.voice)?.id ?? D.voice,
    volume: typeof s?.volume === 'number' && Number.isFinite(s.volume) ? Math.min(1, Math.max(0, s.volume)) : D.volume,
  };
}

const soundsBase = (): string => `${(import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/'}sounds/`;

/** Plays spoken lines, one at a time: a new line fades the last one out. */
export class Speaker {
  private cache = new Map<string, Promise<AudioBuffer | null>>();
  private token = 0;
  private now: { src: AudioBufferSourceNode; gain: GainNode; done: () => void } | null = null;

  private load(ctx: AudioContext, path: string): Promise<AudioBuffer | null> {
    const hit = this.cache.get(path);
    if (hit) return hit;
    const p = fetch(soundsBase() + path)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((ab) => (ab ? ctx.decodeAudioData(ab) : null))
      .catch(() => null);
    this.cache.set(path, p);
    // A line that could not be read is asked for again next time.
    void p.then((b) => b ?? this.cache.delete(path));
    if (this.cache.size > VOICE_PARAMS.cache) this.cache.delete(this.cache.keys().next().value as string);
    return p;
  }

  /** Says a line. Resolves true once it has been heard to the end, false if there is no file or it was cut short. */
  async say(text: string, mood: VoiceMood, s: VoiceGuideSettings): Promise<boolean> {
    this.hush();
    if (!s.on || s.volume <= 0) return false;
    const token = this.token;
    const bus = sideBus() ? await resumeSideBus() : null;
    if (!bus) return false;
    const buffer = await this.load(bus.ctx, clipPath(s.voice, mood, text));
    if (!buffer || token !== this.token || bus.ctx.state !== 'running') return false;
    const src = bus.ctx.createBufferSource();
    const gain = bus.ctx.createGain();
    const send = bus.ctx.createGain();
    src.buffer = buffer;
    gain.gain.value = s.volume;
    send.gain.value = VOICE_PARAMS.spaceSend;
    src.connect(gain).connect(bus.input);
    gain.connect(send).connect(bus.space);
    return new Promise((resolve) => {
      const done = () => resolve(token === this.token);
      this.now = { src, gain, done };
      src.onended = () => {
        gain.disconnect();
        send.disconnect();
        if (this.now?.src === src) this.now = null;
        done();
      };
      src.start();
    });
  }

  /** Fades out the line being said, if any. */
  hush(overS: number = VOICE_PARAMS.hushS): void {
    this.token++;
    const n = this.now;
    this.now = null;
    if (!n) return;
    const t = n.src.context.currentTime;
    n.gain.gain.setValueAtTime(n.gain.gain.value, t);
    n.gain.gain.linearRampToValueAtTime(0, t + overS);
    n.src.stop(t + overS);
    n.done();
  }
}

/** The app's one speaker, so two lines never talk over each other. */
export const speaker = new Speaker();

/** Asks the offline worker to keep every line of a voice, so sessions speak without a connection. Skipped when the person is saving data. */
export function keepVoiceOffline(s: VoiceGuideSettings): void {
  if (!s.on || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
  void navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ type: 'keep-sounds', prefix: `sounds/voice/${s.voice}/` })).catch(() => undefined);
}

export interface VoiceWatchState {
  sessionId: string | null;
  spoken: boolean;
  guidance: string | null;
  mood: VoiceMood;
}

/** The text to speak for one change of state, or null. */
export function textToSpeak(prev: VoiceWatchState, next: VoiceWatchState): string | null {
  if (!next.sessionId || !next.spoken || !next.guidance) return null;
  if (prev.sessionId === next.sessionId && prev.guidance === next.guidance) return null;
  return next.guidance;
}

export interface VoiceBridgeDeps {
  subscribe: (fn: () => void) => () => void;
  read: () => VoiceWatchState;
  settings: () => VoiceGuideSettings;
}

/** Speaks guidance as it changes during a live session. */
export class VoiceBridge {
  private prev: VoiceWatchState;
  private off: (() => void) | null = null;
  private readonly deps: VoiceBridgeDeps;
  constructor(deps: VoiceBridgeDeps) {
    this.deps = deps;
    this.prev = deps.read();
  }
  start(): void {
    if (this.off) return;
    this.prev = this.deps.read();
    this.off = this.deps.subscribe(() => {
      const next = this.deps.read();
      const text = textToSpeak(this.prev, next);
      if (next.sessionId !== this.prev.sessionId && !next.sessionId) speaker.hush();
      this.prev = next;
      if (text) void speaker.say(text, next.mood, this.deps.settings());
    });
  }
  stop(): void {
    this.off?.();
    this.off = null;
  }
}
