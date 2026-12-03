/**
 * The sound characters, the space, the turbulence and the loudness of every layer
 * (design bar section 15). Sound is judged by ear on the rendered clips; these tests hold the
 * parts of the bar that can be measured.
 */

import { describe, expect, it, vi } from 'vitest';
import type { Frame } from '../../engine/frames.ts';
import { PHONE_SPEAKER_HZ, levelSwing, loudnessLufs, phoneSpeaker } from '../loudness.ts';
import { DEFAULT_AUDIO_SETTINGS, type AudioSettingsPatch } from '../settings.ts';
import { Space, renderInSpace, spaceImpulse } from '../space.ts';
import { CHARACTERS, RichNote, SOUND_CHARACTER_IDS, characterNorm, interference, laminarTable, partialGain, toneTable, WARM, brightnessCap } from '../timbre.ts';
import { SR, type TrackSpec, centroid, fastFrame, heartFrame, maxAbs, renderSession, rms, slice, slowFrame, spectrum } from './helpers.ts';
import { BLOOM_PARTIALS, BLOOM_SETS } from '../synth-core.ts';

vi.setConfig({ testTimeout: 240_000 });

const WET: AudioSettingsPatch = { space: { amount: 1 }, turbulence: { amount: 1 } };
const A: TrackSpec[] = [{ id: 1, freq: 10, height: 12 }];
const sess =
  (tracks: (t: number) => TrackSpec[], slow: (t: number) => object = () => ({}), beats = false) =>
  (t: number, tick: number): Frame[] => {
    const out: Frame[] = [fastFrame(t, tracks(t))];
    if (tick % 8 === 0) out.push(slowFrame(t, { tracks: tracks(t), ...slow(t) }));
    if (beats && tick % 32 === 0) out.push(heartFrame(t, [{ t: t - 0.05 }]));
    return out;
  };
const only = (k: string): AudioSettingsPatch => ({ gains: { tones: 0, bed: 0, bloom: 0, heart: 0, breath: 0, anchor: 0, [k]: 1 }, feedback: { mode: 'rhythm' } });
const lufs = (x: Float32Array) => loudnessLufs(x, SR);
const peakAt = (x: Float32Array, hz: number) => {
  const { mag, df } = spectrum(x);
  let m = 0;
  for (let i = Math.round((hz * 0.97) / df); i <= Math.round((hz * 1.03) / df); i++) m = Math.max(m, mag[i]);
  return m;
};

describe('loudness tools', () => {
  it('a 997 Hz sine at -20 dBFS measures -23.0 LUFS (BS.1770)', () => {
    const x = new Float32Array(SR * 5);
    for (let i = 0; i < x.length; i++) x[i] = 0.1 * Math.sin((2 * Math.PI * 997 * i) / SR);
    expect(lufs(x)).toBeCloseTo(-23.0, 1);
    expect(lufs(new Float32Array(SR))).toBe(-Infinity);
  });
  it('the phone-speaker filter removes the bass and keeps the middle', () => {
    const tone = (hz: number) => Float32Array.from({ length: SR }, (_, i) => Math.sin((2 * Math.PI * hz * i) / SR));
    expect(rms(Float32Array.from(phoneSpeaker(tone(60), SR)).subarray(SR / 2))).toBeLessThan(0.002);
    expect(rms(Float32Array.from(phoneSpeaker(tone(1000), SR)).subarray(SR / 2))).toBeGreaterThan(0.69);
    expect(PHONE_SPEAKER_HZ).toBe(350);
  });
});

