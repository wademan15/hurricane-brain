/**
 * The vortex binding: engine frames to the fluid's drive (docs/spec/vortex-physics.md section 9,
 * docs/spec/signal-engine.md section 9.1), and the clock that steps the fluid only across measured
 * time. No WebGL here: `Vortex.buildProfiles` is the solver's own CPU code.
 */
import { describe, expect, it } from 'vitest';
import { emptyReading, type CouplingReading } from '../../coupling/state.ts';
import type { DepthFrame, FastFrame, HeartFrame, Measured, SlowFrame } from '../../engine/frames.ts';
import { VIZ_VORTEX } from '../params.ts';
import { advanceStir, driveFromFrame, emptyDrive, EMPTY_STIR, paddleAmplitude, rampDrive, type DriveMember } from '../vortex/drive.ts';
import { Vortex } from '../vortex/solver.js';
import { VortexTimeline } from '../vortex/timeline.ts';
import { textsFor } from '../vortex/texts.ts';
import { allNullSlow, cascade, emptyCascade, heartFrame, m, nul, nullHeart, phiCascadeFrame, slowFrame, spectrum, track } from './fixtures.ts';

const SITES = ['AF7', 'AF8', 'TP9', 'TP10'];
const P = Vortex.PRM as Record<string, number>;

/** A golden ratio cascade frame with a spectrum for each of the four electrodes. */
function goldenFrame(t: number, excess = 0.7): SlowFrame {
  const f = phiCascadeFrame(t);
  return {
    ...f,
    spectra: SITES.map((s) => spectrum(s, [])),
    cascades: { ...f.cascades, phi: cascade('phi', f.cascades.phi.tracks, excess, 40) },
  };
}

/** Set one band of one site: total power (uV^2) and height above background (dB). */
function withBand(f: SlowFrame, site: string, band: 'delta' | 'theta' | 'alpha' | 'beta' | 'gamma', power: Measured, db: Measured): SlowFrame {
  return {
    ...f,
    spectra: f.spectra.map((s) => (s.site === site ? { ...s, bands: { ...s.bands, [band]: { power, above_bg_db: db } } } : s)),
  };
}

const sum = (a: ArrayLike<number>, stride: number, offset: number) => {
  let s = 0;
  for (let i = offset; i < a.length; i += stride) s += Math.abs(a[i]!);
  return s;
};

function depthFrame(t: number, wpli: (number | null)[]): DepthFrame {
  const none = nul('warming_up');
  return {
    kind: 'depth', schema: 1, t, window_s: 4, channels: [], lzc: none, mse_ci: none, hfd: none, aperiodic: none, lrtc: none,
    lrtc_span_s: 0, coupling: [], kuramoto: none,
    sync: wpli.map((v, i) => ({ a: `a${i}`, b: `b${i}`, wpli: v === null ? none : m(v) })),
  };
}

describe('driveFromFrame: null in, zero out', () => {
  it('no frame gives the empty drive', () => {
    expect(driveFromFrame(null)).toEqual(emptyDrive());
  });

  it('a frame with every field null drives nothing', () => {
    const d = driveFromFrame(allNullSlow(10), nullHeart(10), emptyReading());
    expect(d.members).toEqual([]);
    expect(d.chains).toEqual([]);
    expect(d.xi.every((x) => x === 0)).toBe(true);
    expect(d.heat.every((x) => x === 0)).toBe(true);
    expect(d.xi).toHaveLength(16);
    expect(d.heat).toHaveLength(16);
    expect([d.coh, d.octv, d.tanpRef]).toEqual([0, 0, 0]);
    expect(d.profile).toMatchObject({ heat: null, vagal: null, breath: null, rsa: 0, coupling: 0, lock: 0, beatAge: null });
    // The solver's own mean flow from it: no rotation, no inflow, no sources.
    const prof = Vortex.buildProfiles(d.profile);
    expect(sum(prof.pa, 4, 0)).toBe(0);
    expect(sum(prof.pa, 4, 1)).toBe(0);
    expect(prof.src).toEqual([]);
    expect(prof.rings).toEqual([]);
  });

  it('members are confirmed, non-harmonic tracks with an integrated frequency and a height', () => {
    const tracks = [
      track(1, 6, 5, 'theta'),
      { ...track(2, 10, 9), state: 'new' as const },
      { ...track(3, 20, 4, 'beta'), harmonic_of: { id: 2, n: 2 } },
      { ...track(4, 12, 6), freq_integrated: nul('warming_up') },
      { ...track(5, 14, 6, 'beta'), height_db: nul('weak') },
      { ...track(6, 30, 6, 'beta'), state: 'fading' as const },
    ];
    const d = driveFromFrame(slowFrame({ t: 1, tracks, dominant: 1 }));
    expect(d.members).toEqual([{ id: 1, f: 6, h: 5 }]);
  });

  it('frequency is the integrated frequency and strength is the height in dB', () => {
    const t = { ...track(7, 10.4, 11), freq_integrated: m(10.1) };
    const d = driveFromFrame(slowFrame({ t: 1, tracks: [t], dominant: 7 }));
    expect(d.members).toEqual([{ id: 7, f: 10.1, h: 11 }]);
  });
});

