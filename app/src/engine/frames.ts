/**
 * The measurement frame contract. Schema version 1.
 *
 * This file is the single source of truth for what the signal engine outputs.
 * The Rust crates serialize to exactly these shapes (serde, same field names).
 * Sound, visuals, training and storage read these frames and nothing else.
 *
 * Rules (docs/spec/signal-engine.md section 2):
 *  - Every measured quantity is `Measured`: a value or null. Null means "not measured"
 *    and always carries a reason. Never substitute zero or the last value.
 *  - Times are seconds on the session clock: EEG sample index / EEG rate, with index 0
 *    at the first EEG sample of the session. All other streams are mapped onto it.
 *  - Frequencies in Hz. Amplitudes in microvolts. Heights in dB above the fitted background.
 *    Ratios and misses in natural-log units unless a field says otherwise.
 */

export const SCHEMA_VERSION = 1;

/** Why a value is null, or 'ok'. */
export type Reason =
  | 'ok'
  | 'warming_up' // not enough data yet
  | 'no_data' // stream absent
  | 'gap' // packet loss in the window
  | 'bad_contact' // channel failed signal quality
  | 'artifact' // gated out
  | 'insufficient_clean' // not enough clean data in the window
  | 'bad_fit' // background fit failed
  | 'not_confirmed' // no confirmed peak
  | 'weak' // amplitude too low for a meaningful reading
  | 'lost_lock' // fast tracker disagrees with slow path
  | 'unresolved' // uncertainty too large to score
  | 'too_few_beats'
  | 'too_many_corrections'
  | 'not_available';

/** A measured value. `se` is one standard error where the engine can estimate it. */
export interface Measured {
  v: number | null;
  se?: number | null;
  why: Reason;
}

/** 'ratio_3' (3:1) is scored and logged like the controls; it never forms cascades or states. */
export type Target = 'phi' | 'octave' | 'ratio_3' | 'control_1_5' | 'control_1_8';
export type BandName = 'delta' | 'theta' | 'alpha' | 'beta' | 'gamma';
/** A channel name ('TP9', 'AF7', 'AF8', 'TP10', ...) or a composite. */
export type Site = string | 'temporal' | 'frontal' | 'all';

// ---------------------------------------------------------------------------
// Slow frame: 4 per second
// ---------------------------------------------------------------------------

export interface ChannelQuality {
  name: string;
  usable: boolean;
  why: Reason;
  /** Mains line amplitude, microvolts. */
  mains_uv: number | null;
  /** Standard deviation of the conditioned signal over the last second, microvolts. */
  sd_uv: number | null;
  /** Fraction of samples at the converter limits over the last second. */
  railed: number | null;
  /** Muscle band (30-100 Hz, mains excluded) power relative to the fitted background, dB, last second. */
  emg_db: number | null;
  /** Fraction of the slow window that passed gating. */
  clean_fraction: number;
  /** Artifact kinds seen in the slow window. */
  artifacts: ArtifactKind[];
}

export type ArtifactKind = 'blink' | 'eye_movement' | 'muscle' | 'motion' | 'pop' | 'gap';

export interface SiteSpectrum {
  site: Site;
  why: Reason;
  /** First frequency and spacing of the arrays below, Hz. */
  f0: number;
  df: number;
  /** Power spectral density, microvolts squared per Hz. Empty when null. */
  psd: number[];
  /** Spectrum divided by the fitted background. 1 means no rhythm. Empty when null. */
  flat: number[];
  /** Fitted background: psd_bg(f) = 10^offset / f^exponent. */
  bg_exponent: Measured;
  bg_offset: Measured;
  /** Independent estimates averaged per bin (K in spec 6.1). */
  k: number;
  /** Band summaries over the band edges in force (`band_edges`: scaled to the IAF when one is set). */
  bands: Record<BandName, BandSummary>;
  /**
   * The same over the fixed textbook edges (1-4, 4-8, 8-13, 13-30, 30-45 Hz). The engine always
   * emits it (identical to `bands` while no IAF is set), so sessions can be compared whatever
   * their individual alpha frequency. Optional here only so that hand-built test frames need
   * not carry it. Proposed by the signal architect, November 2026.
   */
  bands_fixed?: Record<BandName, BandSummary>;
}

export interface BandSummary {
  /** Mean power above the fitted background across the band, dB. This is the one training uses. */
  above_bg_db: Measured;
  /** Total band power, microvolts squared. */
  power: Measured;
}

export type TrackState = 'new' | 'confirmed' | 'fading';

export interface Track {
  id: number;
  state: TrackState;
  /** Site where this track is strongest. The fast path follows it there. */
  site: Site;
  /** Centre frequency from the latest window. */
  freq: Measured;
  /** Precision-weighted running mean over the integration time. Ratio scoring uses this. */
  freq_integrated: Measured;
  /** Height above the fitted background at the peak, dB. */
  height_db: Measured;
  /** Full width at half height, Hz. */
  width_hz: Measured;
  /** Seconds since the track was first confirmed. */
  age_s: number;
  /** Display label only. */
  band: BandName;
  /** If this track is a harmonic of another: that track's id and the integer multiple. */
  harmonic_of: { id: number; n: number } | null;
  /**
   * Height above background at every site, in the order of `SlowFrame.spectra`: the passing
   * peak matched to this track there. Null with 'not_confirmed' where no peak passes at that
   * site, and with the site's own reason where the site has no spectrum. Place a marker on a
   * site's curve with this, never with `height_db` (which is the height at `site` only).
   * The engine always sends it; optional here only so that hand-built test frames and frames recorded before December 2026 still type-check.
   */
  heights?: { site: Site; height_db: Measured }[];
  /**
   * True for a track below 2 Hz (`low_confidence_below_hz`): the background there is shaped by
   * the estimator and the high-pass, and on a Muse the signal is mostly eyes. The engine always sends it; optional here only so that hand-built test frames and frames recorded before December 2026 still type-check.
   */
  low_confidence?: boolean;
  /**
   * True in a frame tagged by a reinforcement beat when this track lies on the beat rate or on
   * twice it (spec 16.3). It may be the echo of the app's own sound: never count it as evidence.
   */
  at_stimulus?: boolean;
}

/** How a reinforcement beat is made (spec 16.1). */
export type StimulusMethod = 'binaural' | 'monaural' | 'isochronic';

