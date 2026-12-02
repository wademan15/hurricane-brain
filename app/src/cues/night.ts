/**
 * Night sounds: the app's soundscapes and sleep stories for nights without the headband.
 * A timer fades everything out slowly; stories are read by the device's own voice, slower and
 * lower than speech, with long pauses between passages.
 *
 * Rule 1 (measured or null) does not apply here, by design. Night sounds is a listening player
 * the person chose for nights WITHOUT the headband (the owner asked for exactly that), not
 * feedback: nothing here stands for a measurement, nothing claims to, and no screen or tone moves
 * as if a measured value moved. It sits with the other chosen, labelled sounds (the breath guide,
 * sound previews). It still keeps the other rules: deterministic (seeded noise, fixed story text),
 * gentle (slow fades only, under the shared master volume and ceiling), and no entrainment
 * (broadband noise beds, no beats or pulses). The moment a headband session starts, feedback
 * sounds take over and follow rule 1 as usual.
 */

import type { SoundscapeId } from '../audio/settings';
import { resumeSideBus, sideBus } from '../audio/side-bus';
import workletUrl from './night-worklet.ts?worker&url';
import { STORIES, type Story } from './stories';
import { DEFAULT_VOICE_GUIDE, pickVoice, type VoiceGuideSettings } from './voice';

const NIGHT_PROCESSOR = 'cohereah-night';

export const NIGHT_PARAMS = {
  fadeInS: 8,
  /** The closing fade when the timer ends, s. */
  fadeOutS: 90,
  /** Story voice relative to the person's guidance voice. */
  storyRateScale: 0.9,
  storyPitchScale: 0.95,
  /** Pause between story passages, s. */
  passagePauseS: 3.5,
  /** Soundscape level while a story is being read, relative to the chosen level. */
  underStory: 0.55,
} as const;

export interface NightState {
  playing: boolean;
  scape: SoundscapeId | null;
  storyId: string | null;
  /** Index of the passage being read, or null. */
  passage: number | null;
  /** Wall-clock ms when the closing fade begins, or null with no timer. */
  endsAt: number | null;
}

const moduleLoaded = new WeakSet<BaseAudioContext>();

export class NightPlayer {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private volume = 0.6;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private storyToken = 0;
  private state: NightState = { playing: false, scape: null, storyId: null, passage: null, endsAt: null };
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

  private async ensure(): Promise<AudioWorkletNode | null> {
    if (this.node) return this.node;
    // Through the shared bus, so the person's master volume and ceiling apply.
    const bus = sideBus();
    if (!bus) return null;
    const ctx = bus.ctx;
    if (!moduleLoaded.has(ctx)) {
      await ctx.audioWorklet.addModule(workletUrl);
      moduleLoaded.add(ctx);
    }
    const node = new AudioWorkletNode(ctx, NIGHT_PROCESSOR, { numberOfInputs: 0, outputChannelCount: [2] });
    node.connect(bus.input);
    this.ctx = ctx;
    this.node = node;
    return node;
  }

  private level(): number {
    return this.volume * (this.state.passage !== null ? NIGHT_PARAMS.underStory : 1);
  }

  /** Start (or change) the soundscape, optionally with a story and a timer in minutes (null: until stopped). */
  async play(opts: { scape: SoundscapeId; volume: number; minutes: number | null; storyId: string | null; voice?: VoiceGuideSettings }): Promise<void> {
    const node = await this.ensure();
    if (!node || !this.ctx) return;
    await resumeSideBus();
    this.volume = Math.min(1, Math.max(0, opts.volume));
    if (opts.scape !== this.state.scape) node.port.postMessage({ type: 'scape', id: opts.scape, seed: 20261201 });
    const wasPlaying = this.state.playing;
    this.set({ playing: true, scape: opts.scape });
    node.port.postMessage({ type: 'level', level: this.level(), overS: wasPlaying ? 2 : NIGHT_PARAMS.fadeInS });
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (opts.minutes !== null) {
      const ms = opts.minutes * 60_000;
      this.timer = setTimeout(() => void this.stop(NIGHT_PARAMS.fadeOutS), ms);
      this.set({ endsAt: Date.now() + ms });
    } else this.set({ endsAt: null });
    if (opts.storyId !== this.state.storyId || !wasPlaying) {
      const story = STORIES.find((s) => s.id === opts.storyId) ?? null;
      void this.tell(story, opts.voice ?? DEFAULT_VOICE_GUIDE);
    }
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    this.node?.port.postMessage({ type: 'level', level: this.level(), overS: 1.5 });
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
      this.node?.port.postMessage({ type: 'level', level: this.level(), overS: 4 });
      await speak(story.passages[i], voice);
      await new Promise((r) => setTimeout(r, NIGHT_PARAMS.passagePauseS * 1000));
    }
    if (token !== this.storyToken) return;
    this.set({ passage: null });
    this.node?.port.postMessage({ type: 'level', level: this.level(), overS: 10 });
  }

  /** Fade out over `overS` seconds, then release the audio. */
  async stop(overS = 6): Promise<void> {
    this.storyToken++;
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ctx = this.ctx;
    const node = this.node;
    this.set({ playing: false, passage: null, endsAt: null, storyId: null });
    if (!ctx || !node) return;
    node.port.postMessage({ type: 'level', level: 0, overS });
    this.ctx = null;
    this.node = null;
    this.state = { ...this.state, scape: null };
    setTimeout(() => {
      // The shared context stays open for the other sounds; only this player's node is released.
      node.port.postMessage({ type: 'level', level: 0, overS: 0 });
      node.disconnect();
    }, overS * 1000 + 500);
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
