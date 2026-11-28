/**
 * Synthetic nights for tests: a planted stage sequence becomes a stream of engine frames whose
 * spectra, artifact flags, muscle level, heart rate, stillness and position follow textbook
 * stage signatures. Deterministic (seeded PRNG). Not a model of a real Muse night: it checks that
 * the method does what it says on signals that carry what it looks for.
 */
import type { ArtifactKind, BandName, BandSummary, ChannelQuality, FastFrame, Frame, HeartFrame, Measured, SiteSpectrum, SlowFrame } from '../../engine/frames';
import type { PositionLabel, SleepStage } from '../types';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const M = (v: number | null): Measured => ({ v, why: v === null ? 'not_available' : 'ok' });
const NULL_BAND: BandSummary = { above_bg_db: M(null), power: M(null) };
const NULL_BANDS: Record<BandName, BandSummary> = { delta: NULL_BAND, theta: NULL_BAND, alpha: NULL_BAND, beta: NULL_BAND, gamma: NULL_BAND };

export interface StageProfile {
  /** Background amplitude and exponent. */
  amp: number;
  chi: number;
  /** Gaussian bumps over the background: [centre Hz, sd Hz, gain (multiple of background at centre)]. */
  bumps: [number, number, number][];
  /** Extra gain over 0.5-2 Hz (slow waves), multiple of background. */
  sw: number;
  /** Per-frame probabilities. */
  spindle: number;
  eye: number;
  blink: number;
  motion: number;
  muscle: number;
  /** K-complex-like transients per epoch. */
  kc: number;
  emg: number;
  hr: number;
  still: number;
}

export const PROFILES: Record<SleepStage, StageProfile> = {
  wake: { amp: 20, chi: 1.3, bumps: [[10, 1, 5], [20, 3, 0.6]], sw: 0, spindle: 0, eye: 0.03, blink: 0.12, motion: 0.12, muscle: 0.1, kc: 0, emg: 9, hr: 64, still: 0.4 },
  light: { amp: 20, chi: 1.3, bumps: [[6, 1.5, 1.2], [9.5, 1, 0.5]], sw: 1.8, spindle: 0.35, eye: 0.01, blink: 0, motion: 0, muscle: 0, kc: 2, emg: 4, hr: 57, still: 1 },
  deep: { amp: 20, chi: 1.3, bumps: [[6, 1.5, 0.8]], sw: 18, spindle: 0.05, eye: 0, blink: 0, motion: 0, muscle: 0, kc: 0, emg: 3, hr: 52, still: 1 },
  rem: { amp: 16, chi: 1.3, bumps: [[6, 1.2, 1.5]], sw: 0.1, spindle: 0, eye: 0.3, blink: 0, motion: 0, muscle: 0, kc: 0, emg: 1, hr: 59, still: 0.95 },
};

export interface SynthOptions {
  seed?: number;
  /** Slow frames per second (the engine gives 4; tests use 1 for speed). */
  slowHz?: number;
  heartHz?: number;
  fastHz?: number;
  tStart?: number;
  /** Include the body and position blocks (package A). */
  body?: boolean;
  /** Positions by epoch index (cycled through runs), default back/left/right. */
  positions?: PositionLabel[];
  /** Epoch indices with no usable EEG (bad contact). */
  badEpochs?: Set<number>;
  /** Drop heart frames entirely. */
  noHeart?: boolean;
  /** 0..1: blend every stage's signature toward the mean of all stages, and add epoch drift and spectral noise. */
  blur?: number;
  /** Overall EEG level shift, dB (a different person or fit). */
  levelDb?: number;
}

