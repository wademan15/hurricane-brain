import { describe, expect, it } from 'vitest';
import { bandGate } from '../../audio/band-gate.ts';
import { LIBRARY_PARAMS } from '../../audio/library/catalog.ts';
import { fieldAt, traceLine } from '../brain/field.ts';
import { cortexPoint, SENSORS } from '../brain/shape.ts';
import { station } from '../brain/scene.ts';
import { stairAt } from '../spiral/scene.ts';
import { VIZ_LIVE } from '../params.ts';
import { heartFrame, m } from '../test/fixtures.ts';
import { liveFrames, type LiveScenario } from '../test/liveFixtures.ts';
import { bandTargets, LiveMeasures } from './measures.ts';

const PHI = (1 + Math.sqrt(5)) / 2;
function play(s: LiveScenario, seconds: number, live = new LiveMeasures(), from = 0): LiveMeasures {
  for (let k = from * 4; k <= (from + seconds) * 4; k++) {
    const f = liveFrames(s, k);
    if (f.heart) live.push(f.heart);
    if (f.cascade) live.pushCascade(f.cascade);
    if (f.link) live.pushLink(f.link);
    live.push(f.slow);
    for (let i = 0; i < 15; i++) live.advance(1 / 60);
  }
  return live;
}

describe('what the live pictures are given', () => {
  it('nothing measured: no light, no motion', () => {
    const s = play('null', 5).state;
    expect(s.bands.every((b) => b.phase === 0 && b.hz === null && [...b.glow, ...b.field].every((x) => x === 0))).toBe(true);
    expect([s.phi, s.octave, s.both, s.heart, s.beat, s.link, s.flow, s.sync, s.blood, s.breath, s.peaks.length]).toEqual(Array(11).fill(0));
  });
  it('band power that opens the sounds\' gate without a peak is fully lit, has a field, and does not move', () => {
    const a = play('weak', 8).state.bands[2]!;
    expect(a.glow[0]).toBeCloseTo(bandGate(liveFrames('weak', 4).slow, 'alpha', 'TP9', VIZ_LIVE.RANGE_DB).strength!, 2);
    expect(a.field[0]).toBeGreaterThan(LIBRARY_PARAMS.onAt);
    expect([...a.wave, a.phase]).toEqual([0, 0, 0, 0, 0]);
  });
  it('power the gate does not let through glows dimly and never moves', () => {
    const a = play('unsure', 6).state.bands[2]!;
    expect(a.glow[0]).toBeGreaterThan(0.05);
    expect(a.glow[0]).toBeLessThanOrEqual(VIZ_LIVE.UNCONFIRMED_SHARE);
    expect(a.field).toEqual([0, 0, 0, 0]);
    expect(a.phase).toBe(0);
  });
  it('time moves only when frames bring it', () => {
    const live = play('both', 6);
    for (let i = 0; i < 200; i++) live.advance(1 / 60);
    const before = JSON.stringify(live.state);
    expect(live.advance(1)).toBe(false);
    expect(JSON.stringify(live.state)).toBe(before);
  });
  it('the same frames give the same state', () => {
    expect(JSON.stringify(play('body', 8).state)).toBe(JSON.stringify(play('body', 8).state));
  });
  it('a sensor out of contact is dark at that sensor only', () => {
    const f = liveFrames('alpha', 4).slow;
    const t = bandTargets({ ...f, quality: f.quality.map((q) => (q.name === 'TP9' ? { ...q, usable: false } : q)) })[2]!;
    expect(t.glow[0]).toBe(0);
    expect(t.glow[3]).toBeGreaterThan(0.5);
  });
  it('states arrive and leave with the time constants of the sound', () => {
    const live = play('golden', 0);
    const t0 = live.state.t, at = () => 1 - Math.exp(-(live.state.t - t0) / LIBRARY_PARAMS.riseTauS);
    const from = live.state.phi;
    play('golden', 2, live, 0.25);
    expect(live.state.phi).toBeCloseTo(1 - (1 - from) * (1 - at()), 2);
    const high = live.state.phi;
    play('weak', 1.4, live, 2.5);
    expect(live.state.phi).toBeLessThan(high * 0.5);
    expect(live.state.phi).toBeGreaterThan(0.2);
  });
  it('a jump in session time starts again from dark', () => {
    const live = play('both', 6);
    live.push(liveFrames('both', 200).slow);
    expect(live.state.phi).toBe(0);
  });
  it('waves pass a point under 3 times a second for every rhythm the engine reports', () => {
    expect(45 / VIZ_LIVE.SLOWED).toBeLessThan(3);
    expect(1 / VIZ_LIVE.BEAT_MIN_GAP_S).toBeLessThan(3);
  });
  it('beats that arrive together are one pulse, and flagged beats none', () => {
    const live = play('golden', 1);
    live.push({ ...heartFrame(1, [{ t: 0.6, ibi: 300 }, { t: 0.9, ibi: 300 }], null), rsa_bpm: m(5) });
    play('golden', 0.25, live, 1.25);
    expect(live.state.beat).toBeGreaterThan(0.1);
    const other = play('golden', 1), h = heartFrame(1, [{ t: 0.6, ibi: 300 }], null);
    other.push({ ...h, beats: h.beats.map((b) => ({ ...b, flagged: true })) });
    play('golden', 0.25, other, 1.25);
    expect(other.state.beat).toBe(0);
  });
});

