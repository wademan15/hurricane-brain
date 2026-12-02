/**
 * The shared bus for every app sound outside the main feedback engine: cues, the coupling chord
 * and night sounds. One audio context, so they all obey the same master volume and the same
 * absolute ceiling as the main engine (AudioSettings.masterDb and ceilingDb), and share one
 * soft space.
 *
 *   dry input  ──────────────┐
 *   space send ─ room (IR) ──┴─ master gain ─ ceiling limiter ─ output
 *
 * The room is a deterministic stereo impulse response (seeded noise under a smooth decay and a
 * gentle low-pass), so the same sound always lands in the same space (rule 4).
 */

import { Rng } from './dsp';

export const SIDE_BUS_PARAMS = {
  /** Room length and decay to -60 dB, s. */
  roomS: 2.4,
  roomRt60S: 1.9,
  /** Room darkness: one-pole low-pass corner on the impulse response, Hz. */
  roomLowpassHz: 2600,
  /** Pre-delay before the room answers, s. */
  preDelayS: 0.018,
  /** Limiter sits this far under the ceiling, dB, so the soft knee lands at it. */
  limiterHeadroomDb: 2,
  /** Master changes glide with this time constant, s. */
  masterTauS: 0.25,
  seed: 20261201,
} as const;

const dbToAmp = (db: number) => 10 ** (db / 20);

/** The room's stereo impulse response. Pure and deterministic. */
export function roomImpulse(sr: number): [Float32Array, Float32Array] {
  const P = SIDE_BUS_PARAMS;
  const n = Math.round(P.roomS * sr);
  const pre = Math.round(P.preDelayS * sr);
  const k = Math.log(1000) / P.roomRt60S;
  const a = Math.exp((-2 * Math.PI * P.roomLowpassHz) / sr);
  const out: [Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n)];
  for (let c = 0; c < 2; c++) {
    const rng = new Rng(P.seed + c);
    let lp = 0;
    let energy = 0;
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / sr;
      lp = (1 - a) * rng.white() + a * lp;
      // Soft 30 ms swell so the room never clicks in, then the exponential decay.
      const swell = Math.min(1, t / 0.03);
      const fade = i > n - sr * 0.2 ? (n - i) / (sr * 0.2) : 1;
      const v = lp * Math.exp(-k * t) * swell * fade;
      out[c][i] = v;
      energy += v * v;
    }
    const g = energy > 0 ? 1 / Math.sqrt(energy) : 0;
    for (let i = 0; i < n; i++) out[c][i] *= g * 0.5;
  }
  return out;
}

export interface SideBus {
  ctx: AudioContext;
  /** Straight to the master. */
  input: GainNode;
  /** Into the shared room (its output joins the master). */
  space: GainNode;
}

let bus: SideBus | null = null;
let levels = { masterDb: 0, ceilingDb: -6 };
let master: GainNode | null = null;
let limiter: DynamicsCompressorNode | null = null;

function apply(): void {
  if (!bus || !master || !limiter) return;
  const t = bus.ctx.currentTime;
  master.gain.setTargetAtTime(dbToAmp(levels.masterDb), t, SIDE_BUS_PARAMS.masterTauS);
  limiter.threshold.setValueAtTime(levels.ceilingDb - SIDE_BUS_PARAMS.limiterHeadroomDb, t);
}

/** The shared bus, created on first use. Null where the browser has no Web Audio. */
export function sideBus(): SideBus | null {
  if (bus) return bus;
  const C = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
  if (!C) return null;
  const ctx = new C({ latencyHint: 'playback' });
  const input = ctx.createGain();
  const space = ctx.createGain();
  const room = ctx.createConvolver();
  room.normalize = false;
  const [l, r] = roomImpulse(ctx.sampleRate);
  const ir = ctx.createBuffer(2, l.length, ctx.sampleRate);
  ir.copyToChannel(l as Float32Array<ArrayBuffer>, 0);
  ir.copyToChannel(r as Float32Array<ArrayBuffer>, 1);
  room.buffer = ir;
  master = ctx.createGain();
  master.gain.value = dbToAmp(levels.masterDb);
  limiter = ctx.createDynamicsCompressor();
  limiter.knee.value = 4;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.005;
  limiter.release.value = 0.3;
  input.connect(master);
  space.connect(room).connect(master);
  master.connect(limiter).connect(ctx.destination);
  bus = { ctx, input, space };
  apply();
  return bus;
}

/** Follow the person's master volume and ceiling (the same settings the main engine uses). */
export function setSideBusLevels(masterDb: number, ceilingDb: number): void {
  levels = { masterDb, ceilingDb };
  apply();
}

/** Resume the shared context after a user gesture. */
export async function resumeSideBus(): Promise<SideBus | null> {
  const b = sideBus();
  if (b && b.ctx.state === 'suspended') await b.ctx.resume().catch(() => undefined);
  return b;
}
