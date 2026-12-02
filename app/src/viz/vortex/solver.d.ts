/**
 * Types for solver.js (generated from docs/design/vortex-lab/vortex.js by `pnpm sync-vortex`).
 * Hand-written. When the lab file's API changes, change this file with it.
 */

/** One look. Ids 1 to 12 are offered to the user; 99 is the lab's debug view. */
export interface VortexTake {
  id: number;
  key: string;
  name: string;
  /** Material: 0 nested materials, 1 to 8 one material at every scale, 9 raw tracers. */
  style: number;
  /** Projection: 0 plan, 1 mandala, 2 orbit, 3 funnel, 4 raw grid. Only 0 and 2 zoom. */
  view: number;
  line: string;
}

/** A confirmed rhythm. The solver reads `f` and `h`; `id` is carried for the host (engine track id). */
export interface VortexMember {
  /** Frequency, Hz. */
  f: number;
  /** Height above the fitted background, dB. */
  h: number;
  id?: number;
}

export interface VortexChain {
  kind: 'phi' | 'oct';
  /** Indices into `members`, lowest frequency first. */
  idx: number[];
  /** Alignment beyond chance, 0..1. */
  excess: number;
}

/** What `buildProfiles` reads: the mean flow, the heart and the layer lock. */
export interface VortexProfileInput {
  members: VortexMember[];
  chains: VortexChain[];
  /** Heart coherence score, or null when not measured. */
  heat: number | null;
  /** Vagal index 0..1, or null. */
  vagal: number | null;
  /** Breath phase, radians, or null. */
  breath: number | null;
  /** Size of the breathing wave in the heart rate, beats per minute. */
  rsa: number;
  /** Brain and heart coupling beyond its surrogate, 0..1. */
  coupling: number;
  /** Quadrature lock q, 0..1. */
  lock: number;
  /** Seconds since the last heartbeat, or null. */
  beatAge: number | null;
}

export interface VortexDrive {
  members: VortexMember[];
  chains: VortexChain[];
  /** Signed stirring per paddle, index = band * 4 + electrode. Already times gain and quality. */
  xi: number[];
  /** Unorganised amplitude per paddle, same indexing. Already times gain and quality. */
  heat: number[];
  /** Golden ratio alignment beyond chance, 0..1 (shading). */
  coh: number;
  /** Octave alignment beyond chance, 0..1 (shading). */
  octv: number;
  /** tan of the reference pitch, 2 ln(R) / pi. 0 or less: the solver's default. */
  tanpRef: number;
  profile: VortexProfileInput;
}

export interface VortexProfiles {
  pa: Float32Array;
  pb: Float32Array;
  src: { rho: number; ang: number; n: number; str: number }[];
  /** rho of each member's ring, inside (fast) to outside (slow). */
  rings: number[];
  /** Skin of the annulus inside each ring: 0 atom, 1 whirlpool, 2 hurricane, 3 galaxy. */
  skins: number[];
  inner: number;
}

export interface VortexInstance {
  take: VortexTake;
  setTake(take: VortexTake): void;
  simType: 'float' | 'half float';
  /** Radius of the vortex circle in canvas pixels. Unset: half the smaller canvas side. */
  radius?: number;
  unit(): number;
  profiles(): VortexProfiles | null;
  /** Advance the fluid by `ds` seconds of session time under `drive`. */
  step(drive: VortexDrive, ds: number): void;
  /** Draw the current state. `viewRho` is the rho at the edge of the vortex circle. `pal`: the look's colours, sRGB 0..1. */
  draw(viewRho: number, off?: [number, number], pal?: { space?: number[]; sea?: number[]; accent?: number[]; gold?: number[]; paper?: number[]; ink?: number[] }): void;
  read(which: 'state' | 'dye'): Float32Array;
  /** Return the fluid to rest without rebuilding anything. */
  reset(): void;
  destroy(): void;
}

export interface VortexApi {
  TAKES: VortexTake[];
  create(canvas: HTMLCanvasElement, take: VortexTake): VortexInstance;
  sampleDrive(p: { rungs: number; phi: number; oct: number; heart: number | null }, time: number): VortexDrive;
  buildProfiles(profile: VortexProfileInput): VortexProfiles;
  rhoOf(f: number): number;
  PHI: number;
  /** The solver's own constants (docs/spec/vortex-physics.md section 15). Read, never copied. */
  PRM: Readonly<Record<string, number>>;
  GAMMA: number;
  SIM: { W: number; H: number; SPAN: number; STEP_HZ: number };
}

export const Vortex: VortexApi;
