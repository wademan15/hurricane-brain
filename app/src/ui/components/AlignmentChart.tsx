/**
 * Golden ratio and octave alignment over a session, each with its chance level (rule 3), from the
 * session's per-second rows. A second that was not measured is a gap, never a zero.
 */
import type { KeyRow } from '../../storage';

const W = 600;
const H = 160;

function path(rows: KeyRow[], col: string, t0: number, t1: number): string {
  let d = '';
  let pen = false;
  for (const r of rows) {
    const v = r.cells[col]?.v ?? null;
    if (v === null || !Number.isFinite(v)) { pen = false; continue; }
    const x = ((r.t - t0) / Math.max(1, t1 - t0)) * W;
    const y = H - 4 - Math.max(0, Math.min(1, v)) * (H - 8);
    d += `${pen ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
    pen = true;
  }
  return d;
}

export function hasAlignmentRows(rows: KeyRow[] | null | undefined): rows is KeyRow[] {
  return !!rows && rows.some((r) => r.cells.phi_closeness?.v != null || r.cells.oct_closeness?.v != null);
}

export function AlignmentChart({ rows }: { rows: KeyRow[] }) {
  const t0 = rows[0]?.t ?? 0;
  const t1 = rows[rows.length - 1]?.t ?? 1;
  const mins = Math.max(1, Math.round((t1 - t0) / 60));
  return (
    <figure className="align-chart" data-info="Your golden ratio (gold) and octave (violet) alignment across the session, 0 to 1. The dashed lines are what random peaks reach, measured the same way: above them is real alignment. Gaps are moments that were not measured.">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Golden ratio and octave alignment over the session, with chance levels">
        <line className="grid" x1="0" x2={W} y1={H / 2} y2={H / 2} />
        <path className="chance oct" d={path(rows, 'oct_chance_a', t0, t1)} />
        <path className="chance phi" d={path(rows, 'phi_chance_a', t0, t1)} />
        <path className="v oct" d={path(rows, 'oct_closeness', t0, t1)} />
        <path className="v phi" d={path(rows, 'phi_closeness', t0, t1)} />
      </svg>
      <figcaption>
        <span className="k phi">Golden ratio</span><span className="k oct">Octave</span><span className="k ch">Chance</span>
        <span className="dim">{mins} min</span>
      </figcaption>
    </figure>
  );
}
