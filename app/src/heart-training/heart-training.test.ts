import { describe, expect, it } from 'vitest';
import {
  analyzeVagalBrake, availablePatterns, binomTail, bpmOf, BREATH_PATTERNS, chancePerPair, conditionsMet, exhaleReading, getPattern, hasHold,
  heartbeatEvoked, HeartLog, initialBrainHeart, levelReached, PHI, ratioMap, readiness, rhythmsFrom, readingFromSamples, scoreInteroception, stepBrainHeart,
  suggestLevel, timeAtLevel, trialOrder, type HeartSample, type MorningReading,
} from './index';
import type { HeartFrame, Measured } from '../engine/frames';

const m = (v: number | null): Measured => (v === null ? { v: null, se: null, why: 'no_data' } : { v, se: null, why: 'ok' });

function sample(t: number, o: Partial<HeartSample> = {}): HeartSample {
  return { t, source: 'headset_ppg', hr: 60, rmssd: 40, lnRmssd: Math.log(40), lnRsa: 6, rsaAmp: 40, vagalIndex: 57, coherence: 0.5, coherenceLevel: 0, breathBpm: 12, breathPhase: 0, correctedFraction: 0, beats: [], ...o };
}

function reading(day: string, ln: number, hr: number | null = 60): MorningReading {
  return { day, at: `${day}T07:00:00Z`, lnRmssd: ln, rmssd: Math.exp(ln), restingHr: hr, rsaAmp: null, lnRsa: null, coherence: null, breathBpm: null, source: 'headset_ppg', sessionId: null, tags: [] };
}

describe('readiness', () => {
  const hist = ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07'].map((d, i) => reading(d, 4 + (i % 2 ? 0.1 : -0.1)));
  it('builds a baseline first', () => {
    const r = readiness(hist.slice(0, 2), reading('2026-11-03', 4));
    expect(r.status).toBe('building_baseline');
    expect(r.score).toBeNull();
  });
  it('scores today against the rolling baseline', () => {
    const usual = readiness(hist, reading('2026-11-08', 4));
    expect(usual.status).toBe('ok');
    expect(usual.score).toBeGreaterThanOrEqual(6);
    const low = readiness(hist, reading('2026-11-08', 3.6));
    expect(low.zone).toBe('red');
    const high = readiness(hist, reading('2026-11-08', 4.15));
    expect(high.zone).toBe('green');
    expect(high.normalRange![0]).toBeLessThan(4);
  });
  it('flags a raised resting heart rate and keeps one reading per day', () => {
    const r = readiness([...hist, reading('2026-11-07', 4.0, 60)], reading('2026-11-08', 4, 70));
    expect(r.hrRaised).toBe(true);
    expect(r.readings).toBe(8);
  });
  it('makes a reading from the last valid ln RMSSD of the session', () => {
    const s = [sample(0, { lnRmssd: null }), sample(1, { lnRmssd: 3.5 }), sample(2, { lnRmssd: 3.7, hr: 62 })];
    const r = readingFromSamples(s, { day: '2026-11-08', at: 'x', sessionId: 's1' })!;
    expect(r.lnRmssd).toBe(3.7);
    expect(r.restingHr).toBeCloseTo(182 / 3, 6);
    expect(readingFromSamples([sample(0, { lnRmssd: null }), sample(1, { lnRmssd: null }), sample(2, { lnRmssd: 4 })], { day: 'd', at: 'x', sessionId: null })).toBeNull();
  });
});

describe('vagal brake', () => {
  const phases = [{ id: 'rest', tStart: 60, tEnd: 180 }, { id: 'challenge', tStart: 180, tEnd: 270 }, { id: 'recovery', tStart: 270, tEnd: 420 }];
  const samples: HeartSample[] = [];
  for (let t = 60; t <= 420; t++) samples.push(sample(t, { lnRsa: t <= 180 ? 6.5 : t <= 270 ? 5.9 : 6.4, breathBpm: 12 }));
  it('reports withdrawal and recovery', () => {
    const r = analyzeVagalBrake(phases, samples);
    expect(r.valid).toBe(true);
    expect(r.withdrawal).toBeCloseTo(0.6, 6);
    expect(r.recovery_).toBeCloseTo(0.5, 6);
    expect(r.recoveryShare).toBeCloseTo(5 / 6, 6);
    expect(r.breathConfound).toBe(false);
    expect(r.text).toMatch(/part of the way|fully/);
  });
  it('flags a breathing change and an unfinished test', () => {
    const s2 = samples.map((s) => ({ ...s, breathBpm: s.t > 180 && s.t <= 270 ? 18 : 12 }));
    expect(analyzeVagalBrake(phases, s2).breathConfound).toBe(true);
    expect(analyzeVagalBrake(phases.slice(0, 2), samples).valid).toBe(false);
    expect(analyzeVagalBrake(phases, samples.map((s) => ({ ...s, lnRsa: null }))).valid).toBe(false);
  });
});

