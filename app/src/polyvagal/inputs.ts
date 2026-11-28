/** Builds a ladder input from the latest engine frames. Stale or missing values become null. */
import type { HeartFrame, Measured, SlowFrame } from '../engine/frames';
import { LADDER_PARAMS, type LadderParams } from './params';
import type { LadderInput } from './types';

const ok = (m: Measured | undefined | null): number | null =>
  m && m.why === 'ok' && typeof m.v === 'number' && Number.isFinite(m.v) ? m.v : null;

/**
 * The vagal readout added by the competitor-gaps work (`heart.vagal.ln_rsa`, ln ms², respiratory band)
 * is preferred. Until it is present, ln of HF power (0.15-0.4 Hz, ms²) stands in: the same quantity
 * over a fixed adult band.
 */
type HeartWithVagal = HeartFrame & { vagal?: { ln_rsa?: Measured } };

export function lnRsaOf(h: HeartFrame): number | null {
  const v = ok((h as HeartWithVagal).vagal?.ln_rsa);
  if (v !== null) return v;
  const hf = ok(h.hf_power);
  return hf !== null && hf > 0 ? Math.log(hf) : null;
}

export function thetaAlphaDbOf(s: SlowFrame): number | null {
  const sp = s.spectra.find((x) => x.site === 'temporal') ?? s.spectra.find((x) => x.site === 'all');
  if (!sp || sp.why !== 'ok') return null;
  const th = ok(sp.bands.theta?.above_bg_db);
  const al = ok(sp.bands.alpha?.above_bg_db);
  return th !== null && al !== null ? th - al : null;
}

export function ladderInput(
  now: number,
  heart: HeartFrame | null,
  slow: SlowFrame | null,
  p: LadderParams = LADDER_PARAMS,
): LadderInput {
  const h = heart && now - heart.t <= p.staleHeartS && heart.source !== 'none' ? heart : null;
  const s = slow && now - slow.t <= p.staleEegS ? slow : null;
  return {
    t: now,
    hrBpm: h ? ok(h.hr_bpm) : null,
    lnRsa: h ? lnRsaOf(h) : null,
    breathBpm: h ? ok(h.breath_bpm) : null,
    thetaAlphaDb: s ? thetaAlphaDbOf(s) : null,
  };
}
