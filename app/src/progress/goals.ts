/** Weekly goals: practice minutes and sessions this week (Monday to Sunday). */
import { weekStart, addDays } from './days';

export interface SessionLite {
  day: string;
  minutes: number;
  completed: boolean;
  programId: string | null;
}

export interface WeekProgress {
  weekStart: string;
  minutes: number;
  sessions: number;
  minutesGoal: number;
  sessionsGoal: number;
  /** 0..1 each. */
  minutesShare: number;
  sessionsShare: number;
  met: boolean;
}

export function weekProgress(sessions: readonly SessionLite[], today: string, goal: { weeklyMinutes: number; weeklySessions: number }): WeekProgress {
  const ws = weekStart(today);
  const we = addDays(ws, 6);
  const mine = sessions.filter((s) => s.day >= ws && s.day <= we && s.completed);
  const minutes = mine.reduce((a, s) => a + s.minutes, 0);
  const n = mine.length;
  const ms = goal.weeklyMinutes > 0 ? Math.min(1, minutes / goal.weeklyMinutes) : 1;
  const ss = goal.weeklySessions > 0 ? Math.min(1, n / goal.weeklySessions) : 1;
  return { weekStart: ws, minutes, sessions: n, minutesGoal: goal.weeklyMinutes, sessionsGoal: goal.weeklySessions, minutesShare: ms, sessionsShare: ss, met: ms >= 1 && ss >= 1 };
}

/** Minutes per week for the last `weeks` weeks, oldest first. */
export function weeklyMinutes(sessions: readonly SessionLite[], today: string, weeks = 12): { weekStart: string; minutes: number }[] {
  const out: { weekStart: string; minutes: number }[] = [];
  const ws0 = weekStart(today);
  for (let i = weeks - 1; i >= 0; i--) {
    const ws = addDays(ws0, -7 * i);
    const we = addDays(ws, 6);
    out.push({ weekStart: ws, minutes: sessions.filter((s) => s.completed && s.day >= ws && s.day <= we).reduce((a, s) => a + s.minutes, 0) });
  }
  return out;
}
