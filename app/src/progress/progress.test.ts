import { describe, expect, it } from 'vitest';
import type { MorningReading } from '../heart-training';
import { getCourse, courseProgress } from './courses';
import { addDays } from './days';
import { runExperiment } from './experiments';
import { weekProgress } from './goals';
import { streaks } from './streaks';

const reading = (day: string, lnRmssd: number): MorningReading => ({
  day, at: `${day}T07:00:00`, lnRmssd, rmssd: Math.exp(lnRmssd), restingHr: 60, rsaAmp: null, lnRsa: null, coherence: null, breathBpm: null, source: 'headset_ppg', sessionId: null, tags: [],
});

describe('streaks', () => {
  it('counts consecutive days and keeps one grace day per week', () => {
    const days = ['2026-11-20', '2026-11-21', '2026-11-23', '2026-11-24', '2026-11-25'];
    const s = streaks(days, '2026-11-25', 1);
    expect(s.current).toBe(5);
    expect(s.today).toBe(true);
    expect(streaks(days, '2026-11-25', 0).current).toBe(3);
  });
  it('does not count today as missed', () => {
    expect(streaks(['2026-11-24'], '2026-11-25', 0).current).toBe(1);
  });
  it('is empty with no practice', () => {
    expect(streaks([], '2026-11-25')).toEqual({ current: 0, longest: 0, today: false, last7: 0 });
  });
});

describe('experiments', () => {
  it('asks for more mornings when groups are small', () => {
    const r = runExperiment([reading('2026-11-01', 4)], {}, 'alcohol');
    expect(r.verdict).toBe('need_more');
  });
  it('finds a clear drop after tagged evenings, deterministically', () => {
    const rs: MorningReading[] = [];
    const tags: Record<string, string[]> = {};
    for (let i = 0; i < 30; i++) {
      const day = addDays('2026-10-01', i);
      const tagged = i % 3 === 0;
      if (tagged) tags[addDays(day, -1)] = ['alcohol'];
      rs.push(reading(day, (tagged ? 3.6 : 4.0) + ((i * 7) % 5) * 0.02));
    }
    const a = runExperiment(rs, tags, 'alcohol');
    const b = runExperiment(rs, tags, 'alcohol');
    expect(a.verdict).toBe('lower');
    expect(a).toEqual(b);
  });
});

describe('goals and courses', () => {
  const sess = (day: string, programId: string, minutes = 10) => ({ day, minutes, completed: true, programId });
  it('sums the week from Monday', () => {
    const w = weekProgress([sess('2026-11-23', 'x', 20), sess('2026-11-25', 'x', 25), sess('2026-11-22', 'x', 30)], '2026-11-26', { weeklyMinutes: 60, weeklySessions: 2 });
    expect(w.weekStart).toBe('2026-11-23');
    expect(w.minutes).toBe(45);
    expect(w.sessions).toBe(2);
  });
  it('tracks course weeks', () => {
    const c = getCourse('vagal_tone_10wk')!;
    const p = courseProgress(c, '2026-11-02', '2026-11-04', [sess('2026-11-03', 'vagal_brake_test')]);
    expect(p.weekIndex).toBe(0);
    expect(p.done.find((d) => d.programId === 'vagal_brake_test')?.done).toBe(1);
    expect(courseProgress(c, '2026-01-01', '2026-11-28', []).finished).toBe(true);
  });
});
