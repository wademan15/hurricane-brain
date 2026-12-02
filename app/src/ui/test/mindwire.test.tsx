/**
 * Calibration minute, mind index, sturdier fit check and results: pure fit functions, layout
 * rendering, and the controller wiring (live session -> results saved -> replay gives the same).
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { SlowFrame } from '../../engine/frames';
import type { SessionResults } from '../../results';
import { createProfile } from '../../training';
import { heartFrame, slowFrame } from '../../training/test-fixtures';
import { DEFAULT_APP_SETTINGS, type AppSettings, type RecordingMeta, type StoredSession } from '../../storage';
import { FitCoach, fixesFor } from '../components/FitCoach';
import { calibrationLines, MindStatus } from '../components/MindStatus';
import { SessionResultsView, timelineRuns } from '../components/ResultsView';
import { SessionController, type ControllerDeps } from '../session/controller';
import { batteryLevel, NO_CONTACT_WATCH, NO_HOLD, pulseView, stepContactWatch, stepFitHold } from '../state/fit';
import { buildRecording, FakeEngine, fakeAudio, ManualSource } from './fakes';
import { readRecording } from '../../device';
import { freeSessionSpec, type SessionSpec } from '../session/plan';
import { mindConfigFor } from '../../mind';

describe('sturdier fit check', () => {
  it('muscle tension above the limit is not "good", and restarts the hold', () => {
    let h = NO_HOLD;
    for (let t = 1; t <= 5; t += 0.25) h = stepFitHold(h, slowFrame(t, { emgDb: 2 }), 8);
    expect(h.goodForS).toBe(4);
    h = stepFitHold(h, slowFrame(5.25, { emgDb: 12 }), 8);
    expect(h.goodSinceT).toBeNull();
    // Without a limit (the old behaviour) muscle does not matter.
    expect(stepFitHold(NO_HOLD, slowFrame(1, { emgDb: 12 })).goodSinceT).toBe(1);
  });
  it('names the tension in the fixes and shows the pulse sensor quality when a pulse stream exists', () => {
    const f = slowFrame(5, { emgDb: 12 });
    expect(fixesFor(f.quality[0], 8).join(' ')).toMatch(/Muscle tension is high/);
    expect(pulseView(heartFrame(1))).toBeNull(); // chest strap, no ppg_quality
    const ppg = { ...heartFrame(1), source: 'headset_ppg' as const };
    expect(pulseView(ppg)?.quality.v).toBeNull();
    const withQ = { ...ppg, ppg_quality: { v: 0.8, se: null, why: 'ok' as const } };
    expect(pulseView(withQ)?.quality.v).toBe(0.8);
    const html = renderToStaticMarkup(<FitCoach slow={f} hold={NO_HOLD} requiredS={10} good={false} smallHead={false} maxEmgDb={8} pulse={pulseView(withQ)} required />);
    expect(html).toContain('tense');
    expect(html).toContain('quality 80%');
    expect(html).toContain('required');
  });
  it('a sensor unusable for longer than the limit is reported lost, and clears on the first usable frame', () => {
    const bad = (t: number): SlowFrame => {
      const f = slowFrame(t);
      return { ...f, quality: f.quality.map((q) => (q.name === 'TP9' ? { ...q, usable: false, why: 'bad_contact' as const } : q)) };
    };
    let w = NO_CONTACT_WATCH;
    for (let t = 0; t < 9.9; t += 0.25) w = stepContactWatch(w, bad(t), 10);
    expect(w.lost).toEqual([]);
    w = stepContactWatch(w, bad(10), 10);
    expect(w.lost).toEqual(['TP9']);
    w = stepContactWatch(w, slowFrame(10.25), 10);
    expect(w.lost).toEqual([]);
    // A gap in frames restarts the count.
    w = stepContactWatch(stepContactWatch(NO_CONTACT_WATCH, bad(0), 3), bad(5), 3);
    expect(w.lost).toEqual([]);
  });
  it('battery levels', () => {
    expect(batteryLevel(null, 20)).toBeNull();
    expect(batteryLevel(50, 20)).toBeNull();
    expect(batteryLevel(20, 20)).toBe('low');
    expect(batteryLevel(9, 20)).toBe('critical');
  });
});

const profile = createProfile('local', '2026-01-01T00:00:00.000Z', 42);

function deps(source: ManualSource, settings: Partial<AppSettings>) {
  const engines: FakeEngine[] = [];
  const saved = { sessions: [] as StoredSession[], results: [] as SessionResults[], recordings: [] as { meta: RecordingMeta; bytes: Uint8Array }[], reflections: [] as unknown[] };
  const d: ControllerDeps = {
    createEngine: () => {
      const e = new FakeEngine();
      // Calm for 10 s, then active for 10 s, after a varied calibration.
      e.hook = (f) => {
        const s = Math.floor(f.t);
        const alpha = s < 34 ? 3 + Math.sin(s) * 0.5 : (s - 34) % 20 < 10 ? 8 : -2;
        return slowFrame(f.t, { bands: { alpha, theta: 1, beta: 0 } });
      };
      engines.push(e);
      return e;
    },
    createAudio: () => fakeAudio().audio,
    getSettings: () => ({ ...DEFAULT_APP_SETTINGS, replaySpeed: 'fast', ...settings }),
    getProfile: () => profile,
    persist: {
      saveRecording: async (meta, bytes) => { saved.recordings.push({ meta, bytes }); },
      saveSession: async (s) => { saved.sessions.push(s); },
      sessionFinished: async () => {},
      saveResults: async (r) => { saved.results.push(r); return r; },
      saveReflection: async (id, r) => { saved.reflections.push({ id, r }); },
    },
    now: () => new Date('2026-03-01T10:00:00.000Z'),
    random: () => 0.5,
    bluetoothAvailable: () => true,
    replaySettleMs: 30,
    notifyMs: 0,
    museFactory: () => source,
  };
  return { d, engines, saved };
}

describe('calibration minute and results through the controller', () => {
  it('calibrates at the start of a free session, tracks the mind index, saves results, and a replay gives the same', async () => {
    const source = new ManualSource('muse');
    const settings: Partial<AppSettings> = { calibration: { ...DEFAULT_APP_SETTINGS.calibration, lengthS: 30 }, soundOn: false };
    const h = deps(source, settings);
    const c = new SessionController(h.d);
    await c.connectMuse();
    source.emit('streams', { eeg: { channels: ['TP9', 'AF7', 'AF8', 'TP10'], rate_hz: 256, bits: 12, model: 'Muse 2' }, ppg: null, motion: null, chest_strap: null });
    await vi.waitFor(() => expect(c.getState().engine).toBe('ready'));
    let idx = 0;
    const chunk = new Float32Array(48).fill(1);
    const feed = (n: number) => {
      for (let i = 0; i < n; i++) {
        source.emit('eeg', { firstIndex: idx, nSamples: 12, nChannels: 4, samples: chunk });
        idx += 12;
      }
    };
    feed(64); // 3 s
    await c.startFree();
    const minds: string[] = [];
    const off = c.subscribeMind((e) => minds.push(e.kind));
    feed(213); // ~10 s in
    expect(c.getState().session?.mind?.phase).toBe('calibrating');
    expect(c.getState().session?.mind?.calibration.leftS).toBeGreaterThan(15);
    feed(1200); // to ~70 s
    const v = c.getState().session?.mind;
    expect(v?.phase).toBe('tracking');
    expect(v?.result?.status).toBe('done');
    expect(minds).toContain('calibration_done');
    expect(minds).toContain('reward');
    off();
    await c.stop();
    const fin = c.getState().finished!;
    expect(fin.results?.mind?.calibratingS).toBe(30);
    expect(fin.results?.mind?.recoveries).toBeGreaterThan(0);
    expect(h.saved.results).toHaveLength(1);
    expect(h.saved.results[0].sessionId).toBe(fin.sessionId);
    expect(h.saved.results[0].heart).toBeNull(); // no heart stream: not measured, not zero
    expect(h.saved.sessions[0].id).toBe(fin.sessionId);

    await c.submitReflection(72);
    expect(c.getState().finished?.results?.reflection?.label).toBe('calm');
    expect(h.saved.reflections).toHaveLength(1);

    // The mind config was fixed at the start and written into the recording with the session spec.
    const parsed = readRecording(h.saved.recordings.at(-1)!.bytes);
    const startNote = parsed.records.find((x) => x.kind === 'note' && (x.json as { type: string }).type === 'session_start');
    const spec = (startNote as { json: { spec: SessionSpec } }).json.spec;
    expect(spec.mind?.calibration).toMatchObject({ on: true, lengthS: 30 });
    expect(spec.mind?.mind).toEqual(DEFAULT_APP_SETTINGS.mind);
  }, 20000);
});

describe('replay', () => {
  it('rebuilds the mind tracker from the recorded spec, whatever the current settings, and gives the same results every time', async () => {
    const mind = mindConfigFor({ sessionType: 'free', calibration: { lengthS: 30 } });
    const spec = { ...freeSessionSpec(), mind };
    const bytes = buildRecording({
      seconds: 8,
      notes: [
        { afterInput: 3, json: { type: 'session_start', id: 's_m', t: 1, spec, startedAt: '2026-01-01T00:00:01.000Z', programName: 'Free session' } },
        { afterInput: 600, json: { type: 'session_end', id: 's_m', t: 6, completed: true } },
      ],
    });
    const out: string[] = [];
    for (const lengthS of [60, 120]) {
      const r = deps(new ManualSource('muse'), { calibration: { ...DEFAULT_APP_SETTINGS.calibration, lengthS } });
      const c = new SessionController(r.d);
      await c.startReplay(bytes, { label: 'fixture', sessionId: 's_m', speed: 'fast' });
      await vi.waitFor(() => expect(c.getState().replay?.ended).toBe(true), { timeout: 5000 });
      const res = c.getState().finished?.results;
      expect(res?.mind?.calibration).toBeNull(); // still inside the 30 s calibration when it ended
      expect(res?.mind?.calibratingS).toBeGreaterThan(0);
      expect(r.saved.results).toHaveLength(0); // a replay saves nothing
      out.push(JSON.stringify(res));
      await c.closeReplay();
    }
    expect(out[1]).toBe(out[0]);
  });
});

describe('results and mind layout', () => {
  const base: SessionResults = {
    schema: 1, sessionId: 's', profileId: 'p', startedAt: '2026-11-28T10:00:00.000Z', endedAt: null, kind: 'free', programId: null, programName: 'Free session',
    sessionType: 'free', completed: true, durationS: 120, mind: null, heart: null, body: null, breath: null, alignment: null, reflection: null,
    totals: { minutes: 2, recoveries: 0, rewards: 0, pctCalm: null, pctStill: null, harmony: null, pctHarmonyHigh: null },
  };
  it('leaves every unmeasured part off the screen, never 0%', () => {
    const html = renderToStaticMarkup(<SessionResultsView results={base} />);
    expect(html).not.toContain('not measured in this session');
    expect(html).not.toContain('Calm, neutral and active');
    expect(html).not.toMatch(/>0%</);
  });
  it('shows zones, timeline and heart history', () => {
    const r: SessionResults = {
      ...base,
      mind: {
        measuredS: 90, calmS: 45, neutralS: 30, activeS: 15, unmeasuredS: 0, calibratingS: 30, pctCalm: 50, pctNeutral: 100 / 3, pctActive: 100 / 6,
        recoveries: 2, rewards: 4, longestCalmS: 20, rewardTimes: [40], recoveryTimes: [60], timeline: 'k'.repeat(30) + 'c'.repeat(45) + 'n'.repeat(30) + 'a'.repeat(15), calibration: null,
      },
      heart: { measuredS: 100, avgBpm: 62, highBpm: 70, lowBpm: 55, history: { highBpm: 80, lowBpm: 58, sessions: 3 }, newHigh: false, newLow: true },
    };
    const html = renderToStaticMarkup(<SessionResultsView results={r} onReflect={() => {}} />);
    expect(html).toContain('50%');
    expect(html).toContain('mind-timeline');
    expect(html).toContain('your lowest so far');
    expect(html).toContain('How refreshed do you feel?');
    expect(timelineRuns('kkcca')).toEqual([{ ch: 'k', start: 0, len: 2 }, { ch: 'c', start: 2, len: 2 }, { ch: 'a', start: 4, len: 1 }]);
  });
  it('the live mind line shows the calibration countdown, then the zone, and plain calibration sentences', () => {
    const calibrating = renderToStaticMarkup(<MindStatus showNumbers={false} mind={{ phase: 'calibrating', calibration: { plannedS: 60, elapsedS: 20, leftS: 40, extended: false, validS: 18 }, result: null, index: { v: null, why: 'warming_up' }, calm01: { v: null, why: 'warming_up' }, zone: null, calmForS: 0, recoveries: 0, rewards: 0, zoneS: { calm: 0, neutral: 0, active: 0, unmeasured: 0 }, seconds: 20 }} />);
    expect(calibrating).toContain('40 more seconds');
    const result = { status: 'done' as const, tStart: 0, tEnd: 60, plannedS: 60, usedS: 60, validS: 60, baselineSource: 'today' as const, mind: { median: 1, scale: 1, n: 60 }, today: {}, differs: true,
      comparisons: [{ measure: 'alpha' as const, today: { median: 1, scale: 1, n: 60 }, profile: { field: 'x', mean: 5, sd: 1, n: 10, eyes: 'closed' as const, at: null }, diffSd: -4, differs: true, direction: 'lower' as const }] };
    expect(calibrationLines({ result }).join(' ')).toMatch(/alpha rhythm is lower than your usual/);
    const tracking = renderToStaticMarkup(<MindStatus showNumbers mind={{ phase: 'tracking', calibration: { plannedS: 60, elapsedS: 60, leftS: 0, extended: false, validS: 60 }, result, index: { v: 0.8, why: 'ok' }, calm01: { v: 0.7, why: 'ok' }, zone: 'calm', calmForS: 6, recoveries: 1, rewards: 1, zoneS: { calm: 6, neutral: 0, active: 0, unmeasured: 0 }, seconds: 66 }} />);
    expect(tracking).toContain('Mind: Calm');
    expect(tracking).toContain('1 recovery');
  });
});
