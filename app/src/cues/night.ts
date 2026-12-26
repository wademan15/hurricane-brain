/**
 * Night sounds: real recorded nature loops and sleep stories for nights without the headband.
 * A timer fades everything out slowly; stories are read by the device's own voice, slower and
 * lower than speech, with long pauses between passages.
 *
 * Rule 1 (measured or null) does not apply here, by design. Night sounds is a listening player
 * the person chose for nights WITHOUT the headband, not feedback: nothing here stands for a
 * measurement. It uses only real recorded audio from the sound library (no synthesized drones or
 * noise beds), gentle slow fades under the shared master volume and ceiling, and browser TTS.
 */

import { libraryByCategory, librarySound, type LibraryId, type NatureSound } from '../audio/library/catalog';
import { resumeSideBus, sideBus } from '../audio/side-bus';
import { STORIES, type Story } from './stories';
import { DEFAULT_VOICE_GUIDE, pickVoice, type VoiceGuideSettings } from './voice';

export const NIGHT_PARAMS = {
  fadeInS: 8,
  /** The closing fade when the timer ends, s. */
  fadeOutS: 90,
  /** Story voice relative to the person's guidance voice. */
  storyRateScale: 0.9,
  storyPitchScale: 0.95,
  /** Pause between story passages, s. */
  passagePauseS: 3.5,
  /** Sound level while a story is being read, relative to the chosen level. */
  underStory: 0.55,
} as const;

/** All real recorded nature sounds available for Night sounds. */
export function nightSoundsList(): NatureSound[] {
  return libraryByCategory('nature') as NatureSound[];
}

export function defaultNightSound(): LibraryId {
  const list = nightSoundsList();
  return (list.find((s) => s.id === 'nature-light-rain') ?? list.find((s) => s.id === 'nature-rain') ?? list[0])?.id ?? 'nature-rain';
}

export interface NightState {
  playing: boolean;
  soundId: LibraryId | null;
  loading: boolean;
  storyId: string | null;
  /** Index of the passage being read, or null. */
  passage: number | null;
  /** Wall-clock ms when the closing fade begins, or null with no timer. */
  endsAt: number | null;
}

function soundsBase(): string {
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  return `${base}sounds/`;
}

export class NightPlayer {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private src: AudioBufferSourceNode | null = null;
  private fading = new Set<AudioBufferSourceNode>();
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private playToken = 0;
  private volume = 0.6;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private storyToken = 0;
  private state: NightState = { playing: false, soundId: null, loading: false, storyId: null, passage: null, endsAt: null };
  private listeners = new Set<() => void>();

  get = (): NightState => this.state;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private set(p: Partial<NightState>): void {
    this.state = { ...this.state, ...p };
    for (const l of [...this.listeners]) l();
  }

  private ensureBus(): { ctx: AudioContext; gain: GainNode } | null {
    const bus = sideBus();
    if (!bus) return null;
    if (this.ctx !== bus.ctx || !this.gain) {
      this.ctx = bus.ctx;
      const g = bus.ctx.createGain();
      g.gain.value = 0;
      g.connect(bus.input);
      this.gain = g;
    }
    return { ctx: this.ctx, gain: this.gain };
  }

  private loadBuffer(ctx: AudioContext, file: string): Promise<AudioBuffer | null> {
    const hit = this.buffers.get(file);
    if (hit) return hit;
    const p = fetch(`${soundsBase()}${file}`)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((ab) => (ab ? ctx.decodeAudioData(ab) : null))
      .catch(() => null);
    this.buffers.set(file, p);
    return p;
  }

  private level(): number {
    return this.volume * (this.state.passage !== null ? NIGHT_PARAMS.underStory : 1);
  }

  private rampGain(target: number, overS: number): void {
    if (!this.ctx || !this.gain) return;
    const now = this.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setValueAtTime(this.gain.gain.value, now);
    if (overS <= 0) this.gain.gain.setValueAtTime(target, now);
    else this.gain.gain.linearRampToValueAtTime(target, now + overS);
  }

  private stopSource(): void {
    for (const s of this.fading) {
      try {
        s.stop();
        s.disconnect();
      } catch {
        // already stopped
      }
    }
    this.fading.clear();
    if (!this.src) return;
    try {
      this.src.stop();
      this.src.disconnect();
    } catch {
      // already stopped
    }
    this.src = null;
  }

