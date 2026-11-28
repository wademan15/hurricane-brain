/**
 * Multi-week courses (competitors: Elite HRV's 10-week program, HeartMath's multi-day programs,
 * Mendi's 6-8 week plan). Each week names the programs to do and a short goal. Progress counts
 * completed sessions of those programs in that week. Courses only reference existing programs.
 */
import { addDays, daysBetween } from './days';
import type { SessionLite } from './goals';

export interface CourseWeek {
  title: string;
  goal: string;
  /** Programs to do this week, with how many times each. */
  sessions: { programId: string; times: number }[];
  /** A short daily check, if any (counted separately). */
  daily?: string;
}

export interface Course {
  id: string;
  name: string;
  summary: string;
  audience: 'adult' | 'child' | 'all';
  evidence: 'A' | 'B' | 'C' | 'F';
  weeks: CourseWeek[];
}

const R = 'readiness_check';

export const COURSES: Course[] = [
  {
    id: 'vagal_tone_10wk', name: 'Ten Weeks to a Stronger Vagal Brake', audience: 'adult', evidence: 'A',
    summary: 'Find your resonance breathing rate, practise it most days, and watch your morning vagal tone and your vagal brake change over ten weeks.',
    weeks: [
      { title: 'Measure where you start', goal: 'Morning readings every day, one vagal brake test and one heartbeat sense round.', daily: R, sessions: [{ programId: 'vagal_brake_test', times: 1 }, { programId: 'interoception_check', times: 1 }] },
      { title: 'Find your breathing rate', goal: 'Run the resonance test twice so your rate is steady.', daily: R, sessions: [{ programId: 'hrv_resonance_finding', times: 2 }, { programId: 'breath_pattern_practice', times: 2 }] },
      { title: 'Breathe at your rate', goal: 'Four Calm Heart sessions this week.', daily: R, sessions: [{ programId: 'hrv_resonance_breathing', times: 4 }] },
      { title: 'Longer and lighter', goal: 'Four sessions; try the extended exhale pattern once.', daily: R, sessions: [{ programId: 'hrv_resonance_breathing', times: 3 }, { programId: 'breath_pattern_practice', times: 1 }] },
      { title: 'Add warmth', goal: 'Coherence practice with appreciation.', daily: R, sessions: [{ programId: 'coherence_training', times: 3 }, { programId: 'hrv_resonance_breathing', times: 2 }] },
      { title: 'Halfway check', goal: 'Repeat the vagal brake test and heartbeat sense.', daily: R, sessions: [{ programId: 'vagal_brake_test', times: 1 }, { programId: 'interoception_check', times: 1 }, { programId: 'coherence_training', times: 3 }] },
      { title: 'Without the pacer', goal: 'High Variability: find the calm heart on your own.', daily: R, sessions: [{ programId: 'high_hrv_state', times: 3 }, { programId: 'coherence_training', times: 2 }] },
      { title: 'Climb a level', goal: 'Coherence at the next challenge level.', daily: R, sessions: [{ programId: 'coherence_training', times: 4 }] },
      { title: 'Brain and heart', goal: 'Bring calm alpha in beside the heart.', daily: R, sessions: [{ programId: 'brain_heart_calm', times: 3 }, { programId: 'coherence_training', times: 2 }] },
      { title: 'See how far you have come', goal: 'Final vagal brake test and heartbeat sense; compare with week one.', daily: R, sessions: [{ programId: 'vagal_brake_test', times: 1 }, { programId: 'interoception_check', times: 1 }, { programId: 'coherence_training', times: 3 }] },
    ],
  },
  {
    id: 'brain_heart_8wk', name: 'Brain and Heart in Eight Weeks', audience: 'adult', evidence: 'B',
    summary: 'Calm alpha, a coherent heart, then both together, ending with golden ratio and octave alignment explored beside their chance levels.',
    weeks: [
      { title: 'Profile your brain', goal: 'Calibration and two Discovery sessions.', daily: R, sessions: [{ programId: 'calibration', times: 1 }, { programId: 'discovery_sampler', times: 2 }] },
      { title: 'Calm alpha', goal: 'Three Calm Alpha sessions.', daily: R, sessions: [{ programId: 'alpha_eyes_closed', times: 3 }] },
      { title: 'Heart coherence', goal: 'Three coherence sessions.', daily: R, sessions: [{ programId: 'coherence_training', times: 3 }] },
      { title: 'Breath and brain', goal: 'Mix breath patterns and calm alpha.', daily: R, sessions: [{ programId: 'breath_pattern_practice', times: 2 }, { programId: 'alpha_eyes_closed', times: 2 }] },
      { title: 'Together', goal: 'Brain and Heart, three times.', daily: R, sessions: [{ programId: 'brain_heart_calm', times: 3 }] },
      { title: 'Frontier: brain-heart coherence', goal: 'Two Brain-Heart Coherence sessions.', daily: R, sessions: [{ programId: 'brain_heart_coherence', times: 2 }, { programId: 'coherence_training', times: 1 }] },
      { title: 'Alignment', goal: 'Golden ratio and octave alignment, with the chance level beside them.', daily: R, sessions: [{ programId: 'golden_ratio_alignment', times: 2 }, { programId: 'octave_alignment', times: 1 }] },
      { title: 'Your own mix', goal: 'Choose any three sessions you liked most.', daily: R, sessions: [{ programId: 'brain_heart_coherence', times: 1 }, { programId: 'golden_ratio_alignment', times: 1 }, { programId: 'coherence_training', times: 1 }] },
    ],
  },
  {
    id: 'kids_garden_3wk', name: 'Heart Garden for Kids', audience: 'child', evidence: 'B',
    summary: 'Three weeks of short, playful heart practice for children, with a grown-up summary.',
    weeks: [
      { title: 'Meet the garden', goal: 'Three Heart Garden sessions.', sessions: [{ programId: 'kids_garden', times: 3 }] },
      { title: 'Meet the dragon', goal: 'Two Sleepy Dragon and one Heart Garden.', sessions: [{ programId: 'kids_dragon_breath', times: 2 }, { programId: 'kids_garden', times: 1 }] },
      { title: 'Your favourite', goal: 'Three sessions of either.', sessions: [{ programId: 'kids_garden', times: 2 }, { programId: 'kids_dragon_breath', times: 1 }] },
    ],
  },
];

