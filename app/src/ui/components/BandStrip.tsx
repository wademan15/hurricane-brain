/** The five bands as they are measured now: power above the fitted background, dB. A dash when not measured. */
import type { BandName } from '../../engine/frames';

const ORDER: { k: BandName; label: string }[] = [
  { k: 'delta', label: 'Delta' },
  { k: 'theta', label: 'Theta' },
  { k: 'alpha', label: 'Alpha' },
  { k: 'beta', label: 'Beta' },
  { k: 'gamma', label: 'Gamma' },
];
/** Bar scale: 0 to this many dB above background fills the bar (display only). */
const FULL_DB = 12;

export function BandStrip({ bands }: { bands: Record<BandName, number | null> | null }) {
  return (
    <div className="band-strip" role="group" aria-label="Brainwave bands, power above background" data-info="Each band's power above your own background, in decibels, at the sensors behind the ears. Taller means that rhythm stands out more right now.">
      {ORDER.map(({ k, label }) => {
        const v = bands?.[k] ?? null;
        const frac = v === null ? 0 : Math.max(0, Math.min(1, v / FULL_DB));
        return (
          <div key={k} className={`band band-${k} ${v === null ? 'nm' : ''}`}>
            <div className="band-bar"><i style={{ height: `${frac * 100}%` }} /></div>
            <span className="band-v">{v === null ? <span aria-label="not measured">–</span> : `${v.toFixed(1)}`}</span>
            <span className="band-l">{label}</span>
          </div>
        );
      })}
    </div>
  );
}