describe('driveFromFrame: chains only beyond chance', () => {
  it('a golden cascade beyond chance is one chain with its excess', () => {
    const d = driveFromFrame(goldenFrame(1, 0.7));
    expect(d.chains).toEqual([{ kind: 'phi', idx: [0, 1, 2, 3], excess: 0.7 }]);
    expect(d.coh).toBe(0.7);
    expect(d.octv).toBe(0);
    expect(d.profile.chains).toBe(d.chains);
    expect(d.profile.members).toBe(d.members);
    const prof = Vortex.buildProfiles(d.profile);
    expect(prof.src.length).toBe(4);
    expect(sum(prof.pa, 4, 0)).toBeGreaterThan(0);
  });

  it('at chance (excess 0) or with excess not measured there is no chain, no inflow and no arm source', () => {
    for (const phi of [cascade('phi', [1, 2, 3, 4], 0, 40), { ...cascade('phi', [1, 2, 3, 4], 0.5, 40), excess_a: nul('warming_up') }]) {
      const f = goldenFrame(1);
      const d = driveFromFrame({ ...f, cascades: { ...f.cascades, phi } });
      expect(d.members).toHaveLength(4);
      expect(d.chains).toEqual([]);
      expect(d.coh).toBe(0);
      expect(d.tanpRef).toBe(0);
      const prof = Vortex.buildProfiles(d.profile);
      // Rhythms with no aligned partner turn in closed circles: rotation, but no inflow and no arms.
      expect(sum(prof.pa, 4, 1)).toBeGreaterThan(0);
      expect(sum(prof.pa, 4, 0)).toBe(0);
      expect(prof.src).toEqual([]);
    }
  });

  it('the chance setting chooses which excess is read', () => {
    const f = goldenFrame(1, 0.15); // the fixture sets excess_b = max(0, excess_a - 0.2) = 0
    expect(driveFromFrame(f, null, null, { chance: 'a' }).chains).toHaveLength(1);
    expect(driveFromFrame(f, null, null, { chance: 'b' }).chains).toEqual([]);
  });

  it('an octave cascade is an octave chain, and the reference pitch comes from the golden steps only', () => {
    const tracks = [track(1, 5, 6, 'theta'), track(2, 10, 9), track(3, 20, 5, 'beta')];
    const d = driveFromFrame(slowFrame({ t: 1, tracks, dominant: 2, octave: cascade('octave', [1, 2, 3], 0.4, 10) }));
    expect(d.chains).toEqual([{ kind: 'oct', idx: [0, 1, 2], excess: 0.4 }]);
    expect(d.octv).toBe(0.4);
    expect(d.coh).toBe(0);
    expect(d.tanpRef).toBe(0);
    const g = driveFromFrame(goldenFrame(1));
    const ms = g.members;
    const mean = (Math.log(ms[1]!.f / ms[0]!.f) + Math.log(ms[2]!.f / ms[1]!.f) + Math.log(ms[3]!.f / ms[2]!.f)) / 3;
    expect(g.tanpRef).toBeCloseTo((2 * mean) / Math.PI, 12);
  });

  it('a cascade track that is not a member breaks the chain there', () => {
    const f = goldenFrame(1);
    const tracks = f.tracks.map((t) => (t.id === 2 ? { ...t, state: 'fading' as const } : t));
    const d = driveFromFrame({ ...f, tracks });
    // 1 | 3 4: only the step between two present neighbours remains.
    expect(d.members.map((x) => (x as DriveMember).id)).toEqual([1, 3, 4]);
    expect(d.chains).toEqual([{ kind: 'phi', idx: [1, 2], excess: 0.7 }]);
  });
});

