/**
 * The session as one picture: time across, frequency as height, each rhythm in its own colour and
 * as tall as it stood above the background, gold and violet light where those alignments held, and
 * the heart underneath. Touch it to read any moment. Drawn from the stored per-second rows; what
 * was not measured is empty.
 */
import { useId, useMemo, useState, type PointerEvent } from 'react';
import type { KeyRow } from '../../storage';
import { signalVar } from '../../viz/signals';
import { PORTRAIT, PORTRAIT_BANDS, altitude, heldRuns, portraitColumns, type PortraitColumn } from '../session/portrait';

const W = 600;
const SKY = 220;
const HEART = 52;
const GAP = 10;

const yOf = (hz: number) => SKY * (1 - altitude(hz));
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Ridges over `base`, one per unbroken run of values: the filled shape, and its crest. */
function ridge(vals: (number | null)[], x: (i: number) => number, base: number, y: (v: number) => number): { fill: string; crest: string } {
  let fill = '';
  let crest = '';
  let last: string | null = null;
  const end = () => { if (last !== null) fill += `L${last},${base.toFixed(1)}Z`; last = null; };
  vals.forEach((v, i) => {
    if (v === null) { end(); return; }
    const top = y(v).toFixed(1);
    // A run starts and ends on the edges of its own seconds, so a lone second still has width.
    if (last === null) { fill += `M${x(i).toFixed(1)},${base.toFixed(1)}L${x(i).toFixed(1)},${top}`; crest += `M${x(i).toFixed(1)},${top}`; }
    fill += `L${x(i + 0.5).toFixed(1)},${top}`;
    crest += `L${x(i + 0.5).toFixed(1)},${top}`;
    if (i === vals.length - 1 || vals[i + 1] === null) {
      fill += `L${x(i + 1).toFixed(1)},${top}`;
      crest += `L${x(i + 1).toFixed(1)},${top}`;
    }
    last = x(i + (i === vals.length - 1 || vals[i + 1] === null ? 1 : 0.5)).toFixed(1);
  });
  end();
  return { fill, crest };
}

/** A line through measured values. It breaks at a gap, and where `jump` says the next value is another thing. */
function line(vals: (number | null)[], x: (i: number) => number, y: (v: number) => number, jump?: (a: number, b: number) => boolean): string {
  let d = '';
  let prev: number | null = null;
  vals.forEach((v, i) => {
    if (v !== null) {
      const joined = prev !== null && !jump?.(prev, v);
      d += joined ? `L${x(i + 0.5).toFixed(1)},${y(v).toFixed(1)}` : `M${x(i).toFixed(1)},${y(v).toFixed(1)}L${x(i + 0.5).toFixed(1)},${y(v).toFixed(1)}`;
    }
    prev = v;
  });
  return d;
}

/** The strongest peak has passed to another rhythm when it moves this far in one column: no line between them. */
const peakMoved = (a: number, b: number) => Math.abs(Math.log2(b / a)) > PORTRAIT.peakJumpOct;

const NAMES: Record<string, string> = { delta: 'Delta', theta: 'Theta', alpha: 'Alpha', beta: 'Beta', gamma: 'Gamma' };

function Moment({ c }: { c: PortraitColumn }) {
  const top = PORTRAIT_BANDS.filter((b) => (c.bands[b.band] ?? 0) > 0).sort((a, b) => (c.bands[b.band] as number) - (c.bands[a.band] as number))[0];
  const parts = [
    c.peak !== null ? `strongest peak ${c.peak.toFixed(1)} Hz` : null,
    top ? `${NAMES[top.band].toLowerCase()} ${(c.bands[top.band] as number).toFixed(0)} dB up` : null,
    c.heart !== null ? `heart ${Math.round(c.heart)}` : null,
    (c.phi ?? 0) >= 0.5 ? 'golden held' : null,
    (c.oct ?? 0) >= 0.5 ? 'octave held' : null,
  ].filter(Boolean);
  return <><strong>{clock(c.t)}</strong> {parts.length ? parts.join(' · ') : 'not measured'}</>;
}

