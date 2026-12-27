//! Shared serde types: the measurement frame contract of `app/src/engine/frames.ts`,
//! schema version 1. Field names and shapes match that file exactly. Reusable by the other
//! engine crates (hb-heart uses `Measured`, `Reason` and friends).

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const SCHEMA_VERSION: u32 = 1;

/// Why a value is null, or `ok`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    Ok,
    WarmingUp,
    NoData,
    Gap,
    BadContact,
    Artifact,
    InsufficientClean,
    BadFit,
    NotConfirmed,
    Weak,
    LostLock,
    Unresolved,
    TooFewBeats,
    TooManyCorrections,
    NotAvailable,
}

/// A measured value, or null with a reason. Never zero in place of null (spec rule 1).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Measured {
    pub v: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub se: Option<f64>,
    pub why: Reason,
}

impl Measured {
    /// A measured value without a standard error. A non-finite value becomes null.
    pub fn ok(v: f64) -> Self {
        if v.is_finite() {
            Measured { v: Some(v), se: None, why: Reason::Ok }
        } else {
            Measured::null(Reason::NotAvailable)
        }
    }

    /// A measured value with its standard error (dropped if not finite).
    pub fn with_se(v: f64, se: f64) -> Self {
        let mut r = Measured::ok(v);
        if r.v.is_some() && se.is_finite() {
            r.se = Some(se);
        }
        r
    }

    pub fn opt_se(v: f64, se: Option<f64>) -> Self {
        match se {
            Some(s) => Measured::with_se(v, s),
            None => Measured::ok(v),
        }
    }

    /// Null with a reason. Passing `Reason::Ok` is a bug and is mapped to `NotAvailable`.
    pub fn null(why: Reason) -> Self {
        debug_assert!(why != Reason::Ok, "null must carry a reason");
        let why = if why == Reason::Ok { Reason::NotAvailable } else { why };
        Measured { v: None, se: None, why }
    }

    pub fn from_result(r: Result<f64, Reason>) -> Self {
        match r {
            Ok(v) => Measured::ok(v),
            Err(w) => Measured::null(w),
        }
    }

    pub fn value(&self) -> Option<f64> {
        self.v
    }

    pub fn is_ok(&self) -> bool {
        self.v.is_some()
    }