describe('driveFromFrame: stirring and heat from the unorganised amplitude, gated by signal quality', () => {
  it('amplitude is sqrt(band power x the share the background accounts for)', () => {
    const f = withBand(goldenFrame(1), 'TP9', 'alpha', m(40), m(10 * Math.log10(4)));
    expect(paddleAmplitude(f, 2, 2)).toBeCloseTo(Math.sqrt(40 / 4), 12);
    // Below the background the share is capped at 1.
    expect(paddleAmplitude(withBand(f, 'TP9', 'alpha', m(40), m(-3)), 2, 2)).toBeCloseTo(Math.sqrt(40), 12);
    // Beta and gamma share the innermost level.
    const g = withBand(withBand(f, 'AF7', 'beta', m(9), m(0)), 'AF7', 'gamma', m(16), m(0));
    expect(paddleAmplitude(g, 0, 3)).toBeCloseTo(5, 12);
  });

  it('heat is HEAT_SRC x clean fraction x amplitude at index band * 4 + electrode', () => {
    const f = withBand(goldenFrame(1), 'TP10', 'theta', m(25), m(0));
    const d = driveFromFrame(f);
    expect(d.heat[1 * 4 + 3]).toBeCloseTo(P.HEAT_SRC! * 0.95 * 5, 12);
  });

  it('a channel that is not usable, or a null band, contributes zero at once', () => {
    const f = goldenFrame(1);
    const bad = { ...f, quality: f.quality.map((q) => (q.name === 'AF8' ? { ...q, usable: false, why: 'bad_contact' as const } : q)) };
    const stir = advanceStir(advanceStir(EMPTY_STIR, f), { ...bad, t: 1.25 });
    const d = driveFromFrame(bad, null, null, { stir });
    for (let k = 0; k < 4; k++) {
      expect(d.heat[k * 4 + 1]).toBe(0);
      expect(d.xi[k * 4 + 1]).toBe(0);
      expect(d.heat[k * 4 + 0]).toBeGreaterThan(0);
    }
    const nullBand = driveFromFrame(withBand(f, 'TP9', 'alpha', nul('bad_fit'), m(2)));
    expect(nullBand.heat[2 * 4 + 2]).toBe(0);
    expect(nullBand.heat[1 * 4 + 2]).toBeGreaterThan(0);
    // One half of beta + gamma missing: the level is not measured.
    expect(driveFromFrame(withBand(f, 'TP9', 'gamma', m(4), nul('bad_fit'))).heat[3 * 4 + 2]).toBe(0);
  });

  it('clean fraction scales the paddle', () => {
    const f = goldenFrame(1);
    const half = { ...f, quality: f.quality.map((q) => ({ ...q, clean_fraction: 0.5 })) };
    const a = driveFromFrame(f).heat;
    const b = driveFromFrame(half).heat;
    for (let i = 0; i < 16; i++) expect(b[i]! / a[i]!).toBeCloseTo(0.5 / 0.95, 12);
  });

  it('stirring is the amplitude minus its running mean: zero without a mean, zero for a constant input', () => {
    const f = goldenFrame(1);
    expect(driveFromFrame(f).xi.every((x) => x === 0)).toBe(true);
    let stir = EMPTY_STIR;
    for (let k = 0; k < 8; k++) {
      const fk = { ...f, t: 1 + k * 0.25 };
      stir = advanceStir(stir, fk);
      expect(driveFromFrame(fk, null, null, { stir }).xi.every((x) => Math.abs(x) < 1e-12)).toBe(true);
    }
    // A louder frame turns the paddle one way, a quieter one the other.
    const up = withBand({ ...f, t: 3.25 }, 'TP9', 'alpha', m(40), m(2));
    const sUp = advanceStir(stir, up);
    const xiUp = driveFromFrame(up, null, null, { stir: sUp }).xi[2 * 4 + 2]!;
    expect(xiUp).toBeGreaterThan(0);
    const mean = sUp.mean[2 * 4 + 2]!;
    expect(xiUp).toBeCloseTo(P.STIR_GAIN! * 0.95 * (paddleAmplitude(up, 2, 2)! - mean), 12);
    const down = withBand({ ...f, t: 3.5 }, 'TP9', 'alpha', m(1), m(2));
    expect(driveFromFrame(down, null, null, { stir: advanceStir(sUp, down) }).xi[2 * 4 + 2]!).toBeLessThan(0);
  });

  it('the running mean has the declared time constant and is frozen while the paddle is not measured', () => {
    const f = goldenFrame(0);
    const s0 = advanceStir(EMPTY_STIR, f);
    const a0 = paddleAmplitude(f, 2, 2)!;
    expect(s0.mean[10]).toBe(a0);
    const loud = withBand({ ...f, t: VIZ_VORTEX.STIR_MEAN_TAU_S }, 'TP9', 'alpha', m(90), m(0));
    const a1 = paddleAmplitude(loud, 2, 2)!;
    const s1 = advanceStir(s0, loud);
    expect(s1.mean[10]).toBeCloseTo(a0 + (a1 - a0) * (1 - Math.exp(-1)), 12);
    const gone = withBand({ ...f, t: 2 * VIZ_VORTEX.STIR_MEAN_TAU_S }, 'TP9', 'alpha', nul('artifact'), nul('artifact'));
    expect(advanceStir(s1, gone).mean[10]).toBe(s1.mean[10]);
  });
});

