/**
 * The live screen's three bindings found by the skeptic (Full data view):
 * 1. the EEG rows draw the engine's wave frames, not raw samples: `uv` as given, `gated` ranges
 *    dimmed, an empty `uv` drawn empty with its `why`, and nothing once frames stop;
 * 2. the chance tick is the chance line (`chance.a.ref_closeness`), not the surrogate mean;
 * 3. RMSSD is shown only from a chest strap; heart rate from any source.
 */
import { describe, expect, it } from 'vitest';
import type { Measured, WaveChannel, WaveFrame } from '../../engine/frames';
import { heartFrame, slowFrame } from '../../training/test-fixtures';
import { heartNowOf } from '../state/heartNow';
import { signalOf } from '../state/liveSignal';
import { TRACE_SECONDS, WAVE_STALE_S, WaveStore, waveView, waveWhy } from '../state/wave';
import { FrameHub } from '../session/hub';
import { waveStoreOf } from '../state/wave';

const M = (v: number): Measured => ({ v, se: 0.01, why: 'ok' });

function ch(name: string, uv: number[], gated: WaveChannel['gated'] = [], why: WaveChannel['why'] = 'ok'): WaveChannel {
  return { name, uv, why, gated };
}
function wf(t: number, channels: WaveChannel[]): WaveFrame {
  return { kind: 'wave', schema: 1, t, rate_hz: 128, delay_s: 0.76, channels, pulse: [] };
}
const ramp = (k: number) => Array.from({ length: 16 }, (_, i) => k * 100 + i);

describe('EEG rows bind to the wave frame', () => {
  it('every drawn sample is a uv value of the frame, at its own time, newest at the frame time', () => {
    const frames = [wf(1.0, [ch('TP9', ramp(1))]), wf(1.125, [ch('TP9', ramp(2))])];
    const v = waveView(frames, true);
    expect(v.live).toBe(true);
    expect(v.tEnd).toBe(1.125);
    const row = v.rows[0];
    expect(row.why).toBeNull();
    expect(row.runs).toHaveLength(1);
    const pts = row.runs[0].pts;
    expect(pts.map((p) => p.uv)).toEqual([...ramp(1), ...ramp(2)]);
    expect(pts[pts.length - 1].t).toBeCloseTo(1.125, 12);
    expect(pts[0].t).toBeCloseTo(1.0 - 15 / 128, 12);
    // No re-centring: the values are the frame's microvolts as given.
    expect(pts[0].uv).toBe(100);
  });

  it('gated ranges become dimmed runs covering exactly those samples', () => {
    const v = waveView([wf(2, [ch('AF7', ramp(0), [{ from: 4, to: 8, kind: 'blink' }, { from: 6, to: 10, kind: 'muscle' }])])], true);
    const runs = v.rows[0].runs;
    expect(runs.map((r) => r.gated)).toEqual([false, true, false]);
    // Clean 0..3, gated 4..9 (the union of the overlapping ranges), clean 10..15; each later run starts at the previous run's last point.
    expect(runs[0].pts.map((p) => p.uv)).toEqual([0, 1, 2, 3]);
    expect(runs[1].pts.map((p) => p.uv)).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect(runs[2].pts.map((p) => p.uv)).toEqual([9, 10, 11, 12, 13, 14, 15]);
  });

  it('an empty uv is an empty row with the frame reason, never zeros or a held trace', () => {
    const v = waveView([wf(3, [ch('TP10', [], [], 'bad_contact'), ch('TP9', ramp(1))])], true);
    expect(v.rows[0]).toEqual({ name: 'TP10', why: 'bad_contact', runs: [] });
    expect(waveWhy('bad_contact')).toBe('poor contact');
    expect(waveWhy('warming_up')).toBe('warming up');
    expect(waveWhy('gap')).toBe('packets lost');
    expect(v.rows[1].why).toBeNull();
  });

  it('a channel that went empty keeps only its earlier measured samples, broken at the gap, and shows why', () => {
    const v = waveView([wf(1, [ch('TP9', ramp(1))]), wf(1.125, [ch('TP9', [], [], 'gap')]), wf(1.25, [ch('TP9', ramp(3))])], true);
    expect(v.rows[0].runs).toHaveLength(2);
    expect(v.rows[0].why).toBeNull();
    const v2 = waveView([wf(1, [ch('TP9', ramp(1))]), wf(1.125, [ch('TP9', [], [], 'warming_up')])], true);
    expect(v2.rows[0].why).toBe('warming_up');
  });

  it('a missing frame is a gap in the line', () => {
    const v = waveView([wf(1, [ch('TP9', ramp(1))]), wf(1.5, [ch('TP9', ramp(2))])], true);
    expect(v.rows[0].runs).toHaveLength(2);
  });

  it('only the last TRACE_SECONDS are drawn', () => {
    const frames = Array.from({ length: 48 }, (_, k) => wf(1 + k / 8, [ch('TP9', ramp(k))]));
    const v = waveView(frames, true);
    const pts = v.rows[0].runs.flatMap((r) => r.pts);
    expect(v.tEnd! - pts[0].t).toBeLessThanOrEqual(TRACE_SECONDS);
    expect(pts.length).toBe(TRACE_SECONDS * 128 + 1);
  });

  it('frames stopping: every row goes empty, marked no signal, within WAVE_STALE_S', () => {
    const st = new WaveStore();
    st.push(wf(1, [ch('TP9', ramp(1)), ch('AF7', ramp(2))]), 100);
    expect(st.view(100 + WAVE_STALE_S - 0.01).rows[0].runs.length).toBe(1);
    const stale = st.view(100 + WAVE_STALE_S + 0.01);
    expect(stale.live).toBe(false);
    expect(stale.tEnd).toBeNull();
    expect(stale.rows.map((r) => [r.why, r.runs.length])).toEqual([['stale', 0], ['stale', 0]]);
    expect(waveWhy('stale')).toBe('no signal');
  });

  it('a new session clock clears the old trace', () => {
    const st = new WaveStore();
    st.push(wf(50, [ch('TP9', ramp(1))]), 1);
    st.push(wf(0.125, [ch('TP9', ramp(2))]), 2);
    expect(st.view(2).rows[0].runs[0].pts.map((p) => p.uv)).toEqual(ramp(2));
  });

  it('the hub carries wave frames on their own channel and forgets them on reset', () => {
    const hub = new FrameHub(() => 10);
    const st = waveStoreOf(hub);
    const seen: number[] = [];
    hub.subscribe(() => seen.push(1));
    hub.emitWave(wf(1, [ch('TP9', ramp(1))]));
    expect(seen).toEqual([]);
    expect(hub.latestWave()?.frame.t).toBe(1);
    expect(st.lastAt()).not.toBeNull();
    hub.reset();
    expect(hub.latestWave()).toBeNull();
  });
});