    /// Null, `not_available`: the serde default of fields added after schema 1 was first cut.
    pub fn not_available() -> Self {
        Measured::null(Reason::NotAvailable)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Target {
    Phi,
    Octave,
    #[serde(rename = "control_1_5")]
    Control15,
    #[serde(rename = "control_1_8")]
    Control18,
    /// 3:1. Scored and logged like the controls; never forms cascades or states (spec 8.1).
    #[serde(rename = "ratio_3")]
    Ratio3,
}

impl Target {
    pub const ALL: [Target; 5] = [Target::Phi, Target::Octave, Target::Control15, Target::Control18, Target::Ratio3];
}

/// `Record<Target, T>`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TargetMap<T> {
    pub phi: T,
    pub octave: T,
    pub ratio_3: T,
    pub control_1_5: T,
    pub control_1_8: T,
}

impl<T> TargetMap<T> {
    pub fn get(&self, t: Target) -> &T {
        match t {
            Target::Phi => &self.phi,
            Target::Octave => &self.octave,
            Target::Control15 => &self.control_1_5,
            Target::Control18 => &self.control_1_8,
            Target::Ratio3 => &self.ratio_3,
        }
    }
    pub fn from_fn(mut f: impl FnMut(Target) -> T) -> Self {
        TargetMap { phi: f(Target::Phi), octave: f(Target::Octave), ratio_3: f(Target::Ratio3), control_1_5: f(Target::Control15), control_1_8: f(Target::Control18) }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BandName {
    Delta,
    Theta,
    Alpha,
    Beta,
    Gamma,
}

impl BandName {
    pub const ALL: [BandName; 5] = [BandName::Delta, BandName::Theta, BandName::Alpha, BandName::Beta, BandName::Gamma];
}

/// `Record<BandName, T>`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BandMap<T> {
    pub delta: T,
    pub theta: T,
    pub alpha: T,
    pub beta: T,
    pub gamma: T,
}

impl<T> BandMap<T> {
    pub fn get(&self, b: BandName) -> &T {
        match b {
            BandName::Delta => &self.delta,
            BandName::Theta => &self.theta,
            BandName::Alpha => &self.alpha,
            BandName::Beta => &self.beta,
            BandName::Gamma => &self.gamma,
        }
    }
    pub fn from_fn(mut f: impl FnMut(BandName) -> T) -> Self {
        BandMap { delta: f(BandName::Delta), theta: f(BandName::Theta), alpha: f(BandName::Alpha), beta: f(BandName::Beta), gamma: f(BandName::Gamma) }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ArtifactKind {
    Blink,
    EyeMovement,
    Muscle,
    Motion,
    Pop,
    Gap,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ChannelQuality {
    pub name: String,
    pub usable: bool,
    pub why: Reason,
    pub mains_uv: Option<f64>,
    pub sd_uv: Option<f64>,
    pub railed: Option<f64>,
    pub emg_db: Option<f64>,
    pub clean_fraction: f64,
    pub artifacts: Vec<ArtifactKind>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BandSummary {
    pub above_bg_db: Measured,
    pub power: Measured,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SiteSpectrum {
    pub site: String,
    pub why: Reason,
    pub f0: f64,
    pub df: f64,
    pub psd: Vec<f32>,
    pub flat: Vec<f32>,
    pub bg_exponent: Measured,
    pub bg_offset: Measured,
    pub k: u32,
    /// Band summaries over the band edges in force (`band_edges`: scaled to the individual
    /// alpha frequency when one is set).
    pub bands: BandMap<BandSummary>,
    /// The same over the fixed textbook edges (1-4, 4-8, 8-13, 13-30, 30-45 Hz), always, so a
    /// session can be compared with others whatever its individual alpha frequency.
    pub bands_fixed: BandMap<BandSummary>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrackState {
    New,
    Confirmed,
    Fading,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HarmonicOf {
    pub id: u32,
    pub n: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Track {
    pub id: u32,
    pub state: TrackState,
    pub site: String,
    pub freq: Measured,
    pub freq_integrated: Measured,
    pub height_db: Measured,
    pub width_hz: Measured,
    pub age_s: f64,
    pub band: BandName,
    pub harmonic_of: Option<HarmonicOf>,
    /// Height above background at every site, in site order: the passing peak matched to
    /// this track there, or null (`not_confirmed` where no peak passes at that site, the
    /// site's own reason where the site has no spectrum).
    #[serde(default)]
    pub heights: Vec<SiteHeight>,
    /// True below `low_confidence_below_hz`: there the multitaper smoothing and the high-pass
    /// shape the background, and on a Muse the signal is mostly eyes (spec 5.3).
    #[serde(default)]
    pub low_confidence: bool,
    /// True in a frame tagged by a reinforcement beat (spec 16.3) when this track lies within
    /// `reinforce_at_stimulus_hz` of the beat rate or of twice the beat rate. Such a track
    /// may be the echo of the app's own sound and is no evidence for its state.
    #[serde(default, skip_serializing_if = "is_false")]
    pub at_stimulus: bool,
}

fn is_false(b: &bool) -> bool {
    !*b
}

/// How a reinforcement beat is made (spec 16.1).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StimulusMethod {
    Binaural,
    Monaural,
    Isochronic,
}

/// One change of the reinforcement beat, reported by the sound layer (spec 16.3) and stored
/// with the session. `depth` 0 means the beat is off from `t` on. A fade is a run of records.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct StimulusRecord {
    pub t: f64,
    pub method: StimulusMethod,
    pub rate_hz: f64,
    /// 0 to 1.
    pub depth: f64,
    /// Which state's sound carries the beat ("alpha", "theta", ...). Not used by the engine.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
}

/// `stimulus` of a frame: present while a beat plays and until the analysis behind the
/// frame no longer holds beat-on samples (spec 16.3). A frame that carries it is "tagged".
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct StimulusTag {
    pub method: StimulusMethod,
    pub rate_hz: f64,
    /// Depth in force at the frame's time; 0 in the tail after the beat has stopped.
    pub depth: f64,
    /// True when the beat is off and only the tail keeps the frame tagged.
    pub tail: bool,
}

/// One site's height of a track (`Track.heights`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SiteHeight {
    pub site: String,
    pub height_db: Measured,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PairTargetScore {
    pub miss: Measured,
    pub closeness: Measured,
    pub log_evidence: Measured,
    pub aligned: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PairScore {
    pub lo: u32,
    pub hi: u32,
    pub log_ratio: Measured,
    /// f_hi / f_lo in linear units with its standard error (ratio x s_x). The label every
    /// screen prints; its digits follow the standard error (`ratio_label_fine_se`).
    #[serde(default = "Measured::not_available")]
    pub ratio: Measured,
    pub harmonic: bool,
    /// The harmonic test of this pair (spec 6.6), for pairs near an integer ratio and pairs
    /// kept out of scoring; null for every other pair.
    #[serde(default)]
    pub harmonic_test: Option<HarmonicTest>,
    pub targets: TargetMap<PairTargetScore>,
}

/// Where a pair stands in the harmonic test (spec 6.6).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HarmonicState {
    /// Near an integer ratio and not yet decided: kept out of scoring.
    Pending,
    /// The upper track is a harmonic of the lower: kept out of scoring by default.
    Marked,
    /// Tested and not a harmonic: scored like any pair.
    NotHarmonic,
    /// Two harmonics of one fundamental: kept out of scoring.
    Family,
}

/// The harmonic test of one pair (spec 6.6).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct HarmonicTest {
    pub state: HarmonicState,
    /// The integer multiple tested; null for a family pair, which is not tested itself.
    pub n: Option<u32>,
    /// Seconds of clean data behind the statistics below (at most the integration time).
    pub span_s: f64,
    /// Locking of the upper rhythm's phase to n times the lower one's over the span,
    /// amplitude weighted, 0..1.
    pub lock: Measured,
    /// The largest locking with the upper rhythm shifted in time against the lower one by 2 s
    /// or more: what the pair would show if it did not move together. `lock` minus this is the
    /// co-movement.
    pub lock_shifted: Measured,
    /// How steadily the lower rhythm keeps time over the span, 0..1: near 1 when it does not
    /// move at all, and then co-movement cannot be seen.
    pub clock: Measured,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CascadeTarget {
    Phi,
    Octave,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ChanceLevel {
    pub closeness: Measured,
    pub p: Measured,
    pub p_steps: Measured,
    /// The closeness that only `excess_level` (5 %) of the surrogates reach or beat, for a
    /// cascade of the observed number of steps (spec 8.5). This is the chance line a
    /// closeness stands on, and what excess alignment is measured from. `closeness` above is
    /// the surrogates' mean, kept for the record.
    #[serde(default = "Measured::not_available")]
    pub ref_closeness: Measured,
}

impl ChanceLevel {
    pub fn null(why: Reason) -> Self {
        ChanceLevel { closeness: Measured::null(why), p: Measured::null(why), p_steps: Measured::null(why), ref_closeness: Measured::null(why) }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ChancePair {
    pub a: ChanceLevel,
    pub b: ChanceLevel,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Cascade {
    pub target: CascadeTarget,
    pub tracks: Vec<u32>,
    pub steps: u32,
    pub skipped: Vec<u32>,
    pub closeness: Measured,
    pub held_s: f64,
    pub chance: ChancePair,
    pub excess_a: Measured,
    pub excess_b: Measured,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct AlignedState {
    pub target: CascadeTarget,
    pub active: bool,
    pub for_s: f64,
    pub stat: Measured,
    pub enter_at: Option<f64>,
    pub exit_at: Option<f64>,
}

/// The combined state: active only while both the golden ratio state and the octave state
/// are active. It has no statistic of its own; it is the conjunction of two measured states.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct BothState {
    pub active: bool,
    /// Seconds in the current combined condition (active or not).
    pub for_s: f64,
}

/// `states` of a slow frame.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct States {
    pub phi: AlignedState,
    pub octave: AlignedState,
    pub both: BothState,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SiteComparison {
    pub track: u32,
    pub freq_diff: Measured,
    pub balance: Measured,
    /// Retired (review, December 2026): always null, `not_available`. It read low for steady
    /// rhythms and counted shared-reference activity as locking. See `wpli`.
    pub locking_excess: Measured,
    /// Not bound while no validated summary exists: always null, `not_available`.
    #[serde(rename = "match")]
    pub match_: Measured,
    /// Weighted phase lag index between the two sides at the track's frequency, 0..1, over
    /// the epochs of the slow window. Blind to zero-lag coupling, so the shared reference
    /// does not raise it.
    #[serde(default = "Measured::not_available")]
    pub wpli: Measured,
    /// The same index with side B's epochs shifted against side A's by whole epochs (mean
    /// over the shifts): what unrelated rhythms of these spectra give from this many epochs.
    #[serde(default = "Measured::not_available")]
    pub wpli_chance: Measured,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PhiOctave<T> {
    pub phi: T,
    pub octave: T,
}

/// The constant `kind` tag of a slow frame.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum SlowKind {
    #[serde(rename = "slow")]
    Slow,
}

/// The constant `kind` tag of a fast frame.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum FastKind {
    #[serde(rename = "fast")]
    Fast,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SlowFrame {
    pub kind: SlowKind,
    pub schema: u32,
    pub t: f64,
    pub window_s: f64,
    pub quality: Vec<ChannelQuality>,
    pub spectra: Vec<SiteSpectrum>,
    pub tracks: Vec<Track>,
    pub dominant: Option<u32>,
    pub pairs: Vec<PairScore>,
    pub cascades: PhiOctave<Cascade>,
    pub states: States,
    pub hemispheres: Vec<SiteComparison>,
    pub front_back: Vec<SiteComparison>,
    pub mains_hz: Option<u32>,
    pub iaf_hz: Option<f64>,
    pub band_edges: BandMap<[f64; 2]>,
    /// `ENGINE_VERSION` (spec 11).
    #[serde(default)]
    pub engine_version: String,
    /// Identifier of the EEG parameter set in force: 16 hex digits, a hash of every parameter
    /// name and value (`Params::id`). Two sessions with the same id ran the same numbers.
    #[serde(default)]
    pub param_id: String,
    /// Reinforcement beat in force, or absent (spec 16.3).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stimulus: Option<StimulusTag>,
    /// Harmony (spec 8.7): phase lock of alpha-anchored triplets whose clocks sum. Null only
    /// in frames recorded before it existed; the engine always sends it.
    #[serde(default)]
    pub harmony: Option<Harmony>,
}

/// Where a harmony triplet stands (spec 8.7).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HarmonyState {
    /// Not measurable; `why` says why (no confirmed alpha, no usable channel, no watchdog).
    Null,
    /// Measured, with less clean time behind it than the minimum span: no level yet.
    Building,
    /// Measured over the minimum span or more, and not locked. `level` may be above 0.
    NotLocked,
    /// The time-shifted copies are locked too: three steady clocks. Not a lock.
    Steady,
    /// The lock stands above every time-shifted copy and at the entry multiple of chance, and has for the dwell.
    Locked,
    /// It would be locked, but a control triplet is locked about as well: something broadband, not this spacing.
    Broadband,
    /// Locked, and measured to sit at another spacing than golden: `spacing` says which.
    OtherSpacing,
}

/// Which triplet (spec 8.7).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HarmonyKind {
    GoldenLower,
    GoldenMiddle,
    OctaveLower,
    OctaveMiddle,
    Control,
}

/// One band of a harmony triplet.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct HarmonyMember {
    /// The band's clock, Hz: fixed by the alpha frequency. Not a measured peak.
    pub f: f64,
    /// A confirmed track whose integrated frequency sits inside the band, or null.
    pub track: Option<u32>,
    /// That track's integrated frequency; null (`not_confirmed`) without a track.
    pub track_f: Measured,
}

/// One harmony triplet (spec 8.7): three bands whose clocks sum exactly, f1 + f2 = f3.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct HarmonyTriplet {
    pub kind: HarmonyKind,
    /// The ratio of the two upper clocks (f3 / f2): 1.618, 2, or a control ratio.
    pub ratio: f64,
    /// The three clocks, Hz, lowest first; `clocks[0] + clocks[1] == clocks[2]`. Null without alpha.
    pub clocks: Option<[f64; 3]>,
    /// The three bands in the same order; empty without alpha.
    pub members: Vec<HarmonyMember>,
    pub state: HarmonyState,
    /// `ok`, or why the state is null or still building.
    pub why: Reason,
    /// The marked state for sound and picture: entered and left with dwell and hysteresis,
    /// and held through a short loss of measurement. False for a golden row while it is `broadband` or `other_spacing`.
    pub locked: bool,
    /// Session time at which `locked` last became true; null while it is false.
    pub locked_since: Option<f64>,
    /// How far the lock stands above every time-shifted copy, 0..1; 0 at or below them.
    /// Null (`warming_up`) under the minimum clean span.
    pub level: Measured,
    /// Golden rows, while the phase lock holds: the ratio at which the locked part is strongest.
    /// Null (`not_confirmed`) with no lock, (`unresolved`) when it sits outside the range looked
    /// at, (`not_available`) on the other rows.
    #[serde(default = "Measured::not_available")]
    pub spacing: Measured,
    /// Phase-only lock of the biphase over the span, pooled over the channels, 0..1.
    pub lock: Measured,
    /// The largest lock with the top band shifted in time by 2 s or more.
    pub lock_shifted: Measured,
    /// `lock - lock_shifted`. Negative when a shifted copy locks better.
    pub excess: Measured,
    /// The mean lock of the shifted copies: the chance level, by the same procedure.
    pub chance: Measured,
    /// `lock / chance`: the lock in multiples of its chance level. The marked state is judged
    /// on this (entry at 4, exit under 3).
    pub times_chance: Measured,
    /// Share of the shifted copies (with the real pairing counted in) that lock at least as
    /// well as the real pairing. Never under 1 / (1 + number of shifts).
    pub percentile: Measured,
    /// Clean seconds behind the numbers (mean over the channels used), within the last
    /// `harmony_span_s`.
    pub span_s: f64,
    /// The channels pooled.
    pub channels: Vec<String>,
    /// True when the harmonic test (6.6) marks this triplet's member tracks as one waveform.
    pub one_waveform: bool,
}

/// The octave counterparts of the two golden triplets.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct HarmonyOctave {
    pub lower: HarmonyTriplet,
    pub middle: HarmonyTriplet,
}

/// Harmony (spec 8.7).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Harmony {
    /// The alpha frequency the clocks are set from: the integrated frequency of the confirmed
    /// alpha track. Null (`not_confirmed`) without one.
    pub alpha: Measured,
    pub alpha_track: Option<u32>,
    /// Golden triplet with alpha on top: (alpha / phi^2, alpha / phi, alpha).
    pub lower: HarmonyTriplet,
    /// Golden triplet with alpha in the middle: (alpha / phi, alpha, alpha phi).
    pub middle: HarmonyTriplet,
    /// (alpha / 2, alpha / 2, alpha) and (alpha, alpha, 2 alpha).
    pub octave: HarmonyOctave,
    /// Sum triplets with alpha in the middle and the control ratios above it:
    /// (alpha (r - 1), alpha, alpha r) for r = 1.5 and 1.8.
    pub controls: Vec<HarmonyTriplet>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FastTrack {
    pub id: u32,
    pub freq: Measured,
    pub amp_uv: Measured,
    pub height_db: Measured,
    pub phase: Measured,
    pub locked: bool,
    pub delay_s: f64,
    /// 1 - exp(-(amplitude / background RMS amplitude)^2): one minus the probability that
    /// the background alone gives an envelope this large in the tracker's band. Null with
    /// the reading's reason while gated or settling, `weak` without a background level.
    #[serde(default = "Measured::not_available")]
    pub confidence: Measured,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FastFrame {
    pub kind: FastKind,
    pub schema: u32,
    pub t: f64,
    pub tracks: Vec<FastTrack>,
    pub artifact: bool,
    /// Reinforcement beat in force, or absent (spec 16.3).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stimulus: Option<StimulusTag>,
}

/// The constant `kind` tag of a depth frame.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum DepthKind {
    #[serde(rename = "depth")]
    Depth,
}

/// Complexity measures of one channel's latest clean stretch (`depth` module).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ChannelDepth {
    pub name: String,
    pub why: Reason,
    /// Lempel-Ziv complexity, normalised (about 1 for random, near 0 for a pure tone).
    pub lzc: Measured,
    /// Sample entropy at scales 1..=depth_mse_scales.
    pub mse: Vec<Measured>,
    /// Complexity index: sum of `mse` (null unless every scale is measured).
    pub mse_ci: Measured,
    /// Higuchi fractal dimension, 1 (smooth) to 2 (noise).
    pub hfd: Measured,
}

/// Phase-amplitude coupling of one band pair on the temporal signal, with its chance level
/// from circular-shift surrogates through the same code.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CouplingPair {
    pub phase_band: BandName,
    pub amp_band: BandName,
    /// Tort modulation index.
    pub mi: Measured,
    /// Mean modulation index of the surrogates.
    pub chance: Measured,
    /// (mi - chance) / surrogate SD.
    pub z: Measured,
    /// z at or above `depth_pac_z`.
    pub coupled: bool,
}

/// Lagged alpha synchrony of one channel pair.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SyncPair {
    pub a: String,
    pub b: String,
    /// Weighted phase lag index in the alpha band (blind to zero-lag, reference-driven coupling).
    pub wpli: Measured,
}

/// Depth measures, once per `depth_update_s`. See `crate::depth` and
/// `docs/research/frontier-measures.md`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DepthFrame {
    pub kind: DepthKind,
    pub schema: u32,
    pub t: f64,
    /// Length of the stretch the complexity measures use, s.
    pub window_s: f64,
    pub channels: Vec<ChannelDepth>,
    /// Medians over the measured channels.
    pub lzc: Measured,
    pub mse_ci: Measured,
    pub hfd: Measured,
    /// Aperiodic (1/f) exponent of the all-channel site, copied from the slow frame.
    pub aperiodic: Measured,
    /// DFA exponent of the alpha amplitude envelope (long-range temporal correlations).
    pub lrtc: Measured,
    /// Seconds of envelope behind `lrtc` (clean seconds within the last `depth_dfa_span_s`).
    pub lrtc_span_s: f64,
    pub coupling: Vec<CouplingPair>,
    pub sync: Vec<SyncPair>,
    /// Time-averaged Kuramoto order parameter of the alpha phases of all usable channels.
    /// Includes zero-lag coupling from the shared reference, so it reads high on any headset.
    pub kuramoto: Measured,
}

/// The constant `kind` tag of a wave frame.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum WaveKind {
    #[serde(rename = "wave")]
    Wave,
}

/// A gated stretch inside a wave frame: output sample indices `from..to` (`to` exclusive).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GatedRange {
    pub from: u32,
    pub to: u32,
    pub kind: ArtifactKind,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WaveChannel {
    pub name: String,
    /// Microvolts. Empty when the channel is not usable, with the reason in `why`.
    pub uv: Vec<f32>,
    pub why: Reason,
    pub gated: Vec<GatedRange>,
}

/// The display trace (spec 9): the conditioned signal, low-passed and decimated.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WaveFrame {
    pub kind: WaveKind,
    pub schema: u32,
    /// Session time of the last sample in this frame.
    pub t: f64,
    pub rate_hz: f64,
    /// Seconds between `t` and the moment the frame was produced.
    pub delay_s: f64,
    /// Session time at which the frame was produced (`t + delay_s`, exactly the time of the
    /// fast frame of that sample). Not serialized: it only orders frames (`Frame::order_t`).
    #[serde(skip)]
    pub produced_t: f64,
    pub channels: Vec<WaveChannel>,
    /// Best headset pulse channel, band-passed, arbitrary units. Filled by the session glue
    /// from the heart engine; empty when there is no pulse.
    pub pulse: Vec<f32>,
}

/// The constant `kind` tag of a cascade frame.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum CascadeKind {
    #[serde(rename = "cascade")]
    Cascade,
}