describe('driveFromFrame: heart, coupling and the layer lock', () => {
  const heart = (t: number): HeartFrame => ({
    ...heartFrame(t, [], 1.2),
    rsa_bpm: m(8),
    vagal: { ln_rmssd: m(3.8), ln_rsa: m(5), rsa_amp_ms: m(60), vagal_index: m(55) },
    coherence: { ratio: m(4), score: m(1.6), level: m(1), peak_hz: m(0.1) },
    respiration: undefined,
  });

  it('no heart frame: every heart input is null or zero', () => {
    expect(driveFromFrame(goldenFrame(5)).profile).toMatchObject({ heat: null, vagal: null, breath: null, rsa: 0, coupling: 0, beatAge: null });
    expect(driveFromFrame(goldenFrame(5), nullHeart(5)).profile).toMatchObject({ heat: null, vagal: null, breath: null, rsa: 0, coupling: 0 });
  });

  it('measured heart fields map one to one', () => {
    const p = driveFromFrame(goldenFrame(5), heart(5)).profile;
    expect(p.heat).toBe(1.6);
    expect(p.vagal).toBeCloseTo(0.55, 12);
    expect(p.breath).toBe(1.2);
    expect(p.rsa).toBe(8);
  });

  it('breath phase prefers the combined respiration phase; with no phase the swell depth is zero', () => {
    const h = heart(5);
    const withResp = { ...h, respiration: { phase: m(2.5) } as HeartFrame['respiration'] };
    expect(driveFromFrame(goldenFrame(5), withResp).profile.breath).toBe(2.5);
    const noPhase = { ...h, breath_phase: nul('too_few_beats') };
    expect(driveFromFrame(goldenFrame(5), noPhase).profile).toMatchObject({ breath: null, rsa: 0 });
  });

  it('a heart frame older than the stale limit is not used', () => {
    const p = driveFromFrame(goldenFrame(5 + VIZ_VORTEX.HEART_STALE_S + 0.5), heart(5)).profile;
    expect(p).toMatchObject({ heat: null, vagal: null, breath: null, rsa: 0 });
  });

  it('coupling is the excess over the surrogate times (1 - p)^2, largest non-suspect entry', () => {
    const c = (value: number, chance: number, p: number, suspect = false) =>
      ({ brain: 'alpha.above_bg_db@temporal', measure: 'correlation', value: m(value), chance: m(chance), p: m(p), suspect_artifact: suspect });
    const h = { ...heart(5), coupling: [c(0.6, 0.2, 0.1), c(0.9, 0.1, 0.0, true), c(0.1, 0.2, 0.5)] };
    expect(driveFromFrame(goldenFrame(5), h).profile.coupling).toBeCloseTo(((0.6 - 0.2) / 0.8) * 0.81, 12);
    const unmeasured = { ...heart(5), coupling: [{ ...c(0.6, 0.2, 0.1), p: nul('warming_up') }] };
    expect(driveFromFrame(goldenFrame(5), unmeasured).profile.coupling).toBe(0);
  });

  it('the coupling service adds alpha locked to the heartbeat, when measured and fresh', () => {
    const r: CouplingReading = emptyReading();
    r.t = 5;
    r.relations.cardiac = { ...r.relations.cardiac, value: 0.5, chance: 0.25, p: 0 };
    expect(driveFromFrame(goldenFrame(5), null, r).profile.coupling).toBeCloseTo(1 / 3, 12);
    expect(driveFromFrame(goldenFrame(5 + VIZ_VORTEX.COUPLING_STALE_S + 1), null, r).profile.coupling).toBe(0);
    expect(driveFromFrame(goldenFrame(5), null, emptyReading()).profile.coupling).toBe(0);
  });

  it('the lock is the mean weighted phase lag index over measured pairs, else zero', () => {
    const f = goldenFrame(5);
    expect(driveFromFrame(f, null, null, { depth: depthFrame(5, [0.2, 0.4, null, 0.6]) }).profile.lock).toBeCloseTo(0.4, 12);
    expect(driveFromFrame(f, null, null, { depth: depthFrame(5, [null, null]) }).profile.lock).toBe(0);
    expect(driveFromFrame(f).profile.lock).toBe(0);
    expect(driveFromFrame(f, null, null, { depth: depthFrame(5 - VIZ_VORTEX.DEPTH_STALE_S - 1, [0.5]) }).profile.lock).toBe(0);
  });
});

