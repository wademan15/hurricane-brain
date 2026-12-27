import { describe, expect, it, vi } from 'vitest';
import { createProfile } from '../../training';
import { DEFAULT_APP_SETTINGS, sessionSummaryCsv, type AppSettings, type RecordingMeta, type StoredSession } from '../../storage';
import { SessionController, type ControllerDeps } from '../session/controller';
import { FakeEngine, fakeAudio, ManualSource } from './fakes';

const profile = createProfile('local', '2026-01-01T00:00:00.000Z', 42);

function makeDeps(over: Partial<ControllerDeps> & { settings?: Partial<AppSettings> } = {}) {
  const engines: FakeEngine[] = [];
  const audios: ReturnType<typeof fakeAudio>[] = [];
  const saved = { recordings: [] as { meta: RecordingMeta; bytes: Uint8Array }[], sessions: [] as StoredSession[], finished: 0 };
  const deps: ControllerDeps = {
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
    getSettings: () => ({ ...DEFAULT_APP_SETTINGS, replaySpeed: 'fast', ...(over.settings ?? {}) }),
    getProfile: () => profile,
    persist: {
      saveRecording: async (meta, bytes) => { saved.recordings.push({ meta, bytes }); },
      saveSession: async (s) => { saved.sessions.push(s); },
      sessionFinished: async () => { saved.finished++; },
    },
    now: () => new Date('2026-03-01T10:00:00.000Z'),
    random: () => 0.5,
    bluetoothAvailable: () => true,
    replaySettleMs: 30,
    notifyMs: 0,
    ...over,
  };
  return { deps, engines, audios, saved };
}

async function connected(h: ReturnType<typeof makeDeps>, source: ManualSource) {
  const c = new SessionController(h.deps);
  await c.connectMuse();
  source.emit('streams', { eeg: { channels: ['TP9', 'AF7', 'AF8', 'TP10'], rate_hz: 256, bits: 12, model: 'Muse 2' }, ppg: null, motion: null, chest_strap: null });
  await vi.waitFor(() => expect(c.getState().engine).toBe('ready'));
  return c;
}

let nextIndex = 0;
function feed(source: ManualSource, chunks: number) {
  const chunk = new Float32Array(48).fill(1);
  for (let i = 0; i < chunks; i++) {
    source.emit('eeg', { firstIndex: nextIndex, nSamples: 12, nChannels: 4, samples: chunk });
    nextIndex += 12;
  }
}

describe('zone rating', () => {
  it('saves zone with the session, ignores invalid values, and clears on null', async () => {
    nextIndex = 0;
    const source = new ManualSource('muse');
    const h = makeDeps({ museFactory: () => source });
    const c = await connected(h, source);

    feed(source, 40);
    await c.startProgram({ programId: 'flow' });
    feed(source, 40);
    await c.stop();

    expect(c.getState().finished?.programId).toBe('flow');
    expect(c.getState().finished?.zone).toBeNull();

    await c.submitZone(4);
    expect(c.getState().finished?.zone).toBe(4);
    expect(h.saved.sessions.at(-1)?.zone).toBe(4);

    const savedBefore = h.saved.sessions.length;
    await c.submitZone(0);
    await c.submitZone(6);
    await c.submitZone(2.5);
    expect(h.saved.sessions.length).toBe(savedBefore);
    expect(c.getState().finished?.zone).toBe(4);

    await c.submitZone(null);
    expect(c.getState().finished?.zone).toBeNull();
    expect(h.saved.sessions.at(-1)?.zone).toBeNull();
  });

  it('zone survives submitJournal and journal survives submitZone', async () => {
    nextIndex = 0;
    const source = new ManualSource('muse');
    const h = makeDeps({ museFactory: () => source });
    const c = await connected(h, source);

    // Zone first, then journal.
    feed(source, 40);
    await c.startProgram({ programId: 'flow' });
    feed(source, 40);
    await c.stop();

    await c.submitZone(5);
    await c.submitJournal({ note: 'steady', mood: 4, ease: 5, depth: 4, tags: ['focused'], writtenAt: '2026-03-01T10:05:00.000Z' });
    const first = h.saved.sessions.at(-1) as StoredSession;
    expect(first.zone).toBe(5);
    expect(first.journal?.note).toBe('steady');
    expect(c.getState().finished?.zone).toBe(5);
    expect(c.getState().finished?.journal?.note).toBe('steady');

    // Journal first, then zone.
    feed(source, 40);
    await c.startProgram({ programId: 'alpha_theta_twilight' });
    feed(source, 40);
    await c.stop();

    await c.submitJournal({ note: 'drifted', mood: 5, ease: 4, depth: 5, tags: ['relaxed'], writtenAt: '2026-03-01T10:15:00.000Z' });
    await c.submitZone(3);
    const second = h.saved.sessions.at(-1) as StoredSession;
    expect(second.journal?.note).toBe('drifted');
    expect(second.zone).toBe(3);
    expect(c.getState().finished?.journal?.note).toBe('drifted');
    expect(c.getState().finished?.zone).toBe(3);
  });

  it('writes the zone section in CSV only when answered', async () => {
    nextIndex = 0;
    const source = new ManualSource('muse');
    const h = makeDeps({ museFactory: () => source });
    const c = await connected(h, source);

    feed(source, 40);
    await c.startProgram({ programId: 'flow' });
    feed(source, 40);
    await c.stop();

    const unanswered = h.saved.sessions.at(-1) as StoredSession;
    expect(sessionSummaryCsv(unanswered)).not.toContain('# zone');

    await c.submitZone(4);
    const answered = h.saved.sessions.at(-1) as StoredSession;
    expect(sessionSummaryCsv(answered)).toContain('# zone (how in the zone it felt, 1 to 5)\r\n4\r\n\r\n# cascade events');

    await c.submitZone(null);
    const cleared = h.saved.sessions.at(-1) as StoredSession;
    expect(sessionSummaryCsv(cleared)).not.toContain('# zone');
  });
});
