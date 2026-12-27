import { rangeOf, type BrainAge } from './core';
import { BRAIN_AGE_PARAMS } from './params';

/** One stored reading. */
export interface BrainAgeEntry {
  /** YYYY-MM-DD */
  day: string;
  at: string;
  age: number;
}

/** What the app shows: the average of the latest readings, with its range. Null before the first. */
export function shownAge(entries: readonly BrainAgeEntry[]): (BrainAge & { of: number }) | null {
  const last = entries.slice(-BRAIN_AGE_PARAMS.averageOf);
  if (!last.length) return null;
  return { ...rangeOf(last.reduce((s, e) => s + e.age, 0) / last.length), of: last.length };
}
