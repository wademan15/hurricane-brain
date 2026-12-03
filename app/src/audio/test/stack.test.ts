/**
 * Stack tuning (the default): one root on the measured alpha rhythm, every tone, state voice,
 * reward and soundscape pitch a note of that root's major sixth chord. These tests hold the
 * engine to a consonance bar (roughness.ts) and check the per-state sounds.
 */
import { describe, expect, it } from 'vitest';
import { createSoundscape } from '../soundscapes.ts';
import { DEFAULT_AUDIO_SETTINGS, STATE_SOUND_IDS, mergeSettings } from '../settings.ts';
import { notesToPartials, roughness, type SpectralPartial } from '../roughness.ts';
import { KIND_CHORD, KIND_PHRASE, KIND_RATIO } from '../rewards.ts';
import { STACK, stackNote } from '../synth-core.ts';
import { chordIndex, chordNote, contourNotes } from '../../cues/synth.ts';
import { CUE_CONTOURS } from '../../cues/settings.ts';
import { SR, cents, fastFrame, renderSession, rms, slice, slowFrame, spectrum, type Script } from './helpers.ts';
import { MOVE_LIMITS, fastestDrop } from './warm-rules.ts';

const STACKED = { tuning: 'stack', space: { amount: 0 } } as const;
/** A rich note: eight harmonics falling 6 dB per octave. */
const RICH = [1, 1 / 2, 1 / 3, 1 / 4, 1 / 5, 1 / 6, 1 / 7, 1 / 8];
/** The roughness of a just major triad of rich notes: the bar everything pitched must stay near. */
const TRIAD = roughness(notesToPartials([160, 200, 240], RICH));

/** Spectral peaks of a rendered slice, as partials (above -46 dB of the strongest, 40 Hz to 6 kHz). */
function peaks(x: Float32Array): SpectralPartial[] {
  const { mag, df } = spectrum(x);
  let top = 0;
  for (let i = 0; i < mag.length; i++) top = Math.max(top, mag[i]);
  const out: SpectralPartial[] = [];
  for (let i = Math.ceil(40 / df); i < Math.min(mag.length - 1, 6000 / df); i++) {
    if (mag[i] > mag[i - 1] && mag[i] >= mag[i + 1] && mag[i] > top * 0.005) out.push({ hz: i * df, amp: mag[i] / top });
  }
  return out;
}

/** Every peak is a whole harmonic of root / 24 (the stack's common fundamental), within `tolCents`. */
function offStack(ps: SpectralPartial[], rootHz: number, tolCents = 12): SpectralPartial[] {
  const unit = rootHz / 24;
  return ps.filter((p) => Math.abs(cents(p.hz, Math.round(p.hz / unit) * unit)) > tolCents);
}

const session = (alphaHz: number, others: number[], extra: Partial<Parameters<typeof slowFrame>[1]> = {}): Script => (t) => {
  const tracks = [{ id: 1, freq: alphaHz, height: 15 }, ...others.map((f, k) => ({ id: 2 + k, freq: f, height: 14 }))];
  return [fastFrame(t, tracks), slowFrame(t, { tracks, alphaDb: 6, ...extra })];
};

describe('roughness measure', () => {
  it('ranks a fifth smooth, a golden ratio pair rougher and a semitone roughest', () => {
    // Two rich notes in the same register: a fifth, the golden ratio (833 cents) and a semitone.
    const fifth = roughness(notesToPartials([320, 480], RICH));
    const phi = roughness(notesToPartials([320, 320 * 1.6180339887], RICH));
    const semitone = roughness(notesToPartials([320, 320 * 2 ** (1 / 12)], RICH));
    console.log(`roughness: fifth ${fifth.toFixed(3)}, golden ratio ${phi.toFixed(3)}, semitone ${semitone.toFixed(3)}, low triad ${TRIAD.toFixed(3)}`);
    expect(phi).toBeGreaterThan(fifth * 1.5);
    expect(semitone).toBeGreaterThan(phi);
  });
});