/// FlameInMind's left/right readouts from the ear channels (TP9 left, TP10 right).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Hemispheres {
    pub alpha_left_hz: Measured,
    pub alpha_right_hz: Measured,
    /// 1 when both dominant alpha peaks fall within `cascade_sync_tol_hz` (the green lines), else 0.
    pub alpha_sync: Measured,
    /// (left - right) / (left + right) alpha power: positive = left dominant.
    pub alpha_dominance: Measured,
    /// "% of symmetry in spectrum": 100 (1 - half the L1 distance) between the left and right
    /// second-order power spectra.
    pub spectrum_symmetry_pct: Measured,
}

impl Hemispheres {
    pub fn null(why: Reason) -> Self {
        let n = Measured::null(why);
        Hemispheres { alpha_left_hz: n, alpha_right_hz: n, alpha_sync: n, alpha_dominance: n, spectrum_symmetry_pct: n }
    }
}

/// FlameInMind's IN THE FLOW dashboard: back (TP9, TP10) against front (AF7, AF8).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InTheFlow {
    /// Back over front spectrum size (1 to 45 Hz power), dB, and as a 0 to 1 bar.
    pub size_ratio_db: Measured,
    /// Forehead spectrum size (1 to 45 Hz power), dB over 1 uV squared.
    #[serde(default = "Measured::not_available")]
    pub front_db: Measured,
    /// How far the forehead is quieter now than at every moment of the wearer's own first minute,
    /// dB, 0 when it is not: over the last `cascade_quiet_smooth_s`, the forehead under its
    /// lowest and the back over front ratio above its highest. The smaller of the two margins.
    /// Null (`warming_up`) during that minute.
    #[serde(default = "Measured::not_available")]
    pub quiet_db: Measured,
    pub size_bar: Measured,
    pub alpha_hz: Measured,
    pub theta_hz: Measured,
    /// Back-brain cascade bar: the larger of the alpha golden and alpha octave indices.
    pub cascade: Measured,
    /// Mean of the size bar, alpha present, theta present and the cascade bar (ours: FlameInMind
    /// does not publish how its summary bar is made).
    pub summary: Measured,
}

