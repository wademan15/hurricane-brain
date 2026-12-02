/**
 * Heart-brain coupling, live: every coupling relationship the Muse can measure on its own,
 * each with its value, the chance level from the same procedure, and an on/off state with a
 * dwell so it never flickers.
 *
 *  cascade      golden ratio and octave steps between the heart's rhythms (heartbeat, breathing,
 *               slow heart wave) and the brain's confirmed peaks, as one cascade (heartBrainRatios)
 *  hrv_alpha    the engine's correlation of heart variability with ear-sensor alpha, against
 *               time-shifted surrogates
 *  phase_lock   the engine's heart-brain phase locking, where it reports one
 *  cardiac      alpha strength locked to the phase of the heartbeat cycle (cardiacPhase.ts)
 *  hep          the heartbeat-evoked response in the ear-sensor EEG (heart-training/hep.ts)
 *  breath_heart heart rhythm coherence: the heartbeat riding the breath
 */

import type { Frame, HeartFrame, SlowFrame } from '../engine/frames';
import { heartbeatEvoked } from '../heart-training/hep';
import { HEART_TRAINING_PARAMS } from '../heart-training/params';
import { ratioMap, rhythmsFrom, type RatioMap, type Rhythm } from '../heart-training/heartBrainRatios';
import { CardiacPhaseLock } from './cardiacPhase';
import { COUPLING_PARAMS as P } from './params';

export type RelationId = 'cascade_phi' | 'cascade_octave' | 'hrv_alpha' | 'phase_lock' | 'cardiac' | 'hep' | 'breath_heart';

export interface Relation {
  id: RelationId;
  value: number | null;
  chance: number | null;
  p: number | null;
  /** Conditions met now (before the dwell). */
  met: boolean;
  /** On, after the dwell. */
  active: boolean;
  activeForS: number;
}

export interface CascadeView {
  rhythms: Rhythm[];
  map: RatioMap | null;
  /** Pairs between a heart rhythm and a brain rhythm, or heart and breath, that hit a step. */
  crossPhi: number;
  crossOctave: number;
}

export interface CouplingReading {
  t: number | null;
  relations: Record<RelationId, Relation>;
  cascade: CascadeView;
  cardiacProfile: number[];
  hepWave: number[];
  /** Number of relations on. */
  activeCount: number;
  /** 0..1: share of measurable relations that are on. */
  strength: number;
}

const IDS: RelationId[] = ['cascade_phi', 'cascade_octave', 'hrv_alpha', 'phase_lock', 'cardiac', 'hep', 'breath_heart'];
const emptyRel = (id: RelationId): Relation => ({ id, value: null, chance: null, p: null, met: false, active: false, activeForS: 0 });

export function emptyReading(): CouplingReading {
  return {
    t: null, relations: Object.fromEntries(IDS.map((id) => [id, emptyRel(id)])) as Record<RelationId, Relation>,
    cascade: { rhythms: [], map: null, crossPhi: 0, crossOctave: 0 }, cardiacProfile: [], hepWave: [], activeCount: 0, strength: 0,
  };
}

interface Dwell { metSince: number | null; failedSince: number | null; enteredAt: number | null; active: boolean }

/** Dwell: on after enterS of meeting, off after exitS of failing. Pure. */
export function stepDwell(d: Dwell, met: boolean, t: number): Dwell {
  if (!d.active) {
    const metSince = met ? d.metSince ?? t : null;
    if (metSince !== null && t - metSince >= P.enterS) return { metSince, failedSince: null, enteredAt: t, active: true };
    return { ...d, metSince };
  }
  const failedSince = met ? null : d.failedSince ?? t;
  if (failedSince !== null && t - failedSince >= P.exitS) return { metSince: null, failedSince: null, enteredAt: null, active: false };
  return { ...d, failedSince };
}

const isBrain = (id: string) => id.startsWith('eeg_');

/** Cross pairs (heart or breath with brain, or heart with breath) that hit a step. */
export function crossHits(map: RatioMap): { phi: number; octave: number } {
  let phi = 0;
  let octave = 0;
  for (const p of map.pairs) {
    const cross = isBrain(p.a) !== isBrain(p.b) || (!isBrain(p.a) && !isBrain(p.b));
    if (!cross) continue;
    if (p.phi.hit) phi++;
    if (p.octave.hit) octave++;
  }
  return { phi, octave };
}

