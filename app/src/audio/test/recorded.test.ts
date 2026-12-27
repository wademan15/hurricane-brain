import { describe, expect, it } from 'vitest';
import { RECORDED_CUTS, type Recorded, type RecordedVoice, LoopReader, TakePlayer, cutTake, loadRecorded, nearestTake, voicesFor } from '../recorded';
import { DEFAULT_AUDIO_SETTINGS, mergeSettings } from '../settings';
import { SynthCore } from '../synth-core';
import { CUE_RECORDING, renderCue } from '../../cues/synth';
import { CUE_EVENT_IDS, DEFAULT_CUE_SETTINGS } from '../../cues/settings';
import { SILENT_FEEDBACK } from '../feedback-types';

const SR = 24000;
/** A stand-in recording of a cut: a plain note at the cut's own pitch, bowed notes held and struck ones ringing out. */
const ring = (v: RecordedVoice, t: number) => (v === 'strings' || v === 'bowl' ? 1 : Math.exp(-Math.max(0, t) / (v === 'drop' ? 0.1 : 0.6)));
const takes = (v: RecordedVoice) => RECORDED_CUTS[v].map((c) => cutTake([Float32Array.from({ length: Math.ceil((c.fromS + c.lengthS) * SR) }, (_, i) => 0.3 * ring(v, i / SR - c.fromS) * Math.sin((2 * Math.PI * c.hz * i) / SR))], SR, c, 0.1));
const ALL = Object.fromEntries((Object.keys(RECORDED_CUTS) as RecordedVoice[]).map((v) => [v, takes(v)])) as Recorded;

/** Render a session part and return it; `rec` null leaves the computed voices. */
function render(patch: Parameters<typeof mergeSettings>[1], control: Partial<typeof SILENT_FEEDBACK>, rec: Recorded | null, beats: number[] = [], seconds = 8): Float32Array {
  const core = new SynthCore(SR, mergeSettings(DEFAULT_AUDIO_SETTINGS, patch));
  if (rec) core.setRecorded(rec);
  core.beginSession(0.01);
  for (const b of beats) core.scheduleBeat(b);
  const out = new Float32Array(seconds * SR);
  for (let s = 0; s < seconds; s++) {
    core.setFeedback({ ...SILENT_FEEDBACK, ...control, rewards: s === 1 ? (control.rewards ?? []) : [], recoveries: s === 1 ? (control.recoveries ?? []) : [] });
    core.render(out.subarray(s * SR, (s + 1) * SR), null);
  }
  return out;
}
const rms = (x: Float32Array) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);
const jump = (x: Float32Array) => x.reduce((m, v, i) => (i ? Math.max(m, Math.abs(v - x[i - 1])) : m), 0);

