import { describe, expect, it, vi } from 'vitest';
import type { Frame } from '../../engine/frames';
import { DEFAULT_SLEEP_SETTINGS, type SleepSettings } from '../../storage/types';
import { OnsetDetector, SmartWake, smootherstep } from '../control';
import { EpochAccumulator, epochFeatures } from '../features';
import { SLEEP_PARAMS as P } from '../params';
import { nightResults, persistentOnset } from '../results';
import { analyseFrames, restageNight, SleepSession, wakeWindowEndT, type SleepNight } from '../session';
import { decide, nightRefs, OnlineStager, stageNight } from '../staging';
import { sleepNightCsv } from '../store';
import type { EpochFeatures, SleepStage, StagedEpoch } from '../types';
import { expand, synthFrames, typicalNight } from './synthetic';

// Synthetic nights take a few seconds each to generate.
vi.setConfig({ testTimeout: 60_000 });

const START = '2026-11-28T22:00:00';
const settings = (over: Partial<SleepSettings> = {}): SleepSettings => ({ ...DEFAULT_SLEEP_SETTINGS, ...over });
const run = (stages: SleepStage[], opt: Parameters<typeof synthFrames>[1] = {}, s: Partial<SleepSettings> = {}) =>
  analyseFrames(synthFrames(stages, opt), { tStart: opt.tStart ?? 0, startedAt: START, settings: settings(s) }, (opt.tStart ?? 0) + stages.length * 30);

function accuracy(planted: SleepStage[], got: (SleepStage | null)[]) {
  const per: Record<string, { n: number; ok: number }> = {};
  let ok = 0;
  planted.forEach((s, i) => {
    per[s] ??= { n: 0, ok: 0 };
    per[s].n++;
    if (got[i] === s) {
      per[s].ok++;
      ok++;
    }
  });
  return { all: ok / planted.length, per: Object.fromEntries(Object.entries(per).map(([k, v]) => [k, v.ok / v.n])) };
}

// One typical night shared by several tests (about 3.6 hours, 433 epochs, frames at 1 per second).
const NIGHT = typicalNight();
const easy = run(NIGHT, { seed: 3 });

describe('staging a planted night', () => {
  it('recovers every planted stage on textbook signatures, online and final', () => {
    const fin = accuracy(NIGHT, easy.staged.map((s) => s.stage));
    const onl = accuracy(NIGHT, easy.online.map((s) => s.stage));
    expect(fin.all).toBeGreaterThanOrEqual(0.97);
    for (const v of Object.values(fin.per)) expect(v).toBeGreaterThanOrEqual(0.95);
    expect(onl.all).toBeGreaterThanOrEqual(0.93);
    expect(easy.results.meanConfidence as number).toBeGreaterThan(0.7);
  });

  it('does not depend on the overall EEG level (night-relative references)', () => {
    const louder = run(NIGHT, { seed: 3, levelDb: 10, blur: 0.3 });
    const quieter = run(NIGHT, { seed: 3, levelDb: -10, blur: 0.3 });
    expect(accuracy(NIGHT, louder.staged.map((s) => s.stage)).all).toBeGreaterThanOrEqual(0.93);
    expect(louder.staged.map((s) => s.stage)).toEqual(quieter.staged.map((s) => s.stage));
  });

  it('degrades, and says so with lower confidence, when the stage signatures are blurred', () => {
    const hard = run(NIGHT, { seed: 5, blur: 0.6 });
    const acc = accuracy(NIGHT, hard.staged.map((s) => s.stage));
    // Measured on this generator: about 0.76 (deep is lost first: it reads as light).
    expect(acc.all).toBeGreaterThanOrEqual(0.65);
    expect(acc.per.wake).toBeGreaterThanOrEqual(0.8);
    expect(hard.results.meanConfidence as number).toBeLessThan(easy.results.meanConfidence as number);
  });

  it('is deterministic: the same frames give the same night, and restaging a stored night changes nothing', () => {
    const again = run(NIGHT, { seed: 3 });
    expect(JSON.stringify(again)).toBe(JSON.stringify(easy));
    const re = restageNight(structuredClone(easy) as SleepNight);
    expect(JSON.stringify(re.staged)).toBe(JSON.stringify(easy.staged));
    expect(JSON.stringify(re.results)).toBe(JSON.stringify(easy.results));
  });

  it('works with engine-rate frames (4 slow frames and 32 fast frames a second)', () => {
    const st = expand([['wake', 6], ['light', 6], ['deep', 8], ['light', 4], ['rem', 6]]);
    const n = run(st, { seed: 9, slowHz: 4, fastHz: 32 });
    expect(n.epochs[0].nSlow).toBe(120);
    expect(n.epochs[0].nFast).toBe(960);
    expect(n.epochs[0].fastArtifactFrac as number).toBeGreaterThan(0);
    expect(n.epochs[10].fastArtifactFrac).toBe(0);
    // REM before 10 minutes of sleep is not allowed; everything else is recovered.
    const got = n.staged.map((s) => s.stage);
    expect(got.slice(0, 6).every((s) => s === 'wake')).toBe(true);
    expect(got.slice(12, 20).filter((s) => s === 'deep').length).toBeGreaterThanOrEqual(7);
  });
});

