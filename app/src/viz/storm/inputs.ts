/**
 * Engine frames to the storm's physical inputs. Pure, no clock: same frames in, same inputs out.
 *
 *   frames -> `measure` (what was measured, 0..1 or null) -> `StormTimeline` (smoothed across
 *   measured session time) -> `stormDrive` (the model's physical terms)
 *
 * Measured or null: a quantity the engine did not measure is null here, and a null input adds
 * nothing (no fuel, no shear, no seed). The picture itself (eye, wall of rain, bands) is never an
 * input: it is whatever the model makes of these terms.
 */
import type { DepthFrame, FastFrame, Frame, HeartFrame, LinkFrame, SiteSpectrum, SlowFrame } from '../../engine/frames.ts';
import { VIZ_STORM, VIZ_VORTEX, type ChanceDriver } from '../params.ts';
import { advanceStir, driveFromFrame, EMPTY_STIR, VORTEX_ELECTRODES, type StirState } from '../vortex/drive.ts';
import type { StormDrive } from './solver.js';

const P = VIZ_STORM;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** What one moment of measurement says. Strengths are 0..1; null is "not measured". */
export interface StormMeasures {
  /** Golden ratio cascade (three or more confirmed members): alignment beyond chance. */
  phi: number | null;
  /** Octave cascade (three or more confirmed members): alignment beyond chance. */
  oct: number | null;
  /** Strongest confirmed rhythm of any band. */
  seed: number | null;
  delta: number | null;
  theta: number | null;
  alpha: number | null;
  /** Gamma at the sites whose muscle band is quiet. */
  gamma: number | null;
  /** 12 to 15 Hz at the frontal pair. */
  smr: number | null;
  /** 20 to 30 Hz at every usable site. */
  highBeta: number | null;
  /** Alpha frequency placed between IAF_LO_HZ (0) and IAF_HI_HZ (1). */
  iaf: number | null;
  /** Frontal alpha asymmetry, ln(AF8) - ln(AF7), limited to -1..1. */
  faa: number | null;
  /** Left-right phase locking beyond its own chance level. */
  lr: number | null;
  /** Front-back phase locking beyond its own chance level. */
  fb: number | null;
  /** Steepness of the fitted background: 0 flat, 1 steep. */
  slope: number | null;
  /** Prefrontal oxygenation above its baseline (headsets with optics). */
  hbo: number | null;
  /** Heart rhythm coherence. */
  heart: number | null;
  /** Brain-heart link: the strongest brain-heart coupling beyond its own chance level (pulse leaks left out). */
  link: number | null;
  /** Cosine of the breath (or of the heart's 0.1 Hz wave when the brain-heart link measures it), -1..1, and the size of that wave (0..1). */
  breath: number | null;
  rsa: number | null;
  /** Head movement. */
  motion: number | null;
  /** Signed unorganised activity per paddle (band * 4 + electrode), as the vortex drive's `xi`. */
  xi: number[];
}

export const NO_MEASURES: StormMeasures = {
  phi: null, oct: null, seed: null, delta: null, theta: null, alpha: null, gamma: null, smr: null, highBeta: null,
  iaf: null, faa: null, lr: null, fb: null, slope: null, hbo: null, heart: null, link: null, breath: null, rsa: null, motion: null,
  xi: new Array<number>(16).fill(0),
};

const mean = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Mean of the background-flattened spectrum between two frequencies, as dB above the background. */
function flatDb(sp: SiteSpectrum, lo: number, hi: number): number | null {
  if (!sp.flat.length || !(sp.df > 0)) return null;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < sp.flat.length; i++) {
    const f = sp.f0 + i * sp.df;
    if (f >= lo && f <= hi) {
      sum += sp.flat[i]!;
      n++;
    }
  }
  return n && sum > 0 ? 10 * Math.log10(sum / n) : null;
}

/** Locking beyond chance over a list of site comparisons, 0..1, or null when none is measured. */
function lockExcess(rows: SlowFrame['hemispheres']): number | null {
  const out: number[] = [];
  for (const r of rows) {
    const w = r.wpli?.v ?? null;
    const c = r.wpli_chance?.v ?? null;
    if (w === null || c === null || !(c < 1)) continue;
    out.push(clamp01((w - c) / (1 - c)));
  }
  return mean(out);
}

export interface MeasureContext {
  heart?: HeartFrame | null;
  depth?: DepthFrame | null;
  link?: LinkFrame | null;
  stir?: StirState | null;
  chance?: ChanceDriver;
}