/**
 * One change of the reinforcement beat, sent to the engine by the sound layer before the
 * samples of its time, and stored with the session. `depth` 0 means the beat is off from `t` on.
 */
export interface StimulusRecord {
  t: number;
  method: StimulusMethod;
  /** At most `reinforce_max_rate_hz`. */
  rate_hz: number;
  /** 0 to 1. */
  depth: number;
  /** Which state's sound carries the beat. */
  state?: string;
}

/**
 * Present on a frame while a beat plays and until the analysis behind the frame holds no
 * beat-on sample. A frame that carries it is "tagged": show it, but keep it out of state
 * entry, scores, bests, baselines and profiling (spec 16.3).
 */
export interface StimulusTag {
  method: StimulusMethod;
  rate_hz: number;
  /** 0 in the tail after the beat has stopped. */
  depth: number;
  tail: boolean;
}

export interface PairScore {
  lo: number; // track id, lower frequency
  hi: number; // track id, higher frequency
  /** ln(f_hi / f_lo) with its standard error. Null if either track lacks an integrated frequency. */
  log_ratio: Measured;
  /**
   * f_hi / f_lo in plain units; `se` is its standard error. The label to print on a pair.
   * Print two decimals only when `se` is at or under the parameter `ratio_label_fine_se`
   * (0.006), otherwise one. The engine always sends it; optional here only so that hand-built test frames and frames recorded before December 2026 still type-check.
   */
  ratio?: Measured;
  /**
   * True when the pair is kept out of scoring: marked harmonic, pending (not yet decided), or two
   * harmonics of one fundamental. The pair stays in the list with its scores; draw it in the
   * harmonic style. `harmonic_test.state` says which.
   */
  harmonic: boolean;
  /**
   * The harmonic test (spec 6.6) for a pair near an integer ratio, null for every other pair.
   * The engine always sends the key; optional here only so that hand-built test frames and frames
   * recorded before December 2026 still type-check.
   */
  harmonic_test?: HarmonicTest | null;
  targets: Record<Target, PairTargetScore>;
}

/**
 * Where a pair stands in the harmonic test. 'pending': near an integer ratio and not yet decided
 * (kept out of scoring, at most 12 s, or 27 s when nothing moves). 'marked': the upper rhythm
 * follows the lower one at exactly n times; it is a harmonic. 'not_harmonic': tested, independent,
 * scored. 'family': two harmonics of one fundamental.
 */
export type HarmonicState = 'pending' | 'marked' | 'not_harmonic' | 'family';

export interface HarmonicTest {
  state: HarmonicState;
  /** The integer multiple tested; null for a family pair. */
  n: number | null;
  /** Seconds of clean data behind the numbers below (at most the integration time). */
  span_s: number;
  /** Locking of the upper phase to n times the lower one over the span, amplitude weighted, 0..1. */
  lock: Measured;
  /** The largest locking with the upper rhythm shifted 2 s or more: lock minus this is co-movement. */
  lock_shifted: Measured;
  /** How steadily the lower rhythm keeps time over the span, 0..1 (near 1: nothing moves). */
  clock: Measured;
}

export interface PairTargetScore {
  /** log_ratio minus ln(target). */
  miss: Measured;
  /** exp(-0.5 (miss/tolerance)^2), 0..1. Null if unresolved. */
  closeness: Measured;
  /** ln of the evidence ratio (spec 8.4, T3). */
  log_evidence: Measured;
  aligned: boolean;
}

export interface Cascade {
  target: 'phi' | 'octave';
  /** Member track ids, lowest frequency first. Empty if there is no aligned pair. */
  tracks: number[];
  /** Number of aligned steps: tracks.length - 1, or 0. */
  steps: number;
  /** Track ids skipped over between members. */
  skipped: number[];
  /** Mean closeness across steps. */
  closeness: Measured;
  /** Seconds the cascade has held with at least its current number of steps. */
  held_s: number;
  chance: ChancePair;
  /**
   * Excess over chance A: (closeness - chance.a.ref_closeness) / (1 - chance.a.ref_closeness),
   * 0 at or below that reference. Above zero only when `chance.a.p` is at or under 5 %%.
   * Drives the hurricane.
   */
  excess_a: Measured;
  /** The same against chance B. */
  excess_b: Measured;
}

export interface ChanceLevel {
  /** Mean closeness of the best cascade under this null. Kept for the record; not the chance line. */
  closeness: Measured;
  /**
   * The chance line: the closeness that only 5 % (`excess_level`) of the surrogates reach or
   * beat, for a cascade of the observed number of steps. This is the number to draw beside a
   * closeness, and what excess alignment is measured from. Chance A's stays the same from
   * refresh to refresh while the set of scored tracks is the same. Null 'warming_up' for chance B
   * while its history cannot support a 5 % percentile. The engine always sends it; optional here only so that hand-built test frames and frames recorded before December 2026 still type-check.
   */
  ref_closeness?: Measured;
  /** Fraction of surrogates scoring at least as well as observed (a p-value). */
  p: Measured;
  /** Fraction of surrogates in which a cascade of at least the observed number of steps appears. */
  p_steps: Measured;
}

export interface ChancePair {
  /** Chance A: the same number of peaks placed at random. */
  a: ChanceLevel;
  /** Chance B: each track's own history, shifted in time against the others. */
  b: ChanceLevel;
}

export interface AlignedState {
  target: 'phi' | 'octave';
  active: boolean;
  /** Seconds in the current state (active or not). */
  for_s: number;
  /** The statistic the threshold is applied to, and the entry and exit thresholds in force. */
  stat: Measured;
  enter_at: number | null;
  exit_at: number | null;
}

export interface SiteComparison {
  /** Track id this comparison is for. */
  track: number;
  /** Frequency at side A minus side B, Hz. */
  freq_diff: Measured;
  /** (A - B) / (A + B) of amplitude, -1..1. */
  balance: Measured;
  /**
   * Retired, December 2026: always null, 'not_available'. It read low for steady rhythms and
   * counted shared-reference activity as locking. Use `wpli` against `wpli_chance`.
   */
  locking_excess: Measured;
  /**
   * Not bound: always null, 'not_available', until a summary has been validated on a real
   * headset. Hurricane symmetry must not read it.
   */
  match: Measured;
  /**
   * Weighted phase lag index between the two sides around the track's frequency, 0..1, over the
   * epochs of the slow window. Blind to zero-lag coupling, so the shared reference electrode does
   * not raise it (and a true source at zero lag does not either). Read it only against
   * `wpli_chance`: with 15 epochs unrelated rhythms give about 0.34, not 0. The engine always sends it; optional here only so that hand-built test frames and frames recorded before December 2026 still type-check.
   */
  wpli?: Measured;
  /**
   * The same index with one side's epochs shifted against the other's by whole epochs: what
   * unrelated rhythms with these spectra give. As high as `wpli` for a rhythm that stays
   * coherent for seconds (a pure sinusoid): its locking cannot be told from its steadiness.
   */
  wpli_chance?: Measured;
}

