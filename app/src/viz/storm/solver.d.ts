/**
 * Types for solver.js (generated from docs/design/vortex-lab/storm/ by `pnpm sync-storm`).
 * Hand-written. When the lab files' API changes, change this file with it.
 */

/** The model's constants (lab file storm.js and storm2d.js DEFAULTS). SI units. */
export type StormParams = Record<string, number> & { n: number; dx: number; dt: number };

/** The model's state on the processor: one Float64Array per field, n * n cells. */
export interface StormState {
  P: StormParams;
  t: number;
  ub: Float64Array; vb: Float64Array; u1: Float64Array; v1: Float64Array; u2: Float64Array; v2: Float64Array;
  h1: Float64Array; h2: Float64Array; thB: Float64Array; Q: Float64Array; w: Float64Array; sst: Float64Array;
}

/**
 * What the storm is given for one step. Every field is optional; a missing field is the model's own
 * constant. Any constant of the model may be given by name (f, thE1, thE2, mld, ce, cd, mu, nu, nuB,
 * tauRad, rSeed).
 */
export interface StormDrive {
  /** Saturation value at the sea surface, K: the fuel. */
  sea?: number;
  /** 0..1: push toward the weak seed swirl, only where the wind is below it. */
  seed?: number;
  /** Boundary-layer air warmed (a > 0) or cooled at `a` K/s around (x, y) metres from the centre. At most 16. */
  patches?: { x: number; y: number; a: number }[];
  /** Wind of the upper layer's surroundings relative to the lower, m/s. */
  shear?: [number, number];
  /** The storm's travel over the sea, m/s. */
  steer?: [number, number];
  [constant: string]: number | [number, number] | { x: number; y: number; a: number }[] | undefined;
}

/** What a forecaster would read off the storm. */
export interface StormDiagnosis {
  hours: number;
  /** Strongest wind in the lowest kilometre, m/s. */
  vmax: number;
  /** Strongest rising air, m/s. */
  wmax: number;
  /** Pressure fall at the centre, hPa (negative). */
  dp: number;
  /** Grid cell of lowest pressure. */
  cx: number;
  cy: number;
  /** Distance from the centre to the strongest wind, km. */
  rmw: number;
}

export interface StormDrawOptions {
  /** Share of the model's width shown across the circle of `radius` pixels. */
  view?: number;
  radius?: number;
  off?: [number, number];
  sea?: number[];
  cloud?: number[];
  sheen?: number[];
}

export interface StormGpu {
  P: StormParams;
  /** One step. The drive is uploaded when it is a different object from last time: pass a new one for new values. */
  step(drive?: StormDrive | number): void;
  draw(o?: StormDrawOptions): void;
  /** Read every field back at once. Waits for the graphics card: for checks only. */
  read(): StormState;
  /** Ask for every field without waiting; `pollRead` gives it once it has arrived, else null. Its arrays are reused. */
  requestRead(): void;
  pollRead(): StormState | null;
  /** Back to the state it was made with, without compiling anything again. */
  reset(): void;
  destroy(): void;
  time(): number;
}

export interface StormApi {
  DEFAULTS: StormParams;
  /** `rest: true` starts with still air and flat layers. */
  create(opts?: Record<string, number | boolean | undefined>): StormState;
  /** One step on the processor (the reference the graphics-card version is checked against). */
  stepCpu(S: StormState, drive?: StormDrive | number): void;
  diagnose(S: StormState): StormDiagnosis;
  /** Throws when the device has no float render targets. */
  gpu(gl: WebGL2RenderingContext, S: StormState): StormGpu;
}

export const Storm: StormApi;