impl InTheFlow {
    pub fn null(why: Reason) -> Self {
        let n = Measured::null(why);
        InTheFlow { size_ratio_db: n, front_db: n, quiet_db: n, size_bar: n, alpha_hz: n, theta_hz: n, cascade: n, summary: n }
    }
}

/// Stage 1: one channel's muscle check over the last `cascade_emg_window_s` of clean data.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct EmgChannel {
    pub name: String,
    /// High-frequency noise ratio: power 30 to 100 Hz over power 1 to 100 Hz.
    pub rho: Measured,
    /// Gamma spectral flatness (geometric over arithmetic mean power), 35 to 100 Hz.
    pub sfm: Measured,
    /// Soft gate, 1 clean to 0 muscle.
    pub gate: Measured,
    /// Contact noise, %: 100 rho. FlameInMind shows each channel green below 10 %
    /// (`cascade_noise_ok_pct`); its own formula is not published, this one is ours.
    pub noise_pct: Measured,
    pub noise_ok: bool,
}

/// Stage 2: a confirmed peak of the fast spectrum.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CascadePeak {
    /// Frequency refined with a parabola through the log power, Hz.
    pub f: f64,
    /// Power over the fitted 1/f background at the peak (a ratio, 1 is the background).
    pub ratio: f64,
}

