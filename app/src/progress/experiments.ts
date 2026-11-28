/**
 * Personal experiments: does a tag (caffeine, late screens, breathwork...) go with a different
 * morning reading for you? Compares ln RMSSD on mornings after tagged days with the other
 * mornings: the difference, a 90% bootstrap interval and a permutation p-value, all from a fixed
 * seed so the answer is reproducible. Says "within noise" unless both groups have enough mornings
 * and the interval excludes zero. Evidence for the method: Grade B (single-case statistics);
 * what it finds is about you, and it is a correlation, not proof of cause.
 */
import type { MorningReading } from '../heart-training';
import { dedupeByDay } from '../heart-training';
import { addDays } from './days';

export const EXPERIMENT_PARAMS = { minPerGroup: 5, resamples: 2000, interval: 0.9 } as const;

export interface ExperimentResult {
  tag: string;
  /** 'same_day': the tag on the reading's own day; 'day_before': the tag on the evening before. */
  lag: 'same_day' | 'day_before';
  nTagged: number;
  nOther: number;
  /** Mean ln RMSSD difference, tagged - other. */
  diff: number | null;
  /** Percent change in RMSSD, (exp(diff) - 1) x 100. */
  pct: number | null;
  ci: [number, number] | null;
  p: number | null;
  verdict: 'need_more' | 'within_noise' | 'higher' | 'lower';
  text: string;
}

function rng(seed: number) {
  let x = (seed >>> 0) || 1;
  return () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 4294967296);
}
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function runExperiment(readings: readonly MorningReading[], tags: Record<string, string[]>, tag: string, lag: ExperimentResult['lag'] = 'day_before', seed = 1): ExperimentResult {
  const rs = dedupeByDay(readings);
  const tagged: number[] = [];
  const other: number[] = [];
  for (const r of rs) {
    const d = lag === 'day_before' ? addDays(r.day, -1) : r.day;
    const has = (tags[d] ?? []).includes(tag) || (lag === 'same_day' && r.tags.includes(tag));
    (has ? tagged : other).push(r.lnRmssd);
  }
  const base = { tag, lag, nTagged: tagged.length, nOther: other.length };
  if (tagged.length < EXPERIMENT_PARAMS.minPerGroup || other.length < EXPERIMENT_PARAMS.minPerGroup) {
    const need = Math.max(0, EXPERIMENT_PARAMS.minPerGroup - tagged.length) + Math.max(0, EXPERIMENT_PARAMS.minPerGroup - other.length);
    return { ...base, diff: null, pct: null, ci: null, p: null, verdict: 'need_more', text: `Keep tagging. About ${need} more mornings and there is enough to compare.` };
  }
  const diff = mean(tagged) - mean(other);
  const r = rng(seed);
  const boots: number[] = [];
  for (let k = 0; k < EXPERIMENT_PARAMS.resamples; k++) {
    const a = tagged.map(() => tagged[Math.floor(r() * tagged.length)]);
    const b = other.map(() => other[Math.floor(r() * other.length)]);
    boots.push(mean(a) - mean(b));
  }
  boots.sort((x, y) => x - y);
  const q = (1 - EXPERIMENT_PARAMS.interval) / 2;
  const ci: [number, number] = [boots[Math.floor(q * boots.length)], boots[Math.min(boots.length - 1, Math.floor((1 - q) * boots.length))]];
  const all = [...tagged, ...other];
  let extreme = 0;
  for (let k = 0; k < EXPERIMENT_PARAMS.resamples; k++) {
    const sh = all.slice();
    for (let i = sh.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [sh[i], sh[j]] = [sh[j], sh[i]]; }
    const d = mean(sh.slice(0, tagged.length)) - mean(sh.slice(tagged.length));
    if (Math.abs(d) >= Math.abs(diff)) extreme++;
  }
  const p = (extreme + 1) / (EXPERIMENT_PARAMS.resamples + 1);
  const pct = (Math.exp(diff) - 1) * 100;
  const clear = ci[0] > 0 || ci[1] < 0;
  const verdict: ExperimentResult['verdict'] = !clear ? 'within_noise' : diff > 0 ? 'higher' : 'lower';
  const when = lag === 'day_before' ? `after days tagged "${tag}"` : `on days tagged "${tag}"`;
  const text = verdict === 'within_noise' ? `Mornings ${when} look about the same as the others, within noise.` : `Your morning heart rhythm variability is about ${Math.abs(pct).toFixed(0)}% ${verdict} ${when}.`;
  return { ...base, diff, pct, ci, p, verdict, text };
}
