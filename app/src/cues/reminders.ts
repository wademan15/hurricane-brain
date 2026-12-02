/**
 * Practice reminders: gentle invitations at times the person chooses.
 *
 * While the app is open (or installed and running in the background) a reminder shows a silent
 * system notification and plays the person's own reminder cue, so the phone never beeps at them.
 * Where the browser supports scheduled notifications (Notification Triggers) they are also
 * scheduled ahead, and `remindersToIcs` exports them to the phone's calendar for when the app is
 * closed.
 */

import { REMINDER_PARAMS } from './params';

export interface Reminder {
  id: string;
  on: boolean;
  /** Local time, 24 h, "HH:MM". */
  time: string;
  /** Days of the week, 0 = Sunday. Empty means every day. */
  days: number[];
  /** The words of the invitation. */
  label: string;
  /** Program or session to open when tapped (optional). */
  open?: string | null;
}

export const DEFAULT_REMINDER_LABEL = 'A quiet moment is waiting for you.';

export function newReminder(id: string, time = '08:00'): Reminder {
  return { id, on: true, time, days: [], label: DEFAULT_REMINDER_LABEL, open: null };
}

export function parseTime(time: string): { h: number; m: number } | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  if (h > 23 || mm > 59) return null;
  return { h, m: mm };
}

export function sanitizeReminders(list: unknown): Reminder[] {
  if (!Array.isArray(list)) return [];
  const out: Reminder[] = [];
  for (const r of list as Partial<Reminder>[]) {
    if (!r || typeof r.id !== 'string' || typeof r.time !== 'string' || !parseTime(r.time)) continue;
    out.push({
      id: r.id,
      on: r.on !== false,
      time: r.time,
      days: Array.isArray(r.days) ? Array.from(new Set(r.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))).sort() : [],
      label: typeof r.label === 'string' && r.label.trim() ? r.label.slice(0, 120) : DEFAULT_REMINDER_LABEL,
      open: typeof r.open === 'string' ? r.open : null,
    });
  }
  return out;
}

/** Next time strictly after `after` that this reminder fires, in local time. Null if off. */
export function nextOccurrence(r: Reminder, after: Date): Date | null {
  if (!r.on) return null;
  const tm = parseTime(r.time);
  if (!tm) return null;
  for (let d = 0; d <= REMINDER_PARAMS.horizonDays; d++) {
    const c = new Date(after.getFullYear(), after.getMonth(), after.getDate() + d, tm.h, tm.m, 0, 0);
    if (c.getTime() <= after.getTime()) continue;
    if (r.days.length && !r.days.includes(c.getDay())) continue;
    return c;
  }
  return null;
}

/** The soonest reminder after `after`. */
export function nextReminder(list: Reminder[], after: Date): { reminder: Reminder; at: Date } | null {
  let best: { reminder: Reminder; at: Date } | null = null;
  for (const r of list) {
    const at = nextOccurrence(r, after);
    if (at && (!best || at < best.at)) best = { reminder: r, at };
  }
  return best;
}

const ICS_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const icsText = (s: string) => s.replace(/[\\,;]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
const pad = (n: number) => String(n).padStart(2, '0');

/** A calendar file with one weekly or daily repeating event per reminder, each with an alert. */
export function remindersToIcs(list: Reminder[], appName: string, now: Date): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//${appName}//Reminders//EN`, 'CALSCALE:GREGORIAN'];
  const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}00Z`;
  for (const r of list) {
    if (!r.on) continue;
    const at = nextOccurrence(r, now);
    const tm = parseTime(r.time);
    if (!at || !tm) continue;
    const start = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}T${pad(tm.h)}${pad(tm.m)}00`;
    const rule = r.days.length ? `RRULE:FREQ=WEEKLY;BYDAY=${r.days.map((d) => ICS_DAYS[d]).join(',')}` : 'RRULE:FREQ=DAILY';
    lines.push(
      'BEGIN:VEVENT', `UID:${r.id}@${appName.toLowerCase()}`, `DTSTAMP:${stamp}`, `DTSTART:${start}`, 'DURATION:PT10M', rule,
      `SUMMARY:${icsText(appName)}`, `DESCRIPTION:${icsText(r.label)}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(r.label)}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

export interface ReminderDeps {
  getReminders: () => Reminder[];
  /** Plays the reminder cue. */
  playCue: () => void;
  title: string;
  icon?: string;
  now?: () => Date;
}

type TriggerCtor = new (t: number) => unknown;

/**
 * Arms a timer for the next reminder while the app runs, and pre-schedules the coming week where
 * the browser supports scheduled notifications.
 */
export class ReminderService {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastCheck: Date;
  private readonly deps: ReminderDeps;
  constructor(deps: ReminderDeps) {
    this.deps = deps;
    this.lastCheck = this.now();
  }
  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  static permission(): NotificationPermission | 'unsupported' {
    return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
  }

  static async ask(): Promise<NotificationPermission | 'unsupported'> {
    if (typeof Notification === 'undefined') return 'unsupported';
    if (Notification.permission !== 'default') return Notification.permission;
    return Notification.requestPermission();
  }

  /** Re-arm after any change to the reminders. */
  refresh(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const now = this.now();
    // A reminder that came due while the device slept still fires, if only just missed.
    const missed = nextReminder(this.deps.getReminders(), this.lastCheck);
    if (missed && missed.at <= now && now.getTime() - missed.at.getTime() <= REMINDER_PARAMS.graceMs) this.fire(missed.reminder);
    this.lastCheck = now;
    const next = nextReminder(this.deps.getReminders(), now);
    if (!next) return;
    const ms = Math.min(REMINDER_PARAMS.maxTimerMs, next.at.getTime() - now.getTime());
    this.timer = setTimeout(() => this.refresh(), Math.max(1000, ms));
    void this.schedule();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private async registration(): Promise<ServiceWorkerRegistration | null> {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
    try {
      return (await navigator.serviceWorker.getRegistration()) ?? null;
    } catch {
      return null;
    }
  }

  fire(r: Reminder): void {
    this.deps.playCue();
    if (ReminderService.permission() !== 'granted') return;
    const opts: NotificationOptions = { body: r.label, tag: `reminder-${r.id}`, silent: true, ...(this.deps.icon ? { icon: this.deps.icon } : {}), data: { open: r.open ?? null } };
    void this.registration().then((reg) => {
      if (reg) return reg.showNotification(this.deps.title, opts);
      new Notification(this.deps.title, opts);
    }).catch(() => undefined);
  }

  /** Scheduled notifications for the coming week, where supported (Chrome's TimestampTrigger). */
  private async schedule(): Promise<void> {
    const Trigger = (globalThis as { TimestampTrigger?: TriggerCtor }).TimestampTrigger;
    if (!Trigger || ReminderService.permission() !== 'granted') return;
    const reg = await this.registration();
    if (!reg) return;
    try {
      const old = await reg.getNotifications({ includeTriggered: false } as GetNotificationOptions);
      for (const n of old) if (n.tag.startsWith('sched-')) n.close();
      let after = this.now();
      for (let i = 0; i < 14; i++) {
        const next = nextReminder(this.deps.getReminders(), after);
        if (!next) break;
        await reg.showNotification(this.deps.title, { body: next.reminder.label, tag: `sched-${next.reminder.id}-${next.at.getTime()}`, silent: true, showTrigger: new Trigger(next.at.getTime()) } as NotificationOptions);
        after = next.at;
      }
    } catch {
      /* scheduling is a bonus; the open-app timer still works */
    }
  }
}
