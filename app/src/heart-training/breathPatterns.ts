/**
 * Breath pattern library. Each pattern is in / hold / out / hold seconds. The pacer sound is the
 * 'Match and beat the Muse app' work (app/src/audio breathGuide); this module only defines the
 * patterns and their rates, and hands the audio a pattern in that shape.
 *
 * Safety: the app's standing rule is no breath holding and no fast breathing (SAFETY.breath).
 * Patterns with a hold are therefore hidden unless the person turns on settings.heartTraining
 * .allowBreathHolds, and even then holds are short. Nothing here breathes faster than 12 a minute.
 */

export interface BreathPattern {
  id: string;
  name: string;
  inS: number;
  holdInS: number;
  outS: number;
  holdOutS: number;
  /** Plain description shown in the picker. */
  summary: string;
  evidence: 'A' | 'B' | 'C';
  kids: boolean;
  /** Uses the person's measured resonance rate instead of fixed seconds. */
  resonance?: boolean;
}

export const BREATH_PATTERNS: BreathPattern[] = [
  { id: 'resonance', name: 'Your resonance rate', inS: 4.5, holdInS: 0, outS: 5.5, holdOutS: 0, resonance: true, evidence: 'A',
    kids: false, summary: 'Your own measured rate, a little longer out than in. The strongest heart-rhythm wave for you.' },
  { id: 'coherent_6', name: 'Six a minute', inS: 5, holdInS: 0, outS: 5, holdOutS: 0, evidence: 'A', kids: false,
    summary: 'Five seconds in, five out. Close to most people\'s resonance rate.' },
  { id: 'long_exhale', name: 'Long exhale', inS: 4, holdInS: 0, outS: 6, holdOutS: 0, evidence: 'B', kids: false,
    summary: 'Four in, six out. Longer out-breaths lean towards calm.' },
  { id: 'extended_exhale', name: 'Extended exhale', inS: 4, holdInS: 0, outS: 8, holdOutS: 0, evidence: 'B', kids: false,
    summary: 'Four in, eight out: five breaths a minute with a long, soft exhale.' },
  { id: 'sigh', name: 'Gentle double sigh', inS: 3, holdInS: 0, outS: 7, holdOutS: 0, evidence: 'C', kids: false,
    summary: 'A full breath in through the nose with a small top-up sip at the end, then a long easy sigh out.' },
  { id: 'box', name: 'Box', inS: 4, holdInS: 4, outS: 4, holdOutS: 4, evidence: 'C', kids: false,
    summary: 'Four in, four hold, four out, four hold. Includes holds: off unless you allow holds in Settings.' },
  { id: 'four_seven_eight', name: '4-7-8', inS: 4, holdInS: 7, outS: 8, holdOutS: 0, evidence: 'C', kids: false,
    summary: 'Four in, seven hold, eight out. Includes a long hold: off unless you allow holds in Settings.' },
  { id: 'kids_balloon', name: 'Balloon breath', inS: 3, holdInS: 0, outS: 4, holdOutS: 0, evidence: 'B', kids: true,
    summary: 'Fill your tummy like a balloon, then let the air out slowly.' },
  { id: 'kids_dragon', name: 'Sleepy dragon', inS: 3, holdInS: 0, outS: 5, holdOutS: 0, evidence: 'B', kids: true,
    summary: 'Breathe in, then breathe out a long, slow, warm dragon breath.' },
];

export const hasHold = (p: BreathPattern) => p.holdInS > 0 || p.holdOutS > 0;

/** Breaths per minute for a pattern. */
export function bpmOf(p: BreathPattern, resonanceBpm?: number | null): number {
  if (p.resonance && resonanceBpm && resonanceBpm > 0) return resonanceBpm;
  return 60 / (p.inS + p.holdInS + p.outS + p.holdOutS);
}

/** Seconds per phase, scaled to the resonance rate for the resonance pattern (in:out kept at 45:55). */
export function phasesOf(p: BreathPattern, resonanceBpm?: number | null): { inS: number; holdInS: number; outS: number; holdOutS: number } {
  if (p.resonance && resonanceBpm && resonanceBpm > 0) {
    const cycle = 60 / resonanceBpm;
    return { inS: cycle * 0.45, holdInS: 0, outS: cycle * 0.55, holdOutS: 0 };
  }
  return { inS: p.inS, holdInS: p.holdInS, outS: p.outS, holdOutS: p.holdOutS };
}

/** Patterns the person may choose from, given their settings and whether the child view is on. */
export function availablePatterns(opts: { allowHolds: boolean; child: boolean }): BreathPattern[] {
  return BREATH_PATTERNS.filter((p) => (opts.child ? p.kids : !p.kids) && (opts.allowHolds || !hasHold(p)));
}

export function getPattern(id: string): BreathPattern | undefined {
  return BREATH_PATTERNS.find((p) => p.id === id);
}
