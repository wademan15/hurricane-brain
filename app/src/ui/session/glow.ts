/**
 * Pure, deterministic state for the optional Quiet glow view in Flow sessions.
 * Brightness follows the runner's reward level; gentle breathing scale follows measured
 * respiration phase and rate, settling to still when breath is not measured.
 */

import type { HeartFrame } from '../../engine/frames';

export const GLOW = {
  /** Resting brightness when reward is 0 or not measured. */
  floor: 0.14,
  /** Smoothing time constant for brightness, seconds. */
  levelTauS: 2,
  /** Peak fractional scale excursion driven by measured breathing. */
  breathDepth: 0.12,
  /** Smoothing time constant for the breath wave, seconds. */
  breathTauS: 1,
  /** Share of the gap to each new measured phase taken up at once, so the glow does not jump. */
  phaseGain: 0.3,
  /** Maximum advanced time since the last heart frame before breath scaling settles to still, seconds. */
  heartFreshS: 3,
  /** Largest time step accepted in one advance call, seconds. */
  maxStepS: 0.25,
} as const;

function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export class GlowState {
  private reward = 0;
  private _light: number = GLOW.floor;
  private breathPhase: number | null = null;
  private breathRate: number | null = null;
  private heartAgeS = Infinity;
  private wave = 0;

  get light(): number {
    return this._light;
  }

  get scale(): number {
    return 1 + GLOW.breathDepth * this.wave;
  }

  setReward(level: number | null): void {
    this.reward = clamp01(level ?? 0);
  }

  pushHeart(f: HeartFrame): void {
    const phase = f.respiration?.phase.v ?? f.breath_phase.v;
    const rate = f.respiration?.bpm.v ?? f.breath_bpm.v;
    if (typeof phase === 'number' && Number.isFinite(phase)) {
      const gap = this.breathPhase === null ? 0 : phase - this.breathPhase;
      const wrapped = Math.atan2(Math.sin(gap), Math.cos(gap));
      this.breathPhase = this.breathPhase === null || this.heartAgeS > GLOW.heartFreshS ? phase : this.breathPhase + GLOW.phaseGain * wrapped;
      this.breathRate = typeof rate === 'number' && Number.isFinite(rate) ? rate : null;
      this.heartAgeS = 0;
    } else {
      this.breathPhase = null;
      this.breathRate = null;
      this.heartAgeS = Infinity;
    }
  }

  advance(dtS: number): void {
    const dt = Number.isFinite(dtS) ? Math.max(0, Math.min(GLOW.maxStepS, dtS)) : 0;
    if (dt === 0) return;
    const targetLight = GLOW.floor + (1 - GLOW.floor) * this.reward;
    this._light += (targetLight - this._light) * (1 - Math.exp(-dt / GLOW.levelTauS));

    this.heartAgeS += dt;
    let waveTarget = 0;
    if (this.breathPhase !== null && this.breathRate !== null && this.heartAgeS <= GLOW.heartFreshS) {
      this.breathPhase += (2 * Math.PI * this.breathRate * dt) / 60;
      waveTarget = Math.cos(this.breathPhase);
    }
    this.wave += (waveTarget - this.wave) * (1 - Math.exp(-dt / GLOW.breathTauS));
  }
}
