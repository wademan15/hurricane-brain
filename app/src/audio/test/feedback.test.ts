/**
 * Headset feedback sound (package C): soundscapes, feedback modes, rewards, output modes, breath
 * patterns, sleep behaviour, session fades. Rendered offline through the same path as live:
 * FeedbackBinder -> SynthCore.setFeedback, frames through FrameBinder, 48 kHz, 128-sample blocks.
 */

import { describe, expect, it, vi } from 'vitest';
import type { Frame } from '../../engine/frames.ts';
import { BREATH_PATTERNS, breathTiming, pacerAt } from '../breath-pacer.ts';
import { FrameBinder } from '../bindings.ts';
import { FeedbackBinder } from '../feedback-binder.ts';
import type { FeedbackInputs } from '../feedback-types.ts';
import {
  type AudioSettingsPatch,
  DEFAULT_HEADSET_FEEDBACK,
  SOUNDSCAPE_IDS,
  type SoundscapeId,
  headsetFeedbackToAudioPatch,
  mergeFeedbackSettings,
  mergeHeadsetFeedback,
  mergeSettings,
  DEFAULT_AUDIO_SETTINGS,
  synthVoices,
} from '../settings.ts';
import { createSoundscape } from '../soundscapes.ts';
import { SynthCore } from '../synth-core.ts';
import { DRY, SR, centroid, fastFrame, heartFrame, maxAbs, maxDiff, rms, slice, slowFrame, spectrum } from './helpers.ts';

// Long offline renders.
vi.setConfig({ testTimeout: 120_000 });

/** The static room's tail takes up to about 5 s to decay to exact zero. */
const TAIL = 5.5;

type At = [number, (core: SynthCore, fb: FeedbackBinder) => void];

interface FbRender {
  left: Float32Array;
  right: Float32Array;
  core: SynthCore;
  fb: FeedbackBinder;
  msPerBlock: number;
}

/**
 * Render with feedback inputs. `inputs(t)` is called every 0.25 s (return undefined to skip a
 * call, which lets the watchdog act). `frames(t, tick)` gives engine frames every 1/32 s.
 */
function renderFb(
  seconds: number,
  inputs: (t: number) => FeedbackInputs | undefined,
  settings: AudioSettingsPatch = {},
  opts: { frames?: (t: number, tick: number) => Frame[]; at?: At[]; setup?: (core: SynthCore) => void } = {},
): FbRender {
  settings = { ...DRY, ...settings };
  const core = new SynthCore(SR, synthVoices(settings));
  const fb = new FeedbackBinder(synthVoices(settings));
  const binder = new FrameBinder(synthVoices(settings));
  opts.setup?.(core);
  const total = Math.round(seconds * SR);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const at = [...(opts.at ?? [])].sort((a, b) => a[0] - b[0]);
  let nextTick = 0;
  let nextFb = 0;
  let renderMs = 0;
  let blocks = 0;
  for (let pos = 0; pos < total; pos += 128) {
    const t = pos / SR;
    while (at.length && at[0][0] <= t) at.shift()![1](core, fb);
    while (nextTick / 32 <= t) {
      const ft = nextTick / 32;
      if (opts.frames) {
        for (const f of opts.frames(ft, nextTick)) {
          const out = binder.handleFrame(f, core.timeS);
          if (out.reset) core.newSession();
          core.setControl(out.control);
          for (const b of out.beats) core.scheduleBeat(b.atS, b.flagged);
        }
      }
      nextTick++;
    }
    while (nextFb * 0.25 <= t) {
      const inp = inputs(nextFb * 0.25);
      if (inp !== undefined) core.setFeedback(fb.handle(inp));
      nextFb++;
    }
    const n = Math.min(128, total - pos);
    const t0 = performance.now();
    core.render(left, right, pos, n);
    renderMs += performance.now() - t0;
    blocks++;
  }
  return { left, right, core, fb, msPerBlock: renderMs / blocks };
}

const allZero = (x: Float32Array) => x.every((v) => v === 0);
const lastNonZero = (x: Float32Array) => {
  for (let i = x.length - 1; i >= 0; i--) if (x[i] !== 0) return i;
  return -1;
};
const fbSet = (f: AudioSettingsPatch['feedback'], extra: AudioSettingsPatch = {}): AudioSettingsPatch => ({ ...extra, feedback: f });
/** Max change of 250 ms RMS between consecutive windows, relative to the largest window RMS. */
function maxWindowStep(x: Float32Array, a: number, b: number, win = 0.25): number {
  const w: number[] = [];
  for (let t = a; t + win <= b; t += win) w.push(rms(slice(x, t, t + win)));
  const peak = Math.max(...w);
  let m = 0;
  for (let i = 1; i < w.length; i++) m = Math.max(m, Math.abs(w[i] - w[i - 1]));
  return m / peak;
}
const mind = (idx: number | null): FeedbackInputs => ({ mindIndex: idx });

