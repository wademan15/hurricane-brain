/**
 * The person's own alpha across sessions, against where they started. One number a session: the
 * median, over its measured seconds, of alpha power above the background at the ears, with the fixed
 * 8 to 13 Hz edges so that every session is measured the same way. Pure: the same data gives the
 * same line.
 */
import type { KeyRow } from '../storage/types';

/** Provisional (spec section 14). */
export const ALPHA_TREND = {
  /** Seconds of measured alpha a session needs to count. */
  minMeasuredS: 60,
  /** Sessions in "where you started", in "now", and in each point of the line. */
  group: 3,
  /** The least difference called a change, dB. The sessions' own scatter raises it. */
  minChangeDb: 1,
} as const;

export interface AlphaSession { id: string; startedAt: string; keyRows: readonly KeyRow[] }
export interface AlphaPoint { id: string; day: string; db: number; /** Median of this session and the two before it. */ line: number | null }
export interface AlphaTrend {
  points: AlphaPoint[];
  /** Median of the first three sessions, dB above background. Null until there are three. */
  start: number | null;
  /** Last three sessions minus the first three, dB. Null until there are six, so no session is on both sides. */
  change: number | null;
  verdict: 'higher' | 'same' | 'lower' | 'need_more';
  /** Sessions still needed for a verdict. */
  need: number;
}

export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
const variance = (xs: readonly number[]) => {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1);
};

/** The session's alpha, or null when too little of it was measured. */
export function sessionAlpha(rows: readonly KeyRow[]): number | null {
  const v = rows.map((r) => r.cells['alpha_fixed_db']?.v).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  return v.length >= ALPHA_TREND.minMeasuredS ? median(v) : null;
}

export function alphaTrend(sessions: readonly AlphaSession[], dayOf: (iso: string) => string): AlphaTrend {
  const g = ALPHA_TREND.group;
  const all = [...sessions].sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1))
    .map((s) => ({ id: s.id, day: dayOf(s.startedAt), db: sessionAlpha(s.keyRows) }))
    .filter((s): s is { id: string; day: string; db: number } => s.db !== null);
  const db = all.map((s) => s.db);
  const points = all.map((s, i) => ({ ...s, line: i + 1 >= g ? median(db.slice(i + 1 - g, i + 1)) : null }));
  const start = db.length >= g ? median(db.slice(0, g)) : null;
  const need = Math.max(0, 2 * g - db.length);
  if (need || start === null) return { points, start, change: null, verdict: 'need_more', need };
  const change = median(db.slice(-g)) - start;
  const scatter = Math.sqrt((variance(db.slice(0, g)) + variance(db.slice(-g))) / 2);
  const line = Math.max(ALPHA_TREND.minChangeDb, scatter);
  return { points, start, change, verdict: change > line ? 'higher' : change < -line ? 'lower' : 'same', need: 0 };
}