describe('null and missing data', () => {
  it('epochs without usable EEG are not staged (null with the reason), and a night without EEG has no score', () => {
    const st = expand([['light', 40]]);
    const n = run(st, { badEpochs: new Set(st.map((_, i) => i)) });
    expect(n.staged.every((s) => s.stage === null && s.why === 'insufficient_clean')).toBe(true);
    expect(n.results.score).toEqual({ v: null, why: 'insufficient_clean' });
    expect(n.results.timeAsleepS.v).toBeNull();
    expect(n.results.coverage).toBe(0);
  });

  it('a stretch of bad contact while moving is staged wake from movement alone', () => {
    const st = expand([['wake', 10]]);
    const n = run(st, { badEpochs: new Set([4, 5]) });
    expect(n.staged[4]).toMatchObject({ stage: 'wake', why: 'movement_only' });
  });

  it('without the body block or heart frames the stillness and heart results are null with reasons, staging still works', () => {
    const noBody = run(NIGHT.slice(0, 120), { seed: 4, body: false });
    expect(noBody.results.stillnessPct).toEqual({ v: null, why: 'no_body_data' });
    expect(noBody.results.positions.every((p) => p.label === null)).toBe(true);
    const noHeart = run(NIGHT.slice(0, 120), { seed: 4, noHeart: true });
    expect(noHeart.results.hrAvg.why).toBe('no_heart_data');
    expect(noHeart.results.hrBelowUsualPct.v).toBeNull();
    expect(accuracy(NIGHT.slice(0, 120), noHeart.staged.map((s) => s.stage)).all).toBeGreaterThan(0.9);
  });

  it('an empty epoch (a gap in all frames) is null with no_data', () => {
    const frames = synthFrames(expand([['wake', 6]]), { seed: 1 }).filter((f) => f.t < 60 || f.t >= 90);
    const n = analyseFrames(frames, { tStart: 0, startedAt: START, settings: settings() }, 180);
    expect(n.staged[2]).toMatchObject({ stage: null, why: 'no_data' });
  });
});

describe('epoch features', () => {
  it('closes epochs on the session grid, skips gaps as empty epochs and holds only the current epoch', () => {
    const acc = new EpochAccumulator(100);
    const frames = synthFrames(expand([['light', 3]]), { seed: 1, tStart: 100 });
    const closed: EpochFeatures[] = [];
    for (const f of frames) closed.push(...acc.push(f));
    closed.push(...acc.flushUntil(190));
    expect(closed.map((e) => [e.t0, e.t1])).toEqual([[100, 130], [130, 160], [160, 190]]);
    expect(closed[0].nSlow).toBe(30);
    expect(closed[0].frontal.spindleFrac as number).toBeGreaterThan(0.1);
    expect(closed[0].frontal.kcCount as number).toBeGreaterThanOrEqual(1);
    // Frames before the start are ignored.
    expect(new EpochAccumulator(100).push(frames[0] && { ...frames[0], t: 50 } as Frame)).toEqual([]);
  });

  it('reads eye movements from the frontal pair only, and position by majority', () => {
    const frames = synthFrames(expand([['rem', 1]]), { seed: 2 });
    const slow = frames.filter((f) => f.kind === 'slow');
    const heart = frames.filter((f) => f.kind === 'heart');
    const e = epochFeatures(0, 0, 30, slow, [], heart);
    expect(e.eyeMoveFrac as number).toBeGreaterThan(0.1);
    const temporalOnly = slow.map((f) => ({ ...f, quality: f.quality.map((q) => (q.name.startsWith('AF') ? { ...q, artifacts: [] } : q)) }));
    expect(epochFeatures(0, 0, 30, temporalOnly, [], heart).eyeMoveFrac).toBe(0);
    expect(e.position).toBe('back');
  });
});