export function getCourse(id: string | null): Course | undefined {
  return id ? COURSES.find((c) => c.id === id) : undefined;
}

export interface CourseProgress {
  course: Course;
  /** 0-based week index; may be past the end. */
  weekIndex: number;
  week: CourseWeek | null;
  weekStart: string;
  done: { programId: string; times: number; done: number }[];
  dailyDone: number;
  finished: boolean;
  /** Share of all planned sessions done so far, 0..1. */
  overall: number;
}

export function courseProgress(course: Course, start: string, today: string, sessions: readonly SessionLite[]): CourseProgress {
  const weekIndex = Math.max(0, Math.floor(daysBetween(start, today) / 7));
  const finished = weekIndex >= course.weeks.length;
  const wi = Math.min(weekIndex, course.weeks.length - 1);
  const week = course.weeks[wi];
  const ws = addDays(start, wi * 7);
  const we = addDays(ws, 6);
  const inWeek = (s: SessionLite, a: string, b: string) => s.completed && s.day >= a && s.day <= b;
  const done = week.sessions.map((x) => ({ ...x, done: Math.min(x.times, sessions.filter((s) => inWeek(s, ws, we) && s.programId === x.programId).length) }));
  const dailyDone = week.daily ? new Set(sessions.filter((s) => inWeek(s, ws, we) && s.programId === week.daily).map((s) => s.day)).size : 0;
  let planned = 0;
  let got = 0;
  course.weeks.forEach((w, i) => {
    const a = addDays(start, i * 7);
    const b = addDays(a, 6);
    for (const x of w.sessions) {
      planned += x.times;
      got += Math.min(x.times, sessions.filter((s) => inWeek(s, a, b) && s.programId === x.programId).length);
    }
  });
  return { course, weekIndex, week: finished ? null : week, weekStart: ws, done, dailyDone, finished, overall: planned ? got / planned : 0 };
}
