/**
 * How close a training session is to its target, and what is still missing, from the same engine
 * frames and the same rules that decide "held" (target.ts). Before a hold there is silence, so
 * this is what a person can steer by until the sound arrives.
 *
 * A rung lights only when the engine has measured that step: nothing is estimated between rungs,
 * and with nothing measured no rung is lit. The words name counts and conditions; alignment
 * numbers stay where octave and chance sit beside them (CLAUDE.md rule 3).
 */
import type { CascadeFrame, HeartFrame, LinkFrame, Measured, SlowFrame } from '../../engine/frames';
import { bloodStrength, flowStrength, linkStrength, syncStrength } from '../../audio/bio-states';
import { LIBRARY_PARAMS } from '../../audio/library/catalog';
import type { SoundStateKey } from '../../audio/settings';
import { MIN_CASCADE_PEAKS, alignedStatus } from '../stateStatus';
import { TARGET_PARAMS, siteOk, targetStrength } from './target';

export interface Approach {
  /** Rungs reached, 0..of. `of` means the target is held. */
  rung: number;
  of: number;
  /** What is there and what is missing, a few plain words. */
  line: string;
}

const val = (m: Measured | null | undefined): number | null => (m && m.v !== null && Number.isFinite(m.v) ? m.v : null);
const BLIND = 'Waiting for a clear signal';
const blind = (of: number): Approach => ({ rung: 0, of, line: BLIND });

function bandApproach(f: SlowFrame, band: 'delta' | 'theta' | 'alpha' | 'beta' | 'gamma'): Approach {
  const of = 3;
  const v = targetStrength(f, band);
  if (v === null) return blind(of);
  const here = f.tracks.filter((t) => t.band === band && t.low_confidence !== true && siteOk(TARGET_PARAMS.site, t.site));
  const peak = here.find((t) => t.state !== 'new');
  if (!peak) {
    // Held on band power alone (band-gate.ts): the band stands clear of the background with no narrow peak.
    if (v >= LIBRARY_PARAMS.onAt) return { rung: of, of, line: `${band[0].toUpperCase()}${band.slice(1)} power above background` };
    const slow = f.tracks.find((t) => t.band === band && t.low_confidence === true && t.state !== 'new' && siteOk(TARGET_PARAMS.site, t.site));
    const slowHz = val(slow?.freq);
    if (!here.length && slowHz !== null) return { rung: 1, of, line: `${slowHz.toFixed(1)} Hz ${band}, too slow to be sure of` };
    return here.length ? { rung: 1, of, line: `${band === 'alpha' ? 'An' : 'A'} ${band} peak is forming` } : { rung: 0, of, line: `No ${band} peak yet` };
  }
  const hz = val(peak.freq);
  const at = hz === null ? `${band} peak` : `${hz.toFixed(1)} Hz ${band} peak`;
  if (v < LIBRARY_PARAMS.onAt) return { rung: 2, of, line: `${at}, still faint` };
  const db = val(f.spectra.find((s) => s.site === TARGET_PARAMS.site)?.bands?.[band]?.above_bg_db);
  return { rung: of, of, line: db === null ? at : `${at}, ${db.toFixed(0)} dB up` };
}

function alignApproach(f: SlowFrame, k: 'phi' | 'octave'): Approach {
  const of = MIN_CASCADE_PEAKS + 1;
  if (!f.quality.some((q) => q.usable)) return blind(of);
  const step = k === 'phi' ? 'golden' : 'octave';
  if (alignedStatus(f.states[k]) === 'holding') return { rung: of, of, line: `Peaks in ${step} steps, above chance` };
  const peaks = f.tracks.filter((t) => t.state === 'confirmed').length;
  const inStep = f.cascades[k].tracks.filter((id) => f.tracks.some((t) => t.id === id && t.state === 'confirmed')).length;
  if (inStep >= MIN_CASCADE_PEAKS && f.states[k].active) return { rung: MIN_CASCADE_PEAKS, of, line: `${inStep} peaks in ${step} steps, easing off` };
  if (inStep >= MIN_CASCADE_PEAKS) return { rung: MIN_CASCADE_PEAKS, of, line: `${inStep} peaks in ${step} steps, not yet above chance` };
  if (inStep === 2) return { rung: 2, of, line: `2 of ${MIN_CASCADE_PEAKS} peaks in ${step} steps` };
  if (peaks === 0) return { rung: 0, of, line: 'No clear peaks yet' };
  return { rung: 1, of, line: peaks === 1 ? `1 peak, ${MIN_CASCADE_PEAKS} needed` : `${peaks} peaks, none in ${step} steps` };
}