/** A hand-built epoch for rule tests. */
function feat(i: number, over: Partial<EpochFeatures> = {}, site: Partial<EpochFeatures['frontal']> = {}): EpochFeatures {
  const s = { n: 30, swDb: 10, deltaDb: 12, thetaDb: 8, alphaDb: 6, sigmaDb: 2, betaDb: 3, gammaDb: 0, sigmaAboveBgDb: 0, thetaAboveBgDb: 1, gammaAboveBgDb: 0, spindleFrac: 0, kcCount: 0, thetaBursts: 0, ...site };
  return {
    i, t0: i * 30, t1: i * 30 + 30, nSlow: 30, nFast: 0, nHeart: 30, validFrac: 1, frontal: s, temporal: s,
    eyeMoveFrac: 0, blinkFrac: 0, muscleFrac: 0, motionFrac: 0, fastArtifactFrac: null, emgDb: 2, cleanFrac: 0.9,
    hrBpm: 55, hrMinBpm: 54, rmssdMs: 40, movement: 0, stillFrac: 1, position: 'back', nBody: 30, nPosition: 30, ...over,
  };
}
const WAKE = (i: number) => feat(i, { emgDb: 9, blinkFrac: 0.15, stillFrac: 0.5 }, { alphaDb: 11, thetaDb: 7 });
const LIGHT = (i: number) => feat(i, {}, { swDb: 14, spindleFrac: 0.3 });
const DEEP = (i: number) => feat(i, {}, { swDb: 20 });
const REM = (i: number) => feat(i, { eyeMoveFrac: 0.3, emgDb: 1 });

describe('staging rules', () => {
  const night = [...Array.from({ length: 10 }, (_, i) => WAKE(i)), ...Array.from({ length: 30 }, (_, i) => LIGHT(10 + i))];
  const refs = nightRefs(night);

  it('each planted signature decides its stage', () => {
    expect(decide(WAKE(0), refs, null).stage).toBe('wake');
    expect(decide(LIGHT(0), refs, null).stage).toBe('light');
    expect(decide(DEEP(0), refs, null).stage).toBe('deep');
    expect(decide(REM(0), refs, null).stage).toBe('rem');
  });

  it('weak evidence takes the context stage at low confidence', () => {
    const flat = feat(0, { emgDb: 2 }, { swDb: 10, alphaDb: 7, thetaDb: 7 });
    const d = decide(flat, refs, 'deep');
    expect(d).toMatchObject({ stage: 'light', why: 'context', confidence: P.context_conf });
    expect(decide(flat, refs, null).stage).toBe('wake');
  });

  it('no REM before ten minutes of sleep (REM gate), online and final', () => {
    const eps = [WAKE(0), WAKE(1), WAKE(2), WAKE(3), REM(4), REM(5), LIGHT(6)];
    expect(stageNight(eps)[4]).toMatchObject({ stage: 'light', why: 'rem_gate' });
    const o = new OnlineStager();
    const got = eps.map((e) => o.push(e));
    expect(got[4].stage).toBe('light');
  });

  it('a weak single-epoch island takes its neighbours stage; an arousal with movement is kept', () => {
    const base = Array.from({ length: 40 }, (_, i) => (i < 6 ? WAKE(i) : LIGHT(i)));
    const weak = feat(20, {}, { swDb: 10.5, alphaDb: 7.5, thetaDb: 7 }); // barely anything
    const withIsland = base.map((e, i) => (i === 20 ? weak : e));
    expect(stageNight(withIsland)[20].stage).toBe('light');
    const arousal = base.map((e, i) => (i === 20 ? feat(20, { motionFrac: 0.6, stillFrac: 0.2, emgDb: 9 }) : e));
    expect(stageNight(arousal)[20].stage).toBe('wake');
  });

  it('REM continuity bridges a weak light epoch between REM epochs', () => {
    const base = Array.from({ length: 60 }, (_, i) => (i < 4 ? WAKE(i) : i >= 40 ? REM(i) : LIGHT(i)));
    const weak = feat(50, { emgDb: 1 }, { swDb: 11.5, thetaDb: 8, alphaDb: 6 });
    const eps = base.map((e, i) => (i === 50 ? weak : e));
    expect(stageNight(eps)[50]).toMatchObject({ stage: 'rem', why: 'smoothed' });
  });
});

