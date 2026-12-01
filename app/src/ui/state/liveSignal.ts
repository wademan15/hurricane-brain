/**
 * The few measured values the shell's light follows (the aurora behind every screen and the orb on
 * Home): per-sensor contact, and how far the golden ratio and octave cascades sit above chance.
 * Straight from the latest slow frame; null when there is none or it is older than FIT_GAP_S.
 * Nothing is smoothed, held or invented here.
 */
import { useEffect, useState } from 'react';
import type { SlowFrame } from '../../engine/frames';
import { useServices } from './app';
import { FIT_GAP_S } from './fit';

export interface LiveSignal {
  /** One entry per EEG channel, in frame order. */
  sensors: { name: string; usable: boolean }[];
  /** Cascade excess over chance A, 0..1, or null when not measured. */
  phi: number | null;
  oct: number | null;
  phiActive: boolean;
  octActive: boolean;
}

const clamp01 = (v: number | null | undefined): number | null => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.max(0, Math.min(1, v)));

export function signalOf(f: SlowFrame): LiveSignal {
  return {
    sensors: f.quality.map((q) => ({ name: q.name, usable: q.usable })),
    phi: clamp01(f.cascades.phi.excess_a.v),
    oct: clamp01(f.cascades.octave.excess_a.v),
    phiActive: f.states.phi.active,
    octActive: f.states.octave.active,
  };
}

export function useLiveSignal(): LiveSignal | null {
  const { controller } = useServices();
  const [sig, setSig] = useState<LiveSignal | null>(() => {
    const l = controller.hub.latest();
    return l.slow && l.slowAt !== null && performance.now() / 1000 - l.slowAt <= FIT_GAP_S ? signalOf(l.slow) : null;
  });
  useEffect(() => {
    let at = performance.now();
    const timer = setInterval(() => {
      if (performance.now() - at > FIT_GAP_S * 1000) setSig(null);
    }, 500);
    const off = controller.hub.subscribe((f) => {
      if (f.kind !== 'slow') return;
      at = performance.now();
      setSig(signalOf(f));
    });
    return () => {
      clearInterval(timer);
      off();
    };
  }, [controller]);
  return sig;
}
