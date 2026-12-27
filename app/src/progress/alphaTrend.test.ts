import { describe, expect, it } from 'vitest';
import type { KeyRow } from '../storage/types';
import { alphaTrend, sessionAlpha } from './alphaTrend';

const rows = (db: number | null, n = 120): KeyRow[] => Array.from({ length: n }, (_, t) => ({ t, block: null, cells: { alpha_fixed_db: { v: db, why: db === null ? 'no_data' : 'ok' } } }));
const run = (dbs: number[]) => alphaTrend(dbs.map((d, i) => ({ id: String(i), startedAt: `2026-12-${String(i + 1).padStart(2, '0')}T08:00:00`, keyRows: rows(d) })), (s) => s.slice(0, 10));

describe('alpha across sessions', () => {
  it('counts a session only with a minute of measured alpha', () => {
    expect(sessionAlpha(rows(5, 59))).toBeNull();
    expect(sessionAlpha([...rows(null, 500), ...rows(5, 30)])).toBeNull();
    expect(sessionAlpha(rows(5))).toBe(5);
  });
  it('says nothing about a change until six sessions', () => {
    expect(run([])).toEqual({ points: [], start: null, change: null, verdict: 'need_more', need: 6 });
    const t = run([4, 5, 6, 9, 9]);
    expect([t.verdict, t.need, t.change, t.start]).toEqual(['need_more', 1, null, 5]);
  });
  it('calls a change only when it is larger than the scatter between sessions', () => {
    expect(run([4, 4.2, 4.1, 7, 7.2, 7.1]).verdict).toBe('higher');
    expect(run([7, 7.2, 7.1, 4, 4.2, 4.1]).verdict).toBe('lower');
    expect(run([4, 4.2, 4.1, 4.7, 4.8, 4.6]).verdict).toBe('same');
    expect(run([1, 9, 4, 6, 2, 11]).verdict).toBe('same');
  });
  it('orders by date whatever the order given', () => {
    const s = [3, 1, 2].map((d) => ({ id: String(d), startedAt: `2026-12-0${d}T08:00:00`, keyRows: rows(d) }));
    expect(alphaTrend(s, (x) => x.slice(0, 10)).points.map((p) => p.db)).toEqual([1, 2, 3]);
  });
});
