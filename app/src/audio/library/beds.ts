/**
 * The real recordings behind the night's soundscape and the wake-up rise of a sleep session. The core
 * works out how much of each there should be (gate, smart fade, wake rise); a bed plays that much.
 */
import type { SoundscapeId } from '../settings.ts';

/** Provisional (rule 9; mirrored in spec section 14). A bed follows its level with this time constant, seconds, and stops this long after reaching silence. */
export const BED_PARAMS = { tauS: 1.5, idleS: 12 } as const;

/** The recording for each soundscape id. The three that were only ever computer-made get the nearest real one. */
export const BED_RECORDING: Record<Exclude<SoundscapeId, 'silence'>, string> = {
  rain: 'nature-light-rain', ocean: 'nature-ocean-waves', wind: 'nature-wind-in-trees', stream: 'nature-stream', campfire: 'nature-campfire',
  crickets: 'nature-night-crickets', forest: 'nature-forest-birds', cavern: 'nature-droplets', drone: 'nature-ocean-waves', bowl: 'nature-lake-boat',
};

/** The recording a soundscape id plays, or null for silence. */
export function bedRecording(id: SoundscapeId): string | null {
  return id === 'silence' ? null : BED_RECORDING[id];
}

/** One looped recording that follows a level. A new recording waits until the old one has faded. */
export class Bed {
  private file: string | null = null;
  private buf: AudioBuffer | null = null;
  private src: AudioBufferSourceNode | null = null;
  private readonly gain: GainNode;
  private level = 0;
  private readonly ctx: BaseAudioContext;
  private readonly fetchBuf: (file: string) => Promise<AudioBuffer | null>;

  constructor(ctx: BaseAudioContext, out: AudioNode, load: (file: string) => Promise<AudioBuffer | null>) {
    this.ctx = ctx;
    this.fetchBuf = load;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(out);
  }

  /** Call about ten times a second with the recording wanted and its level now. */
  update(now: number, file: string | null, level: number): void {
    let target = file === null ? 0 : Math.max(0, level);
    if (file !== this.file && this.level < 0.002) {
      this.stop();
      this.file = file;
      this.buf = null;
    }
    if (file !== this.file) target = 0;
    if (target > 0 && this.src === null) {
      if (this.buf === null) {
        const want = this.file!;
        void this.fetchBuf(want).then((b) => {
          if (this.file === want) this.buf = b;
        });
        return;
      }
      this.src = this.ctx.createBufferSource();
      this.src.buffer = this.buf;
      this.src.loop = true;
      this.src.connect(this.gain);
      this.src.start(now);
    }
    if (this.src === null) return;
    this.gain.gain.setTargetAtTime(target, now, BED_PARAMS.tauS);
    this.level += (target - this.level) * (1 - Math.exp(-0.1 / BED_PARAMS.tauS));
    if (target > 0) this.quietAt = Infinity;
    else if (this.quietAt === Infinity) this.quietAt = now;
    if (now - this.quietAt > BED_PARAMS.idleS) this.stop();
  }
  private quietAt = Infinity;

  now(): { file: string | null; level: number; playing: boolean } {
    return { file: this.file, level: this.level, playing: this.src !== null };
  }

  stop(): void {
    try {
      this.src?.stop();
      this.src?.disconnect();
    } catch {
      // already stopped
    }
    this.src = null;
    this.level = 0;
    this.quietAt = Infinity;
  }
}
