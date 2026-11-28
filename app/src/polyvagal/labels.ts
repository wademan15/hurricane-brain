/**
 * Names shown for each rung. A user setting picks the set (default 'plain').
 * The polyvagal set is marked as theory: the research doc grades its anatomy C (contested).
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

/** One line for settings, shown next to the polyvagal name set. */
export const POLYVAGAL_NOTE =
  'Polyvagal names come from a popular but contested theory. Cohereah reads your heart and brain and offers these as a map, not a diagnosis.';

export const rungLabel = (r: Rung, names: LadderNames = 'plain'): RungLabel => LADDER_LABELS[names][r];
