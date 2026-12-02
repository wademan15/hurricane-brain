/**
 * CouplingService: feeds the coupling engine from the frame hub and the raw EEG, and publishes
 * the reading to the screens, the coupling sound and the visualizer.
 */

import type { Frame } from '../engine/frames';
import { CouplingEngine, emptyReading, type CouplingReading } from './state';

type RawEeg = { kind: 'eeg'; link: 'live' | 'replay'; firstIndex: number; nChannels: number; samples: Float32Array; rateHz: number; channels: string[] };
type Raw = RawEeg | { kind: 'ppg' | 'motion' };

export interface CouplingDeps {
  subscribeFrames: (fn: (f: Frame) => void) => () => void;
  subscribeRaw: (fn: (e: Raw) => void) => () => void;
}

export class CouplingService {
  private engine = new CouplingEngine(7);
  private value: CouplingReading = emptyReading();
  private listeners = new Set<() => void>();
  private lastEegT = -Infinity;

  constructor(deps: CouplingDeps) {
    deps.subscribeRaw((e) => {
      if (e.kind !== 'eeg') return;
      const t = (e as RawEeg).firstIndex / (e as RawEeg).rateHz;
      // A new link restarts the session clock: start the coupling picture afresh.
      if (t < this.lastEegT - 5) this.engine.reset();
      this.lastEegT = t;
      const r = e as RawEeg;
      this.engine.pushEeg(r.firstIndex, r.rateHz, r.channels, r.nChannels, r.samples);
    });
    deps.subscribeFrames((f) => {
      this.engine.pushFrame(f);
      if (f.kind === 'heart') {
        this.value = this.engine.get();
        for (const l of [...this.listeners]) l();
      }
    });
  }

  get = (): CouplingReading => this.value;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
}
