import { describe, expect, it } from 'vitest';
import { VIZ_STORM } from '../params.ts';
import { allNullSlow, cascade, m, slowFrame, spectrum, track } from '../test/fixtures.ts';
import { advanceInputs, isRest, measure, NO_MEASURES, REST_INPUTS, stormDrive, StormTimeline } from './inputs.ts';
import { Storm } from './solver.js';
import { stormStage } from './StormView.tsx';

const five = [track(1, 3.82, 8, 'delta'), track(2, 6.18, 10, 'theta'), track(3, 10, 13), track(4, 16.18, 9, 'beta')];
const golden = (t: number, excess = 0.8) => slowFrame({ t, tracks: five, dominant: 3, phi: cascade('phi', [1, 2, 3, 4], excess, t) });

describe('storm inputs', () => {
  it('measures nothing from a frame with nothing measured', () => {
    const mm = measure(allNullSlow(1));
    expect(mm.phi).toBeNull();
    expect(mm.oct).toBeNull();
    expect(mm.seed).toBeNull();
    expect(mm.alpha).toBeNull();
    expect(measure(null)).toBe(NO_MEASURES);
  });

  it('a null frame leaves the inputs at rest and the sea without fuel', () => {
    let i = REST_INPUTS;
    for (let k = 0; k < 200; k++) i = advanceInputs(i, measure(allNullSlow(k / 4)), false, 0.25);
    expect(isRest(i)).toBe(true);
    const d = stormDrive(i, Storm.DEFAULTS);
    expect(d.sea).toBe(VIZ_STORM.SEA_REST_K);
    expect(d.seed).toBe(0);
    expect(d.patches).toEqual([]);
    expect(d.shear).toEqual([0, 0]);
  });

  it('a golden cascade of four smooths the flow and adds no heat; a pair alone does not count', () => {
    expect(measure(golden(1)).phi).toBeCloseTo(0.8);
    const pair = slowFrame({ t: 1, tracks: five.slice(1, 3), dominant: 3, phi: cascade('phi', [2, 3], 0.8, 1) });
    expect(measure(pair).phi).toBeNull();
    let i = REST_INPUTS;
    for (let k = 0; k < 400; k++) i = advanceInputs(i, { ...measure(golden(k / 4)), delta: null, theta: null, slope: null }, false, 0.25);
    const d = stormDrive(i, Storm.DEFAULTS);
    expect(d.sea).toBe(VIZ_STORM.SEA_REST_K);
    expect(d.nuB).toBeCloseTo(Storm.DEFAULTS.nuB! * (VIZ_STORM.VISC_NO_PHI + 0.8 * (VIZ_STORM.VISC_PHI - VIZ_STORM.VISC_NO_PHI)), -2);
    expect(stormDrive(REST_INPUTS, Storm.DEFAULTS).nuB).toBeCloseTo(Storm.DEFAULTS.nuB! * VIZ_STORM.VISC_NO_PHI, 0);
    expect(i.seed).toBeGreaterThan(0.9);
  });

  it('the octave cascade adds spin and heat exchange, and no sea heat', () => {
    const tracks = [track(1, 5, 9, 'theta'), track(2, 10, 12), track(3, 20, 8, 'beta')];
    const f = slowFrame({ t: 1, tracks, dominant: 2, octave: cascade('octave', [1, 2, 3], 1, 1) });
    let i = REST_INPUTS;
    for (let k = 0; k < 400; k++) i = advanceInputs(i, { ...measure(f), delta: null, theta: null }, false, 0.25);
    const d = stormDrive(i, Storm.DEFAULTS);
    expect(d.sea).toBe(VIZ_STORM.SEA_REST_K);
    expect(d.f).toBeCloseTo(VIZ_STORM.F_MAX, 6);
    expect(d.ce).toBeCloseTo(Storm.DEFAULTS.ce! * VIZ_STORM.CE_OCT, 6);
    expect(stormDrive(REST_INPUTS, Storm.DEFAULTS).ce).toBeCloseTo(Storm.DEFAULTS.ce! * VIZ_STORM.CE_NO_OCT, 8);
  });

  it('slow rhythms, heart coherence and the brain-heart link heat the sea, slowly', () => {
    const base = { ...NO_MEASURES, theta: 1 };
    let i = REST_INPUTS;
    for (let k = 0; k < 800; k++) i = advanceInputs(i, base, false, 0.25);
    expect(stormDrive(i, Storm.DEFAULTS).sea).toBeCloseTo(VIZ_STORM.SEA_REST_K + VIZ_STORM.SEA_FUEL_K * VIZ_STORM.FUEL_SLOW, 1);
    let j = REST_INPUTS;
    for (let k = 0; k < 800; k++) j = advanceInputs(j, { ...NO_MEASURES, link: 1 }, false, 0.25);
    expect(stormDrive(j, Storm.DEFAULTS).sea).toBeCloseTo(VIZ_STORM.SEA_REST_K + VIZ_STORM.SEA_FUEL_K, 1);
    const early = advanceInputs(REST_INPUTS, { ...NO_MEASURES, link: 1 }, false, 1.5);
    expect(early.fuel).toBeLessThan(0.3);
  });

  it('heat moves slowly and wind terms quickly', () => {
    const i = advanceInputs(REST_INPUTS, measure(golden(1, 1)), false, 1.5);
    expect(i.seed).toBeGreaterThan(0.6);
    expect(i.phi).toBeLessThan(0.4);
  });

  it('gamma is not used where the muscle band is loud', () => {
    const f = golden(1);
    const sp = (site: string) => { const s = spectrum(site, []); s.bands.gamma = { above_bg_db: m(6), power: m(10) }; return s; };
    const clean = { ...f, spectra: ['AF7', 'AF8', 'TP9', 'TP10'].map(sp) };
    expect(measure(clean).gamma).toBeCloseTo(1);
    const loud = { ...clean, quality: clean.quality.map((q) => ({ ...q, emg_db: 12 })) };
    expect(measure(loud).gamma).toBeNull();
  });

  it('alpha is read at the back of the head, and still answers when it is strong', () => {
    const f = golden(1);
    const at = (back: number, front: number, sites = ['AF7', 'AF8', 'TP9', 'TP10']) =>
      measure({ ...f, spectra: sites.map((site) => { const s = spectrum(site, []); s.bands.alpha = { above_bg_db: m(site.startsWith('TP') ? back : front), power: m(10) }; return s; }) }).alpha;
    expect(at(6, 0)).toBeCloseTo(6 / VIZ_STORM.ALPHA_FULL_DB);
    expect(at(8, 0)!).toBeGreaterThan(at(7, 0)!);
    expect(at(6, 3, ['AF7', 'AF8'])).toBeCloseTo(3 / VIZ_STORM.ALPHA_FULL_DB); // no back sensor in contact
  });

  it('an artifact is rough ground and pauses the patchy air', () => {
    const mm = { ...measure(golden(1)), xi: new Array<number>(16).fill(5) };
    const a = advanceInputs(REST_INPUTS, mm, true, 5);
    expect(a.xi.every((x) => x === 0)).toBe(true);
    expect(stormDrive(a, Storm.DEFAULTS).cd).toBeGreaterThan(Storm.DEFAULTS.cd!);
    const b = advanceInputs(REST_INPUTS, mm, false, 5);
    expect(stormDrive(b, Storm.DEFAULTS).patches!.length).toBe(16);
  });

  it('the timeline steps only across measured time and is deterministic', () => {
    const run = () => {
      const tl = new StormTimeline({ stepHz: 64 });
      const out: number[] = [];
      for (let k = 0; k < 40; k++) {
        tl.push(golden(k / 4));
        for (let s = tl.next(); s; s = tl.next()) out.push(s.inputs.phi + s.inputs.seed);
      }
      return out;
    };
    const a = run();
    expect(a.length).toBe(39 * 16);
    expect(run()).toEqual(a);
    const tl = new StormTimeline();
    tl.push(golden(0));
    expect(tl.next()).toBeNull();
  });

  it('a gap in the frames starts the storm again', () => {
    const tl = new StormTimeline();
    tl.push(golden(0));
    tl.push(golden(0.25));
    tl.push(golden(10));
    expect(tl.epoch).toBe(1);
    expect(tl.current()).toBe(REST_INPUTS);
  });

  it('names the storm by its wind', () => {
    expect(stormStage(0)).toBe('Still air');
    expect(stormStage(20)).toBe('Tropical storm');
    expect(stormStage(60)).toBe('Hurricane, category 4');
  });
});

