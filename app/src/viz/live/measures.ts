/**
 * The measured state every live picture (the brain, and those built on the same stage) draws from.
 *
 * Engine frames set targets; `advance` moves the shown values toward them over session time that
 * frames have covered, with the sound's own gate and time constants, so a light and its note arrive
 * together. With no new frames there is no session time to play, so nothing moves. A value that is
 * not measured has the target zero: no light. Pure and deterministic: no wall clock, no randomness.
 */
import type { BandName, CascadeFrame, Frame, HeartFrame, LinkFrame, SlowFrame, Track } from '../../engine/frames.ts';
import { bloodStrength, flowStrength, linkStrength, syncStrength } from '../../audio/bio-states.ts';
import { bandGate, siteMatches } from '../../audio/band-gate.ts';
import { LIBRARY_PARAMS } from '../../audio/library/catalog.ts';
import { VIZ_LIVE, type ChanceDriver } from '../params.ts';

export const LIVE_BANDS = ['delta', 'theta', 'alpha', 'beta', 'gamma'] as const satisfies readonly BandName[];
/** Left ear, left forehead, right forehead, right ear. */
export const LIVE_SITES = ['TP9', 'AF7', 'AF8', 'TP10'] as const;

export interface LiveBand {
  /** Light at each sensor, 0..1 (LIVE_SITES order): measured power above background. */
  glow: number[];
  /** Strength at each sensor through the gate the sounds use (audio/band-gate.ts), 0..1. This makes the field lines. */
  field: number[];
  /** The same where the rhythm is also a confirmed peak, so it has a frequency. Only this makes waves. */
  wave: number[];
  /** Frequency of the band's strongest confirmed peak; null without one. */
  hz: number | null;
  /** Phase of the slowed wave, radians. It moves only while there is a confirmed peak. */
  phase: number;
  /** How far the rhythm is swelling this moment, 0..1 (fast frames). */
  swell: number;
}

/** The measured spectrum on a log scale: this many points from SPECTRUM_LO to SPECTRUM_HI Hz. */
export const SPECTRUM_POINTS = 192;
export const SPECTRUM_LO = 2;
export const SPECTRUM_HI = 44;
export const spectrumHz = (i: number) => SPECTRUM_LO * (SPECTRUM_HI / SPECTRUM_LO) ** (i / (SPECTRUM_POINTS - 1));

export interface LivePeak {
  id: number;
  hz: number;
  /** 0..1, smoothed. */
  level: number;
  band: BandName;
  phi: boolean;
  oct: boolean;
  /** Phase of its slowed wave, radians. */
  phase: number;
}

export interface LiveState {
  /** Session seconds shown. */
  t: number;
  bands: LiveBand[];
  /** Power above background at each point of the log scale, 0..1 (temporal sensors). */
  spectrum: Float32Array;
  /** Confirmed rhythms, lowest first. One that ends fades out before it leaves the list. */
  peaks: LivePeak[];
  /** Golden and octave states holding, and both at once, 0..1. */
  phi: number;
  octave: number;
  both: number;
  /** Alignment and its chance line as measured now; null when not measured. */
  phiCloseness: number | null;
  phiChance: number | null;
  octCloseness: number | null;
  octChance: number | null;
  /** 1 while a heart rate is measured, smoothed. */
  heart: number;
  /** The light of the latest beat, 0..1. */
  beat: number;
  /** Session seconds since the latest beat's light began; 99 with none. */
  sinceBeat: number;
  hr: number | null;
  /** Breath, -1..1 times the size of its wave in the heart rate. */
  breath: number;
  link: number;
  flow: number;
  sync: number;
  blood: number;
  /** Head tilt, radians. */
  pitch: number;
  roll: number;
}

const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x);
const val = (m: { v: number | null } | null | undefined) => (m && m.v !== null && Number.isFinite(m.v) ? m.v : null);
const alive = (t: Track) => t.state === 'confirmed' || t.state === 'fading';

/** Is this rhythm a confirmed peak at this sensor? */
function peakAt(t: Track, site: string): boolean {
  if (t.heights) {
    const h = t.heights.find((x) => x.site === site);
    if (h) return val(h.height_db) !== null;
  }
  return t.site === 'all' || siteMatches(t.site, site);
}