describe('silence on null', () => {
  it('no inputs at all, and all-null inputs in every mode: every sample is exactly 0', () => {
    expect(allZero(renderFb(6, () => undefined).left)).toBe(true);
    for (const mode of ['mind', 'heart', 'body', 'breath', 'combined', 'rhythm'] as const) {
      const r = renderFb(6, () => ({ mindIndex: null, mindZone: null, stillness: null, movement: null, heartBpm: null, heartRelative: null, heartBeats: null, breathHarmony: null, rewards: null, recoveries: null, sleep: null }), fbSet({ mode }));
      if (mode === 'breath') {
        // The breath mode runs the pacer: the one labelled sound that is not a measurement.
        expect(r.core.status().pacer.enabled).toBe(true);
        expect(rms(r.left)).toBeGreaterThan(0);
        // ...and nothing else: with the guide muted it is exact silence.
        const m = renderFb(6, () => ({ breathHarmony: null }), fbSet({ mode, volumes: { breathGuide: 0 } }));
        expect(allZero(slice(m.left, 1, 6))).toBe(true);
      } else expect(allZero(r.left)).toBe(true);
    }
  });

  it('a null input fades its layer out over layerFadeS (>= 1 s), then exact zero', () => {
    const fade = DEFAULT_HEADSET_FEEDBACK.layerFadeS;
    const r = renderFb(18, (t) => mind(t < 8 ? 0.5 : null));
    const before = rms(slice(r.left, 7, 8));
    expect(before).toBeGreaterThan(0.005);
    // Halfway through the fade it is still sounding, softer.
    const mid = rms(slice(r.left, 8.25 + fade * 0.4, 8.25 + fade * 0.6));
    expect(mid).toBeGreaterThan(0.1 * before);
    expect(mid).toBeLessThan(0.9 * before);
    // Silent once the fade (and the room tail) is over.
    expect(allZero(slice(r.left, 8.25 + fade + TAIL, 18))).toBe(true);
    console.log(`null fade: before ${before.toFixed(4)}, mid-fade ${mid.toFixed(4)}, last non-zero ${(lastNonZero(r.left) / SR).toFixed(2)} s`);
  });

  it('the watchdog fades every measured feedback layer when setFeedback stops', () => {
    const r = renderFb(20, (t) => (t < 6 ? { mindIndex: 0.3, movement: 0.6, breathHarmony: 0.5, heartBeats: true } : undefined), fbSet({ mode: 'combined' }));
    expect(rms(slice(r.left, 4, 6))).toBeGreaterThan(0);
    // watchdog 3 s + fade 3 s + room tail
    expect(allZero(slice(r.left, 6 + 3 + 3 + TAIL, 20))).toBe(true);
    expect(r.core.status().feedback.watchdog).toBe(true);
  });
});

describe('soundscapes', () => {
  it('each renders, calm and active differ, silence is exact zero', () => {
    const rows: string[] = [];
    for (const id of SOUNDSCAPE_IDS) {
      const calm = renderFb(12, () => mind(1), fbSet({ soundscape: id }));
      const active = renderFb(12, () => mind(0), fbSet({ soundscape: id }));
      const rc = rms(slice(calm.left, 6, 12));
      const ra = rms(slice(active.left, 6, 12));
      if (id === 'silence') {
        expect(allZero(calm.left)).toBe(true);
        expect(allZero(active.left)).toBe(true);
        continue;
      }
      const cc = centroid(slice(calm.left, 6, 12));
      const ca = centroid(slice(active.left, 6, 12));
      rows.push(`${id.padEnd(9)} calm rms ${rc.toFixed(4)} centroid ${cc.toFixed(0)} Hz | active rms ${ra.toFixed(4)} centroid ${ca.toFixed(0)} Hz`);
      // Calm is quiet but never nothing (the sparse ones, a cave and a night, are a few soft notes).
      expect(rc).toBeGreaterThan(0.0015);
      // Muse-style: louder when active (calmLevel 0.4).
      expect(ra).toBeGreaterThan(rc * 1.5);
      // Low register: spectral centroid under 1.6 kHz.
      expect(ca).toBeLessThan(1600);
      expect(maxAbs(active.left)).toBeLessThan(0.5);
    }
    console.log('soundscapes (mind mode, calm = index 1, active = index 0):\n  ' + rows.join('\n  '));
  });

  it('moves between calm and active continuously (250 ms RMS steps stay small)', () => {
    for (const id of ['rain', 'drone', 'bowl', 'stream'] as SoundscapeId[]) {
      const r = renderFb(40, (t) => mind(t < 10 ? 1 : 0), fbSet({ soundscape: id }));
      const step = maxWindowStep(r.left, 8, 30);
      // The texture's own window-to-window variation once settled at active.
      const steady = maxWindowStep(r.left, 28, 40);
      console.log(`${id}: calm->active, max 250 ms RMS change ${(step * 100).toFixed(1)}% of peak (settled texture alone ${(steady * 100).toFixed(1)}%)`);
      expect(step).toBeLessThan(steady + 0.08);
    }
  });

  it('onsets are slow: the first 100 ms of a layer stay under 2% of its settled level', () => {
    const r = renderFb(12, (t) => (t < 2 ? mind(null) : mind(0.5)), fbSet({ soundscape: 'drone' }));
    const first = maxAbs(slice(r.left, 2, 2.1));
    const settled = maxAbs(slice(r.left, 8, 12));
    expect(first).toBeLessThan(0.02 * settled);
  });

  it('switching soundscape crossfades without a click', () => {
    const r = renderFb(20, () => mind(0.5), fbSet({ soundscape: 'drone' }), { at: [[8, (c) => c.setSettings({ feedback: { soundscape: 'bowl' } })]] });
    const steady = Math.max(maxDiff(slice(r.left, 4, 7.9)), maxDiff(slice(r.left, 14, 20)));
    const across = maxDiff(slice(r.left, 7.9, 14));
    expect(across).toBeLessThanOrEqual(steady * 1.05);
    expect(maxWindowStep(r.left, 6, 16)).toBeLessThan(0.15);
    expect(r.core.status().feedback.soundscape).toBe('bowl');
  });

  it('tonal soundscapes carry no amplitude modulation at brainwave rates', () => {
    for (const id of ['drone', 'bowl'] as SoundscapeId[]) {
      const sc = createSoundscape(id, SR, 1);
      const hist = new Float64Array(4800);
      // Envelope: RMS over 100 ms windows every 25 ms (40 per second), analysed 0.5 to 20 Hz.
      // (Faster "envelope" structure is the waveform itself: pitch and timbre, not modulation.)
      const env = new Float32Array(1024);
      const hop = 1200; // 25 ms
      for (let k = 0; k < env.length; k++) {
        let s = 0;
        for (let j = 0; j < hop; j++) {
          const y = sc.run(0.6);
          hist[(k * hop + j) % 4800] = y * y;
        }
        for (let j = 0; j < 4800; j++) s += hist[j];
        env[k] = Math.sqrt(s / 4800);
      }
      // Remove the mean and look at the envelope spectrum between 0.5 and 100 Hz (frame rate 200 Hz).
      const mean = env.reduce((a, b) => a + b, 0) / env.length;
      const ac = env.map((v) => v - mean);
      const { mag } = spectrum(ac);
      const df = 40 / (2 * mag.length);
      let band = 0;
      for (let i = 1; i < mag.length; i++) if (i * df >= 0.5 && i * df <= 20) band = Math.max(band, mag[i]);
      // Relative depth of the strongest envelope component (Hann window gain ~0.5, N/2 scaling).
      const depth = (band * 4) / env.length / mean;
      console.log(`${id}: strongest envelope modulation 0.5-20 Hz = ${(depth * 100).toFixed(2)}% of mean`);
      expect(depth).toBeLessThan(0.03);
    }
  });
});

