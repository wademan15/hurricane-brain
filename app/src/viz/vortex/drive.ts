/**
 * Engine frames to a vortex drive: the variable table of docs/spec/vortex-physics.md section 9 as
 * code. Everything here is pure and has no clock. Same frames in, same drive out.
 *
 * Measured or null: a field the engine did not measure contributes its stated null value (zero
 * strength, no chain, paddle off, heart inputs null). Nothing is held from an earlier frame except
 * the declared running mean of the stirring (`StirState`), which the caller passes in and out.
 */
import type { CouplingReading } from '../../coupling/state.ts';
import type { BandName, Cascade, DepthFrame, HeartFrame, SlowFrame, Track } from '../../engine/frames.ts';
import { VIZ_VORTEX, type ChanceDriver } from '../params.ts';
import { Vortex, type VortexChain, type VortexDrive, type VortexMember, type VortexTake } from './solver.js';

/** The looks offered to the user (the lab's debug view is left out). */
export const VORTEX_LOOKS: VortexTake[] = Vortex.TAKES.filter((t) => t.id >= 1 && t.id <= 12);

/** Paddle order of the solver: index = band * 4 + electrode. */
export const VORTEX_ELECTRODES = ['AF7', 'AF8', 'TP9', 'TP10'] as const;
/** The solver has four levels; the engine's beta and gamma share the innermost. */
export const VORTEX_BANDS: readonly (readonly BandName[])[] = [['delta'], ['theta'], ['alpha'], ['beta', 'gamma']];
const N_PADDLES = VORTEX_ELECTRODES.length * VORTEX_BANDS.length;

/** A member with its engine track id (always set on drives built here). */
export type DriveMember = VortexMember & { id: number };

/** Running mean of each paddle's unorganised amplitude (uV), and the frame time it was last advanced at. */
export interface StirState {
  t: number | null;
  mean: (number | null)[];
}

export const EMPTY_STIR: StirState = { t: null, mean: new Array<number | null>(N_PADDLES).fill(null) };

export interface DriveContext {
  /** Latest depth frame (for the quadrature lock). */
  depth?: DepthFrame | null;
  /** Running means for this frame, from `advanceStir`. Without it the signed stirring is zero. */
  stir?: StirState | null;
  /** Which chance level's excess drives the chains. Default 'a'. */
  chance?: ChanceDriver;
}

export function emptyDrive(): VortexDrive {
  const members: DriveMember[] = [];
  const chains: VortexChain[] = [];
  return {
    members,
    chains,
    xi: new Array<number>(N_PADDLES).fill(0),
    heat: new Array<number>(N_PADDLES).fill(0),
    coh: 0,
    octv: 0,
    tanpRef: 0,
    profile: { members, chains, heat: null, vagal: null, breath: null, rsa: 0, coupling: 0, lock: 0, beatAge: null },
  };
}

/** True when a drive forces nothing: no member, no stirring, no heat. A fluid at rest stays at rest under it. */
export function isEmptyDrive(d: VortexDrive): boolean {
  return d.members.length === 0 && d.xi.every((x) => x === 0) && d.heat.every((x) => x === 0);
}

/**
 * Unorganised amplitude of one paddle, uV: sqrt(band power x the share the fitted background
 * accounts for). Null when the channel is not usable or either field is null.
 */
export function paddleAmplitude(frame: SlowFrame, electrode: number, band: number): number | null {
  const name = VORTEX_ELECTRODES[electrode];
  const q = frame.quality.find((c) => c.name === name);
  if (!q || !q.usable) return null;
  const sp = frame.spectra.find((s) => s.site === name);
  if (!sp) return null;
  let sum = 0;
  for (const b of VORTEX_BANDS[band]!) {
    const p = sp.bands[b]?.power.v ?? null;
    const db = sp.bands[b]?.above_bg_db.v ?? null;
    if (p === null || db === null) return null;
    sum += Math.max(0, p) * Math.min(1, 10 ** (-db / 10));
  }
  return Math.sqrt(sum);
}

/** Paddle gate g_e: the clean fraction of a usable channel, else 0. */
function paddleGate(frame: SlowFrame, electrode: number): number {
  const q = frame.quality.find((c) => c.name === VORTEX_ELECTRODES[electrode]);
  return q && q.usable ? Math.max(0, Math.min(1, q.clean_fraction)) : 0;
}

/**
 * Advance the running means to this frame. A paddle with no measurement keeps its mean frozen.
 * The mean starts at the first measured value.
 */
