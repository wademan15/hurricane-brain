/**
 * Morning readiness: today's resting ln RMSSD against your own rolling baseline, as a 1-10 score
 * (red 1-3, yellow 4-6, green 7-10), with your normal range. Same idea as Elite HRV's relative
 * balance score and HRV4Training's normal range; the numbers here are ours (params.ts).
 * Evidence: ln RMSSD against a personal baseline is a well-established day-to-day marker (Grade A
 * as a measure). It is a reading, not a verdict: the app never tells anyone they are unwell.
 */
import { HEART_TRAINING_PARAMS as P } from './params';
import type { HeartSample } from './heartLog';

export interface MorningReading {
  /** Local calendar day, YYYY-MM-DD. */
  day: string;
  at: string;
  lnRmssd: number;
  rmssd: number;
  restingHr: number | null;
  /** Mean RSA amplitude during the reading, ms, when measured. */
  rsaAmp: number | null;
  lnRsa: number | null;
  coherence: number | null;
  breathBpm: number | null;
  source: HeartSample['source'];
  sessionId: string | null;
  tags: string[];
}

export type ReadinessZone = 'red' | 'yellow' | 'green';

export interface ReadinessResult {
  status: 'ok' | 'building_baseline';
  /** Readings so far (when building the baseline). */
  readings: number;
  needed: number;
  score: number | null;
  zone: ReadinessZone | null;
  z: number | null;
  baseline: number | null;
  sd: number | null;
  normalRange: [number, number] | null;
  /** Today above the top of the normal range by more than readinessHighZ SDs. */
  unusuallyHigh: boolean;
  hrRaised: boolean;
  /** Plain-language reading. */
  text: string;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
function sd(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

/** One reading per day: the latest of each day wins. Sorted oldest first. */
export function dedupeByDay(rs: readonly MorningReading[]): MorningReading[] {
  const m = new Map<string, MorningReading>();
  for (const r of [...rs].sort((a, b) => a.at.localeCompare(b.at))) m.set(r.day, r);
  return [...m.values()].sort((a, b) => a.day.localeCompare(b.day));
}

export function zoneOf(score: number): ReadinessZone {
  return score <= 3 ? 'red' : score <= 6 ? 'yellow' : 'green';
}

/** Score `today` against the readings from days before it. */
export function readiness(history: readonly MorningReading[], today: MorningReading): ReadinessResult {
  const prior = dedupeByDay(history).filter((r) => r.day < today.day);
  const base = prior.slice(-P.readinessBaselineDays);
  const range = prior.slice(-P.readinessRangeDays);
  const empty = { score: null, zone: null, z: null, baseline: null, sd: null, normalRange: null, unusuallyHigh: false, hrRaised: false } as const;
  if (base.length < P.readinessMinBaselineDays) {
    return { status: 'building_baseline', readings: prior.length + 1, needed: P.readinessMinBaselineDays + 1, ...empty,
      text: `Reading saved. ${P.readinessMinBaselineDays + 1 - (prior.length + 1)} more morning readings and your score appears; it compares each morning with your own normal.` };
  }
  const b = mean(base.map((r) => r.lnRmssd));
  const s = Math.max(P.readinessSdFloor, sd(range.map((r) => r.lnRmssd)));
  const z = (today.lnRmssd - b) / s;
  const score = Math.min(10, Math.max(1, Math.round(P.readinessCenter + P.readinessSlope * z)));
  const hrBase = base.map((r) => r.restingHr).filter((x): x is number => x !== null);
  const hrRaised = today.restingHr !== null && hrBase.length >= P.readinessMinBaselineDays && today.restingHr - mean(hrBase) >= P.readinessHrRiseBpm;
  const unusuallyHigh = z > P.readinessHighZ;
  const zone = zoneOf(score);
  const lo = b - P.readinessNormalHalfSd * s;
  const hi = b + P.readinessNormalHalfSd * s;
  let text = zone === 'green' ? 'Your heart rhythm is at or above your usual this morning.' : zone === 'yellow' ? 'A little below your usual this morning. A gentle day may suit you.' : 'Well below your usual this morning. Your body is asking for an easy day.';
  if (unusuallyHigh) text += ' Unusually high today: notice how you feel.';
  if (hrRaised) text += ' Your resting heart rate is also higher than usual.';
  return { status: 'ok', readings: prior.length + 1, needed: P.readinessMinBaselineDays + 1, score, zone, z, baseline: b, sd: s, normalRange: [lo, hi], unusuallyHigh, hrRaised, text };
}

/** Build today's reading from the heart samples of a readiness session's measured block. */
export function readingFromSamples(samples: readonly HeartSample[], meta: { day: string; at: string; sessionId: string | null; tags?: string[] }): MorningReading | null {
  if (!samples.length) return null;
  const pick = (f: (s: HeartSample) => number | null) => samples.map(f).filter((x): x is number => x !== null && Number.isFinite(x));
  const ln = pick((s) => s.lnRmssd);
  if (ln.length < P.readinessMinValidFraction * samples.length || !ln.length) return null;
  // The last valid value covers the whole final 60 s window: the most settled reading.
  const lnRmssd = ln[ln.length - 1];
  const hr = pick((s) => s.hr);
  const rsa = pick((s) => s.rsaAmp);
  const lnRsa = pick((s) => s.lnRsa);
  const coh = pick((s) => s.coherence);
  const br = pick((s) => s.breathBpm);
  const last = <T,>(xs: T[]): T | null => (xs.length ? xs[xs.length - 1] : null);
  return {
    day: meta.day, at: meta.at, lnRmssd, rmssd: Math.exp(lnRmssd), restingHr: hr.length ? mean(hr) : null,
    rsaAmp: last(rsa), lnRsa: last(lnRsa), coherence: coh.length ? mean(coh) : null, breathBpm: br.length ? mean(br) : null,
    source: samples[samples.length - 1].source, sessionId: meta.sessionId, tags: meta.tags ?? [],
  };
}