describe('sound characters', () => {
  it('there are twelve, and none is a bare tone: at least three harmonics within 30 dB of the first, even in the darkest', () => {
    expect(SOUND_CHARACTER_IDS.length).toBe(12);
    const t = new Float64Array(8);
    for (const id of SOUND_CHARACTER_IDS) {
      const c = CHARACTERS[id];
      toneTable(c, 320, { rolloffStartHz: 700, rollExp: 1, sampleRate: SR }, t);
      const audible = Array.from(t).filter((a) => a > t[0] * 0.0316).length;
      expect(audible, id).toBeGreaterThanOrEqual(3);
      expect(c.space.predelayS, id).toBeGreaterThanOrEqual(0.08);
      expect(characterNorm(c)).toBeGreaterThan(0);
      // Nothing folds back: a partial at or above 0.45 of the sample rate is silent.
      expect(partialGain(c, 0.46 * SR, { rolloffStartHz: 700, rollExp: 1, sampleRate: SR })).toBe(0);
    }
  });

  it('the twelve are distinct by spectrum and level with each other (tone within 4.5 LU; each is levelled together with its own air)', () => {
    const tones = SOUND_CHARACTER_IDS.map((id) => slice(renderSession(sess(() => A), 8, { character: id, ...only('tones') }).left, 4, 8));
    const l = tones.map(lufs);
    expect(Math.max(...l) - Math.min(...l)).toBeLessThan(4.5);
    const cents = tones.map(centroid);
    // All twelve are warm, so they differ less in brightness than in harmonic colour.
    expect(Math.max(...cents) / Math.min(...cents)).toBeGreaterThan(1.15);
    const set = new Set(tones.map((x) => Math.round(centroid(x))));
    expect(set.size).toBeGreaterThanOrEqual(8);
  });

  it('every harmonic is a whole multiple of the measured pitch x 32: nothing in a voice beats', () => {
    const x = slice(renderSession(sess(() => [{ id: 1, freq: 9.37, height: 12 }]), 12, { character: 'aurora', ...only('tones') }).left, 4, 12);
    // A voice whose partials were not locked would beat: its 250 ms level would move.
    expect(levelSwing(x, SR).worst).toBeLessThan(0.002);
    const f0 = 9.37 * 32;
    for (const k of [1, 2, 3, 4]) expect(peakAt(x, k * f0)).toBeGreaterThan(20 * peakAt(x, (k + 0.5) * f0));
  });

  it('a rich note has a slow attack (>= 50 ms whatever is asked), can glide, and ends in exact zero', () => {
    const n = new RichNote(SR, 'velvet');
    n.start(220, 0.2, 0.001, 0.3, 0.5);
    const x = new Float32Array(SR * 2);
    for (let i = 0; i < x.length; i++) {
      n.setFreq(220 * (1 + (0.2 * i) / x.length));
      x[i] = n.run();
    }
    const full = maxAbs(slice(x, 0.1, 0.3));
    expect(maxAbs(slice(x, 0, 0.01))).toBeLessThan(full * 0.12);
    expect(maxAbs(slice(x, 0, 0.025))).toBeLessThan(full * 0.6);
    expect(n.done).toBe(true);
    expect(maxAbs(slice(x, 0.86, 2))).toBe(0);
  });
});

describe('golden ratio damping: rough turns smooth as the alignment forms', () => {
  it('the golden-damped voicing is the Fibonacci series held under the warm slope: harmonic n is at most the first divided by the nth Fibonacci number', () => {
    const t = new Float64Array(8);
    laminarTable(CHARACTERS.velvet, 80, { rolloffStartHz: 700, rollExp: 1, sampleRate: SR }, t);
    const fib = [1, 1, 2, 3, 5, 8, 13, 21];
    for (let k = 0; k < 8; k++) {
      const want = k < WARM.harmonics ? Math.min(1 / fib[k], Math.pow(k + 1, -WARM.slope)) * (brightnessCap(80 * (k + 1)) / brightnessCap(80)) : 0;
      expect(t[k] / t[0]).toBeCloseTo(want, 6);
    }
  });

  it('the interference function is the square of the harmonic over its Fibonacci number, for 12 harmonics', () => {
    expect([1, 2, 3, 4, 5, 12, 13].map((n) => interference(n))).toEqual([1, 4, 4.5, 16 / 3, 5, 1, 0]);
    // Each bloom's partials follow it, at the bloom's own level, and the three sets share no partial.
    for (const k of ['phi', 'octave', 'both'] as const) {
      const B = BLOOM_PARTIALS[k];
      expect(Math.hypot(...B.a)).toBeCloseTo(BLOOM_SETS[k].level, 9);
      for (let j = 1; j < B.m.length; j++) expect(B.a[j] * interference(B.m[0])).toBeCloseTo(B.a[0] * interference(B.m[j]), 9);
    }
    const all = [...BLOOM_SETS.phi.m, ...BLOOM_SETS.octave.m, ...BLOOM_SETS.both.m];
    expect(new Set(all).size).toBe(all.length);
    // The golden ratio bloom holds the 5 to 3 major sixth; the bloom for both is built on partial 9.
    expect(BLOOM_SETS.phi.m).toEqual(expect.arrayContaining([3, 5]));
    expect(BLOOM_SETS.both.m).toContain(9);
  });

  it('an aligned tone carries less air and a smoother spectrum than the same tone unaligned', () => {
    const two: TrackSpec[] = [{ id: 1, freq: 10, height: 12 }, { id: 2, freq: 16.18, height: 12 }];
    const st = { character: 'aurora' as const, ...only('tones'), turbulence: { amount: 1 } };
    const rough = slice(renderSession(sess(() => two), 20, st).left, 14, 20);
    const smooth = slice(renderSession(sess(() => two, () => ({ phi: { tracks: [1, 2], excess: 1, active: true } })), 20, st).left, 14, 20);
    // Air between the harmonics (measured half way between the first and second harmonic of the 320 Hz tone).
    const between = (x: Float32Array) => peakAt(x, 400) / peakAt(x, 320);
    expect(between(smooth)).toBeLessThan(between(rough) * 0.2);
    expect(centroid(smooth)).toBeLessThan(centroid(rough));
    // A change of colour, not of loudness.
    expect(Math.abs(lufs(smooth) - lufs(rough))).toBeLessThan(2.5);
    // With turbulence off the tone is the same in both states.
    const off = { ...st, turbulence: { amount: 0 } };
    const a = renderSession(sess(() => two), 6, off).left;
    const b = renderSession(sess(() => two, () => ({ phi: { tracks: [1, 2], excess: 1, active: true } })), 6, off).left;
    expect(maxAbs(Float32Array.from(a, (v, i) => v - b[i]))).toBe(0);
  });
});

