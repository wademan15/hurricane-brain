import { describe, expect, it, vi } from 'vitest';
import { MemoryBackend, Storage, DEFAULT_APP_SETTINGS, DEFAULT_SLEEP_SETTINGS, type RecordingMeta, type StoredSession } from '../../storage';
import { SleepAdapter } from '../adapter';
import { SleepStore } from '../store';
import { analyseFrames } from '../session';
import { expand, synthFrames } from './synthetic';
import { SessionController, type ControllerDeps } from '../../ui/session/controller';
import { FakeEngine, fakeAudio, ManualSource } from '../../ui/test/fakes';
import { createProfile } from '../../training';

// Synthetic nights take a few seconds each to generate.
vi.setConfig({ testTimeout: 60_000 });

const night = (id: string, profileId: string, startedAt: string, stages = expand([['wake', 10], ['light', 20], ['deep', 20]])) => ({
  ...analyseFrames(synthFrames(stages, { seed: 1 }), { tStart: 0, startedAt, settings: DEFAULT_SLEEP_SETTINGS }, stages.length * 30),
  id, profileId,
});

describe('sleep settings', () => {
  it('older saved settings get the sleep defaults, and a partial sleep block is filled in', async () => {
    const kv = new MemoryBackend();
    const st = new Storage(kv);
    const { sleep: _drop, ...old } = DEFAULT_APP_SETTINGS;
    void _drop;
    await kv.put('settings', 'app', old);
    expect((await st.loadSettings()).sleep).toEqual(DEFAULT_SLEEP_SETTINGS);
    await kv.put('settings', 'app', { ...old, sleep: { wakeAt: '06:15' } });
    const s = await st.loadSettings();
    expect(s.sleep.wakeAt).toBe('06:15');
    expect(s.sleep.smartFade).toBe(true);
    expect(s.sleep.keepRaw).toBe(false);
  });
});

describe('SleepStore', () => {
  it('saves, lists newest first per person, gives the usual heart rate from three nights, deletes', async () => {
    const store = new SleepStore(new MemoryBackend());
    await store.save(night('a', 'p1', '2026-11-01T22:00:00'));
    await store.save(night('b', 'p1', '2026-11-03T22:00:00'));
    await store.save(night('c', 'p2', '2026-11-02T22:00:00'));
    expect((await store.list('p1')).map((n) => n.id)).toEqual(['b', 'a']);
    expect((await store.list()).map((n) => n.id)).toEqual(['b', 'c', 'a']);
    expect(await store.usualHr('p1')).toBeNull();
    await store.save(night('d', 'p1', '2026-11-04T22:00:00'));
    expect(await store.usualHr('p1')).toBeGreaterThan(50);
    const got = await store.get('a');
    expect(got?.epochs.length).toBe(50);
    await store.delete('a');
    expect(await store.get('a')).toBeNull();
  });

  it('a night record stays small: per-epoch features, no raw samples', () => {
    const n = night('x', 'p', '2026-11-01T22:00:00', expand([['light', 960]])); // 8 hours
    const bytes = JSON.stringify(n).length;
    expect(bytes).toBeLessThan(3_000_000);
    expect(n.rawKept).toBe(false);
  });
});

function session(id: string, recordingId: string | null): StoredSession {
  return { id, recordingId } as unknown as StoredSession;
}