describe('the short sounds are real recordings', () => {
  const cases: [string, Parameters<typeof mergeSettings>[1], Partial<typeof SILENT_FEEDBACK>, number[]][] = [
    ['drops', { feedback: { mode: 'body' } }, { drops: 0.6 }, []],
    ['harp', { feedback: { mode: 'mind' } }, { rewards: ['calm'] }, []],
    ['swell', { feedback: { mode: 'mind', rewardSound: 'swell' } }, { rewards: ['calm'] }, []],
    ['bowl', { feedback: { mode: 'mind', rewardSound: 'bowl' } }, { rewards: ['calm'] }, []],
    ['settle', { feedback: { mode: 'mind' } }, { recoveries: ['calm'] }, []],
  ];
  for (const [name, patch, control, beats] of cases) {
    it(`${name}: near the level of its computed voice, silent when nothing was measured, no click, same every time`, () => {
      const made = render(patch, control, null, beats);
      const real = render(patch, control, ALL, beats);
      const db = 20 * Math.log10(rms(real) / rms(made));
      expect(rms(made)).toBeGreaterThan(1e-4);
      expect(Math.abs(db)).toBeLessThan(6);
      expect(real).not.toEqual(made);
      expect(jump(real)).toBeLessThan(0.1);
      expect(render(patch, control, ALL, beats)).toEqual(real);
      expect(rms(render(patch, {}, ALL))).toBe(0);
    });
  }
  it('a note starts and ends at zero, inside its recording, whatever it was asked for', () => {
    const p = new TakePlayer(SR, 2);
    const t = takes('heartNote')[1];
    expect(p.trigger(t, 640, 1, 0.05, 60, 60)).toBe(true);
    const y = Float32Array.from({ length: 3 * SR }, () => p.run());
    expect(y[0]).toBe(0);
    expect(p.active).toBe(0);
    expect(jump(y)).toBeLessThan(0.25);
  });
  it('uses the nearest recording, asks only for the voices in use, reads a shared file once, and leaves out one it cannot read', async () => {
    expect(nearestTake(ALL.harp!, 300).hz).toBe(293.8);
    const f = (p: object) => voicesFor(mergeSettings(DEFAULT_AUDIO_SETTINGS, { feedback: p }));
    expect(f({ mode: 'heart' })).toEqual(['heartNote', 'harp', 'strings']);
    expect(f({ mode: 'body', rewardSound: 'none', recoverySound: 'none' })).toEqual(['drop']);
    const asked: string[] = [];
    const buf = { numberOfChannels: 1, sampleRate: 100, getChannelData: () => new Float32Array(6000).fill(0.1) } as unknown as AudioBuffer;
    const got = await loadRecorded(['drop', 'bowl'], async (x) => (asked.push(x), x.startsWith('nature') ? buf : null));
    expect(asked.length).toBe(2);
    expect(Object.keys(got)).toEqual(['drop']);
  });
  it('a held cut loops without a seam and stays at one level, however its player swelled', () => {
    const swell = Float32Array.from({ length: 10 * SR }, (_, i) => (0.3 + 0.2 * Math.sin(i / SR)) * Math.sin((2 * Math.PI * 220 * i) / SR));
    const t = cutTake([swell], SR, { file: '', hz: 220, fromS: 0, lengthS: 10, loopS: 2 }, 2);
    const r = new LoopReader();
    const y = Float32Array.from({ length: 20 * SR }, () => r.run(t, 1));
    expect(jump(y)).toBeLessThan(0.1);
    const levels = Array.from({ length: 5 }, (_, k) => rms(t.data.subarray(k * SR + 2 * SR, k * SR + 3 * SR)));
    expect(Math.max(...levels) / Math.min(...levels)).toBeLessThan(1.1);
  });
  it('the breath guide keeps its timing: silent at the same moments, loudest at the same moments', () => {
    const wind = (x: Recorded | null) => render({ breathGuide: { enabled: true } }, {}, x, [], 21);
    const noise = new Float32Array(23 * SR);
    let seed = 1;
    for (let i = 0; i < noise.length; i++) noise[i] = ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.5;
    const shape = (x: Float32Array) => Array.from({ length: 20 }, (_, k) => rms(x.subarray((k + 1) * SR, (k + 2) * SR)));
    const made = shape(wind(null));
    const real = shape(wind({ air: [cutTake([noise], SR, RECORDED_CUTS.air[0], 4)] }));
    const order = (v: number[]) => ({ top: v.indexOf(Math.max(...v.slice(0, 9))), low: v.indexOf(Math.min(...v)) % 10 });
    expect(Math.abs(order(real).top - order(made).top)).toBeLessThanOrEqual(1);
    expect(order(real).low).toBe(order(made).low);
  });
  it('a cue keeps its length, its level and its shape over time', () => {
    for (const id of CUE_EVENT_IDS) {
      const cue = DEFAULT_CUE_SETTINGS.events[id];
      expect(CUE_RECORDING[cue.voice]).not.toBeNull();
      const made = renderCue(cue, SR);
      const real = renderCue(cue, SR, { recorded: ALL });
      expect(real.length).toBe(made.length);
      expect(real).not.toEqual(made);
      expect(Math.abs(20 * Math.log10(rms(real) / rms(made)))).toBeLessThan(2);
      const at = (x: Float32Array, share: number) => { let e = 0; const all = x.reduce((a, v) => a + v * v, 0); for (let i = 0; i < x.length; i++) if ((e += x[i] * x[i]) >= share * all) return i / SR; return 0; };
      for (const share of [0.05, 0.5, 0.95]) expect(Math.abs(at(real, share) - at(made, share)), `${id} ${share}`).toBeLessThan(0.6);
    }
  });
});
