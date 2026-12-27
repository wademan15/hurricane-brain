/**
 * Headset integration: the feedback adapter (frames + mind view -> FeedbackInputs), session modes
 * started from the controller, the calibration minute reaching the engine, and the breath pacer
 * kept in step with the guide the person hears.
 */
import { describe, expect, it, vi } from 'vitest';
import type { MindView } from '../../mind';
import { createProfile } from '../../training';
import { DEFAULT_APP_SETTINGS, type AppSettings, type StoredSession } from '../../storage';
import type { SessionResults } from '../../results';
import { readRecording } from '../../device';
import type { FeedbackInputs } from '../../audio/feedback-types';
import { DEFAULT_HEADSET_FEEDBACK } from '../../audio/settings';
import { SessionController, type ControllerDeps } from '../session/controller';
import {
  eventKindsFor, feedbackInputs, FeedbackTracker, heartFrameEvents, modeAudioPatch, movement01, pacerPattern, breathTimingFor, sleepSoundscapeId,
} from '../session/feedback';
import { modeSessionSpec } from '../session/plan';
import { bedRecording } from '../../audio/library/beds';
import { librarySound } from '../../audio/library/catalog';
import { SLEEP_SOUNDSCAPES } from '../../sleep/ui/labels';
import { FakeEngine, fakeAudio, ManualSource } from './fakes';
import { headsetHeart } from './headsetFrames';

const mindView = (calm01: number | null, zone: MindView['zone'] = 'calm'): MindView => ({
  phase: 'tracking', calibration: { plannedS: 60, elapsedS: 60, leftS: 0, extended: false, validS: 60 }, result: null,
  index: { v: calm01 === null ? null : (calm01 - 0.5) * 4, why: calm01 === null ? 'insufficient_clean' : 'ok' },
  calm01: { v: calm01, why: calm01 === null ? 'insufficient_clean' : 'ok' },
  zone: calm01 === null ? null : zone, calmForS: 0, recoveries: 0, rewards: 0, zoneS: { calm: 0, neutral: 0, active: 0, unmeasured: 0 }, seconds: 70,
});

describe('feedback adapter (pure)', () => {
  it('maps measured values and leaves the rest null', () => {
    const h = headsetHeart(100, { hr: 61, beats: [99.4], level: 3, stillness: 0.9, hrDelta: -3, harmony: 0.7 });
    const i = feedbackInputs({ t: 100.5, mind: mindView(0.8), heart: h, lastBeatT: 99.4, sleep: null, focusDrivesIndex: false });
    expect(i).toMatchObject({ t: 100.5, mindIndex: 0.8, mindZone: 'calm', stillness: 0.9, movement: 0, heartBpm: 61, heartRelative: -3, heartBeats: true, breathHarmony: 0.7, rewards: [], recoveries: [], sleep: null });
  });
  it('a stale heart frame and a null mind give null inputs, never the last value', () => {
    const h = headsetHeart(100, { hr: 61 });
    const i = feedbackInputs({ t: 110, mind: mindView(null), heart: h, lastBeatT: 99, sleep: null, focusDrivesIndex: false });
    expect(i.mindIndex).toBeNull();
    expect(i.mindZone).toBeNull();
    expect(i.heartBpm).toBeNull();
    expect(i.stillness).toBeNull();
    expect(i.movement).toBeNull();
    expect(i.heartBeats).toBeNull();
    expect(i.breathHarmony).toBeNull();
  });
  it('no beats for a while: heartBeats false; no pulse source: false', () => {
    const h = headsetHeart(100);
    expect(feedbackInputs({ t: 100, mind: null, heart: h, lastBeatT: 90, sleep: null, focusDrivesIndex: false }).heartBeats).toBe(false);
    expect(feedbackInputs({ t: 100, mind: null, heart: { ...h, source: 'none' }, lastBeatT: 99.8, sleep: null, focusDrivesIndex: false }).heartBeats).toBe(false);
  });
  it('movement is a log scale of the body level, clamped', () => {
    expect(movement01(null)).toBeNull();
    expect(movement01(2)).toBe(0);
    expect(movement01(60)).toBe(1);
    expect(movement01(500)).toBe(1);
    const mid = movement01(Math.sqrt(3 * 60)) as number;
    expect(mid).toBeCloseTo(0.5, 6);
  });
  it('focus sessions drive the index from the optics focus level', () => {
    const h = headsetHeart(10, { focus: 75 });
    const i = feedbackInputs({ t: 10, mind: mindView(0.2), heart: h, lastBeatT: null, sleep: null, focusDrivesIndex: true });
    expect(i.mindIndex).toBe(0.75);
    expect(i.mindZone).toBeNull();
    expect(feedbackInputs({ t: 10, mind: mindView(0.2), heart: headsetHeart(10, { focus: null }), lastBeatT: null, sleep: null, focusDrivesIndex: true }).mindIndex).toBeNull();
  });
  it('reads every event source: body, heart rate zone (new low is a reward), optics', () => {
    const h = headsetHeart(5, {
      bodyEvents: [{ t: 4.2, kind: 'reward' }, { t: 4.5, kind: 'recovery' }],
      hrEvents: [{ t: 4.1, kind: 'new_low' }, { t: 4.3, kind: 'recovery' }, { t: 4.4, kind: 'reward' }],
      focusEvents: [{ t: 4.6, kind: 'boost' }, { t: 4.7, kind: 'recovery' }],
    });
    const ev = heartFrameEvents(h).map((e) => `${e.kind}:${e.type}:${e.t}`);
    expect(ev).toEqual(['still:reward:4.2', 'still:recovery:4.5', 'heart:reward:4.1', 'heart:recovery:4.3', 'heart:reward:4.4', 'focus:reward:4.6', 'focus:recovery:4.7']);
  });
});

