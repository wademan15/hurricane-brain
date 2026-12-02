/**
 * "Good to go" for the headband fit: every scalp channel the engine reports (TP9, AF7, AF8, TP10;
 * not the Athena AUX inputs) must stay usable, and
 * relaxed enough (muscle level `emg_db` at or under the fit check's limit), for a number of
 * seconds in a row. Time is the engine's own frame time. A frame with an unusable or tense
 * channel starts the count again; so does a gap in the frames. Nothing is assumed in between.
 *
 * Also here: the pulse sensor's quality for the fit screen, the in-session contact watch
 * (a sensor unusable for longer than a set time), and the low-battery level. Pure step
 * functions over frames, plus thin hooks that subscribe to the frame hub.
 */
import { useEffect, useRef, useState } from 'react';
import type { ChannelQuality, HeartFrame, Measured, SlowFrame } from '../../engine/frames';
import { heartExtras } from '../../mind/heartExtras';
import { useServices } from './app';

export interface FitHold {
  /** Frame time at which the current run of all-usable frames began, or null. */
  goodSinceT: number | null;
  /** Seconds of good frame time in the current run (the run's span less any tolerated bad time). */
  goodForS: number;
  lastT: number | null;
  /** Seconds of failing frame time tolerated inside the current run (0 when no tolerance is set). */
  badS?: number;
}

export const NO_HOLD: FitHold = { goodSinceT: null, goodForS: 0, lastT: null, badS: 0 };

/** A slow frame is expected four times a second; a longer silence breaks the run. */
export const FIT_GAP_S = 2;

/**
 * The sensors the fit judges: the four scalp sites. An Athena in 8-channel mode also reports
 * AUX1..AUX4, whose physical inputs are unverified and may float; they are shown as "aux, not
 * part of fit" and never hold the fit back.
 */
export const FIT_SITES: readonly string[] = ['TP9', 'AF7', 'AF8', 'TP10'];
export const AUX_NOT_IN_FIT = 'aux, not part of fit';

export function isFitChannel(name: string): boolean {
  return FIT_SITES.includes(name);
}

/** The channels of a frame that count for the fit. A headset reporting none of the four sites counts every channel. */
export function fitQuality(slow: SlowFrame): ChannelQuality[] {
  const sites = slow.quality.filter((q) => isFitChannel(q.name));
  return sites.length ? sites : slow.quality;
}

export function allUsable(slow: SlowFrame | null | undefined): boolean {
  if (!slow) return false;
  const q = fitQuality(slow);
  return q.length > 0 && q.every((c) => c.usable);
}

/**
 * Muscle check of one channel. A muscle level that was not measured (null) does not fail the
 * check, because some headsets cannot pass the muscle band; the screen says "muscle not measured".
 */
export function muscleOk(q: ChannelQuality, maxEmgDb: number): boolean {
  return q.emg_db === null || !Number.isFinite(q.emg_db) || q.emg_db <= maxEmgDb;
}

/** Every channel usable and relaxed enough. */
export function fitGood(slow: SlowFrame | null | undefined, maxEmgDb = Infinity): boolean {
  return allUsable(slow) && fitQuality(slow as SlowFrame).every((q) => muscleOk(q, maxEmgDb));
}

/**
 * One slow frame of the hold. `toleranceS` is the failing frame time a run may absorb without
 * starting again (a blink fails a second on the forehead sensors); the time absorbed does not
 * count toward the hold, so the hold is always measured good time. 0 restores the strict rule.
 */
/** At least one site's spectrum measured (not a noise-only or failed fit). */
export function spectrumMeasured(slow: SlowFrame | null | undefined): boolean {
  return !!slow && (slow.spectra ?? []).some((s) => s.why === 'ok');
}

export function stepFitHold(prev: FitHold, slow: SlowFrame, maxEmgDb = Infinity, toleranceS = 0, requireSpectrum = false): FitHold {
  if (prev.lastT !== null && slow.t < prev.lastT) return prev;
  const gap = prev.lastT !== null && slow.t - prev.lastT > FIT_GAP_S;
  const badBefore = gap ? 0 : (prev.badS ?? 0);
  if (!fitGood(slow, maxEmgDb) || (requireSpectrum && !spectrumMeasured(slow))) {
    const dt = prev.lastT === null || gap ? 0 : slow.t - prev.lastT;
    if (prev.goodSinceT === null || gap || badBefore + dt > toleranceS || toleranceS <= 0) return { goodSinceT: null, goodForS: 0, lastT: slow.t, badS: 0 };
    const badS = badBefore + dt;
    return { goodSinceT: prev.goodSinceT, goodForS: Math.max(0, slow.t - prev.goodSinceT - badS), lastT: slow.t, badS };
  }
  const since = prev.goodSinceT === null || gap ? slow.t : prev.goodSinceT;
  const badS = prev.goodSinceT === null || gap ? 0 : badBefore;
  return { goodSinceT: since, goodForS: Math.max(0, slow.t - since - badS), lastT: slow.t, badS };
}

/** The pulse sensor as the fit screen shows it. */
export interface PulseView {
  source: HeartFrame['source'];
  /** 0..1 from package A's `ppg_quality`, or null (with the reason) when not measured or not provided yet. */
  quality: Measured;
}