describe('feedback modes', () => {
  it('mind mode: louder and fuller when active; invert rewards calm with richness', () => {
    const calm = renderFb(10, () => mind(0.9));
    const act = renderFb(10, () => mind(0.1));
    expect(rms(slice(act.left, 6, 10))).toBeGreaterThan(rms(slice(calm.left, 6, 10)) * 1.4);
    const calmInv = renderFb(10, () => mind(0.9), fbSet({ mindInvert: true }));
    const actInv = renderFb(10, () => mind(0.1), fbSet({ mindInvert: true }));
    expect(rms(slice(calmInv.left, 6, 10))).toBeGreaterThan(rms(slice(actInv.left, 6, 10)) * 1.4);
  });

  it('program mode: the program reward settles the soundscape, and a gate fades it out', () => {
    const fb = new FeedbackBinder(synthVoices({ feedback: { mode: 'program' } }));
    expect(fb.handle({ programReward: 0.8, programGated: false }).scape).toBeCloseTo(0.2);
    expect(fb.handle({ programReward: 0.1 }).scape).toBeCloseTo(0.9);
    expect(fb.handle({ programReward: 0.8, programGated: true }).scape).toBeNull();
    // Inverted (the mixer's "Blooms"): reaching the target fills the soundscape out instead.
    const inv = new FeedbackBinder(synthVoices({ feedback: { mode: 'program', mindInvert: true } }));
    expect(inv.handle({ programReward: 0.8 }).scape).toBeCloseTo(0.8);
    expect(inv.handle({ programReward: 0.8, programGated: true }).scape).toBeNull();
    expect(fb.handle({ mindIndex: 0.9 }).scape).toBeNull();
  });

  it('mind zone is used when the index is missing', () => {
    const fb = new FeedbackBinder();
    expect(fb.handle({ mindZone: 'calm' }).scape).toBeCloseTo(0.15);
    expect(fb.handle({ mindZone: 'active' }).scape).toBeCloseTo(0.85);
    expect(fb.handle({ mindIndex: 0.2, mindZone: 'calm' }).scape).toBeCloseTo(0.8);
  });

  it('heart mode: a chirp on every measured beat, soundscape softer below calibration', () => {
    const beats = (t: number, tick: number): Frame[] => (tick % 32 === 0 ? [heartFrame(t, [{ t: t - 0.05 }])] : []);
    const r = renderFb(12, () => ({ heartRelative: 0, heartBeats: true, heartBpm: 60 }), fbSet({ mode: 'heart', soundscape: 'silence' }), { frames: beats });
    const st = r.core.status().feedback;
    expect(st.heartLayer.beats).toBeGreaterThanOrEqual(10);
    // The original 58 Hz heartbeat is replaced by the heart layer in heart mode.
    const { mag, df } = spectrum(slice(r.left, 4, 12));
    let low = 0;
    let chirp = 0;
    for (let i = 1; i < mag.length; i++) {
      const f = i * df;
      if (f > 40 && f < 140) low += mag[i] ** 2;
      if (f > 1300 && f < 1650) chirp += mag[i] ** 2;
    }
    expect(chirp).toBeGreaterThan(low * 20);
    // No beats delivered (heartBeats null): the layer is silent.
    const off = renderFb(8, () => ({ heartRelative: 0, heartBeats: null }), fbSet({ mode: 'heart', soundscape: 'silence' }), { frames: beats });
    expect(allZero(off.left)).toBe(true);
    // Soundscape: heart rate 10 bpm below calibration is softer than 10 above.
    const lo = renderFb(10, () => ({ heartRelative: -10 }), fbSet({ mode: 'heart' }));
    const hi = renderFb(10, () => ({ heartRelative: 10 }), fbSet({ mode: 'heart' }));
    expect(rms(slice(hi.left, 6, 10))).toBeGreaterThan(rms(slice(lo.left, 6, 10)) * 1.5);
    // Pulse option: energy low, not at the chirp pitch.
    const pulse = renderFb(10, () => ({ heartBeats: true }), fbSet({ mode: 'heart', soundscape: 'silence', heartSound: 'pulse' }), { frames: beats });
    expect(centroid(slice(pulse.left, 3, 10))).toBeLessThan(250);
  });

  it('body mode: drops thicken with movement, thin out with stillness', () => {
    const still = renderFb(20, () => ({ stillness: 0.95 }), fbSet({ mode: 'body', soundscape: 'silence' }));
    const moving = renderFb(20, () => ({ movement: 0.9 }), fbSet({ mode: 'body', soundscape: 'silence' }));
    const rs = rms(slice(still.left, 8, 20));
    const rm = rms(slice(moving.left, 8, 20));
    console.log(`body drops: still ${rs.toFixed(4)}, moving ${rm.toFixed(4)}`);
    expect(rm).toBeGreaterThan(rs * 2);
    expect(rs).toBeGreaterThan(0);
  });

  it('breath mode: pacer runs, harmony layer warms with breath harmony', () => {
    const lo = renderFb(16, () => ({ breathHarmony: 0.1 }), fbSet({ mode: 'breath', soundscape: 'silence', volumes: { breathGuide: 0 } }));
    const hi = renderFb(16, () => ({ breathHarmony: 0.95 }), fbSet({ mode: 'breath', soundscape: 'silence', volumes: { breathGuide: 0 } }));
    const a = slice(lo.left, 8, 16);
    const b = slice(hi.left, 8, 16);
    expect(rms(b)).toBeGreaterThan(rms(a) * 1.5);
    expect(centroid(b)).toBeGreaterThan(centroid(a));
    expect(hi.core.status().pacer.enabled).toBe(true);
  });

  it('combined mode: mind on the soundscape, heart and body on their own layers', () => {
    const fb = new FeedbackBinder(synthVoices(fbSet({ mode: 'combined' })));
    const c = fb.handle({ mindIndex: 0.7, movement: 0.4, heartBeats: true, breathHarmony: 0.9 });
    expect(c.scape).toBeCloseTo(0.3);
    expect(c.drops).toBeCloseTo(0.4);
    expect(c.heartLayer).toBe(true);
    expect(c.harmony).toBeNull();
    const fb2 = new FeedbackBinder(synthVoices(fbSet({ mode: 'combined', combinedBreath: true })));
    expect(fb2.handle({ breathHarmony: 0.9 }).harmony).toBeCloseTo(0.9);
    expect(fb.traceAll().map((t) => t.element)).toEqual(['soundscape', 'heart_layer', 'drops', 'harmony', 'pacer', 'rewards', 'recovery', 'sleep', 'wake']);
  });

  it('rhythm tones mix with any mode, and rhythm mode has no soundscape', () => {
    const tone = (t: number, tick: number): Frame[] => {
      const out: Frame[] = [];
      if (tick % 8 === 0) out.push(slowFrame(t, { tracks: [{ id: 1, freq: 10 }] }));
      out.push(fastFrame(t, [{ id: 1, freq: 10, height: 15 }]));
      return out;
    };
    const both = renderFb(8, () => mind(0.5), fbSet({ soundscape: 'drone' }), { frames: tone });
    const toneOnly = renderFb(8, () => mind(null), fbSet({ soundscape: 'drone' }), { frames: tone });
    const scapeOnly = renderFb(8, () => mind(0.5), fbSet({ soundscape: 'drone' }));
    expect(rms(slice(both.left, 5, 8))).toBeGreaterThan(rms(slice(toneOnly.left, 5, 8)));
    expect(rms(slice(both.left, 5, 8))).toBeGreaterThan(rms(slice(scapeOnly.left, 5, 8)));
    const noMix = renderFb(8, () => mind(0.5), fbSet({ soundscape: 'silence', mixRhythm: false }), { frames: tone });
    expect(allZero(noMix.left)).toBe(true);
    const rhythmMode = renderFb(8, () => mind(0.5), fbSet({ mode: 'rhythm' }));
    expect(allZero(rhythmMode.left)).toBe(true);
  });
});

