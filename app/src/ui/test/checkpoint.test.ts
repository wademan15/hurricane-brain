import { describe, expect, it } from 'vitest';
import type { Frame } from '../../engine/frames';
import { DEFAULT_APP_SETTINGS, MemoryBackend, Storage, type RecordingMeta } from '../../storage';
import { slowFrame } from '../../training/test-fixtures';
import { SESSION_CHECKPOINT_S, SessionCheckpointer, type CheckpointSource } from '../session/checkpoint';
import { KeyRowSampler } from '../session/keyrows';
import { interruptedLine } from '../measured';

type St = ReturnType<CheckpointSource['getState']>;

/** A controller stand-in: state, a notify, and a frame hub. */
class FakeSource implements CheckpointSource {
  state: St = { session: null, finished: null, engineInfo: { version: 'test', params: { a: 1 } } };
  private stateFns = new Set<() => void>();
  private frameFns = new Set<(f: Frame) => void>();
  hub = { subscribe: (fn: (f: Frame) => void) => { this.frameFns.add(fn); return () => this.frameFns.delete(fn); } };
  getState = () => this.state;
  subscribe = (fn: () => void) => { this.stateFns.add(fn); return () => { this.stateFns.delete(fn); }; };
  hasAudio = () => false;
  getAudio = (): never => { throw new Error('no audio'); };
  set(patch: Partial<St>) { this.state = { ...this.state, ...patch }; for (const f of this.stateFns) f(); }
  emit(f: Frame) { for (const fn of this.frameFns) fn(f); }
}

function rig() {
  const backend = new MemoryBackend();
  const storage = new Storage(backend);
  const source = new FakeSource();
  let tick: (() => void) | null = null;
  let hide: (() => void) | null = null;
  let wall = Date.parse('2026-12-01T10:00:00Z');
  const cp = new SessionCheckpointer({
    source, store: storage, getSettings: () => DEFAULT_APP_SETTINGS, getProfileId: () => 'p1', getAgeGroup: () => null, appVersion: 'x',
    now: () => new Date(wall),
    setInterval: (fn, ms) => { expect(ms).toBe(SESSION_CHECKPOINT_S * 1000); tick = fn; return 1; },
    clearInterval: () => { tick = null; },
    onPageHide: (fn) => { hide = fn; return () => { hide = null; }; },
  });
  const session = (elapsedS: number): NonNullable<St['session']> => ({
    id: 's1', kind: 'free', mode: 'live', programId: null, programName: 'Free session', tStart: 100, elapsedS, output: null,
  });
  return {
    backend, storage, source, cp, session,
    advance: (s: number) => { wall += s * 1000; },
    tick: () => tick?.(),
    hide: () => hide?.(),
    hasTimer: () => tick !== null,
  };
}

const slow = (t: number): Frame => slowFrame(t, { bands: { alpha: 3, theta: 1, beta: 0 }, alphaTrack: { freq: 10, height: 8 }, phiExcess: 0.2, octaveExcess: 0.1, phiSteps: 1 });

describe('running session checkpoint and restore after a reload', () => {
  it('writes the running session every 10 s and on page hide, and a new start finds it interrupted', async () => {
    const r = rig();
    r.source.set({ session: r.session(0) });
    // Frames before the session start are not part of it.
    r.source.emit(slow(99.5));
    for (let t = 100; t <= 115; t += 0.25) r.source.emit(slow(t));
    r.advance(10);
    r.source.set({ session: r.session(10) });
    r.tick();
    await r.cp.flush();
    let left = await r.storage.listRunning('p1');
    expect(left).toHaveLength(1);
    expect(left[0].elapsedS).toBe(10);
    // Reload at 0:15: the page-hide write records how far the session got.
    r.advance(5);
    r.source.set({ session: r.session(15) });
    r.hide();
    await r.cp.flush();

    // The page reloads: a new storage on the same device data sees the checkpoint.
    const after = new Storage(r.backend);
    left = await after.listRunning('p1');
    expect(left).toHaveLength(1);
    const c = left[0];
    expect(interruptedLine(c)).toBe('Your session was interrupted at 0:15');
    expect(c.startedAt).toBe('2026-12-01T10:00:00.000Z');
    expect(c.settings.engine.version).toBe('test');

    // The key rows are the ones the controller's own sampler would build from the same frames.
    const ref = new KeyRowSampler();
    ref.start(100);
    for (let t = 100; t <= 115; t += 0.25) ref.push(slow(t));
    expect(c.keyRows).toEqual(ref.rows);

    // "Save it": kept in History as interrupted, ending at the checkpoint, and the card goes.
    await after.saveRecording({ id: 'r1', createdAt: c.startedAt, endedAt: null, durationS: 15, bytes: 3, headset: null, hasHeart: false, sessions: [{ sessionId: 's1', kind: 'free', programId: null, programName: 'Free session', tStart: 100, tEnd: null }], label: 'Session', imported: false } satisfies RecordingMeta, new Uint8Array([1, 2, 3]));
    const kept = await after.keepInterrupted('s1');
    expect(kept).toMatchObject({ id: 's1', interrupted: true, completed: false, tStart: 100, tEnd: 115, recordingId: 'r1', profileId: 'p1' });
    expect((await after.listSessions('p1')).map((s) => s.id)).toEqual(['s1']);
    expect(await after.listRunning('p1')).toEqual([]);
    expect(after.sessionCsv(kept!)).toContain('# interrupted,true');
  });

  it('"Discard" removes the checkpoint and its recording when nothing else uses it', async () => {
    const r = rig();
    r.source.set({ session: r.session(0) });
    await r.cp.flush();
    await r.storage.saveRecording({ id: 'r1', createdAt: 'x', endedAt: null, durationS: 1, bytes: 1, headset: null, hasHeart: false, sessions: [{ sessionId: 's1', kind: 'free', programId: null, programName: 'Free session', tStart: 100, tEnd: null }], label: 'Session', imported: false }, new Uint8Array([1]));
    await r.storage.discardInterrupted('s1');
    expect(await r.storage.listRunning()).toEqual([]);
    expect(await r.storage.listRecordings()).toEqual([]);
    expect(await r.storage.listSessions()).toEqual([]);
  });

  it('a session that ends normally leaves no checkpoint behind', async () => {
    const r = rig();
    r.source.set({ session: r.session(0) });
    r.advance(10);
    r.source.set({ session: r.session(10) });
    r.tick();
    r.source.set({ session: null, finished: { sessionId: 's1' } });
    await r.cp.flush();
    expect(await r.storage.listRunning()).toEqual([]);
    expect(r.hasTimer()).toBe(false);
  });

  it('a replay is never checkpointed', async () => {
    const r = rig();
    r.source.set({ session: { ...r.session(0), mode: 'replay' } });
    r.tick();
    await r.cp.flush();
    expect(await r.storage.listRunning()).toEqual([]);
  });
});