describe('feedback tracker', () => {
  it('emits each event once, even when frames repeat it, and only the kinds of the session', () => {
    const tr = new FeedbackTracker({ kinds: eventKindsFor('heart', 'mind') });
    const f = headsetHeart(10, { hrEvents: [{ t: 9.5, kind: 'new_low' }], bodyEvents: [{ t: 9.6, kind: 'reward' }] });
    tr.pushFrame(f);
    tr.pushFrame({ ...f, t: 10.5 }); // the same event again
    tr.pushMind({ t: 9.7, kind: 'reward', calmForS: 5 }); // calm: not a heart-session kind
    const a = tr.build(11, null);
    expect(a.rewards).toEqual([{ kind: 'heart', t: 9.5 }]);
    const b = tr.build(12, null);
    expect(b.rewards).toEqual([]);
  });
  it('mind sessions play calm rewards and recoveries from the mind tracker', () => {
    const tr = new FeedbackTracker({ kinds: eventKindsFor('mind', 'heart') });
    tr.pushMind({ t: 70, kind: 'reward', calmForS: 5 });
    tr.pushMind({ t: 71, kind: 'recovery' });
    tr.pushMind({ t: 70, kind: 'reward', calmForS: 5 });
    const i = tr.build(72, mindView(0.9));
    expect(i.rewards).toEqual([{ kind: 'calm', t: 70 }]);
    expect(i.recoveries).toEqual([{ kind: 'calm', t: 71 }]);
  });
  it('is due at most once per second of frame time, and is deterministic', () => {
    const run = () => {
      const tr = new FeedbackTracker({ kinds: eventKindsFor('free', 'combined') });
      const out: FeedbackInputs[] = [];
      for (let k = 0; k < 40; k++) {
        const t = k * 0.25;
        const f = headsetHeart(t, { beats: k % 4 === 0 ? [t - 0.1] : [], level: 3 + k, bodyEvents: k === 20 ? [{ t, kind: 'reward' }] : [] });
        tr.pushFrame(f);
        if (tr.due(t)) out.push(tr.build(t, mindView(0.5 + k / 100, 'neutral')));
      }
      return out;
    };
    const a = run();
    expect(a).toHaveLength(10);
    expect(JSON.stringify(run())).toBe(JSON.stringify(a));
    expect(a.flatMap((x) => x.rewards ?? [])).toEqual([{ kind: 'still', t: 5 }]);
  });
  it('carries the sleep state', () => {
    const tr = new FeedbackTracker({ kinds: eventKindsFor('sleep', 'mind') });
    tr.setSleep({ asleep: true, wakeRise: 0 });
    expect(tr.build(1, null).sleep).toEqual({ asleep: true, wakeRise: 0 });
  });
});