describe('rewards and recoveries', () => {
  for (const sound of ['harp', 'swell', 'bowl'] as const) {
    it(`${sound}: plays once per event, with a slow onset, low level, and ends in silence`, () => {
      const ev = [{ kind: 'calm' as const, t: 2 }];
      const r = renderFb(24, (t) => ({ t, rewards: t >= 2 ? ev : [] }), fbSet({ rewardSound: sound }));
      const st = r.core.status().feedback.rewards;
      expect(st.played).toBe(1);
      const peak = maxAbs(r.left);
      expect(peak).toBeGreaterThan(0.002);
      expect(peak).toBeLessThan(0.12);
      // Soft onset: the first 20 ms after the event is under 5% of the reward's peak (a 150 ms rise or slower, never a strike).
      expect(maxAbs(slice(r.left, 2, 2.02))).toBeLessThan(0.05 * peak);
      expect(allZero(slice(r.left, 22, 24))).toBe(true);
      expect(centroid(slice(r.left, 2, 8))).toBeLessThan(1500);
      console.log(`${sound}: peak ${peak.toFixed(4)}, first 50 ms max ${maxAbs(slice(r.left, 2, 2.05)).toExponential(2)}`);
    });
  }

  it('none plays nothing; repeated and stale events are not replayed; the gap limits rate', () => {
    const none = renderFb(8, (t) => ({ t, rewards: [{ kind: 'calm', t: 1 }] }), fbSet({ rewardSound: 'none' }));
    expect(allZero(none.left)).toBe(true);
    // Cumulative list: each event once.
    const evs = [1, 1.5, 2, 9].map((t) => ({ kind: 'still' as const, t }));
    const r = renderFb(12, (t) => ({ t, rewards: evs.filter((e) => e.t <= t) }));
    const st = r.core.status().feedback.rewards;
    // 1 plays, 1.5 and 2 fall inside the 4 s gap, 9 plays.
    expect(st.played).toBe(2);
    expect(st.suppressed).toBe(2);
    // Stale: an event 30 s old is skipped.
    const fb = new FeedbackBinder();
    expect(fb.handle({ t: 40, rewards: [{ kind: 'calm', t: 10 }] }).rewards).toEqual([]);
    expect(fb.skippedEvents).toBe(1);
  });

  it('recovery settle plays, gently', () => {
    const r = renderFb(12, (t) => ({ t, recoveries: t >= 1 ? [{ kind: 'calm', t: 1 }] : [] }));
    expect(r.core.status().feedback.rewards.recoveries).toBe(1);
    const peak = maxAbs(r.left);
    expect(peak).toBeGreaterThan(0.002);
    expect(maxAbs(slice(r.left, 1, 1.05))).toBeLessThan(0.05 * peak);
    expect(allZero(slice(r.left, 1 + 4 + TAIL, 12))).toBe(true);
  });
});