/** One slow frame (with the heart frame current at that moment) to what was measured. */
export function measure(frame: SlowFrame | null, ctx: MeasureContext = {}): StormMeasures {
  if (!frame) return NO_MEASURES;
  const d = driveFromFrame(frame, null, null, { stir: ctx.stir ?? null, chance: ctx.chance });
  const excess = (kind: 'phi' | 'oct'): number | null => {
    let e: number | null = null;
    for (const c of d.chains) if (c.kind === kind && c.idx.length >= P.CASCADE_MIN_MEMBERS) e = Math.max(e ?? 0, c.excess);
    return e;
  };
  const usable = frame.spectra.filter((sp) => {
    const q = frame.quality.find((c) => c.name === sp.site);
    return !!q && q.usable && (VORTEX_ELECTRODES as readonly string[]).includes(String(sp.site));
  });
  const band = (name: 'delta' | 'theta' | 'alpha' | 'gamma', sites = usable, full: number = P.BAND_FULL_DB): number | null =>
    mean(sites.map((sp) => sp.bands[name]?.above_bg_db.v ?? null).filter((v): v is number => v !== null).map((v) => clamp01(v / full)));
  const range = (r: [number, number], sites: SiteSpectrum[]): number | null =>
    mean(sites.map((sp) => flatDb(sp, r[0], r[1])).filter((v): v is number => v !== null).map((v) => clamp01(v / P.BAND_FULL_DB)));
  // Gamma only where the muscle band is quiet: a clenched jaw is not a cold storm top.
  const quiet = usable.filter((sp) => {
    const q = frame.quality.find((c) => c.name === sp.site)!;
    return !q.artifacts.includes('muscle') && (q.emg_db === null || q.emg_db < P.EMG_GATE_DB);
  });
  // Alpha lives at the back of the head: the forehead has almost none, and averaging it in would halve a strong alpha.
  const back = usable.filter((sp) => sp.site === 'TP9' || sp.site === 'TP10');
  const frontal = usable.filter((sp) => sp.site === 'AF7' || sp.site === 'AF8');
  const aPow = (site: string): number | null => {
    const v = usable.find((sp) => sp.site === site)?.bands.alpha?.power.v ?? null;
    return v !== null && v > 0 ? v : null;
  };
  const l = aPow('AF7');
  const r = aPow('AF8');
  // The alpha frequency: the calibrated one, else the confirmed alpha rhythm's own.
  let iafHz = frame.iaf_hz;
  if (iafHz === null) {
    let best = -Infinity;
    for (const t of frame.tracks) {
      if (t.state === 'confirmed' && t.band === 'alpha' && t.harmonic_of === null && t.freq_integrated.v !== null && (t.height_db.v ?? -Infinity) > best) {
        best = t.height_db.v as number;
        iafHz = t.freq_integrated.v;
      }
    }
  }
  const exps = usable.map((sp) => sp.bg_exponent.v).filter((v): v is number => v !== null);
  const slope = mean(exps);
  const seed = d.members.length ? clamp01(Math.max(...d.members.map((m) => m.h)) / P.SEED_FULL_DB) : null;

  const h = ctx.heart && Math.abs(frame.t - ctx.heart.t) <= VIZ_VORTEX.HEART_STALE_S ? ctx.heart : null;
  const score = h?.coherence?.score.v ?? null;
  const focus = h?.optics && h.optics.baseline.state === 'set' && !h.optics.motion ? h.optics.focus.level.v : null;
  const acc = h?.body?.acc_mg.v ?? null;
  const breath = h ? (h.respiration?.phase.v ?? h.breath_phase.v ?? null) : null;
  const rsa = h?.rsa_bpm?.v ?? null;
  let link: number | null = null;
  for (const c of h?.coupling ?? []) {
    const v = c.value.v;
    const ch = c.chance.v;
    if (c.suspect_artifact || v === null || ch === null || !(Math.abs(ch) < 1)) continue;
    if (c.p.v === null || c.p.v > P.LINK_P_MAX) { link = Math.max(link ?? 0, 0); continue; }
    link = Math.max(link ?? 0, clamp01((Math.abs(v) - Math.abs(ch)) / (1 - Math.abs(ch))));
  }
  // The engine's own brain-heart link (already smoothed over 15 s, null fades to rest) leads when it is measured.
  const lf = ctx.link && Math.abs(frame.t - ctx.link.t) <= VIZ_VORTEX.HEART_STALE_S ? ctx.link : null;
  const sst = lf?.sst.v ?? null;
  if (sst !== null) link = Math.max(link ?? 0, clamp01(sst));
  // The heart's 0.1 Hz wave, when the link measures it, is the breath of the storm; else the breath phase.
  const mayerCos = lf?.mayer_cos.v ?? null;
  const mayerShare = lf?.mayer.v ?? null;
  const breathCos = mayerCos !== null ? mayerCos : breath === null ? null : Math.cos(breath);
  const breathSize = mayerCos !== null ? (mayerShare === null ? null : clamp01(mayerShare)) : breath === null || rsa === null ? null : clamp01(Math.max(0, rsa) / P.RSA_FULL_BPM);
  return {
    phi: excess('phi'),
    oct: excess('oct'),
    seed,
    delta: band('delta'),
    theta: band('theta'),
    alpha: band('alpha', back.length ? back : usable, P.ALPHA_FULL_DB),
    gamma: band('gamma', quiet),
    smr: range(P.SMR_HZ, frontal),
    highBeta: range(P.HIGH_BETA_HZ, usable),
    iaf: iafHz === null ? null : clamp01((iafHz - P.IAF_LO_HZ) / (P.IAF_HI_HZ - P.IAF_LO_HZ)),
    faa: l !== null && r !== null ? Math.max(-1, Math.min(1, Math.log(r) - Math.log(l))) : null,
    lr: lockExcess(frame.hemispheres),
    fb: lockExcess(frame.front_back),
    slope: slope === null ? null : clamp01((slope - P.SLOPE_FLAT) / (P.SLOPE_STEEP - P.SLOPE_FLAT)),
    hbo: focus === null ? null : clamp01((focus - 50) / 50),
    heart: score === null ? null : clamp01(score / (score + 1)),
    link,
    breath: breathCos,
    rsa: breathSize,
    motion: acc === null ? null : clamp01(acc / P.MOTION_FULL_MG),
    xi: d.xi.slice(0, 16),
  };
}