describe('modes, pacer and soundscapes', () => {
  it('each mode sets its sound mode', () => {
    expect(modeAudioPatch('mind', null).feedback?.mode).toBe('mind');
    expect(modeAudioPatch('heart', null).feedback?.mode).toBe('heart');
    expect(modeAudioPatch('body', null).feedback?.mode).toBe('body');
    expect(modeAudioPatch('focus', null).feedback).toMatchObject({ mode: 'mind', mindInvert: true });
    expect(modeAudioPatch('timer', null).feedback?.outputMode).toBe('tracking_only');
    const b = modeAudioPatch('breath', modeSessionSpec({ mode: 'breath', durationS: 300, breathPattern: 'box' }).mode ?? null);
    expect(b.feedback?.mode).toBe('breath');
    expect(b.breathGuide?.pattern).toBe('box');
    // A night plays its recordings and drops well under a training session, and its soundscape steadily.
    const s = modeAudioPatch('sleep', null).feedback!;
    expect(s.mix!.recordings!).toBeLessThan(0.35);
    // Real recordings only: the computer-made drops are off and the soundscape comes from the library.
    expect(s.mix!.feedback!).toBe(0);
    expect(s.mix!.bed!).toBeGreaterThan(0);
    for (const o of SLEEP_SOUNDSCAPES) if (o.id !== 'silence') expect(librarySound(bedRecording(sleepSoundscapeId(o.id))!)?.category, o.id).toBe('nature');
    expect(bedRecording('silence')).toBeNull();
    expect(s.calmLevel).toBe(1);
    expect(modeAudioPatch('free', null)).toEqual({});
  });
  it("the person's \"At target\" choice reaches mind and focus sessions", () => {
    expect(modeAudioPatch('mind', null).feedback?.mindInvert).toBe(false);
    expect(modeAudioPatch('mind', null, true).feedback?.mindInvert).toBe(true);
    // Focus blooms by default; the same choice flips it.
    expect(modeAudioPatch('focus', null, true).feedback?.mindInvert).toBe(false);
    // A program keeps the person's own setting (its patch does not touch it).
    expect(modeAudioPatch('program', null, true).feedback).not.toHaveProperty('mindInvert');
  });
  it('the pacer pattern is the guide timing', () => {
    expect(pacerPattern(breathTimingFor('box', null, 6))).toEqual([4, 4, 4, 4]);
    expect(pacerPattern(breathTimingFor('478', null, 6))).toEqual([4, 7, 8, 0]);
    expect(pacerPattern(breathTimingFor('rate', null, 6))).toEqual([5, 0, 5, 0]);
  });
  it('every sleep soundscape id is a sound layer id', () => {
    for (const s of SLEEP_SOUNDSCAPES) expect(sleepSoundscapeId(s.id)).toBe(s.id);
    expect(sleepSoundscapeId('nope')).toBe('silence');
  });
  it('durations are clamped to whole seconds between 1 and 180 minutes', () => {
    expect(modeSessionSpec({ mode: 'timer', durationS: 5 }).mode?.durationS).toBe(60);
    expect(modeSessionSpec({ mode: 'timer', durationS: 1e9 }).mode?.durationS).toBe(180 * 60);
    expect(modeSessionSpec({ mode: 'timer', durationS: null }).mode?.durationS).toBeNull();
    expect(modeSessionSpec({ mode: 'body', durationS: 600 }).sessionType).toBe('body');
  });
});

// ---- through the controller ------------------------------------------------------------------

const profile = createProfile('local', '2026-01-01T00:00:00.000Z', 42);
const STREAMS = {
  eeg: { channels: ['TP9', 'AF7', 'AF8', 'TP10'], rate_hz: 256, bits: 12, model: 'Muse S Athena' },
  ppg: { channels: ['LO_NIR', 'LO_IR', 'LI_NIR', 'LI_IR', 'RI_NIR', 'RI_IR', 'RO_NIR', 'RO_IR'], rate_hz: 64 },
  motion: { rate_hz: 52 },
  chest_strap: null,
};