describe('the bed is a warm chord tuned to the measured alpha rhythm', () => {
  const bedAt = (hz: number) => slice(renderSession(sess(() => [], () => ({ alphaDb: 4, tracks: [{ id: 9, freq: hz }] })), 26, only('bed')).left, 18, 26); // the bed's pitch follower (4 s) has settled
  it('its bands sit on the alpha tone, one octave down, and its fifth and octave', () => {
    const x = bedAt(10);
    // Root 160 Hz: strong there and at 320, weak between the chord tones.
    expect(peakAt(x, 160)).toBeGreaterThan(3 * peakAt(x, 200));
    expect(peakAt(x, 320)).toBeGreaterThan(2.5 * peakAt(x, 400));
  });
  it('a different measured alpha frequency moves the chord', () => {
    const x = bedAt(12);
    expect(peakAt(x, 192)).toBeGreaterThan(2.5 * peakAt(x, 160));
  });
  it('it is not hiss: under 2% of its energy lies above 2 kHz', () => {
    const { mag, df } = spectrum(bedAt(10));
    let hi = 0;
    let all = 0;
    for (let i = 1; i < mag.length; i++) {
      all += mag[i] * mag[i];
      if (i * df > 2000) hi += mag[i] * mag[i];
    }
    expect(hi / all).toBeLessThan(0.02);
  });
});

describe('the space', () => {
  it('nothing comes back before the predelay, the tail is low-passed, and it decays to exact zero', () => {
    const r = CHARACTERS.velvet.space;
    const { left, right } = spaceImpulse(SR, r, 12);
    expect(maxAbs(left.subarray(0, Math.round(0.08 * SR)))).toBe(0);
    expect(maxAbs(left.subarray(Math.round(0.09 * SR), SR))).toBeGreaterThan(0);
    const sp = new Space(SR, r);
    let last = 0;
    for (let i = 0; i < SR * 30; i++) {
      sp.run(i === 0 ? 1 : 0);
      if (sp.outL !== 0 || sp.outR !== 0) last = i;
    }
    expect(last / SR).toBeLessThan(12);
    expect(sp.ringing).toBe(false);
    // Left and right: the same level, not the same signal.
    expect(rms(right) / rms(left)).toBeGreaterThan(0.7);
    expect(rms(right) / rms(left)).toBeLessThan(1.4);
    let dot = 0;
    for (let i = 0; i < left.length; i++) dot += left[i] * right[i];
    expect(Math.abs(dot) / (rms(left) * rms(right) * left.length)).toBeLessThan(0.25);
    expect(centroid(left)).toBeLessThan(r.dampHz);
  });

  it('a longer decay is longer, not louder', () => {
    const noise = Float32Array.from({ length: SR * 6 }, (_, i) => Math.sin(i * 12.9898) * 43758.5453 % 1 * 0.2);
    const wetRms = (decayS: number) => {
      const sp = new Space(SR, { ...CHARACTERS.velvet.space, amount: 1, decayS });
      let s2 = 0;
      for (let i = 0; i < noise.length; i++) {
        sp.run(noise[i]);
        if (i > SR * 4) s2 += sp.outL * sp.outL;
      }
      return Math.sqrt(s2);
    };
    const ratio = wetRms(6) / wetRms(2);
    expect(ratio).toBeGreaterThan(0.6);
    expect(ratio).toBeLessThan(1.6);
  });

  it('offline: a finished sound gets the same room and ends on zero', () => {
    const n = new RichNote(SR, 'halo');
    n.start(196, 0.2, 0.4, 0.2, 1);
    const mono = Float32Array.from({ length: SR * 2 }, () => n.run());
    const { left, right } = renderInSpace(mono, SR, CHARACTERS.halo.space);
    expect(left.length).toBe(mono.length + Math.round(CHARACTERS.halo.space.decayS * SR));
    expect(left[left.length - 1]).toBe(0);
    expect(rms(left.subarray(mono.length))).toBeGreaterThan(0);
    expect(maxAbs(Float32Array.from(left, (v, i) => v - right[i]))).toBeGreaterThan(0);
  });

  it('in the mix it sits under the dry sound, and the session still ends in exact silence', () => {
    const live = sess(() => A, () => ({ alphaDb: 4 }));
    const r = renderSession((t, tick) => (t < 8 ? live(t, tick) : []), 30, WET);
    const l = slice(r.left, 3, 8);
    const rr = slice(r.right, 3, 8);
    let mid = 0;
    let side = 0;
    for (let i = 0; i < l.length; i++) {
      mid += (l[i] + rr[i]) ** 2;
      side += (l[i] - rr[i]) ** 2;
    }
    const wetDb = 10 * Math.log10((2 * side) / mid);
    expect(wetDb).toBeLessThan(-6);
    expect(wetDb).toBeGreaterThan(-24);
    const last = r.left.findLastIndex((v) => v !== 0) / SR;
    expect(last).toBeGreaterThan(8.5 + DEFAULT_AUDIO_SETTINGS.bedFadeS);
    expect(last).toBeLessThan(24);
    expect(maxAbs(r.left)).toBeLessThanOrEqual(Math.pow(10, DEFAULT_AUDIO_SETTINGS.ceilingDb / 20));
  });

  it('changing the character mid-sound makes no step', () => {
    const r = renderSession(sess(() => A, () => ({ alphaDb: 4 })), 12, WET, undefined);
    const core = r.core;
    const x = new Float32Array(SR * 4);
    core.setSettings({ character: 'zenith' });
    core.render(x, null);
    const before = slice(r.left, 8, 12);
    const step = (y: Float32Array) => {
      let m = 0;
      for (let i = 1; i < y.length; i++) m = Math.max(m, Math.abs(y[i] - y[i - 1]));
      return m;
    };
    expect(Math.abs(x[0] - r.left[r.left.length - 1])).toBeLessThan(step(before) * 2.5);
    expect(step(x.subarray(0, SR / 2))).toBeLessThan(step(before) * 2.5);
  });
});