/// Stage 3: the longest chain of peaks each a fixed ratio above the last, with its chance level
/// from surrogate peak sets run through the same code.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ChainScore {
    /// Cascade index (1 - exp(-lambda (L - 1))) times the amplitude-weighted closeness of the links.
    pub index: Measured,
    /// Peaks in the longest chain (0 or 1: no link).
    pub length: u32,
    /// The chain's frequencies, Hz, low to high.
    pub chain: Vec<f64>,
    /// Mean index of the surrogates.
    pub chance: Measured,
    /// Share of surrogates at or above the index.
    pub p: Measured,
    /// (index - chance) / (1 - chance), floored at 0.
    pub excess: Measured,
}

/// Stage 3: how close the peaks sit to a golden ladder f0 * phi^n.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct LadderScore {
    /// "a" (7.29 Hz), "b" (7.83 Hz) or "iaf" (the live alpha peak).
    pub name: String,
    pub f0: Measured,
    /// Amplitude-weighted mean closeness of the peaks to their nearest step, 0 to 1.
    pub score: Measured,
    pub chance: Measured,
    pub p: Measured,
    pub excess: Measured,
    /// Nearest step of each peak, in the order of `peaks`.
    pub steps: Vec<i32>,
}

/// Stage 3: the log-golden cepstrum at one quefrency.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CepstrumScore {
    /// Cycles per golden step: 1 for golden spacing, log2(phi) = 0.694 for octaves.
    pub q: f64,
    /// Normalised magnitude, 0 to 1.
    pub value: Measured,
    pub chance: Measured,
    pub p: Measured,
    pub excess: Measured,
}

