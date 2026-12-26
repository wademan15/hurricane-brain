import { describe, expect, it } from 'vitest';
import { CUE_LIMITS } from './params';
import { CUE_CONTOURS, CUE_EVENT_IDS, CUE_VOICES, DEFAULT_CUE_SETTINGS, sanitizeCueSettings, type CueSound } from './settings';
import { cueDurationS, renderCue } from './synth';
import { cueEventsFor, type CueWatchState } from './bridge';
import { nextOccurrence, nextReminder, remindersToIcs, sanitizeReminders, type Reminder } from './reminders';

const SR = 24000;
const base: CueSound = DEFAULT_CUE_SETTINGS.events.reminder;

/** Energy fraction above `hz` by a naive DFT over a few frames (enough for a bound). */
function highFraction(x: Float32Array, hz: number): number {
  const N = 2048;
  let hi = 0;
  let all = 0;
  for (let off = Math.round(SR * 0.5); off + N < x.length; off += N * 4) {
    for (let k = 1; k < N / 2; k += 2) {
      let re = 0;
      let im = 0;
      for (let n = 0; n < N; n++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N);
        const a = (2 * Math.PI * k * n) / N;
        re += x[off + n] * w * Math.cos(a);
        im -= x[off + n] * w * Math.sin(a);
      }
      const p = re * re + im * im;
      all += p;
      if ((k * SR) / N > hz) hi += p;
    }
  }
  return all > 0 ? hi / all : 0;
}

describe('cue sounds are safety signals', () => {
  const sounds: CueSound[] = [];
  for (const voice of CUE_VOICES) for (const contour of CUE_CONTOURS) sounds.push({ ...base, voice, contour });

  it('start and end at silence, never exceed the ceiling, and arrive slowly', () => {
    for (const s of sounds) {
      const x = renderCue({ ...s, volume: 1, onsetS: 0 }, SR);
      expect(x.length).toBe(Math.round(cueDurationS({ ...s, onsetS: 0 }) * SR));
      expect(x[0]).toBe(0);
      expect(Math.abs(x[x.length - 1])).toBeLessThan(1e-6);
      let peak = 0;
      for (const v of x) peak = Math.max(peak, Math.abs(v));
      expect(peak).toBeLessThanOrEqual(CUE_LIMITS.maxPeak + 1e-6);
      // Even with the shortest onset asked for, the first 100 ms stay far below the peak.
      let early = 0;
      for (let i = 0; i < SR * 0.1; i++) early = Math.max(early, Math.abs(x[i]));
      expect(early).toBeLessThan(peak * 0.25);
    }
  });

  it('have no sudden steps', () => {
    for (const s of sounds) {
      const x = renderCue({ ...s, volume: 1 }, SR);
      let step = 0;
      for (let i = 1; i < x.length; i++) step = Math.max(step, Math.abs(x[i] - x[i - 1]));
      expect(step).toBeLessThan(CUE_LIMITS.maxPeak * 0.25);
    }
  });

  it('stay warm: almost no energy above 3 kHz, even at the brightest setting and highest pitch', () => {
    for (const voice of CUE_VOICES) {
      const x = renderCue({ ...base, voice, warmth: 0, pitchSt: CUE_LIMITS.maxPitchSt, volume: 1 }, SR);
      expect(highFraction(x, 3000)).toBeLessThan(0.01);
    }
  });

  it('render the same samples every time (rule 4)', () => {
    const a = renderCue(base, SR);
    const b = renderCue(base, SR);
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('follow volume and silence at zero', () => {
    const x = renderCue({ ...base, volume: 0 }, SR);
    expect(x.every((v) => v === 0)).toBe(true);
  });
});

describe('cue settings', () => {
  it('fill defaults and clamp anything unsafe', () => {
    const s = sanitizeCueSettings({ events: { fit: { onsetS: 0, pitchSt: 40, voice: 'siren' as never, volume: 9 } } });
    expect(s.events.fit.onsetS).toBe(CUE_LIMITS.minOnsetS);
    expect(s.events.fit.pitchSt).toBe(CUE_LIMITS.maxPitchSt);
    expect(s.events.fit.voice).toBe(DEFAULT_CUE_SETTINGS.events.fit.voice);
    expect(s.events.fit.volume).toBe(1);
    for (const id of CUE_EVENT_IDS) expect(s.events[id]).toBeDefined();
  });
});

describe('in-session cues', () => {
  const st = (o: Partial<CueWatchState> = {}): CueWatchState => ({ sessionId: 's', heard: true, settled: false, blockIndex: 0, checkFit: false, battery: 50, completed: false, ...o });
  it('fire on block change, fit, low battery and completion only', () => {
    expect(cueEventsFor(st(), st(), 20)).toEqual([]);
    expect(cueEventsFor(st(), st({ blockIndex: 1 }), 20)).toEqual(['block']);
    expect(cueEventsFor(st(), st({ checkFit: true }), 20)).toEqual(['fit']);
    expect(cueEventsFor(st({ heard: false }), st(), 20)).toEqual(['listening']);
    expect(cueEventsFor(st(), st({ settled: true, blockIndex: 1 }), 20)).toEqual(['ready', 'block']);
    expect(cueEventsFor(st({ sessionId: null, heard: false }), st({ settled: true }), 20)).toEqual([]);
    expect(cueEventsFor(st({ battery: 21 }), st({ battery: 19 }), 20)).toEqual(['battery']);
    expect(cueEventsFor(st({ battery: 19 }), st({ battery: 18 }), 20)).toEqual([]);
    expect(cueEventsFor(st(), st({ completed: true, blockIndex: 3 }), 20)).toEqual(['session_end']);
    expect(cueEventsFor(st({ sessionId: null }), st({ blockIndex: 2 }), 20)).toEqual([]);
  });
});

describe('reminders', () => {
  const r: Reminder = { id: 'a', on: true, time: '07:30', days: [1, 3, 5], label: 'Hello', open: null };
  it('find the next time on the chosen days', () => {
    const tue = new Date(2026, 11, 1, 9, 0); // Tuesday
    const n = nextOccurrence(r, tue) as Date;
    expect(n.getDay()).toBe(3);
    expect(n.getHours()).toBe(7);
    expect(n.getMinutes()).toBe(30);
    expect(nextOccurrence({ ...r, days: [] }, tue)?.getDate()).toBe(2);
    expect(nextOccurrence({ ...r, on: false }, tue)).toBeNull();
    const both = nextReminder([r, { ...r, id: 'b', time: '10:00', days: [] }], tue);
    expect(both?.reminder.id).toBe('b');
  });
  it('drop malformed entries', () => {
    expect(sanitizeReminders([{ id: 'x', time: '25:00' }, r, null, { id: 'y', time: '06:00', days: [9, 2, 2] }]).map((x) => [x.id, x.days])).toEqual([['a', [1, 3, 5]], ['y', [2]]]);
  });
  it('export to a calendar with a repeating alert', () => {
    const ics = remindersToIcs([r], 'Cohereah', new Date(2026, 11, 1, 9, 0));
    expect(ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR');
    expect(ics).toContain('BEGIN:VALARM');
    expect(ics).toContain('DTSTART:20261202T073000');
  });
});