describe('sleep onset and wake (smart fade)', () => {
  const ep = (i: number, stage: SleepStage | null, confidence = 0.8): StagedEpoch => ({ i, t0: i * 30, t1: i * 30 + 30, stage, confidence, why: 'rules', evidence: null });

  it('null before data, false while awake, true after the onset run, false after the wake run', () => {
    const d = new OnsetDetector();
    expect(d.asleep).toBeNull();
    d.pushEpoch(ep(0, 'wake'));
    expect(d.asleep).toBe(false);
    for (let i = 1; i <= 3; i++) d.pushEpoch(ep(i, 'light'));
    expect(d.asleep).toBe(false);
    d.pushEpoch(ep(4, 'light'));
    expect(d.asleep).toBe(true);
    expect(d.firstOnsetT).toBe(30);
    d.pushEpoch(ep(5, 'wake'));
    expect(d.asleep).toBe(true);
    d.pushEpoch(ep(6, 'wake'));
    expect(d.asleep).toBe(false);
  });

  it('low-confidence sleep does not count as onset; unknown epochs are held briefly, then null', () => {
    const d = new OnsetDetector();
    for (let i = 0; i < 6; i++) d.pushEpoch(ep(i, 'light', 0.1));
    expect(d.asleep).toBe(false);
    for (let i = 6; i < 6 + P.null_hold_epochs; i++) d.pushEpoch(ep(i, null, 0));
    expect(d.asleep).toBe(false);
    d.pushEpoch(ep(20, null, 0));
    expect(d.asleep).toBeNull();
  });

  it('continuous movement wakes at once while asleep', () => {
    const d = new OnsetDetector();
    for (let i = 0; i < 5; i++) d.pushEpoch(ep(i, 'deep'));
    expect(d.asleep).toBe(true);
    for (let t = 200; t < 200 + P.move_wake_s - 1; t++) d.pushStill(t, false);
    expect(d.asleep).toBe(true);
    d.pushStill(200 + P.move_wake_s, false);
    expect(d.asleep).toBe(false);
  });

  it('on the planted night, onset comes a few epochs after the planted onset and the events follow the planted wake bouts', () => {
    const asleepT = easy.events.filter((e) => e.type === 'asleep').map((e) => e.t);
    expect(asleepT[0]).toBe((24 + P.onset_epochs) * 30);
    expect(easy.events.filter((e) => e.type === 'awake').length).toBeGreaterThanOrEqual(3);
  });
});

