/**
 * Milestones, derived from data each time (nothing stored, nothing to fake). Gentle, never
 * comparative: they mark your own firsts and steadiness. Can be hidden in Settings.
 */
import { streaks } from './streaks';
import type { SessionLite } from './goals';
import type { ProgressData } from './types';
import { readiness, dedupeByDay } from '../heart-training';

export interface Milestone {
  id: string;
  title: string;
  text: string;
  earned: boolean;
  /** Day it was earned, when known. */
  day: string | null;
}

export function milestones(sessions: readonly SessionLite[], p: ProgressData, today: string, graceDays = 1): Milestone[] {
  const done = sessions.filter((s) => s.completed).sort((a, b) => a.day.localeCompare(b.day));
  const days = done.map((s) => s.day);
  const st = streaks(days, today, graceDays);
  const minutes = done.reduce((a, s) => a + s.minutes, 0);
  const rs = dedupeByDay(p.readings);
  let firstGreen: string | null = null;
  rs.forEach((r, i) => {
    if (firstGreen) return;
    const res = readiness(rs.slice(0, i), r);
    if (res.zone === 'green') firstGreen = r.day;
  });
  const lvl3 = p.coherence.find((c) => c.level >= 3 && (c.fraction ?? 0) >= 0.5);
  const brakeBack = p.brake.find((b) => b.result.recoveryShare !== null && b.result.recoveryShare >= 0.8);
  const sense = p.intero.find((x) => (x.result.score ?? 0) >= 0.85);
  const m = (id: string, title: string, text: string, earned: boolean, day: string | null): Milestone => ({ id, title, text, earned, day: earned ? day : null });
  return [
    m('first_session', 'First session', 'You started.', done.length > 0, done[0]?.day ?? null),
    m('baseline_ready', 'Baseline ready', 'Four morning readings: your readiness score is live.', rs.length >= 4, rs[3]?.day ?? null),
    m('first_green', 'First green morning', 'A morning at or above your own normal.', firstGreen !== null, firstGreen),
    m('streak_7', 'A week of practice', 'Seven practice days in a row (rest days allowed).', st.longest >= 7, null),
    m('streak_30', 'A month of practice', 'Thirty practice days in a row (rest days allowed).', st.longest >= 30, null),
    m('hour_10', 'Ten hours', 'Ten hours of practice in all.', minutes >= 600, null),
    m('coherence_3', 'Steady wave', 'Half a session at coherence level 3 or above.', !!lvl3, lvl3?.day ?? null),
    m('brake_recovers', 'Brake comes back', 'Your vagal brake came fully back after the challenge.', !!brakeBack, brakeBack?.day ?? null),
    m('heartbeat_sense', 'Heartbeat sense', 'Your heartbeat count closely matched the pulse sensor.', !!sense, sense?.day ?? null),
  ];
}