describe('interoception', () => {
  const beats = (t0: number, n: number) => Array.from({ length: n }, (_, i) => ({ t: t0 + i + 0.5, ibi: 1000, flagged: false }));
  const s = [sample(10, { beats: beats(0, 25) }), sample(60, { beats: beats(30, 45) })];
  it('scores counts against detected beats', () => {
    const r = scoreInteroception([{ id: 'a', tStart: 0, tEnd: 25, counted: 20 }, { id: 'b', tStart: 30, tEnd: 75, counted: 45 }], s);
    expect(r.trials[0].accuracy).toBeCloseTo(0.8, 6);
    expect(r.trials[1].accuracy).toBe(1);
    expect(r.score).toBeCloseTo(0.9, 6);
  });
  it('rejects skipped counts and missing beats; shuffles deterministically', () => {
    const r = scoreInteroception([{ id: 'a', tStart: 0, tEnd: 25, counted: null }, { id: 'c', tStart: 100, tEnd: 120, counted: 10 }], s);
    expect(r.score).toBeNull();
    expect(trialOrder(7)).toEqual(trialOrder(7));
    expect([...trialOrder(7)].sort()).toEqual([25, 35, 45]);
  });
});

describe('breath patterns and coherence levels', () => {
  it('hides holds unless allowed and never paces above 12 a minute', () => {
    expect(availablePatterns({ allowHolds: false, child: false }).some(hasHold)).toBe(false);
    expect(availablePatterns({ allowHolds: true, child: false }).some(hasHold)).toBe(true);
    expect(availablePatterns({ allowHolds: false, child: true }).every((p) => p.kids)).toBe(true);
    for (const p of BREATH_PATTERNS) expect(bpmOf(p)).toBeLessThanOrEqual(12);
    expect(bpmOf(getPattern('coherent_6')!)).toBe(6);
    expect(bpmOf(getPattern('resonance')!, 5.5)).toBe(5.5);
  });
  it('levels from score', () => {
    expect(levelReached(null)).toBe(0);
    expect(levelReached(0.7)).toBe(2);
    expect(levelReached(3)).toBe(4);
    expect(timeAtLevel([0.5, 1, null, 2], 2)).toBeCloseTo(2 / 3);
    expect(suggestLevel(2, [0.7, 0.2, 0.65])).toBe(3);
    expect(suggestLevel(2, [0.1, 0.05, 0.1])).toBe(1);
    expect(suggestLevel(4, [1, 1, 1])).toBe(4);
  });
});