describe('smart wake-up', () => {
  const ep = (t1: number, stage: SleepStage): StagedEpoch => ({ i: 0, t0: t1 - 30, t1, stage, confidence: 0.8, why: 'rules', evidence: null });

  it('starts the rise at the first light epoch inside the window, never from deep sleep or REM', () => {
    const w = new SmartWake({ windowEndT: 3600, windowS: 1800, riseS: 600 });
    w.pushEpoch(ep(1500, 'light')); // before the window
    w.pushEpoch(ep(2000, 'deep'));
    w.pushEpoch(ep(2030, 'rem'));
    expect(w.riseStartT).toBeNull();
    w.pushEpoch(ep(2400, 'light'));
    expect(w.riseStartT).toBe(2400);
    expect(w.reason).toBe('light_sleep');
  });

  it('starts at the window end when no light sleep comes, and rises smoothly from 0 to 1', () => {
    const w = new SmartWake({ windowEndT: 3600, windowS: 1800, riseS: 600 });
    w.pushEpoch(ep(3000, 'deep'));
    w.tick(3599);
    expect(w.rise(3599)).toBe(0);
    w.tick(3600);
    expect(w.reason).toBe('window_end');
    let prev = 0;
    let maxStep = 0;
    for (let t = 3600; t <= 4300; t++) {
      const r = w.rise(t);
      expect(r).toBeGreaterThanOrEqual(prev);
      maxStep = Math.max(maxStep, r - prev);
      prev = r;
    }
    expect(prev).toBe(1);
    // No step: the largest change in one second is under 1/300 of the range for a 10 minute rise.
    expect(maxStep).toBeLessThan(1 / 300);
    expect(smootherstep(0)).toBe(0);
    expect(smootherstep(1)).toBe(1);
  });

  it('off means no rise, ever', () => {
    const w = new SmartWake({ windowEndT: null, windowS: 1800, riseS: 600 });
    w.pushEpoch(ep(100, 'light'));
    w.tick(1e6);
    expect(w.rise(1e6)).toBe(0);
  });

  it('computes the window end from the local wake time', () => {
    expect(wakeWindowEndT('2026-11-28T22:00:00', 5, '07:00')).toBe(5 + 9 * 3600);
    expect(wakeWindowEndT('2026-11-28T06:00:00', 0, '07:30')).toBe(1.5 * 3600);
    expect(wakeWindowEndT('2026-11-28T22:00:00', 0, '25:00')).toBeNull();
    expect(wakeWindowEndT('2026-11-28T22:00:00', 0, 'soon')).toBeNull();
  });

  it('on a planted night the live session starts the rise in light sleep inside the window', () => {
    // Window ends at epoch 300 (2.5 h), 30 minutes long: planted stages there are deep/light/rem.
    const frames = synthFrames(NIGHT, { seed: 3 });
    const s = new SleepSession({ tStart: 0, startedAt: START, settings: settings({ smartWake: true, riseMin: 5 }), windowEndT: 300 * 30 });
    const rises: number[] = [];
    s.subscribe((o) => rises.push(o.wakeRise));
    for (const f of frames) s.push(f);
    const night = s.finish(NIGHT.length * 30, { id: 'x', profileId: 'p', sessionId: null, endedAt: null, recordingId: null });
    const rise = night.events.find((e) => e.type === 'wake_rise');
    expect(rise).toBeDefined();
    const k = Math.round((rise as { t: number }).t / 30) - 1;
    expect(NIGHT[k]).toBe('light');
    expect((rise as { t: number }).t).toBeGreaterThanOrEqual(300 * 30 - 1800);
    expect(rise?.detail).toBe('light_sleep');
    expect(rises.at(-1)).toBe(1);
  });
});