export interface BandTarget {
  glow: number[];
  field: number[];
  wave: number[];
  hz: number | null;
}

/** What one slow frame says about each band at each sensor. `before` keeps a held band on down to the lower gate. */
export function bandTargets(slow: SlowFrame, before?: BandTarget[]): BandTarget[] {
  return LIVE_BANDS.map((b, i) => {
    const tracks = slow.tracks.filter((t) => t.band === b && alive(t) && t.low_confidence !== true && val(t.freq) !== null);
    const best = tracks.reduce<Track | null>((a, t) => (!a || (val(t.height_db) ?? 0) > (val(a.height_db) ?? 0) ? t : a), null);
    const glow: number[] = [];
    const field: number[] = [];
    const wave: number[] = [];
    for (const site of LIVE_SITES) {
      const q = slow.quality.find((x) => x.name === site);
      const db = q && !q.usable ? null : val(slow.spectra.find((s) => s.site === site)?.bands?.[b]?.above_bg_db);
      const v = db === null ? 0 : clamp01(db / VIZ_LIVE.RANGE_DB);
      const peak = tracks.some((t) => peakAt(t, site));
      const g = bandGate(slow, b, site, VIZ_LIVE.RANGE_DB);
      // The gate may read all sensors together for a sound; a light belongs to its own sensor.
      const s = db === null ? 0 : peak ? v : g.site === site ? (g.strength ?? 0) : 0;
      const on = s >= (before?.[i]?.field[field.length] ? LIBRARY_PARAMS.offAt : LIBRARY_PARAMS.onAt) ? s : 0;
      field.push(on);
      wave.push(peak ? on : 0);
      glow.push(on || v * VIZ_LIVE.UNCONFIRMED_SHARE);
    }
    return { glow, field, wave, hz: best ? val(best.freq) : null };
  });
}

/** The temporal spectrum over its background, read onto the log scale; zero where nothing is measured. */
export function spectrumTarget(slow: SlowFrame): Float32Array {
  const out = new Float32Array(SPECTRUM_POINTS);
  const sp = slow.spectra.find((x) => x.site === 'temporal' && x.flat.length) ?? slow.spectra.find((x) => x.flat.length);
  if (!sp) return out;
  for (let i = 0; i < SPECTRUM_POINTS; i++) {
    const x = (spectrumHz(i) - sp.f0) / sp.df, j = Math.floor(x);
    if (j < 0 || j + 1 >= sp.flat.length) continue;
    const v = sp.flat[j]! + (sp.flat[j + 1]! - sp.flat[j]!) * (x - j);
    out[i] = v > 0 ? clamp01((10 * Math.log10(v)) / (2 * VIZ_LIVE.RANGE_DB)) : 0;
  }
  return out;
}

const emptyBand = (): LiveBand => ({ glow: [0, 0, 0, 0], field: [0, 0, 0, 0], wave: [0, 0, 0, 0], hz: null, phase: 0, swell: 0 });
export const emptyLive = (): LiveState => ({
  t: 0, bands: LIVE_BANDS.map(emptyBand), spectrum: new Float32Array(SPECTRUM_POINTS), peaks: [], phi: 0, octave: 0, both: 0,
  phiCloseness: null, phiChance: null, octCloseness: null, octChance: null,
  heart: 0, beat: 0, sinceBeat: 99, hr: null, breath: 0, link: 0, flow: 0, sync: 0, blood: 0, pitch: 0, roll: 0,
});

/** The sound's own approach: quick to arrive, slower to leave. */
const ease = (x: number, to: number, ds: number) => {
  const tau = to > x ? LIBRARY_PARAMS.riseTauS : LIBRARY_PARAMS.fallTauS;
  const y = to + (x - to) * Math.exp(-ds / tau);
  return Math.abs(y - to) < 1e-4 ? to : y;
};

