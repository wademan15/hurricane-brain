/**
 * Shape maths: resample an acton onto its own duration, compare it with a form ("fidelity",
 * Clynes' formal fidelity, 0..1), recognise which feeling a free press carries, and keep each
 * person's own form per feeling.
 */
import type { Acton } from './capture';
import { FEELINGS, RECOGNISABLE, sampleForm, type SenticFeelingId } from './forms';
import { SENTIC_PARAMS as P } from './params';

export interface Shape {
  v: number[];
  h: number[];
  durationS: number;
}

/** Linear resample of (t, y) onto n points spanning [0, t_end]. */
function resampleSeries(t: readonly number[], y: readonly number[], n: number): number[] {
  const end = t[t.length - 1];
  const out: number[] = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const tt = n === 1 ? end / 2 : (end * i) / (n - 1);
    while (j < t.length - 2 && t[j + 1] < tt) j++;
    const t0 = t[j];
    const t1 = t[j + 1] ?? t0;
    const u = t1 > t0 ? (tt - t0) / (t1 - t0) : 0;
    const y0 = y[j];
    const y1 = y[j + 1] ?? y0;
    out.push(y0 + (y1 - y0) * u);
  }
  return out;
}

export function actonShape(a: Acton, n: number = P.shapePoints): Shape {
  return { v: resampleSeries(a.t, a.v, n), h: resampleSeries(a.t, a.h, n), durationS: a.durationS };
}

export function formShape(id: SenticFeelingId, n: number = P.shapePoints): Shape {
  const spec = FEELINGS[id].form;
  return { ...sampleForm(spec, n), durationS: spec.durationS };
}

function pearson(a: readonly number[], b: readonly number[]): number | null {
  const n = Math.min(a.length, b.length);
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma, db = b[i] - mb;
    sab += da * db; saa += da * da; sbb += db * db;
  }
  if (saa < 1e-9 || sbb < 1e-9) return null;
  return sab / Math.sqrt(saa * sbb);
}

const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);

export interface Fidelity {
  /** 0..1 overall. */
  score: number;
  vertical: number;
  horizontal: number;
  duration: number;
}

/** How closely a press matches a target shape. */
export function fidelity(press: Shape, target: Shape): Fidelity {
  const rv = pearson(press.v, target.v);
  // Level matters too: a feather touch is not anger even if the shape is right.
  const levelGap = Math.abs(Math.max(...press.v) - Math.max(...target.v));
  const vertical = Math.max(0, rv ?? 0) * (1 - 0.5 * Math.min(1, levelGap / 0.6));
  const tAmp = Math.max(...target.h.map(Math.abs));
  const pAmp = Math.max(...press.h.map(Math.abs));
  let horizontal: number;
  if (tAmp < 0.05) horizontal = 1 - Math.min(1, pAmp / 0.5);
  else {
    const sameSide = Math.sign(mean(press.h)) === Math.sign(mean(target.h)) ? 1 : 0;
    horizontal = sameSide * Math.min(1, pAmp / tAmp);
  }
  const ratio = Math.max(press.durationS, 1e-3) / Math.max(target.durationS, 1e-3);
  const duration = Math.pow(0.5, Math.abs(Math.log(ratio)) / Math.log(P.durationHalfFactor));
  const W = P.fidelityWeights;
  const score = W.vertical * vertical + W.horizontal * horizontal + W.duration * duration;
  return { score: Math.max(0, Math.min(1, score)), vertical, horizontal, duration };
}

/** Each person's own form for a feeling: the running mean of their best presses. */
export interface PersonalForm {
  n: number;
  v: number[];
  h: number[];
  durationS: number;
}

export function addToPersonal(pf: PersonalForm | null, s: Shape): PersonalForm {
  if (!pf) return { n: 1, v: [...s.v], h: [...s.h], durationS: s.durationS };
  const n = Math.min(pf.n + 1, P.personalKeep);
  const w = 1 / n;
  return {
    n,
    v: pf.v.map((x, i) => x + w * ((s.v[i] ?? x) - x)),
    h: pf.h.map((x, i) => x + w * ((s.h[i] ?? x) - x)),
    durationS: pf.durationS * Math.pow(s.durationS / pf.durationS, w),
  };
}

/** Weight given to the personal form, from how many presses it holds. */
export function personalWeight(pf: PersonalForm | null): number {
  if (!pf || pf.n < P.personalMinActons) return 0;
  const u = Math.min(1, (pf.n - P.personalMinActons) / Math.max(1, P.personalFullActons - P.personalMinActons));
  return P.personalMaxWeight * u;
}

/** The target for a feeling: the classic form blended with the person's own. */
export function targetShape(id: SenticFeelingId, pf: PersonalForm | null): Shape {
  const base = formShape(id);
  const w = personalWeight(pf);
  if (!pf || w === 0) return base;
  return {
    v: base.v.map((x, i) => (1 - w) * x + w * pf.v[i]),
    h: base.h.map((x, i) => (1 - w) * x + w * pf.h[i]),
    durationS: base.durationS * Math.pow(pf.durationS / base.durationS, w),
  };
}

export interface Recognition {
  best: SenticFeelingId;
  score: number;
  /** All candidates, best first. */
  ranked: { id: SenticFeelingId; score: number }[];
}

/** Which feeling a free press is closest to. */
export function recognise(press: Shape, personal: Partial<Record<SenticFeelingId, PersonalForm>> = {}, candidates: readonly SenticFeelingId[] = RECOGNISABLE): Recognition {
  const ranked = candidates
    .map((id) => ({ id, score: fidelity(press, targetShape(id, personal[id] ?? null)).score }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return { best: ranked[0].id, score: ranked[0].score, ranked };
}