describe('night results', () => {
  const r = easy.results;
  it('time asleep, stage times, onset latency and wake count match the planted night', () => {
    expect(r.onsetLatencyS.v).toBe(24 * 30);
    const planted = (s: SleepStage) => NIGHT.filter((x) => x === s).length * 30;
    expect(r.stageS.deep).toBe(planted('deep'));
    expect(r.stageS.rem).toBe(planted('rem'));
    expect(r.timeAsleepS.v).toBe(planted('light') + planted('deep') + planted('rem'));
    // Planted wake bouts inside the night: 3 and 4 epochs (both counted), the final wake is not inside.
    expect(r.wakeCount.v).toBe(2);
    expect(r.wasoS.v).toBe(7 * 30);
    expect(persistentOnset(easy.staged)).toBe(24);
  });

  it('heart rate trend, below-usual share, stillness and positions', () => {
    expect(r.hrAvg.v as number).toBeGreaterThan(52);
    expect(r.hrAvg.v as number).toBeLessThan(60);
    expect(r.hrLowest.v as number).toBeLessThan(r.hrAvg.v as number);
    expect(r.hrUsual.source).toBe('pre_sleep_wake');
    expect(r.hrBelowUsualPct.v as number).toBeGreaterThan(90);
    expect(r.hrTrend.length).toBe(Math.ceil((NIGHT.length * 30) / P.hr_bin_s));
    expect(r.stillnessPct.v as number).toBeGreaterThan(85);
    expect(r.positions.length).toBeGreaterThan(3);
    expect(Object.keys(r.positionShare).sort()).toEqual(['back', 'left', 'right', 'upright']);
    const withUsual = nightResults(easy.epochs, easy.staged, { usualHrBpm: 50 });
    expect(withUsual.hrUsual.source).toBe('profile');
    expect(withUsual.hrBelowUsualPct.v as number).toBeLessThan(10);
  });

  it('deep sleep points and the sleep score follow the written formula', () => {
    expect(r.deepPoints.v).toBe(Math.round(r.stageS.deep / 60));
    const tst = r.timeAsleepS.v as number;
    const eff = tst / r.stagedS;
    const parts = {
      duration: 40 * Math.min(1, tst / (8 * 3600)),
      efficiency: 20 * Math.min(1, Math.max(0, (eff - 0.65) / 0.3)),
      deep: 15 * Math.min(1, (r.stageShare.deep as number) / 0.2),
      rem: 15 * Math.min(1, (r.stageShare.rem as number) / 0.22),
      continuity: 10 * Math.max(0, 1 - 2 / 5),
    };
    expect(r.scoreParts?.duration).toBeCloseTo(parts.duration, 9);
    expect(r.scoreParts?.efficiency).toBeCloseTo(parts.efficiency, 9);
    expect(r.score.v).toBe(Math.round(parts.duration + parts.efficiency + parts.deep + parts.rem + parts.continuity));
    const shortTarget = nightResults(easy.epochs, easy.staged, { targetHours: 3 });
    expect(shortTarget.scoreParts?.duration).toBe(40);
  });

  it('a night of only wake has no sleep results', () => {
    const n = run(expand([['wake', 60]]), { seed: 2 });
    expect(n.results.timeAsleepS).toEqual({ v: null, why: 'no_sleep' });
    expect(n.results.score.why).toBe('no_sleep');
  });
});

describe('Frontier readings', () => {
  const f = easy.results.frontier;
  it('lucid-dream windows only in REM late in the night (detection only)', () => {
    expect(f.label).toBe('night_signals');
    expect(f.lucidWindows.length).toBeGreaterThan(0);
    const onset = easy.results.onsetT as number;
    for (const w of f.lucidWindows) {
      expect(w.t0 - onset).toBeGreaterThanOrEqual(P.lucid_after_onset_s);
      for (let t = w.t0; t < w.t1; t += 30) expect(NIGHT[t / 30]).toBe('rem');
    }
  });

  it('the live lucid cue is off unless the setting is on', () => {
    expect(easy.events.some((e) => e.type === 'lucid_cue')).toBe(false);
    const on = run(NIGHT, { seed: 3 }, { lucidCue: true });
    expect(on.events.some((e) => e.type === 'lucid_cue')).toBe(true);
  });

  it('finds the four planted NREM-REM cycles, with slow-wave activity falling across the night', () => {
    expect(f.cycles.length).toBe(4);
    expect(f.cycles[0].deepS).toBeGreaterThan(f.cycles[3].deepS);
    expect(f.swaSlopeDbPerH as number).toBeLessThan(0);
    expect(f.spindleDensity as number).toBeGreaterThan(0.2);
  });

  it('tracks hypnagogic onset: alpha dropout before the first light epoch, with theta bursts', () => {
    expect(f.hypnagogic.alphaDropoutT).not.toBeNull();
    expect(f.hypnagogic.firstLightT).toBe(24 * 30);
    expect(f.hypnagogic.thetaBursts as number).toBeGreaterThan(0);
  });
});

describe('export', () => {
  it('writes one CSV row per epoch with empty cells for values not measured', () => {
    const csv = sleepNightCsv(easy);
    const rows = csv.trim().split('\n').filter((l) => !l.startsWith('#'));
    expect(rows.length).toBe(NIGHT.length + 1);
    expect(rows[1].split(',')[2]).toBe('W');
    expect(csv).toContain('not a medical sleep test');
  });
});