export class LiveMeasures {
  readonly state: LiveState = emptyLive();
  chance: ChanceDriver;
  private slow: SlowFrame | null = null;
  private heart: HeartFrame | null = null;
  private cascade: CascadeFrame | null = null;
  private link: LinkFrame | null = null;
  private bands: BandTarget[] = LIVE_BANDS.map(() => ({ glow: [0, 0, 0, 0], field: [0, 0, 0, 0], wave: [0, 0, 0, 0], hz: null }));
  private spectrum: Float32Array = new Float32Array(SPECTRUM_POINTS);
  private swell: number[] = [0, 0, 0, 0, 0];
  private clock: number | null = null;
  private lastBeat = -Infinity;
  private beatAt = -Infinity;
  private breathPhase: number | null = null;

  constructor(chance: ChanceDriver = 'a') {
    this.chance = chance;
  }

  latest(): SlowFrame | null {
    return this.slow;
  }

  push(f: Frame): void {
    if (f.kind === 'slow') {
      if (this.slow && (f.t < this.slow.t || f.t - this.slow.t > VIZ_LIVE.GAP_RESET_S)) this.reset();
      this.slow = f;
      this.clock ??= f.t;
      this.bands = bandTargets(f, this.bands);
      this.spectrum = spectrumTarget(f);
    } else if (f.kind === 'fast') {
      const next = [0, 0, 0, 0, 0];
      if (!f.artifact) {
        for (const ft of f.tracks) {
          const b = LIVE_BANDS.indexOf(this.slow?.tracks.find((t) => t.id === ft.id)?.band as (typeof LIVE_BANDS)[number]);
          if (b >= 0) next[b] = Math.max(next[b]!, clamp01(val(ft.confidence) ?? 0));
        }
      }
      this.swell = next;
    } else if (f.kind === 'heart') {
      this.heart = f;
      for (const b of f.beats) {
        if (b.flagged || b.t <= this.lastBeat) continue;
        this.lastBeat = b.t;
        // Beats that arrive together are one pulse: showing them apart would invent their timing.
        if (this.state.t - this.beatAt >= VIZ_LIVE.BEAT_MIN_GAP_S) this.beatAt = this.state.t;
      }
      const ph = val(f.respiration?.phase) ?? val(f.breath_phase);
      if (ph === null) this.breathPhase = null;
      else this.breathPhase = ph;
    }
  }

  pushCascade(f: CascadeFrame): void {
    this.cascade = f;
  }

  pushLink(f: LinkFrame): void {
    this.link = f;
  }

  /** Session seconds measured and not yet shown. */
  pending(): number {
    return this.slow && this.clock !== null ? Math.max(0, this.slow.t - this.clock) : 0;
  }

  reset(): void {
    Object.assign(this.state, emptyLive());
    this.clock = null;
    this.beatAt = this.lastBeat = -Infinity;
    this.heart = null;
    this.cascade = null;
    this.link = null;
    this.breathPhase = null;
  }

