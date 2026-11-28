/**
 * Small, honest charts for the progress screens: points are measured values only, nothing is
 * interpolated between days, and an empty series says so. Colours come from the theme tokens.
 */
import type { TrendPoint, SeriesPoint } from '../../progress';

const W = 320;
const H = 120;
const PAD = { l: 34, r: 8, t: 8, b: 20 };

function scale(vals: number[], lo?: number, hi?: number) {
  let a = lo ?? Math.min(...vals);
  let b = hi ?? Math.max(...vals);
  if (!(b > a)) { a -= 0.5; b += 0.5; }
  const pad = (b - a) * 0.08;
  a -= pad; b += pad;
  return (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - (v - a) / (b - a));
}

/** Morning vagal tone (ln RMSSD) by day: dots, the 7-day mean line and the normal-range band. */
export function VagalTrendChart({ points, label }: { points: TrendPoint[]; label: string }) {
  if (points.length < 2) return <p className="dim small">Two or more morning readings draw your trend here.</p>;
  const vals = points.flatMap((p) => [p.value, p.mean7 ?? p.value, p.lo ?? p.value, p.hi ?? p.value]);
  const y = scale(vals);
  const x = (i: number) => PAD.l + ((W - PAD.l - PAD.r) * i) / Math.max(1, points.length - 1);
  const band = points.map((p, i) => (p.lo !== null && p.hi !== null ? { i, lo: p.lo, hi: p.hi } : null)).filter((b): b is { i: number; lo: number; hi: number } => b !== null);
  const bandPath = band.length > 1 ? `M${band.map((b) => `${x(b.i)},${y(b.hi)}`).join('L')}L${band.slice().reverse().map((b) => `${x(b.i)},${y(b.lo)}`).join('L')}Z` : '';
  const mean = points.map((p, i) => (p.mean7 === null ? null : `${x(i)},${y(p.mean7)}`)).filter(Boolean).join('L');
  const last = points[points.length - 1];
  return (
    <figure style={{ margin: 0 }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${label}. Latest ${last.value.toFixed(2)} on ${last.day}.`}>
        {bandPath ? <path d={bandPath} fill="var(--accent)" opacity={0.12} /> : null}
        {mean ? <path d={`M${mean}`} fill="none" stroke="var(--accent)" strokeWidth={2} /> : null}
        {points.map((p, i) => <circle key={p.day} cx={x(i)} cy={y(p.value)} r={2.6} fill="var(--text)" opacity={0.75} />)}
        <text x={2} y={PAD.t + 8} fontSize={9} fill="var(--dim)">{Math.max(...vals).toFixed(1)}</text>
        <text x={2} y={H - PAD.b} fontSize={9} fill="var(--dim)">{Math.min(...vals).toFixed(1)}</text>
        <text x={PAD.l} y={H - 4} fontSize={9} fill="var(--dim)">{points[0].day}</text>
        <text x={W - PAD.r} y={H - 4} fontSize={9} fill="var(--dim)" textAnchor="end">{last.day}</text>
      </svg>
      <figcaption className="small dim">Dots: each morning. Line: 7-day average. Shaded: your normal range.</figcaption>
    </figure>
  );
}

/** A small dot series by date. */
export function DotSeries({ points, label, fmt = (v) => v.toFixed(2), lo, hi }: { points: SeriesPoint[]; label: string; fmt?: (v: number) => string; lo?: number; hi?: number }) {
  if (!points.length) return <p className="dim small">No results yet.</p>;
  const y = scale(points.map((p) => p.value), lo, hi);
  const x = (i: number) => PAD.l + ((W - PAD.l - PAD.r) * i) / Math.max(1, points.length - 1);
  const last = points[points.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${label}. Latest ${fmt(last.value)} on ${last.day}.`}>
      {points.map((p, i) => <circle key={`${p.day}-${i}`} cx={x(i)} cy={y(p.value)} r={3} fill="var(--accent)" />)}
      <text x={2} y={PAD.t + 8} fontSize={9} fill="var(--dim)">{fmt(hi ?? Math.max(...points.map((p) => p.value)))}</text>
      <text x={2} y={H - PAD.b} fontSize={9} fill="var(--dim)">{fmt(lo ?? Math.min(...points.map((p) => p.value)))}</text>
      <text x={PAD.l} y={H - 4} fontSize={9} fill="var(--dim)">{points[0].day}</text>
      <text x={W - PAD.r} y={H - 4} fontSize={9} fill="var(--dim)" textAnchor="end">{last.day}</text>
    </svg>
  );
}

/** A plain progress bar 0..1. */
export function Bar({ share, label }: { share: number; label: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, share)) * 100);
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} style={{ height: 8, borderRadius: 4, background: 'var(--border)', overflow: 'hidden' }}>
      <div style={{ width: `${pct}%`, height: '100%', background: 'var(--accent)' }} />
    </div>
  );
}

const ZONE_TONE = { red: 'var(--bad)', yellow: 'var(--warn)', green: 'var(--ok)' } as const;

/** The readiness score as a number in a ring, coloured by zone, with the zone word (never colour alone). */
export function ReadinessRing({ score, zone }: { score: number; zone: 'red' | 'yellow' | 'green' }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  const word = zone === 'green' ? 'at or above usual' : zone === 'yellow' ? 'a little below usual' : 'well below usual';
  return (
    <svg viewBox="0 0 80 80" width={80} height={80} role="img" aria-label={`Readiness ${score} of 10, ${word}`}>
      <circle cx={40} cy={40} r={r} fill="none" stroke="var(--border)" strokeWidth={7} />
      <circle cx={40} cy={40} r={r} fill="none" stroke={ZONE_TONE[zone]} strokeWidth={7} strokeDasharray={`${(c * score) / 10} ${c}`} transform="rotate(-90 40 40)" strokeLinecap="round" />
      <text x={40} y={46} textAnchor="middle" fontSize={20} fill="var(--text)">{score}</text>
    </svg>
  );
}
