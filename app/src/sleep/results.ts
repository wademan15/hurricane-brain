/**
 * Night results from the final hypnogram and the epoch features. Pure and deterministic.
 * The sleep score formula is written out in README.md ("Sleep score").
 */
import { mean, median } from './features';
import { SLEEP_PARAMS } from './params';
import { nightRefs, swOf } from './staging';
import type { EpochFeatures, FrontierResults, NightResults, PositionLabel, PositionRun, Res, SleepStage, StagedEpoch, StageTimes } from './types';

const P = SLEEP_PARAMS;
const isSleep = (s: SleepStage | null) => s === 'light' || s === 'deep' || s === 'rem';
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const ok = (v: number): Res => ({ v, why: 'ok' });
const no = (why: Res['why']): Res => ({ v: null, why });

export interface NightOptions {
  /** The person's usual heart rate (for example from earlier nights), or null to use this night's pre-sleep wake. */
  usualHrBpm?: number | null;
  /** Sleep duration that takes all duration points, hours. */
  targetHours?: number;
}

/** Index of the first epoch of the first run of `n` sleep epochs, or -1. */
export function persistentOnset(staged: StagedEpoch[], n: number = P.persist_epochs): number {
  let run = 0;
  for (let i = 0; i < staged.length; i++) {
    run = isSleep(staged[i].stage) ? run + 1 : 0;
    if (run >= n) return i - n + 1;
  }
  return -1;
}