export interface SlowFrame {
  kind: 'slow';
  schema: number;
  t: number;
  /** Seconds of data behind this frame (the slow window length). */
  window_s: number;
  quality: ChannelQuality[];
  spectra: SiteSpectrum[];
  tracks: Track[];
  /** Id of the strongest confirmed track, or null. */
  dominant: number | null;
  pairs: PairScore[];
  cascades: { phi: Cascade; octave: Cascade };
  states: {
    phi: AlignedState;
    octave: AlignedState;
    /**
     * The combined state: active only while BOTH the golden ratio state and the octave state
     * are active. `for_s` counts seconds in the current combined condition. It has no statistic
     * of its own: it is the conjunction of two measured states.
     */
    both: { active: boolean; for_s: number };
  };
  /** Left (TP9) against right (TP10), one entry per track present on both. */
  hemispheres: SiteComparison[];
  /** Frontal pair against temporal pair. */
  front_back: SiteComparison[];
  /** Mains frequency in use, 50 or 60, or null while detecting. */
  mains_hz: number | null;
  /**
   * Individual alpha frequency: the integrated frequency of the person's alpha track at the
   * temporal pair, eyes closed, once a calibration has set it (EngineApi.setIaf). Null until then.
   */
  iaf_hz: number | null;
  /**
   * Band edges in force, Hz. Fixed defaults (delta 1-4, theta 4-8, alpha 8-13, beta 13-30,
   * gamma 30-45) until an individual alpha frequency is set, then scaled to it
   * (theta 0.4-0.8 x, alpha 0.8-1.2 x, beta 1.2 x to 30 Hz).
   */
  band_edges: Record<BandName, [number, number]>;
  /** Engine version, e.g. 'hb-engine/0.1.0'. The engine always sends it; optional here only so that hand-built test frames and frames recorded before December 2026 still type-check. */
  engine_version?: string;
  /**
   * Identifier of the EEG parameter set in force (16 hex digits, a hash of every parameter name
   * and value). Two sessions with the same id ran the same numbers. The values themselves are
   * in `EngineClient.info().params`.
   */
  param_id?: string;
  /** Reinforcement beat in force, absent otherwise (spec 16.3). */
  stimulus?: StimulusTag;
  /**
   * Harmony (spec 8.7): phase lock of alpha-anchored triplets whose clocks sum. A separate
   * indicator from the cascades ("rhythm"): the cascades say where confirmed peaks sit, harmony
   * says whether the phases of three bands move as one. The engine always sends it; optional and
   * nullable here only so that hand-built test frames and frames recorded before it existed
   * still type-check.
   */
  harmony?: Harmony | null;
}

/**
 * Where a harmony triplet stands.
 * 'null': not measurable, `why` says why ('not_confirmed': no confirmed alpha; 'bad_contact': no
 * usable temporal channel, or a frontal channel that cannot watch for blinks; 'not_available':
 * the headset has no such channels, or harmony is switched off).
 * 'building': measured, with less clean time behind it than the minimum span (60 s). No level yet.
 * 'not_locked': measured and not locked. `level` may be above 0.
 * 'steady': the time-shifted copies are locked too. Three steady clocks cannot be told from a
 * lock, so this is never shown as one.
 * 'locked': the lock stands above every time-shifted copy, at 4 times its chance level or more,
 * and has for 5 s, with at least 60 clean seconds behind it.
 * 'broadband': it would be locked, but a control triplet is locked about as well (its lock is
 * at least 0.75 of this one's). Something that locks every spacing alike (a transient, a
 * combination tone made in the signal path) is not this spacing. A control locked more weakly
 * beside a golden lock is the tail of a broad rhythm, and does not change the golden state.
 * 'other_spacing': the three bands are locked, and the lock was measured to sit at a spacing that
 * is not golden (`spacing` says which).
 */
export type HarmonyState = 'null' | 'building' | 'not_locked' | 'steady' | 'locked' | 'broadband' | 'other_spacing';

export type HarmonyKind = 'golden_lower' | 'golden_middle' | 'octave_lower' | 'octave_middle' | 'control';

/** One band of a harmony triplet. */
export interface HarmonyMember {
  /** The band's clock, Hz: fixed by the alpha frequency. Not a measured peak. */
  f: number;
  /** A confirmed track whose integrated frequency sits inside the band, or null. */
  track: number | null;
  /** That track's integrated frequency; null ('not_confirmed') without a track. */
  track_f: Measured;
}

/**
 * One harmony triplet: three bands whose clocks sum exactly, f1 + f2 = f3. What is measured is
 * whether the phase of the top band stays at the sum of the two lower bands' phases. The bands are
 * about 1 Hz wide, so where inside them the lock sits is measured apart, as `spacing`.
 */