/// Stage 4: hemispheres and front against back.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FlowReadout {
    /// Theta-alpha phase locking, AF7 with AF8 and TP9 with TP10, and their mean.
    pub plv_front: Measured,
    pub plv_back: Measured,
    pub plv_lr: Measured,
    /// Mean locking of time-shifted copies, same code.
    pub plv_chance: Measured,
    /// Weighted phase lag index of the same pairs: blind to the zero-lag coupling the shared
    /// reference gives every Muse channel, so this, not PLV, drives the storm.
    pub wpli_front: Measured,
    pub wpli_back: Measured,
    pub wpli_lr: Measured,
    pub wpli_chance: Measured,
    /// 1 - |L - R| / (L + R) of theta-alpha power.
    pub balance: Measured,
    /// ln(wPLI back x theta-alpha share back / high beta share front).
    pub flow: Measured,
    /// High beta share of 1 to 45 Hz power on the frontal channels.
    pub beta_front: Measured,
}

/// Stage 5: coupling between two neighbouring octave tiers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PacTier {
    pub f_lo: f64,
    pub f_hi: f64,
    /// Debiased direct coupling, normalised by the mean upper amplitude.
    pub dpac: Measured,
    pub chance: Measured,
    pub p: Measured,
    /// 1:2 phase-phase locking, with its chance level from time shifts.
    pub ppl: Measured,
    pub ppl_chance: Measured,
    pub ppl_p: Measured,
}