function setup(settings: Partial<AppSettings>, opts: { heart?: (t: number) => ReturnType<typeof headsetHeart> | null } = {}) {
  const engines: FakeEngine[] = [];
  const audios: ReturnType<typeof fakeAudio>[] = [];
  const saved = { sessions: [] as StoredSession[], results: [] as SessionResults[], recordings: [] as Uint8Array[] };
  const source = new ManualSource('muse');
  const d: ControllerDeps = {
    createEngine: () => {
      const e = new FakeEngine();
      engines.push(e);
      return e;
    },
    createAudio: () => {
      const a = fakeAudio();
      audios.push(a);
      return a.audio;
    },
    getSettings: () => ({ ...DEFAULT_APP_SETTINGS, replaySpeed: 'fast', ...settings }),
    getProfile: () => profile,
    persist: {
      saveRecording: async (_m, bytes) => { saved.recordings.push(bytes); },
      saveSession: async (s) => { saved.sessions.push(s); },
      sessionFinished: async () => {},
      saveResults: async (r) => { saved.results.push(r); return r; },
    },
    now: () => new Date('2026-03-01T10:00:00.000Z'),
    random: () => 0.5,
    bluetoothAvailable: () => true,
    replaySettleMs: 30,
    notifyMs: 0,
    museFactory: () => source,
  };
  const c = new SessionController(d);
  let idx = 0;
  const chunk = new Float32Array(48).fill(1);
  let nextHeart = 1;
  const feed = (n: number) => {
    for (let i = 0; i < n; i++) {
      source.emit('eeg', { firstIndex: idx, nSamples: 12, nChannels: 4, samples: chunk });
      idx += 12;
      const t = idx / 256;
      while (opts.heart && t >= nextHeart) {
        const f = opts.heart(nextHeart);
        if (f) engines.at(-1)!.inject(f);
        nextHeart += 1;
      }
    }
  };
  const connect = async () => {
    await c.connectMuse();
    source.emit('streams', STREAMS);
    await vi.waitFor(() => expect(c.getState().engine).toBe('ready'));
    feed(64);
  };
  return { c, engines, audios, saved, feed, connect };
}

