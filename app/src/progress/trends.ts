/**
 * Trends over weeks: a rolling 7-day mean of the morning ln RMSSD (vagal tone) with the 60-day
 * normal range, and simple series for coherence, vagal brake and heartbeat sense over time.
 * Pure: the same data gives the same series.
 */
import type { MorningReading } from '../heart-training';
import { dedupeByDay } from '../heart-training';
import { addDays, daysBetween } from './days';
import type { ProgressData } from './types';

export interface TrendPoint {
  day: string;
  value: number;
  /** Rolling mean over the last 7 days with a reading. */
  mean7: number | null;
  /** Normal range over the previous 60 days (mean +- 0.5 SD), when there are at least 7 readings. */
  lo: number | null;
  hi: number | null;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
};

export function vagalTrend(readings: readonly MorningReading[], pick: (r: MorningReading) => number | null = (r) => r.lnRmssd): TrendPoint[] {
  const rs = dedupeByDay(readings);
  const out: TrendPoint[] = [];
  rs.forEach((r, i) => {
    const v = pick(r);
    if (v === null) return;
    const win7 = rs.slice(0, i + 1).filter((x) => daysBetween(x.day, r.day) < 7).map(pick).filter((x): x is number => x !== null);
    const win60 = rs.slice(0, i).filter((x) => daysBetween(x.day, r.day) <= 60).map(pick).filter((x): x is number => x !== null);
    const m60 = win60.length >= 7 ? mean(win60) : null;
    const s60 = win60.length >= 7 ? sd(win60) : null;
    out.push({ day: r.day, value: v, mean7: win7.length ? mean(win7) : null, lo: m60 !== null ? m60 - 0.5 * s60! : null, hi: m60 !== null ? m60 + 0.5 * s60! : null });
  });
  return out;
}

/** Direction of the last 14 days against the 30 days before: up, down or steady (within 0.5 SD). */
export function trendDirection(points: readonly TrendPoint[], today: string): 'up' | 'down' | 'steady' | 'unknown' {
  const recent = points.filter((p) => daysBetween(p.day, today) < 14).map((p) => p.value);
  const before = points.filter((p) => { const d = daysBetween(p.day, today); return d >= 14 && d < 44; }).map((p) => p.value);
  if (recent.length < 4 || before.length < 7) return 'unknown';
  const diff = mean(recent) - mean(before);
  const s = Math.max(0.05, sd(before));
  return diff > 0.5 * s ? 'up' : diff < -0.5 * s ? 'down' : 'steady';
}

export interface SeriesPoint { day: string; value: number }

export function brakeSeries(p: ProgressData): { withdrawal: SeriesPoint[]; recovery: SeriesPoint[] } {
  const ok = p.brake.filter((b) => b.result.valid);
  return {
    withdrawal: ok.filter((b) => b.result.withdrawal !== null).map((b) => ({ day: b.day, value: b.result.withdrawal! })),
    recovery: ok.filter((b) => b.result.recoveryShare !== null).map((b) => ({ day: b.day, value: b.result.recoveryShare! })),
  };
}

export function interoSeries(p: ProgressData): SeriesPoint[] {
  return p.intero.filter((x) => x.result.score !== null).map((x) => ({ day: x.day, value: x.result.score! }));
}

export function coherenceSeries(p: ProgressData): SeriesPoint[] {
  return p.coherence.filter((c) => c.meanScore !== null).map((c) => ({ day: c.day, value: c.meanScore! }));
}

/** Days from `from` to `to` inclusive (for chart axes). */
export function dayRange(from: string, to: string): string[] {
  const n = daysBetween(from, to);
  return Array.from({ length: Math.max(0, n + 1) }, (_, i) => addDays(from, i));
}