describe('stack tuning', () => {
  it('is the default, with no air on the tones', () => {
    expect(DEFAULT_AUDIO_SETTINGS.tuning).toBe('stack');
    expect(DEFAULT_AUDIO_SETTINGS.turbulence.amount).toBe(0);
  });

  it('a tone stands on the chord note nearest its measured frequency x 32, with hysteresis and octave folding', () => {
    // Root 160 Hz (alpha 10 Hz). 16.18 Hz x 32 = 517.8 Hz: nearest chord note is the sixth, 533 Hz (harmonic 80 of root / 24).
    expect(stackNote(517.8, 160)).toBe(80);
    expect(stackNote(320, 160)).toBe(48);
    // Between two notes it keeps the one it has.
    const mid = 160 * Math.sqrt(2 * 2.5);
    expect(stackNote(mid * 1.01, 160, 48)).toBe(48);
    expect(stackNote(mid * 0.99, 160, 60)).toBe(60);
    // 40 Hz x 32 = 1280 Hz comes down an octave to 640 Hz.
    expect(stackNote(1280, 160)).toBe(96);
    // Every note is in the root's major sixth chord, between 1 and 4 times the root (160 to 640 Hz for a 10 Hz alpha).
    for (const h of STACK.tones) {
      expect([1, 5 / 4, 3 / 2, 5 / 3].some((c) => Math.abs(h / 24 / 2 ** Math.floor(Math.log2(h / 24)) - c) < 1e-9)).toBe(true);
      expect(h / 24).toBeGreaterThanOrEqual(1);
      expect(h / 24).toBeLessThanOrEqual(4);
    }
    // Below 400 Hz no two notes are closer than a fourth: nothing muddy low down.
    const low = STACK.tones.filter((h) => (160 * h) / 24 < 400);
    for (let i = 1; i < low.length; i++) expect(low[i] / low[i - 1]).toBeGreaterThanOrEqual(4 / 3 - 1e-9);
  });

  it('the alpha tone is the measured alpha rhythm x 32 exactly, and everything else is a harmonic of the same root', () => {
    for (const alpha of [8.6, 10, 11.3]) {
      const r = renderSession(session(alpha, [6.1, 16.18, 21.7, 41]), 14, STACKED);
      const root = alpha * 16;
      expect(Math.abs(cents(r.core.status().bed.rootHz, root))).toBeLessThan(1);
      const alphaVoice = r.core.status().voices.find((v) => v.id === 1)!;
      expect(Math.abs(cents(alphaVoice.pitchHz, alpha * 32))).toBeLessThan(1);
      const ps = peaks(slice(r.left, 9, 13));
      expect(ps.length).toBeGreaterThan(6);
      expect(offStack(ps, root)).toEqual([]);
    }
  }, 60_000);

  it('the root holds still once it has settled: a drifting alpha moves the alpha tone between chord notes, the chord does not sink', () => {
    // Alpha at 10 Hz, then sliding to 8.4 Hz from 12 s to 30 s. The root settles for 10 s here.
    const script: Script = (t) => {
      const a = t < 12 ? 10 : Math.max(8.4, 10 - (1.6 * (t - 12)) / 18);
      const tracks = [{ id: 1, freq: a, height: 15 }];
      return [fastFrame(t, tracks), slowFrame(t, { tracks, alphaDb: 6 })];
    };
    const r = renderSession(script, 36, { ...STACKED, rootSettleS: 10 });
    expect(Math.abs(cents(r.core.status().bed.rootHz, 160))).toBeLessThan(2);
    // 8.4 Hz x 32 = 268.8 Hz: the alpha tone now stands on the fifth, 240 Hz.
    expect(Math.abs(cents(r.core.status().voices.find((v) => v.id === 1)!.pitchHz, 240))).toBeLessThan(2);
    expect(offStack(peaks(slice(r.left, 32, 35)), 160)).toEqual([]);
  });

  it('an alpha reading that jumps about early cannot bend the chord: the key holds, then retunes once in silence', () => {
    // A tracker finding its peak: 12.9 Hz, then 10 Hz, then the true 8.15 Hz from 4 s on. The root settles for 10 s.
    const script: Script = (t) => {
      const tracks = [{ id: 1, freq: t < 2 ? 12.9 : t < 4 ? 10 : 8.15, height: 15 }];
      return [fastFrame(t, tracks), slowFrame(t, { tracks, alphaDb: 6 })];
    };
    const r = renderSession(script, 30, { ...STACKED, rootSettleS: 10 });
    // While it settles the chord stays in the key it started in (12.9 Hz x 16), however the reading moves.
    expect(offStack(peaks(slice(r.left, 6, 9)), 12.9 * 16)).toEqual([]);
    // Settled: the median reading, 8.15 Hz x 16, reached through silence and held.
    expect(Math.abs(cents(r.core.status().bed.rootHz, 8.15 * 16))).toBeLessThan(2);
    expect(offStack(peaks(slice(r.left, 22, 27)), 8.15 * 16)).toEqual([]);
    // In between there is one dip to silence, and no fall faster than the rule allows.
    const rmsAt = (t: number) => {
      const x = slice(r.left, t, t + 0.05);
      let e = 0;
      for (let i = 0; i < x.length; i++) e += x[i] * x[i];
      return Math.sqrt(e / x.length);
    };
    let quiet = 0;
    for (let t = 9; t < 20; t += 0.05) if (rmsAt(t) < 0.001 * rmsAt(7) && rmsAt(t - 0.05) >= 0.001 * rmsAt(7)) quiet++;
    expect(quiet).toBe(1);
    expect(fastestDrop(slice(r.left, 5, 28))).toBeLessThan(MOVE_LIMITS.dropDbPer100ms.held);
  }, 60_000);

  it('a session with five rhythms and both cascades scores as smooth as a major chord', () => {
    const script = session(10, [6.1, 16.18, 20, 26.2], { phi: { tracks: [1, 3, 5], excess: 0.9, active: true }, octave: { tracks: [1, 4], excess: 0.8, active: true }, thetaDb: 5 });
    const r = renderSession(script, 20, STACKED);
    const rough = roughness(peaks(slice(r.left, 14, 19)));
    // The same session with exact tuning (each tone at its own frequency x 32).
    const exact = renderSession(script, 20, { tuning: 'exact', space: { amount: 0 } });
    const roughExact = roughness(peaks(slice(exact.left, 14, 19)));
    expect(rough).toBeLessThan(TRIAD * 1.5);
    expect(roughExact).toBeGreaterThan(rough * 2);
  }, 60_000);

  it('moving to another note is a crossfade: never a slide, never a drop to silence', () => {
    // A lone beta rhythm steps from 14.5 Hz (464 Hz -> 480) to 19.5 Hz (624 Hz -> 640) at t = 6 s.
    const script: Script = (t) => {
      const tracks = [{ id: 1, freq: 10, height: 15 }, { id: 2, freq: t < 6 ? 14.5 : 19.5, height: 15 }];
      return [fastFrame(t, tracks), slowFrame(t, { tracks })];
    };
    const r = renderSession(script, 12, { ...STACKED, gains: { bed: 0, bloom: 0 } });
    const hasPeak = (a: number, b: number, hz: number) => peaks(slice(r.left, a, b)).some((p) => Math.abs(p.hz - hz) < 4 && p.amp > 0.05);
    expect(hasPeak(3, 5.5, 480)).toBe(true);
    expect(hasPeak(9, 11.5, 640)).toBe(true);
    // Nothing in between is ever sounded (a slide would pass through 500 to 620 Hz).
    for (let t = 5.5; t < 9; t += 0.25) {
      for (const p of peaks(slice(r.left, t, t + 0.7))) expect(p.hz < 500 || p.hz > 620 || p.amp < 0.02, `${t} s: ${p.hz.toFixed(0)} Hz`).toBe(true);
    }
    // The level holds through the change: no 100 ms window falls more than 3 dB under the level before it.
    const rmsAt = (t: number) => {
      const x = slice(r.left, t, t + 0.1);
      let e = 0;
      for (let i = 0; i < x.length; i++) e += x[i] * x[i];
      return Math.sqrt(e / x.length);
    };
    const before = rmsAt(5);
    for (let t = 5.5; t < 10; t += 0.1) expect(20 * Math.log10(rmsAt(t) / before), `${t.toFixed(1)} s`).toBeGreaterThan(-3);
  });

  it('each state is a voice of the one chord, and together they are the whole chord', () => {
    const voices = [STACK.theta, STACK.alpha, STACK.phi, STACK.octave, STACK.both];
    for (const v of voices) for (const n of v.notes) expect(STACK.tones).toContain(n);
    expect([...new Set(voices.flatMap((v) => [...v.notes]))].sort((a, b) => a - b)).toEqual([...STACK.tones]);
    // The alpha voice stands on the alpha tone itself (alpha x 32 = 2 x root); theta is the root beneath it.
    expect(STACK.alpha.notes[0] / 24).toBe(2);
    expect(STACK.theta.notes[0] / 24).toBe(1);
    // Golden ratio: the third and the sixth above the alpha note, 5:4 and 5:3, neighbours in the Fibonacci series.
    expect(STACK.phi.notes.map((n) => n / STACK.alpha.notes[0])).toEqual([5 / 4, 5 / 3]);
    // Every voice keeps the warm slope: no harmonic above the first is stronger than 9 dB per octave allows.
    for (const v of voices) v.h.forEach((a, k) => expect(a).toBeLessThanOrEqual(Math.pow(k + 1, -1.5) + 1e-9));
  });

  it('the full chord is smooth by the roughness measure and heaviest at the bottom', () => {
    const script = session(10, [6.1, 16.18, 20, 26.2, 40], { phi: { tracks: [1, 3, 5], excess: 0.9, active: true }, octave: { tracks: [1, 4, 6], excess: 0.8, active: true }, thetaDb: 6 });
    const ps = peaks(slice(renderSession(script, 20, STACKED).left, 14, 19));
    expect(roughness(ps)).toBeLessThan(0.1);
    const at = (hz: number) => Math.max(0, ...ps.filter((p) => Math.abs(p.hz - hz) < 4).map((p) => p.amp));
    // The alpha note and the root carry the chord; nothing above the alpha note is louder than it.
    for (const hz of [400, 480, 533.3, 640]) expect(at(hz), `${hz} Hz`).toBeLessThan(at(320));
    expect(at(160)).toBeGreaterThan(at(640) * 0.7);
  });

  it('no tone without a measurement: silence in, silence out', () => {
    const r = renderSession((t) => [fastFrame(t, []), slowFrame(t, {})], 4, STACKED);
    expect(rms(r.left)).toBe(0);
  });

  it('is deterministic', () => {
    const a = renderSession(session(10, [16.18, 20]), 5, STACKED);
    const b = renderSession(session(10, [16.18, 20]), 5, STACKED);
    expect(a.left).toEqual(b.left);
  });
});