  /** Move the shown state on by at most `ds` session seconds. Returns true if time passed. */
  advance(ds: number): boolean {
    const slow = this.slow;
    const step = Math.min(ds, this.pending());
    if (!slow || this.clock === null || step <= 0) return false;
    this.clock += step;
    const s = this.state;
    s.t = this.clock;
    const fresh = <T extends { t: number }>(f: T | null) => (f && Math.abs(slow.t - f.t) <= VIZ_LIVE.HEART_STALE_S ? f : null);

    s.phi = ease(s.phi, slow.states.phi.active ? 1 : 0, step);
    s.octave = ease(s.octave, slow.states.octave.active ? 1 : 0, step);
    s.both = ease(s.both, slow.states.both.active ? 1 : 0, step);
    const ch = this.chance;
    s.phiCloseness = val(slow.cascades.phi.closeness);
    s.octCloseness = val(slow.cascades.octave.closeness);
    s.phiChance = val(slow.cascades.phi.chance[ch].ref_closeness ?? slow.cascades.phi.chance[ch].closeness);
    s.octChance = val(slow.cascades.octave.chance[ch].ref_closeness ?? slow.cascades.octave.chance[ch].closeness);

    const turn = (hz: number) => (2 * Math.PI * hz * step) / VIZ_LIVE.SLOWED;
    s.bands.forEach((b, i) => {
      const to = this.bands[i]!;
      for (let k = 0; k < 4; k++) {
        b.glow[k] = ease(b.glow[k]!, to.glow[k]!, step);
        b.field[k] = ease(b.field[k]!, to.field[k]!, step);
        b.wave[k] = ease(b.wave[k]!, to.wave[k]!, step);
      }
      b.hz = to.hz;
      if (to.hz !== null) b.phase = (b.phase + turn(to.hz)) % (2 * Math.PI);
      b.swell += (this.swell[i]! - b.swell) * (1 - Math.exp(-step / VIZ_LIVE.SWELL_TAU_S));
    });

    for (let i = 0; i < SPECTRUM_POINTS; i++) s.spectrum[i] = ease(s.spectrum[i]!, this.spectrum[i]!, step);

    const phi = new Set(slow.states.phi.active ? slow.cascades.phi.tracks : []);
    const oct = new Set(slow.states.octave.active ? slow.cascades.octave.tracks : []);
    const seen = new Set<number>();
    for (const t of slow.tracks) {
      const hz = val(t.freq_integrated) ?? val(t.freq);
      const db = val(t.height_db);
      if (!alive(t) || t.low_confidence === true || hz === null || db === null) continue;
      seen.add(t.id);
      let p = s.peaks.find((x) => x.id === t.id);
      if (!p) s.peaks.push((p = { id: t.id, hz, level: 0, band: t.band, phi: false, oct: false, phase: 0 }));
      p.hz = ease(p.hz, hz, step);
      p.level = ease(p.level, Math.max(LIBRARY_PARAMS.onAt, clamp01(db / (2 * VIZ_LIVE.RANGE_DB))), step);
      p.band = t.band;
      p.phi = phi.has(t.id);
      p.oct = oct.has(t.id);
      p.phase = (p.phase + turn(p.hz)) % (2 * Math.PI);
    }
    for (const p of s.peaks) if (!seen.has(p.id)) p.level = ease(p.level, 0, step);
    s.peaks = s.peaks.filter((p) => seen.has(p.id) || p.level > 0.01).sort((a, b) => a.hz - b.hz);

    const h = fresh(this.heart);
    s.hr = val(h?.hr_bpm);
    s.heart = ease(s.heart, s.hr === null ? 0 : 1, step);
    const since = s.t - this.beatAt;
    s.sinceBeat = Math.min(99, since);
    s.beat = since < 0 ? 0 : (1 - Math.exp(-since / VIZ_LIVE.BEAT_RISE_S)) * Math.exp(-since / VIZ_LIVE.BEAT_FALL_S);
    // Between heart frames the breath turns on at its measured rate; without a rate it waits for the next phase.
    const bpm = val(h?.respiration?.bpm) ?? val(h?.breath_bpm);
    if (this.breathPhase !== null && bpm !== null) this.breathPhase += (2 * Math.PI * bpm * step) / 60;
    const rsa = val(h?.rsa_bpm);
    const wave = h && this.breathPhase !== null && rsa !== null ? Math.cos(this.breathPhase) * clamp01(rsa / VIZ_LIVE.RSA_FULL_BPM) : 0;
    s.breath += (wave - s.breath) * (1 - Math.exp(-step / 0.4));
    s.link = ease(s.link, linkStrength(fresh(this.link)) ?? 0, step);
    s.flow = ease(s.flow, flowStrength(fresh(this.cascade)) ?? 0, step);
    s.sync = ease(s.sync, syncStrength(fresh(this.cascade)) ?? 0, step);
    s.blood = ease(s.blood, bloodStrength(h) ?? 0, step);

    const lim = (deg: number | null) => (Math.max(-VIZ_LIVE.TILT_MAX_DEG, Math.min(VIZ_LIVE.TILT_MAX_DEG, deg ?? 0)) * Math.PI) / 180;
    const k = 1 - Math.exp(-step / VIZ_LIVE.TILT_TAU_S);
    s.pitch += (lim(val(h?.position?.pitch_deg)) - s.pitch) * k;
    s.roll += (lim(val(h?.position?.roll_deg)) - s.roll) * k;
    return true;
  }
}
