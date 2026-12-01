/**
 * CuePlayer: plays rendered cues through Web Audio, spaced so they never pile up.
 * Renders are cached per sound, so a cue costs nothing after its first play.
 */

import { CUE_SPACE_SEND, CUE_SPACING } from './params';
import { sanitizeCueSettings, type CueEventId, type CueSettings, type CueSound } from './settings';
import { renderCueStereo } from './synth';
import { resumeSideBus, sideBus } from '../audio/side-bus';

type Ctx = AudioContext;

export class CuePlayer {
  private cache = new Map<string, AudioBuffer>();
  private lastAny = -Infinity;
  private lastBy = new Map<CueEventId, number>();
  private current: AudioBufferSourceNode | null = null;

  private readonly getSettings: () => CueSettings;
  private readonly now: () => number;
  constructor(getSettings: () => CueSettings, now: () => number = () => performance.now() / 1000) {
    this.getSettings = getSettings;
    this.now = now;
  }


  private buffer(ctx: Ctx, sound: CueSound, master: number): AudioBuffer {
    const key = JSON.stringify([sound, master, ctx.sampleRate]);
    const hit = this.cache.get(key);
    if (hit) return hit;
    const { l, r } = renderCueStereo(sound, ctx.sampleRate, { master });
    const buf = ctx.createBuffer(2, l.length, ctx.sampleRate);
    buf.copyToChannel(l as Float32Array<ArrayBuffer>, 0);
    buf.copyToChannel(r as Float32Array<ArrayBuffer>, 1);
    if (this.cache.size > 24) this.cache.clear();
    this.cache.set(key, buf);
    return buf;
  }

  private async playSound(sound: CueSound, master: number): Promise<boolean> {
    // Through the shared bus: the person's master volume and ceiling apply, and a little of the
    // cue reaches the shared room so it sits in the same space as every other sound.
    const bus = sideBus() ? await resumeSideBus() : null;
    if (!bus) return false;
    const ctx = bus.ctx;
    if (ctx.state !== 'running') return false;
    const src = ctx.createBufferSource();
    src.buffer = this.buffer(ctx, sound, master);
    src.connect(bus.input);
    const send = ctx.createGain();
    send.gain.value = CUE_SPACE_SEND;
    src.connect(send).connect(bus.space);
    src.start();
    this.current = src;
    return true;
  }

  /** Play the cue for a moment, if it is on and not too soon after another cue. */
  async play(id: CueEventId): Promise<boolean> {
    const s = sanitizeCueSettings(this.getSettings());
    const ev = s.events[id];
    if (!s.enabled || !ev.on || s.volume <= 0 || ev.volume <= 0) return false;
    const t = this.now();
    if (id !== 'mark' && t - this.lastAny < CUE_SPACING.anyS) return false;
    if (t - (this.lastBy.get(id) ?? -Infinity) < (id === 'mark' ? CUE_SPACING.markS : CUE_SPACING.sameS)) return false;
    this.lastAny = t;
    this.lastBy.set(id, t);
    return this.playSound(ev, s.volume);
  }

  /** Audition a sound now (settings screen). Ignores spacing; stops the previous preview. */
  async preview(sound: CueSound): Promise<boolean> {
    this.stopPreview();
    return this.playSound(sound, sanitizeCueSettings(this.getSettings()).volume);
  }

  stopPreview(): void {
    try {
      this.current?.stop();
    } catch {
      /* already stopped */
    }
    this.current = null;
  }
}