/** The smoothed inputs the model is driven with. Every strength is 0..1; nothing measured is all zeros. */
export interface StormInputs {
  phi: number; oct: number;
  /** Heat in the sea: the brain-heart link, heart coherence and the slow rhythms together. */
  fuel: number;
  alpha: number; gamma: number; depth: number;
  seed: number; highBeta: number; smr: number; faa: number; lr: number; fb: number; motion: number; artifact: number;
  /** 0..1 with the weight it carries: an unmeasured frequency or background slope has weight 0 and the model keeps its own constant. */
  iaf: number; iafW: number; slope: number; slopeW: number;
  breath: number | null; rsa: number;
  xi: number[];
}

export const REST_INPUTS: StormInputs = {
  phi: 0, oct: 0, fuel: 0, alpha: 0, gamma: 0, depth: 0, seed: 0, highBeta: 0, smr: 0, faa: 0, lr: 0, fb: 0, motion: 0, artifact: 0,
  iaf: 0.5, iafW: 0, slope: 1, slopeW: 0, breath: null, rsa: 0, xi: new Array<number>(16).fill(0),
};

/** True when the inputs force nothing: still air under them stays still. */
export function isRest(i: StormInputs): boolean {
  return i.seed < 1e-4 && i.xi.every((x) => Math.abs(x) < 1e-6);
}

/**
 * Move the inputs toward one moment's measures across `ds` seconds of session time. Heat and
 * moisture move slowly (the sea has inertia), wind terms quickly. A null measure pulls toward zero.
 */
export function advanceInputs(prev: StormInputs, m: StormMeasures, artifact: boolean, ds: number): StormInputs {
  const kf = 1 - Math.exp(-ds / P.TAU_FAST_S);
  const ks = 1 - Math.exp(-ds / P.TAU_SLOW_S);
  const kSea = 1 - Math.exp(-ds / P.TAU_SEA_S);
  const to = (x: number, target: number | null, k: number) => x + ((target ?? 0) - x) * k;
  const slow = Math.max(m.delta ?? 0, m.theta ?? 0);
  const depth = Math.max(slow, m.hbo ?? 0);
  // Each source of heat adds to what the others left: none of them alone is required.
  const fuel = 1 - (1 - (m.link ?? 0)) * (1 - P.FUEL_HEART * (m.heart ?? 0)) * (1 - P.FUEL_SLOW * slow);
  return {
    phi: to(prev.phi, m.phi, ks),
    oct: to(prev.oct, m.oct, ks),
    fuel: to(prev.fuel, fuel, kSea),
    alpha: to(prev.alpha, m.alpha, ks),
    gamma: to(prev.gamma, m.gamma, ks),
    depth: to(prev.depth, depth, ks),
    seed: to(prev.seed, m.seed, kf),
    highBeta: to(prev.highBeta, m.highBeta, kf),
    smr: to(prev.smr, m.smr, kf),
    faa: to(prev.faa, m.faa, kf),
    lr: to(prev.lr, m.lr, kf),
    fb: to(prev.fb, m.fb, kf),
    motion: to(prev.motion, m.motion, kf),
    artifact: to(prev.artifact, artifact ? 1 : 0, kf),
    iaf: m.iaf === null ? prev.iaf : to(prev.iaf, m.iaf, ks),
    iafW: to(prev.iafW, m.iaf === null ? 0 : 1, ks),
    slope: m.slope === null ? prev.slope : to(prev.slope, m.slope, ks),
    slopeW: to(prev.slopeW, m.slope === null ? 0 : 1, ks),
    breath: m.breath,
    rsa: to(prev.rsa, m.rsa, kf),
    xi: prev.xi.map((x, i) => to(x, artifact ? 0 : (m.xi[i] ?? 0), kf)),
  };
}

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