export interface HarmonyTriplet {
  kind: HarmonyKind;
  /** The ratio of the two upper clocks (f3 / f2): 1.618, 2, or a control ratio (1.5, 1.8). */
  ratio: number;
  /** The three clocks, Hz, lowest first. Null without a confirmed alpha. */
  clocks: [number, number, number] | null;
  /** The three bands in the same order. Empty without a confirmed alpha. */
  members: HarmonyMember[];
  state: HarmonyState;
  /** 'ok', or why the state is 'null' or 'building'. */
  why: Reason;
  /**
   * The marked state, for sound and picture: entered and left with dwell and hysteresis, held
   * through a loss of measurement of up to 5 s. False for a golden triplet while its state is
   * 'broadband' or 'other_spacing'. Bind events to this, not to `state`.
   */
  locked: boolean;
  /** Session time at which `locked` last became true; null while it is false. */
  locked_since: number | null;
  /**
   * The graded level, 0 to 1: how far the lock stands above every time-shifted copy of itself.
   * 0 at or below chance. Null ('warming_up') under the minimum clean span of 60 s, and null
   * ('unresolved') while the state is 'steady'. It builds as clean
   * seconds of lock accumulate, because the shifted copies' lock falls as the span grows.
   */
  level: Measured;
  /**
   * Golden triplets, while their three bands are locked: the measured ratio of the two upper
   * rhythms. Absent in recordings made before 27 December 2026.
   */
  spacing?: Measured;
  /** Phase-only lock over the span, pooled over the channels, 0 to 1. */
  lock: Measured;
  /** The largest lock with the top band shifted in time by 2 s or more. */
  lock_shifted: Measured;
  /** `lock - lock_shifted`. Negative when a shifted copy locks better. */
  excess: Measured;
  /** The mean lock of the shifted copies: the chance level, by the same procedure. */
  chance: Measured;
  /**
   * `lock / chance`: the lock in multiples of its chance level. The marked state is judged on
   * this: entered at 4 or more held for 5 s with at least 60 clean seconds behind it, left under 3.
   */
  times_chance: Measured;
  /**
   * Share of the shifted copies (the real pairing counted in) that lock at least as well as the
   * real pairing. Never under 1 / (1 + number of shifts): about 0.01 with two minutes behind it.
   */
  percentile: Measured;
  /** Clean seconds behind the numbers, within the last two minutes. */
  span_s: number;
  /** The channels pooled ('TP9', 'TP10'). */
  channels: string[];
  /** True when the harmonic test (6.6) marks this triplet's member tracks as one waveform. */
  one_waveform: boolean;
}

export interface Harmony {
  /** The alpha frequency the clocks are set from. Null ('not_confirmed') without a confirmed alpha track. */
  alpha: Measured;
  alpha_track: number | null;
  /** Golden triplet with alpha on top: alpha / 2.618, alpha / 1.618, alpha. */
  lower: HarmonyTriplet;
  /** Golden triplet with alpha in the middle: alpha / 1.618, alpha, alpha x 1.618. */
  middle: HarmonyTriplet;
  /**
   * The octave counterparts, always shown beside the golden ones: lower is (alpha / 2, alpha / 2,
   * alpha), middle is (alpha, alpha, alpha x 2). A lock here is what the harmonic test calls one
   * waveform.
   */
  octave: { lower: HarmonyTriplet; middle: HarmonyTriplet };
  /**
   * Control triplets with alpha in the middle and a control ratio above it: (alpha x 0.5, alpha,
   * alpha x 1.5) and (alpha x 0.8, alpha, alpha x 1.8). A method that lights for these has found
   * nothing golden.
   */
  controls: HarmonyTriplet[];
}

// ---------------------------------------------------------------------------
// Fast frame: 32 per second
// ---------------------------------------------------------------------------

export interface FastTrack {
  id: number;
  /** Instantaneous frequency, Hz. The tone's pitch is this times 32. */
  freq: Measured;
  /** Instantaneous amplitude, microvolts. */
  amp_uv: Measured;
  /** Height above background, dB. */
  height_db: Measured;
  /** Phase in radians, -pi..pi. */
  phase: Measured;
  locked: boolean;
  /** Processing delay of this reading, seconds (already subtracted from nothing: `t` is output time). */
  delay_s: number;
  /**
   * 1 - exp(-(amplitude / background RMS amplitude)^2): one minus the probability that the
   * background alone gives an envelope this large in the tracker's band. 0.95 at the amplitude
   * floor. Reported whenever `amp_uv` is, locked or not; null with the reading's reason while
   * gated or settling. The engine always sends it; optional here only so that hand-built test frames and frames recorded before December 2026 still type-check.
   */
  confidence?: Measured;
}

export interface FastFrame {
  kind: 'fast';
  schema: number;
  t: number;
  tracks: FastTrack[];
  /** True when the current moment is gated on the sites the tracks are followed on. */
  artifact: boolean;
  /** Reinforcement beat in force, absent otherwise (spec 16.3). */
  stimulus?: StimulusTag;
}

// ---------------------------------------------------------------------------
// Heart frame: on every beat, and at least once a second
// ---------------------------------------------------------------------------

export type HeartSource = 'chest_strap' | 'headset_ppg' | 'none';

export interface Beat {
  /** Time of the beat on the session clock. */
  t: number;
  /** Interval since the previous beat, milliseconds. */
  ibi_ms: number;
  /** True if beat cleaning marked this interval as missed, extra or ectopic. */
  flagged: boolean;
}

export interface HeartFrame {
  kind: 'heart';
  schema: number;
  t: number;
  source: HeartSource;
  /** Beats detected since the previous heart frame. The heartbeat sound fires on these. */
  beats: Beat[];
  hr_bpm: Measured;
  /** `se` is one standard error, allowing for neighbouring successive differences sharing a beat. */
  rmssd_ms: Measured;
  /**
   * Seconds of clean intervals now inside the RMSSD window (0 to 60), so the first minute can
   * be drawn as a measured window filling. 0 without a heart source. The engine always sends it; optional here only so that hand-built test frames and frames recorded before December 2026 still type-check.
   */
  hrv_clean_s?: number;
  sdnn_ms: Measured;
  /** Power of the heart rhythm in 0.04-0.15 Hz and 0.15-0.4 Hz, ms squared. */
  lf_power: Measured;
  hf_power: Measured;
  /** Frequency of the tallest peak of the heart rhythm in 0.04-0.26 Hz. */
  resonance_hz: Measured;
  /** Share of 0.04-0.4 Hz power within +-0.015 Hz of that peak, 0..1. */
  resonance_strength: Measured;
  /** Breathing rate estimated from the heart rhythm, breaths per minute. An estimate. */
  breath_bpm: Measured;
  /** Phase of the measured breathing rhythm, radians, for the hurricane's slow swell. */
  breath_phase: Measured;
  /** 0..1: how closely the measured rhythm follows the pacer. Null when the pacer is off. */
  pacer_adherence: Measured;
  /** Fraction of intervals corrected or excluded in the variability window. */
  corrected_fraction: number;
  high_hrv: { active: boolean; for_s: number; stat: Measured; enter_at: number | null; exit_at: number | null };
  coupling: Coupling[];
  /** Headset optics (fNIRS, blood oxygen estimate). Absent when the stream names no known wavelengths. */
  optics?: Optics;
  // ---- headset heart, breath and body (docs/spec/headset-features.md package A) ----
  // Heart frames also exist when only the movement sensor is streaming (source 'none'), so that
  // body, position and breathing from movement arrive once a second in every headset session.
  // The engine always sends these fields; they are optional in the type only so that frames
  // recorded by older engine versions (and older test fixtures) still type-check.
  /** Quality of the best headset pulse channel, 0..1. Reason 'artifact' while the motion gate is on. */
  ppg_quality?: Measured;
  /** Index (into streams.ppg.channels) of the pulse channel in use, or null. */
  ppg_channel?: number | null;
  motion?: HeartMotionInfo;
  body?: BodyBlock;
  position?: PositionBlock;
  respiration?: RespirationBlock;
  hr_zone?: HrZoneBlock;
  /** Beat-locked EEG check per channel: is the pulse leaking into the EEG. Empty when not computed. */
  pulse_leak?: PulseLeak[];
  /** Respiratory sinus arrhythmia amplitude, peak to trough, bpm (exploratory measure). */
  rsa_bpm?: Measured;
  /**
   * FlameInMind second-order spectrum of the beat train (our reading of itHRVe's cepstrum):
   * peak position on a 0-2 axis (1.0 "in your head", toward 0.618 "in the heart"), quefrency, size.
   */
  second_order?: { position: Measured; quefrency_s: Measured; size: Measured };
  /** Vagal tone readouts (hb-heart vagal.rs). Null with a reason until the window is clean. Optional: absent in frames from engines before this field. */
  vagal?: HeartVagal;
  /** Heart rhythm coherence (hb-heart coherence.rs): the published coherence ratio, scored ln(1 + ratio). */
  coherence?: HeartCoherence;
}