describe('output modes', () => {
  const everything = (t: number): FeedbackInputs => ({ t, mindIndex: 0.3, movement: 0.5, heartBeats: true, breathHarmony: 0.6, rewards: t >= 4 ? [{ kind: 'calm', t: 4 }] : [] });
  const tone = (t: number, tick: number): Frame[] => {
    const out: Frame[] = [];
    if (tick % 8 === 0) out.push(slowFrame(t, { tracks: [{ id: 1, freq: 10 }], alphaDb: 3 }));
    out.push(fastFrame(t, [{ id: 1, freq: 10, height: 15 }]));
    if (tick % 32 === 0) out.push(heartFrame(t, [{ t: t - 0.05 }]));
    return out;
  };
  it('tracking only: exact silence with everything going on', () => {
    const r = renderFb(10, everything, fbSet({ mode: 'combined', outputMode: 'tracking_only' }, { breathGuide: { enabled: true } }), { frames: tone, setup: (c) => c.playAnchor({ ...{ basePitchHz: 200, intervals: [1, 1.5], brightness: 0.3, motionRateHz: 0.1, motionDepth: 0.1, noise: 0.2, space: 0.5, attackS: 1, sustainS: 2, releaseS: 1, level: 1 } } as never) });
    expect(allZero(r.left)).toBe(true);
  });
  it('rewards only ("just birds"): nothing until the reward', () => {
    const r = renderFb(12, everything, fbSet({ mode: 'combined', outputMode: 'rewards_only' }, { breathGuide: { enabled: true } }), { frames: tone });
    expect(allZero(slice(r.left, 0, 4))).toBe(true);
    expect(rms(slice(r.left, 4, 8))).toBeGreaterThan(0);
  });
  it('rhythm only: tones and bed, no soundscape or rewards', () => {
    const r = renderFb(10, everything, fbSet({ mode: 'combined', outputMode: 'rhythm_only' }), { frames: tone });
    const ref = renderFb(10, () => ({}), fbSet({ mode: 'rhythm', volumes: { heartbeat: 0 } }), { frames: tone });
    // Same as the rhythm sounds alone, after the start.
    let d = 0;
    for (let i = SR; i < r.left.length; i++) d = Math.max(d, Math.abs(r.left[i] - ref.left[i]));
    expect(d).toBe(0);
    expect(rms(slice(r.left, 4, 8))).toBeGreaterThan(0);
  });
  it('changing output mode fades over layerFadeS, no step', () => {
    const r = renderFb(20, () => mind(0.4), fbSet({ soundscape: 'drone' }), { at: [[8, (c) => c.setSettings({ feedback: { outputMode: 'tracking_only' } })]] });
    // A raised-cosine fade over 3 s moves at most pi/(2 x 3) of full scale per second: 13.1% per 250 ms.
    expect(maxWindowStep(r.left, 6, 16)).toBeLessThan((Math.PI / (2 * 3)) * 0.25 + 0.02);
    expect(allZero(slice(r.left, 8 + 3 + TAIL, 20))).toBe(true);
  });
});