describe('driveFromFrame: deterministic and pure', () => {
  it('the same frame gives the same drive, and the inputs are not changed', () => {
    const f = goldenFrame(3);
    const h = heartFrame(3, [{ t: 2.6, ibi: 900 }], 0.7);
    const before = JSON.stringify([f, h]);
    const a = driveFromFrame(f, h, emptyReading(), { stir: advanceStir(EMPTY_STIR, f) });
    const b = driveFromFrame(f, h, emptyReading(), { stir: advanceStir(EMPTY_STIR, f) });
    expect(a).toEqual(b);
    expect(JSON.stringify([f, h])).toBe(before);
  });
});

describe('rampDrive: the declared straight-line ramp', () => {
  it('starts on the old drive and ends exactly on the new one', () => {
    const a = driveFromFrame(goldenFrame(1, 0.4));
    const b = driveFromFrame(goldenFrame(1.25, 0.8));
    expect(rampDrive(a, b, 0)).toBe(a);
    expect(rampDrive(a, b, 1)).toBe(b);
    expect(rampDrive(a, b, 2)).toBe(b);
    const mid = rampDrive(a, b, 0.5);
    expect(mid.coh).toBeCloseTo(0.6, 12);
    expect(mid.chains[0]!.excess).toBeCloseTo(0.6, 12);
  });

  it('a rhythm that appears rises from zero; one that ends falls to zero and is gone at the end', () => {
    const calm = driveFromFrame(allNullSlow(1));
    const storm = driveFromFrame(goldenFrame(1.25));
    const rising = rampDrive(calm, storm, 0.25);
    expect(rising.members.map((x) => x.h)).toEqual(storm.members.map((x) => x.h * 0.25));
    expect(rising.chains[0]!.excess).toBeCloseTo(0.7 * 0.25, 12);
    const falling = rampDrive(storm, calm, 0.75);
    expect(falling.members.map((x) => x.h)).toEqual(storm.members.map((x) => x.h * 0.25));
    expect(falling.chains[0]!.excess).toBeCloseTo(0.7 * 0.25, 12);
    expect(falling.chains[0]!.idx).toEqual([0, 1, 2, 3]);
    expect(rampDrive(storm, calm, 1).members).toEqual([]);
  });

  it('heart inputs ramp to their null value and are null again at the end', () => {
    const f = goldenFrame(1);
    const withHeart = driveFromFrame(f, { ...heartFrame(1, [], 0.5), coherence: { ratio: m(4), score: m(2), level: m(1), peak_hz: m(0.1) }, rsa_bpm: m(6) });
    const without = driveFromFrame(f);
    const mid = rampDrive(withHeart, without, 0.5).profile;
    expect(mid.heat).toBe(1);
    expect(mid.rsa).toBe(3);
    expect(mid.breath).toBe(0.5);
    expect(rampDrive(withHeart, without, 1).profile).toMatchObject({ heat: null, breath: null, rsa: 0 });
  });
});