  /** Start (or change) the recorded nature loop, optionally with a story and a timer in minutes (null: until stopped). */
  async play(opts: { soundId: LibraryId; volume: number; minutes: number | null; storyId: string | null; voice?: VoiceGuideSettings }): Promise<void> {
    const entry = librarySound(opts.soundId);
    if (!entry || entry.category !== 'nature') return;
    const bus = this.ensureBus();
    if (!bus) return;
    await resumeSideBus();
    this.volume = Math.min(1, Math.max(0, opts.volume));
    const wasPlaying = this.state.playing;
    const changed = opts.soundId !== this.state.soundId || !this.src;
    const token = ++this.playToken;
    this.set({ playing: true, soundId: opts.soundId, loading: changed });

    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (opts.minutes !== null) {
      const ms = opts.minutes * 60_000;
      this.timer = setTimeout(() => void this.stop(NIGHT_PARAMS.fadeOutS), ms);
      this.set({ endsAt: Date.now() + ms });
    } else this.set({ endsAt: null });

    if (changed) {
      const buf = await this.loadBuffer(bus.ctx, entry.file);
      if (token !== this.playToken || !this.state.playing) return;
      this.stopSource();
      if (buf) {
        const src = bus.ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        src.connect(bus.gain);
        src.start(bus.ctx.currentTime);
        this.src = src;
        this.rampGain(this.level(), wasPlaying ? 2 : NIGHT_PARAMS.fadeInS);
        this.set({ loading: false });
      } else {
        this.set({ playing: false, loading: false });
      }
    } else {
      this.rampGain(this.level(), 1.5);
    }

    if (opts.storyId !== this.state.storyId || !wasPlaying) {
      const story = STORIES.find((s) => s.id === opts.storyId) ?? null;
      void this.tell(story, opts.voice ?? DEFAULT_VOICE_GUIDE);
    }
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    this.rampGain(this.level(), 1.5);
  }

  private async tell(story: Story | null, voice: VoiceGuideSettings): Promise<void> {
    const token = ++this.storyToken;
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    this.set({ storyId: story?.id ?? null, passage: null });
    if (!story || typeof speechSynthesis === 'undefined') return;
    await new Promise((r) => setTimeout(r, NIGHT_PARAMS.fadeInS * 1000));
    for (let i = 0; i < story.passages.length; i++) {
      if (token !== this.storyToken || !this.state.playing) return;
      this.set({ passage: i });
      this.rampGain(this.level(), 4);
      await speak(story.passages[i], voice);
      await new Promise((r) => setTimeout(r, NIGHT_PARAMS.passagePauseS * 1000));
    }
    if (token !== this.storyToken) return;
    this.set({ passage: null });
    this.rampGain(this.level(), 10);
  }

  /** Fade out over `overS` seconds, then stop the loop. */
  async stop(overS = 6): Promise<void> {
    this.playToken++;
    this.storyToken++;
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.set({ playing: false, loading: false, passage: null, endsAt: null, storyId: null });
    if (!this.src || !this.ctx) return;
    this.rampGain(0, overS);
    const oldSrc = this.src;
    this.src = null;
    this.fading.add(oldSrc);
    setTimeout(() => {
      if (!this.fading.has(oldSrc)) return;
      this.fading.delete(oldSrc);
      try {
        oldSrc.stop();
        oldSrc.disconnect();
      } catch {
        // already stopped
      }
    }, overS * 1000 + 300);
  }
}

function speak(text: string, v: VoiceGuideSettings): Promise<void> {
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    const lang = navigator.language || 'en-US';
    const voice = pickVoice(speechSynthesis.getVoices(), lang, v.voiceURI);
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? lang;
    u.rate = Math.max(0.5, v.rate * NIGHT_PARAMS.storyRateScale);
    u.pitch = Math.max(0.6, v.pitch * NIGHT_PARAMS.storyPitchScale);
    u.volume = v.volume;
    const done = () => resolve();
    u.onend = done;
    u.onerror = done;
    speechSynthesis.speak(u);
  });
}