export function advanceStir(prev: StirState, frame: SlowFrame, tauS: number = VIZ_VORTEX.STIR_MEAN_TAU_S): StirState {
  const dt = prev.t === null ? 0 : Math.max(0, frame.t - prev.t);
  const k = 1 - Math.exp(-dt / tauS);
  const mean = prev.mean.slice();
  for (let i = 0; i < N_PADDLES; i++) {
    const a = paddleAmplitude(frame, i % 4, Math.floor(i / 4));
    if (a === null) continue;
    const m = mean[i] ?? null;
    mean[i] = m === null ? a : m + (a - m) * k;
  }
  return { t: frame.t, mean };
}

function isMember(t: Track): boolean {
  return t.state === 'confirmed' && t.harmonic_of === null && t.freq_integrated.v !== null && t.freq_integrated.v > 0 && t.height_db.v !== null;
}

function chainsOf(kind: 'phi' | 'oct', c: Cascade, members: DriveMember[], chance: ChanceDriver): VortexChain[] {
  const e = (chance === 'b' ? c.excess_b : c.excess_a).v;
  if (e === null || !(e > 0)) return [];
  const excess = Math.min(1, e);
  // A cascade track that is not a member of the mean flow breaks the chain there: only steps
  // between two members that are both present are drawn.
  const out: VortexChain[] = [];
  let run: number[] = [];
  const flush = () => {
    if (run.length >= 2) out.push({ kind, idx: run, excess });
    run = [];
  };
  for (const id of c.tracks) {
    const i = members.findIndex((m) => m.id === id);
    if (i < 0) flush();
    else run.push(i);
  }
  flush();
  return out;
}

const fresh = (t: number | null | undefined, at: number, limitS: number) => t != null && Math.abs(at - t) <= limitS;

/** Coupling beyond its surrogate, weighted by how unlikely it is by chance: 0..1. */
function couplingTerm(value: number | null, chance: number | null, p: number | null): number {
  if (value === null || chance === null || p === null || !(chance < 1)) return 0;
  const q = 1 - Math.max(0, Math.min(1, p));
  return Math.max(0, Math.min(1, (value - chance) / (1 - chance))) * q * q;
}

/**
 * One slow frame (with the heart frame, coupling reading and depth frame current at that moment)
 * to a drive. `beatAge` is left null: it is a function of the step's own time, set by the timeline.
 */
export function driveFromFrame(
  frame: SlowFrame | null,
  heart: HeartFrame | null = null,
  coupling: CouplingReading | null = null,
  ctx: DriveContext = {},
): VortexDrive {
  const d = emptyDrive();
  if (!frame) return d;
  const chance = ctx.chance ?? 'a';
  const members = d.members as DriveMember[];

  for (const t of frame.tracks) {
    if (isMember(t)) members.push({ id: t.id, f: t.freq_integrated.v as number, h: Math.max(0, t.height_db.v as number) });
  }
  const phi = chainsOf('phi', frame.cascades.phi, members, chance);
  const oct = chainsOf('oct', frame.cascades.octave, members, chance);
  d.chains.push(...phi, ...oct);
  d.coh = phi.length ? phi[0]!.excess : 0;
  d.octv = oct.length ? oct[0]!.excess : 0;
  // Reference pitch for the grain of the skins: the mean measured step of the golden chain.
  let sum = 0;
  let n = 0;
  for (const c of phi) {
    for (let j = 1; j < c.idx.length; j++) {
      sum += Math.abs(Math.log(members[c.idx[j]!]!.f / members[c.idx[j - 1]!]!.f));
      n++;
    }
  }
  d.tanpRef = n ? (2 * (sum / n)) / Math.PI : 0;

  const stirGain = Vortex.PRM.STIR_GAIN!;
  const heatSrc = Vortex.PRM.HEAT_SRC!;
  for (let i = 0; i < N_PADDLES; i++) {
    const e = i % 4;
    const a = paddleAmplitude(frame, e, Math.floor(i / 4));
    if (a === null) continue;
    const g = paddleGate(frame, e);
    const mean = ctx.stir?.mean[i] ?? null;
    d.xi[i] = mean === null ? 0 : stirGain * g * (a - mean);
    d.heat[i] = heatSrc * g * a;
  }

  const p = d.profile;
  if (heart && fresh(heart.t, frame.t, VIZ_VORTEX.HEART_STALE_S)) {
    p.heat = heart.coherence?.score.v ?? null;
    const vagal = heart.vagal?.vagal_index.v ?? null;
    p.vagal = vagal === null ? null : Math.max(0, Math.min(1, vagal / 100));
    p.breath = heart.respiration?.phase.v ?? heart.breath_phase.v ?? null;
    p.rsa = p.breath === null ? 0 : Math.max(0, heart.rsa_bpm?.v ?? 0);
    for (const c of heart.coupling) {
      if (!c.suspect_artifact) p.coupling = Math.max(p.coupling, couplingTerm(c.value.v, c.chance.v, c.p.v));
    }
  }
  // The coupling service adds the one brain and heart relation the heart frame does not carry
  // on a 0..1 scale: alpha locked to the phase of the heartbeat.
  if (coupling && fresh(coupling.t, frame.t, VIZ_VORTEX.COUPLING_STALE_S)) {
    const r = coupling.relations.cardiac;
    if (r.value !== null && r.value >= 0 && r.value <= 1) p.coupling = Math.max(p.coupling, couplingTerm(r.value, r.chance, r.p));
  }
  const depth = ctx.depth ?? null;
  if (depth && fresh(depth.t, frame.t, VIZ_VORTEX.DEPTH_STALE_S)) {
    let s = 0;
    let k = 0;
    for (const pair of depth.sync) {
      if (pair.wpli.v !== null) {
        s += pair.wpli.v;
        k++;
      }
    }
    p.lock = k ? Math.max(0, Math.min(1, s / k)) : 0;
  }
  return d;
}

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