describe('storm model (reference)', () => {
  it('still air with nothing measured stays exactly still', () => {
    const S = Storm.create({ n: 24, rest: true });
    const d = stormDrive(REST_INPUTS, Storm.DEFAULTS);
    for (let k = 0; k < 20; k++) Storm.stepCpu(S, d);
    expect(Storm.diagnose(S).vmax).toBe(0);
    expect(S.Q.every((x) => x === 0)).toBe(true);
  });

  it('is deterministic', () => {
    const run = () => {
      const S = Storm.create({ n: 24, rest: true });
      let i = REST_INPUTS;
      for (let k = 0; k < 30; k++) { i = advanceInputs(i, measure(golden(k / 4)), false, 0.25); Storm.stepCpu(S, stormDrive(i, Storm.DEFAULTS)); }
      return Array.from(S.vb);
    };
    expect(run()).toEqual(run());
  });
});

describe('brain-heart link frames', () => {
  const linkFrame = (t: number, sst: number | null, cos: number | null) =>
    ({ kind: 'link', t, sst: { v: sst, why: null }, mayer_cos: { v: cos, why: null }, mayer: m(0.8) }) as unknown as import('../../engine/frames.ts').LinkFrame;

  it('the link heats the sea and its 0.1 Hz wave is the breath; a null link adds nothing', () => {
    const f = slowFrame({ t: 1, tracks: [], dominant: null });
    const on = measure(f, { link: linkFrame(1, 0.7, -0.5) });
    expect(on.link).toBeCloseTo(0.7);
    expect(on.breath).toBeCloseTo(-0.5);
    expect(on.rsa).toBeCloseTo(0.8);
    const off = measure(f, { link: linkFrame(1, null, null) });
    expect(off.link).toBeNull();
    expect(off.breath).toBeNull();
    const stale = measure(f, { link: linkFrame(-100, 0.7, 0.5) });
    expect(stale.link).toBeNull();
  });
});