describe('session modes through the controller', () => {
  it('a Body session sets the sound mode, sends feedback about once a second with each reward once, and ends on its timer', async () => {
    const h = setup({ calibration: { ...DEFAULT_APP_SETTINGS.calibration, lengthS: 30 } }, {
      heart: (t) => headsetHeart(t, { level: 3 + (t % 5), bodyEvents: t === 50 ? [{ t: 49.5, kind: 'reward' }] : [], beats: [t - 0.2] }),
    });
    await h.connect();
    await h.c.startMode({ mode: 'body', durationS: 60 });
    const s = h.c.getState().session!;
    expect(s.sessionType).toBe('body');
    expect(s.programName).toBe('Body');
    const au = h.audios.at(-1)!;
    expect(au.calls.settings).toContainEqual({ feedback: { mode: 'body' } });
    const seen: FeedbackInputs[] = [];
    h.c.subscribeFeedback((i) => seen.push(i));
    h.feed(1300); // ~61 s more
    await vi.waitFor(() => expect(h.c.getState().finished).not.toBeNull());
    expect(h.c.getState().finished?.completed).toBe(true);
    expect(h.saved.results[0].sessionType).toBe('body');
    expect(au.calls.feedback.length).toBeGreaterThan(50);
    expect(au.calls.feedback.length).toBeLessThan(65);
    const rewards = seen.flatMap((i) => i.rewards ?? []);
    expect(rewards).toEqual([{ kind: 'still', t: 49.5 }]);
    expect(seen.some((i) => i.movement !== null && i.heartBeats === true)).toBe(true);
    expect(au.calls.endSession).toBe(1);
  }, 30000);

  it('the calibration minute reaches the engine as calibration and heart baseline windows, and is recorded for the replay', async () => {
    const h = setup({ calibration: { ...DEFAULT_APP_SETTINGS.calibration, lengthS: 30 }, soundOn: false });
    await h.connect();
    await h.c.startMode({ mode: 'mind', durationS: null });
    h.feed(900); // ~45 s
    const e = h.engines.at(-1)!;
    const r = h.c.getState().session?.mind?.result;
    expect(r?.status).toBe('done');
    expect(e.calibrations).toEqual([[r!.tStart, r!.tEnd]]);
    expect(e.baselines).toEqual([[r!.tStart, r!.tEnd]]);
    await h.c.stop();
    const parsed = readRecording(h.saved.recordings.at(-1)!);
    const calls = parsed.records.filter((x) => x.kind === 'note' && (x.json as { type: string }).type === 'engine').map((x) => (x as { json: { call: { op: string } } }).json.call.op);
    expect(calls).toEqual(['rest', 'calibration', 'baseline']);
  }, 30000);

  it('a Breath session gives the engine the pacer the person hears, follows a settings change, and turns it off at the end', async () => {
    let settings: Partial<AppSettings> = { soundOn: true };
    const h = setup({});
    // getSettings reads the live object so a settings change can be simulated.
    (h.c as unknown as { deps: ControllerDeps }).deps.getSettings = () => ({ ...DEFAULT_APP_SETTINGS, replaySpeed: 'fast', ...settings });
    await h.connect();
    await h.c.startMode({ mode: 'breath', durationS: 300, breathPattern: 'box' });
    const e = h.engines.at(-1)!;
    expect(e.pacerPatterns.at(-1)).toEqual([4, 4, 4, 4]);
    // The screen shows the same guide, from the first breath.
    expect(h.c.getState().session?.breathGuide?.timing).toEqual({ inS: 4, holdInS: 4, outS: 4, holdOutS: 4 });
    expect(h.c.breathNow()).toMatchObject({ stage: 'in' });
    const au = h.audios.at(-1)!;
    expect(au.calls.settings).toContainEqual({ feedback: { mode: 'breath' }, breathGuide: { pattern: 'box' } });
    // The person changes their own breath settings: the session's chosen pattern still wins, and the engine is told again.
    settings = { soundOn: true, headsetFeedback: { ...DEFAULT_HEADSET_FEEDBACK, breath: { ...DEFAULT_HEADSET_FEEDBACK.breath, pattern: '478' } } };
    h.c.applyAudioSettings();
    expect(e.pacerPatterns.at(-1)).toEqual([4, 4, 4, 4]);
    expect(au.calls.settings.at(-1)).toEqual({ feedback: { mode: 'breath' }, breathGuide: { pattern: 'box' } });
    await h.c.stop();
    expect(h.c.breathNow()).toBeNull();
    expect(e.pacerPatterns.at(-1)).toBeNull();
  }, 30000);

  it('the free breath guide sends the pattern the guide plays', async () => {
    const h = setup({ soundOn: false, headsetFeedback: { ...DEFAULT_HEADSET_FEEDBACK, breath: { ...DEFAULT_HEADSET_FEEDBACK.breath, pattern: 'rate' } } });
    await h.connect();
    await h.c.startFree();
    h.c.setFreeBreathGuide(6);
    expect(h.engines.at(-1)!.pacerPatterns.at(-1)).toEqual([5, 0, 5, 0]);
    h.c.setFreeBreathGuide(null);
    expect(h.engines.at(-1)!.pacerPatterns.at(-1)).toBeNull();
    await h.c.stop();
  });

  it('a Focus session marks the whole session as effort, and needs Athena optics', async () => {
    const h = setup({ soundOn: false });
    await h.connect();
    await h.c.startMode({ mode: 'focus', durationS: null });
    expect(h.engines.at(-1)!.opticsEffort).toEqual([true]);
    await h.c.stop();
    expect(h.engines.at(-1)!.opticsEffort).toEqual([true, null]);
  });

  it('Timer is tracking only; Heart works with the headset pulse alone', async () => {
    const h = setup({});
    await h.connect();
    await h.c.startMode({ mode: 'timer', durationS: 600 });
    expect(h.audios.at(-1)!.calls.settings).toContainEqual({ feedback: { outputMode: 'tracking_only' } });
    await h.c.stop();
    await h.c.startMode({ mode: 'heart', durationS: 600 });
    expect(h.c.getState().session?.sessionType).toBe('heart');
    await h.c.stop();
  });
});