/** Events carried by the frame in which they happened. Sound rewards fire on these. */
export interface ZoneEvent {
  t: number;
  /** 'reward': sustained relaxed body / sustained low heart rate. 'new_low': new session low heart rate. 'recovery': active back to relaxed / high back to low heart rate. */
  kind: 'reward' | 'new_low' | 'recovery';
}

export interface HeartMotionInfo {
  /** Movement sensor samples have arrived. */
  present: boolean;
  /** The motion gate (same rule as the EEG engine's) is on now. */
  gated: boolean;
  /** Seconds of gated motion in the last 60 s. */
  gated_s_60: number;
}

export type BodyZone = 'relaxed' | 'neutral' | 'active';

export interface BodyBlock {
  /** End time of the last complete second the values describe. */
  second_t: number | null;
  /** Movement level of that second: acc_mg + heart.body_gyro_weight x gyro_dps. */
  level: Measured;
  /** RMS of the accelerometer minus its gravity estimate, milli-g. */
  acc_mg: Measured;
  /** RMS rotation rate, deg/s. */
  gyro_dps: Measured;
  /** Median level in the calibration window. */
  calibration_level: Measured;
  /** 0..1 relative to the calibration window (1 = as still as calibration or stiller). */
  stillness: Measured;
  zone: BodyZone | null;
  zone_for_s: number;
  /** Absolute stillness (fixed thresholds, hysteresis, dwell); gates breath and position. */
  still: boolean;
  still_for_s: number;
  /** Seconds with a level since motion began, and of those, seconds still (for % still). */
  measured_s: number;
  still_s: number;
  /** Seconds in each zone since the calibration window ended. */
  relaxed_s: number;
  neutral_s: number;
  active_s: number;
  recoveries: number;
  rewards: number;
  events: ZoneEvent[];
  /** Accelerometer magnitude RMS in the 4-12 Hz micro-movement band, milli-g; null unless still. */
  tremor_mg: Measured;
}

export type PositionLabel = 'upright' | 'back' | 'left' | 'right' | 'front';

export interface PositionBlock {
  /** Degrees; positive = chin up / reclined. */
  pitch_deg: Measured;
  /** Degrees; positive = tilted toward the right ear. */
  roll_deg: Measured;
  /** Confirmed head position (with dwell); null while moving. */
  label: PositionLabel | null;
  label_for_s: number;
  /** Seconds with each confirmed position. */
  totals_s: Record<PositionLabel, number>;
}

export type BreathSource = 'accel' | 'heart' | 'fused' | 'none';
export type PacerSegment = 'in' | 'hold_in' | 'out' | 'hold_out';

/** The breath pacer: a guide, not a measurement. */
export interface PacerState {
  bpm: number;
  in_s: number;
  hold_in_s: number;
  out_s: number;
  hold_out_s: number;
  /** Fraction of the cycle, 0..1 (0 = start of breathing in). */
  cycle: number;
  segment: PacerSegment;
  /** Fraction of the current segment, 0..1. */
  segment_progress: number;
}

export type HarmonyBand = 'low' | 'medium' | 'high';

export interface RespirationBlock {
  /** Breathing rate from the head's breathing movement (accelerometer), only while still. */
  accel_bpm: Measured;
  /** Phase of that movement, radians (0 = maximum along its main axis). */
  accel_phase: Measured;
  accel_quality: Measured;
  accel_amp_mg: Measured;
  /** Breathing rate from the heart rhythm (same as breath_bpm). */
  heart_bpm: Measured;
  /** Combined rate and phase, and where each came from. */
  bpm: Measured;
  phase: Measured;
  source: BreathSource;
  phase_source: BreathSource;
  /** Both estimates present and within heart.breath_fuse_tol_bpm; null unless both present. */
  agree: boolean | null;
  pacer: PacerState | null;
  /** 0..1: how closely measured breathing follows the pacer. Null when the pacer is off. */
  harmony: Measured;
  /** low < 0.5, medium 0.5-0.9, high >= 0.9 (heart.harmony_medium_at, heart.harmony_high_at). */
  harmony_band: HarmonyBand | null;
}

export type HrZoneKind = 'low' | 'neutral' | 'high';

export interface HrZoneBlock {
  /** Median heart rate in the calibration window. */
  calibration_bpm: Measured;
  /** hr_bpm minus calibration_bpm. */
  delta_bpm: Measured;
  zone: HrZoneKind | null;
  zone_for_s: number;
  session_low_bpm: Measured;
  session_high_bpm: Measured;
  session_mean_bpm: Measured;
  /** Seconds in each zone since the calibration window ended. */
  low_s: number;
  neutral_s: number;
  high_s: number;
  recoveries: number;
  rewards: number;
  events: ZoneEvent[];
}

export interface PulseLeak {
  channel: string;
  /** Beat-locked EEG RMS over its time-shifted surrogate mean. */
  ratio: Measured;
  p: Measured;
  suspect: boolean;
}