/** Stage profile blended toward the average of all stages by `b` (0 = textbook, 1 = no difference). */
export function blurred(stage: SleepStage, b: number): StageProfile {
  const p = PROFILES[stage];
  if (!b) return p;
  const all = Object.values(PROFILES);
  const avg = (k: keyof StageProfile) => all.reduce((a, x) => a + (x[k] as number), 0) / all.length;
  const mix = (k: keyof StageProfile) => (p[k] as number) + b * (avg(k) - (p[k] as number));
  return {
    amp: mix('amp'), chi: p.chi, sw: mix('sw'), spindle: mix('spindle'), eye: mix('eye'), blink: mix('blink'), motion: mix('motion'), muscle: mix('muscle'),
    kc: Math.round(mix('kc')), emg: mix('emg'), hr: mix('hr'), still: mix('still'),
    bumps: p.bumps.map(([c, sd, g]) => [c, sd, g * (1 - 0.5 * b)] as [number, number, number]),
  };
}

const F0 = 0.5, DF = 0.25, NB = 179; // 0.5 .. 45 Hz

function spectrum(site: string, p: StageProfile, rnd: () => number, spindle: boolean, kcBoost: number, noiseDb = 1.5, level = 1): SiteSpectrum {
  const psd: number[] = [], flat: number[] = [];
  for (let k = 0; k < NB; k++) {
    const f = F0 + k * DF;
    const bg = (level * p.amp) / f ** p.chi;
    let g = 1;
    for (const [c, sd, gain] of p.bumps) g += gain * Math.exp(-0.5 * ((f - c) / sd) ** 2);
    if (f < 2) g += p.sw * (1 + kcBoost);
    if (spindle) g += 2.5 * Math.exp(-0.5 * ((f - 13.5) / 0.8) ** 2);
    const noise = 10 ** (((rnd() - 0.5) * noiseDb) / 10);
    const v = bg * g * noise;
    psd.push(v);
    flat.push(v / bg);
  }
  return { site, why: 'ok', f0: F0, df: DF, psd, flat, bg_exponent: M(p.chi), bg_offset: M(Math.log10(p.amp)), k: 7, bands: NULL_BANDS };
}

function nullSpectrum(site: string): SiteSpectrum {
  return { site, why: 'bad_contact', f0: F0, df: DF, psd: [], flat: [], bg_exponent: M(null), bg_offset: M(null), k: 7, bands: NULL_BANDS };
}

/** Expand runs like [['wake', 20], ['light', 30]] (epochs) to one stage per epoch. */
export function expand(runs: [SleepStage, number][]): SleepStage[] {
  const out: SleepStage[] = [];
  for (const [s, n] of runs) for (let i = 0; i < n; i++) out.push(s);
  return out;
}

/** A typical planted night: wake, then four NREM-REM cycles with deep early and REM late, brief arousals. */
export function typicalNight(): SleepStage[] {
  return expand([
    ['wake', 24], ['light', 16], ['deep', 40], ['light', 16], ['rem', 12], // cycle 1 (~3.3 h total night below)
    ['light', 30], ['deep', 30], ['light', 14], ['wake', 3], ['light', 6], ['rem', 24],
    ['light', 40], ['deep', 12], ['light', 16], ['rem', 34],
    ['light', 36], ['wake', 4], ['light', 14], ['rem', 40], ['light', 10], ['wake', 12],
  ]);
}

