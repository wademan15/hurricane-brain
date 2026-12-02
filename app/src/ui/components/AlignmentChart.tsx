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

/**
 * The dashed lines are the chance line (chance A `ref_closeness`, spec 8.5: the closeness only 5% of
 * random peak sets reach), so "above them" means above chance. Sessions recorded before that column
 * existed have no line to draw, and then none is drawn: the surrogates' mean is not the line.
 */
export function AlignmentChart({ rows }: { rows: KeyRow[] }) {
  const hasLine = rows.some((r) => r.cells.phi_chance_line?.v != null || r.cells.oct_chance_line?.v != null);
  const t0 = rows[0]?.t ?? 0;
  const t1 = rows[rows.length - 1]?.t ?? 1;
  const mins = Math.max(1, Math.round((t1 - t0) / 60));
  return (
    <figure className="align-chart" data-info="Your golden ratio (gold) and octave (violet) alignment across the session, 0 to 1. The dashed lines are what only 1 in 20 sets of random peaks reach, measured the same way: above them is above chance. Gaps are moments that were not measured.">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Golden ratio and octave alignment over the session, with chance levels">
        <line className="grid" x1="0" x2={W} y1={H / 2} y2={H / 2} />
        {hasLine ? <path className="chance oct" d={path(rows, 'oct_chance_line', t0, t1)} /> : null}
        {hasLine ? <path className="chance phi" d={path(rows, 'phi_chance_line', t0, t1)} /> : null}
        <path className="v oct" d={path(rows, 'oct_closeness', t0, t1)} />
        <path className="v phi" d={path(rows, 'phi_closeness', t0, t1)} />
      </svg>
      <figcaption>
        <span className="k phi">Golden ratio</span><span className="k oct">Octave</span>{hasLine ? <span className="k ch">Chance</span> : null}
        <span className="dim">{mins} min</span>
      </figcaption>
    </figure>
  );
}
