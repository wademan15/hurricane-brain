/**
 * The few measured values the shell's light follows (the aurora behind every screen and the orb on
 * Home): per-sensor contact, and how far the golden ratio and octave cascades sit above chance.
 * Straight from the latest slow frame; null when there is none or it is older than FIT_GAP_S.
 * Nothing is smoothed, held or invented here.
 */
import { useEffect, useState } from 'react';
import type { BandName, SlowFrame } from '../../engine/frames';
import { useServices } from './app';
import { FIT_GAP_S } from './fit';

export interface Chain { peaks: number[]; heldS: number; locked: boolean }

export interface LiveSignal {
  /** One entry per EEG channel, in frame order. */
  sensors: { name: string; usable: boolean }[];
  /** Cascade excess over chance A, 0..1, or null when not measured. */
  phi: number | null;
  oct: number | null;
  phiActive: boolean;
  octActive: boolean;
  /** Each band's power above the fitted background, dB, at the temporal pair (else the first site with bands); null when not measured. */
  bands: Record<BandName, number | null> | null;
  /** Closeness of the best cascade, 0..1, and the closeness random peaks reach (chance A), by the same procedure. Null when not measured. */
  align: { phi: number | null; oct: number | null; chancePhi: number | null; chanceOct: number | null; phiSteps: number; octSteps: number };
  /** Each chain as measured: its member peaks (Hz, lowest first), seconds held, and whether its state is active. */
  chains: { phi: Chain; oct: Chain };
  /** The tallest confirmed peak now (Hz, dB above background), or null when there is none. */
  strongest: { hz: number; db: number } | null;
}

function strongestOf(f: SlowFrame): LiveSignal['strongest'] {
  let best: LiveSignal['strongest'] = null;
  for (const t of f.tracks) {
    if (t.state !== 'confirmed' || t.freq.v === null || t.height_db.v === null) continue;
    if (!Number.isFinite(t.freq.v) || !Number.isFinite(t.height_db.v)) continue;
    if (!best || t.height_db.v > best.db) best = { hz: t.freq.v, db: t.height_db.v };
  }
  return best;
}

const BANDS: BandName[] = ['delta', 'theta', 'alpha', 'beta', 'gamma'];
function bandsOf(f: SlowFrame): LiveSignal['bands'] {
  const sp = f.spectra.find((s) => s.site === 'temporal' && s.bands) ?? f.spectra.find((s) => s.bands);
  if (!sp?.bands) return null;
  const out = {} as Record<BandName, number | null>;
  for (const b of BANDS) {
    const v = sp.bands[b]?.above_bg_db.v;
    out[b] = v === null || v === undefined || !Number.isFinite(v) ? null : v;
  }
  return out;
}

const clamp01 = (v: number | null | undefined): number | null => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.max(0, Math.min(1, v)));

function chainOf(f: SlowFrame, k: 'phi' | 'octave'): Chain {
  const c = f.cascades[k];
  const peaks = c.tracks.map((id) => f.tracks.find((t) => t.id === id)?.freq.v).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  return { peaks, heldS: c.held_s, locked: f.states[k].active };
}

export function signalOf(f: SlowFrame): LiveSignal {
  return {
    sensors: f.quality.map((q) => ({ name: q.name, usable: q.usable })),
    phi: clamp01(f.cascades.phi.excess_a.v),
    oct: clamp01(f.cascades.octave.excess_a.v),
    phiActive: f.states.phi.active,
    octActive: f.states.octave.active,
    bands: bandsOf(f),
    align: {
      phi: clamp01(f.cascades.phi.closeness.v),
      oct: clamp01(f.cascades.octave.closeness.v),
      chancePhi: clamp01(f.cascades.phi.chance.a.closeness.v),
      chanceOct: clamp01(f.cascades.octave.chance.a.closeness.v),
      phiSteps: f.cascades.phi.steps,
      octSteps: f.cascades.octave.steps,
    },
    chains: { phi: chainOf(f, 'phi'), oct: chainOf(f, 'octave') },
    strongest: strongestOf(f),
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