describe('breath guide patterns', () => {
  it('timings: box 4-4-4-4, balanced 4-4, 4-7-8, resonance 6/min, rate keeps the bpm API', () => {
    expect(breathTiming({ pattern: 'box', bpm: 6 })).toEqual({ inS: 4, holdInS: 4, outS: 4, holdOutS: 4 });
    expect(BREATH_PATTERNS.balanced).toEqual({ inS: 4, holdInS: 0, outS: 4, holdOutS: 0 });
    expect(BREATH_PATTERNS['478']).toEqual({ inS: 4, holdInS: 7, outS: 8, holdOutS: 0 });
    expect(pacerAt(BREATH_PATTERNS.resonance, 0).bpm).toBeCloseTo(6);
    expect(breathTiming({ pattern: 'rate', bpm: 5 })).toEqual({ inS: 6, holdInS: 0, outS: 6, holdOutS: 0 });
    const p = pacerAt(BREATH_PATTERNS.box, 0.3); // 4.8 s: holding in
    expect(p.stage).toBe('holdIn');
    expect(p.lung).toBe(1);
    expect(p.stageRemainingS).toBeCloseTo(3.2);
    expect(pacerAt(BREATH_PATTERNS.box, 0.875).stage).toBe('holdOut');
    // Custom is clamped.
    const s = mergeSettings(DEFAULT_AUDIO_SETTINGS, { breathGuide: { pattern: 'custom', custom: { inS: 0.1, holdInS: -3, outS: 99, holdOutS: 2 } } });
    expect(s.breathGuide.custom).toEqual({ inS: 1, holdInS: 0, outS: 20, holdOutS: 2 });
  });

  it('box breathing sounds: full while holding in, silent while holding out, status tracks the stage', () => {
    const r = renderFb(34, () => undefined, { breathGuide: { enabled: true, pattern: 'box' } }, {
      at: [[18, (c) => expect(c.pacer().stage).toBe('in')], [22, (c) => expect(c.pacer().stage).toBe('holdIn')], [26, (c) => expect(c.pacer().stage).toBe('out')], [30, (c) => expect(c.pacer().stage).toBe('holdOut')]],
    });
    // Cycle 2 starts at 16 s: in 16-20, hold 20-24, out 24-28, hold 28-32.
    expect(rms(slice(r.left, 20.5, 23.5))).toBeGreaterThan(0.01);
    expect(allZero(slice(r.left, 28.3, 31.7))).toBe(true);
    const st = r.core.status().pacer;
    expect(st.pattern).toBe('box');
    expect(st.cycleS).toBe(16);
  });

  it('a new pattern starts at the next cycle, never mid-breath', () => {
    const r = renderFb(30, () => undefined, { breathGuide: { enabled: true, bpm: 6 } }, {
      at: [[12, (c) => c.setSettings({ breathGuide: { pattern: 'box' } })], [15, (c) => expect(c.pacer().cycleS).toBe(10)], [21, (c) => expect(c.pacer().cycleS).toBe(16)]],
    });
    expect(maxDiff(slice(r.left, 11, 22))).toBeLessThan(maxDiff(slice(r.left, 2, 11)) * 1.5);
  });

  it('tone voice swells with the breath, low', () => {
    const r = renderFb(20, () => undefined, { breathGuide: { enabled: true, bpm: 6, voice: 'tone' } });
    expect(rms(slice(r.left, 14.5, 15.5))).toBeGreaterThan(rms(slice(r.left, 9.9, 10.1)) * 5);
    expect(centroid(slice(r.left, 12, 18))).toBeLessThan(300);
  });
});

describe('sleep behaviour', () => {
  it('smart fade: out over fadeOutS when asleep, back softly on waking; null leaves it', () => {
    const sleep = (t: number): FeedbackInputs => ({ mindIndex: 0.5, sleep: { asleep: t < 10 ? false : t < 60 ? true : t < 70 ? null : false, wakeRise: null } });
    const r = renderFb(110, sleep, fbSet({ soundscape: 'drone', sleep: { fadeOutS: 30, returnS: 20, returnLevel: 0.5 } }));
    const awake = rms(slice(r.left, 6, 10));
    expect(rms(slice(r.left, 24, 26))).toBeLessThan(awake * 0.8);
    expect(rms(slice(r.left, 24, 26))).toBeGreaterThan(awake * 0.2);
    expect(allZero(slice(r.left, 40.25 + TAIL, 69))).toBe(true); // asleep, and null keeps it asleep
    expect(maxWindowStep(r.left, 60, 100)).toBeLessThan(0.1);
    const back = rms(slice(r.left, 95, 110));
    expect(back / awake).toBeGreaterThan(0.35);
    expect(back / awake).toBeLessThan(0.65);
  });

  it('wake-up rise: grows with wakeRise, slowly, even with no other input', () => {
    const r = renderFb(70, (t) => ({ sleep: { asleep: true, wakeRise: Math.min(1, t / 60) } }), fbSet({ sleep: { wakeSoundscape: 'drone' } }));
    const a = rms(slice(r.left, 10, 12));
    const b = rms(slice(r.left, 35, 37));
    const c = rms(slice(r.left, 66, 70));
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
    expect(maxWindowStep(r.left, 5, 70)).toBeLessThan(0.05);
    const none = renderFb(10, () => ({ sleep: { asleep: true, wakeRise: null } }));
    expect(allZero(none.left)).toBe(true);
  });
});