/// The five drive values for the storm and the sound.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Uniforms {
    pub eye_coherence: Measured,
    pub octave_intensity: Measured,
    pub wind_shear: Measured,
    pub surface_drag: Measured,
    pub thermal_floor: Measured,
}

impl Uniforms {
    pub fn null(why: Reason) -> Self {
        let m = Measured::null(why);
        Uniforms { eye_coherence: m, octave_intensity: m, wind_shear: m, surface_drag: m, thermal_floor: m }
    }
}

/// The five-stage cascade pipeline (`crate::cascade`), `cascade_rate_hz` times a second.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CascadeFrame {
    pub kind: CascadeKind,
    pub schema: u32,
    pub t: f64,
    /// Session time of the newest sample behind the frame (`cascade_blink_pre_s` earlier).
    pub data_t: f64,
    /// `ok`, or why the stages are null (warming up, artifact while the blink gate holds).
    pub why: Reason,
    pub blink: bool,
    pub emg: Vec<EmgChannel>,
    /// Lowest gate of the usable channels.
    pub emg_gate: Measured,
    /// 1/f fit: log10 power = offset - exponent log10 f.
    pub aperiodic_exponent: Measured,
    pub aperiodic_offset: Measured,
    /// Knee frequency of the Lorentzian background (`cascade_aperiodic` = "knee"); null for the line.
    pub aperiodic_knee_hz: Measured,
    /// Weighted RMS of the background points about the fit, dB.
    pub aperiodic_rms_db: Measured,
    pub peaks: Vec<CascadePeak>,
    pub iaf: Measured,
    /// Longest golden and octave chains anywhere among the peaks (ours).
    pub golden: ChainScore,
    pub octave: ChainScore,
    /// FlameInMind's "Alpha Phi Ratios" and "Alpha Octave Ratios": harmonics in series stepping
    /// from your alpha peak, with chance (alpha kept, other peaks placed at random). These drive
    /// the eye and the octave uniforms.
    pub alpha_golden: ChainScore,
    pub alpha_octave: ChainScore,
    pub ladders: Vec<LadderScore>,
    pub cepstrum_golden: CepstrumScore,
    pub cepstrum_octave: CepstrumScore,
    /// The 2nd-order spectrum as FlameInMind shows it: the strongest additive spacing among the
    /// peaks. `q` here is that spacing in Hz; `value` the normalised height of the primary peak.
    pub cepstrum_primary: CepstrumScore,
    pub flow: FlowReadout,
    pub hemispheres: Hemispheres,
    pub in_the_flow: InTheFlow,
    pub pac: Vec<PacTier>,
    /// Weighted geometric mean of the tiers' coupling above chance, times the muscle gate.
    pub octave_cascade: Measured,
    /// The five values before smoothing.
    pub raw: Uniforms,
    /// The five values after one-pole smoothing with their declared time constants.
    pub uniforms: Uniforms,
}