describe('every layer, every character: level with each other, present on a phone, soft at the start', () => {
  for (const id of SOUND_CHARACTER_IDS) {
    it(id, () => {
      const st = { character: id, ...WET };
      const tone = slice(renderSession(sess(() => A), 9, { ...st, ...only('tones') }).left, 4, 9);
      const bed = slice(renderSession(sess(() => [], () => ({ alphaDb: 4, tracks: A })), 14, { ...st, ...only('bed') }).left, 8, 14);
      const phi = slice(renderSession(sess(() => A, () => ({ phi: { tracks: [1], excess: 1, active: true } })), 14, { ...st, ...only('bloom') }).left, 9, 14);
      const oct = slice(renderSession(sess(() => A, () => ({ octave: { tracks: [1], excess: 1, active: true } })), 14, { ...st, ...only('bloom') }).left, 9, 14);
      const heartR = renderSession(sess(() => [], () => ({}), true), 9, { ...st, ...only('heart') });
      const heart = slice(heartR.left, 2, 9);
      const breath = slice(renderSession(sess(() => []), 20, { ...st, ...only('breath'), breathGuide: { enabled: true, voice: 'both' } }).left, 5, 20);
      const l = { tone: lufs(tone), bed: lufs(bed), phi: lufs(phi), oct: lufs(oct), heart: lufs(heart), breath: lufs(breath) };
      const v = Object.values(l);
      // Level with each other: every layer within 6 LU.
      expect(Math.max(...v) - Math.min(...v), JSON.stringify(l)).toBeLessThan(6);
      // On a phone speaker the tone, the bed and the breath guide keep most of their level, and the
      // heartbeat is still there.
      const ph = (x: Float32Array) => loudnessLufs(phoneSpeaker(x, SR), SR);
      expect(l.tone - ph(tone)).toBeLessThan(6);
      expect(l.bed - ph(bed)).toBeLessThan(12);
      expect(l.breath - ph(breath)).toBeLessThan(3);
      expect(ph(heart)).toBeGreaterThan(-60);
      // Heartbeat: a soft start. Beat at 1.95 s sounds at 2.25 s; 10 ms in it is under a fifth of its peak.
      const beat = slice(heartR.left, 2.25, 2.7);
      expect(maxAbs(beat.subarray(0, SR / 100))).toBeLessThan(maxAbs(beat) * 0.2);
    });
  }
});
