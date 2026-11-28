/**
 * Names shown for each rung. A user setting picks the set (default 'plain').
 * Immersion rule (Jesus, 2026-11-28): no hedges, evidence grades or 'theory' labels in the live app.
 * Evidence notes live only in the Info / Tutorial section (`LADDER_INFO`).
 */
import type { Rung } from './types';

export type LadderNames = 'plain' | 'polyvagal' | 'kid';

export interface RungLabel {
  name: string;
  /** One short reading, offered as a reading, never a diagnosis (CLAUDE.md rule 7). */
  reading: string;
}

export const LADDER_LABELS: Record<LadderNames, Record<Rung, RungLabel>> = {
  plain: {
    settled: { name: 'Settled', reading: 'Heart steady, breathing easy.' },
    activated: { name: 'Revved up', reading: 'Heart quicker and less variable than your usual.' },
    low: { name: 'Low and slow', reading: 'Heart variability down and the brain drowsy.' },
    unknown: { name: 'Listening', reading: 'Not enough heart signal yet.' },
  },
  polyvagal: {
    settled: { name: 'Ventral (safe and social)', reading: 'Heart steady, breathing easy.' },
    activated: { name: 'Sympathetic (mobilised)', reading: 'Heart quicker and less variable than your usual.' },
    low: { name: 'Dorsal (low energy)', reading: 'Heart variability down and the brain drowsy.' },
    unknown: { name: 'Listening', reading: 'Not enough heart signal yet.' },
  },
  kid: {
    settled: { name: 'Calm', reading: 'Your body feels calm.' },
    activated: { name: 'Busy body', reading: 'Your body is busy. That is okay.' },
    low: { name: 'Sleepy', reading: 'Your body is getting sleepy.' },
    unknown: { name: 'Listening', reading: 'Getting to know your heart.' },
  },
};

/**
 * For the Info / Tutorial section only, never the live screen or settings: how the ladder reads you
 * and where the science stands.
 */
export const LADDER_INFO = {
  title: 'The calm ladder',
  howItReads:
    'Cohereah learns your own usual heart rhythm in the first minute and a half, then reads heart rate, heart-rhythm variability and breathing against it. The sleepy rung also listens to your brain, so deep calm and trance stay on the top rung.',
  science:
    'The ladder is inspired by polyvagal theory (Stephen Porges). Its calming ideas, slow breathing and co-regulation are well supported; its anatomy and evolution story are debated by autonomic scientists (Grossman et al., 2026). The readings are a wellness map, not a medical diagnosis.',
};

export const rungLabel = (r: Rung, names: LadderNames = 'plain'): RungLabel => LADDER_LABELS[names][r];
