import { describe, expect, it } from 'vitest';
import { Bed } from '../library/beds';
import { mergeSettings, DEFAULT_AUDIO_SETTINGS, SLEEP_MIX } from '../settings';
import { SynthCore } from '../synth-core';

/** A stand-in for Web Audio: records what was started, stopped and asked of the gain. */
function fake() {
  const log: string[] = [];
  let level = 0;
  const gain = { gain: { value: 0, setTargetAtTime: (v: number) => (level = v) }, connect: () => undefined };
  const ctx = {
    createGain: () => gain,
    createBufferSource: () => ({ buffer: null as unknown, loop: false, connect: () => undefined, disconnect: () => undefined, start() { log.push(`start ${String(this.buffer)}`); }, stop: () => log.push('stop') }),
  };
  return { log, level: () => level, bed: new Bed(ctx as unknown as BaseAudioContext, {} as AudioNode, async (f) => f as unknown as AudioBuffer) };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('a night plays real recordings', () => {
  it('starts once loaded, follows its level, changes recording only after the old one has faded, and stops when silent', async () => {
    const { log, level, bed } = fake();
    let t = 0;
    const run = async (s: number, file: string | null, v: number) => {
      for (let i = 0; i < s * 10; i++) { bed.update((t += 0.1), file, v); await flush(); }
    };
    await run(3, 'rain', 0.6);
    expect(log).toEqual(['start rain']);
    expect(level()).toBe(0.6);
    await run(1, 'ocean', 0.6);
    expect(log).toEqual(['start rain']);
    expect(level()).toBe(0);
    await run(15, 'ocean', 0.6);
    expect(log).toEqual(['start rain', 'stop', 'start ocean']);
    await run(25, 'ocean', 0);
    expect(log.at(-1)).toBe('stop');
  });
  it('the computer-made soundscape, drops and wake-up rise are silent in a sleep session', () => {
    const { calmLevel, ...mix } = SLEEP_MIX;
    const loud = (sleep: boolean) => {
      const core = new SynthCore(48000, mergeSettings(DEFAULT_AUDIO_SETTINGS, { feedback: { mode: 'body', soundscape: 'rain', ...(sleep ? { calmLevel, mix } : {}) } }));
      let peak = 0;
      const buf = new Float32Array(4800);
      for (let i = 0; i < 60; i++) {
        core.setFeedback({ scape: 0.5, heartLayer: false, heartBpm: null, drops: 0.8, harmony: null, pacer: false, rewards: [], recoveries: [], asleep: false, wakeRise: 1 });
        core.render(buf);
        for (const v of buf) peak = Math.max(peak, Math.abs(v));
      }
      return { peak, st: core.status() };
    };
    expect(loud(false).peak).toBeGreaterThan(0.005);
    const night = loud(true);
    expect(night.peak).toBe(0);
    expect(night.st.feedback.scape.level).toBeGreaterThan(0.9);
    expect(night.st.feedback.wake.level).toBeGreaterThan(0.2);
  });
});
