/**
 * The live headset readouts: stillness, heart rate (with the pulse sensor's quality when it is
 * faint), breathing rate and harmony, head position, focus and blood oxygen (Athena). Measured or
 * null: a null value shows a dash (labelled "not measured" for screen readers), never a held value.
 * Layout over the latest fresh heart frame only; nothing is computed here but formatting.
 */
import type { HeartFrame } from '../../engine/frames';
import type { SessionType } from '../../mind';
import { headsetReadouts } from './headsetReadouts';

export type { HeadsetReadout } from './headsetReadouts';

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
