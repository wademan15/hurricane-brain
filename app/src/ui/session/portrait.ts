/**
 * The numbers behind a session's portrait (components/SessionPortrait.tsx), from the stored
 * per-second rows only. Height is frequency on an octave scale, so an octave step and a golden
 * step are each the same distance anywhere on the picture. A stretch with nothing measured is
 * null, and stays empty.
 */
import type { KeyRow } from '../../storage';

export type PortraitBand = 'delta' | 'theta' | 'alpha' | 'beta' | 'gamma';
/** Where each band sits, Hz (the engine's textbook edges, spec 7). */
export const PORTRAIT_BANDS: readonly { band: PortraitBand; lo: number; hi: number }[] = [
  { band: 'delta', lo: 1, hi: 4 },
  { band: 'theta', lo: 4, hi: 8 },
  { band: 'alpha', lo: 8, hi: 13 },
  { band: 'beta', lo: 13, hi: 30 },
  { band: 'gamma', lo: 30, hi: 45 },
];
/** Display only: dB above background that fills a band's own space, and the most columns drawn. */
export const PORTRAIT = { fullDb: 15, peakJumpOct: 0.25, columns: 240, miniColumns: 72, heartPadBpm: 3, compareS: 60, minCompareS: 180 } as const;

const F0 = PORTRAIT_BANDS[0].lo;
const F1 = PORTRAIT_BANDS[PORTRAIT_BANDS.length - 1].hi;
/** Height of a frequency, 0 (1 Hz) to 1 (45 Hz), equal distance per octave. */
export const altitude = (hz: number): number => Math.max(0, Math.min(1, Math.log2(hz / F0) / Math.log2(F1 / F0)));

export interface PortraitColumn {
  /** Seconds since the session's first row. */
  t: number;
  bands: Record<PortraitBand, number | null>;
  /** The strongest confirmed peak, Hz. */
  peak: number | null;
  heart: number | null;
  /** Share of the column's measured seconds in which the state held; null when it was not measured. */
  phi: number | null;
  oct: number | null;
  target: number | null;
}

const v = (r: KeyRow, col: string): number | null => {
  const x = r.cells[col]?.v;
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
};
function mean(rows: KeyRow[], col: string): number | null {
  let sum = 0;
  let n = 0;
  for (const r of rows) {
    const x = v(r, col);
    if (x !== null) { sum += x; n++; }
  }
  return n ? sum / n : null;
}

export function hasPortrait(rows: KeyRow[] | null | undefined): rows is KeyRow[] {
  return !!rows && rows.length > 1 && rows.some((r) => v(r, 'alpha_db') !== null || v(r, 'hr_bpm') !== null);
}

/** One column per second, or the mean of the measured seconds in equal bins when there are more. */
export function portraitColumns(rows: KeyRow[], max: number = PORTRAIT.columns): PortraitColumn[] {
  if (!rows.length) return [];
  const t0 = rows[0].t;
  const per = Math.max(1, Math.ceil(rows.length / max));
  const out: PortraitColumn[] = [];
  for (let i = 0; i < rows.length; i += per) {
    const bin = rows.slice(i, i + per);
    out.push({
      t: bin[0].t - t0,
      bands: Object.fromEntries(PORTRAIT_BANDS.map((b) => [b.band, mean(bin, `${b.band}_db`)])) as Record<PortraitBand, number | null>,
      peak: mean(bin, 'dominant_hz'),
      heart: mean(bin, 'hr_bpm'),
      phi: mean(bin, 'phi_active'),
      oct: mean(bin, 'oct_active'),
      target: mean(bin, 'target_held'),
    });
  }
  return out;
}

/** Runs of columns where the state held for at least half of the measured seconds, as [first, last]. */
export function heldRuns(cols: PortraitColumn[], k: 'phi' | 'oct' | 'target'): [number, number][] {
  const out: [number, number][] = [];
  cols.forEach((c, i) => {
    if ((c[k] ?? 0) < 0.5) return;
    const last = out[out.length - 1];
    if (last && last[1] === i - 1) last[1] = i;
    else out.push([i, i]);
  });
  return out;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * What happened, in at most three plain sentences, each a comparison of measured seconds: when the
 * trained state first arrived, when alpha stood highest, and where the heart started and ended.
 * A sentence whose data is missing is left out.
 */
export function portraitNotes(rows: KeyRow[], targetName: string | null): string[] {
  const out: string[] = [];
  if (!rows.length) return out;
  const t0 = rows[0].t;
  const len = rows[rows.length - 1].t - t0;
  if (targetName) {
    const first = rows.find((r) => v(r, 'target_held') === 1);
    if (first) out.push(first.t - t0 < 1 ? `${targetName} was there from the start.` : `${targetName} first arrived at ${clock(first.t - t0)}.`);
  }
  if (len < PORTRAIT.minCompareS) return out;
  const W = PORTRAIT.compareS;
  let best: { t: number; db: number } | null = null;
  for (let i = 0; i + W <= rows.length; i += 5) {
    const win = rows.slice(i, i + W);
    // Half the minute must have been measured for it to stand for that minute.
    if (win.filter((r) => v(r, 'alpha_db') !== null).length < W / 2) continue;
    const db = mean(win, 'alpha_db') as number;
    if (!best || db > best.db) best = { t: win[0].t - t0, db };
  }
  if (best && best.db > 0) out.push(`Your alpha stood highest in the minute from ${clock(best.t)}.`);
  const a = mean(rows.slice(0, W), 'hr_bpm');
  const b = mean(rows.slice(-W), 'hr_bpm');
  if (a !== null && b !== null) {
    const [x, y] = [Math.round(a), Math.round(b)];
    out.push(x === y ? `Your heart began and ended at ${x} beats a minute.` : `Your heart went from ${x} to ${y} beats a minute.`);
  }
  return out;
}