describe('the brain', () => {
  it('left is left: the halves mirror each other', () => {
    const d: [number, number, number] = [0.6, 0.5, 0.62];
    const [l, r] = [cortexPoint(-1, d), cortexPoint(1, d)];
    expect(l[0]).toBeCloseTo(-r[0]);
    expect([l[1], l[2]]).toEqual([r[1], r[2]]);
    expect(SENSORS.map((s) => Math.sign(s.at[0]))).toEqual([-1, -1, 1, 1]);
  });
  it('no strength, no field; strengths add', () => {
    expect(fieldAt([0, 1, 0], [0, 0, 0, 0])).toEqual([0, 0, 0]);
    const p: [number, number, number] = [0.3, 0.9, 0.2], a = fieldAt(p, [1, 0, 0, 0]), b = fieldAt(p, [0, 0, 0.5, 0]), c = fieldAt(p, [1, 0, 0.5, 0]);
    c.forEach((x, i) => expect(x).toBeCloseTo(a[i]! + b[i]!, 9));
  });
  it('field lines leave the head and stay finite', () => {
    for (let b = 0; b < 5; b++) for (let s = 0; s < 4; s++) {
      const pts = traceLine(b, s, 1.1, [1, 0.6, 0.6, 1]);
      expect(pts.length).toBeGreaterThan(5);
      expect(pts.flat().every((x) => Number.isFinite(x) && Math.abs(x) < 6)).toBe(true);
    }
  });
  it('equal ratios are equal steps of height', () => {
    const y = [3.82, 3.82 * PHI, 3.82 * PHI ** 2, 3.82 * PHI ** 3].map((f) => station(f).y);
    expect(y[1]! - y[0]!).toBeCloseTo(y[2]! - y[1]!, 6);
    expect(y[2]! - y[1]!).toBeCloseTo(y[3]! - y[2]!, 6);
  });
});

describe('the spiral', () => {
  const turn = (f: number) => { const [x, , z] = stairAt(f); return Math.atan2(x, z); };
  const wrap = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  it('octaves stand straight above each other', () => {
    expect(wrap(turn(10) - turn(5) + 1)).toBeCloseTo(1, 6);
    expect(stairAt(10)[1]).toBeGreaterThan(stairAt(5)[1]);
  });
  it('a golden step always turns by the same angle', () => {
    const steps = [4, 7, 11].map((f) => wrap(turn(f * PHI) - turn(f)));
    steps.forEach((s) => expect(s).toBeCloseTo(2 * Math.PI * Math.log2(PHI), 6));
  });
});
