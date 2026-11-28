/**
 * Practice streaks, kind by design: a streak survives up to `graceDays` missed days in any 7 days
 * in a row, and can be hidden in Settings. A day counts when it has at least one completed session.
 * Today never counts as missed (it is not over yet).
 */
import { addDays, daysBetween } from './days';

export interface StreakInfo {
  current: number;
  longest: number;
  /** Practised today. */
  today: boolean;
  /** Practice days in the last 7 days including today. */
  last7: number;
}

/** Practice days in the streak that ends at `end` (inclusive), scanning backwards. */
function runEndingAt(set: Set<string>, end: string, first: string, graceDays: number, endIsToday: boolean): number {
  let run = 0;
  const misses: string[] = [];
  for (let d = end; d >= first; d = addDays(d, -1)) {
    if (set.has(d)) run++;
    else if (!(endIsToday && d === end)) {
      misses.push(d);
      if (misses.filter((x) => daysBetween(d, x) < 7).length > graceDays) break;
    }
  }
  return run;
}

export function streaks(practiceDays: Iterable<string>, today: string, graceDays = 1): StreakInfo {
  const set = new Set([...practiceDays].filter((d) => d <= today));
  const days = [...set].sort();
  if (!days.length) return { current: 0, longest: 0, today: false, last7: 0 };
  const first = days[0];
  const current = runEndingAt(set, today, first, graceDays, true);
  let longest = current;
  for (const d of days) longest = Math.max(longest, runEndingAt(set, d, first, graceDays, false));
  const last7 = days.filter((d) => daysBetween(d, today) < 7).length;
  return { current, longest, today: set.has(today), last7 };
}