export interface HeartVagal {
  /** Natural log of RMSSD, ln(ms). */
  ln_rmssd: Measured;
  /** Natural log of heart-rhythm power in the respiratory band (RSA), ln(ms^2). */
  ln_rsa: Measured;
  /** Peak-to-trough size of the breathing wave in the beat intervals, ms. */
  rsa_amp_ms: Measured;
  /** ln RMSSD on a 0-100 scale. A reading, not a diagnosis. */
  vagal_index: Measured;
}

export interface HeartCoherence {
  ratio: Measured;
  score: Measured;
  /** 0 low, 1 medium, 2 high. */
  level: Measured;
  peak_hz: Measured;
}

export interface Coupling {
  /** What on the brain side: e.g. 'alpha.above_bg_db@temporal' or 'track:3.height_db'. */
  brain: string;
  /** 'correlation' | 'phase_locking' */
  measure: string;
  value: Measured;
  /** Mean of the time-shifted surrogates, and the fraction of them at least as large as observed. */
  chance: Measured;
  p: Measured;
  /** True when it looks like pulse leaking into the EEG (spec section 13). */
  suspect_artifact: boolean;
}

export type Frame = SlowFrame | FastFrame | HeartFrame;

// ---------------------------------------------------------------------------
// Depth frames (hb-engine `depth` module). Once a second. Delivered on their own channel
// (`EngineClient.subscribeDepth`), never through `subscribe`, so every consumer of `Frame`
// keeps seeing only slow, fast and heart frames. Research: docs/research/frontier-measures.md.
// ---------------------------------------------------------------------------

export interface ChannelDepth {
  name: string;
  why: Reason;
  /** Lempel-Ziv complexity, normalised: about 1 for random, near 0 for a pure tone. */
  lzc: Measured;
  /** Sample entropy at scales 1..5 (of the signal at 128 Hz). */
  mse: Measured[];
  /** Sum of `mse`: the complexity index. */
  mse_ci: Measured;
  /** Higuchi fractal dimension, 1 smooth to 2 noise. */
  hfd: Measured;
}

export interface CouplingPair {
  phase_band: BandName;
  amp_band: BandName;
  /** Tort modulation index. */
  mi: Measured;
  /** Mean modulation index of circular-shift surrogates through the same code. */
  chance: Measured;
  /** (mi - chance) / surrogate SD. */
  z: Measured;
  /** z at or above the engine's `depth_pac_z`. */
  coupled: boolean;
}

export interface SyncPair {
  a: string;
  b: string;
  /** Weighted phase lag index, alpha band, 0..1. */
  wpli: Measured;
}

export interface DepthFrame {
  kind: 'depth';
  schema: number;
  t: number;
  /** Seconds of clean signal behind the complexity measures. */
  window_s: number;
  channels: ChannelDepth[];
  /** Medians over measured channels. */
  lzc: Measured;
  mse_ci: Measured;
  hfd: Measured;
  /** Aperiodic (1/f) exponent of the all-channel site. */
  aperiodic: Measured;
  /** DFA exponent of the alpha amplitude envelope (0.5 none, 0.6 to 0.9 long memory). */
  lrtc: Measured;
  /** Clean seconds of envelope behind `lrtc`. */
  lrtc_span_s: number;
  coupling: CouplingPair[];
  sync: SyncPair[];
  /** Kuramoto order parameter of the four alpha phases (includes shared-reference coupling). */
  kuramoto: Measured;
}

// ---------------------------------------------------------------------------
// Cascade frames (hb-engine `cascade` module): the five-stage fast branch, 16 a second, from a
// 2 s window. Delivered on their own channel (`EngineClient.subscribeCascade`), never through
// `subscribe`. Every score carries its chance level from surrogates through the same code.
// `uniforms` are the five drive values for the storm and the sound, one-pole smoothed with the
// declared time constants (cascade_tau_*_s); `raw` are the same before smoothing. Null means
// not measured (warming up, blink gate holding, muscle freeze): fade, never hold.
// ---------------------------------------------------------------------------

export interface EmgChannel {
  name: string;
  /** Power 30 to 100 Hz over 1 to 100 Hz. */
  rho: Measured;
  /** Gamma spectral flatness, 35 to 100 Hz. */
  sfm: Measured;
  /** Soft muscle gate, 1 clean to 0 muscle. */
  gate: Measured;
  /**
   * Contact noise, percent: power 55 Hz and up (mains excluded) over 1 Hz and up. FlameInMind
   * asks for under 10 % on a good fit; their formula is not published, this one is ours.
   * Optional only for frames recorded before December 2026.
   */
  noise_pct?: Measured;
  /** noise_pct under cascade_noise_ok_pct (10). */
  noise_ok?: boolean;
}

/** FlameInMind left/right readouts: TP9 left, TP10 right. */
export interface Hemispheres {
  alpha_left_hz: Measured;
  alpha_right_hz: Measured;
  /** 1 when both dominant alpha peaks fall on the same frequency (within cascade_sync_tol_hz). */
  alpha_sync: Measured;
  /** (left - right) / (left + right) alpha power: positive = left dominant. */
  alpha_dominance: Measured;
  /** "% of symmetry in spectrum" from the left and right second-order spectra. */
  spectrum_symmetry_pct: Measured;
}

/** FlameInMind's IN THE FLOW dashboard: back (TP9, TP10) against front (AF7, AF8). */
export interface InTheFlow {
  /** Back over front spectrum size, dB, and as a 0 to 1 bar. */
  size_ratio_db: Measured;
  /** Forehead spectrum size, dB. Absent in recordings made before 27 December 2026, like `quiet_db`. */
  front_db?: Measured;
  /**
   * How far the forehead is quieter now than at every moment of the wearer's own first minute, dB,
   * 0 when it is not. Null ('warming_up') during that minute.
   */
  quiet_db?: Measured;
  size_bar: Measured;
  alpha_hz: Measured;
  theta_hz: Measured;
  /** Back-brain cascade bar: larger of the alpha golden and alpha octave indices. */
  cascade: Measured;
  /** Mean of the size bar, alpha present, theta present and the cascade bar (ours). */
  summary: Measured;
}

export interface CascadePeak {
  f: number;
  /** Power over the fitted 1/f background (1 is the background). */
  ratio: number;
}

export interface ChainScore {
  index: Measured;
  length: number;
  chain: number[];
  chance: Measured;
  p: Measured;
  excess: Measured;
}