describe('session fades and previews', () => {
  it('fade-in from silence at session start and fade-out at the end', () => {
    const r = renderFb(40, () => mind(0.5), fbSet({ soundscape: 'drone', sessionFadeInS: 8, sessionFadeOutS: 10, layerFadeS: 1 }), {
      setup: (c) => c.beginSession(),
      at: [[20, (c) => c.endSession()]],
    });
    expect(rms(slice(r.left, 1, 2))).toBeLessThan(0.2 * rms(slice(r.left, 12, 16)));
    expect(maxWindowStep(r.left, 0.5, 40)).toBeLessThan(0.1);
    expect(allZero(slice(r.left, 30 + TAIL, 40))).toBe(true);
  });

  it('preview sweeps calm to active and back, outside a session, and ends in silence', () => {
    for (const id of SOUNDSCAPE_IDS) {
      const r = renderFb(17, () => undefined, {}, { setup: (c) => c.previewSoundscape(id, 10) });
      if (id === 'silence') {
        expect(allZero(r.left)).toBe(true);
        continue;
      }
      expect(rms(slice(r.left, 4, 6))).toBeGreaterThan(rms(slice(r.left, 0.2, 0.6)));
      expect(allZero(slice(r.left, 10 + TAIL, 17))).toBe(true);
    }
    const stopped = renderFb(13, () => undefined, {}, { setup: (c) => c.previewSoundscape('drone', 10), at: [[4, (c) => c.stopPreview()]] });
    expect(maxDiff(slice(stopped.left, 3.9, 6))).toBeLessThan(maxDiff(slice(stopped.left, 2, 3.9)) * 1.1);
    expect(rms(slice(stopped.left, 4, 4.25))).toBeGreaterThan(0.5 * rms(slice(stopped.left, 3.75, 4)));
    expect(allZero(slice(stopped.left, 4 + 1.5 + TAIL, 13))).toBe(true);
  });
});

describe('safety', () => {
  it('the ceiling is never exceeded, with every layer at once at maximum', () => {
    const worst = (t: number, tick: number): Frame[] => {
      const out: Frame[] = [];
      const tracks = Array.from({ length: 8 }, (_, k) => ({ id: k + 1, freq: 4 + k * 3.3, height: 60 }));
      if (tick % 8 === 0) out.push(slowFrame(t, { tracks, alphaDb: 40, phi: { tracks: [1, 2, 3], excess: 1, active: true }, octave: { tracks: [4, 5], excess: 1, active: true } }));
      out.push(fastFrame(t, tracks));
      if (tick % 4 === 0) out.push(heartFrame(t, [{ t: t - 0.02 }]));
      return out;
    };
    const inputs = (t: number): FeedbackInputs => ({
      t,
      mindIndex: 0,
      movement: 1,
      heartBeats: true,
      heartBpm: 120,
      breathHarmony: 1,
      rewards: [{ kind: 'calm', t: Math.floor(t) }],
      recoveries: [{ kind: 'still', t: Math.floor(t) + 0.5 }],
      sleep: { asleep: false, wakeRise: 1 },
    });
    for (const ceilingDb of [-6, -1, -20]) {
      const settings: AudioSettingsPatch = {
        ceilingDb,
        masterDb: 6,
        maxVoices: 8,
        gains: { tones: 2, bed: 2, bloom: 2, heart: 2, breath: 2, anchor: 2 },
        breathGuide: { enabled: true, voice: 'both' },
        feedback: { mode: 'combined', combinedBreath: true, soundscape: 'crickets', rewardGapS: 1, volumes: { soundscape: 2, feedback: 2, rewards: 2, rhythm: 2, heartbeat: 2, breathGuide: 2 } },
      };
      const r = renderFb(12, inputs, settings, { frames: worst, setup: (c) => c.previewSoundscape('cavern', 12) });
      const ceil = Math.pow(10, ceilingDb / 20);
      const pk = Math.max(maxAbs(r.left), maxAbs(r.right));
      console.log(`worst case, ceiling ${ceilingDb} dBFS: peak ${pk.toFixed(5)} under ${ceil.toFixed(5)}; ${(r.msPerBlock * 1000).toFixed(1)} us per 128-sample block`);
      expect(pk).toBeLessThanOrEqual(ceil);
    }
  });

  it('determinism: the same feedback session renders bit-identical audio', () => {
    const script = (t: number): FeedbackInputs => ({
      t,
      mindIndex: 0.5 + 0.4 * Math.sin(t / 3),
      movement: t > 5 ? 0.6 : 0.1,
      heartBeats: true,
      heartBpm: 64,
      breathHarmony: t / 20,
      rewards: t > 3 ? [{ kind: 'calm', t: 3 }] : [],
      recoveries: t > 7 ? [{ kind: 'still', t: 7 }] : [],
      sleep: { asleep: null, wakeRise: t > 10 ? 0.5 : null },
    });
    const frames = (t: number, tick: number): Frame[] => (tick % 30 === 0 ? [heartFrame(t, [{ t: t - 0.05 }])] : []);
    const set = fbSet({ mode: 'combined', combinedBreath: true, soundscape: 'ocean' });
    const at: At[] = [[6, (c) => c.setSettings({ feedback: { soundscape: 'stream' } })]];
    const a = renderFb(14, script, set, { frames, at });
    const b = renderFb(14, script, set, { frames, at: [[6, (c) => c.setSettings({ feedback: { soundscape: 'stream' } })]] });
    let same = true;
    for (let i = 0; i < a.left.length; i++) if (a.left[i] !== b.left[i] || a.right[i] !== b.right[i]) same = false;
    expect(same).toBe(true);
    expect(rms(a.left)).toBeGreaterThan(0);
    for (const id of SOUNDSCAPE_IDS) {
      const x = createSoundscape(id, SR, 3);
      const y = createSoundscape(id, SR, 3);
      for (let i = 0; i < SR; i++) if (x.run(0.5) !== y.run(0.5)) same = false;
    }
    expect(same).toBe(true);
  });

  it('no binaural difference: left and right differ only by the static room (side well below mid)', () => {
    for (const id of ['rain', 'cavern', 'drone'] as SoundscapeId[]) {
      const r = renderFb(10, () => mind(0.3), fbSet({ soundscape: id }));
      const mid = new Float32Array(r.left.length);
      const side = new Float32Array(r.left.length);
      for (let i = 0; i < mid.length; i++) {
        mid[i] = (r.left[i] + r.right[i]) / 2;
        side[i] = (r.left[i] - r.right[i]) / 2;
      }
      const ratio = rms(slice(side, 5, 10)) / rms(slice(mid, 5, 10));
      console.log(`${id}: side/mid ${(ratio * 100).toFixed(2)}% (room only)`);
      // The side signal is the static room's decorrelated tail (the cavern sends most to it).
      expect(ratio).toBeLessThan(0.3);
    }
  });

  it('CPU per 128-sample block (measured, reported)', () => {
    const rows: string[] = [];
    for (const id of SOUNDSCAPE_IDS) {
      const r = renderFb(10, () => ({ mindIndex: 0.4 }), fbSet({ soundscape: id }));
      rows.push(`${id} ${(r.msPerBlock * 1000).toFixed(1)} us`);
    }
    const busy = renderFb(10, (t) => ({ t, mindIndex: 0.2, movement: 1, heartBeats: true, breathHarmony: 0.5, rewards: [{ kind: 'calm', t: Math.floor(t / 2) * 2 }] }), fbSet({ mode: 'combined', combinedBreath: true, soundscape: 'cavern', rewardGapS: 1 }), {
      frames: (t, tick) => (tick % 24 === 0 ? [heartFrame(t, [{ t: t - 0.05 }])] : []),
      at: [[5, (c) => c.setSettings({ feedback: { soundscape: 'rain' } })]],
    });
    const budgetUs = (128 / SR) * 1e6;
    console.log(`CPU per block (budget ${budgetUs.toFixed(0)} us at 48 kHz): ${rows.join(', ')}; busy combined with crossfade and rewards ${(busy.msPerBlock * 1000).toFixed(1)} us`);
    expect(busy.msPerBlock * 1000).toBeLessThan(budgetUs * 0.5);
  });
});

