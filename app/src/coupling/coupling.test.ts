import { describe, expect, it } from 'vitest';
import { Rng } from '../audio/dsp';
import { CardiacPhaseLock, modulationIndex } from './cardiacPhase';
import { COUPLING_PARAMS as P } from './params';
import { couplingVoices, fold } from './sound';
import { crossHits, emptyReading, stepDwell } from './state';
import { ratioMap, rhythmsFrom } from '../heart-training/heartBrainRatios';

function run(depth: number, seed: number) {
  const fs = 256;
  const rng = new Rng(seed);
  const beats: number[] = [];
  let t = 0.5;
  while (t < 100) {
    beats.push(t);
    t += 0.85 + rng.next() * 0.3;
  }
  const lock = new CardiacPhaseLock(3, 0);
  for (const b of beats) lock.pushBeat(b, false);
  const n = fs * 100;
  const x = new Float32Array(n);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const ti = i / fs;
    while (k + 1 < beats.length && beats[k + 1] <= ti) k++;
    const ph = k + 1 < beats.length && beats[k] <= ti ? (ti - beats[k]) / (beats[k + 1] - beats[k]) : 0;
    const amp = 10 * (1 + depth * Math.cos(2 * Math.PI * ph));
    x[i] = amp * Math.sin(2 * Math.PI * 10 * ti) + 4 * rng.white();
  }
  lock.pushEeg(0, fs, x);
  return lock.update(100);
}

describe('cardiac-phase locking of alpha', () => {
  it('finds alpha that rises and falls with each heartbeat', () => {
    const r = run(0.6, 1);
    expect(r.mi).not.toBeNull();
    expect(r.p as number).toBeLessThanOrEqual(0.05);
    expect(r.mi as number).toBeGreaterThan((r.chance as number) * 3);
  });
  it('stays at chance when alpha ignores the heartbeat', () => {
    let low = 0;
    for (let s = 1; s <= 6; s++) if ((run(0, s * 17).p as number) <= 0.05) low++;
    expect(low).toBeLessThanOrEqual(1);
  });
  it('modulation index is 0 for flat and grows with depth', () => {
    expect(modulationIndex([1, 1, 1, 1])).toBeCloseTo(0, 9);
    expect(modulationIndex([1, 2, 1, 2]) as number).toBeGreaterThan(0);
    expect(modulationIndex([0, 0, 0, 0])).toBeNull();
  });
  it('is deterministic (rule 4)', () => {
    expect(run(0.3, 5)).toEqual(run(0.3, 5));
  });
});

describe('coupling states and cascade', () => {
  it('dwell turns on after enterS and off after exitS', () => {
    let d = { metSince: null, failedSince: null, enteredAt: null, active: false } as Parameters<typeof stepDwell>[0];
    d = stepDwell(d, true, 0);
    d = stepDwell(d, true, P.enterS - 0.1);
    expect(d.active).toBe(false);
    d = stepDwell(d, true, P.enterS);
    expect(d.active).toBe(true);
    d = stepDwell(d, false, P.enterS + 1);
    expect(d.active).toBe(true);
    d = stepDwell(d, false, P.enterS + 1 + P.exitS);
    expect(d.active).toBe(false);
  });
  it('counts heart-brain pairs on a step', () => {
    const phi = (1 + Math.sqrt(5)) / 2;
    const hr = 1.1;
    const map = ratioMap(rhythmsFrom({ hrBpm: hr * 60, breathBpm: null, resonanceHz: null, eegPeaks: [{ id: 'alpha', hz: hr * phi ** 5 }, { id: 'theta', hz: hr * 2 ** 2 }] }));
    const c = crossHits(map);
    expect(c.phi).toBeGreaterThanOrEqual(1);
    expect(c.octave).toBeGreaterThanOrEqual(1);
  });
  it('sound folds rhythms by octaves and is silent with nothing coupled', () => {
    expect(fold(1.1)).toBeCloseTo(1.1 * 128, 6);
    expect(fold(10)).toBeCloseTo(160, 6);
    const r = emptyReading();
    r.cascade.rhythms = [{ id: 'heart', label: '', hz: 1.1 }];
    expect(couplingVoices(r).every((v) => v.level === 0)).toBe(true);
  });
});