describe('frontier', () => {
  it('brain-heart state enters after its dwell and leaves after the exit dwell', () => {
    let s = initialBrainHeart();
    const good = { coherenceScore: 1, alphaDb: 5, couplingP: 0.01 };
    for (let t = 0; t <= 10; t++) s = stepBrainHeart(s, { t, ...good });
    expect(s.active).toBe(true);
    s = stepBrainHeart(s, { t: 11, ...good, couplingP: null });
    expect(s.active).toBe(true);
    for (let t = 12; t <= 16; t++) s = stepBrainHeart(s, { t, ...good, couplingP: 0.5 });
    expect(s.active).toBe(false);
    expect(conditionsMet({ t: 0, coherenceScore: null, alphaDb: 5, couplingP: 0.01 })).toBe(false);
  });
  it('ratio map finds golden and octave steps with the same chance procedure', () => {
    const r = ratioMap([{ id: 'a', label: 'a', hz: 0.1 }, { id: 'b', label: 'b', hz: 0.1 * PHI ** 3 }, { id: 'c', label: 'c', hz: 0.8 }]);
    const ab = r.pairs.find((p) => p.a === 'a' && p.b === 'b')!;
    expect(ab.phi.hit).toBe(true);
    expect(ab.phi.n).toBe(3);
    const ac = r.pairs.find((p) => p.a === 'a' && p.b === 'c')!;
    expect(ac.octave.hit).toBe(true);
    expect(r.phiChance).toBeCloseTo(chancePerPair(PHI));
    expect(r.octaveChance).toBeLessThan(r.phiChance);
    expect(binomTail(0, 3, 0.1)).toBe(1);
    expect(binomTail(3, 3, 0.1)).toBeCloseTo(0.001, 6);
  });
  it('ratio map leaves brain-only pairs to the engine and keeps heart-brain pairs', () => {
    const rs = rhythmsFrom({ hrBpm: 60, breathBpm: null, resonanceHz: null, eegPeaks: [{ id: 'theta1', hz: 6.18 }, { id: 'alpha2', hz: 10 }] });
    const r = ratioMap(rs);
    expect(r.pairs.some((p) => p.a.startsWith('eeg_') && p.b.startsWith('eeg_'))).toBe(false);
    expect(r.pairs.map((p) => `${p.a}:${p.b}`).sort()).toEqual(['heart:eeg_alpha2', 'heart:eeg_theta1']);
  });
  it('heartbeat-evoked probe finds a planted response and not a missing one', () => {
    const fs = 256; const dur = 400; const n = fs * dur;
    let x = 12345; const rnd = () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5);
    const beats: number[] = []; for (let t = 1; t < dur - 1; t += 0.9 + 0.2 * (rnd() + 0.5)) beats.push(t);
    const noise = Float32Array.from({ length: n }, () => 4 * rnd());
    const planted = Float32Array.from(noise);
    for (const tb of beats) { const c = Math.round(tb * fs); for (let i = Math.round(0.25 * fs); i < Math.round(0.45 * fs); i++) if (c + i < n) planted[c + i] += 3; }
    const hit = heartbeatEvoked({ eeg: planted, fs, t0: 0, beats, fromPpg: false, seed: 1 });
    expect(hit.enough).toBe(true);
    expect(hit.z!).toBeGreaterThan(3);
    const miss = heartbeatEvoked({ eeg: noise, fs, t0: 0, beats, fromPpg: false, seed: 1 });
    expect(Math.abs(miss.z!)).toBeLessThan(3);
  });
  it('exhale reading splits lengthening and shortening intervals', () => {
    const r = exhaleReading([{ ibi: 800, flagged: false }, { ibi: 840, flagged: false }, { ibi: 820, flagged: false }, { ibi: 900, flagged: true }]);
    expect(r.slowingMs).toBe(40);
    expect(r.speedingMs).toBe(20);
    expect(r.balance).toBeCloseTo(2 / 3);
  });
});

describe('heart log', () => {
  it('keeps heart frames compactly, nulls as null, and restarts on a new clock', () => {
    const f = (t: number): HeartFrame => ({ kind: 'heart', schema: 1, t, source: 'headset_ppg', beats: [{ t, ibi_ms: 900, flagged: false }], hr_bpm: m(66), rmssd_ms: m(null), sdnn_ms: m(null), lf_power: m(null), hf_power: m(null), resonance_hz: m(null), resonance_strength: m(null), breath_bpm: m(null), breath_phase: m(null), pacer_adherence: m(null), corrected_fraction: 0, high_hrv: { active: false, for_s: 0, stat: m(null), enter_at: null, exit_at: null }, coupling: [], vagal: { ln_rmssd: m(3.2), ln_rsa: m(null), rsa_amp_ms: m(null), vagal_index: m(49) }, coherence: { ratio: m(null), score: m(null), level: m(null), peak_hz: m(null) } });
    const log = new HeartLog();
    log.push(f(10)); log.push(f(11));
    expect(log.all()).toHaveLength(2);
    expect(log.all()[0].lnRmssd).toBe(3.2);
    expect(log.all()[0].rmssd).toBeNull();
    log.push(f(1));
    expect(log.all()).toHaveLength(1);
  });
});
