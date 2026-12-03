/**
 * The engine as the UI thread sees it. The implementation (engine worker + WebAssembly)
 * lives in ./worker-client.ts; the UI depends only on this interface.
 *
 * Frames are delivered in time order. There is no simulated or demo implementation of
 * this interface: when no device or replay is feeding the engine, no frames arrive.
 */
import type { DepthFrame, EngineConfig, Frame, Marker, StimulusRecord, WaveFrame } from './frames';

export interface EngineClient {
  /** Start a fresh engine for a session. Resolves when the WebAssembly module is ready. */
  init(config: EngineConfig): Promise<void>;
  pushEeg(firstIndex: number, samples: Float32Array): void;
  pushMotion(t: number, acc: Float32Array, gyro: Float32Array): void;
  pushPpg(t: number, samples: Float32Array): void;
  pushRr(t: number, rrMs: Float32Array): void;
  pushMarker(marker: Marker): void;
  /** Report a change of the reinforcement beat (spec 16.3). Send it before the samples of its time. */
  pushStimulus(record: StimulusRecord): void;
  setPacer(breathsPerMinute: number | null): void;
  setIaf(hz: number | null): void;
  /** Mark a baseline window for the heart measures (session seconds). */
  markHeartBaseline(t0: number, t1: number): void;
  /**
   * Breath pacer as a pattern, seconds: breathe in, hold, breathe out, hold (box 4-4-4-4,
   * balanced 4-0-4-0, 4-7-8-0). null turns it off. setPacer(bpm) still works (even in/out).
   */
  setPacerPattern?(pattern: [number, number, number, number] | null): void;
  /** The session's calibration window (session seconds) for body and heart rate zones. */
  markCalibration?(t0: number, t1: number): void;
  /**
   * Optics focus effort marking: true while the person is making the effort (the focus score then
   * counts only those stretches), false while resting, null to clear (score over every bin).
   */
  setOpticsEffort?(effort: boolean | null): void;
  /** Subscribe to frames. Returns an unsubscribe function. */
  subscribe(listener: (frame: Frame) => void): () => void;
  /** Subscribe to depth frames (once a second). They never arrive through `subscribe`. */
  subscribeDepth?(listener: (frame: DepthFrame) => void): () => void;
  /**
   * Subscribe to wave frames: the display trace of every EEG channel and the pulse, 8 a second,
   * about 0.75 s behind the newest sample. They never arrive through `subscribe`.
   */
  subscribeWave?(listener: (frame: WaveFrame) => void): () => void;
  /** Engine version and the parameter set in force, for the session record. */
  info(): Promise<{ version: string; params: Record<string, number | string | boolean> }>;
  /** Stop and release the engine. */
  dispose(): void;
}
