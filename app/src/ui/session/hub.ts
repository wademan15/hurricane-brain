/**
 * FrameHub: the one place engine frames fan out to the hurricane, the spectrum, the readouts,
 * the sound, the training runner and the storage summaries. It holds the latest frame of each
 * kind (with the wall time it arrived) so a screen that mounts mid-session can show it at once.
 * It never produces, smooths or fills in a frame.
 */
import type { CascadeFrame, DepthFrame, FastFrame, Frame, HeartFrame, LinkDisplay, LinkFrame, SlowFrame, WaveFrame } from '../../engine/frames';
import type { FrameSource } from '../../viz';

export interface LatestFrames {
  slow: SlowFrame | null;
  slowAt: number | null;
  fast: FastFrame | null;
  heart: HeartFrame | null;
  heartAt: number | null;
}

export class FrameHub implements FrameSource {
  private readonly listeners = new Set<(f: Frame) => void>();
  private latestFrames: LatestFrames = { slow: null, slowAt: null, fast: null, heart: null, heartAt: null };
  private readonly clock: () => number;
  private readonly depthListeners = new Set<(f: DepthFrame) => void>();
  private latestDepthFrame: { frame: DepthFrame; at: number } | null = null;
  private readonly waveListeners = new Set<(f: WaveFrame) => void>();
  private latestWaveFrame: { frame: WaveFrame; at: number } | null = null;
  private readonly cascadeListeners = new Set<(f: CascadeFrame) => void>();
  private latestCascadeFrame: { frame: CascadeFrame; at: number } | null = null;
  private readonly linkListeners = new Set<(f: LinkFrame) => void>();
  private latestLinkFrame: { frame: LinkFrame; at: number } | null = null;
  private latestLinkDisplayFrame: { display: LinkDisplay; t: number } | null = null;

  constructor(clock: () => number = () => performance.now() / 1000) {
    this.clock = clock;
  }

  subscribe(listener: (f: Frame) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  latest(): LatestFrames {
    return this.latestFrames;
  }

  emit(f: Frame): void {
    const at = this.clock();
    const l = this.latestFrames;
    if (f.kind === 'slow') this.latestFrames = { ...l, slow: f, slowAt: at };
    else if (f.kind === 'fast') this.latestFrames = { ...l, fast: f };
    else this.latestFrames = { ...l, heart: f, heartAt: at };
    for (const fn of [...this.listeners]) {
      try {
        fn(f);
      } catch (e) {
        // A failing listener must not stop the others (or the sound).
        console.error('frame listener failed', e);
      }
    }
  }

  /** Depth frames (once a second) travel on their own channel, beside the others. */
  subscribeDepth(listener: (f: DepthFrame) => void): () => void {
    this.depthListeners.add(listener);
    return () => {
      this.depthListeners.delete(listener);
    };
  }

  latestDepth(): { frame: DepthFrame; at: number } | null {
    return this.latestDepthFrame;
  }

  emitDepth(f: DepthFrame): void {
    this.latestDepthFrame = { frame: f, at: this.clock() };
    for (const fn of [...this.depthListeners]) {
      try {
        fn(f);
      } catch (e) {
        console.error('depth listener failed', e);
      }
    }
  }

  /** Wave frames (the display trace, 8 a second, spec section 9) travel on their own channel too. */
  subscribeWave(listener: (f: WaveFrame) => void): () => void {
    this.waveListeners.add(listener);
    return () => {
      this.waveListeners.delete(listener);
    };
  }

  latestWave(): { frame: WaveFrame; at: number } | null {
    return this.latestWaveFrame;
  }

  emitWave(f: WaveFrame): void {
    this.latestWaveFrame = { frame: f, at: this.clock() };
    for (const fn of [...this.waveListeners]) {
      try {
        fn(f);
      } catch (e) {
        console.error('wave listener failed', e);
      }
    }
  }

  /**
   * Cascade frames (16 a second): the five-stage fast branch and the five storm and sound
   * uniforms (eye coherence, octave intensity, wind shear, surface drag, thermal floor).
   */
  subscribeCascade(listener: (f: CascadeFrame) => void): () => void {
    this.cascadeListeners.add(listener);
    return () => {
      this.cascadeListeners.delete(listener);
    };
  }

  latestCascade(): { frame: CascadeFrame; at: number } | null {
    return this.latestCascadeFrame;
  }

  emitCascade(f: CascadeFrame): void {
    this.latestCascadeFrame = { frame: f, at: this.clock() };
    for (const fn of [...this.cascadeListeners]) {
      try {
        fn(f);
      } catch (e) {
        console.error('cascade listener failed', e);
      }
    }
  }

  /**
   * Brain-heart link frames (four a second with a heart sensor): sea surface heat (sst), power
   * factor, Mayer phase (mayer_cos), phi^9 bridge and the movement gate, each null when not measured.
   */
  subscribeLink(listener: (f: LinkFrame) => void): () => void {
    this.linkListeners.add(listener);
    return () => {
      this.linkListeners.delete(listener);
    };
  }

  latestLink(): { frame: LinkFrame; at: number } | null {
    return this.latestLinkFrame;
  }

  /** The newest FlameInMind display arrays (sent once a second) with the frame time they belong to. */
  latestLinkDisplay(): { display: LinkDisplay; t: number } | null {
    return this.latestLinkDisplayFrame;
  }

  emitLink(f: LinkFrame): void {
    this.latestLinkFrame = { frame: f, at: this.clock() };
    if (f.display) this.latestLinkDisplayFrame = { display: f.display, t: f.t };
    for (const fn of [...this.linkListeners]) {
      try {
        fn(f);
      } catch (e) {
        console.error('link listener failed', e);
      }
    }
  }

  /** Forget everything (a new link session). Listeners stay. */
  reset(): void {
    this.latestFrames = { slow: null, slowAt: null, fast: null, heart: null, heartAt: null };
    this.latestDepthFrame = null;
    this.latestWaveFrame = null;
    this.latestCascadeFrame = null;
    this.latestLinkFrame = null;
    this.latestLinkDisplayFrame = null;
  }
}