export function SessionPortrait({ rows, tint, mini = false }: { rows: KeyRow[]; tint?: string; mini?: boolean }) {
  const cols = useMemo(() => portraitColumns(rows, mini ? PORTRAIT.miniColumns : PORTRAIT.columns), [rows, mini]);
  const id = useId().replace(/[^\w-]/g, '');
  const [at, setAt] = useState<number | null>(null);
  const x = (i: number) => (i / Math.max(1, cols.length)) * W;
  const hearts = cols.map((c) => c.heart);
  const hv = hearts.filter((h): h is number => h !== null);
  const showHeart = hv.length > 0 && !mini;
  const lo = Math.min(...hv) - PORTRAIT.heartPadBpm;
  const hi = Math.max(...hv) + PORTRAIT.heartPadBpm;
  const H = SKY + (showHeart ? GAP + HEART : 0);
  const heartY = (v: number) => SKY + GAP + HEART * (1 - (v - lo) / (hi - lo));
  const phi = heldRuns(cols, 'phi');
  const oct = heldRuns(cols, 'oct');
  const held = heldRuns(cols, 'target');
  const len = rows.length ? rows[rows.length - 1].t - rows[0].t : 0;
  const picture = (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`The session over ${clock(len)}: each rhythm above your background, ${phi.length ? 'with' : 'without'} golden ratio holds, ${oct.length ? 'with' : 'without'} octave holds${showHeart ? `, heart from ${Math.round(Math.min(...hv))} to ${Math.round(Math.max(...hv))} beats a minute` : ''}`}>
      {([['oct', oct], ['phi', phi]] as const).map(([k, runs]) => (
        <g key={k} className={`pt-light-${k}`}>
          <linearGradient id={`${id}${k}`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={0} y2={SKY}>
            <stop offset="0" stopColor="currentColor" stopOpacity="0.5" /><stop offset="1" stopColor="currentColor" stopOpacity="0.08" />
          </linearGradient>
          {runs.map(([a, b]) => <rect key={a} x={x(a)} width={x(b + 1) - x(a)} y={0} height={SKY} fill={`url(#${id}${k})`} />)}
        </g>
      ))}
      {PORTRAIT_BANDS.map(({ band, lo: f0, hi: f1 }) => {
        const base = yOf(f0);
        const room = base - yOf(f1);
        const r = ridge(cols.map((c) => c.bands[band]), x, base, (v) => base - room * Math.max(0, Math.min(1, v / PORTRAIT.fullDb)));
        return (
          <g key={band} style={{ color: signalVar(band) }}>
            <linearGradient id={`${id}${band}`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={base - room} y2={base}>
              <stop offset="0" stopColor="currentColor" stopOpacity="0.75" /><stop offset="1" stopColor="currentColor" stopOpacity="0.12" />
            </linearGradient>
            <path d={r.fill} fill={`url(#${id}${band})`} />
            <path className="pt-crest" d={r.crest} />
          </g>
        );
      })}
      {mini ? null : <path className="pt-peak" d={line(cols.map((c) => c.peak), x, yOf, peakMoved)} />}
      {held.map(([a, b]) => <rect key={`t${a}`} x={x(a)} width={x(b + 1) - x(a)} y={SKY - 3} height={3} style={{ fill: tint ?? 'var(--accent)' }} />)}
      {showHeart ? <path className="pt-heart" d={line(hearts, x, heartY)} /> : null}
      {at !== null ? <line className="pt-at" x1={x(at + 0.5)} x2={x(at + 0.5)} y1={0} y2={H} /> : null}
    </svg>
  );
  if (mini) return <div className="portrait mini">{picture}</div>;
  const read = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setAt(Math.max(0, Math.min(cols.length - 1, Math.floor(((e.clientX - r.left) / Math.max(1, r.width)) * cols.length))));
  };
  return (
    <figure className="portrait" data-testid="session-portrait" data-info="Your session. Time runs left to right and height is frequency: slow rhythms low, fast ones high, each as tall as it stood above your background. The white line is your strongest peak. Gold light is where golden ratio alignment held, violet where octave alignment held. The line beneath is your heart. Empty means not measured. Touch any moment to read it.">
      <div className="portrait-pic" onPointerDown={read} onPointerMove={(e) => { if (e.pointerType === 'mouse' || e.buttons) read(e); }} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setAt(null); }}>
        {picture}
        {PORTRAIT_BANDS.map((b) => (
          <span key={b.band} className="pt-name" style={{ bottom: `${((H - yOf(b.lo)) / H) * 100}%` }}>{NAMES[b.band]}</span>
        ))}
      </div>
      <figcaption>{at !== null && cols[at] ? <Moment c={cols[at]} /> : <><span>0:00</span><span className="pt-keys">{phi.length ? <i className="k-phi">Golden held</i> : null}{oct.length ? <i className="k-oct">Octave held</i> : null}{showHeart ? <i className="k-heart">Heart</i> : null}</span><span>{clock(len)}</span></>}</figcaption>
    </figure>
  );
}