describe('VortexTimeline: the fluid advances only across measured time', () => {
  const H = 1 / Vortex.SIM.STEP_HZ;
  const drain = (tl: VortexTimeline) => {
    const out = [];
    for (let s = tl.next(); s; s = tl.next()) out.push(s);
    return out;
  };

  it('with no frames, and with only one, there is nothing to step', () => {
    const tl = new VortexTimeline();
    expect(tl.next()).toBeNull();
    tl.push(goldenFrame(10));
    expect(tl.next()).toBeNull();
    expect(tl.pendingS()).toBe(0);
  });

  it('each quarter second of frames is exactly 16 fixed steps, then it stops', () => {
    const tl = new VortexTimeline();
    tl.push(goldenFrame(10));
    expect(tl.frameIntervalS()).toBeNull();
    tl.push(goldenFrame(10.25));
    expect(tl.frameIntervalS()).toBeCloseTo(0.25, 12);
    expect(tl.pendingSteps()).toBe(16);
    const steps = drain(tl);
    expect(steps).toHaveLength(16);
    expect(steps.every((s) => s.ds === H)).toBe(true);
    expect(steps[15]!.t).toBeCloseTo(10.25, 9);
    expect(tl.next()).toBeNull();
    tl.push(goldenFrame(10.5));
    tl.push(goldenFrame(10.75));
    expect(drain(tl)).toHaveLength(32);
    expect(tl.simT()).toBeCloseTo(10.75, 9);
  });

  it('a step uses the latest frame at or before it, ramped: never a frame from its future', () => {
    const tl = new VortexTimeline();
    tl.push(allNullSlow(0));
    tl.push(goldenFrame(0.25));
    const first = drain(tl);
    // Steps in [0, 0.25) are driven by the frame at 0 (all null): nothing, though a storm frame has arrived.
    expect(first.every((s) => s.drive.members.length === 0)).toBe(true);
    tl.push(goldenFrame(0.5));
    const second = drain(tl);
    // Steps in [0.25, 0.5) ramp toward the frame at 0.25 over RAMP_S.
    expect(second[0]!.drive.members.every((x) => x.h === 0)).toBe(true);
    const u = (15 * H) / VIZ_VORTEX.RAMP_S;
    expect(second[15]!.drive.coh).toBeCloseTo(0.7 * u, 9);
    // Each new frame starts a new straight line from where the blend is: with frames every 0.25 s
    // and a 0.5 s ramp, a steady measurement is approached by half the remaining distance per frame.
    let last = second[15]!.drive.coh;
    for (let k = 3; k <= 14; k++) {
      tl.push(goldenFrame(k * 0.25));
      const steps = drain(tl);
      const end = steps[steps.length - 1]!.drive.coh;
      expect(end).toBeGreaterThan(last);
      expect(end).toBeLessThanOrEqual(0.7);
      last = end;
    }
    expect(last).toBeCloseTo(0.7, 3);
  });

  it('the same frames give the same steps, however pushing and stepping are interleaved', () => {
    const frames: (SlowFrame | HeartFrame | FastFrame)[] = [];
    for (let k = 0; k < 12; k++) {
      const t = 5 + k * 0.25;
      frames.push(k % 3 === 0 ? goldenFrame(t, 0.3 + 0.05 * k) : withBand(goldenFrame(t, 0.5), 'TP9', 'alpha', m(10 + k), m(1)));
      if (k % 4 === 1) frames.push(heartFrame(t + 0.1, [{ t: t + 0.05, ibi: 950 }], 0.3 * k));
      frames.push({ kind: 'fast', schema: 1, t: t + 0.12, tracks: [], artifact: k === 6 });
    }
    const a = new VortexTimeline();
    for (const f of frames) a.push(f);
    const allAtOnce = drain(a);
    const b = new VortexTimeline();
    const interleaved = [];
    for (const f of frames) {
      b.push(f);
      interleaved.push(...drain(b));
    }
    const c = new VortexTimeline();
    const two = [];
    for (const f of frames) {
      c.push(f);
      for (let i = 0; i < 2; i++) {
        const s = c.next();
        if (s) two.push(s);
      }
    }
    two.push(...drain(c));
    expect(allAtOnce.length).toBe(11 * 16);
    expect(JSON.stringify(interleaved)).toBe(JSON.stringify(allAtOnce));
    expect(JSON.stringify(two)).toBe(JSON.stringify(allAtOnce));
  });

  it('time running backwards, or a gap, starts again from rest and simulates none of the gap', () => {
    const tl = new VortexTimeline();
    tl.push(goldenFrame(10));
    tl.push(goldenFrame(10.25));
    drain(tl);
    expect(tl.epoch).toBe(0);
    tl.push(goldenFrame(10.25 + VIZ_VORTEX.GAP_RESET_S + 1));
    expect(tl.epoch).toBe(1);
    expect(tl.next()).toBeNull();
    expect(tl.current()).toEqual(emptyDrive());
    tl.push(goldenFrame(2));
    expect(tl.epoch).toBe(2);
    expect(tl.next()).toBeNull();
  });

  it('paddles pause while the fast frame flags an artifact', () => {
    const tl = new VortexTimeline();
    for (let k = 0; k < 6; k++) tl.push(goldenFrame(k * 0.25));
    drain(tl);
    expect(tl.current().heat.some((x) => x > 0)).toBe(true);
    tl.push({ kind: 'fast', schema: 1, t: 1.3, tracks: [], artifact: true });
    tl.push({ kind: 'fast', schema: 1, t: 1.4, tracks: [], artifact: false });
    tl.push(goldenFrame(1.5));
    const steps = drain(tl);
    const off = steps.filter((s) => s.drive.heat.every((x) => x === 0));
    expect(off.length).toBeGreaterThan(3);
    expect(off.every((s) => s.t - H >= 1.3 && s.t - H < 1.4 + H)).toBe(true);
    expect(steps[steps.length - 1]!.drive.heat.some((x) => x > 0)).toBe(true);
    // The mean flow is not paused by it.
    expect(off[0]!.drive.members.length).toBe(4);
  });

  it('the pulse is the time since the last unflagged beat, and only for the length of a pulse', () => {
    const tl = new VortexTimeline();
    tl.push(goldenFrame(0));
    const h = heartFrame(0.2, [{ t: 0.1, ibi: 900 }], null);
    h.beats.push({ t: 0.15, ibi_ms: 50, flagged: true });
    tl.push(h);
    for (let k = 1; k <= 4; k++) tl.push(goldenFrame(k * 0.25));
    const steps = drain(tl);
    for (const s of steps) {
      const start = s.t - H;
      const age = s.drive.profile.beatAge;
      if (start < 0.1 - 1e-9 || start - 0.1 > P.PULSE_LEN! + 1e-9) expect(age).toBeNull();
      else expect(age).toBeCloseTo(start - 0.1, 9);
    }
    expect(steps.some((s) => s.drive.profile.beatAge !== null)).toBe(true);
  });

  it('when it falls too far behind, the oldest steps are dropped and counted', () => {
    const tl = new VortexTimeline();
    for (let k = 0; k <= 40; k++) tl.push(goldenFrame(k * 0.25));
    expect(tl.pendingS()).toBeCloseTo(10, 9);
    const dropped = tl.dropBacklog();
    expect(dropped).toBe(Math.floor((10 - VIZ_VORTEX.BACKLOG_MAX_S) / H));
    expect(tl.dropped).toBe(dropped);
    expect(tl.pendingS()).toBeCloseTo(VIZ_VORTEX.BACKLOG_MAX_S, 9);
    expect(drain(tl).length).toBe(Math.round(VIZ_VORTEX.BACKLOG_MAX_S / H));
  });
});