/** Null when no heart frame from a pulse stream exists. */
export function pulseView(heart: HeartFrame | null | undefined): PulseView | null {
  if (!heart) return null;
  const q = heartExtras(heart).ppg_quality;
  if (heart.source !== 'headset_ppg' && !q) return null;
  return { source: heart.source, quality: q ?? { v: null, se: null, why: 'not_available' } };
}

/** Follows the hub's slow frames; also returns the latest slow frame for display, and the pulse sensor.
 * If no slow frame arrives for FIT_GAP_S of wall time (headset off, link lost, data stalled),
 * the last frame is dropped and the run starts again: an old reading is never shown as current. */
export function useFitHold(requiredS: number, maxEmgDb = Infinity, toleranceS = 0, requireSpectrum = false): { slow: SlowFrame | null; hold: FitHold; good: boolean; pulse: PulseView | null; lost: boolean } {
  const { controller } = useServices();
  const [slow, setSlow] = useState<SlowFrame | null>(controller.hub.latest().slow);
  const [pulse, setPulse] = useState<PulseView | null>(() => pulseView(controller.hub.latest().heart));
  const holdRef = useRef<FitHold>(NO_HOLD);
  const [hold, setHold] = useState<FitHold>(NO_HOLD);
  const [lost, setLost] = useState(false);
  const arrivedRef = useRef<number | null>(null);
  useEffect(() => {
    holdRef.current = NO_HOLD;
    const first = controller.hub.latest().slow;
    if (first) {
      holdRef.current = stepFitHold(NO_HOLD, first, maxEmgDb, toleranceS, requireSpectrum);
      arrivedRef.current = performance.now();
    }
    setHold(holdRef.current);
    const timer = setInterval(() => {
      const at = arrivedRef.current;
      if (at === null || performance.now() - at <= FIT_GAP_S * 1000) return;
      arrivedRef.current = null;
      holdRef.current = NO_HOLD;
      setHold(NO_HOLD);
      setSlow(null);
      setLost(true);
    }, 500);
    const off = controller.hub.subscribe((f) => {
      if (f.kind === 'heart') {
        setPulse(pulseView(f));
        return;
      }
      if (f.kind !== 'slow') return;
      arrivedRef.current = performance.now();
      holdRef.current = stepFitHold(holdRef.current, f, maxEmgDb, toleranceS, requireSpectrum);
      setSlow(f);
      setHold(holdRef.current);
      setLost(false);
    });
    return () => {
      clearInterval(timer);
      off();
    };
  }, [controller, maxEmgDb, toleranceS, requireSpectrum]);
  return { slow, hold, good: hold.goodSinceT !== null && hold.goodForS >= requiredS, pulse, lost };
}

// ---- in-session contact watch ----------------------------------------------------------------

export interface ContactWatch {
  /** Frame time each channel became unusable, while it stays unusable. */
  badSince: Record<string, number>;
  /** Channels unusable for at least the limit, in the engine's order. */
  lost: string[];
  lastT: number | null;
}

export const NO_CONTACT_WATCH: ContactWatch = { badSince: {}, lost: [], lastT: null };

/**
 * One slow frame of the contact watch. A channel counts as lost after `lossS` seconds of frame
 * time unusable in a row; it is no longer lost on its first usable frame. A gap in the frames
 * longer than FIT_GAP_S starts every count again (nothing is assumed about the gap).
 */
export function stepContactWatch(prev: ContactWatch, slow: SlowFrame, lossS: number): ContactWatch {
  if (prev.lastT !== null && slow.t < prev.lastT) return prev;
  const gap = prev.lastT !== null && slow.t - prev.lastT > FIT_GAP_S;
  const badSince: Record<string, number> = {};
  const lost: string[] = [];
  for (const q of fitQuality(slow)) {
    if (q.usable) continue;
    const since = !gap && prev.badSince[q.name] !== undefined ? prev.badSince[q.name] : slow.t;
    badSince[q.name] = since;
    if (slow.t - since >= lossS) lost.push(q.name);
  }
  return { badSince, lost, lastT: slow.t };
}

/** Sensors that have lost contact during the session (empty when all is well). */
export function useContactWatch(lossS: number, active: boolean): string[] {
  const { controller } = useServices();
  const ref = useRef<ContactWatch>(NO_CONTACT_WATCH);
  const [lost, setLost] = useState<string[]>([]);
  useEffect(() => {
    ref.current = NO_CONTACT_WATCH;
    setLost([]);
    if (!active) return;
    return controller.hub.subscribe((f) => {
      if (f.kind !== 'slow') return;
      const next = stepContactWatch(ref.current, f, lossS);
      const changed = next.lost.join() !== ref.current.lost.join();
      ref.current = next;
      if (changed) setLost(next.lost);
    });
  }, [controller, lossS, active]);
  return lost;
}

// ---- battery -----------------------------------------------------------------------------------

/** 'low' at or below the setting, 'critical' at or below half of it, null when fine or not reported. */
export function batteryLevel(percent: number | null | undefined, lowPct: number): 'low' | 'critical' | null {
  if (percent === null || percent === undefined || !Number.isFinite(percent)) return null;
  if (percent <= lowPct / 2) return 'critical';
  if (percent <= lowPct) return 'low';
  return null;
}
