/** Hand-built frames for the live pictures. TESTS ONLY: nothing in the app imports this file. */
import type { BandName, CascadeFrame, HeartFrame, LinkFrame, SlowFrame, Track } from '../../engine/frames.ts';
import { allNullSlow, cascade, heartFrame, m, slowFrame, spectrum, track } from './fixtures.ts';

export type LiveScenario = 'null' | 'unsure' | 'weak' | 'alpha' | 'golden' | 'octave' | 'both' | 'body';
type Db = Partial<Record<BandName, number | [number, number, number, number]>>;

const SITES = ['TP9', 'AF7', 'AF8', 'TP10'];
/** Band heights in dB at TP9, AF7, AF8, TP10 (one number: the same everywhere). */
export function withSites(f: SlowFrame, db: Db): SlowFrame {
  return {
    ...f,
    tracks: f.tracks.map((t) => ({ ...t, heights: SITES.map((site) => ({ site, height_db: m(8) })) })),
    spectra: SITES.map((site, i) => {
      const sp = spectrum(site, f.tracks.map((x) => ({ f: x.freq.v ?? 10, db: x.height_db.v ?? 0 })));
      for (const b of ['delta', 'theta', 'alpha', 'beta', 'gamma'] as const) {
        const v = db[b] ?? 0;
        sp.bands[b] = { above_bg_db: m(Array.isArray(v) ? v[i]! : v), power: m(40) };
      }
      return sp;
    }),
  };
}

const GOLD: Track[] = [track(1, 3.82, 8, 'delta'), track(2, 6.18, 9, 'theta'), track(3, 10, 12), track(4, 16.18, 8, 'beta')];
const OCT: Track[] = [track(5, 5, 8, 'theta'), track(3, 10, 12), track(6, 20, 8, 'beta')];
const ALL_DB: Db = { delta: [3, 2, 2, 3], theta: [3, 5, 5, 3], alpha: [6, 2.5, 3, 5.5], beta: [2, 3.5, 3, 2] };

export function liveFrames(s: LiveScenario, k: number): { slow: SlowFrame; heart?: HeartFrame; cascade?: CascadeFrame; link?: LinkFrame } {
  const t = k * 0.25;
  if (s === 'null') return { slow: allNullSlow(t) };
  if (s === 'weak') return { slow: withSites(slowFrame({ t, tracks: [], dominant: null }), { alpha: 3, theta: 2 }) };
  if (s === 'unsure') {
    const f = withSites(slowFrame({ t, tracks: [], dominant: null }), { alpha: 3 });
    for (const sp of f.spectra) sp.bands.alpha.above_bg_db = m(3, 2);
    return { slow: f };
  }
  if (s === 'alpha') return { slow: withSites(slowFrame({ t, tracks: [track(3, 10, 12)], dominant: 3 }), { alpha: [6, 1.5, 1.8, 5] }) };
  if (s === 'golden') return { slow: withSites(slowFrame({ t, tracks: GOLD, dominant: 3, phi: cascade('phi', [1, 2, 3, 4], 0.9, t) }), ALL_DB) };
  if (s === 'octave') return { slow: withSites(slowFrame({ t, tracks: OCT, dominant: 3, octave: cascade('octave', [5, 3, 6], 0.9, t) }), { ...ALL_DB, delta: 0 }) };
  const both = withSites(slowFrame({ t, tracks: [...GOLD, OCT[0]!, OCT[2]!], dominant: 3, phi: cascade('phi', [1, 2, 3, 4], 0.9, t), octave: cascade('octave', [5, 3, 6], 0.9, t), both: { active: true, for_s: t } }), ALL_DB);
  if (s === 'both') return { slow: both };
  const heart: HeartFrame = { ...heartFrame(t, [{ t: Math.floor(t), ibi: 1000 }], (2 * Math.PI * t) / 10), rsa_bpm: m(9) };
  return {
    slow: both,
    heart,
    cascade: { kind: 'cascade', schema: 1, t, why: 'ok', blink: false, in_the_flow: { summary: m(0.85), size_ratio_db: m(3), quiet_db: m(3) }, hemispheres: { alpha_sync: m(1), spectrum_symmetry_pct: m(90) } } as unknown as CascadeFrame,
    link: { kind: 'link', schema: 1, t, heart_source: 'chest_strap', index: m(0.45), plv: m(0.8), plv_chance: m(0.3), coherence: m(0.8), coherence_chance: m(0.3), plv_p: m(0), coherence_p: m(0) } as unknown as LinkFrame,
  };
}