describe('the fake test: no measured alignment, no structure', () => {
  it('confirmed peaks with cascades at chance give rings that turn, and nothing that spirals', () => {
    // Peaks at random places, as surrogate noise gives: tracks exist, no cascade beats chance.
    const tracks = [track(1, 4.7, 4, 'theta'), track(2, 9.1, 6), track(3, 13.9, 3, 'beta'), track(4, 27.2, 3, 'beta')];
    const f = slowFrame({ t: 1, tracks, dominant: 2, phi: emptyCascade('phi'), octave: emptyCascade('octave') });
    const d = driveFromFrame(f);
    expect(d.chains).toEqual([]);
    const prof = Vortex.buildProfiles(d.profile);
    expect(prof.src).toEqual([]);
    expect(sum(prof.pa, 4, 0)).toBe(0);
  });
});

describe('the words the vortex view shows', () => {
  it('golden ratio alignment and octave alignment each read their own value and their own chance level', () => {
    const f = phiCascadeFrame(10);
    const oct = cascade('octave', [1, 3], 0.6, 10);
    const frame: SlowFrame = {
      ...f,
      cascades: {
        phi: f.cascades.phi,
        octave: { ...oct, closeness: m(0.74), chance: { a: { ...oct.chance.a, closeness: m(0.27) }, b: { ...oct.chance.b, closeness: m(0.38) } } },
      },
    };
    const tl = new VortexTimeline();
    tl.push(frame);
    const rows = Object.fromEntries(textsFor(tl, false).align.map((r) => [r.kind, r]));
    expect(rows.phi).toMatchObject({ label: 'Golden ratio alignment', value: '0.90', chance: '0.31' });
    expect(rows.oct).toMatchObject({ label: 'Octave alignment', value: '0.74', chance: '0.27' });
    tl.chance = 'b';
    const b = Object.fromEntries(textsFor(tl, false).align.map((r) => [r.kind, r]));
    expect(b.phi!.chance).toBe('0.42');
    expect(b.oct!.chance).toBe('0.38');
  });

  it('a chance level that was not measured says so and is not borrowed from the other target', () => {
    const f = phiCascadeFrame(10);
    const tl = new VortexTimeline();
    tl.push(f);
    const rows = Object.fromEntries(textsFor(tl, false).align.map((r) => [r.kind, r]));
    expect(rows.phi!.chance).toBe('0.31');
    expect(rows.oct!.chance).toBe('not measured');
  });

  it('with no usable channel the message is the signal line\'s wording with the reason', () => {
    const tl = new VortexTimeline();
    tl.push(allNullSlow(1));
    const t = textsFor(tl, false);
    expect(t.message).toBe('Signal not usable (poor sensor contact)');
    expect(t.description).toBe('Vortex: calm water, poor sensor contact.');
  });

  it('usable channels and nothing confirmed is calm water with its reason', () => {
    const tl = new VortexTimeline();
    tl.push(slowFrame({ t: 1, tracks: [], dominant: null }));
    expect(textsFor(tl, false).message).toMatch(/^Calm water: /);
  });
});