/**
 * The declared ramp: a straight line from drive `a` to drive `b`, `u` in 0..1, ending exactly on `b`.
 * Members are matched by track id. A member only in `b` rises from zero height; one only in `a`
 * falls to zero height and is gone at u = 1. Chains follow the target's membership with the excess
 * ramped; a chain that has ended keeps its members while its excess falls to zero.
 */
export function rampDrive(a: VortexDrive, b: VortexDrive, u: number): VortexDrive {
  if (u >= 1) return b;
  if (u <= 0) return a;
  const am = a.members as DriveMember[];
  const bm = b.members as DriveMember[];
  const members: DriveMember[] = [];
  for (const m of bm) {
    const from = am.find((x) => x.id === m.id);
    members.push({ id: m.id, f: from ? lerp(from.f, m.f, u) : m.f, h: lerp(from ? from.h : 0, m.h, u) });
  }
  for (const m of am) {
    if (!bm.some((x) => x.id === m.id)) members.push({ id: m.id, f: m.f, h: lerp(m.h, 0, u) });
  }
  const at = (src: DriveMember[], idx: number[]) =>
    idx.map((i) => members.findIndex((m) => m.id === src[i]!.id)).filter((i) => i >= 0);
  const chains: VortexChain[] = [];
  for (const kind of ['phi', 'oct'] as const) {
    const ac = a.chains.filter((c) => c.kind === kind);
    const bc = b.chains.filter((c) => c.kind === kind);
    if (bc.length) {
      const e0 = ac.reduce((mx, c) => Math.max(mx, c.excess), 0);
      for (const c of bc) chains.push({ kind, idx: at(bm, c.idx), excess: lerp(e0, c.excess, u) });
    } else {
      for (const c of ac) chains.push({ kind, idx: at(am, c.idx), excess: lerp(c.excess, 0, u) });
    }
  }
  const pa = a.profile;
  const pb = b.profile;
  const nullable = (x: number | null, y: number | null) => (x === null && y === null ? null : lerp(x ?? 0, y ?? 0, u));
  return {
    members,
    chains,
    xi: b.xi.map((y, i) => lerp(a.xi[i] ?? 0, y, u)),
    heat: b.heat.map((y, i) => lerp(a.heat[i] ?? 0, y, u)),
    coh: lerp(a.coh, b.coh, u),
    octv: lerp(a.octv, b.octv, u),
    // A pitch is not a strength: it is taken from whichever side has one, and ramped when both do.
    tanpRef: a.tanpRef > 0 && b.tanpRef > 0 ? lerp(a.tanpRef, b.tanpRef, u) : b.tanpRef > 0 ? b.tanpRef : a.tanpRef,
    profile: {
      members,
      chains,
      heat: nullable(pa.heat, pb.heat),
      vagal: nullable(pa.vagal, pb.vagal),
      // The phase is the newest measured one. When breathing stops being measured the last phase
      // stays only while its depth (rsa) ramps to zero.
      breath: pb.breath ?? pa.breath,
      rsa: lerp(pa.rsa, pb.rsa, u),
      coupling: lerp(pa.coupling, pb.coupling, u),
      lock: lerp(pa.lock, pb.lock, u),
      beatAge: null,
    },
  };
}
