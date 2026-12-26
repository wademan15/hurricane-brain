/**
 * The state a training session targets, and whether it is held, from the engine's own frames.
 *
 * One procedure for every target, the same one the state sounds use (audio/bindings.ts and
 * audio/library/player.ts), so the time shown as "held" is the time the state's sound played:
 *  - a brain rhythm (delta, theta, alpha, beta, gamma): power above background at the sound's
 *    site, counted only while that site has a confirmed (or fading) peak in the band (rule 2);
 *    a delta peak the engine marks low confidence does not count. Strength = dB above background
 *    over the sound's warmth range, 0..1.
 *  - golden ratio, octave and harmony (both at once): the engine's own state, holding or not.
 *    These already carry their chance comparison (rule 3); nothing is recomputed here.
 * Held from LIBRARY_PARAMS.onAt, released below offAt, exactly as the sound does.
 *
 * Measured or null: with no slow frame, or no spectrum at the site, the strength is null and the
 * clock does not run. Deterministic: the tracker only sums frame-time gaps, so a replay gives the
 * same totals.
 */
import type { CascadeFrame, HeartFrame, LinkFrame, SlowFrame, Track } from '../../engine/frames';
import { bloodStrength, flowStrength, linkStrength, syncStrength } from '../../audio/bio-states';
import { LIBRARY_PARAMS } from '../../audio/library/catalog';
import { BIO_STATE_KEYS, type BioStateKey, type SoundStateKey } from '../../audio/settings';
import { alignedStatus, bothStatus } from '../stateStatus';
import { bloodApproach, flowApproach, linkApproach, slowApproach, syncApproach, type Approach } from './approach';

/** Provisional numbers (rule 9; mirrored in spec section 14). */
export const TARGET_PARAMS = {
  /** Site whose spectrum is read: the state sounds' default bed site. */
  site: 'temporal',
  /** dB above background that counts as full strength: the state sounds' default warmth range. */
  rangeDb: 6,
  /** A gap between slow frames longer than this is not counted as held time (a dropout), seconds. */
  maxGapS: 2,
} as const;

const COMPOSITE: Record<string, readonly string[]> = { temporal: ['TP9', 'TP10', 'temporal'], frontal: ['AF7', 'AF8', 'Fpz', 'frontal'] };
export const siteOk = (want: string, got: string) => want === got || (COMPOSITE[want] ?? []).includes(got);

type Band = 'delta' | 'theta' | 'alpha' | 'beta' | 'gamma';
const BANDS: readonly string[] = ['delta', 'theta', 'alpha', 'beta', 'gamma'];

/** Measured strength of the target, 0..1, or null when it cannot be measured right now. */
export function targetStrength(slow: SlowFrame | null | undefined, target: SoundStateKey, p: { site: string; rangeDb: number } = TARGET_PARAMS): number | null {
  if (!slow) return null;
  if (target === 'phi') return alignedStatus(slow.states.phi) === 'holding' ? 1 : 0;
  if (target === 'octave') return alignedStatus(slow.states.octave) === 'holding' ? 1 : 0;
  if (target === 'both') return bothStatus(slow.states) === 'holding' ? 1 : 0;
  if (!BANDS.includes(target)) return null;
  const band = target as Band;
  const spec = slow.spectra.find((x) => x.site === p.site);
  const m = spec?.bands?.[band]?.above_bg_db;
  const db = m && m.v !== null && m.v !== undefined && Number.isFinite(m.v) ? m.v : null;
  if (db === null) return null;
  const track = slow.tracks.find((t: Track) => t.band === band && t.low_confidence !== true && (t.state === 'confirmed' || t.state === 'fading') && siteOk(p.site, t.site));
  if (!track) return 0;
  return Math.min(1, Math.max(0, db / p.rangeDb));
}

export interface TargetSummary {
  state: SoundStateKey;
  /** Seconds the target was held. */
  heldS: number;
  /** Longest unbroken hold, seconds. */
  longestS: number;
  /** Seconds in which the target could be measured at all. */
  measuredS: number;
}

const isBioTarget = (k: SoundStateKey): k is BioStateKey => (BIO_STATE_KEYS as readonly string[]).includes(k);

/** Sums held time from engine frames, in frame order. */
export class TargetTracker {
  private held = false;
  private lastT: number | null = null;
  private run = 0;
  heldS = 0;
  longestS = 0;
  measuredS = 0;
  /** Strength at the last frame (null when not measured). */
  strength: number | null = null;
  /** How close, and what is missing, at the last frame (approach.ts). */
  approach: Approach | null = null;

  readonly target: SoundStateKey;
  private readonly startT: number;
  constructor(target: SoundStateKey, startT: number) {
    this.target = target;
    this.startT = startT;
  }

  private step(t: number, v: number | null): void {
    if (t < this.startT) return;
    const dt = this.lastT === null ? 0 : t - this.lastT;
    const counted = dt > 0 && dt <= TARGET_PARAMS.maxGapS;
    if (counted && this.strength !== null) this.measuredS += dt;
    if (counted && this.held) {
      this.heldS += dt;
      this.run += dt;
      if (this.run > this.longestS) this.longestS = this.run;
    }
    this.lastT = t;
    this.strength = v;
    const was = this.held;
    this.held = v !== null && (was ? v >= LIBRARY_PARAMS.offAt : v >= LIBRARY_PARAMS.onAt);
    if (!this.held) this.run = 0;
  }

  push(f: SlowFrame): void {
    if (isBioTarget(this.target)) return;
    this.step(f.t, targetStrength(f, this.target));
    this.approach = slowApproach(f, this.target);
  }

  pushCascade(c: CascadeFrame): void {
    if (this.target === 'flow') { this.step(c.t, flowStrength(c)); this.approach = flowApproach(c); }
    else if (this.target === 'sync') { this.step(c.t, syncStrength(c)); this.approach = syncApproach(c); }
  }

  pushLink(l: LinkFrame): void {
    if (this.target !== 'link') return;
    this.step(l.t, linkStrength(l));
    this.approach = linkApproach(l);
  }

  pushHeart(h: HeartFrame): void {
    if (this.target !== 'blood') return;
    this.step(h.t, bloodStrength(h));
    this.approach = bloodApproach(h);
  }

  get holding(): boolean {
    return this.held;
  }

  summary(): TargetSummary {
    return { state: this.target, heldS: this.heldS, longestS: this.longestS, measuredS: this.measuredS };
  }
}
