/**
 * The live headset readouts as plain data (formatting only, from the latest fresh heart frame).
 * Measured or null: a null value is null here and shows as a dash, never a held value.
 */
import type { HeartFrame, Measured } from '../../engine/frames';
import type { SessionType } from '../../mind';
import { HARMONY_WORDS, HEADSET_LIVE, POSITION_WORDS, STILLNESS_WORDS } from '../copy';

export interface HeadsetReadout {
  key: 'stillness' | 'heart' | 'breath' | 'harmony' | 'position' | 'focus' | 'oxygen';
  label: string;
  /** Formatted value, or null when not measured. */
  value: string | null;
  sub: string | null;
}

const mv = (m: Measured | null | undefined): number | null => (m && m.v !== null && Number.isFinite(m.v) ? m.v : null);

/** Pulse quality under this reads as faint (display only). */
export const PULSE_FAINT_BELOW = 0.5;

/** The readouts for one heart frame (already checked for freshness). Pure. */
export function headsetReadouts(h: HeartFrame | null, sessionType: SessionType | null = null): HeadsetReadout[] {
  if (!h) return [];
  const out: HeadsetReadout[] = [];
  if (h.body) {
    // The percent and the word come from the same measured score: the word is the engine's zone,
    // which is that stillness score with hysteresis. No word without a percent.
    const s = mv(h.body.stillness);
    out.push({ key: 'stillness', label: HEADSET_LIVE.stillness, value: s === null ? null : `${Math.round(s * 100)}%`, sub: s === null || !h.body.zone ? null : STILLNESS_WORDS[h.body.zone] });
  }
  if (h.source !== 'none' || sessionType === 'heart') {
    const hr = mv(h.hr_bpm);
    const q = mv(h.ppg_quality);
    const faint = h.source === 'headset_ppg' && (q === null || q < PULSE_FAINT_BELOW);
    out.push({ key: 'heart', label: HEADSET_LIVE.heart, value: hr === null ? null : `${Math.round(hr)}`, sub: faint ? HEADSET_LIVE.pulseWeak : hr === null ? null : 'bpm' });
  }
  if (h.respiration) {
    const b = mv(h.respiration.bpm);
    out.push({ key: 'breath', label: HEADSET_LIVE.breath, value: b === null ? null : b.toFixed(1), sub: b === null ? null : '/min' });
    const hm = mv(h.respiration.harmony);
    if (h.respiration.pacer || hm !== null || sessionType === 'breath') {
      out.push({ key: 'harmony', label: HEADSET_LIVE.harmony, value: hm === null ? null : `${Math.round(hm * 100)}%`, sub: h.respiration.harmony_band ? HARMONY_WORDS[h.respiration.harmony_band] : null });
    }
  }
  if (h.position) out.push({ key: 'position', label: HEADSET_LIVE.position, value: h.position.label ? POSITION_WORDS[h.position.label] : null, sub: null });
  if (h.optics) {
    const f = mv(h.optics.focus.level);
    if (h.optics.layout !== 'classic' || sessionType === 'focus') out.push({ key: 'focus', label: HEADSET_LIVE.focus, value: f === null ? null : `${Math.round(f)}`, sub: h.optics.focus.active ? '▲' : null });
    const o = mv(h.optics.spo2.pct);
    if (o !== null) out.push({ key: 'oxygen', label: HEADSET_LIVE.oxygen, value: `${Math.round(o)}%`, sub: null });
  }
  return out;
}