describe('SleepAdapter', () => {
  const meta = (id: string): RecordingMeta => ({ id, createdAt: '', endedAt: null, durationS: null, bytes: 0, headset: null, hasHeart: false, sessions: [], label: '', imported: false });

  it('stages the frames it is handed, saves the night, and drops the raw recording when raw keep is off', async () => {
    const kv = new MemoryBackend();
    const st = new Storage(kv);
    await st.saveRecording(meta('r1'), new Uint8Array(10));
    await st.saveSession(session('s1', 'r1'));
    const outputs: unknown[] = [];
    const a = new SleepAdapter({ settings: () => DEFAULT_SLEEP_SETTINGS, profileId: () => 'p1', storage: st, onOutput: (o) => outputs.push(o) });
    await a.prepare();
    a.begin({ sessionId: 's1', tStart: 0, startedAt: '2026-11-01T22:00:00', recordingId: 'r1' });
    expect(a.getState().running).toBe(true);
    for (const f of synthFrames(expand([['wake', 6], ['light', 10]]), { seed: 2 })) a.push(f);
    await a.end({ tEnd: 480, endedAt: '2026-11-01T22:08:00', session: session('s1', 'r1') });
    const saved = await a.store.get('n_s1');
    expect(saved?.staged.length).toBe(16);
    expect(saved?.recordingId).toBeNull();
    expect(outputs.length).toBeGreaterThan(100);
    expect(await st.getRecordingBytes('r1')).toBeNull();
    expect((await st.getSession('s1'))?.recordingId).toBeNull();
    expect(a.getState()).toMatchObject({ running: false, lastNightId: 'n_s1' });
  });

  it('keeps a recording another session still uses, and keeps raw when the setting is on', async () => {
    const st = new Storage(new MemoryBackend());
    await st.saveRecording(meta('r1'), new Uint8Array(10));
    await st.saveSession(session('other', 'r1'));
    const a = new SleepAdapter({ settings: () => DEFAULT_SLEEP_SETTINGS, profileId: () => 'p', storage: st });
    a.begin({ sessionId: 's1', tStart: 0, startedAt: '2026-11-01T22:00:00', recordingId: 'r1' });
    await a.end({ tEnd: 60, endedAt: '', session: session('s1', 'r1') });
    expect(await st.getRecordingBytes('r1')).not.toBeNull();

    const b = new SleepAdapter({ settings: () => ({ ...DEFAULT_SLEEP_SETTINGS, keepRaw: true }), profileId: () => 'p', storage: st });
    b.begin({ sessionId: 's2', tStart: 0, startedAt: '2026-11-02T22:00:00', recordingId: 'r2' });
    await b.end({ tEnd: 60, endedAt: '', session: null });
    expect((await b.store.get('n_s2'))?.recordingId).toBe('r2');
  });
});

describe('controller wiring', () => {
  it('startSleep runs a free session, hands every frame to the hooks, and ends them when the session stops', async () => {
    const source = new ManualSource('muse');
    const engines: FakeEngine[] = [];
    const deps: ControllerDeps = {
      createEngine: () => {
        const e = new FakeEngine();
        engines.push(e);
        return e;
      },
      createAudio: () => fakeAudio().audio,
      getSettings: () => ({ ...DEFAULT_APP_SETTINGS, soundOn: false }),
      getProfile: () => createProfile('local', '2026-01-01T00:00:00.000Z', 42),
      persist: { saveRecording: async () => {}, saveSession: async () => {}, sessionFinished: async () => {} },
      now: () => new Date('2026-03-01T22:00:00.000Z'),
      random: () => 0.5,
      bluetoothAvailable: () => true,
      museFactory: () => source,
      notifyMs: 0,
    };
    const c = new SessionController(deps);
    await c.connectMuse();
    source.emit('streams', { eeg: { channels: ['TP9', 'AF7', 'AF8', 'TP10'], rate_hz: 256, bits: 12, model: 'Muse 2' }, ppg: null, motion: null, chest_strap: null });
    await vi.waitFor(() => expect(c.getState().engine).toBe('ready'));
    const calls = { begin: 0, push: 0, end: 0 };
    let begun = null as { sessionId: string; recordingId: string | null } | null;
    await c.startSleep({
      begin: (info) => {
        calls.begin++;
        begun = info;
      },
      push: () => {
        calls.push++;
      },
      end: async (info) => {
        calls.end++;
        expect(info.session?.id).toBe(begun?.sessionId);
      },
    });
    expect(c.getState().session?.kind).toBe('free');
    const chunk = new Float32Array(48).fill(1);
    for (let i = 0; i < 100; i++) source.emit('eeg', { firstIndex: i * 12, nSamples: 12, nChannels: 4, samples: chunk });
    await vi.waitFor(() => expect(calls.push).toBeGreaterThan(0));
    await c.stop();
    expect(calls).toMatchObject({ begin: 1, end: 1 });
    expect(begun?.recordingId).toMatch(/^r_/);
    // A later ordinary session does not reach the sleep hooks.
    const pushes = calls.push;
    await c.startFree();
    for (let i = 100; i < 200; i++) source.emit('eeg', { firstIndex: i * 12, nSamples: 12, nChannels: 4, samples: chunk });
    await c.stop();
    expect(calls.push).toBe(pushes);
  });
});