/** Angle of each electrode's patch of air round the storm, radians (front is up, left is left). */
const PATCH_ANGLE = [(3 * Math.PI) / 4, Math.PI / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4];

/**
 * Smoothed inputs to the model's physical terms. `base` is the model's own constants (Storm.DEFAULTS).
 * Each line is one physical statement; docs/spec/storm-inputs.md says why.
 */
export function stormDrive(i: StormInputs, base: Record<string, number>): StormDrive {
  const turn = Math.PI + i.faa * P.STEER_TURN_RAD;
  // The golden cascade is how smoothly the air flows: with none the eddies are large and fill the eye, with a full one they are small.
  const visc = lerp(P.VISC_NO_PHI, P.VISC_PHI, i.phi) * lerp(1, lerp(P.VISC_FLAT_FACTOR, 1, i.slope), i.slopeW);
  const patches: { x: number; y: number; a: number }[] = [];
  for (let k = 0; k < 16; k++) {
    const a = Math.max(-P.PATCH_MAX, Math.min(P.PATCH_MAX, P.PATCH_K_PER_XI * (i.xi[k] ?? 0)));
    if (Math.abs(a) < 1e-9) continue;
    const r = P.PATCH_RADII_M[Math.floor(k / 4)]!;
    const ang = PATCH_ANGLE[k % 4]!;
    patches.push({ x: r * Math.cos(ang), y: r * Math.sin(ang), a });
  }
  return {
    // Fuel: the brain-heart link, a coherent heart and the slow rhythms warm the sea. The cascades do not.
    sea: P.SEA_REST_K + P.SEA_FUEL_K * i.fuel,
    // The octave cascade is the spin of the Earth under the storm, and how well the wind draws heat from the sea.
    f: lerp(P.F_MIN, P.F_MAX, i.oct),
    // Any confirmed rhythm is the first weak swirl; the alpha frequency sets how tight it is.
    seed: i.seed,
    rSeed: lerp(base.rSeed!, lerp(P.RSEED_WIDE_M, P.RSEED_TIGHT_M, i.iaf), i.iafW),
    // Alpha moistens the middle air; high beta dries it and shears the storm.
    thE1: P.THE1_DRY_K + P.THE1_ALPHA_K * i.alpha - P.THE1_BETA_K * i.highBeta,
    shear: [P.SHEAR_MAX * i.highBeta, 0],
    // Clean gamma is a colder storm top.
    thE2: P.THE2_WARM_K - P.THE2_GAMMA_K * i.gamma,
    // Slow rhythms (or prefrontal oxygenation) are the depth of warm water under the storm.
    mld: P.MLD_MIN_M + P.MLD_RANGE_M * i.depth,
    // Calm low beta carries the storm along; a left-right alpha imbalance turns its path.
    steer: [P.STEER_MAX * i.smr * Math.cos(turn), P.STEER_MAX * i.smr * Math.sin(turn)],
    // Left-right locking couples the layers (the storm stays upright); front-back locking ventilates it.
    mu: base.mu! * (1 + P.MU_COHERENCE * i.lr),
    tauRad: lerp(P.TAURAD_SLOW_S, P.TAURAD_FAST_S, i.fb),
    // Eddy mixing: less with the golden cascade, more with a flat background spectrum.
    nu: base.nu! * visc,
    nuB: base.nuB! * visc,
    // The breath swings the sea-to-air exchange; head movement and artifacts are rough ground.
    ce: base.ce! * lerp(P.CE_NO_OCT, P.CE_OCT, i.oct) * (1 + (i.breath === null ? 0 : P.BREATH_SWING * i.rsa * i.breath)),
    cd: base.cd! * (1 + P.DRAG_MOTION * i.motion + P.DRAG_ARTIFACT * i.artifact),
    patches,
  };
}

