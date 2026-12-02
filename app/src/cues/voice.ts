/**
 * Spoken guidance: the session's guidance read aloud in a slow, warm voice, so eyes-closed
 * practice needs no screen. Uses the device's own speech voices (nothing leaves the device).
 * The voice is slowed and lowered a little, the pace of someone speaking calmly to a friend.
 */

export interface VoiceGuideSettings {
  on: boolean;
  /** Speech rate, 0.6..1.1 (1 is the device's normal pace). */
  rate: number;
  /** Speech pitch, 0.7..1.1. */
  pitch: number;
  /** 0..1. */
  volume: number;
  /** The chosen device voice, or null for the warmest one found. */
  voiceURI: string | null;
}

export const DEFAULT_VOICE_GUIDE: VoiceGuideSettings = { on: true, rate: 0.82, pitch: 0.92, volume: 0.85, voiceURI: null };

const clamp = (x: unknown, lo: number, hi: number, d: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);

export function sanitizeVoiceGuide(s: Partial<VoiceGuideSettings> | null | undefined): VoiceGuideSettings {
  const D = DEFAULT_VOICE_GUIDE;
  return {
    on: typeof s?.on === 'boolean' ? s.on : D.on,
    rate: clamp(s?.rate, 0.6, 1.1, D.rate),
    pitch: clamp(s?.pitch, 0.7, 1.1, D.pitch),
    volume: clamp(s?.volume, 0, 1, D.volume),
    voiceURI: typeof s?.voiceURI === 'string' ? s.voiceURI : null,
  };
}

/** Names of voices that tend to sound natural and warm, best first. */
const PREFERRED = [/natural/i, /neural/i, /premium|enhanced/i, /google uk english female/i, /google us english/i, /samantha|serena|karen|moira|tessa|daniel/i];

/** The voice to use: the chosen one if present, else the warmest-sounding local voice in the language. */
export function pickVoice<V extends { name: string; lang: string; voiceURI: string; localService?: boolean }>(voices: V[], lang: string, chosen: string | null): V | null {
  if (chosen) {
    const hit = voices.find((v) => v.voiceURI === chosen);
    if (hit) return hit;
  }
  const base = lang.split('-')[0].toLowerCase();
  const same = voices.filter((v) => v.lang.toLowerCase().startsWith(base));
  const pool = same.length ? same : voices;
  for (const re of PREFERRED) {
    const hit = pool.find((v) => re.test(v.name));
    if (hit) return hit;
  }
  return pool.find((v) => v.localService) ?? pool[0] ?? null;
}

export interface VoiceWatchState {
  sessionId: string | null;
  spoken: boolean;
  guidance: string | null;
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
  static supported(): boolean {
    return typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';
  }
  start(): void {
    if (this.off) return;
    this.prev = this.deps.read();
    this.off = this.deps.subscribe(() => {
      const next = this.deps.read();
      const text = textToSpeak(this.prev, next);
      if (next.sessionId !== this.prev.sessionId && !next.sessionId) VoiceBridge.hush();
      this.prev = next;
      if (text) VoiceBridge.say(text, this.deps.settings());
    });
  }
  stop(): void {
    this.off?.();
    this.off = null;
  }
  static hush(): void {
    if (VoiceBridge.supported()) speechSynthesis.cancel();
  }
  static say(text: string, s: VoiceGuideSettings): void {
    if (!s.on || !VoiceBridge.supported()) return;
    const u = new SpeechSynthesisUtterance(text);
    const lang = typeof navigator !== 'undefined' ? navigator.language || 'en-US' : 'en-US';
    const v = pickVoice(speechSynthesis.getVoices(), lang, s.voiceURI);
    if (v) u.voice = v;
    u.lang = v?.lang ?? lang;
    u.rate = s.rate;
    u.pitch = s.pitch;
    u.volume = s.volume;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }
}