describe('the chance tick is the chance line', () => {
  it('binds to chance.a.ref_closeness for golden ratio and octave, not the surrogate mean', () => {
    const f = slowFrame(10, { phiSteps: 2 });
    f.cascades.phi.chance.a = { ...f.cascades.phi.chance.a, closeness: M(0.12), ref_closeness: M(0.41) };
    f.cascades.octave.steps = 1;
    f.cascades.octave.chance.a = { ...f.cascades.octave.chance.a, closeness: M(0.09), ref_closeness: M(0.33) };
    const s = signalOf(f);
    expect(s.align.chancePhi).toBe(0.41);
    expect(s.align.chanceOct).toBe(0.33);
  });

  it('is null (no tick) when the frame has no chance line', () => {
    const f = slowFrame(10);
    f.cascades.phi.chance.a = { ...f.cascades.phi.chance.a, closeness: M(0.12), ref_closeness: { v: null, se: null, why: 'warming_up' } };
    const s = signalOf(f);
    expect(s.align.chancePhi).toBeNull();
    expect(s.align.chanceOct).toBeNull();
  });
});

describe('RMSSD on the live screen', () => {
  it('shows RMSSD from a chest strap', () => {
    const h = heartNowOf(heartFrame(5, { hr: 62, rmssd: 41 }));
    expect(h.hr).toBe(62);
    expect(h.rmssd).toBe(41);
    expect(h.rmssdNote).toBeNull();
  });

  it('shows heart rate but not RMSSD from the headset pulse, with a short reason', () => {
    const h = heartNowOf({ ...heartFrame(5, { hr: 64, rmssd: 38 }), source: 'headset_ppg' });
    expect(h.hr).toBe(64);
    expect(h.rmssd).toBeNull();
    expect(h.rmssdNote).toBe('estimate in Heart lab');
  });

  it('shows neither without a heart source', () => {
    const f = heartFrame(5);
    const h = heartNowOf({ ...f, source: 'none', hr_bpm: { v: null, se: null, why: 'no_data' }, rmssd_ms: { v: null, se: null, why: 'no_data' } });
    expect(h.hr).toBeNull();
    expect(h.rmssd).toBeNull();
    expect(h.rmssdWhy).toBe('no_data');
  });
});

describe('the chance line needs a cascade', () => {
  it('is null with no cascade steps, where the engine reference is 1', () => {
    const f = slowFrame(10, { phiSteps: 0 });
    f.cascades.phi.chance.a = { ...f.cascades.phi.chance.a, ref_closeness: M(1) };
    expect(signalOf(f).align.chancePhi).toBeNull();
  });
});