export function nightResults(epochs: EpochFeatures[], staged: StagedEpoch[], opts: NightOptions = {}): NightResults {
  const targetH = opts.targetHours ?? 8;
  const t0 = staged.length ? staged[0].t0 : 0;
  const tEnd = staged.length ? staged[staged.length - 1].t1 : 0;
  const timeInBedS = tEnd - t0;
  const dur = (s: StagedEpoch) => s.t1 - s.t0;
  const stageS: StageTimes = { wake: 0, light: 0, deep: 0, rem: 0, unknown: 0 };
  for (const s of staged) stageS[s.stage ?? 'unknown'] += dur(s);
  const stagedS = timeInBedS - stageS.unknown;
  const coverage = timeInBedS > 0 ? stagedS / timeInBedS : 0;

  const on = persistentOnset(staged);
  let lastSleep = -1;
  for (let i = staged.length - 1; i >= 0; i--) if (isSleep(staged[i].stage)) { lastSleep = i; break; }
  const onsetT = on >= 0 ? staged[on].t0 : null;

  let tst = 0, waso = 0, wakeups = 0;
  if (on >= 0) {
    let bout = 0;
    for (let i = on; i <= lastSleep; i++) {
      const s = staged[i];
      if (isSleep(s.stage)) tst += dur(s);
      if (s.stage === 'wake') {
        waso += dur(s);
        bout++;
      } else {
        if (bout >= P.wake_bout_epochs) wakeups++;
        bout = 0;
      }
    }
  }
  const sleepStages = on >= 0 ? staged.slice(on, lastSleep + 1) : [];
  const shareOf = (k: 'light' | 'deep' | 'rem') => {
    if (!tst) return null;
    return sleepStages.filter((s) => s.stage === k).reduce((a, s) => a + dur(s), 0) / tst;
  };

  // Stillness from the body block.
  let stillN = 0, bodyN = 0;
  for (const e of epochs) if (e.stillFrac !== null && e.nBody) {
    stillN += e.stillFrac * e.nBody;
    bodyN += e.nBody;
  }

  // Heart rate.
  const byI = new Map(epochs.map((e) => [e.i, e]));
  const sleepHr = sleepStages.filter((s) => isSleep(s.stage)).map((s) => byI.get(s.i)?.hrBpm ?? null).filter((v): v is number => v !== null);
  let usual: NightResults['hrUsual'] = { bpm: null, source: 'none' };
  if (opts.usualHrBpm != null && Number.isFinite(opts.usualHrBpm)) usual = { bpm: opts.usualHrBpm, source: 'profile' };
  else {
    const pre = staged.slice(0, on >= 0 ? on : staged.length).filter((s) => s.stage === 'wake').map((s) => byI.get(s.i)?.hrBpm ?? null).filter((v): v is number => v !== null);
    if (pre.length >= 2) usual = { bpm: median(pre), source: 'pre_sleep_wake' };
  }
  const hrTrend: NightResults['hrTrend'] = [];
  for (let b = t0; b < tEnd; b += P.hr_bin_s) {
    const xs = epochs.filter((e) => e.t0 >= b && e.t0 < b + P.hr_bin_s).map((e) => e.hrBpm).filter((v): v is number => v !== null);
    hrTrend.push({ t0: b, t1: Math.min(tEnd, b + P.hr_bin_s), bpm: mean(xs) });
  }

  // Positions.
  const positions: PositionRun[] = [];
  const posTime: Partial<Record<PositionLabel, number>> = {};
  let posTotal = 0;
  for (const e of epochs) {
    const last = positions[positions.length - 1];
    if (last && last.label === e.position && last.t1 === e.t0) last.t1 = e.t1;
    else positions.push({ label: e.position, t0: e.t0, t1: e.t1 });
    if (e.position) {
      posTime[e.position] = (posTime[e.position] ?? 0) + (e.t1 - e.t0);
      posTotal += e.t1 - e.t0;
    }
  }
  const positionShare: Partial<Record<PositionLabel, number>> = {};
  for (const [k, v] of Object.entries(posTime) as [PositionLabel, number][]) positionShare[k] = v / posTotal;

  // Score.
  const sleepKnown = on >= 0;
  let score: Res = no('insufficient_clean');
  let scoreParts: NightResults['scoreParts'] = null;
  const eff = stagedS > 0 && sleepKnown ? tst / stagedS : null;
  if (coverage >= P.score_min_coverage && tst >= P.score_min_sleep_s && eff !== null) {
    const deepShare = shareOf('deep') ?? 0;
    const remShare = shareOf('rem') ?? 0;
    scoreParts = {
      duration: 40 * clamp01(tst / (targetH * 3600)),
      efficiency: 20 * clamp01((eff - P.score_eff[0]) / (P.score_eff[1] - P.score_eff[0])),
      deep: 15 * clamp01(deepShare / P.score_deep_share),
      rem: 15 * clamp01(remShare / P.score_rem_share),
      continuity: 10 * clamp01(1 - wakeups / P.score_wakeups_zero),
    };
    score = ok(Math.round(scoreParts.duration + scoreParts.efficiency + scoreParts.deep + scoreParts.rem + scoreParts.continuity));
  } else if (coverage >= P.score_min_coverage) score = no('no_sleep');

  const confs = staged.filter((s) => s.stage !== null).map((s) => s.confidence);
  return {
    timeInBedS, stagedS, coverage, onsetT,
    onsetLatencyS: onsetT !== null ? ok(onsetT - t0) : no(coverage > 0 ? 'no_sleep' : 'insufficient_clean'),
    timeAsleepS: sleepKnown ? ok(tst) : no(coverage > 0 ? 'no_sleep' : 'insufficient_clean'),
    stageS,
    stageShare: { light: shareOf('light'), deep: shareOf('deep'), rem: shareOf('rem') },
    wasoS: sleepKnown ? ok(waso) : no('no_sleep'),
    wakeCount: sleepKnown ? ok(wakeups) : no('no_sleep'),
    efficiency: eff !== null ? ok(eff) : no('no_sleep'),
    stillnessPct: bodyN ? ok((100 * stillN) / bodyN) : no('no_body_data'),
    hrAvg: sleepHr.length ? ok(mean(sleepHr) as number) : no(epochs.some((e) => e.hrBpm !== null) ? 'no_sleep' : 'no_heart_data'),
    hrLowest: sleepHr.length ? ok(Math.min(...sleepHr)) : no(epochs.some((e) => e.hrBpm !== null) ? 'no_sleep' : 'no_heart_data'),
    hrBelowUsualPct: sleepHr.length && usual.bpm !== null ? ok((100 * sleepHr.filter((h) => h < (usual.bpm as number)).length) / sleepHr.length) : no(sleepHr.length ? 'not_set' : 'no_heart_data'),
    hrUsual: usual,
    hrTrend,
    positions,
    positionShare,
    deepPoints: sleepKnown ? ok(Math.round(stageS.deep / 60)) : no('no_sleep'),
    score,
    scoreParts,
    meanConfidence: mean(confs),
    frontier: frontierResults(epochs, staged, onsetT),
  };
}

