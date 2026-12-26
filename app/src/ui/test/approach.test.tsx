import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { slowFrame } from '../../training/test-fixtures';
import type { KeyRow } from '../../storage';
import type { SlowFrame, Track } from '../../engine/frames';
import { slowApproach } from '../session/approach';
import { TargetTracker } from '../session/target';
import { KeyRowSampler } from '../session/keyrows';
import { altitude, heldRuns, portraitColumns, portraitNotes } from '../session/portrait';
import { SessionPortrait } from '../components/SessionPortrait';

const alpha = (t: number, height = 8, db = 4) => slowFrame(t, { bands: { alpha: db }, alphaTrack: { freq: 10, height } });

describe('approach to a target', () => {
  it('lights no rung and claims nothing when the band is not measured', () => {
    expect(slowApproach(slowFrame(1, { bands: { alpha: null } }), 'alpha')).toEqual({ rung: 0, of: 3, line: 'Waiting for a clear signal' });
  });
  it('climbs from no peak, to forming, to faint, to held, and the last rung is exactly "held"', () => {
    expect(slowApproach(slowFrame(1, { bands: { alpha: 0.3 } }), 'alpha')!.rung).toBe(0);
    // Band power clear of the background with no peak is held too (band-gate.ts), and says so.
    expect(slowApproach(slowFrame(1, { bands: { alpha: 4 } }), 'alpha')).toEqual({ rung: 3, of: 3, line: 'Alpha power above background' });
    const forming = alpha(1, 8, 0.3);
    forming.tracks = forming.tracks.map((t: Track) => ({ ...t, state: 'new' as const }));
    expect(slowApproach(forming, 'alpha')!.rung).toBe(1);
    expect(slowApproach(alpha(1, 8, 0.3), 'alpha')!.rung).toBe(2);
    const tr = new TargetTracker('alpha', 0);
    tr.push(alpha(1));
    expect(tr.holding).toBe(true);
    expect(tr.approach).toMatchObject({ rung: 3, of: 3 });
  });
  it('counts golden steps only between peaks confirmed in the same frame, and never says held before the engine does', () => {
    const f = alpha(1) as SlowFrame;
    const t0 = f.tracks[0];
    f.tracks = [t0, { ...t0, id: 91 }, { ...t0, id: 92 }];
    expect(slowApproach(f, 'phi')).toMatchObject({ rung: 1, line: '3 peaks, none in golden steps' });
    f.cascades.phi.tracks = [t0.id, 91];
    expect(slowApproach(f, 'phi')).toMatchObject({ rung: 2, line: '2 of 3 peaks in golden steps' });
    f.cascades.phi.tracks = [t0.id, 91, 92];
    expect(slowApproach(f, 'phi')).toMatchObject({ rung: 3, of: 4 });
    f.cascades.phi.tracks = [t0.id, 91, 999];
    expect(slowApproach(f, 'phi')!.rung).toBe(2);
  });
});

const row = (t: number, c: Record<string, number | null>): KeyRow => ({ t, block: null, cells: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, { v, why: v === null ? 'gap' : 'ok' }])) as KeyRow['cells'] });

describe('session portrait', () => {
  it('puts an octave step and a golden step at the same distance anywhere', () => {
    expect(altitude(8) - altitude(4)).toBeCloseTo(altitude(20) - altitude(10));
    expect(altitude(16.18) - altitude(10)).toBeCloseTo(altitude(6.472) - altitude(4));
  });
  it('keeps an unmeasured stretch empty, also when seconds are binned', () => {
    const rows = Array.from({ length: 40 }, (_, i) => row(i, { alpha_db: i >= 10 && i < 20 ? null : 3 }));
    const cols = portraitColumns(rows, 4);
    expect(cols.map((c) => c.bands.alpha)).toEqual([3, null, 3, 3]);
    expect(cols[0].bands.delta).toBeNull();
    const html = renderToStaticMarkup(<SessionPortrait rows={rows} />);
    // two ridges for alpha: before the gap and after it
    expect(html.match(/d="([^"]*)"/g)!.map((d) => (d.match(/Z/g) ?? []).length)).toContain(2);
  });
  it('says only what the rows hold', () => {
    const rows = Array.from({ length: 240 }, (_, i) => row(i, { alpha_db: i >= 120 && i < 180 ? 6 : 2, hr_bpm: i < 120 ? 70 : 62, target_held: i >= 95 ? 1 : 0 }));
    expect(portraitNotes(rows, 'Alpha')).toEqual(['Alpha first arrived at 1:35.', 'Your alpha stood highest in the minute from 2:00.', 'Your heart went from 70 to 62 beats a minute.']);
    expect(portraitNotes(rows.map((r) => row(r.t, {})), 'Alpha')).toEqual([]);
    expect(portraitNotes(rows.slice(0, 60), null)).toEqual([]);
  });
  it('joins neighbouring held columns into one run', () => {
    const cols = portraitColumns([0, 1, 1, 0, 1].map((v, i) => row(i, { phi_active: v, alpha_db: 1 })));
    expect(heldRuns(cols, 'phi')).toEqual([[1, 2], [4, 4]]);
  });
  it('stores the trained state per second, and nothing for a session with no target', () => {
    const s = new KeyRowSampler();
    s.start(0);
    s.push(alpha(0.5));
    s.push(alpha(1.5));
    expect(s.rows[1].cells.target_held).toEqual({ v: null, why: 'not_in_session' });
    const tr = new TargetTracker('alpha', 0);
    const u = new KeyRowSampler();
    u.target = tr;
    u.start(0);
    for (const t of [0.5, 1.5]) { tr.push(alpha(t)); u.push(alpha(t)); }
    expect(u.rows[1].cells.target_held.v).toBe(1);
  });
});
