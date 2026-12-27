import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROGRAMS } from '../training/programs';
import { DEFAULT_VOICE_GUIDE, sanitizeVoiceGuide, Speaker, textToSpeak, type VoiceWatchState } from './voice';
import { clipPath, moodForFamily } from './voices';

const played: { stopped: boolean; end: () => void }[] = [];
vi.mock('../audio/side-bus', () => {
  const param = () => ({ value: 1, setValueAtTime() {}, linearRampToValueAtTime() {} });
  const node = () => ({ gain: param(), connect: (x: unknown) => x, disconnect() {} });
  const ctx = {
    state: 'running', currentTime: 0, createGain: node, decodeAudioData: async () => ({}),
    createBufferSource: () => {
      const s = { ...node(), context: { currentTime: 0 }, onended: () => {}, start() {}, stop() { rec.stopped = true; } };
      const rec = { stopped: false, end: () => s.onended() };
      played.push(rec);
      return s;
    },
  };
  const bus = { ctx, input: node(), space: node() };
  return { sideBus: () => bus, resumeSideBus: async () => bus };
});

const tick = () => new Promise((r) => setTimeout(r, 0));
const served = (ok: boolean) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok, arrayBuffer: async () => new ArrayBuffer(8) })));
afterEach(() => { played.length = 0; vi.unstubAllGlobals(); });

describe('the guidance voice', () => {
  it('reads the settings of older versions, and never an unknown voice', () => {
    expect(sanitizeVoiceGuide({ on: false, rate: 0.8, voiceURI: 'x', voice: 'robot', volume: 7 } as never)).toEqual({ ...DEFAULT_VOICE_GUIDE, on: false, volume: 1 });
  });

  it('asks for the file of the voice, the mood and the words', async () => {
    served(true);
    void new Speaker().say('Slow and warm.', 'heart', { ...DEFAULT_VOICE_GUIDE, voice: 'ember' });
    await tick();
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(`/sounds/${clipPath('ember', 'heart', 'Slow and warm.')}`);
    expect(played.length).toBe(1);
  });

  it('resolves when a line has been heard, and a new line ends the last one', async () => {
    served(true);
    const s = new Speaker();
    const first = s.say('One.', 'calm', DEFAULT_VOICE_GUIDE);
    await tick();
    const second = s.say('Two.', 'calm', DEFAULT_VOICE_GUIDE);
    expect(await first).toBe(false);
    expect(played[0].stopped).toBe(true);
    await tick();
    played[1].end();
    expect(await second).toBe(true);
  });

  it('stays silent when a line has no file, or the voice is off', async () => {
    served(false);
    expect(await new Speaker().say('Words nobody recorded.', 'calm', DEFAULT_VOICE_GUIDE)).toBe(false);
    served(true);
    expect(await new Speaker().say('One.', 'calm', { ...DEFAULT_VOICE_GUIDE, on: false })).toBe(false);
    expect(played.length).toBe(0);
  });

  it('speaks each change of guidance once', () => {
    const at = (p: Partial<VoiceWatchState>): VoiceWatchState => ({ sessionId: 'a', spoken: true, guidance: 'One.', mood: 'calm', ...p });
    expect(textToSpeak(at({ sessionId: null }), at({}))).toBe('One.');
    expect(textToSpeak(at({}), at({}))).toBeNull();
    expect(textToSpeak(at({}), at({ guidance: 'Two.', spoken: false }))).toBeNull();
  });

  it('is sleepier for sleep, clearer for focus and warmer for the heart', () => {
    const mood = (id: string) => moodForFamily(PROGRAMS.find((p) => p.id === id)!.family);
    expect([mood('sleep_onset_descent'), mood('theta_drift'), mood('beta_focus'), mood('coherence_training'), mood('alpha_eyes_closed')]).toEqual(['sleep', 'drift', 'focus', 'heart', 'calm']);
  });
});
