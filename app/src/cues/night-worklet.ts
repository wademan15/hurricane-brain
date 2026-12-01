/**
 * AudioWorkletProcessor for Night sounds: one of the app's own soundscapes, at rest, for nights
 * without the headband. Level changes are ramped per sample over the requested time, so the sound
 * only ever arrives and leaves slowly.
 */

import { createSoundscape, type Soundscape } from '../audio/soundscapes.ts';
import type { SoundscapeId } from '../audio/settings.ts';

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: { processorOptions?: unknown });
}
declare function registerProcessor(name: string, ctor: new (options: { processorOptions?: unknown }) => AudioWorkletProcessor): void;

export const NIGHT_PROCESSOR = 'cohereah-night';

export type NightMessage =
  | { type: 'scape'; id: SoundscapeId; seed: number }
  | { type: 'level'; level: number; overS: number };

class NightProcessor extends AudioWorkletProcessor {
  private scape: Soundscape | null = null;
  private next: Soundscape | null = null;
  private x = 0;
  private level = 0;
  private target = 0;
  private step = 0;
  constructor(options: { processorOptions?: unknown }) {
    super(options);
    this.port.onmessage = (e: MessageEvent<NightMessage>) => {
      const m = e.data;
      if (m.type === 'scape') {
        const s = createSoundscape(m.id, sampleRate, m.seed >>> 0);
        if (this.scape) this.next = s;
        else this.scape = s;
        this.x = 0;
      } else {
        this.target = Math.min(1, Math.max(0, m.level));
        this.step = Math.abs(this.target - this.level) / Math.max(1, m.overS * sampleRate);
      }
    };
  }
  process(_in: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    const n = out[0].length;
    for (let i = 0; i < n; i++) {
      if (this.level < this.target) this.level = Math.min(this.target, this.level + this.step);
      else if (this.level > this.target) this.level = Math.max(this.target, this.level - this.step);
      let y = this.scape ? this.scape.run(0) : 0;
      if (this.next) {
        // Crossfade to a new soundscape over 6 s (raised cosine).
        this.x = Math.min(1, this.x + 1 / (6 * sampleRate));
        const w = 0.5 - 0.5 * Math.cos(Math.PI * this.x);
        y = y * (1 - w) + this.next.run(0) * w;
        if (this.x >= 1) {
          this.scape = this.next;
          this.next = null;
        }
      }
      const v = y * this.level;
      for (let c = 0; c < out.length; c++) out[c][i] = v;
    }
    return true;
  }
}

registerProcessor(NIGHT_PROCESSOR, NightProcessor);