describe('state sounds', () => {
  const alphaOnly = (db: number): Script => (t) => {
    const tracks = [{ id: 1, freq: 10, height: 15 }];
    return [fastFrame(t, tracks), slowFrame(t, { tracks, alphaDb: db })];
  };
  const only = { ...STACKED, gains: { tones: 0 } } as const;

  it('a chosen sound follows the state: louder as alpha rises, silent without a measurement', () => {
    const settings = { ...only, stateSounds: { alpha: { sound: 'rain' as const } } };
    const lo = rms(slice(renderSession(alphaOnly(1), 20, settings).left, 14, 19));
    const hi = rms(slice(renderSession(alphaOnly(6), 20, settings).left, 14, 19));
    expect(lo).toBeGreaterThan(0);
    expect(hi).toBeGreaterThan(lo * 2);
    const none = renderSession((t) => [fastFrame(t, []), slowFrame(t, {})], 6, settings);
    expect(rms(none.left)).toBe(0);
  });

  it('invert turns it round: quiet as alpha rises', () => {
    const settings = { ...only, stateSounds: { alpha: { sound: 'rain' as const, invert: true } } };
    const lo = rms(slice(renderSession(alphaOnly(1), 20, settings).left, 14, 19));
    const hi = rms(slice(renderSession(alphaOnly(6), 20, settings).left, 14, 19));
    expect(lo).toBeGreaterThan(hi * 2);
  });

  it('choosing a sound replaces the built-in voice of that state, and none silences it', () => {
    const none = renderSession(alphaOnly(6), 12, { ...only, stateSounds: { alpha: { sound: 'none' } } });
    expect(rms(slice(none.left, 8, 11))).toBe(0);
    const dflt = renderSession(alphaOnly(6), 12, only);
    expect(rms(slice(dflt.left, 8, 11))).toBeGreaterThan(0.005);
  });

  it('theta has a voice of its own: a hum on the root, only with a confirmed theta rhythm', () => {
    const script = (confirmed: boolean): Script => (t) => {
      const tracks = confirmed ? [{ id: 2, freq: 6, height: 15 }] : [];
      return [fastFrame(t, tracks), slowFrame(t, { tracks, alphaDb: 0, thetaDb: 6 })];
    };
    const on = renderSession(script(true), 12, only);
    const ps = peaks(slice(on.left, 8, 11));
    expect(ps.some((p) => Math.abs(p.hz - 160) < 3)).toBe(true);
    // Nothing sustained below 100 Hz.
    expect(ps.some((p) => p.hz < 100)).toBe(false);
    expect(rms(slice(renderSession(script(false), 12, only).left, 8, 11))).toBe(0);
  });

  it('settings merge per state and reject unknown sounds', () => {
    const s = mergeSettings(DEFAULT_AUDIO_SETTINGS, { stateSounds: { theta: { sound: 'ocean', invert: true }, phi: { sound: 'siren' as never, level: 7 } } });
    expect(s.stateSounds.theta).toEqual({ sound: 'ocean', level: 1, invert: true });
    expect(s.stateSounds.phi).toEqual({ sound: 'music-vibraphone', level: 1, invert: false });
    expect(s.stateSounds.alpha.sound).toBe('music-piano-upright');
    expect(STATE_SOUND_IDS).toContain('bowl');
    expect(STATE_SOUND_IDS).toContain('nature-birds-morning');
    expect(mergeSettings(DEFAULT_AUDIO_SETTINGS, { stateSounds: { alpha: { sound: 'tone-sine' } } }).stateSounds.alpha.sound).toBe('tone-sine');
  });
});

