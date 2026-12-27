import { describe, expect, it } from 'vitest';
import {
  activeRoomNotchLines,
  buildRoomProfile,
  isHeadsetLine,
  landmarkCount,
  PHI,
  RoomNotchBank,
  roomProfileSnapshot,
  saveRoomProfile,
  scoreHarmonicChain,
  setRoomFilterActive,
  SpaceAnalyzer,
} from './scanner';

function synthInterleaved(
  seconds: number,
  rateHz: number,
  nCh: number,
  fn: (t: number, ch: number) => number,
): Float32Array {
  const n = Math.round(seconds * rateHz);
  const out = new Float32Array(n * nCh);
  for (let i = 0; i < n; i++) {
    const t = i / rateHz;
    for (let c = 0; c < nCh; c++) out[i * nCh + c] = fn(t, c);
  }
  return out;
}

describe('SpaceAnalyzer & RoomNotchBank', () => {
  it('detects 60 Hz mains and narrowband room appliance hum lines within 0.25 Hz', () => {
    const an = new SpaceAnalyzer();
    const samples = synthInterleaved(6, 256, 4, (t, c) =>
      25 * Math.sin(2 * Math.PI * 60 * t) +
      9 * Math.sin(2 * Math.PI * 36 * t) +
      0.8 * Math.sin(2 * Math.PI * (7.5 + c * 0.1) * t),
    );
    const snap = an.push(samples, 4, 256, ['TP9', 'AF7', 'AF8', 'TP10']);
    expect(snap).not.toBeNull();
    expect(snap!.mainsHz).toBe(60);
    expect(snap!.mainsRatio).toBeGreaterThan(0.5);
    expect(snap!.humLines.some((h) => Math.abs(h.hz - 60) <= 0.3)).toBe(true);
    expect(snap!.humLines.some((h) => Math.abs(h.hz - 36) <= 0.3)).toBe(true);

    const profile = buildRoomProfile([snap!, snap!, snap!], 15, '2026-12-04T12:00:00Z');
    expect(profile.mainsHz).toBe(60);
    expect(profile.humLinesHz.some((f) => Math.abs(f - 60) <= 0.3)).toBe(true);
    expect(profile.humLinesHz.some((f) => Math.abs(f - 36) <= 0.3)).toBe(true);
  });

  it('RoomNotchBank knocks out 60 Hz hum by > 25 dB while leaving 10 Hz alpha amplitude intact', () => {
    const bank = new RoomNotchBank();
    const rate = 256;
    const raw = synthInterleaved(4, rate, 2, (t) => 30 * Math.sin(2 * Math.PI * 60 * t) + 10 * Math.sin(2 * Math.PI * 10 * t));
    const filtered = bank.process(raw, 2, rate, [60]);

    // Measure steady-state amplitude over the final 2 seconds (after Q=35 biquad settles).
    const startFrame = 2 * rate;
    const endFrame = 4 * rate;
    let goertzel10Re = 0, goertzel10Im = 0;
    let goertzel60Re = 0, goertzel60Im = 0;
    const count = endFrame - startFrame;
    for (let i = startFrame; i < endFrame; i++) {
      const y = filtered[i * 2];
      const t = i / rate;
      goertzel10Re += y * Math.cos(2 * Math.PI * 10 * t);
      goertzel10Im += y * Math.sin(2 * Math.PI * 10 * t);
      goertzel60Re += y * Math.cos(2 * Math.PI * 60 * t);
      goertzel60Im += y * Math.sin(2 * Math.PI * 60 * t);
    }
    const amp10 = (2 * Math.hypot(goertzel10Re, goertzel10Im)) / count;
    const amp60 = (2 * Math.hypot(goertzel60Re, goertzel60Im)) / count;

    expect(amp10).toBeGreaterThan(9.8);
    expect(amp10).toBeLessThan(10.2);
    expect(amp60).toBeLessThan(1.0); // > 29 dB attenuation from 30 uV
  });

  it('scores golden ratio and octave peak chains deterministically against surrogate chance', () => {
    const goldenPeaks = [7.29, 7.29 * PHI, 7.29 * PHI * PHI];
    const g1 = scoreHarmonicChain(goldenPeaks, PHI, 42);
    const g2 = scoreHarmonicChain(goldenPeaks, PHI, 42);
    expect(g1).toEqual(g2);
    expect(g1.aboveChance).toBe(true);
    expect(g1.score!).toBeGreaterThan(0.95);
    expect(g1.score!).toBeGreaterThan(g1.chance!);

    const octavePeaks = [6, 12, 24];
    const o = scoreHarmonicChain(octavePeaks, 2.0, 42);
    expect(o.aboveChance).toBe(true);
    expect(o.score!).toBeGreaterThan(0.95);

    const unrelated = [5.1, 11.9, 29.3];
    const gMiss = scoreHarmonicChain(unrelated, PHI, 42);
    expect(gMiss.aboveChance).toBe(false);
  });

  it('says how many peaks land on a landmark line by chance, and counts overlapping lines once', () => {
    const one = landmarkCount([7.9, 20], [7.83]);
    expect(one.on).toBe(1);
    expect(one.chance).toBeCloseTo((2 * Math.log(8.33 / 7.33)) / Math.log(46 / 0.75), 6);
    expect(landmarkCount([7.9, 20], [7.83, 7.83]).chance).toBeCloseTo(one.chance, 9);
    expect(landmarkCount([], [7.83])).toEqual({ on: 0, chance: 0 });
    expect(isHeadsetLine(21.25)).toBe(true);
    expect(isHeadsetLine(10)).toBe(false);
  });

  it('caches room profile snapshot and active notch lines without re-parsing', () => {
    saveRoomProfile(null);
    setRoomFilterActive(false);
    const snap0 = roomProfileSnapshot();
    expect(snap0.active).toBe(false);
    expect(activeRoomNotchLines()).toEqual([]);
    expect(roomProfileSnapshot()).toBe(snap0);

    saveRoomProfile({ version: 1, capturedAt: '2026-12-04T12:00:00Z', durationS: 15, mainsHz: 60, humLinesHz: [60, 120], rmsUv: 18.2 });
    expect(activeRoomNotchLines()).toEqual([]);
    setRoomFilterActive(true);
    const snap1 = roomProfileSnapshot();
    expect(snap1.active).toBe(true);
    expect(activeRoomNotchLines()).toEqual([60, 120]);
    expect(roomProfileSnapshot()).toBe(snap1);

    saveRoomProfile(null);
    setRoomFilterActive(false);
    expect(activeRoomNotchLines()).toEqual([]);
  });
});
