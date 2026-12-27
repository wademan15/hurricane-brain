/**
 * What the Full data view's heart row shows for a heart frame. Heart rate from any source. RMSSD
 * only from a chest strap: the headset's RMSSD stays off the live screen until a real recording
 * against a strap checks it. Heart lab shows it, labelled as an estimate, so the note points there (lab/results/2026-12-01-headset-rmssd-and-sensitivity.md, P1-9 hero).
 */
import type { HeartFrame } from '../../engine/frames';
import type { UiReason } from '../measured';

export interface HeartNow { hr: number | null; rmssd: number | null; hrWhy: UiReason; rmssdWhy: UiReason; rmssdNote: string | null }
const fin = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : v);

export function heartNowOf(f: HeartFrame): HeartNow {
  const strap = f.source === 'chest_strap';
  return {
    hr: fin(f.hr_bpm.v),
    hrWhy: f.hr_bpm.why,
    rmssd: strap ? fin(f.rmssd_ms.v) : null,
    rmssdWhy: f.rmssd_ms.why,
    rmssdNote: f.source === 'headset_ppg' ? 'estimate in Heart lab' : null,
  };
}
