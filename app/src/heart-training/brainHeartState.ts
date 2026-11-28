/**
 * Brain-heart coherence state (Frontier). On when, for bhEnterS seconds, the heart rhythm is
 * coherent, temporal alpha stands above its background, and the engine's surrogate test says
 * the brain-heart coupling is above chance. Off after bhExitDwellS seconds of any condition
 * failing, so it never flickers. Every input is measured or null; null counts as not met.
 *
 * Evidence: F. Each part is measured by established methods, but a combined brain-heart state
 * is our own construct. Shown with its Frontier label.
 */
import { HEART_TRAINING_PARAMS as P } from './params';

export interface BrainHeartInputs {
  t: number;
  coherenceScore: number | null;
  alphaDb: number | null;
  couplingP: number | null;
}

export interface BrainHeartState {
  active: boolean;
  /** Time the conditions started holding together (or null). */
  metSince: number | null;
  /** Time the conditions last failed while active (or null). */
  failedSince: number | null;
  enteredAt: number | null;
  forS: number;
}

export const initialBrainHeart = (): BrainHeartState => ({ active: false, metSince: null, failedSince: null, enteredAt: null, forS: 0 });

export function conditionsMet(x: BrainHeartInputs): boolean {
  return x.coherenceScore !== null && x.coherenceScore >= P.bhCoherenceMin
    && x.alphaDb !== null && x.alphaDb >= P.bhAlphaMinDb
    && x.couplingP !== null && x.couplingP <= P.bhCouplingMaxP;
}

export function stepBrainHeart(s: BrainHeartState, x: BrainHeartInputs): BrainHeartState {
  const met = conditionsMet(x);
  if (!s.active) {
    const metSince = met ? s.metSince ?? x.t : null;
    if (metSince !== null && x.t - metSince >= P.bhEnterS) return { active: true, metSince, failedSince: null, enteredAt: x.t, forS: 0 };
    return { ...s, metSince, forS: 0 };
  }
  const failedSince = met ? null : s.failedSince ?? x.t;
  if (failedSince !== null && x.t - failedSince >= P.bhExitDwellS) return initialBrainHeart();
  return { ...s, failedSince, forS: x.t - (s.enteredAt ?? x.t) };
}