describe('everything pitched shares the root', () => {
  const inChord = (ratio: number) => {
    const r = ratio / 2 ** Math.floor(Math.log2(ratio));
    return [1, 5 / 4, 3 / 2, 5 / 3].some((c) => Math.abs(r - c) < 1e-9);
  };

  it('reward notes are notes of the root chord', () => {
    for (const r of Object.values(KIND_RATIO)) expect(inChord(r)).toBe(true);
    for (const ch of Object.values(KIND_CHORD)) for (const r of ch) expect(inChord(r)).toBe(true);
    // The harp phrase rises, and stays between 240 and 533 Hz for a 160 Hz root.
    for (const ph of Object.values(KIND_PHRASE)) {
      for (const r of ph) expect(inChord(r) && r >= 1.5 && r <= 10 / 3 + 1e-9).toBe(true);
      expect(ph[0] < ph[1] && ph[1] < ph[2]).toBe(true);
    }
  });

  it('the tonal soundscapes follow the root and stay whole harmonics of it', () => {
    for (const id of ['drone', 'bowl'] as const) {
      const tuning = { rootHz: 147 };
      const sc = createSoundscape(id, SR, 5, tuning);
      const x = new Float32Array(SR * 3);
      for (let i = 0; i < x.length; i++) x[i] = sc.run(1);
      const ps = peaks(x.subarray(SR)).filter((p) => p.amp > 0.03);
      expect(ps.length).toBeGreaterThan(2);
      expect(offStack(ps, 147)).toEqual([]);
    }
  });

  it('cue notes are chord notes whatever the pitch setting, with no slides', () => {
    for (let st = -12; st <= 7; st++) {
      const base = chordIndex(st);
      for (const c of CUE_CONTOURS) for (const n of contourNotes(c, 2)) expect(inChord(chordNote(base + n.step))).toBe(true);
    }
  });
});