/** Frontier, exploratory readings. Labelled "Frontier" wherever shown. */
export function frontierResults(epochs: EpochFeatures[], staged: StagedEpoch[], onsetT: number | null): FrontierResults {
  const byI = new Map(epochs.map((e) => [e.i, e]));
  // Lucid-dream windows: late-night REM runs with dense eye movements (detection only).
  const lucid: { t0: number; t1: number }[] = [];
  if (onsetT !== null) {
    let i = 0;
    while (i < staged.length) {
      if (staged[i].stage !== 'rem') { i++; continue; }
      let j = i;
      while (j + 1 < staged.length && staged[j + 1].stage === 'rem') j++;
      if (j - i + 1 >= P.lucid_min_rem_run) {
        for (let k = i; k <= j; k++) {
          const e = byI.get(staged[k].i);
          if (e && (e.eyeMoveFrac ?? 0) >= P.lucid_eye_frac && staged[k].t0 - onsetT >= P.lucid_after_onset_s) {
            const last = lucid[lucid.length - 1];
            if (last && last.t1 === staged[k].t0) last.t1 = staged[k].t1;
            else lucid.push({ t0: staged[k].t0, t1: staged[k].t1 });
          }
        }
      }
      i = j + 1;
    }
  }

  // Hypnagogic onset: alpha falls below theta after a wake reference, until the first light epoch.
  const aot = (e: EpochFeatures | undefined) => {
    if (!e) return null;
    const a = e.temporal.alphaDb ?? e.frontal.alphaDb;
    const t = e.temporal.thetaDb ?? e.frontal.thetaDb;
    return a !== null && t !== null ? a - t : null;
  };
  const firstLight = staged.findIndex((s) => s.stage === 'light');
  let dropout = -1;
  let sawAlpha = false;
  for (let k = 0; k < (firstLight >= 0 ? firstLight + 1 : staged.length); k++) {
    const v = aot(byI.get(staged[k].i));
    if (v === null) continue;
    if (v > 1) { sawAlpha = true; dropout = -1; }
    else if (sawAlpha && v < 0 && dropout < 0) dropout = k;
  }
  let bursts: number | null = null;
  if (dropout >= 0 && firstLight >= 0) {
    bursts = 0;
    for (let k = dropout; k <= firstLight; k++) {
      const e = byI.get(staged[k].i);
      bursts += Math.max(e?.frontal.thetaBursts ?? 0, e?.temporal.thetaBursts ?? 0);
    }
  }
  const hypnagogic = {
    alphaDropoutT: dropout >= 0 ? staged[dropout].t0 : null,
    firstLightT: firstLight >= 0 ? staged[firstLight].t0 : null,
    thetaBursts: bursts,
    durationS: dropout >= 0 && firstLight >= 0 ? Math.max(0, staged[firstLight].t0 - staged[dropout].t0) : null,
  };

  // NREM-REM cycles: each REM period (merged when closer than cycle_merge_s) ends a cycle.
  const remPeriods: { t0: number; t1: number }[] = [];
  for (const s of staged) {
    if (s.stage !== 'rem') continue;
    const last = remPeriods[remPeriods.length - 1];
    if (last && s.t0 - last.t1 < P.cycle_merge_s) last.t1 = s.t1;
    else remPeriods.push({ t0: s.t0, t1: s.t1 });
  }
  const cycles: FrontierResults['cycles'] = [];
  let cStart = onsetT;
  for (const r of remPeriods) {
    if (cStart === null || r.t1 <= cStart) continue;
    const inC = staged.filter((s) => s.t0 >= (cStart as number) && s.t1 <= r.t1);
    cycles.push({
      t0: cStart, t1: r.t1,
      remS: inC.filter((s) => s.stage === 'rem').reduce((a, s) => a + s.t1 - s.t0, 0),
      deepS: inC.filter((s) => s.stage === 'deep').reduce((a, s) => a + s.t1 - s.t0, 0),
    });
    cStart = r.t1;
  }

  // Slow-wave activity per hour since onset (NREM epochs), and its slope.
  const swaByHour: (number | null)[] = [];
  let slope: number | null = null;
  if (onsetT !== null) {
    const ref = nightRefs(epochs).sw;
    const hours = new Map<number, number[]>();
    for (const s of staged) {
      if (s.stage !== 'light' && s.stage !== 'deep') continue;
      const sw = swOf(byI.get(s.i) as EpochFeatures);
      if (sw === null || ref === null || s.t0 < onsetT) continue;
      const h = Math.floor((s.t0 - onsetT) / 3600);
      if (!hours.has(h)) hours.set(h, []);
      (hours.get(h) as number[]).push(sw - ref);
    }
    const maxH = Math.max(-1, ...hours.keys());
    for (let h = 0; h <= maxH; h++) swaByHour.push(mean(hours.get(h) ?? []));
    const pts = swaByHour.map((v, h) => [h + 0.5, v] as const).filter((p): p is readonly [number, number] => p[1] !== null);
    if (pts.length >= 2) {
      const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
      const my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
      const sxx = pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0);
      slope = sxx > 0 ? pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / sxx : null;
    }
  }

  const lightSp = staged.filter((s) => s.stage === 'light').map((s) => {
    const e = byI.get(s.i);
    return e ? Math.max(e.frontal.spindleFrac ?? -1, e.temporal.spindleFrac ?? -1) : -1;
  }).filter((v) => v >= 0);

  return { label: 'night_signals', lucidWindows: lucid, hypnagogic, cycles, swaByHour, swaSlopeDbPerH: slope, spindleDensity: mean(lightSp) };
}
