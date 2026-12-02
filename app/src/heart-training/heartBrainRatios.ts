/**
 * Heart-brain golden ratio map. Takes the measured rhythms of one moment: heart rate,
 * breathing, the slow resonance wave and the EEG peaks. For every pair it asks whether the
 * frequency ratio sits on a golden ratio step (phi^n) or an octave step (2^n), within the same
 * tolerance, and compares the number of hits with the number chance alone would give.
 *
 * Chance: for a ratio spread evenly on a log scale, the chance of landing within +-tol of some
 * step is 2 ln(1 + tol) / ln(step). Golden and octave use the same procedure (CLAUDE.md rule 3).
 * A binomial tail gives the probability of at least that many hits by chance. Pairs are not
 * independent, so the p-value is a guide, not a test. Evidence: F.
 *
 * Pairs of two brain rhythms are left out: the engine scores those itself, with its own pair
 * evidence and chance A, on the live screen. Scoring them a second way here let one pair read
 * "Holding" there and an unremarkable p here. Only pairs with a heart or breath rhythm are mapped.
 */
import { HEART_TRAINING_PARAMS as P } from './params';

export const PHI = (1 + Math.sqrt(5)) / 2;

export interface Rhythm {
  id: string;
  label: string;
  hz: number;
  /** 'brain' for an EEG peak. Two brain rhythms are never paired here (the engine scores them). */
  kind?: 'brain' | 'body';
}

export interface PairHit {
  a: string;
  b: string;
  ratio: number;
  /** Nearest power n and the closeness |ratio / step^n - 1|. */
  phi: { n: number; off: number; hit: boolean };
  octave: { n: number; off: number; hit: boolean };
}

export interface RatioMap {
  pairs: PairHit[];
  phiHits: number;
  octaveHits: number;
  phiChance: number;
  octaveChance: number;
  phiExpected: number;
  octaveExpected: number;
  phiP: number | null;
  octaveP: number | null;
}

export function chancePerPair(step: number, tol = P.ratioTolerance): number {
  return Math.min(1, (2 * Math.log(1 + tol)) / Math.log(step));
}

function nearestStep(ratio: number, step: number): { n: number; off: number } {
  const n = Math.round(Math.log(ratio) / Math.log(step));
  return { n, off: Math.abs(ratio / step ** n - 1) };
}

/** P(X >= k) for X ~ Binomial(n, p). */
export function binomTail(k: number, n: number, p: number): number {
  if (k <= 0) return 1;
  let s = 0;
  for (let i = k; i <= n; i++) {
    let c = 1;
    for (let j = 0; j < i; j++) c = (c * (n - j)) / (j + 1);
    s += c * p ** i * (1 - p) ** (n - i);
  }
  return Math.min(1, s);
}

export function ratioMap(rhythms: readonly Rhythm[], tol = P.ratioTolerance): RatioMap {
  const rs = rhythms.filter((r) => Number.isFinite(r.hz) && r.hz > 0).slice().sort((a, b) => a.hz - b.hz);
  const pairs: PairHit[] = [];
  for (let i = 0; i < rs.length; i++)
    for (let j = i + 1; j < rs.length; j++) {
      const ratio = rs[j].hz / rs[i].hz;
      if (ratio < 1 + tol) continue; // same rhythm twice
      if (rs[i].kind === 'brain' && rs[j].kind === 'brain') continue; // scored by the engine
      const ph = nearestStep(ratio, PHI);
      const oc = nearestStep(ratio, 2);
      pairs.push({ a: rs[i].id, b: rs[j].id, ratio, phi: { ...ph, hit: ph.n >= 1 && ph.off <= tol }, octave: { ...oc, hit: oc.n >= 1 && oc.off <= tol } });
    }
  const phiChance = chancePerPair(PHI, tol);
  const octaveChance = chancePerPair(2, tol);
  const phiHits = pairs.filter((p) => p.phi.hit).length;
  const octaveHits = pairs.filter((p) => p.octave.hit).length;
  const n = pairs.length;
  return {
    pairs, phiHits, octaveHits, phiChance, octaveChance,
    phiExpected: n * phiChance, octaveExpected: n * octaveChance,
    phiP: n ? binomTail(phiHits, n, phiChance) : null,
    octaveP: n ? binomTail(octaveHits, n, octaveChance) : null,
  };
}

/** The rhythms available from one moment's frames (any may be missing). */
export function rhythmsFrom(x: { hrBpm: number | null; breathBpm: number | null; resonanceHz: number | null; eegPeaks: { id: string; hz: number | null }[] }): Rhythm[] {
  const out: Rhythm[] = [];
  if (x.resonanceHz) out.push({ id: 'resonance', label: 'Slow heart wave', hz: x.resonanceHz });
  if (x.breathBpm) out.push({ id: 'breath', label: 'Breathing', hz: x.breathBpm / 60 });
  if (x.hrBpm) out.push({ id: 'heart', label: 'Heartbeat', hz: x.hrBpm / 60 });
  for (const p of x.eegPeaks) if (p.hz) out.push({ id: `eeg_${p.id}`, label: `Brain ${p.id}`, hz: p.hz, kind: 'brain' });
  return out;
}