/** Confirmed, non-harmonic brain peaks of a slow frame. */
function brainPeaks(s: SlowFrame): { id: string; hz: number | null }[] {
  return s.tracks.filter((t) => t.state !== 'new' && t.harmonic_of === null && t.freq.v !== null).map((t) => ({ id: `${t.band}${t.id}`, hz: t.freq.v }));
}

export class CouplingEngine {
  private reading = emptyReading();
  private dwell = new Map<RelationId, Dwell>(IDS.map((id) => [id, { metSince: null, failedSince: null, enteredAt: null, active: false }]));
  private lock: CardiacPhaseLock;
  private heart: HeartFrame | null = null;
  private slow: SlowFrame | null = null;
  private fromPpg = true;
  // Ear-sensor EEG at full rate for the heartbeat-evoked response.
  private eegFs = 256;
  private eeg = new Float32Array(Math.ceil(P.hepWindowS * 256));
  private eegHead = 0;
  private eegFilled = 0;
  private eegEndT = 0;
  private beats: number[] = [];
  private lastHep = -Infinity;
  private hepP: number | null = null;
  private hepZ: number | null = null;
  private hepWave: number[] = [];
  private readonly seed: number;

  constructor(seed = 1) {
    this.seed = seed;
    this.lock = new CardiacPhaseLock(seed, HEART_TRAINING_PARAMS.hepPpgDelayS);
  }

  reset(): void {
    const s = this.seed;
    Object.assign(this, new CouplingEngine(s));
  }

  get(): CouplingReading {
    return this.reading;
  }

  /** Ear-sensor EEG: the mean of TP9 and TP10, µV, interleaved samples in `channels` order. */
  pushEeg(firstIndex: number, rateHz: number, channels: string[], nChannels: number, samples: Float32Array): void {
    const a = channels.indexOf('TP9');
    const b = channels.indexOf('TP10');
    if (a < 0 && b < 0) return;
    const ns = samples.length / nChannels;
    const x = new Float32Array(ns);
    for (let i = 0; i < ns; i++) {
      const va = a >= 0 ? samples[i * nChannels + a] : Number.NaN;
      const vb = b >= 0 ? samples[i * nChannels + b] : Number.NaN;
      x[i] = Number.isFinite(va) && Number.isFinite(vb) ? (va + vb) / 2 : Number.isFinite(va) ? va : vb;
    }
    const t0 = firstIndex / rateHz;
    this.lock.pushEeg(t0, rateHz, x);
    if (rateHz !== this.eegFs) {
      this.eegFs = rateHz;
      this.eeg = new Float32Array(Math.ceil(P.hepWindowS * rateHz));
      this.eegHead = 0;
      this.eegFilled = 0;
    }
    for (let i = 0; i < ns; i++) {
      const v = x[i];
      this.eeg[this.eegHead] = Math.abs(v) > P.artifactUv ? Number.NaN : v;
      this.eegHead = (this.eegHead + 1) % this.eeg.length;
      this.eegFilled = Math.min(this.eeg.length, this.eegFilled + 1);
    }
    this.eegEndT = t0 + ns / rateHz;
  }

  pushFrame(f: Frame): void {
    if (f.kind === 'slow') this.slow = f;
    else if (f.kind === 'heart') {
      this.heart = f;
      this.fromPpg = f.source !== 'chest_strap';
      for (const b of f.beats) {
        this.lock.pushBeat(b.t, b.flagged);
        if (!b.flagged) this.beats.push(b.t);
      }
      this.beats = this.beats.filter((t) => t >= this.eegEndT - P.hepWindowS - 1);
      this.evaluate(f.t);
    }
  }

  private hep(now: number): void {
    if (now - this.lastHep < P.hepEveryS || this.eegFilled < this.eegFs * 30) return;
    this.lastHep = now;
    const n = this.eegFilled;
    const x = new Float32Array(n);
    const start = (this.eegHead - n + this.eeg.length) % this.eeg.length;
    for (let i = 0; i < n; i++) x[i] = this.eeg[(start + i) % this.eeg.length];
    const r = heartbeatEvoked({ eeg: x, fs: this.eegFs, t0: this.eegEndT - n / this.eegFs, beats: this.beats, fromPpg: this.fromPpg, seed: this.seed + Math.round(now) });
    this.hepP = r.p;
    this.hepZ = r.z;
    this.hepWave = r.enough ? r.wave : [];
  }