// ---------------------------------------------------------------------------------------------

export interface StormStep {
  inputs: StormInputs;
  /** Session seconds this step covers, and session time at its end. */
  ds: number;
  t: number;
}

/**
 * The storm's clock. It has none of its own: it advances only across session time that slow frames
 * have covered, one frame behind the newest (so nothing is extrapolated), in fixed steps.
 */
export class StormTimeline {
  chance: ChanceDriver;
  /** Goes up each time the storm must start again from still air (new session clock, or an unmeasured gap). */
  epoch = 0;
  dropped = 0;
  readonly h: number;
  private heart: HeartFrame | null = null;
  private depth: DepthFrame | null = null;
  private link: LinkFrame | null = null;
  private stir: StirState = EMPTY_STIR;
  private last: SlowFrame | null = null;
  private lastM: StormMeasures = NO_MEASURES;
  private queue: { t0: number; t1: number; m: StormMeasures }[] = [];
  private fast: { t: number; artifact: boolean }[] = [];
  private artifact = false;
  private base = 0;
  private n = 0;
  private cur: StormInputs = REST_INPUTS;

  constructor(o: { chance?: ChanceDriver; stepHz?: number } = {}) {
    this.chance = o.chance ?? 'a';
    this.h = 1 / (o.stepHz ?? 32);
  }

  push(f: Frame): void {
    if (f.kind === 'slow') this.pushSlow(f);
    else if (f.kind === 'heart') this.heart = f;
    else this.pushFast(f);
  }

  pushDepth(f: DepthFrame): void {
    this.depth = f;
  }

  pushLink(f: LinkFrame): void {
    this.link = f;
  }

  private pushFast(f: FastFrame): void {
    this.fast.push({ t: f.t, artifact: f.artifact });
    if (this.fast.length > 512) this.fast.splice(0, this.fast.length - 512);
  }

  private pushSlow(f: SlowFrame): void {
    const prev = this.last;
    if (prev === null || f.t <= prev.t || f.t - prev.t > VIZ_VORTEX.GAP_RESET_S) {
      if (prev !== null) this.epoch++;
      this.queue = [];
      this.cur = REST_INPUTS;
      this.stir = EMPTY_STIR;
      this.base = f.t;
      this.n = 0;
      this.artifact = false;
      this.fast = this.fast.filter((x) => x.t >= f.t);
    } else {
      this.queue.push({ t0: prev.t, t1: f.t, m: this.lastM });
    }
    this.stir = advanceStir(this.stir, f);
    this.lastM = measure(f, { heart: this.heart, depth: this.depth, link: this.link, stir: this.stir, chance: this.chance });
    this.last = f;
  }

  latest(): SlowFrame | null {
    return this.last;
  }

  /** What the newest frame measured (for readouts). */
  measures(): StormMeasures {
    return this.lastM;
  }

  /** The inputs of the last step taken. */
  current(): StormInputs {
    return this.cur;
  }

  simT(): number {
    return this.base + this.n * this.h;
  }

  pendingS(): number {
    return this.last ? Math.max(0, this.last.t - this.simT()) : 0;
  }

  next(): StormStep | null {
    for (;;) {
      const seg = this.queue[0];
      if (!seg) return null;
      const s = this.base + (this.n + 1) * this.h;
      if (s > seg.t1 + 1e-9) {
        this.queue.shift();
        continue;
      }
      const start = s - this.h;
      while (this.fast.length && this.fast[0]!.t <= start) this.artifact = this.fast.shift()!.artifact;
      this.cur = advanceInputs(this.cur, seg.m, this.artifact, this.h);
      this.n++;
      return { inputs: this.cur, ds: this.h, t: s };
    }
  }

  /** Overload valve: when more than `maxS` behind the newest frame, skip to `maxS` behind it. */
  dropBacklog(maxS: number = VIZ_STORM.BACKLOG_MAX_S): number {
    const behind = this.pendingS();
    if (behind <= maxS) return 0;
    const skip = Math.floor((behind - maxS) / this.h);
    this.n += skip;
    this.dropped += skip;
    const s = this.simT();
    while (this.queue.length && this.queue[0]!.t1 <= s) this.queue.shift();
    return skip;
  }
}
