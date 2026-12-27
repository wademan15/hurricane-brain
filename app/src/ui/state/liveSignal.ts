/**
 * The few measured values the shell's light follows (the aurora behind every screen and the orb on
 * Home): per-sensor contact, and how far the golden ratio and octave cascades sit above chance.
 * Straight from the latest slow frame; null when there is none or it is older than FIT_GAP_S.
 * Nothing is smoothed, held or invented here.
 */
import { useEffect, useState } from 'react';
import type { BandName, Cascade, HarmonyState, HarmonyTriplet, Measured, Reason, SlowFrame } from '../../engine/frames';
import { MIN_CASCADE_PEAKS } from '../stateStatus';
import { useServices } from './app';
import { FIT_GAP_S } from './fit';

export interface Chain { peaks: number[]; heldS: number; locked: boolean }

/**
 * Harmony as the screen shows it (spec 8.7): the golden triplet that stands out most (locked
 * first, else the higher level), with the octave triplets' best level and the chance level of the
 * same procedure beside it. Null when the frame carries no harmony.
 */
export interface HarmonyLine {
  /** Which golden triplet: alpha on top ('lower') or alpha in the middle ('middle'). */
  row: 'lower' | 'middle';
  state: HarmonyState;
  why: Reason;
  /** The three band clocks, Hz, lowest first; null without a confirmed alpha. */
  clocks: [number, number, number] | null;
  /** Graded level 0..1, null while building, steady or not measured. */
  level: number | null;
  locked: boolean;
  /** Seconds the lock has held, null while not locked. */
  heldS: number | null;
  /** The measured ratio the bands are locked at, golden or not; null while they are not locked. */
  spacing: number | null;
  /** The lock's chance level, by the same procedure (mean lock of the time-shifted copies). */
  chance: number | null;
  /** The lock itself, 0..1. */
  lock: number | null;
  /** Clean seconds behind the numbers (the level needs 60). */
  spanS: number;
  /** The octave triplets: best level and whether either is locked. */
  octLevel: number | null;
  octLocked: boolean;
}

export interface LiveSignal {
  /** The frame's time on the session clock, seconds. */
  t: number;
  /** One entry per EEG channel, in frame order. */
  sensors: { name: string; usable: boolean }[];
  /** Cascade excess over chance A, 0..1, or null when not measured. */
  phi: number | null;
  oct: number | null;
  phiActive: boolean;
  octActive: boolean;
  /** Each band's power above the fitted background, dB, at the temporal pair (else the first site with bands); null when not measured. */
  bands: Record<BandName, number | null> | null;
  /**
   * Closeness of the best cascade, 0..1, and the chance line: the closeness only 5% of random peak
   * sets reach or beat (chance A `ref_closeness`, spec 8.5), by the same procedure. Above the line is
   * above chance; the surrogates' mean is not the line. Null when not measured.
   */
  align: { phi: number | null; oct: number | null; chancePhi: number | null; chanceOct: number | null; phiSteps: number; octSteps: number };
  /** Each chain as measured: its member peaks (Hz, lowest first), seconds held, and whether its state is active. */
  chains: { phi: Chain; oct: Chain };
  /** The tallest confirmed peak now (Hz, dB above background), or null when there is none. */
  strongest: { hz: number; db: number } | null;
  /** Harmony: measured triplet phase lock, separate from the cascades. Null when not sent. */
  harmony: HarmonyLine | null;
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

export { MIN_CASCADE_PEAKS };

/**
 * A chain as the screen may show it: only member peaks that are confirmed in this same frame. It
 * reads as locked only when its state is active and at least MIN_CASCADE_PEAKS of them are there,
 * so the word and the hold never claim a cascade the spectrum does not show.
 */
function chainOf(f: SlowFrame, k: 'phi' | 'octave'): Chain {
  const c = f.cascades[k];
  const peaks = c.tracks
    .map((id) => f.tracks.find((t) => t.id === id && t.state === 'confirmed')?.freq.v)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  return { peaks, heldS: c.held_s, locked: f.states[k].active && peaks.length >= MIN_CASCADE_PEAKS };
}

/** A cascade's closeness, only when the frame's own confirmed peaks form a cascade of two or more steps. */
function shownCloseness(f: SlowFrame, k: 'phi' | 'octave', chain: Chain): number | null {
  return chain.peaks.length >= MIN_CASCADE_PEAKS ? clamp01(f.cascades[k].closeness.v) : null;
}

/**
 * The chance line to draw beside a cascade's closeness: chance A's `ref_closeness`, the closeness only
 * 5% of random peak sets reach or beat for a cascade of the observed number of steps (spec 8.5).
 * Null while there is no cascade: for zero steps the engine's reference is 1 (any random cascade
 * beats none), which is no line to read a closeness against.
 */
export function chanceLineOf(c: Cascade): number | null {
  return c.steps > 0 ? clamp01(c.chance.a.ref_closeness?.v) : null;
}

const mv = (m: Measured | null | undefined): number | null => (m && m.v !== null && Number.isFinite(m.v) ? m.v : null);

/** The harmony line from a frame: the stronger golden triplet, with the octave triplets and chance beside it. */
export function harmonyOf(f: SlowFrame): HarmonyLine | null {
  const h = f.harmony;
  if (!h) return null;
  const rank = (r: HarmonyTriplet) => (r.locked ? 4 : r.state === 'other_spacing' ? 2 : 0) + (mv(r.level) ?? -1);
  const best = rank(h.middle) > rank(h.lower) ? h.middle : h.lower;
  const octs = [h.octave.lower, h.octave.middle];
  const octLevels = octs.map((r) => mv(r.level)).filter((v): v is number => v !== null);
  return {
    row: best === h.middle ? 'middle' : 'lower',
    state: best.state,
    why: best.why,
    clocks: best.clocks,
    level: clamp01(mv(best.level)),
    locked: best.locked,
    heldS: best.locked && best.locked_since !== null ? Math.max(0, f.t - best.locked_since) : null,
    spacing: mv(best.spacing),
    chance: clamp01(mv(best.chance)),
    lock: clamp01(mv(best.lock)),
    spanS: best.span_s,
    octLevel: octLevels.length ? clamp01(Math.max(...octLevels)) : null,
    octLocked: octs.some((r) => r.locked),
  };
}

export function signalOf(f: SlowFrame): LiveSignal {
  const phiChain = chainOf(f, 'phi');
  const octChain = chainOf(f, 'octave');
  return {
    t: f.t,
    sensors: f.quality.map((q) => ({ name: q.name, usable: q.usable })),
    phi: clamp01(f.cascades.phi.excess_a.v),
    oct: clamp01(f.cascades.octave.excess_a.v),
    phiActive: f.states.phi.active,
    octActive: f.states.octave.active,
    bands: bandsOf(f),
    align: {
      phi: shownCloseness(f, 'phi', phiChain),
      oct: shownCloseness(f, 'octave', octChain),
      chancePhi: chanceLineOf(f.cascades.phi),
      chanceOct: chanceLineOf(f.cascades.octave),
      phiSteps: f.cascades.phi.steps,
      octSteps: f.cascades.octave.steps,
    },
    chains: { phi: phiChain, oct: octChain },
    strongest: strongestOf(f),
    harmony: harmonyOf(f),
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