  private evaluate(t: number): void {
    const h = this.heart;
    const s = this.slow;
    const fresh = s && Math.abs(t - s.t) < 3 ? s : null;
    const rel = {} as Record<RelationId, Omit<Relation, 'active' | 'activeForS'>>;

    // Cascade across heart, breath and brain.
    const rhythms = rhythmsFrom({
      hrBpm: h?.hr_bpm.v ?? null,
      breathBpm: h?.breath_bpm.v ?? null,
      resonanceHz: h && (h.resonance_strength.v ?? 0) > 0.2 ? h.resonance_hz.v : null,
      eegPeaks: fresh ? brainPeaks(fresh) : [],
    });
    const hasBoth = rhythms.some((r) => isBrain(r.id)) && rhythms.some((r) => !isBrain(r.id));
    const map = rhythms.length >= 2 ? ratioMap(rhythms) : null;
    const cross = map ? crossHits(map) : { phi: 0, octave: 0 };
    rel.cascade_phi = { id: 'cascade_phi', value: map ? map.phiHits : null, chance: map ? map.phiExpected : null, p: map?.phiP ?? null, met: !!map && hasBoth && cross.phi > 0 && (map.phiP ?? 1) <= P.maxP };
    rel.cascade_octave = { id: 'cascade_octave', value: map ? map.octaveHits : null, chance: map ? map.octaveExpected : null, p: map?.octaveP ?? null, met: !!map && hasBoth && cross.octave > 0 && (map.octaveP ?? 1) <= P.maxP };

    // Engine couplings (time-shifted surrogates).
    const corr = h?.coupling.find((c) => c.measure === 'correlation' && c.brain.startsWith('alpha'));
    rel.hrv_alpha = { id: 'hrv_alpha', value: corr?.value.v ?? null, chance: corr?.chance.v ?? null, p: corr?.p.v ?? null, met: !!corr && !corr.suspect_artifact && corr.p.v !== null && corr.p.v <= P.maxP && (corr.value.v ?? 0) > (corr.chance.v ?? 0) };
    const pl = h?.coupling.find((c) => c.measure === 'phase_locking');
    rel.phase_lock = { id: 'phase_lock', value: pl?.value.v ?? null, chance: pl?.chance.v ?? null, p: pl?.p.v ?? null, met: !!pl && !pl.suspect_artifact && pl.p.v !== null && pl.p.v <= P.maxP };

    // Cardiac-phase locking of alpha.
    const lk = this.lock.update(t);
    rel.cardiac = { id: 'cardiac', value: lk.mi, chance: lk.chance, p: lk.p, met: lk.p !== null && lk.p <= P.maxP };

    // Heartbeat-evoked response.
    this.hep(t);
    rel.hep = { id: 'hep', value: this.hepZ, chance: this.hepZ === null ? null : 0, p: this.hepP, met: this.hepP !== null && this.hepP <= P.maxP };

    // Breath and heart: coherence.
    const coh = h?.coherence?.score.v ?? null;
    rel.breath_heart = { id: 'breath_heart', value: coh, chance: null, p: null, met: coh !== null && coh >= HEART_TRAINING_PARAMS.bhCoherenceMin };

    const relations = {} as Record<RelationId, Relation>;
    let measurable = 0;
    let active = 0;
    for (const id of IDS) {
      const d = stepDwell(this.dwell.get(id)!, rel[id].met, t);
      this.dwell.set(id, d);
      relations[id] = { ...rel[id], active: d.active, activeForS: d.active && d.enteredAt !== null ? t - d.enteredAt : 0 };
      if (rel[id].value !== null) measurable++;
      if (d.active) active++;
    }
    this.reading = {
      t, relations, cascade: { rhythms, map, crossPhi: cross.phi, crossOctave: cross.octave },
      cardiacProfile: lk.profile, hepWave: this.hepWave, activeCount: active, strength: measurable ? active / measurable : 0,
    };
  }
}