function bothApproach(f: SlowFrame): Approach {
  const phi = alignApproach(f, 'phi');
  const oct = alignApproach(f, 'octave');
  const of = phi.of + oct.of;
  const rung = phi.rung + oct.rung;
  if (phi.line === BLIND) return blind(of);
  if (rung === of) return { rung, of, line: 'Golden and octave, both above chance' };
  if (phi.rung === phi.of) return { rung, of, line: `Golden is holding. Octave: ${oct.line.toLowerCase()}` };
  if (oct.rung === oct.of) return { rung, of, line: `Octave is holding. Golden: ${phi.line.toLowerCase()}` };
  const inStep = (k: 'phi' | 'octave') => f.cascades[k].tracks.length;
  return { rung, of, line: `Golden ${Math.min(inStep('phi'), MIN_CASCADE_PEAKS)} of ${MIN_CASCADE_PEAKS} peaks, octave ${Math.min(inStep('octave'), MIN_CASCADE_PEAKS)} of ${MIN_CASCADE_PEAKS}` };
}

/** Approach to a target read from slow frames; null for the targets other frames carry. */
export function slowApproach(f: SlowFrame, target: SoundStateKey): Approach | null {
  if (target === 'phi' || target === 'octave') return alignApproach(f, target);
  if (target === 'both') return bothApproach(f);
  if (target === 'delta' || target === 'theta' || target === 'alpha' || target === 'beta' || target === 'gamma') return bandApproach(f, target);
  return null;
}

export function flowApproach(c: CascadeFrame): Approach {
  const of = 2;
  const v = flowStrength(c);
  if (v === null) return { rung: 0, of, line: c.blink ? 'Blink: reading again in a moment' : BLIND };
  const db = val(c.in_the_flow?.size_ratio_db) ?? 0;
  if (v >= LIBRARY_PARAMS.onAt) return { rung: of, of, line: `Back brain ${db.toFixed(0)} dB brighter than forehead` };
  return db <= 0
    ? { rung: 0, of, line: `Forehead ${Math.abs(db).toFixed(0)} dB brighter than back brain` }
    : { rung: 1, of, line: 'Back brain leads, rhythms still gathering' };
}

export function syncApproach(c: CascadeFrame): Approach {
  const of = 2;
  const v = syncStrength(c);
  if (v === null) return { rung: 0, of, line: c.blink ? 'Blink: reading again in a moment' : BLIND };
  const l = val(c.hemispheres?.alpha_left_hz);
  const r = val(c.hemispheres?.alpha_right_hz);
  if (v >= LIBRARY_PARAMS.onAt) return { rung: of, of, line: l === null ? 'Both ears on one alpha' : `Both ears on ${l.toFixed(1)} Hz` };
  if (val(c.hemispheres?.alpha_sync) === 1) return { rung: 1, of, line: 'Same alpha, sides still uneven' };
  return { rung: 0, of, line: l === null || r === null ? 'Alpha needed at both ears' : `Left ${l.toFixed(1)} Hz, right ${r.toFixed(1)} Hz` };
}

export function linkApproach(l: LinkFrame): Approach {
  const of = 3;
  const v = linkStrength(l);
  if (l.heart_source === 'none') return { rung: 0, of, line: 'Waiting for your pulse' };
  if (v === null) return { rung: 0, of, line: 'Gathering slow heart and brain waves' };
  if (v >= LIBRARY_PARAMS.onAt) return { rung: of, of, line: 'Heart and brain in step, above chance' };
  const above = (a: Measured, b: Measured) => { const x = val(a); const y = val(b); return x !== null && y !== null && x > y; };
  const plv = above(l.plv, l.plv_chance);
  const coh = above(l.coherence, l.coherence_chance);
  if (plv && coh) return { rung: 2, of, line: 'In step, still faint' };
  if (plv) return { rung: 1, of, line: 'Timing in step, strength not yet' };
  if (coh) return { rung: 1, of, line: 'Strength in step, timing not yet' };
  return { rung: 0, of, line: 'Heart and brain not yet in step' };
}

export function bloodApproach(h: HeartFrame): Approach {
  const of = 2;
  const o = h.optics;
  if (!o) return { rung: 0, of, line: 'Needs the Muse S Athena light sensor' };
  if (o.motion) return { rung: 0, of, line: 'Movement: hold still for a moment' };
  const v = bloodStrength(h);
  const level = val(o.focus.level);
  if (v === null || level === null) return { rung: 0, of, line: 'Taking your starting level' };
  if (v >= LIBRARY_PARAMS.onAt) return { rung: of, of, line: 'Oxygen above your starting level' };
  return level > 50 ? { rung: 1, of, line: 'Rising above your starting level' } : { rung: 0, of, line: 'At your starting level' };
}
