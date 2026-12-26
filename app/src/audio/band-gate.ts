/**
 * The one gate every brain-rhythm state passes: sound, state lights, the hold clock and the
 * visualizers all read it, so a note, a glow and the counted second are the same event.
 *
 * A band counts as present when it is confirmed against the fitted background in either of two
 * ways, both measured by the engine (rule 1) and both a comparison with the background (rule 2):
 *
 *  1. Peak: a confirmed (or fading) narrow peak is being tracked in the band at the site. Strength
 *     is the band's power above background over the range. This is the original gate.
 *  2. Band rise: the band's power stands above the background by more than `seK` of the engine's
 *     own standard errors. Strength is that conservative margin over the range, so a rise that is
 *     only just significant sounds only just.
 *
 * Why the second way exists: a dry-electrode headset on a real head gives a rhythm that wanders
 * and comes in bursts. Its power is plainly above background, but it is often too broad to hold
 * a narrow peak track, and with the peak gate alone the session stayed silent. On the study
 * signals (e2e/gate-study.test.ts) a wandering 1.5 uV alpha opened the peak gate 12% of the time
 * and this gate 77%; on background noise alone both stayed shut 100% of the time.
 *
 * Why only theta, alpha and beta take the second way: on a Muse, broadband delta power is mostly
 * eye movement and broadband gamma power is mostly muscle. Those two still need a real peak.
 *
 * Why the fallback site: the ear sensors are the hardest to seat. When the bound site has no
 * usable spectrum at all, the gate reads every sensor that does touch ('all') instead of going
 * silent. A site that is measured but quiet is never replaced: weak is weak (rule 1).
 */
import type { SlowFrame, Track } from '../engine/frames';

/** Provisional numbers (rule 9; mirrored in spec section 14). */
export const BAND_GATE_PARAMS = {
  /** Standard errors the band power must clear the background by to count without a peak. */
  seK: 2,
  /** Bands that may open on band rise alone. */
  riseBands: ['theta', 'alpha', 'beta'] as readonly string[],
  /** Site read when the bound site has no usable spectrum. */
  fallbackSite: 'all',
} as const;

export type GateBand = 'delta' | 'theta' | 'alpha' | 'beta' | 'gamma';

const COMPOSITES: Record<string, readonly string[]> = {
  temporal: ['TP9', 'TP10', 'temporal'],
  frontal: ['AF7', 'AF8', 'Fpz', 'frontal'],
};

/** Does a track followed at `trackSite` count for the bound `site`? */
export function siteMatches(site: string, trackSite: string): boolean {
  if (site === 'all' || trackSite === site) return true;
  return (COMPOSITES[site] ?? []).includes(trackSite);
}

export interface BandGate {
  /** The site actually read (the bound site, or the fallback), null when neither has a spectrum. */
  site: string | null;
  /** Band power above background there, dB (null: not measured). */
  db: number | null;
  /** The dB figure the strength is taken from: `db` with a peak, the conservative margin on band rise alone. */
  gateDb: number | null;
  /** How the band was confirmed, null when it was not. */
  by: 'peak' | 'rise' | null;
  /** The confirmed peak, when there is one (its frequency tunes pure tones). */
  track: Track | undefined;
  /** 0..1 over `rangeDb`; 0 when measured and not confirmed; null when not measured. */
  strength: number | null;
  /** Engine reason when not measured, else 'ok' or 'not_confirmed'. */
  why: string;
}

const fin = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

export function bandGate(slow: SlowFrame | null | undefined, band: GateBand, site: string, rangeDb: number, refDb = 0): BandGate {
  const none = (why: string): BandGate => ({ site: null, db: null, gateDb: null, by: null, track: undefined, strength: null, why });
  if (!slow) return none('stale');
  let used = site;
  let spec = slow.spectra.find((x) => x.site === site);
  let m = spec?.bands?.[band]?.above_bg_db;
  if (!m || !fin(m.v)) {
    const fb = slow.spectra.find((x) => x.site === BAND_GATE_PARAMS.fallbackSite);
    const fm = fb?.bands?.[band]?.above_bg_db;
    if (!fm || !fin(fm.v)) return none(m?.why ?? spec?.why ?? 'no_data');
    used = BAND_GATE_PARAMS.fallbackSite;
    spec = fb;
    m = fm;
  }
  const db = m.v as number;
  const track = slow.tracks.find((t) => t.band === band && t.low_confidence !== true && (t.state === 'confirmed' || t.state === 'fading') && siteMatches(used, t.site));
  const se = (m as { se?: number | null }).se;
  const margin = BAND_GATE_PARAMS.riseBands.includes(band) && fin(se) ? db - BAND_GATE_PARAMS.seK * se : null;
  const by: BandGate['by'] = track ? 'peak' : margin !== null && margin > 0 ? 'rise' : null;
  const gateDb = by === 'peak' ? db : by === 'rise' ? margin : null;
  const strength = gateDb === null ? 0 : Math.min(1, Math.max(0, (gateDb - refDb) / rangeDb));
  return { site: used, db, gateDb, by, track, strength, why: by ? 'ok' : 'not_confirmed' };
}
