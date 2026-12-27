/**
 * Measured strengths (0..1, or null when not measured) for the four cross-system biofeedback
 * sound and training channels:
 *  - flow:  back-over-front hypofrontality ("In the flow", CascadeFrame.in_the_flow)
 *  - link:  0.1 Hz Mayer slow-wave phase locking & coherence, both beating the chance draws (LinkFrame)
 *  - sync:  the same alpha peak at both ears, evenly (CascadeFrame.hemispheres). A match, not synchrony:
 *           all four sensors share one reference, so "in step" cannot be told from it (spec 9)
 *  - blood: prefrontal HbO oxygenation focus state above baseline (HeartFrame.optics.focus)
 *
 * Shared by AudioEngine and TargetTracker so the time shown as "held" is the exact time the
 * chosen library instrument played (CLAUDE.md rules 1, 2, 3).
 */
import type { CascadeFrame, HeartFrame, LinkFrame, Measured } from '../engine/frames.ts';

export const BIO_STALE_S = 2.5;

const clamp01 = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x);

/** Back-over-front spectrum balance + posterior alpha/theta/cascade summary, 0..1 or null. */
export function flowStrength(c: CascadeFrame | null | undefined): number | null {
  if (!c || c.why !== 'ok' || c.blink || !c.in_the_flow) return null;
  const s = c.in_the_flow.summary.v;
  const db = c.in_the_flow.size_ratio_db.v;
  if (s === null || !Number.isFinite(s) || db === null || !Number.isFinite(db)) return null;
  // Require posterior spectrum at least as strong as forehead (db > 0) and summary above neutral.
  if (db <= 0 || s < 0.48) return 0;
  return clamp01((s - 0.48) / 0.42);
}

/** Share of the chance draws that may do as well (the engine's `link_p_max`, spec section 14). */
export const LINK_P_MAX = 0.05;

/** Does a coupling value beat the chance draws, not just their average? Chance beats its own average half the time. */
export const beatsChance = (v: Measured, p: Measured): boolean => v.v !== null && p.v !== null && p.v < LINK_P_MAX;

/** 0.1 Hz brain-heart slow-wave coupling beyond phase-randomised chance draws, 0..1 or null. */
export function linkStrength(l: LinkFrame | null | undefined): number | null {
  if (!l || l.heart_source === 'none') return null;
  const idx = l.index.v;
  const plv = l.plv.v;
  if (idx === null || !Number.isFinite(idx) || plv === null || l.plv_p.v === null) return null;
  if (!beatsChance(l.plv, l.plv_p) || !beatsChance(l.coherence, l.coherence_p) || idx <= 0.05) return 0;
  return clamp01((idx - 0.05) / 0.45);
}

/** Left/right ear alpha peak frequency sync paired with 2nd-order spectrum symmetry, 0..1 or null. */
export function syncStrength(c: CascadeFrame | null | undefined): number | null {
  if (!c || c.why !== 'ok' || c.blink || !c.hemispheres) return null;
  const sync = c.hemispheres.alpha_sync.v;
  const sym = c.hemispheres.spectrum_symmetry_pct.v;
  if (sync === null || !Number.isFinite(sync)) return null;
  if (sync < 1) return 0;
  if (sym !== null && Number.isFinite(sym)) {
    return sym < 50 ? 0 : clamp01(0.2 + ((sym - 50) / 45) * 0.8);
  }
  return 0.5;
}

/** Prefrontal oxygenation focus boost above baseline (Muse S Athena optics), 0..1 or null. */
export function bloodStrength(h: HeartFrame | null | undefined): number | null {
  const opt = h?.optics;
  if (!opt || opt.motion) return null;
  const lv = opt.focus.level.v;
  if (lv === null || !Number.isFinite(lv)) return null;
  if (!opt.focus.active) return 0;
  return clamp01(Math.max(0.25, (lv - 50) / 45));
}