export function synthFrames(stages: SleepStage[], opt: SynthOptions = {}): Frame[] {
  const rnd = mulberry32(opt.seed ?? 1);
  const slowHz = opt.slowHz ?? 1;
  const heartHz = opt.heartHz ?? 1;
  const fastHz = opt.fastHz ?? 0;
  const t0 = opt.tStart ?? 0;
  const positions = opt.positions ?? ['back', 'left', 'right'];
  const frames: Frame[] = [];
  const b = opt.blur ?? 0;
  const noiseDb = 1.5 + 4 * b;
  stages.forEach((stage, ep) => {
    const p = blurred(stage, b);
    // Slow drift of the whole EEG level from epoch to epoch (fit shifts, sweat), up to +-3 dB at blur 1.
    const level = 10 ** (((opt.levelDb ?? 0) + (rnd() - 0.5) * 6 * b) / 10);
    const eT = t0 + ep * 30;
    // K-complex times in this epoch.
    const kcTimes = Array.from({ length: p.kc }, (_, j) => eT + 4 + j * (22 / Math.max(1, p.kc)) + rnd() * 3);
    const bad = opt.badEpochs?.has(ep) ?? false;
    const nS = Math.round(30 * slowHz);
    for (let j = 0; j < nS; j++) {
      const t = eT + (j + 0.5) / slowHz;
      const spindle = rnd() < p.spindle;
      const kcBoost = kcTimes.some((k) => t >= k && t < k + 3) ? 4 : 0;
      const art = (prob: number, kind: ArtifactKind, acc: ArtifactKind[]) => {
        if (rnd() < prob) acc.push(kind);
      };
      const frontalArt: ArtifactKind[] = [];
      art(p.eye, 'eye_movement', frontalArt);
      art(p.blink, 'blink', frontalArt);
      const allArt: ArtifactKind[] = [];
      art(p.motion, 'motion', allArt);
      art(p.muscle, 'muscle', allArt);
      const emg = p.emg + (rnd() - 0.5) * 2;
      const quality: ChannelQuality[] = ['TP9', 'AF7', 'AF8', 'TP10'].map((name) => ({
        name, usable: !bad, why: bad ? 'bad_contact' : 'ok', mains_uv: 1, sd_uv: 20, railed: 0, emg_db: bad ? null : emg,
        clean_fraction: bad ? 0 : 0.9, artifacts: bad ? [] : [...(name.startsWith('AF') ? frontalArt : []), ...allArt],
      }));
      const sf: SlowFrame = {
        kind: 'slow', schema: 1, t, window_s: 8, quality,
        spectra: bad ? [nullSpectrum('frontal'), nullSpectrum('temporal')] : [spectrum('frontal', p, rnd, spindle, kcBoost, noiseDb, level), spectrum('temporal', p, rnd, spindle, kcBoost, noiseDb, level)],
        tracks: [], dominant: null, pairs: [],
        cascades: null as unknown as SlowFrame['cascades'],
        states: null as unknown as SlowFrame['states'],
        hemispheres: [], front_back: [], mains_hz: 50, iaf_hz: null,
        band_edges: { delta: [1, 4], theta: [4, 8], alpha: [8, 13], beta: [13, 30], gamma: [30, 45] },
      };
      frames.push(sf);
    }
    if (fastHz) {
      for (let j = 0; j < 30 * fastHz; j++) {
        const ff: FastFrame = { kind: 'fast', schema: 1, t: eT + (j + 0.25) / fastHz, tracks: [], artifact: rnd() < p.motion + p.blink };
        frames.push(ff);
      }
    }
    if (!opt.noHeart) {
      const pos = positions[Math.floor(ep / 40) % positions.length];
      for (let j = 0; j < 30 * heartHz; j++) {
        const t = eT + (j + 0.75) / heartHz;
        const still = rnd() < p.still;
        const h: Omit<HeartFrame, 'body' | 'position'> & { body?: unknown; position?: unknown } = {
          kind: 'heart', schema: 1, t, source: 'headset_ppg', beats: [],
          hr_bpm: M(p.hr + (rnd() - 0.5) * 3), rmssd_ms: M(40), sdnn_ms: M(50), lf_power: M(null), hf_power: M(null), resonance_hz: M(null), resonance_strength: M(null),
          breath_bpm: M(null), breath_phase: M(null), pacer_adherence: M(null), corrected_fraction: 0,
          high_hrv: { active: false, for_s: 0, stat: M(null), enter_at: null, exit_at: null }, coupling: [],
        };
        if (opt.body !== false) {
          h.body = { movement: { v: still ? 0.01 : 0.3, why: 'ok' }, still };
          h.position = { label: stage === 'wake' && !still ? 'upright' : pos };
        }
        frames.push(h as unknown as HeartFrame);
      }
    }
  });
  frames.sort((a, b) => a.t - b.t);
  return frames;
}