export interface LadderScore {
  /** 'iaf' (your own alpha peak), 'a' (7.29 Hz), 'b' (7.83 Hz). */
  name: string;
  f0: Measured;
  score: Measured;
  chance: Measured;
  p: Measured;
  excess: Measured;
  steps: number[];
}

export interface CepstrumScore {
  q: number;
  value: Measured;
  chance: Measured;
  p: Measured;
  excess: Measured;
}

export interface FlowReadout {
  plv_front: Measured;
  plv_back: Measured;
  plv_lr: Measured;
  plv_chance: Measured;
  /** Lag-only synchrony (blind to the shared reference). This one drives the storm. */
  wpli_front: Measured;
  wpli_back: Measured;
  wpli_lr: Measured;
  wpli_chance: Measured;
  balance: Measured;
  flow: Measured;
  beta_front: Measured;
}

export interface PacTier {
  f_lo: number;
  f_hi: number;
  dpac: Measured;
  chance: Measured;
  p: Measured;
  ppl: Measured;
  ppl_chance: Measured;
  ppl_p: Measured;
}

export interface CascadeUniforms {
  /** Golden alignment above chance (chain x log-golden cepstrum), 0 to 1. */
  eye_coherence: Measured;
  /** Octave 1:2 locking above chance across the tiers x octave cepstrum, x muscle gate, 0 to 1. */
  octave_intensity: Measured;
  /** Front high beta over back theta-alpha, 0 to 1. */
  wind_shear: Measured;
  /** Muscle: 1 - gate, 0 to 1. */
  surface_drag: Measured;
  /** Delta share of 1 to 45 Hz power, 0 to 1. */
  thermal_floor: Measured;
}

export interface CascadeFrame {
  kind: 'cascade';
  schema: number;
  t: number;
  data_t: number;
  why: Reason;
  blink: boolean;
  emg: EmgChannel[];
  emg_gate: Measured;
  aperiodic_exponent: Measured;
  aperiodic_offset: Measured;
  /** Knee of the Lorentzian background (cascade_aperiodic "knee"); null for the straight line. */
  aperiodic_knee_hz: Measured;
  /** RMS of the background about the fit, dB. */
  aperiodic_rms_db: Measured;
  peaks: CascadePeak[];
  iaf: Measured;
  golden: ChainScore;
  octave: ChainScore;
  /** Golden and octave series stepped from your own alpha peak (FlameInMind's anchor). Optional only for older recordings. */
  alpha_golden?: ChainScore;
  alpha_octave?: ChainScore;
  ladders: LadderScore[];
  cepstrum_golden: CepstrumScore;
  cepstrum_octave: CepstrumScore;
  cepstrum_primary: CepstrumScore;
  flow: FlowReadout;
  hemispheres?: Hemispheres;
  in_the_flow?: InTheFlow;
  pac: PacTier[];
  octave_cascade: Measured;
  raw: CascadeUniforms;
  uniforms: CascadeUniforms;
}

// ---------------------------------------------------------------------------
// Wave frames: the display trace. 8 per second. Delivered on their own channel
// (`EngineClient.subscribeWave`), never through `subscribe`. Spec section 9.
// This is the only thing a screen may draw as "the live signal" of a sensor: the raw samples the
// device layer holds have not been through the engine's conditioning or gating.
// ---------------------------------------------------------------------------

export interface WaveChannel {
  name: string;
  /**
   * Microvolts, 16 samples per frame (8 frames per second at 128 Hz). The last sample is at
   * `WaveFrame.t`, the others 1 / rate_hz apart before it. Empty when the channel is not usable
   * or not yet gated ('bad_contact', 'gap', 'warming_up' in `why`): draw nothing, say why.
   */
  uv: number[];
  why: Reason;
  /**
   * Gated stretches inside this frame as sample index ranges, `from` inclusive, `to` exclusive,
   * with the artifact kind. Ranges of different kinds may overlap. The samples are still in
   * `uv` (a blink is drawn, dimmed, not hidden). This is the per-sample artifact mask.
   */
  gated: { from: number; to: number; kind: ArtifactKind }[];
}

export interface WaveFrame {
  kind: 'wave';
  schema: number;
  /** Session time of the last sample in this frame. */
  t: number;
  /** 128. The conditioned signal (high-pass, mains notch, low-pass at 45 Hz), decimated by 2. */
  rate_hz: number;
  /**
   * Processing delay of these samples, seconds: how long after `t` the frame was produced
   * (0.75). The trace is held back so that artifact flags set after the fact are in `gated`.
   */
  delay_s: number;
  channels: WaveChannel[];
  /**
   * Best headset pulse channel, band-passed 0.5 to 5 Hz, 64 Hz (8 samples per frame, the last at
   * `t`), arbitrary units; empty when there is no pulse stream, no channel with a pulse, or the
   * pulse stream has not reached `t`.
   */
  pulse: number[];
}

// ---------------------------------------------------------------------------
// Engine input (what the device layer hands over)
// ---------------------------------------------------------------------------

export interface StreamDescription {
  eeg: { channels: string[]; rate_hz: number; bits: number; model: string } | null;
  ppg: { channels: string[]; rate_hz: number } | null;
  motion: { rate_hz: number } | null;
  chest_strap: { name: string } | null;
}

export interface EngineConfig {
  streams: StreamDescription;
  /** Overrides for the provisional parameters (spec section 14), by name. */
  params?: Record<string, number | string | boolean>;
  /** Seed for surrogates. Stored with the session. */
  seed: number;
  /** 50, 60, or null to detect. */
  mains_hz?: 50 | 60 | null;
}

/** A marker written into the session by the app (spec section 12). */
export interface Marker {
  t: number;
  type: 'block_start' | 'block_end' | 'technique' | 'instruction' | 'report' | 'baseline_start' | 'baseline_end' | 'anchor_play' | 'note';
  label?: string;
  data?: Record<string, unknown>;
}

/**
 * The engine as the app sees it (implemented by the WebAssembly module, run in a worker).
 *
 *  pushEeg(firstIndex, samples): samples interleaved by channel in `streams.eeg.channels` order,
 *    microvolts. `firstIndex` is the index of the first sample on the session clock. A jump in
 *    firstIndex beyond the expected next index is a gap of that many samples.
 *  pushMotion(t, acc[3] in g, gyro[3] in deg/s)
 *  pushPpg(t, samples interleaved by channel): t is the session time of the first sample.
 *  pushRr(t, rr_ms[]): beat-to-beat intervals from a chest strap; t is the session time the
 *    notification arrived.
 *  pushMarker(marker)
 *  drain(): all frames produced since the last call, in time order.
 */
