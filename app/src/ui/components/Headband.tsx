/**
 * The Muse headband, drawn as an object: a brushed graphite halo seen from above and behind, as
 * you wear it, with the forehead module at the front and the ear pods at the sides. Each sensor
 * pad lights warm gold only when the engine measures good contact on it; the light track under
 * the band fills while the fit holds (rule 1: measured or still). Pure drawing.
 */
export type PadState = 'unknown' | 'ok' | 'bad';

const CX = 200;
const CY = 118;
const RX = 150;
const RY = 54;
/** A point on the band's ellipse: t = 0 is the front centre, +-PI/2 the ears. */
const at = (t: number, dr = 0) => ({ x: CX + (RX + dr) * Math.sin(t), y: CY + (RY + dr * 0.36) * Math.cos(t) });

export const PADS: { name: string; t: number }[] = [
  { name: 'TP9', t: -Math.PI / 2 },
  { name: 'AF7', t: -0.42 },
  { name: 'AF8', t: 0.42 },
  { name: 'TP10', t: Math.PI / 2 },
];

function arc(t0: number, t1: number, dr = 0, steps = 48): string {
  let d = '';
  for (let i = 0; i <= steps; i++) {
    const p = at(t0 + ((t1 - t0) * i) / steps, dr);
    d += `${i ? 'L' : 'M'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
  }
  return d;
}

export function Headband({
  pads, progress, labels = false, infoFor,
}: { pads: Record<string, PadState>; progress: number; labels?: boolean; infoFor?: (name: string) => string }) {
  const front = arc(-Math.PI / 2, Math.PI / 2);
  const back = arc(Math.PI / 2, (3 * Math.PI) / 2);
  const floor = arc(-Math.PI / 2, Math.PI / 2, 0, 64);
  return (
    <svg viewBox="0 0 400 250" className="hb-svg" role="img" aria-label="Your headband, with its four sensors">
      <defs>
        <linearGradient id="hb-metal" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#151b27" />
          <stop offset="0.22" stopColor="#3b4456" />
          <stop offset="0.5" stopColor="#8b93a3" />
          <stop offset="0.78" stopColor="#3b4456" />
          <stop offset="1" stopColor="#151b27" />
        </linearGradient>
        <linearGradient id="hb-back" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#1a2130" />
          <stop offset="0.5" stopColor="#2a3243" />
          <stop offset="1" stopColor="#1a2130" />
        </linearGradient>
        <linearGradient id="hb-pod" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#4a5367" />
          <stop offset="0.45" stopColor="#262d3c" />
          <stop offset="1" stopColor="#10151f" />
        </linearGradient>
        <radialGradient id="hb-pad-on">
          <stop offset="0" stopColor="#fff4d6" />
          <stop offset="0.45" stopColor="#e7c47c" />
          <stop offset="1" stopColor="#9c7431" />
        </radialGradient>
        <radialGradient id="hb-bloom">
          <stop offset="0" stopColor="#e7c47c" stopOpacity="0.55" />
          <stop offset="1" stopColor="#e7c47c" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="hb-shadow">
          <stop offset="0" stopColor="#000" stopOpacity="0.55" />
          <stop offset="1" stopColor="#000" stopOpacity="0" />
        </radialGradient>
        <filter id="hb-soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.2" /></filter>
      </defs>

      {/* floor: shadow and the fit light track */}
      <ellipse cx={CX} cy={CY + 92} rx={RX * 0.95} ry={20} fill="url(#hb-shadow)" />
      <g transform={`translate(0 ${92}) scale(1 0.34) translate(0 ${CY * 1.94})`}>
        <path d={floor} className="hb-track" />
        {progress > 0 ? <path d={floor} className="hb-track-on" pathLength={1} style={{ strokeDasharray: `${progress} 1` }} /> : null}
      </g>

      {/* the band: far side, then the near side over it */}
      <path d={back} fill="none" stroke="url(#hb-back)" strokeWidth="6" strokeLinecap="round" />
      <path d={front} fill="none" stroke="#0a0e16" strokeWidth="13" strokeLinecap="round" opacity="0.6" transform="translate(0 3)" filter="url(#hb-soft)" />
      <path d={front} fill="none" stroke="url(#hb-metal)" strokeWidth="10" strokeLinecap="round" />
      <path d={arc(-1.25, 1.25, -3.2)} fill="none" stroke="#ffffff" strokeOpacity="0.22" strokeWidth="0.9" strokeLinecap="round" />

      {/* ear pods */}
      {[-1, 1].map((s) => {
        const p = at((s * Math.PI) / 2);
        return (
          <g key={s}>
            <rect x={p.x - 11} y={p.y - 16} width="22" height="40" rx="11" fill="url(#hb-pod)" stroke="#5a6478" strokeOpacity="0.5" strokeWidth="0.8" />
            <rect x={p.x - 7} y={p.y - 12} width="2" height="22" rx="1" fill="#fff" opacity="0.12" />
          </g>
        );
      })}

      {/* forehead module */}
      {(() => {
        const p = at(0);
        return (
          <g>
            <rect x={p.x - 46} y={p.y - 11} width="92" height="22" rx="11" fill="url(#hb-pod)" stroke="#6a7488" strokeOpacity="0.55" strokeWidth="0.8" />
            <rect x={p.x - 38} y={p.y - 8} width="76" height="1.4" rx="0.7" fill="#fff" opacity="0.18" />
            <circle cx={p.x} cy={p.y + 1} r="4.2" fill="none" stroke="#f6f1e6" strokeOpacity="0.55" strokeWidth="0.8" />
            <circle cx={p.x} cy={p.y + 1} r="1.3" fill="#d9b263" />
          </g>
        );
      })()}

      {/* sensor pads */}
      {PADS.map((pd) => {
        const ear = Math.abs(pd.t) > 1;
        const p = ear ? { x: at(pd.t).x, y: at(pd.t).y + 14 } : at(pd.t, -9);
        const state = pads[pd.name] ?? 'unknown';
        return (
          <g key={pd.name} className={`hb-pad ${state}`} data-sensor={pd.name} data-state={state} data-info={infoFor?.(pd.name)}>
            {state === 'ok' ? <circle cx={p.x} cy={p.y} r="22" fill="url(#hb-bloom)" /> : null}
            <ellipse cx={p.x} cy={p.y} rx={ear ? 5.5 : 9} ry={ear ? 8 : 4.6} fill={state === 'ok' ? 'url(#hb-pad-on)' : '#141a26'} stroke={state === 'ok' ? '#fff0c8' : state === 'bad' ? '#d9b263' : '#59637a'} strokeWidth={state === 'bad' ? 1 : 0.8} strokeDasharray={state === 'bad' ? '2 1.6' : undefined} />
            {/* a generous invisible hit area for Info mode */}
            <circle cx={p.x} cy={p.y} r="20" fill="transparent" />
            {labels ? <text x={p.x} y={ear ? p.y + 34 : p.y + 21} textAnchor="middle" className="hb-label">{ear ? 'ear' : 'brow'}</text> : null}
          </g>
        );
      })}
    </svg>
  );
}
