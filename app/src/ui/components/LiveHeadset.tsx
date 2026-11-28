/**
 * The live headset readouts: stillness, heart rate (with the pulse sensor's quality when it is
 * faint), breathing rate and harmony, head position, focus and blood oxygen (Athena). Measured or
 * null: a null value shows a dash (labelled "not measured" for screen readers), never a held value.
 * Layout over the latest fresh heart frame only; nothing is computed here but formatting.
 */
import type { HeartFrame, Measured } from '../../engine/frames';
import type { SessionType } from '../../mind';
import { HARMONY_WORDS, HEADSET_LIVE, POSITION_WORDS } from '../copy';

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
    const s = mv(h.body.stillness);
    out.push({ key: 'stillness', label: HEADSET_LIVE.stillness, value: s === null ? null : `${Math.round(s * 100)}%`, sub: h.body.still ? HEADSET_LIVE.still : HEADSET_LIVE.moving });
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

export function LiveHeadset({ heart, sessionType }: { heart: HeartFrame | null; sessionType: SessionType | null }) {
  const items = headsetReadouts(heart, sessionType);
  if (!items.length) return null;
  return (
    <div className="headset-live" data-testid="headset-live" role="group" aria-label="Body, heart and breath">
      {items.map((r) => (
        <div key={r.key} className="hl" data-key={r.key}>
          <span className="k">{r.label}</span>
          {r.value === null ? <span className="v" aria-label="not measured">–</span> : <span className="v">{r.value}</span>}
          {r.sub ? <span className="s">{r.sub}</span> : null}
        </div>
      ))}
    </div>
  );
}