describe('settings', () => {
  it('feedback settings are clamped and unknown values fall back to defaults', () => {
    const f = mergeFeedbackSettings({}, {
      soundscape: 'thunder' as never,
      mode: 'heart',
      volumes: { soundscape: 9, rewards: -1 },
      sessionFadeInS: 0,
      activityTauS: 1000,
      layerFadeS: 0.1,
      calmLevel: 2,
      sleep: { fadeOutS: 1, returnLevel: 4, wakeSoundscape: 'ocean' },
    });
    expect(f.soundscape).toBe('silence');
    expect(f.mode).toBe('heart');
    expect(f.volumes.soundscape).toBe(2);
    expect(f.volumes.rewards).toBe(0);
    expect(f.sessionFadeInS).toBe(1);
    expect(f.activityTauS).toBe(30);
    expect(f.layerFadeS).toBe(1);
    expect(f.calmLevel).toBe(1);
    expect(f.sleep.fadeOutS).toBe(30);
    expect(f.sleep.returnLevel).toBe(1);
    expect(f.sleep.wakeSoundscape).toBe('ocean');
  });

  it('the stored headset block maps onto audio settings, tolerating old or partial blocks', () => {
    const h = mergeHeadsetFeedback(undefined, { soundscape: 'campfire', breath: { pattern: 'box' } });
    expect(h.soundscape).toBe('campfire');
    expect(h.breath.pattern).toBe('box');
    const patch = headsetFeedbackToAudioPatch(h);
    const s = mergeSettings(DEFAULT_AUDIO_SETTINGS, patch);
    expect(s.feedback.soundscape).toBe('campfire');
    expect(s.breathGuide.pattern).toBe('box');
    expect(s.breathGuide.enabled).toBe(false);
    expect(mergeHeadsetFeedback({ soundscape: 'ocean' } as never).volumes.rewards).toBe(1);
    // Older stored audio settings without the new fields still merge.
    const old = mergeSettings({ ...DEFAULT_AUDIO_SETTINGS, breathGuide: { enabled: true, bpm: 6 } as never, feedback: undefined as never });
    expect(old.breathGuide.pattern).toBe('rate');
    expect(old.feedback.mode).toBe('mind');
  });
});