/// A frame from this engine. Serializes untagged: each variant carries its own `kind`.
/// (Heart frames come from hb-heart; a wrapper there or in the wasm crate can add them.)
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Frame {
    Slow(Box<SlowFrame>),
    Fast(FastFrame),
    Depth(Box<DepthFrame>),
    Wave(WaveFrame),
    Cascade(Box<CascadeFrame>),
}

impl Frame {
    pub fn t(&self) -> f64 {
        match self {
            Frame::Slow(s) => s.t,
            Frame::Fast(f) => f.t,
            Frame::Depth(d) => d.t,
            Frame::Wave(w) => w.t,
            Frame::Cascade(c) => c.t,
        }
    }

    /// The session time at which the frame was produced. Equal to `t` except for a wave
    /// frame, whose `t` is the time of its last sample, `wave_hold_s` earlier. Frames leave
    /// the engine in this order, whatever the size of the pushes.
    pub fn order_t(&self) -> f64 {
        match self {
            Frame::Wave(w) => w.produced_t,
            f => f.t(),
        }
    }
}

// ---------------------------------------------------------------------------
// Engine input
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct EegStream {
    pub channels: Vec<String>,
    pub rate_hz: f64,
    #[serde(default)]
    pub bits: u32,
    #[serde(default)]
    pub model: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PpgStream {
    pub channels: Vec<String>,
    pub rate_hz: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MotionStream {
    pub rate_hz: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ChestStrap {
    pub name: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct StreamDescription {
    #[serde(default)]
    pub eeg: Option<EegStream>,
    #[serde(default)]
    pub ppg: Option<PpgStream>,
    #[serde(default)]
    pub motion: Option<MotionStream>,
    #[serde(default)]
    pub chest_strap: Option<ChestStrap>,
}

/// A parameter value as it appears in `EngineConfig.params` and `params()`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ParamValue {
    Bool(bool),
    Num(f64),
    Str(String),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct EngineConfig {
    pub streams: StreamDescription,
    #[serde(default)]
    pub params: Option<BTreeMap<String, ParamValue>>,
    pub seed: u64,
    #[serde(default)]
    pub mains_hz: Option<u32>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MarkerType {
    BlockStart,
    BlockEnd,
    Technique,
    Instruction,
    Report,
    BaselineStart,
    BaselineEnd,
    AnchorPlay,
    Note,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Marker {
    pub t: f64,
    #[serde(rename = "type")]
    pub kind: MarkerType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<serde_json::Map<String, serde_json::Value>>,
}