export interface EngineApi {
  pushEeg(firstIndex: number, samples: Float32Array): void;
  pushMotion(t: number, acc: Float32Array, gyro: Float32Array): void;
  pushPpg(t: number, samples: Float32Array): void;
  pushRr(t: number, rrMs: Float32Array): void;
  pushMarker(marker: Marker): void;
  setPacer(breathsPerMinute: number | null): void;
  /** Set or clear the individual alpha frequency from the user's calibration. */
  setIaf(hz: number | null): void;
  drain(): Frame[];
  version(): string;
  params(): Record<string, number | string | boolean>;
}

// ---------------------------------------------------------------------------
// Headset optics (hb-heart optics.rs): prefrontal oxygenation and blood oxygen estimate
// ---------------------------------------------------------------------------

/** One optical site: 'LO' | 'LI' | 'RI' | 'RO' (left/right, outer/inner). */
export interface OpticsSite {
  site: string;
  /**
   * Haemoglobin change from the baseline window, micromolar under an assumed source-detector
   * separation and pathlength factor. Relative: compare within one session only.
   */
  hbo_um: Measured;
  hbr_um: Measured;
  hbt_um: Measured;
  /** Wavelengths in the fit, e.g. ['NIR', 'IR']. */
  wavelengths: string[];
}

export interface OpticsSide {
  hbo_um: Measured;
  hbr_um: Measured;
  hbt_um: Measured;
  /** Frontier: outer HbO minus beta x inner HbO (short-separation regression). */
  hbo_deep_um: Measured;
}

export interface OpticsEvent {
  t: number;
  kind: 'boost' | 'recovery';
}

/** "Mental strength" focus from rising prefrontal oxygenation. */
export interface OpticsFocus {
  /** 0..100; 50 = baseline level; 100 at optics_focus_z_full baseline SDs above. */
  level: Measured;
  /** HbO change in baseline standard deviations. */
  z: Measured;
  active: boolean;
  for_s: number;
  boosts: number;
  recoveries: number;
  /** Session score out of 100: mean level since the baseline (during effort if marked). */
  score: Measured;
  /** Events since the previous heart frame. */
  events: OpticsEvent[];
}

/** Blood oxygen by ratio of ratios. An uncalibrated estimate, not a medical reading. */
export interface Spo2Estimate {
  pct: Measured;
  /** R = (AC/DC red) / (AC/DC infrared). */
  ratio: Measured;
  /** Infrared perfusion index, percent. */
  perfusion_pct: Measured;
  /** Correlation of red and infrared pulse waveforms, 0..1. */
  quality: Measured;
  site: string | null;
}

export interface Optics {
  layout: 'athena16' | 'athena8' | 'athena4' | 'classic' | 'other';
  ambient_subtracted: boolean;
  /** True while the optics are gated for motion. */
  motion: boolean;
  baseline: { state: 'none' | 'collecting' | 'set' | 'insufficient'; source: 'marked' | 'auto' | null; t0: number | null; t1: number | null };
  sites: OpticsSite[];
  left: OpticsSide;
  right: OpticsSide;
  /** Mean of the sides. */
  hbo_um: Measured;
  hbr_um: Measured;
  /** Frontier: left minus right HbO. */
  asymmetry_um: Measured;
  focus: OpticsFocus;
  spo2: Spo2Estimate;
  /** Frontier: share of 0.02-0.4 Hz HbO power in the Mayer band (0.07-0.13 Hz), and its confirmed peak. */
  mayer_share: Measured;
  mayer_hz: Measured;
  /** Frontier: neurovascular coupling of HbO with EEG series, against time-shifted surrogates. */
  nvc: Coupling[];
}

/**
 * Brain-heart link (hb-heart link.rs), four a second while EEG arrives and a heart sensor is on:
 * the heart rhythm around the 0.1 Hz Mayer wave against the brain's infra-slow waves. Every
 * coupling value comes with its chance level (phase-randomised brain series).
 */
export interface LinkFrame {
  kind: 'link';
  schema: number;
  t: number;
  /** "chest_strap", "headset_ppg" or "none". */
  heart_source: string;
  f_lf: Measured;
  /** Share of the 0.04 to 0.4 Hz heart power within the Mayer peak, 0 to 1. */
  mayer: Measured;
  f_hf: Measured;
  golden_lf_hf: Measured;
  golden_lf_hf_chance: Measured;
  ulf_direct_uv: Measured;
  ulf_envelope_uv: Measured;
  direct_weight: Measured;
  imu_gate: Measured;
  plv: Measured;
  plv_chance: Measured;
  plv_p: Measured;
  phase_rad: Measured;
  power_factor: Measured;
  coherence: Measured;
  coherence_chance: Measured;
  coherence_p: Measured;
  mayer_phase_rad: Measured;
  /** Cosine of the heart's Mayer phase now, -1 to 1 (for breathing-paced visuals and sound). */
  mayer_cos: Measured;
  carrier_hz: Measured;
  bridge_steps: Measured;
  bridge: Measured;
  bridge_chance: Measured;
  /** Geometric mean of PLV above chance, coherence above chance and Mayer concentration. */
  index: Measured;
  /** Sea surface heat: the index smoothed over 15 s. */
  sst: Measured;
  power_factor_smooth: Measured;
  bridge_smooth: Measured;
  imu_gate_smooth: Measured;
  /** Peak of the brain infra-wave spectrum in the LF band, Hz. */
  brain_f_lf?: Measured;
  /** FlameInMind display arrays, once a second. */
  display?: LinkDisplay;
}

/**
 * FlameInMind's brain-heart display: heart-rate infrasound (FFT, band, inverse FFT) and the
 * back-brain infra-wave drawn 180 degrees opposite, plus the two low-frequency spectra.
 */
export interface LinkDisplay {
  trace_hz: number;
  /** Heart-rate deviation, up = faster, unit RMS. The last sample is at the frame time. */
  hrv_trace: number[];
  /** Brain infra-wave x -1, unit RMS; null where the EEG was not usable. */
  brain_trace: (number | null)[];
  spectrum_df_hz: number;
  /** 0 to 0.167 Hz, each scaled to max 1. */
  hrv_spectrum: number[];
  brain_spectrum: number[];
}
