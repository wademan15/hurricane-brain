/**
 * A short weekly check-in so change shows over weeks (Mendi, Myndlift and Lief use questionnaires
 * for this). These are our own plain items, not a validated or clinical scale, and the app draws
 * no conclusion from them beyond showing them beside your measurements.
 */
import type { CheckInEntry } from './types';

export interface CheckInItem {
  id: string;
  text: string;
  lo: string;
  hi: string;
  /** True when a higher answer means more of something unwanted (shown inverted in trends). */
  reverse: boolean;
}

export const ADULT_CHECKIN: CheckInItem[] = [
  { id: 'calm', text: 'Over the past week, how calm have you felt?', lo: 'not at all', hi: 'very', reverse: false },
  { id: 'stress', text: 'How stressed have you felt?', lo: 'not at all', hi: 'very', reverse: true },
  { id: 'sleep', text: 'How well have you slept?', lo: 'poorly', hi: 'very well', reverse: false },
  { id: 'energy', text: 'How much energy have you had?', lo: 'very little', hi: 'plenty', reverse: false },
  { id: 'focus', text: 'How easily could you focus?', lo: 'not easily', hi: 'very easily', reverse: false },
];

export const CHILD_CHECKIN: CheckInItem[] = [
  { id: 'happy', text: 'How happy have you felt this week?', lo: 'sad face', hi: 'big smile', reverse: false },
  { id: 'calm', text: 'How calm has your body felt?', lo: 'wiggly', hi: 'calm', reverse: false },
  { id: 'sleep', text: 'How well have you slept?', lo: 'not well', hi: 'really well', reverse: false },
];

export const CHECKIN_SCALE = [0, 1, 2, 3, 4] as const;

/** Wellbeing 0..100: mean of items (reversed where needed) scaled to 100. Null when nothing was answered. */
export function wellbeing(entry: CheckInEntry): number | null {
  const items = entry.kind === 'child' ? CHILD_CHECKIN : ADULT_CHECKIN;
  const vals = items.filter((i) => entry.answers[i.id] !== undefined).map((i) => (i.reverse ? 4 - entry.answers[i.id] : entry.answers[i.id]));
  return vals.length ? (vals.reduce((a, b) => a + b, 0) / vals.length / 4) * 100 : null;
}

/** True when no check-in was made in the last 7 days. */
export function checkInDue(entries: readonly CheckInEntry[], today: string, daysBetween: (a: string, b: string) => number): boolean {
  const last = [...entries].sort((a, b) => a.day.localeCompare(b.day)).pop();
  return !last || daysBetween(last.day, today) >= 7;
}
