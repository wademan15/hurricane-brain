import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../audio-engine.ts';

function makeMockAudioContext(initialState: AudioContextState, resumeBehavior: 'resolve' | 'hang') {
  let state: AudioContextState = initialState;
  const resumeSpy = vi.fn(() => {
    if (resumeBehavior === 'hang') return new Promise<void>(() => {});
    state = 'running';
    return Promise.resolve();
  });
  const param = () => ({
    value: 0,
    setValueAtTime: () => {},
    linearRampToValueAtTime: () => {},
    setTargetAtTime: () => {},
    cancelScheduledValues: () => {},
  });
  const node = () => ({
    connect(dest: unknown) { return dest; },
    disconnect() {},
  });
  const ctx = {
    get state() { return state; },
    currentTime: 0,
    sampleRate: 48000,
    destination: node(),
    resume: resumeSpy,
    close: vi.fn(async () => { state = 'closed'; }),
    audioWorklet: { addModule: vi.fn(async () => {}) },
    createGain: () => ({ ...node(), gain: param() }),
    createStereoPanner: () => ({ ...node(), pan: param() }),
    createConvolver: () => ({ ...node(), buffer: null }),
    createDynamicsCompressor: () => ({ ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }),
    createBuffer: (ch: number, len: number, sr: number) => {
      const chans = Array.from({ length: ch }, () => new Float32Array(len));
      return { duration: len / sr, sampleRate: sr, length: len, numberOfChannels: ch, getChannelData: (i: number) => chans[i] };
    },
  };
  return { ctx: ctx as unknown as AudioContext, resumeSpy, setState: (s: AudioContextState) => { state = s; } };
}

class FakeWorkletNode {
  port = { postMessage: vi.fn(), onmessage: null as ((e: MessageEvent) => void) | null };
  connect() {}
  disconnect() {}
}

describe('AudioEngine gesture priming and suspended-context unlock', () => {
  const origWorklet = globalThis.AudioWorkletNode;

  afterEach(() => {
    vi.useRealTimers();
    if (origWorklet === undefined) delete (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;
    else globalThis.AudioWorkletNode = origWorklet;
  });

  it('prime() creates and resumes the context synchronously during a user gesture', () => {
    const mock = makeMockAudioContext('suspended', 'resolve');
    const engine = new AudioEngine({ createContext: () => mock.ctx });
    expect(engine.soundState().ctxState).toBe('none');
    engine.prime();
    expect(mock.resumeSpy).toHaveBeenCalledTimes(1);
    expect(engine.soundState().ctxState).toBe('running');
  });

  it('start() finishes wiring worklet + library even if ctx.resume() hangs on a suspended context', async () => {
    vi.useFakeTimers();
    (globalThis as unknown as { AudioWorkletNode: unknown }).AudioWorkletNode = FakeWorkletNode;
    const mock = makeMockAudioContext('suspended', 'hang');
    const engine = new AudioEngine({ createContext: () => mock.ctx });

    const p = engine.start();
    await vi.advanceTimersByTimeAsync(1300);
    await p;

    expect(engine.running).toBe(true);
    expect(engine.soundState()).toEqual({ ctxState: 'suspended', loading: false, playing: [], error: null });

    // Once the browser allows resume (e.g. user taps the unlock banner), unlock() succeeds.
    mock.resumeSpy.mockImplementationOnce(async () => { mock.setState('running'); });
    const unlocked = await engine.unlock();
    expect(unlocked).toBe(true);
    expect(engine.soundState().ctxState).toBe('running');

    const stopP = engine.stop();
    await vi.advanceTimersByTimeAsync(1700);
    await stopP;
  });
});
