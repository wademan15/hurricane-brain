//! The engine: ingest, conditioning, quality, gating, and the slow and fast paths.

use crate::compare::{self, Analytic};
use crate::dsp::biquad::Biquad;
use crate::dsp::fft::{Fft, C};
use crate::harmonic;
use crate::harmony;
use crate::fast::{DemodTracker, FastParams, TrackTarget, Tracker};
use crate::m;
use crate::params::Params;
use crate::prng::Rng;
use crate::ratios::{self, Baselines, NullDist, ScoreCtx, ScoreTrack, StateMachine};
use crate::spectral::{self, analyse_site, BgFit, Member, Multitaper, Peak, SiteAnalysis, SiteSpec};
use crate::tracks::{join_dist_at, Obs, TrackInt};
use crate::types::*;
use std::collections::{BTreeMap, BTreeSet, VecDeque};

/// Engine version, recorded with every session (spec 11).
pub const ENGINE_VERSION: &str = concat!("hb-engine/", env!("CARGO_PKG_VERSION"));

/// Per-sample flag bits.
pub(crate) mod flag {
    pub const REPAIRED: u16 = 1;
    pub const INVALID: u16 = 2;
    pub const SETTLE: u16 = 4;
    pub const WARMUP: u16 = 8;
    pub const BLINK: u16 = 16;
    pub const EYE: u16 = 32;
    pub const MUSCLE: u16 = 64;
    pub const MOTION: u16 = 128;
    pub const POP: u16 = 256;
    pub const BADQ: u16 = 512;
    pub const GATED: u16 = INVALID | SETTLE | WARMUP | BLINK | EYE | MUSCLE | MOTION | POP | BADQ;
}

#[derive(Debug, Clone, PartialEq)]
pub enum EngineError {
    NoEeg,
    BadStream(String),
    BadParams(String),
    BadStimulus(String),
}

impl core::fmt::Display for EngineError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            EngineError::NoEeg => write!(f, "no EEG stream described"),
            EngineError::BadStream(s) => write!(f, "bad stream description: {s}"),
            EngineError::BadParams(s) => write!(f, "bad parameters: {s}"),
            EngineError::BadStimulus(s) => write!(f, "bad stimulus record: {s}"),
        }
    }
}

impl std::error::Error for EngineError {}

/// Fixed-capacity ring indexed by absolute sample index.
#[derive(Clone, Debug)]
struct Ring<T> {
    buf: Vec<T>,
    start: u64,
    end: u64,
}

impl<T: Copy + Default> Ring<T> {
    fn new(cap: usize) -> Self {
        Ring { buf: vec![T::default(); cap], start: 0, end: 0 }
    }
    fn reset_at(&mut self, idx: u64) {
        self.start = idx;
        self.end = idx;
    }
    fn cap(&self) -> u64 {
        self.buf.len() as u64
    }
    fn push(&mut self, v: T) {
        let c = self.cap();
        self.buf[(self.end % c) as usize] = v;
        self.end += 1;
        if self.end - self.start > c {
            self.start = self.end - c;
        }
    }
    fn contains(&self, idx: u64) -> bool {
        idx >= self.start && idx < self.end
    }
    fn get(&self, idx: u64) -> T {
        debug_assert!(self.contains(idx));
        self.buf[(idx % self.cap()) as usize]
    }
    fn get_mut(&mut self, idx: u64) -> &mut T {
        let c = self.cap();
        &mut self.buf[(idx % c) as usize]
    }
}

/// The harmonic test of one track at one multiple (spec 6.6): is the signal at n times the
/// track's frequency its own harmonic? The test reads the band at n times the lower rhythm,
/// so it belongs to the lower track and the multiple, not to whichever upper track happens to
/// be confirmed in that band: a harmonic that fades and comes back as a new track keeps the
/// test's data and its decision.
#[derive(Clone, Debug)]
struct HarmonicMark {
    n: u32,
    /// The upper tracks seen in the band, with when each was last seen there. A harmonic that
    /// fades and returns as a new track leaves the old one behind for a while; both are it.
    his: BTreeMap<u32, f64>,
    /// Marked: the upper track is a harmonic of the lower. Kept out of scoring.
    marked: bool,
    /// Decided: the test has had enough data to say. Until then the pair is pending and kept
    /// out of scoring; once decided and not marked it is scored.
    decided: bool,
    /// When the upper track was last inside the harmonic's band.
    seen_t: f64,
    /// The channel the test reads, and the clock (n times the lower frequency at the first
    /// test), both fixed for the slots in `slots`.
    chan: usize,
    f_clock: f64,
    slots: VecDeque<harmonic::Slot>,
    /// The statistic at the last update, for the frame.
    last: Option<harmonic::Comove>,
}

/// One harmony triplet's running data (spec 8.7): clean slots per temporal channel, the
/// statistic at the last refresh and the marked state.
#[derive(Clone, Debug, Default)]
struct HarmonyTri {
    slots: [VecDeque<harmony::Slot>; 2],
    stat: Option<harmony::Stat>,
    sm: StateMachine,
    dirty: bool,
    /// Golden rows only: a locked control locks about as well (with hysteresis).
    broadband: bool,
    /// Golden rows only: the slots' products along the family of spacings, and the spacing the
    /// locked part was strongest at when last refreshed.
    places: [VecDeque<harmony::PlaceSlot>; 2],
    spacing: Option<f64>,
    /// Golden rows only: locked, at a spacing that is not golden.
    elsewhere: bool,
}

/// Harmony's running data: where the clocks were set, and the triplets in the fixed order
/// golden lower, golden middle, octave lower, octave middle, then the controls.
#[derive(Clone, Debug, Default)]
struct HarmonyRun {
    alpha_ref: Option<f64>,
    tri: Vec<HarmonyTri>,
}

/// A harmony triplet's definition: kind, the ratio of its two upper clocks, and its lower
/// two clocks as multiples of alpha. The top clock is their sum.
#[derive(Clone, Copy, Debug)]
struct HarmonyDef {
    kind: HarmonyKind,
    ratio: f64,
    parents: [f64; 2],
}

/// A spacing `rho` (free lower rhythm over alpha) as the ratio of the row's two upper rhythms.
fn harmony_ratio(kind: HarmonyKind, rho: Option<f64>) -> Option<f64> {
    rho.map(|r| if kind == HarmonyKind::GoldenLower { 1.0 / r } else { 1.0 + r })
}

/// The spacings a golden row's lock is looked for at: the free lower rhythm as a share of alpha,
/// evenly each side of golden, never low enough for the two parents of the lower row to swap.
fn harmony_place_grid(p: &Params) -> Vec<f64> {
    let gold = (m::sqrt(5.0) - 1.0) / 2.0;
    let n = m::round(p.harmony_place_half / p.harmony_place_step.max(1e-6)) as i64;
    (-n..=n).map(|k| gold + k as f64 * p.harmony_place_step).filter(|r| *r > 0.0 && *r < 1.0).collect()
}

fn harmony_defs(p: &Params) -> Vec<HarmonyDef> {
    let phi = (1.0 + m::sqrt(5.0)) / 2.0;
    let mut v = vec![
        HarmonyDef { kind: HarmonyKind::GoldenLower, ratio: phi, parents: [1.0 / (phi * phi), 1.0 / phi] },
        HarmonyDef { kind: HarmonyKind::GoldenMiddle, ratio: phi, parents: [1.0 / phi, 1.0] },
        HarmonyDef { kind: HarmonyKind::OctaveLower, ratio: 2.0, parents: [0.5, 0.5] },
        HarmonyDef { kind: HarmonyKind::OctaveMiddle, ratio: 2.0, parents: [1.0, 1.0] },
    ];
    for r in [p.control_ratio_a, p.control_ratio_b] {
        v.push(HarmonyDef { kind: HarmonyKind::Control, ratio: r, parents: [r - 1.0, 1.0] });
    }
    v
}

/// Track merge and split events (spec 6.5 says they are recorded; the frame schema has no
/// field for them yet, see NOTES.md).
#[derive(Clone, Debug, PartialEq)]
pub enum TrackEvent {
    Born { t: f64, id: u32 },
    Merged { t: f64, kept: u32, removed: u32 },
    Split { t: f64, from: u32, new: u32 },
    Ended { t: f64, id: u32 },
    /// A rhythm came back at the place of a track that ended less than `track_resume_s` ago;
    /// the track continues under its old id.
    Resumed { t: f64, id: u32 },
}

/// Counters for testing and the lab comparison. Not part of the frame contract.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Diagnostics {
    pub slow_updates: u64,
    /// Slow updates in which at least one site was analysed.
    pub windows_analysed: u64,
    /// Slow updates in which any site had a peak passing the height and width tests.
    pub windows_with_passing_peak: u64,
    pub site_windows: u64,
    pub site_windows_with_passing_peak: u64,
    pub chance_refreshes: u64,
    pub chance_b_refreshes: u64,
    pub overlap_samples_dropped: u64,
    pub repaired_samples: u64,
    pub invalid_samples: u64,
    pub events: Vec<TrackEvent>,
}

#[derive(Clone, Debug)]
struct SiteDef {
    name: String,
    members: Vec<usize>,
    composite: bool,
}

struct Chan {
    name: String,
    hp: Biquad,
    notch: Option<Biquad>,
    /// The headset's own electronic lines (`device_lines_hz`).
    lines: Vec<Biquad>,
    /// 4th-order Butterworth low-pass at `lowpass_hz` (two sections), when below Nyquist.
    lp100: Vec<Biquad>,
    steplp: Biquad,
    raw: Ring<f32>,
    rawhp: Ring<f32>,
    x: Ring<f32>,
    lp: Ring<f32>,
    d: Ring<f32>,
    flags: Ring<u16>,
    last_raw: Option<f32>,
    primed: bool,
    settle_until: u64,
    pending: Vec<(u64, u64, u16)>,
    valid_seen: u64,
    step_ref: Vec<f64>,
    step_scale: Option<f64>,
    musc_ref_vals: Vec<f64>,
    musc_ref: Option<f64>,
    recent_step: VecDeque<(f64, f64)>,
    recent_musc: VecDeque<(f64, f64)>,
    usable: bool,
    q_why: Reason,
    pass_s: f64,
    mains_uv: Option<f64>,
    sd_uv: Option<f64>,
    railed: Option<f64>,
    emg_db: Option<f64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    Valid,
    Repaired,
    Invalid,
}

/// Per-channel view of the current slow window.
struct ChanWin {
    clean_fraction: f64,
    artifacts: Vec<ArtifactKind>,
    why: Reason,
    member: Option<Member>,
}

#[derive(Default)]
struct MotionState {
    acc_lp: Option<[f64; 3]>,
    first_t: Option<f64>,
    gyro_ref_vals: Vec<f64>,
    gyro_ref: Option<f64>,
    last_t: Option<f64>,
}

/// The display trace (wave frames, spec 9): a linear-phase low-pass and decimation of the
/// conditioned signal, emitted a fixed time behind the newest sample.
struct Wave {
    /// Hamming-windowed sinc, `2 * half + 1` taps, unit gain at 0 Hz.
    taps: Vec<f64>,
    half: usize,
    decim: usize,
    /// Input samples per frame.
    frame_in: usize,
    /// Input samples between the newest sample and the end of the frame being emitted.
    behind: usize,
}

impl Wave {
    fn new(rate: f64, p: &Params) -> Option<Wave> {
        if !p.wave_enabled {
            return None;
        }
        let decim = m::round(rate / p.wave_rate_hz) as usize;
        let frame_in = m::round(rate / p.wave_frames_per_s) as usize;
        // The trace exists only where the stream's rate is a whole multiple of both rates.
        if decim == 0
            || frame_in == 0
            || (decim as f64 * p.wave_rate_hz - rate).abs() > 1e-6
            || (frame_in as f64 * p.wave_frames_per_s - rate).abs() > 1e-6
            || frame_in % decim != 0
        {
            return None;
        }
        let half = (m::round(p.wave_fir_half_s * rate) as usize).max(1);
        let fc = p.wave_lowpass_hz / rate;
        let n = 2 * half + 1;
        let mut taps: Vec<f64> = (0..n)
            .map(|k| {
                let x = k as f64 - half as f64;
                let sinc = if x == 0.0 { 2.0 * fc } else { m::sin(m::TAU * fc * x) / (m::PI * x) };
                sinc * (0.54 - 0.46 * m::cos(m::TAU * k as f64 / (n - 1) as f64))
            })
            .collect();
        let sum: f64 = taps.iter().sum();
        for t in taps.iter_mut() {
            *t /= sum;
        }
        let behind = (m::round(p.wave_hold_s * rate) as usize).max(half);
        Some(Wave { taps, half, decim, frame_in, behind })
    }
}

#[derive(Default)]
struct ChanceCache {
    sig: Vec<u32>,
    /// The update at which the scored set last changed: chance A's surrogate placements are
    /// drawn from this, so they stay the same until the set changes (spec 8.5).
    set_at: u64,
    at_update: u64,
    valid: bool,
    a: Option<[NullDist; 2]>,
    thr_a: [Option<f64>; 2],
    b: Option<[NullDist; 2]>,
    thr_b: [Option<f64>; 2],
    /// Smallest p-value chance B may report from the histories it was built on.
    b_p_floor: f64,
}

/// The second look for a golden cascade (spec 8.8).
#[derive(Default)]
struct SecondLook {
    /// Eigenspectra of the temporal channels, one entry per look: (update, one per channel).
    windows: VecDeque<(u64, Vec<Member>)>,
    /// The peaks of the latest look and the ids they carry: (id, first seen, peak).
    peaks: Vec<(u32, f64, Peak)>,
    /// The golden cascade of the latest look, when it holds one that beats chance.
    found: Option<LookCascade>,
}

struct LookCascade {
    scored: Vec<ScoreTrack>,
    cascade: ratios::CascadeResult,
    stat: Result<f64, Reason>,
    dist: NullDist,
    threshold: Option<f64>,
}

/// The signal engine. Feed it samples; drain frames.
pub struct Engine {
    p: Params,
    rate: f64,
    nch: usize,
    chans: Vec<Chan>,
    sites: Vec<SiteDef>,
    temporal_site: Option<usize>,
    frontal_site: Option<usize>,
    frontal: Vec<usize>,
    tp9: Option<usize>,
    tp10: Option<usize>,
    seed: u64,
    first_idx: Option<u64>,
    next_idx: u64,
    wlen: usize,
    quantum: usize,
    fast_block: usize,
    qlen: usize,
    min_len: usize,
    step_lag: usize,
    pad: u64,
    mt: Multitaper,
    /// Squared magnitude of the conditioning filters on the spectral grid.
    response: Vec<f64>,
    mains: Option<u32>,
    mains_fixed: bool,
    mains_next_check: u64,
    hann128: Vec<f64>,
    hann_q: Vec<f64>,
    fft128: Fft,
    fft_q: Option<Fft>,
    fft_mains: Option<(Fft, Vec<f64>)>,
    motion: MotionState,
    update_count: u64,
    nonoverlap: u64,
    persist: Vec<VecDeque<(u64, Vec<Peak>)>>,
    tracks: Vec<TrackInt>,
    /// Tracks that ended within the last `track_resume_s`. Not output. If the rhythm comes
    /// back at the same place the track continues under its id (spec 6.5).
    dormant: Vec<TrackInt>,
    next_track_id: u32,
    /// Harmonic tests by (lower track id, multiple).
    harmonics: BTreeMap<(u32, u32), HarmonicMark>,
    harmony: HarmonyRun,
    site_bg: Vec<Option<BgFit>>,
    baselines: Baselines,
    baseline_start: Option<f64>,
    chance: ChanceCache,
    second: SecondLook,
    states: [StateMachine; 2],
    /// The combined state (both targets active) and when it last changed.
    both: (bool, Option<f64>),
    /// Samples known to be missing and not yet repaired or voided, and whether the run they
    /// belong to is already too long to repair.
    pending_missing: u64,
    unrepairable: bool,
    held_since: [Vec<Option<f64>>; 2],
    trackers: BTreeMap<u32, (usize, Box<dyn Tracker>)>,
    fast_block_gated: bool,
    analytic: Analytic,
    iaf: Option<f64>,
    markers: VecDeque<Marker>,
    marker_log: Vec<Marker>,
    /// Reinforcement beat (spec 16.3): records not yet reached, every record ever accepted,
    /// the record in force, and when a beat last played with which method and rate.
    stim_queue: VecDeque<StimulusRecord>,
    stim_log: Vec<StimulusRecord>,
    stim_now: Option<StimulusRecord>,
    stim_last_on: Option<(f64, StimulusMethod, f64)>,
    /// The tag of the slow frame being built.
    stim_slow: Option<StimulusTag>,
    /// True while the integrated statistics may still hold beat-on data: no state may start.
    stim_entry_block: bool,
    out: Vec<Frame>,
    diag: Diagnostics,
    /// Alpha amplitude of the temporal signal, one entry per depth update (None: not clean).
    depth_env: VecDeque<Option<f64>>,
    depth_part: DepthPart,
    wave: Option<Wave>,
    /// Each site's reason in the current slow update (`ok` when it has a spectrum).
    site_why: Vec<Reason>,
    param_id: String,
    /// The five-stage cascade pipeline (fast 2 s branch), when enabled.
    cascade: Option<crate::cascade::Cascade>,
}

/// Parts of the depth frame computed so far in the current interval.
#[derive(Default)]
struct DepthPart {
    channels: Option<Vec<ChannelDepth>>,
    coupling: Option<Vec<CouplingPair>>,
    sync: Option<(Vec<SyncPair>, Measured)>,
}

fn hann(n: usize) -> Vec<f64> {
    (0..n).map(|i| 0.5 - 0.5 * m::cos(m::TAU * i as f64 / n as f64)).collect()
}

impl Engine {
    pub fn new(cfg: EngineConfig) -> Result<Engine, EngineError> {
        let eeg = cfg.streams.eeg.clone().ok_or(EngineError::NoEeg)?;
        let p = Params::from_overrides(cfg.params.as_ref()).map_err(EngineError::BadParams)?;
        let rate = eeg.rate_hz;
        if !(rate >= 100.0 && rate <= 4096.0) {
            return Err(EngineError::BadStream(format!("EEG rate {rate} Hz is outside 100 to 4096")));
        }
        let nch = eeg.channels.len();
        if nch == 0 {
            return Err(EngineError::BadStream("no EEG channels".into()));
        }
        let quantum = (m::round(p.slow_update_s * rate) as usize).max(1);
        let fast_block = (m::round(rate / p.fast_per_s) as usize).max(1);
        if quantum % fast_block != 0 {
            return Err(EngineError::BadParams("slow update must be a whole number of fast frames".into()));
        }
        let wlen = ((m::round(p.slow_window_s * rate) as usize) / quantum).max(1) * quantum;
        let min_len = (m::ceil(p.min_clean_stretch_s * rate) as usize).div_ceil(quantum).max(1) * quantum;
        let nyq = rate / 2.0;
        let store_hi = (p.spectrum_out_hi_hz.max(p.peak_search_hi_hz + 8.0)).min(nyq - 1.0);
        let mt = Multitaper::new(rate, wlen, min_len.min(wlen), quantum, p.mt_half_bandwidth_hz, p.spectrum_grid_hz, store_hi);
        let cap = wlen + 4 * (rate as usize) + 512;
        let q = core::f64::consts::FRAC_1_SQRT_2;
        let mains = match cfg.mains_hz {
            Some(50) => Some(50),
            Some(60) => Some(60),
            Some(o) => return Err(EngineError::BadStream(format!("mains_hz must be 50 or 60, got {o}"))),
            None => None,
        };
        let chans: Vec<Chan> = eeg
            .channels
            .iter()
            .map(|name| Chan {
                name: name.clone(),
                hp: Biquad::highpass(rate, p.highpass_hz, q),
                notch: mains.filter(|f| (*f as f64) < nyq).map(|f| Biquad::notch(rate, f as f64, p.notch_q)),
                lines: p.device_line_notches(rate),
                lp100: if p.lowpass_hz > 0.0 && p.lowpass_hz < nyq * 0.95 {
                    [0.541_196_100_146_197, 1.306_562_964_876_376_6].iter().map(|qq| Biquad::lowpass(rate, p.lowpass_hz, *qq)).collect()
                } else {
                    vec![]
                },
                steplp: Biquad::lowpass(rate, p.step_lowpass_hz, q),
                raw: Ring::new(cap),
                rawhp: Ring::new(cap),
                x: Ring::new(cap),
                lp: Ring::new(cap),
                d: Ring::new(cap),
                flags: Ring::new(cap),
                last_raw: None,
                primed: false,
                settle_until: 0,
                pending: Vec::new(),
                valid_seen: 0,
                step_ref: Vec::new(),
                step_scale: None,
                musc_ref_vals: Vec::new(),
                musc_ref: None,
                recent_step: VecDeque::new(),
                recent_musc: VecDeque::new(),
                usable: false,
                q_why: Reason::WarmingUp,
                pass_s: 0.0,
                mains_uv: None,
                sd_uv: None,
                railed: None,
                emg_db: None,
            })
            .collect();
        let up = |s: &str| s.to_ascii_uppercase();
        let temporal: Vec<usize> = (0..nch).filter(|&i| up(&eeg.channels[i]).starts_with("TP")).collect();
        let frontal: Vec<usize> = (0..nch).filter(|&i| {
            let u = up(&eeg.channels[i]);
            u.starts_with("AF") || u.starts_with("FP")
        }).collect();
        let mut sites: Vec<SiteDef> = (0..nch).map(|i| SiteDef { name: eeg.channels[i].clone(), members: vec![i], composite: false }).collect();
        let mut temporal_site = None;
        let mut frontal_site = None;
        if !temporal.is_empty() {
            temporal_site = Some(sites.len());
            sites.push(SiteDef { name: "temporal".into(), members: temporal.clone(), composite: true });
        }
        if !frontal.is_empty() {
            frontal_site = Some(sites.len());
            sites.push(SiteDef { name: "frontal".into(), members: frontal.clone(), composite: true });
        }
        sites.push(SiteDef { name: "all".into(), members: (0..nch).collect(), composite: true });
        let nsites = sites.len();
        let find = |n: &str| eeg.channels.iter().position(|c| c.eq_ignore_ascii_case(n));
        let qlen = m::round(rate) as usize;
        let fft_q = if qlen.is_power_of_two() { Some(Fft::new(qlen)) } else { None };
        let mains_len = crate::dsp::fft::next_pow2((m::round(p.mains_detect_s * rate) as usize).max(256));
        let nonoverlap = ((wlen / quantum) as u64).max(1);
        let pad = m::round(p.artifact_pad_s * rate) as u64;
        let step_lag = (m::round(p.step_lag_s * rate) as usize).max(1);
        let mut e = Engine {
            rate,
            nch,
            chans,
            sites,
            temporal_site,
            frontal_site,
            frontal,
            tp9: find("TP9"),
            tp10: find("TP10"),
            seed: cfg.seed,
            first_idx: None,
            next_idx: 0,
            wlen,
            quantum,
            fast_block,
            qlen,
            min_len,
            step_lag,
            pad,
            response: Vec::new(),
            mt,
            mains,
            mains_fixed: mains.is_some(),
            mains_next_check: 0,
            hann128: hann(128),
            hann_q: hann(qlen),
            fft128: Fft::new(128),
            fft_q,
            fft_mains: Some((Fft::new(mains_len), hann(mains_len))),
            motion: MotionState::default(),
            update_count: 0,
            nonoverlap,
            second: SecondLook::default(),
            persist: vec![VecDeque::new(); nsites],
            tracks: Vec::new(),
            dormant: Vec::new(),
            next_track_id: 1,
            harmonics: BTreeMap::new(),
            harmony: HarmonyRun::default(),
            site_bg: vec![None; nsites],
            baselines: Baselines::new(),
            baseline_start: None,
            chance: ChanceCache::default(),
            states: [StateMachine::default(), StateMachine::default()],
            both: (false, None),
            pending_missing: 0,
            unrepairable: false,
            held_since: [Vec::new(), Vec::new()],
            trackers: BTreeMap::new(),
            fast_block_gated: false,
            analytic: Analytic::default(),
            iaf: None,
            markers: VecDeque::new(),
            marker_log: Vec::new(),
            stim_queue: VecDeque::new(),
            stim_log: Vec::new(),
            stim_now: None,
            stim_last_on: None,
            stim_slow: None,
            stim_entry_block: false,
            out: Vec::new(),
            diag: Diagnostics::default(),
            depth_env: VecDeque::new(),
            depth_part: DepthPart::default(),
            wave: Wave::new(rate, &p),
            site_why: vec![Reason::WarmingUp; nsites],
            param_id: p.id(),
            cascade: if p.cascade_enabled {
                Some(crate::cascade::Cascade::new(&eeg.channels, rate, &p, mains.map(|f| f as f64), cfg.seed))
            } else {
                None
            },
            p,
        };
        e.update_response();
        Ok(e)
    }

    /// The high-pass filter's power response on the spectral grid, for the background model.
    /// (The notch is left out: its zone is excluded from the fit and the peak search, and
    /// dividing by it would only blow up the flattened display at the mains line. The notches on
    /// the headset's own lines are left out too: they are far narrower than the spectrum's own
    /// smoothing, and dividing by them would put the lines back.)
    fn update_response(&mut self) {
        let ch = &self.chans[0];
        self.response = (0..self.mt.nstore)
            .map(|i| {
                let w = m::TAU * i as f64 * self.mt.df / self.rate;
                ch.hp.power_response(w) * ch.lp100.iter().map(|f| f.power_response(w)).product::<f64>()
            })
            .collect();
    }

    pub fn version(&self) -> &'static str {
        ENGINE_VERSION
    }

    /// Every parameter in force, by name (spec 14), for recording with the session.
    pub fn params(&self) -> BTreeMap<String, ParamValue> {
        self.p.to_map()
    }

    pub fn param_struct(&self) -> &Params {
        &self.p
    }

    pub fn diagnostics(&self) -> &Diagnostics {
        &self.diag
    }

    pub fn markers(&self) -> &[Marker] {
        &self.marker_log
    }

    /// Set or clear the individual alpha frequency (band edges scale to it).
    pub fn set_iaf(&mut self, hz: Option<f64>) {
        self.iaf = hz.filter(|h| h.is_finite() && *h > 2.5 && *h < 25.0);
        let iaf = self.iaf;
        if let Some(c) = self.cascade.as_mut() {
            c.set_profile_iaf(iaf);
        }
    }

    /// A session begins at `t0`: the quiet forehead reading takes its reference minute from there.
    pub fn begin_rest(&mut self, t0: f64) {
        if let Some(c) = self.cascade.as_mut() {
            c.begin_rest(t0);
        }
    }

    pub fn push_marker(&mut self, mk: Marker) {
        self.marker_log.push(mk.clone());
        self.markers.push_back(mk);
    }

    /// Report a change of the reinforcement beat (spec 16.3). Records must arrive in time
    /// order and before the samples of their time are pushed. A record with a rate outside
    /// 0 to `reinforce_max_rate_hz`, a depth outside 0 to 1 or a time before the last
    /// record's is refused and changes nothing.
    pub fn push_stimulus(&mut self, rec: StimulusRecord) -> Result<(), EngineError> {
        let bad = |s: &str| Err(EngineError::BadStimulus(s.to_string()));
        if !(rec.t.is_finite() && rec.t >= 0.0) {
            return bad("time");
        }
        if !(rec.depth.is_finite() && (0.0..=1.0).contains(&rec.depth)) {
            return bad("depth outside 0 to 1");
        }
        if !(rec.rate_hz.is_finite() && rec.rate_hz > 0.0 && rec.rate_hz <= self.p.reinforce_max_rate_hz) {
            return bad("rate outside the allowed range");
        }
        if self.stim_log.last().is_some_and(|l| rec.t < l.t) {
            return bad("out of time order");
        }
        self.stim_log.push(rec.clone());
        self.stim_queue.push_back(rec);
        Ok(())
    }

    /// Every stimulus record accepted so far, in order (stored with the session).
    pub fn stimulus_log(&self) -> &[StimulusRecord] {
        &self.stim_log
    }

    /// Take in the records due by `t` and return the tag for a frame at `t` that stays
    /// tagged `tail_s` after the beat stops.
    fn stimulus_tag(&mut self, t: f64, tail_s: f64) -> Option<StimulusTag> {
        while self.stim_queue.front().is_some_and(|r| r.t <= t) {
            let r = self.stim_queue.pop_front().unwrap();
            // The beat played up to this record's time if one was in force.
            if let Some(prev) = &self.stim_now {
                self.stim_last_on = Some((r.t, prev.method, prev.rate_hz));
            }
            self.stim_now = if r.depth > 0.0 { Some(r) } else { None };
        }
        if let Some(r) = &self.stim_now {
            self.stim_last_on = Some((t, r.method, r.rate_hz));
            return Some(StimulusTag { method: r.method, rate_hz: r.rate_hz, depth: r.depth, tail: false });
        }
        match self.stim_last_on {
            Some((t_on, method, rate_hz)) if t - t_on < tail_s => Some(StimulusTag { method, rate_hz, depth: 0.0, tail: true }),
            _ => None,
        }
    }

    /// All frames produced since the last call, in the order they were produced
    /// (`Frame::order_t`). That is time order, except that a wave frame carries the time of
    /// its last sample, `wave_hold_s` behind the frames produced with it.
    pub fn drain(&mut self) -> Vec<Frame> {
        std::mem::take(&mut self.out)
    }

    /// The parameter set identifier written into every slow frame.
    pub fn param_id(&self) -> &str {
        &self.param_id
    }

    // -----------------------------------------------------------------------------
    // Input
    // -----------------------------------------------------------------------------

    /// EEG samples interleaved by channel, microvolts. `first_index` is the session-clock
    /// index of the first sample; a jump past the expected next index is a gap.
    pub fn push_eeg(&mut self, first_index: u64, samples: &[f32]) {
        let nch = self.nch;
        let nframes = samples.len() / nch;
        if nframes == 0 {
            return;
        }
        let mut start = 0usize;
        match self.first_idx {
            None => {
                self.first_idx = Some(first_index);
                self.next_idx = first_index;
                self.mains_next_check = first_index;
                for ch in self.chans.iter_mut() {
                    ch.raw.reset_at(first_index);
                    ch.rawhp.reset_at(first_index);
                    ch.x.reset_at(first_index);
                    ch.lp.reset_at(first_index);
                    ch.d.reset_at(first_index);
                    ch.flags.reset_at(first_index);
                }
            }
            Some(_) => {
                let next = self.next_idx;
                if first_index < next {
                    let skip = (next - first_index) as usize;
                    if skip >= nframes {
                        self.diag.overlap_samples_dropped += nframes as u64;
                        return;
                    }
                    self.diag.overlap_samples_dropped += skip as u64;
                    start = skip;
                } else if first_index > next {
                    // Missing samples: counted here, repaired or voided when the next real
                    // sample arrives (below).
                    self.pending_missing = first_index - next;
                }
            }
        }
        // Review: a frame in which no channel has a number is a lost sample, however it
        // reaches the engine: as a jump in the sample index (the device layer) or as a row of
        // NaN (the lab fixtures, and any source that keeps a fixed grid). Both are the same
        // gap and get the same repair (spec 3). Before, NaN rows were voided one by one and
        // never repaired: 1 % packet loss in a fixture voided 67 % of windows.
        let max_rep = self.p.gap_repair_max_samples as u64;
        let mut kinds = vec![Kind::Valid; nch];
        for k in start..nframes {
            let fr = &samples[k * nch..(k + 1) * nch];
            if fr.iter().all(|v| !v.is_finite()) {
                self.pending_missing += 1;
                if self.pending_missing > max_rep {
                    // Too long to repair: void it now so that time keeps moving.
                    let n = self.pending_missing;
                    self.pending_missing = 0;
                    self.void_run(n);
                    self.unrepairable = true;
                }
                continue;
            }
            if self.pending_missing > 0 {
                let n = self.pending_missing;
                self.pending_missing = 0;
                if self.unrepairable {
                    self.void_run(n);
                } else {
                    self.handle_gap(n, fr);
                }
            }
            self.unrepairable = false;
            for (c, kd) in kinds.iter_mut().enumerate() {
                *kd = if fr[c].is_finite() { Kind::Valid } else { Kind::Invalid };
            }
            self.ingest(fr, &kinds);
        }
    }

    /// Ingest `n` missing samples as invalid.
    fn void_run(&mut self, n: u64) {
        let kinds = vec![Kind::Invalid; self.nch];
        let fr = vec![0.0f32; self.nch];
        for _ in 0..n {
            self.ingest(&fr, &kinds);
        }
    }

    fn handle_gap(&mut self, gap: u64, next_vals: &[f32]) {
        let nch = self.nch;
        let can_repair = gap as usize <= self.p.gap_repair_max_samples
            && self.chans.iter().zip(next_vals.iter()).all(|(c, v)| c.last_raw.is_some() && v.is_finite());
        if can_repair {
            let last: Vec<f32> = self.chans.iter().map(|c| c.last_raw.unwrap()).collect();
            let kinds = vec![Kind::Repaired; nch];
            let mut fr = vec![0.0f32; nch];
            for j in 1..=gap {
                let a = j as f64 / (gap + 1) as f64;
                for c in 0..nch {
                    fr[c] = (last[c] as f64 + (next_vals[c] as f64 - last[c] as f64) * a) as f32;
                }
                self.diag.repaired_samples += 1;
                self.ingest(&fr, &kinds);
            }
        } else {
            self.void_run(gap);
        }
    }

    /// Accelerometer (g) and gyroscope (deg/s) at session time `t`. Used only for gating.
    pub fn push_motion(&mut self, t: f64, acc: [f32; 3], gyro: [f32; 3]) {
        if !t.is_finite() || acc.iter().chain(gyro.iter()).any(|v| !v.is_finite()) {
            return;
        }
        let p = &self.p;
        let a = [acc[0] as f64, acc[1] as f64, acc[2] as f64];
        let g = m::sqrt(gyro.iter().map(|v| (*v as f64) * (*v as f64)).sum::<f64>());
        let ms = &mut self.motion;
        let dt = ms.last_t.map(|lt| (t - lt).clamp(0.0, 1.0)).unwrap_or(0.02);
        ms.last_t = Some(t);
        let first = *ms.first_t.get_or_insert(t);
        let alpha = 1.0 - m::exp(-dt / 1.0);
        let lp = ms.acc_lp.get_or_insert(a);
        for k in 0..3 {
            lp[k] += alpha * (a[k] - lp[k]);
        }
        let dev = m::sqrt((0..3).map(|k| (a[k] - lp[k]) * (a[k] - lp[k])).sum::<f64>());
        if t - first <= p.gate_reference_s {
            ms.gyro_ref_vals.push(g);
            // The resting level is a low quantile, not the median: movement that starts
            // early then counts as movement instead of setting the reference (bake-off, E).
            let mut v = ms.gyro_ref_vals.clone();
            v.sort_by(|a, b| a.total_cmp(b));
            ms.gyro_ref = m::quantile_sorted(&v, p.motion_ref_quantile.clamp(0.0, 1.0));
        }
        let gthr = p.motion_gyro_min_dps.max(p.motion_gyro_k * ms.gyro_ref.unwrap_or(0.0));
        if g > gthr || dev > p.motion_acc_g {
            let i = m::round(t * self.rate).max(0.0) as u64;
            let half = m::round(dt * self.rate) as u64;
            let a0 = i.saturating_sub(self.pad + half);
            let b0 = i + self.pad;
            for c in 0..self.nch {
                self.mark(c, a0, b0, flag::MOTION);
            }
        }
    }

    /// Flag samples [a, b] on channel c, deferring the part not yet received.
    fn mark(&mut self, c: usize, a: u64, b: u64, bit: u16) {
        let next = self.next_idx;
        let ch = &mut self.chans[c];
        let lo = a.max(ch.flags.start);
        let hi_now = b.min(next.saturating_sub(1));
        if next > 0 && lo <= hi_now {
            for i in lo..=hi_now {
                *ch.flags.get_mut(i) |= bit;
            }
        }
        if b >= next {
            ch.pending.push((a.max(next), b, bit));
        }
    }

    fn ingest(&mut self, vals: &[f32], kinds: &[Kind]) {
        let idx = self.next_idx;
        let p = &self.p;
        let settle = m::round(p.gap_settle_s * self.rate) as u64;
        let ref_len = m::round(p.gate_reference_s * self.rate) as u64;
        let _ = ref_len;
        for (c, ch) in self.chans.iter_mut().enumerate() {
            let mut fl: u16 = 0;
            ch.pending.retain(|&(_, b, _)| b >= idx);
            for &(a, b, bit) in &ch.pending {
                if idx >= a && idx <= b {
                    fl |= bit;
                }
            }
            match kinds[c] {
                Kind::Invalid => {
                    fl |= flag::INVALID;
                    ch.raw.push(0.0);
                    ch.rawhp.push(0.0);
                    ch.x.push(0.0);
                    ch.lp.push(0.0);
                    ch.d.push(0.0);
                    if ch.primed {
                        ch.primed = false;
                    }
                    ch.settle_until = idx + 1 + settle;
                    self.diag.invalid_samples += 1;
                }
                k => {
                    if k == Kind::Repaired {
                        fl |= flag::REPAIRED;
                    }
                    let r = vals[c];
                    if !ch.primed {
                        ch.hp.prime(r as f64);
                        if let Some(n) = ch.notch.as_mut() {
                            n.reset();
                        }
                        for f in ch.lines.iter_mut().chain(ch.lp100.iter_mut()) {
                            f.reset();
                        }
                        ch.steplp.reset();
                        ch.primed = true;
                    }
                    ch.raw.push(r);
                    let h = ch.hp.process(r as f64);
                    ch.rawhp.push(h as f32);
                    let mut y = match ch.notch.as_mut() {
                        Some(n) => n.process(h),
                        None => h,
                    };
                    for f in ch.lines.iter_mut().chain(ch.lp100.iter_mut()) {
                        y = f.process(y);
                    }
                    ch.x.push(y as f32);
                    let l = ch.steplp.process(y);
                    ch.lp.push(l as f32);
                    let lag = self.step_lag as u64;
                    let dv = if idx >= lag && ch.lp.contains(idx - lag) && ch.flags.contains(idx - lag) && ch.flags.get(idx - lag) & flag::INVALID == 0 {
                        l - ch.lp.get(idx - lag) as f64
                    } else {
                        0.0
                    };
                    ch.d.push(dv as f32);
                    if idx < ch.settle_until {
                        fl |= flag::SETTLE;
                    }
                    if ch.step_scale.is_none() || ch.musc_ref.is_none() {
                        fl |= flag::WARMUP;
                    }
                    ch.valid_seen += 1;
                    ch.last_raw = Some(r);
                }
            }
            ch.flags.push(fl);
        }
        self.next_idx = idx + 1;
        self.classify_steps(idx);
        let end = idx + 1;
        if end % self.quantum as u64 == 0 {
            self.block_detect(idx);
        }
        if end % self.fast_block as u64 == 0 {
            self.muscle_detect(idx, end % self.quantum as u64 == 0);
        }
        if end % self.qlen as u64 == 0 {
            self.quality_update(idx);
        }
        if !self.mains_fixed && self.mains.is_none() && end >= self.mains_next_check + (m::round(self.p.mains_detect_s * self.rate) as u64) {
            self.mains_next_check = end;
            self.detect_mains(idx);
        }
        if let Some(c) = self.cascade.as_mut() {
            let xs: Vec<f64> = vals.iter().zip(kinds).map(|(v, k)| if *k == Kind::Invalid { f64::NAN } else { *v as f64 }).collect();
            let usable: Vec<bool> = self.chans.iter().map(|ch| ch.usable).collect();
            if let Some(fr) = c.push(idx, &xs, &usable, &self.p) {
                self.out.push(Frame::Cascade(Box::new(fr)));
            }
        }
        self.emit_wave(idx);
        self.fast_feed(idx);
        if end % self.fast_block as u64 == 0 {
            self.emit_fast(idx);
        }
        if end % self.quantum as u64 == 0 {
            self.slow_update(idx);
        }
    }

    /// Step detector (blink, eye movement, pop) at sample `idx` (spec 5.3).
    fn classify_steps(&mut self, idx: u64) {
        let nch = self.nch;
        let k = self.p.step_k;
        let mut z = vec![0.0f64; nch];
        let mut sign = vec![0.0f64; nch];
        for (c, ch) in self.chans.iter().enumerate() {
            if ch.flags.get(idx) & flag::INVALID != 0 {
                continue;
            }
            if let Some(s) = ch.step_scale {
                if s > 0.0 {
                    let dv = ch.d.get(idx) as f64;
                    z[c] = dv.abs() / (k * s);
                    sign[c] = dv.signum();
                }
            }
        }
        if z.iter().all(|v| *v < 1.0) {
            return;
        }
        let a = idx.saturating_sub(self.step_lag as u64 + self.pad);
        let b = idx + self.pad;
        let pf = self.p.step_partner_fraction;
        let fr = self.frontal.clone();
        let mut handled = vec![false; nch];
        // Frontal pair moving together: blink (same sign) or eye movement (opposite sign).
        // One side may cross a sample before the other, so the partner needs only part of
        // the threshold.
        if fr.len() >= 2 && (z[fr[0]] >= 1.0 || z[fr[1]] >= 1.0) && z[fr[0]].min(z[fr[1]]) >= pf {
            let bit = if sign[fr[0]] == sign[fr[1]] { flag::BLINK } else { flag::EYE };
            for &c in &fr[..2] {
                self.mark(c, a, b, bit);
                handled[c] = true;
            }
        }
        // Any other channel over threshold: a step with no partner is a pop; with a partner
        // on another channel it is a multi-channel movement.
        for c in 0..nch {
            if handled[c] || z[c] < 1.0 {
                continue;
            }
            let partner = (0..nch).any(|o| o != c && z[o] >= pf);
            let bit = if partner { flag::MOTION } else { flag::POP };
            self.mark(c, a, b, bit);
        }
    }

    /// Per-block reference for the step detector: median |step| of each clean block.
    fn block_detect(&mut self, idx: u64) {
        let p = self.p.clone();
        let rate = self.rate;
        let q = self.quantum as u64;
        let ref_len = m::round(p.gate_reference_s * rate) as u64;
        let warm_blocks = (m::ceil(p.gate_warmup_s / p.slow_update_s) as usize).max(4);
        let keep = (p.track_history_s / p.slow_update_s) as usize;
        let t = idx as f64 / rate;
        for ch in self.chans.iter_mut() {
            let start = (idx + 1).saturating_sub(q);
            if start < ch.flags.start {
                continue;
            }
            let mut dv = Vec::with_capacity(q as usize);
            let mut any_invalid = false;
            for i in start..=idx {
                if ch.flags.get(i) & flag::INVALID != 0 {
                    any_invalid = true;
                } else {
                    dv.push((ch.d.get(i) as f64).abs());
                }
            }
            let in_ref = ch.valid_seen <= ref_len;
            if !any_invalid && dv.len() == q as usize {
                let med = m::median(&dv).unwrap_or(0.0);
                if in_ref || ch.step_scale.is_none() {
                    ch.step_ref.push(med);
                    if ch.step_ref.len() >= warm_blocks {
                        ch.step_scale = m::median(&ch.step_ref);
                    }
                }
                ch.recent_step.push_back((t, med));
                while ch.recent_step.len() > keep {
                    ch.recent_step.pop_front();
                }
            }
        }
    }

    /// Muscle detector (spec 5.3): 30-45 Hz power of the last 128 samples (Hann) against the
    /// channel's reference level. Runs every fast frame so the artifact flag reacts within
    /// about 30 ms of the evidence; the reference only collects once per slow block.
    fn muscle_detect(&mut self, idx: u64, collect_ref: bool) {
        let mains = self.mains_list();
        let p = &self.p;
        let rate = self.rate;
        let ref_len = m::round(p.gate_reference_s * rate) as u64;
        let warm_blocks = (m::ceil(p.gate_warmup_s / p.slow_update_s) as usize).max(4);
        let keep = (p.track_history_s / p.slow_update_s) as usize;
        let thr = m::pow(10.0, p.muscle_db / 10.0);
        let t = idx as f64 / rate;
        let n = 128u64;
        let mut marks: Vec<(usize, u64, u64)> = Vec::new();
        for (c, ch) in self.chans.iter_mut().enumerate() {
            let s0 = (idx + 1).saturating_sub(n);
            if rate < 96.0 || idx + 1 < n || s0 < ch.x.start || (s0..=idx).any(|i| ch.flags.get(i) & flag::INVALID != 0) {
                continue;
            }
            let mut buf = vec![C::default(); n as usize];
            let mut mean = 0.0;
            for i in s0..=idx {
                mean += ch.x.get(i) as f64;
            }
            mean /= n as f64;
            for (j, i) in (s0..=idx).enumerate() {
                buf[j].re = (ch.x.get(i) as f64 - mean) * self.hann128[j];
            }
            self.fft128.forward(&mut buf);
            let df = rate / n as f64;
            let (mut s, mut cnt) = (0.0, 0);
            for (kk, v) in buf.iter().enumerate().take(n as usize / 2) {
                let f = kk as f64 * df;
                if f >= p.muscle_lo_hz && f <= p.muscle_hi_hz && !spectral::in_mains_zone(f, &mains, p.mains_exclusion_hz) {
                    s += v.norm_sqr();
                    cnt += 1;
                }
            }
            if cnt == 0 {
                continue;
            }
            let pw = s / cnt as f64;
            if collect_ref {
                let in_ref = ch.valid_seen <= ref_len;
                if in_ref || ch.musc_ref.is_none() {
                    ch.musc_ref_vals.push(pw);
                    if ch.musc_ref_vals.len() >= warm_blocks {
                        ch.musc_ref = m::median(&ch.musc_ref_vals);
                    }
                }
                ch.recent_musc.push_back((t, pw));
                while ch.recent_musc.len() > keep {
                    ch.recent_musc.pop_front();
                }
            }
            if let Some(r) = ch.musc_ref {
                if r > 0.0 && pw > r * thr {
                    marks.push((c, s0, idx));
                }
            }
        }
        for (c, a, b) in marks {
            self.mark(c, a.saturating_sub(self.pad), b + self.pad, flag::MUSCLE);
        }
    }

    fn mains_list(&self) -> Vec<f64> {
        match self.mains {
            Some(f) => vec![f as f64],
            None => vec![50.0, 60.0],
        }
    }

    /// Signal quality, once a second (spec 5.2).
    fn quality_update(&mut self, idx: u64) {
        let p = self.p.clone();
        let rate = self.rate;
        let qlen = self.qlen as u64;
        let start = (idx + 1).saturating_sub(qlen);
        let mains = self.mains_list();
        let mut badq: Vec<usize> = Vec::new();
        for c in 0..self.nch {
            let bg = self.site_bg[c];
            let ch = &mut self.chans[c];
            if start < ch.flags.start {
                continue;
            }
            let valid: Vec<u64> = (start..=idx).filter(|&i| ch.flags.get(i) & flag::INVALID == 0).collect();
            if (valid.len() as u64) * 2 < qlen {
                ch.usable = false;
                ch.q_why = Reason::Gap;
                ch.mains_uv = None;
                ch.sd_uv = None;
                ch.railed = None;
                ch.emg_db = None;
                continue;
            }
            let nv = valid.len() as f64;
            let mean = valid.iter().map(|&i| ch.x.get(i) as f64).sum::<f64>() / nv;
            let sd = m::sqrt(valid.iter().map(|&i| {
                let d = ch.x.get(i) as f64 - mean;
                d * d
            }).sum::<f64>() / nv);
            // Railed: at the converter limit, or inside a run of identical raw values.
            let mut railed = 0usize;
            let mut run = 1usize;
            let mut prev: Option<f32> = None;
            let mut in_run_counted = 0usize;
            for &i in &valid {
                let r = ch.raw.get(i);
                if (r as f64).abs() >= p.quality_rail_uv {
                    railed += 1;
                    prev = Some(r);
                    continue;
                }
                if prev == Some(r) {
                    run += 1;
                    if run == p.quality_flat_run {
                        railed += run;
                        in_run_counted = run;
                    } else if run > p.quality_flat_run {
                        railed += 1;
                        in_run_counted += 1;
                    }
                } else {
                    run = 1;
                }
                prev = Some(r);
            }
            let _ = in_run_counted;
            let railed_f = (railed as f64 / nv).min(1.0);
            // Mains amplitude: single-bin DFT on the high-passed, un-notched signal.
            let mut mains_amp: f64 = 0.0;
            for &mf in &mains {
                if mf >= rate / 2.0 {
                    continue;
                }
                let (mut re, mut im) = (0.0, 0.0);
                for (j, i) in (start..=idx).enumerate() {
                    let v = ch.rawhp.get(i) as f64;
                    let ph = m::TAU * mf * j as f64 / rate;
                    re += v * m::cos(ph);
                    im -= v * m::sin(ph);
                }
                mains_amp = mains_amp.max(2.0 * m::hypot(re, im) / qlen as f64);
            }
            // EMG: 30-100 Hz power (mains excluded) over the fitted background, last second.
            let mut emg = None;
            if let (Some(fit), Some(fft), true) = (bg, self.fft_q.as_ref(), valid.len() as u64 == qlen) {
                let mut buf = vec![C::default(); qlen as usize];
                for (j, i) in (start..=idx).enumerate() {
                    buf[j].re = (ch.x.get(i) as f64 - mean) * self.hann_q[j];
                }
                fft.forward(&mut buf);
                let w2: f64 = self.hann_q.iter().map(|w| w * w).sum();
                let df = rate / qlen as f64;
                let (mut sp, mut sb) = (0.0, 0.0);
                for (kk, v) in buf.iter().enumerate().take(qlen as usize / 2) {
                    let f = kk as f64 * df;
                    if (30.0..=100.0).contains(&f) && !spectral::in_mains_zone(f, &mains, p.mains_exclusion_hz) {
                        sp += 2.0 * v.norm_sqr() / (rate * w2);
                        sb += fit.at(f);
                    }
                }
                if sp > 0.0 && sb > 0.0 {
                    emg = Some(m::db(sp / sb));
                }
            }
            let pass = sd >= p.quality_sd_min_uv && sd <= p.quality_sd_max_uv && railed_f <= p.quality_railed_max && mains_amp <= p.quality_mains_max_uv;
            if pass {
                ch.pass_s += qlen as f64 / rate;
            } else {
                ch.pass_s = 0.0;
                badq.push(c);
            }
            ch.usable = ch.pass_s + 1e-9 >= p.channel_recovery_s;
            ch.q_why = if ch.usable { Reason::Ok } else if pass { Reason::WarmingUp } else { Reason::BadContact };
            ch.mains_uv = Some(mains_amp);
            ch.sd_uv = Some(sd);
            ch.railed = Some(railed_f);
            ch.emg_db = emg;
        }
        for c in badq {
            self.mark(c, start, idx, flag::BADQ);
        }
    }

    /// Detect 50 or 60 Hz mains from the un-notched spectrum (spec 5.1).
    fn detect_mains(&mut self, idx: u64) {
        let Some((fft, win)) = self.fft_mains.as_ref() else { return };
        let n = fft.len() as u64;
        let start = (idx + 1).saturating_sub(n);
        let rate = self.rate;
        let df = rate / n as f64;
        // Mains is common to every channel: average the channels' periodograms first (2 dof
        // each), so a chance excess of mains_detect_db over the neighbourhood is negligible.
        let mut acc = vec![0.0f64; n as usize / 2];
        let mut used = 0usize;
        for ch in &self.chans {
            if start < ch.rawhp.start || (start..=idx).any(|i| ch.flags.get(i) & flag::INVALID != 0) {
                continue;
            }
            let mut buf = vec![C::default(); n as usize];
            for (j, i) in (start..=idx).enumerate() {
                buf[j].re = ch.rawhp.get(i) as f64 * win[j];
            }
            fft.forward(&mut buf);
            for (a, v) in acc.iter_mut().zip(buf.iter()) {
                *a += v.norm_sqr();
            }
            used += 1;
        }
        let mut best: [f64; 2] = [f64::NEG_INFINITY; 2];
        if used >= 2 {
            let mut neigh = Vec::new();
            for (k, v) in acc.iter().enumerate() {
                let f = k as f64 * df;
                if (40.0..=70.0).contains(&f) && (f - 50.0).abs() > 2.0 && (f - 60.0).abs() > 2.0 {
                    neigh.push(*v);
                }
            }
            if let Some(med) = m::median(&neigh).filter(|v| *v > 0.0) {
                for (j, mf) in [50.0f64, 60.0].iter().enumerate() {
                    if *mf + 1.0 >= rate / 2.0 {
                        continue;
                    }
                    let line = acc.iter().enumerate().filter(|(k, _)| ((*k as f64) * df - mf).abs() <= 0.5).map(|(_, v)| *v).fold(0.0, f64::max);
                    best[j] = m::db(line / med);
                }
            }
        }
        let pick = if best[0] >= best[1] { 0 } else { 1 };
        if best[pick] >= self.p.mains_detect_db {
            let f = if pick == 0 { 50 } else { 60 };
            self.mains = Some(f);
            if let Some(c) = self.cascade.as_mut() {
                c.set_mains(Some(f as f64), &self.p);
            }
            let settle = m::round(self.p.gap_settle_s * rate) as u64;
            let next = self.next_idx;
            for ch in self.chans.iter_mut() {
                let mut nb = Biquad::notch(rate, f as f64, self.p.notch_q);
                nb.reset();
                ch.notch = Some(nb);
                ch.settle_until = ch.settle_until.max(next + settle);
            }
            self.update_response();
        }
    }

    // -----------------------------------------------------------------------------
    // Fast path
    // -----------------------------------------------------------------------------

    fn site_sample(&self, site: usize, idx: u64) -> (f64, bool) {
        let sd = &self.sites[site];
        let (mut s, mut n) = (0.0, 0);
        for &c in &sd.members {
            let ch = &self.chans[c];
            if !ch.usable || !ch.flags.contains(idx) {
                continue;
            }
            if ch.flags.get(idx) & flag::GATED != 0 {
                if !sd.composite {
                    return (0.0, true);
                }
                continue;
            }
            s += ch.x.get(idx) as f64;
            n += 1;
        }
        if n == 0 {
            (0.0, true)
        } else {
            (s / n as f64, false)
        }
    }

    fn fast_feed(&mut self, idx: u64) {
        let mut any_gated = false;
        if self.trackers.is_empty() {
            let mut usable = 0;
            for ch in &self.chans {
                if ch.usable {
                    usable += 1;
                    if ch.flags.get(idx) & flag::GATED != 0 {
                        any_gated = true;
                    }
                }
            }
            if usable == 0 {
                any_gated = true;
            }
        } else {
            let keys: Vec<(u32, usize)> = self.trackers.iter().map(|(k, v)| (*k, v.0)).collect();
            for (id, site) in keys {
                let (x, gated) = self.site_sample(site, idx);
                // A composite with some members gated still counts as an artifact moment.
                let partial = self.sites[site].members.iter().any(|&c| {
                    let ch = &self.chans[c];
                    ch.usable && ch.flags.get(idx) & flag::GATED != 0
                });
                any_gated |= gated || partial;
                if let Some((_, t)) = self.trackers.get_mut(&id) {
                    t.push(x, gated);
                }
            }
        }
        self.fast_block_gated |= any_gated;
    }

    fn emit_fast(&mut self, idx: u64) {
        let t = idx as f64 / self.rate;
        let mut tracks = Vec::with_capacity(self.trackers.len());
        for (id, (_, tr)) in self.trackers.iter_mut() {
            let r = tr.read();
            tracks.push(FastTrack { id: *id, freq: r.freq, amp_uv: r.amp_uv, height_db: r.height_db, phase: r.phase, locked: r.locked, delay_s: r.delay_s, confidence: r.confidence });
        }
        let artifact = self.fast_block_gated;
        self.fast_block_gated = false;
        let stimulus = self.stimulus_tag(t, self.p.reinforce_fast_tail_s);
        self.out.push(Frame::Fast(FastFrame { kind: FastKind::Fast, schema: SCHEMA_VERSION, t, tracks, artifact, stimulus }));
    }

    // -----------------------------------------------------------------------------
    // Display trace
    // -----------------------------------------------------------------------------

    /// One wave frame every `1 / wave_frames_per_s` (spec 9), called after sample `idx` and
    /// its detectors. The frame ends `behind` samples before the newest one: the low-pass
    /// needs `half` samples after each output sample, and the detectors flag samples after
    /// the fact (a step is seen `step_lag_s` late and padded backwards; the muscle window
    /// is half a second long). Held back by `wave_hold_s`, the frame carries those flags.
    fn emit_wave(&mut self, idx: u64) {
        let Some(w) = self.wave.as_ref() else { return };
        let Some(first) = self.first_idx else { return };
        let end = idx + 1;
        let (fin, half, decim) = (w.frame_in as u64, w.half as u64, w.decim as u64);
        if (end - first) % fin != 0 || end < first + w.behind as u64 + fin + half {
            return;
        }
        // Output sample j is centred on input sample e0 + j * decim.
        let e1 = end - w.behind as u64;
        let e0 = e1 - fin;
        let n_out = (fin / decim) as usize;
        let kinds: [(u16, ArtifactKind); 6] = [
            (flag::BLINK, ArtifactKind::Blink),
            (flag::EYE, ArtifactKind::EyeMovement),
            (flag::MUSCLE, ArtifactKind::Muscle),
            (flag::MOTION, ArtifactKind::Motion),
            (flag::POP, ArtifactKind::Pop),
            (flag::INVALID | flag::SETTLE, ArtifactKind::Gap),
        ];
        let mut channels = Vec::with_capacity(self.nch);
        for ch in &self.chans {
            let empty = |why: Reason| WaveChannel { name: ch.name.clone(), uv: Vec::new(), why, gated: Vec::new() };
            if e0 < half || e0 - half < ch.x.start || !ch.flags.contains(e0) {
                channels.push(empty(Reason::WarmingUp));
                continue;
            }
            // Flags of each output sample: those of the input samples it stands for.
            let fl: Vec<u16> = (0..n_out as u64).map(|j| (0..decim).fold(0u16, |a, d| a | ch.flags.get(e0 + j * decim + d))).collect();
            let any = fl.iter().fold(0u16, |a, f| a | f);
            // A channel the engine does not use is not drawn (spec 5.2), nor is one whose
            // gating detectors have no reference level yet.
            if !ch.usable {
                channels.push(empty(if ch.q_why == Reason::Ok { Reason::BadContact } else { ch.q_why }));
                continue;
            }
            if any & flag::BADQ != 0 {
                channels.push(empty(Reason::BadContact));
                continue;
            }
            if any & flag::WARMUP != 0 {
                channels.push(empty(Reason::WarmingUp));
                continue;
            }
            let uv: Vec<f32> = (0..n_out as u64)
                .map(|j| {
                    let c = e0 + j * decim - half;
                    w.taps.iter().enumerate().map(|(k, h)| h * ch.x.get(c + k as u64) as f64).sum::<f64>() as f32
                })
                .collect();
            let mut gated = Vec::new();
            for (bits, kind) in kinds {
                let mut from: Option<usize> = None;
                for j in 0..=n_out {
                    let on = j < n_out && fl[j] & bits != 0;
                    match (on, from) {
                        (true, None) => from = Some(j),
                        (false, Some(f)) => {
                            gated.push(GatedRange { from: f as u32, to: j as u32, kind });
                            from = None;
                        }
                        _ => {}
                    }
                }
            }
            gated.sort_by_key(|g| g.from);
            channels.push(WaveChannel { name: ch.name.clone(), uv, why: Reason::Ok, gated });
        }
        let last = e1 - decim;
        self.out.push(Frame::Wave(WaveFrame {
            kind: WaveKind::Wave,
            schema: SCHEMA_VERSION,
            t: last as f64 / self.rate,
            rate_hz: self.rate / w.decim as f64,
            delay_s: (idx - last) as f64 / self.rate,
            produced_t: idx as f64 / self.rate,
            channels,
            pulse: Vec::new(),
        }));
    }

    // -----------------------------------------------------------------------------
    // Slow path
    // -----------------------------------------------------------------------------

    fn fixed_band_edges() -> BandMap<[f64; 2]> {
        BandMap { delta: [1.0, 4.0], theta: [4.0, 8.0], alpha: [8.0, 13.0], beta: [13.0, 30.0], gamma: [30.0, 45.0] }
    }

    fn band_edges(&self) -> BandMap<[f64; 2]> {
        match self.iaf {
            None => Self::fixed_band_edges(),
            Some(i) => BandMap { delta: [1.0, 0.4 * i], theta: [0.4 * i, 0.8 * i], alpha: [0.8 * i, 1.2 * i], beta: [1.2 * i, 30.0], gamma: [30.0, 45.0] },
        }
    }

    fn band_of(&self, f: f64) -> BandName {
        let e = self.band_edges();
        for b in BandName::ALL {
            let [lo, hi] = *e.get(b);
            if f < hi && f >= lo {
                return b;
            }
        }
        if f < e.delta[0] {
            BandName::Delta
        } else {
            BandName::Gamma
        }
    }

    fn chan_window(&self, c: usize, end: u64) -> ChanWin {
        let ch = &self.chans[c];
        let w = self.wlen as u64;
        let have = self.first_idx.map(|f| end.saturating_sub(f)).unwrap_or(0);
        let null = |why, cf, arts| ChanWin { clean_fraction: cf, artifacts: arts, why, member: None };
        if have < w {
            return null(Reason::WarmingUp, 0.0, Vec::new());
        }
        let start = end - w;
        let (mut inval, mut rep, mut clean) = (0usize, 0usize, 0usize);
        let mut any = 0u16;
        let mut runs: Vec<(u64, usize)> = Vec::new();
        let mut run_start: Option<u64> = None;
        for i in start..end {
            let f = ch.flags.get(i);
            any |= f;
            if f & flag::INVALID != 0 {
                inval += 1;
            }
            if f & flag::REPAIRED != 0 {
                rep += 1;
            }
            if f & flag::GATED == 0 {
                clean += 1;
                if run_start.is_none() {
                    run_start = Some(i);
                }
            } else if let Some(s) = run_start.take() {
                runs.push((s, (i - s) as usize));
            }
        }
        if let Some(s) = run_start {
            runs.push((s, (end - s) as usize));
        }
        let mut arts = Vec::new();
        if any & flag::BLINK != 0 {
            arts.push(ArtifactKind::Blink);
        }
        if any & flag::EYE != 0 {
            arts.push(ArtifactKind::EyeMovement);
        }
        if any & flag::MUSCLE != 0 {
            arts.push(ArtifactKind::Muscle);
        }
        if any & flag::MOTION != 0 {
            arts.push(ArtifactKind::Motion);
        }
        if any & flag::POP != 0 {
            arts.push(ArtifactKind::Pop);
        }
        // The filters settling after a start is not lost data; a real gap still has its own samples here.
        if any & (flag::INVALID | flag::REPAIRED) != 0 {
            arts.push(ArtifactKind::Gap);
        }
        let cf = clean as f64 / w as f64;
        if !ch.usable {
            return null(ch.q_why, cf, arts);
        }
        if inval > 0 || rep as f64 > self.p.repaired_max_fraction * w as f64 {
            return null(Reason::Gap, cf, arts);
        }
        let longest = runs.iter().map(|r| r.1).max().unwrap_or(0);
        if cf < self.p.min_clean_fraction || longest < self.min_len {
            let why = if any & flag::WARMUP != 0 && clean == 0 { Reason::WarmingUp } else { Reason::InsufficientClean };
            return ChanWin { clean_fraction: cf, artifacts: arts, why, member: None };
        }
        let mut eig = Vec::new();
        for &(s, len) in &runs {
            if let Some(l) = self.mt.usable_len(len) {
                let s2 = s + (len - l) as u64;
                let xs: Vec<f64> = (s2..s2 + l as u64).map(|i| ch.x.get(i) as f64).collect();
                self.mt.eigenspectra(&xs, &mut eig);
            }
        }
        if eig.len() < 2 {
            return ChanWin { clean_fraction: cf, artifacts: arts, why: Reason::InsufficientClean, member: None };
        }
        ChanWin { clean_fraction: cf, artifacts: arts, why: Reason::Ok, member: Some(Member::new(eig)) }
    }

    /// The longest stretch inside the window that is clean on every listed channel.
    fn joint_run(&self, chans: &[usize], end: u64) -> Option<(u64, usize)> {
        let w = self.wlen as u64;
        if chans.is_empty() || end < w {
            return None;
        }
        let start = end - w;
        let mut best: Option<(u64, usize)> = None;
        let mut rs: Option<u64> = None;
        for i in start..=end {
            let clean = i < end && chans.iter().all(|&c| {
                let ch = &self.chans[c];
                ch.usable && ch.flags.contains(i) && ch.flags.get(i) & flag::GATED == 0
            });
            if clean {
                if rs.is_none() {
                    rs = Some(i);
                }
            } else if let Some(s) = rs.take() {
                let len = (i - s) as usize;
                if best.is_none_or(|b| len > b.1) {
                    best = Some((s, len));
                }
            }
        }
        best.filter(|b| b.1 >= self.min_len)
    }

    fn signal(&self, chans: &[usize], s: u64, len: usize) -> Vec<f64> {
        (s..s + len as u64).map(|i| chans.iter().map(|&c| self.chans[c].x.get(i) as f64).sum::<f64>() / chans.len() as f64).collect()
    }

    fn process_markers(&mut self, t: f64) {
        while let Some(mk) = self.markers.front() {
            if mk.t > t {
                break;
            }
            let mk = self.markers.pop_front().unwrap();
            match mk.kind {
                MarkerType::BaselineStart => self.baseline_start = Some(mk.t),
                MarkerType::BaselineEnd => {
                    if let Some(s) = self.baseline_start.take() {
                        self.close_baseline(s, mk.t);
                    }
                }
                _ => {}
            }
        }
    }

    /// At the end of a baseline block: each pair's log-ratio density (spec 8.4 T3 needs it),
    /// and tighten (never loosen) the gating references (spec 5.3).
    fn close_baseline(&mut self, s: f64, e: f64) {
        let us = self.p.slow_update_s;
        let need = (self.p.integration_s / us) as usize;
        let n = self.tracks.len();
        for i in 0..n {
            for j in (i + 1)..n {
                let (a, b) = (&self.tracks[i], &self.tracks[j]);
                let mut xs = Vec::new();
                for (k, fa) in a.hist_f.iter().enumerate() {
                    let t = a.hist_t0 + k as f64 * us;
                    if t < s || t > e {
                        continue;
                    }
                    let kb = m::round((t - b.hist_t0) / us);
                    if kb < 0.0 || kb as usize >= b.hist_f.len() {
                        continue;
                    }
                    let fb = b.hist_f[kb as usize];
                    xs.push(m::ln(fa.max(fb) / fa.min(fb)));
                }
                if xs.len() >= need {
                    let mu = xs.iter().sum::<f64>() / xs.len() as f64;
                    let var = xs.iter().map(|x| (x - mu) * (x - mu)).sum::<f64>() / (xs.len() as f64 - 1.0);
                    let key = if a.id < b.id { (a.id, b.id) } else { (b.id, a.id) };
                    self.baselines.insert(key, (mu, var));
                }
            }
        }
        let warm = 4;
        for ch in self.chans.iter_mut() {
            let st: Vec<f64> = ch.recent_step.iter().filter(|(t, _)| *t >= s && *t <= e).map(|v| v.1).collect();
            if st.len() >= warm {
                if let (Some(nv), Some(cur)) = (m::median(&st), ch.step_scale) {
                    ch.step_scale = Some(cur.min(nv));
                }
            }
            let mu: Vec<f64> = ch.recent_musc.iter().filter(|(t, _)| *t >= s && *t <= e).map(|v| v.1).collect();
            if mu.len() >= warm {
                if let (Some(nv), Some(cur)) = (m::median(&mu), ch.musc_ref) {
                    ch.musc_ref = Some(cur.min(nv));
                }
            }
        }
    }

    fn slow_update(&mut self, idx: u64) {
        let t = idx as f64 / self.rate;
        let end = idx + 1;
        self.update_count += 1;
        let u = self.update_count;
        self.diag.slow_updates += 1;
        self.process_markers(t);
        let p = self.p.clone();
        let slow_tail = if p.reinforce_tail_s > 0.0 { p.reinforce_tail_s } else { p.slow_window_s + p.reinforce_echo_decay_s };
        self.stim_slow = self.stimulus_tag(t, slow_tail);
        let block_s = if p.reinforce_entry_block_s > 0.0 { p.reinforce_entry_block_s } else { p.integration_s + slow_tail };
        self.stim_entry_block = self.stim_last_on.is_some_and(|(t_on, _, _)| t - t_on < block_s);
        let nsites = self.sites.len();
        let mains = self.mains_list();
        let df = self.mt.df;

        // Per channel windows and spectra.
        let mut cw: Vec<ChanWin> = (0..self.nch).map(|c| self.chan_window(c, end)).collect();
        // Sites.
        let alpha_site = p.alpha_peak / nsites as f64;
        let mut analyses: Vec<Result<SiteAnalysis, Reason>> = Vec::with_capacity(nsites);
        for s in 0..nsites {
            let sd = &self.sites[s];
            let res = if !sd.composite {
                let c = sd.members[0];
                match cw[c].member.take() {
                    Some(mb) => Ok(SiteSpec::from_members(vec![mb])),
                    None => Err(cw[c].why),
                }
            } else {
                let mut mbs = Vec::new();
                let mut first_why = None;
                for &c in &sd.members {
                    match &analyses[c] {
                        Ok(a) => mbs.push(a.spec.members[0].clone()),
                        Err(w) => {
                            if first_why.is_none() {
                                first_why = Some(*w);
                            }
                        }
                    }
                }
                if mbs.is_empty() {
                    Err(first_why.unwrap_or(Reason::NoData))
                } else {
                    Ok(SiteSpec::from_members(mbs))
                }
            };
            analyses.push(res.map(|spec| analyse_site(spec, df, &p, &mains, alpha_site, &self.response)));
        }
        for (s, a) in analyses.iter().enumerate() {
            self.site_why[s] = match a {
                Ok(_) => Reason::Ok,
                Err(w) => *w,
            };
        }
        // Background fits for EMG and the fast path.
        let mut any_analysed = false;
        let mut any_pass = false;
        for (s, a) in analyses.iter().enumerate() {
            if let Ok(a) = a {
                any_analysed = true;
                self.diag.site_windows += 1;
                if let Ok(f) = a.bg_fit {
                    self.site_bg[s] = Some(f);
                }
                if !a.peaks.is_empty() {
                    any_pass = true;
                    self.diag.site_windows_with_passing_peak += 1;
                }
            }
        }
        if any_analysed {
            self.diag.windows_analysed += 1;
        }
        if any_pass {
            self.diag.windows_with_passing_peak += 1;
        }

        // Persistence (spec 6.3, item 3): passing now and in enough earlier non-overlapping windows.
        let mut persistent: Vec<(usize, Peak)> = Vec::new();
        for s in 0..nsites {
            let now: Vec<Peak> = match &analyses[s] {
                Ok(a) => a.peaks.clone(),
                Err(_) => Vec::new(),
            };
            let hist = &mut self.persist[s];
            let keep = (self.nonoverlap * p.persistence_of as u64) as usize + 1;
            for pk in &now {
                let mut count = 1;
                for k in 1..p.persistence_of as u64 {
                    let back = u.saturating_sub(k * self.nonoverlap);
                    if back == 0 || back == u {
                        continue;
                    }
                    if let Some((_, prev)) = hist.iter().find(|(uu, _)| *uu == back) {
                        if prev.iter().any(|q| (q.f - pk.f).abs() <= join_dist_at(pk.f, q.se, pk.se, &p)) {
                            count += 1;
                        }
                    }
                }
                if count >= p.persistence_need {
                    persistent.push((s, pk.clone()));
                }
            }
            hist.push_back((u, now));
            while hist.len() > keep {
                hist.pop_front();
            }
        }

        // Cluster across sites: one observation per rhythm, at its strongest site.
        persistent.sort_by(|a, b| b.1.h.total_cmp(&a.1.h).then(a.0.cmp(&b.0)).then(a.1.f.total_cmp(&b.1.f)));
        let mut used = vec![false; persistent.len()];
        let mut obs: Vec<Obs> = Vec::new();
        for i in 0..persistent.len() {
            if used[i] {
                continue;
            }
            used[i] = true;
            let (s0, ref pk0) = persistent[i];
            for j in (i + 1)..persistent.len() {
                if !used[j] && persistent[j].0 != s0 && (persistent[j].1.f - pk0.f).abs() <= join_dist_at(pk0.f, pk0.se, persistent[j].1.se, &p) {
                    used[j] = true;
                }
            }
            obs.push(Obs { site: s0, peak: pk0.clone() });
        }
        obs.sort_by(|a, b| a.peak.f.total_cmp(&b.peak.f));
        self.link_tracks(t, obs, &p);

        // Integrated frequency and history.
        let cap = (p.track_history_s / p.slow_update_s) as usize;
        let window_s = self.wlen as f64 / self.rate;
        for tr in self.tracks.iter_mut() {
            tr.integrate(t, window_s, &p);
            let before = tr.hist_f.len();
            tr.push_history(cap);
            if before == cap && tr.hist_f.len() == cap && tr.f_int.is_some() {
                // One entry dropped from the front.
                tr.hist_t0 += p.slow_update_s;
            }
        }
        // Per-site matches.
        for tr in self.tracks.iter_mut() {
            let f = tr.cur.as_ref().map(|c| c.f).unwrap_or(tr.last_f);
            for s in 0..nsites {
                tr.per_site[s] = None;
                if let Ok(a) = &analyses[s] {
                    let mut best: Option<&Peak> = None;
                    for pk in &a.peaks {
                        if (pk.f - f).abs() <= join_dist_at(f, pk.se, tr.last_se, &p) && best.is_none_or(|b| (pk.f - f).abs() < (b.f - f).abs()) {
                            best = Some(pk);
                        }
                    }
                    tr.per_site[s] = best.cloned();
                }
            }
        }
        self.detect_harmonics(t, end, &p);
        let harmony_out = self.harmony_update(t, end, u, &p);

        self.second_look(t, u, &analyses, &mains, &p);

        // Ratios, cascades, chance, states.
        let (pairs_out, cascades, states) = self.score(t, u, &p);

        // Hemispheres and front-back.
        let hemispheres = match (self.tp9, self.tp10) {
            (Some(a), Some(b)) => self.compare_sites(a, b, &[a], &[b], end, &p),
            _ => Vec::new(),
        };
        let front_back = match (self.frontal_site, self.temporal_site) {
            (Some(fs), Some(ts)) => {
                let fm: Vec<usize> = self.sites[fs].members.iter().copied().filter(|&c| self.chans[c].usable).collect();
                let tm: Vec<usize> = self.sites[ts].members.iter().copied().filter(|&c| self.chans[c].usable).collect();
                self.compare_sites(fs, ts, &fm, &tm, end, &p)
            }
            _ => Vec::new(),
        };

        self.sync_trackers(&p);

        // Frame.
        let quality: Vec<ChannelQuality> = (0..self.nch)
            .map(|c| {
                let ch = &self.chans[c];
                ChannelQuality {
                    name: ch.name.clone(),
                    usable: ch.usable,
                    why: ch.q_why,
                    mains_uv: ch.mains_uv,
                    sd_uv: ch.sd_uv,
                    railed: ch.railed,
                    emg_db: ch.emg_db,
                    clean_fraction: cw[c].clean_fraction,
                    artifacts: cw[c].artifacts.clone(),
                }
            })
            .collect();
        let edges = self.band_edges();
        let spectra: Vec<SiteSpectrum> = (0..nsites).map(|s| self.site_output(s, &analyses[s], &edges, &p)).collect();
        let mut tracks_out: Vec<Track> = self.tracks.iter().map(|tr| self.track_output(tr, t, &p)).collect();
        // Members that only the second look can see are output while their cascade is.
        for (id, born, pk) in &self.second.peaks {
            if cascades.phi.tracks.contains(id) && !self.tracks.iter().any(|tr| tr.id == *id) {
                let mut tr = TrackInt::new(*id, *born, &Obs { site: self.temporal_site.unwrap_or(0), peak: pk.clone() }, nsites);
                tr.f_int = Some((pk.f, pk.se));
                tr.per_site[tr.site] = Some(pk.clone());
                tracks_out.push(self.track_output(&tr, t, &p));
            }
        }
        let dominant = self
            .tracks
            .iter()
            .filter_map(|tr| tr.cur.as_ref().map(|c| (tr.id, c.h)))
            .fold(None, |acc: Option<(u32, f64)>, (id, h)| match acc {
                Some((_, bh)) if bh >= h => acc,
                _ => Some((id, h)),
            })
            .map(|v| v.0);
        let frame = SlowFrame {
            kind: SlowKind::Slow,
            schema: SCHEMA_VERSION,
            t,
            window_s,
            quality,
            spectra,
            tracks: tracks_out,
            dominant,
            pairs: pairs_out,
            cascades,
            states,
            hemispheres,
            front_back,
            mains_hz: self.mains,
            iaf_hz: self.iaf,
            band_edges: edges,
            engine_version: ENGINE_VERSION.to_string(),
            param_id: self.param_id.clone(),
            stimulus: self.stim_slow,
            harmony: Some(harmony_out),
        };
        let aperiodic = frame.spectra.iter().find(|s| s.site == "all").map(|s| s.bg_exponent).unwrap_or(Measured::null(Reason::NoData));
        self.out.push(Frame::Slow(Box::new(frame)));
        self.depth_update(t, end, u, aperiodic, &p);
    }

    /// Number of samples clean on every listed channel counting back from `end`.
    fn clean_tail(&self, chans: &[usize], end: u64, max: usize) -> usize {
        let mut n = 0usize;
        while n < max {
            let i = match end.checked_sub(n as u64 + 1) {
                Some(i) => i,
                None => break,
            };
            let ok = chans.iter().all(|&c| {
                let ch = &self.chans[c];
                ch.usable && ch.flags.contains(i) && ch.flags.get(i) & flag::GATED == 0
            });
            if !ok {
                break;
            }
            n += 1;
        }
        n
    }

    /// Depth measures (crate::depth), one frame per `depth_update_s`. The work is spread over
    /// the slow updates of that interval so no single update carries all of it: complexity on
    /// the first, coupling on the second, synchrony on the third, the alpha envelope and the
    /// frame on the last (with one update per interval, all of it at once). Each part uses the
    /// clean samples at its own update, so the parts of one frame are up to
    /// `depth_update_s - slow_update_s` apart.
    fn depth_update(&mut self, t: f64, end: u64, u: u64, aperiodic: Measured, p: &Params) {
        if !p.depth_enabled {
            return;
        }
        let every = (m::round(p.depth_update_s / p.slow_update_s) as u64).max(1);
        let phase = u % every;
        if phase == 0 {
            self.depth_part = DepthPart::default();
        }
        if phase == 0 {
            let r = if p.depth_complexity {
                self.depth_complexity(end, p)
            } else {
                // Lab switch off (phone budget): the complexity measures are null, not computed.
                self.chans
                    .iter()
                    .map(|ch| ChannelDepth {
                        name: ch.name.clone(),
                        why: Reason::NotAvailable,
                        lzc: Measured::null(Reason::NotAvailable),
                        mse: vec![Measured::null(Reason::NotAvailable); p.depth_mse_scales],
                        mse_ci: Measured::null(Reason::NotAvailable),
                        hfd: Measured::null(Reason::NotAvailable),
                    })
                    .collect()
            };
            self.depth_part.channels = Some(r);
        }
        if phase == 1 % every {
            let r = self.depth_coupling(end, u, p);
            self.depth_part.coupling = Some(r);
        }
        if phase == 2 % every {
            let r = self.depth_sync(end, p);
            self.depth_part.sync = Some(r);
        }
        if phase == every - 1 {
            self.depth_emit(t, end, aperiodic, p);
        }
    }

    fn depth_have(&self, end: u64) -> u64 {
        self.first_idx.map(|f| end.saturating_sub(f)).unwrap_or(0)
    }

    fn depth_temporal(&self) -> Vec<usize> {
        self.temporal_site
            .map(|ts| self.sites[ts].members.iter().copied().filter(|&c| self.chans[c].usable).collect())
            .unwrap_or_default()
    }

    /// Per channel complexity on the latest clean stretch of `depth_window_s`.
    fn depth_complexity(&self, end: u64, p: &Params) -> Vec<ChannelDepth> {
        use crate::depth;
        let fs = self.rate;
        let wn = ((p.depth_window_s * fs) as usize).max(64);
        let have = self.depth_have(end);
        let mut channels = Vec::with_capacity(self.nch);
        for c in 0..self.nch {
            let ch = &self.chans[c];
            let name = ch.name.clone();
            let nulls = |why: Reason| ChannelDepth {
                name: name.clone(),
                why,
                lzc: Measured::null(why),
                mse: vec![Measured::null(why); p.depth_mse_scales],
                mse_ci: Measured::null(why),
                hfd: Measured::null(why),
            };
            if have < self.wlen as u64 {
                channels.push(nulls(Reason::WarmingUp));
                continue;
            }
            if !ch.usable {
                channels.push(nulls(ch.q_why));
                continue;
            }
            let Some((s0, len)) = self.joint_run(&[c], end).filter(|r| r.1 >= wn) else {
                channels.push(nulls(Reason::InsufficientClean));
                continue;
            };
            let s2 = s0 + (len - wn) as u64;
            let x: Vec<f64> = (s2..s2 + wn as u64).map(|i| ch.x.get(i) as f64).collect();
            let lzc = depth::lempel_ziv(&x).map(Measured::ok).unwrap_or(Measured::null(Reason::NotAvailable));
            let hfd = depth::higuchi_fd(&x, p.depth_hfd_kmax).map(Measured::ok).unwrap_or(Measured::null(Reason::NotAvailable));
            let xd = depth::coarse_grain(&x, p.depth_mse_decimate.max(1));
            let mse_v = depth::multiscale_entropy(&xd, p.depth_sampen_m, p.depth_sampen_r, p.depth_mse_scales);
            let mse: Vec<Measured> = mse_v.iter().map(|v| v.map(Measured::ok).unwrap_or(Measured::null(Reason::NotAvailable))).collect();
            let mse_ci = if !mse_v.is_empty() && mse_v.iter().all(|v| v.is_some()) {
                Measured::ok(mse_v.iter().map(|v| v.unwrap_or(0.0)).sum())
            } else {
                Measured::null(Reason::NotAvailable)
            };
            channels.push(ChannelDepth { name, why: Reason::Ok, lzc, mse, mse_ci, hfd });
        }
        channels
    }

    /// Phase-amplitude coupling on the temporal signal, with its chance level.
    fn depth_coupling(&self, end: u64, u: u64, p: &Params) -> Vec<CouplingPair> {
        use crate::depth;
        let fs = self.rate;
        let edges = self.band_edges();
        let temporal = self.depth_temporal();
        let pac_pairs = [(BandName::Theta, BandName::Beta), (BandName::Theta, BandName::Gamma)];
        let pac_min = (p.depth_pac_min_s * fs) as usize;
        let run = if temporal.is_empty() { None } else { self.joint_run(&temporal, end).filter(|r| r.1 >= pac_min) };
        let xs_pac = run.map(|(s0, len)| self.signal(&temporal, s0, len));
        let why_null = if self.depth_have(end) < self.wlen as u64 {
            Reason::WarmingUp
        } else if temporal.is_empty() {
            Reason::BadContact
        } else {
            Reason::InsufficientClean
        };
        let mut coupling = Vec::with_capacity(pac_pairs.len());
        for (k, (lb, hb)) in pac_pairs.iter().enumerate() {
            let res = xs_pac.as_ref().and_then(|xs| {
                let mut rng = Rng::derive(self.seed, 0xDE97, u * 8 + k as u64);
                depth::pac_test(
                    xs,
                    fs,
                    *edges.get(*lb),
                    *edges.get(*hb),
                    p.depth_pac_bins,
                    (p.depth_pac_edge_s * fs) as usize,
                    p.depth_pac_surrogates,
                    (p.depth_pac_min_shift_s * fs) as usize,
                    &mut rng,
                )
            });
            coupling.push(match res {
                Some(r) => CouplingPair {
                    phase_band: *lb,
                    amp_band: *hb,
                    mi: Measured::ok(r.mi),
                    chance: Measured::ok(r.chance_mean),
                    z: Measured::ok(r.z),
                    coupled: r.z >= p.depth_pac_z,
                },
                None => CouplingPair {
                    phase_band: *lb,
                    amp_band: *hb,
                    mi: Measured::null(why_null),
                    chance: Measured::null(why_null),
                    z: Measured::null(why_null),
                    coupled: false,
                },
            });
        }
        coupling
    }

    /// Lagged alpha synchrony of channel pairs and the Kuramoto order parameter.
    fn depth_sync(&self, end: u64, p: &Params) -> (Vec<SyncPair>, Measured) {
        use crate::depth;
        let fs = self.rate;
        let edges = self.band_edges();
        let warming = self.depth_have(end) < self.wlen as u64;
        let segn = crate::dsp::fft::next_pow2(((p.depth_sync_seg_s * fs) as usize).max(8));
        let need = segn * p.depth_sync_min_segs.max(1);
        let names: Vec<String> = self.chans.iter().map(|c| c.name.to_ascii_uppercase()).collect();
        let find = |n: &str| names.iter().position(|c| c == n);
        let mut sync = Vec::new();
        for (a, b) in [("TP9", "TP10"), ("AF7", "AF8"), ("AF7", "TP9"), ("AF8", "TP10")] {
            let (Some(ia), Some(ib)) = (find(a), find(b)) else { continue };
            let w = if warming {
                Measured::null(Reason::WarmingUp)
            } else if !self.chans[ia].usable || !self.chans[ib].usable {
                Measured::null(Reason::BadContact)
            } else {
                match self.joint_run(&[ia, ib], end).filter(|r| r.1 >= need) {
                    Some((s0, len)) => {
                        let xa = self.signal(&[ia], s0, len);
                        let xb = self.signal(&[ib], s0, len);
                        depth::wpli(&xa, &xb, fs, edges.alpha[0], edges.alpha[1], segn, p.depth_sync_min_segs)
                            .map(Measured::ok)
                            .unwrap_or(Measured::null(Reason::NotAvailable))
                    }
                    None => Measured::null(Reason::InsufficientClean),
                }
            };
            sync.push(SyncPair { a: self.chans[ia].name.clone(), b: self.chans[ib].name.clone(), wpli: w });
        }
        let usable: Vec<usize> = (0..self.nch).filter(|&c| self.chans[c].usable).collect();
        let edge = (p.depth_pac_edge_s * fs) as usize;
        let wn = ((p.depth_window_s * fs) as usize).max(64);
        let kuramoto = if warming {
            Measured::null(Reason::WarmingUp)
        } else if usable.len() < 2 {
            Measured::null(Reason::BadContact)
        } else {
            match self.joint_run(&usable, end).filter(|r| r.1 >= wn + 2 * edge) {
                Some((s0, len)) => {
                    let phases: Vec<Vec<f64>> = usable
                        .iter()
                        .map(|&c| {
                            let x = self.signal(&[c], s0, len);
                            depth::analytic_band(&x, fs, edges.alpha[0], edges.alpha[1])[edge..len - edge].iter().map(|z| z.arg()).collect()
                        })
                        .collect();
                    depth::kuramoto(&phases).map(Measured::ok).unwrap_or(Measured::null(Reason::NotAvailable))
                }
                None => Measured::null(Reason::InsufficientClean),
            }
        };
        (sync, kuramoto)
    }

    /// The alpha envelope sample of the last interval, long-range correlations, and the frame.
    fn depth_emit(&mut self, t: f64, end: u64, aperiodic: Measured, p: &Params) {
        use crate::depth;
        let fs = self.rate;
        let edges = self.band_edges();
        let have = self.depth_have(end);
        let warming = have < self.wlen as u64;
        let temporal = self.depth_temporal();
        let seg = (p.depth_update_s * fs) as usize;
        let env = if !temporal.is_empty() && seg >= 8 && have >= seg as u64 && self.clean_tail(&temporal, end, seg) >= seg {
            let n2 = crate::dsp::fft::next_pow2(seg);
            let take = if n2 == seg { seg } else { n2 / 2 };
            let xs = self.signal(&temporal, end - take as u64, take);
            depth::band_amplitude(&xs, fs, edges.alpha[0], edges.alpha[1])
        } else {
            None
        };
        self.depth_env.push_back(env);
        let cap = (p.depth_dfa_span_s / p.depth_update_s).max(1.0) as usize;
        while self.depth_env.len() > cap {
            self.depth_env.pop_front();
        }
        let vals: Vec<f64> = self.depth_env.iter().filter_map(|v| *v).collect();
        let lrtc_span_s = vals.len() as f64 * p.depth_update_s;
        let lrtc = if lrtc_span_s >= p.depth_dfa_min_s {
            let b0 = (p.depth_dfa_box_min_s / p.depth_update_s).max(4.0);
            let b1 = (p.depth_dfa_box_max_s / p.depth_update_s).max(b0 + 1.0);
            let nb = 6usize;
            let mut boxes: Vec<usize> = (0..nb).map(|k| m::round(b0 * m::pow(b1 / b0, k as f64 / (nb - 1) as f64)) as usize).collect();
            boxes.dedup();
            depth::dfa_exponent(&vals, &boxes).map(Measured::ok).unwrap_or(Measured::null(Reason::NotAvailable))
        } else {
            Measured::null(if warming { Reason::WarmingUp } else { Reason::InsufficientClean })
        };
        let part = std::mem::take(&mut self.depth_part);
        let wn = ((p.depth_window_s * fs) as usize).max(64);
        let channels = part.channels.unwrap_or_default();
        let med = |v: Vec<f64>| -> Measured {
            match m::median(&v) {
                Some(x) => Measured::ok(x),
                None => Measured::null(if warming { Reason::WarmingUp } else { Reason::InsufficientClean }),
            }
        };
        let lzc = med(channels.iter().filter_map(|c| c.lzc.v).collect());
        let mse_ci = med(channels.iter().filter_map(|c| c.mse_ci.v).collect());
        let hfd = med(channels.iter().filter_map(|c| c.hfd.v).collect());
        let (sync, kuramoto) = part.sync.unwrap_or((Vec::new(), Measured::null(Reason::WarmingUp)));
        self.out.push(Frame::Depth(Box::new(DepthFrame {
            kind: DepthKind::Depth,
            schema: SCHEMA_VERSION,
            t,
            window_s: wn as f64 / fs,
            channels,
            lzc,
            mse_ci,
            hfd,
            aperiodic,
            lrtc,
            lrtc_span_s,
            coupling: part.coupling.unwrap_or_default(),
            sync,
            kuramoto,
        })));
    }

    fn link_tracks(&mut self, t: f64, obs: Vec<Obs>, p: &Params) {
        let nt = self.tracks.len();
        let no = obs.len();
        let mut cands: Vec<(f64, usize, usize)> = Vec::new();
        for (ti, tr) in self.tracks.iter().enumerate() {
            for (oi, o) in obs.iter().enumerate() {
                let (rf, rse) = tr.ref_f();
                let d = (o.peak.f - rf).abs();
                if d <= join_dist_at(rf, o.peak.se, rse, p) {
                    cands.push((d, ti, oi));
                }
            }
        }
        cands.sort_by(|a, b| a.0.total_cmp(&b.0).then(self.tracks[a.1].id.cmp(&self.tracks[b.1].id)).then(a.2.cmp(&b.2)));
        let mut t_obs: Vec<Option<usize>> = vec![None; nt];
        let mut o_tr: Vec<Option<usize>> = vec![None; no];
        for &(_, ti, oi) in &cands {
            if t_obs[ti].is_none() && o_tr[oi].is_none() {
                t_obs[ti] = Some(oi);
                o_tr[oi] = Some(ti);
            }
        }
        let mut removed = vec![false; nt];
        // Merge: an unmatched track whose rhythm another track took. The older id survives.
        for &(_, ti, oi) in &cands {
            if t_obs[ti].is_some() || removed[ti] {
                continue;
            }
            if let Some(tj) = o_tr[oi] {
                if tj == ti || removed[tj] {
                    continue;
                }
                // Review: two tracks are merged only when they have themselves converged
                // (their own frequencies within the joining distance), not whenever one of
                // them is without a peak this window and the other's peak is in reach. The
                // old rule let the older track take a neighbouring rhythm's peak and removed
                // that rhythm's own track.
                let ((fa, sa), (fb, sb)) = (self.tracks[ti].ref_f(), self.tracks[tj].ref_f());
                if (fa - fb).abs() > join_dist_at(fa.min(fb), sa, sb, p) {
                    continue;
                }
                let (ida, idb) = (self.tracks[ti].id, self.tracks[tj].id);
                if ida < idb {
                    t_obs[ti] = Some(oi);
                    t_obs[tj] = None;
                    o_tr[oi] = Some(ti);
                    removed[tj] = true;
                    self.diag.events.push(TrackEvent::Merged { t, kept: ida, removed: idb });
                } else {
                    removed[ti] = true;
                    self.diag.events.push(TrackEvent::Merged { t, kept: idb, removed: ida });
                }
            }
        }
        // Observe.
        for ti in 0..nt {
            if removed[ti] {
                continue;
            }
            match t_obs[ti] {
                Some(oi) => self.tracks[ti].observe(t, &obs[oi]),
                None => self.tracks[ti].cur = None,
            }
        }
        // Split or new.
        let nsites = self.sites.len();
        let mut born = Vec::new();
        for (oi, o) in obs.iter().enumerate() {
            if o_tr[oi].is_some() {
                continue;
            }
            // Review: a rhythm that waxes and wanes fails persistence for a few seconds and its
            // track ends. When it comes back at the same place it is the same rhythm: the
            // track continues, with its window estimates of the last integration time (the
            // gap simply holds none) and its history. Before, every return was a new track
            // that started again from one window's uncertainty; on the lab's 120 s cascade
            // files a planted rhythm went through 3 to 6 ids, and pairs spent most of the
            // time unresolved.
            let mut best: Option<(usize, f64)> = None;
            for (di, d) in self.dormant.iter().enumerate() {
                let (rf, rse) = d.ref_f();
                let dist = (o.peak.f - rf).abs();
                if dist <= join_dist_at(rf, o.peak.se, rse, p) && best.is_none_or(|b| dist < b.1) {
                    best = Some((di, dist));
                }
            }
            if let Some((di, _)) = best {
                let mut tr = self.dormant.remove(di);
                tr.observe(t, o);
                tr.per_site = vec![None; nsites];
                self.diag.events.push(TrackEvent::Resumed { t, id: tr.id });
                born.push(tr);
                continue;
            }
            let id = self.next_track_id;
            self.next_track_id += 1;
            let from = cands.iter().find(|c| c.2 == oi).map(|c| self.tracks[c.1].id);
            match from {
                Some(f) => self.diag.events.push(TrackEvent::Split { t, from: f, new: id }),
                None => self.diag.events.push(TrackEvent::Born { t, id }),
            }
            born.push(TrackInt::new(id, t, o, nsites));
        }
        // Drop merged tracks and those past their hold.
        let mut keep = Vec::with_capacity(nt + born.len());
        for (ti, tr) in std::mem::take(&mut self.tracks).into_iter().enumerate() {
            if removed[ti] {
                continue;
            }
            if tr.cur.is_none() && t - tr.last_pass_t > p.peak_hold_s {
                self.diag.events.push(TrackEvent::Ended { t, id: tr.id });
                if p.track_resume_s > 0.0 {
                    self.dormant.push(tr);
                }
                continue;
            }
            keep.push(tr);
        }
        self.dormant.retain(|d| t - d.last_pass_t <= p.track_resume_s);
        keep.extend(born);
        keep.sort_by_key(|tr| tr.id);
        self.tracks = keep;
        if self.diag.events.len() > 10_000 {
            let d = self.diag.events.len() - 10_000;
            self.diag.events.drain(0..d);
        }
    }

    /// The second look (spec 8.8): the same peak test on the mean of the last few slow windows,
    /// for a golden cascade too weak for one window. Its chance level is computed from all of
    /// its own peaks, by the same scorer. It adds nothing to the bands or to the octave: an
    /// octave step must first be shown not to be an overtone, which needs a tracked rhythm.
    fn second_look(&mut self, t: f64, u: u64, analyses: &[Result<SiteAnalysis, Reason>], mains: &[f64], p: &Params) {
        let Some(site) = self.temporal_site else { return };
        let n = p.second_look_windows as u64;
        let every = (m::round(p.second_look_every_s / p.slow_update_s) as u64).max(1);
        // Data a reinforcement beat may have touched can never support a cascade (spec 16.3).
        if n == 0 || self.stim_slow.is_some() || self.stim_entry_block {
            self.second = SecondLook::default();
            return;
        }
        if u % every != 0 {
            return;
        }
        self.second.found = None;
        if let Ok(a) = &analyses[site] {
            self.second.windows.push_back((u, a.spec.members.clone()));
        }
        let span = n * self.nonoverlap;
        while self.second.windows.front().is_some_and(|w| u - w.0 >= span) {
            self.second.windows.pop_front();
        }
        // The windows that lie end to end, counting back from now. One may be missing.
        let used: Vec<&Vec<Member>> =
            (0..n).filter_map(|k| self.second.windows.iter().find(|w| u - w.0 == k * self.nonoverlap - (k * self.nonoverlap) % every).map(|w| &w.1)).collect();
        let peaks = if (used.len() as u64) < n.saturating_sub(1).max(1) || !analyses[site].is_ok() {
            Vec::new()
        } else {
            let one = used.iter().flat_map(|w| w.iter().map(|mb| mb.eig.len())).min().unwrap_or(0);
            // Each window is one member, so that the channels of one window stay together.
            let mut spec = SiteSpec::from_members(used.iter().flat_map(|w| w.iter().cloned()).collect());
            // The mean of n windows has n times the degrees of freedom. The background's misfit is
            // allowed what one window is allowed, in absolute terms: sqrt(n) times as many of the
            // smaller standard deviations.
            spec.k = one * used.len();
            let rt = m::sqrt(used.len() as f64);
            let pf = Params { bg_fit_max_ratio: p.bg_fit_max_ratio * rt, bg_lack_of_fit_max: p.bg_lack_of_fit_max * rt, ..p.clone() };
            match crate::spectral::fit_background(&spec.s, self.mt.df, spec.k, &pf, mains, &self.response) {
                Ok((fit, bg)) => {
                    let flat: Vec<f64> = spec.s.iter().zip(bg.iter()).map(|(s, b)| s / b).collect();
                    let ps = crate::spectral::PeakSearch { p, df: self.mt.df, mains, alpha_site: p.alpha_peak, fit: &fit, window_s: p.slow_window_s, fixed_height: Some(m::pow(10.0, 0.1 * p.second_look_min_db)) };
                    crate::spectral::find_peaks(&spec, &bg, &flat, &ps).peaks
                }
                Err(_) => Vec::new(),
            }
        };
        let hi = ratios::ratio_hi(p);
        let before = std::mem::take(&mut self.second.peaks);
        let mut taken: BTreeSet<u32> = BTreeSet::new();
        for pk in peaks.into_iter().filter(|q| q.f <= hi) {
            // The id of the tracked rhythm it is, or the one it had in the last look, or a new one.
            let near = |f: f64| (f - pk.f).abs() <= p.track_join_hz.min(p.track_join_max_rel * pk.f);
            let tracked = self.tracks.iter().filter(|tr| near(tr.ref_f().0) && !taken.contains(&tr.id)).min_by(|a, b| (a.ref_f().0 - pk.f).abs().total_cmp(&(b.ref_f().0 - pk.f).abs()));
            let seen = before.iter().filter(|b| near(b.2.f) && !taken.contains(&b.0)).min_by(|a, b| (a.2.f - pk.f).abs().total_cmp(&(b.2.f - pk.f).abs()));
            let (id, born) = match (tracked, seen) {
                (Some(tr), _) => (tr.id, tr.born_t),
                (None, Some(b)) => (b.0, b.1),
                _ => {
                    self.next_track_id += 1;
                    (self.next_track_id - 1, t)
                }
            };
            taken.insert(id);
            self.second.peaks.push((id, born, pk));
        }
        let mut scored: Vec<ScoreTrack> = self.second.peaks.iter().map(|(id, _, pk)| ScoreTrack { id: *id, f: pk.f, se: pk.se }).collect();
        if scored.len() < p.state_min_members {
            return;
        }
        scored.sort_by(|a, b| a.f.total_cmp(&b.f).then(a.id.cmp(&b.id)));
        let (none, baselines) = (BTreeSet::new(), self.baselines.clone());
        let mut ctx = ScoreCtx::new(p, &none, &baselines);
        let edges = self.band_edges();
        let bands: Vec<[f64; 2]> = BandName::ALL.iter().map(|b| *edges.get(*b)).collect();
        ctx.null_bands = ratios::clip_null_bands(&bands, p);
        let sc = ratios::score_set(&scored, &ctx);
        let cascade = sc.cascades[0].clone();
        if cascade.members.len() < p.state_min_members {
            return;
        }
        let mut rng = Rng::derive(self.seed, 0xC, scored.len() as u64);
        let [dist, _] = ratios::chance_a(&scored, &ctx, &mut rng);
        let beats = cascade.closeness.as_ref().ok().and_then(|c| dist.excess(cascade.steps, *c, p.excess_level)).is_some_and(|e| e.0 > 0.0);
        if beats {
            let threshold = ratios::static_threshold(&dist, p);
            self.second.found = Some(LookCascade { scored, cascade, stat: sc.stat[0], dist, threshold });
        }
    }

    /// Harmonic trap (spec 6.6): a pair near an integer ratio is a candidate; the upper track
    /// is marked a harmonic of the lower only when the co-movement test says so (the upper
    /// rhythm follows the lower one's movements at exactly n times), or when the lower rhythm
    /// keeps time like a clock and the two are locked at n:1 over the whole integration time
    /// (a strictly periodic waveform, which no test of movement can see). Until the test has
    /// enough data the pair is pending and kept out of scoring.
    fn detect_harmonics(&mut self, t: f64, end: u64, p: &Params) {
        let n = self.tracks.len();
        let q = self.quantum as u64;
        // Slots a quarter of an update long, so that a lower rhythm up to `harmonic_reclock_hz`
        // from the clock turns by under a fifth of a cycle at n = 3 within one.
        let sub = (q / 4).max(1);
        let nsub = q / sub;
        let slot_s = sub as f64 / self.rate;
        // This update's stretch: one update's length of samples at the middle of the slow
        // window, where the band filters have the window on both sides. Successive updates
        // tile time.
        let back = ((self.wlen as u64 / 2) / q).max(1) * q;
        let slot_end = end.saturating_sub(back);
        let slot_start = slot_end.saturating_sub(nsub * sub);
        let key = slot_end / sub;
        let trim = m::round(0.5 * self.rate) as u64;
        let keep_slots = (m::round(p.integration_s / slot_s) as u64).max(1);
        // Every candidate this update: the test's key (lower id, n), the upper id, channel,
        // the lower frequency and width; one upper track per test, the nearest to n times.
        let mut cands: BTreeMap<(u32, u32), (u32, usize, f64, f64, f64)> = BTreeMap::new();
        for i in 0..n {
            for j in 0..n {
                if i == j {
                    continue;
                }
                let (lo, hi) = (&self.tracks[i], &self.tracks[j]);
                let (Some(pl), Some(ph)) = (&lo.cur, &hi.cur) else { continue };
                if ph.f <= pl.f {
                    continue;
                }
                let r = ph.f / pl.f;
                let nn = m::round(r) as u32;
                if nn < 2 || nn as usize > p.harmonic_max_n {
                    continue;
                }
                // Review: the upper track is a candidate when it sits inside the band where
                // the harmonic would be (n times as wide as the lower rhythm), or within the
                // error of the two centres; never further than twice the alignment tolerance
                // in ratio, so a golden ratio pair (19 % from 2:1) or a 1.8 near miss is not one.
                let nf = nn as f64;
                let off = (ph.f - nf * pl.f).abs();
                let tol = (3.0 * m::sqrt(ph.se * ph.se + nf * nf * pl.se * pl.se)).max(self.mt.df).max(0.5 * nf * pl.width);
                if off > tol || m::ln(r / nf).abs() > 2.0 * p.tolerance {
                    continue;
                }
                let k = (lo.id, nn);
                if cands.get(&k).is_some_and(|c| c.4 <= off) {
                    continue;
                }
                // Channel: the one this test already reads while it is usable, otherwise where
                // the lower rhythm is strongest among channel sites.
                let kept = self.harmonics.get(&k).filter(|h| self.chans[h.chan].usable).map(|h| h.chan);
                let mut chan: Option<(usize, f64)> = None;
                for c in 0..self.nch {
                    if let Some(pk) = &lo.per_site[c] {
                        if chan.is_none_or(|b| pk.h > b.1) {
                            chan = Some((c, pk.h));
                        }
                    }
                }
                let c = match (kept, chan) {
                    (Some(c), _) => c,
                    (None, Some((c, _))) => c,
                    (None, None) => match self.sites[lo.site].members.iter().copied().find(|&c| self.chans[c].usable) {
                        Some(c) => c,
                        None => continue,
                    },
                };
                cands.insert(k, (hi.id, c, pl.f, pl.width, off));
            }
        }
        let mut tested: Vec<((u32, u32), u32, usize, f64, Vec<harmonic::Slot>)> = Vec::with_capacity(cands.len());
        for (k, (hi, c, f_lo, w_lo, _)) in cands {
            let nn = k.1;
            let f_clock = match self.harmonics.get(&k) {
                Some(h) if h.chan == c && (h.f_clock / nn as f64 - f_lo).abs() <= p.harmonic_reclock_hz => h.f_clock,
                _ => nn as f64 * f_lo,
            };
            let mut ph = Vec::new();
            if slot_start >= trim {
                if let Some((s, len)) = self.joint_run(&[c], end) {
                    if s + trim <= slot_start && slot_end + trim <= s + len as u64 {
                        let x = self.signal(&[c], s, len);
                        let sd = (w_lo / 2.3548).max(0.3);
                        let nf = nn as f64;
                        let a_lo = self.analytic.band(&x, self.rate, f_lo, sd);
                        let a_hi = self.analytic.band(&x, self.rate, nf * f_lo, nf * sd);
                        for j in 0..nsub {
                            let from = (slot_start + j * sub - s) as usize;
                            let (a, b) = harmonic::slot_phasors(&a_lo, &a_hi, s, from, from + sub as usize, nn, f_clock, self.rate);
                            ph.push(harmonic::Slot { key: (slot_start + j * sub) / sub, a, b });
                        }
                    }
                }
            }
            tested.push((k, hi, c, f_clock, ph));
        }
        let shift_min = (m::round(p.harmonic_shift_min_s / slot_s) as usize).max(1);
        let shift_step = (m::round(p.harmonic_shift_step_s / slot_s) as usize).max(1);
        let full_s = 0.9 * p.integration_s;
        let min_s = p.harmonic_min_span_s.min(full_s);
        for (k, hi, c, f_clock, ph) in tested {
            let e = self.harmonics.entry(k).or_insert_with(|| HarmonicMark {
                n: k.1,
                his: BTreeMap::new(),
                marked: false,
                decided: false,
                seen_t: t,
                chan: c,
                f_clock,
                slots: VecDeque::new(),
                last: None,
            });
            if e.chan != c || e.f_clock != f_clock {
                // A new channel or clock: the slots so far are not comparable with new ones.
                // The decision stands until the new slots say otherwise.
                e.chan = c;
                e.f_clock = f_clock;
                e.slots.clear();
            }
            e.his.insert(hi, t);
            e.seen_t = t;
            for sl in ph {
                if e.slots.back().is_none_or(|b| b.key < sl.key) {
                    e.slots.push_back(sl);
                }
            }
            while e.slots.front().is_some_and(|sl| sl.key + keep_slots <= key) {
                e.slots.pop_front();
            }
            let sl: Vec<harmonic::Slot> = e.slots.iter().copied().collect();
            e.last = harmonic::evaluate(&sl, slot_s, k.1, shift_min, shift_step, p.harmonic_clock_half_hz, nsub);
            let Some(cm) = e.last else { continue };
            let enough = cm.span_s >= min_s;
            let full = cm.span_s >= full_s;
            let ex = cm.excess();
            let periodic = cm.clock >= p.harmonic_clock_min && cm.lock >= p.harmonic_periodic_lock;
            let periodic_hold = cm.clock >= p.harmonic_clock_release && cm.lock >= p.harmonic_periodic_release;
            if (enough && ex >= p.harmonic_comove_mark) || (full && periodic) {
                e.marked = true;
                e.decided = true;
            } else if e.marked {
                if enough && ex < p.harmonic_comove_release && !periodic_hold {
                    e.marked = false;
                }
            } else if !e.decided && ((full && !periodic) || (enough && ex < p.harmonic_comove_release && !periodic_hold)) {
                // Not a harmonic: no co-movement over the full integration time and nothing
                // periodic, or clearly none (under the release level) and nothing that keeps
                // clock time over the shorter span.
                e.decided = true;
            }
        }
        // A test with no upper track in its band for a whole slow window marks nothing.
        for h in self.harmonics.values_mut() {
            if h.marked && t - h.seen_t > p.slow_window_s {
                h.marked = false;
            }
        }
        let keep_s = p.integration_s.max(2.0 * p.slow_window_s);
        let ids: BTreeSet<u32> = self.tracks.iter().map(|t| t.id).collect();
        // A test whose band has held no upper track for a while is dropped, and so is its decision.
        let known = |id: &u32| ids.contains(id) || self.dormant.iter().any(|d| d.id == *id);
        self.harmonics.retain(|(lo, _), h| known(lo) && (h.marked || t - h.seen_t <= keep_s));
        for h in self.harmonics.values_mut() {
            h.his.retain(|id, seen| known(id) && t - *seen <= keep_s);
        }
    }

    /// The confirmed alpha track harmony is anchored on (spec 8.7): a track confirmed in this
    /// update, with an integrated frequency inside the alpha band and not marked a harmonic
    /// of another track. The one nearest where the clocks were last set, if it is within the
    /// reclock distance; otherwise the tallest.
    fn harmony_alpha(&self, p: &Params) -> Option<(u32, f64, f64)> {
        let mut best: Option<(u32, f64, f64, f64)> = None;
        let mut near: Option<(u32, f64, f64, f64)> = None;
        for tr in &self.tracks {
            let (Some(pk), Some((f, se))) = (&tr.cur, tr.f_int) else { continue };
            if self.band_of(f) != BandName::Alpha {
                continue;
            }
            if self.harmonics.values().any(|h| h.marked && h.his.contains_key(&tr.id)) {
                continue;
            }
            if best.is_none_or(|b| pk.h > b.3) {
                best = Some((tr.id, f, se, pk.h));
            }
            if let Some(r) = self.harmony.alpha_ref {
                let d = (f - r).abs();
                if d <= p.harmony_reclock_hz && near.is_none_or(|b| d < b.3) {
                    near = Some((tr.id, f, se, d));
                }
            }
        }
        near.or(best).map(|b| (b.0, b.1, b.2))
    }

    /// Whether the muscle band (5.3), averaged over the readings that overlap the session
    /// times `ta..tb`, is within `db` of channel `c`'s resting level. False when there is no
    /// resting level or no reading. (One reading is one periodogram and scatters by a
    /// quarter of its value; the 6 dB flag of 5.3 judges single readings, this judges their mean.)
    fn muscle_quiet(&self, c: usize, ta: f64, tb: f64, db: f64) -> bool {
        let ch = &self.chans[c];
        let Some(r) = ch.musc_ref.filter(|r| *r > 0.0) else { return false };
        let lim = r * m::pow(10.0, db / 10.0);
        // A reading at time t covers the half second before it.
        let (mut sum, mut n) = (0.0, 0usize);
        for &(t, pw) in ch.recent_musc.iter().rev() {
            if t < ta {
                break;
            }
            if t <= tb + 0.5 {
                sum += pw;
                n += 1;
            }
        }
        n > 0 && sum / n as f64 <= lim
    }

    /// Harmony (spec 8.7): phase lock of alpha-anchored triplets whose clocks sum.
    fn harmony_update(&mut self, t: f64, end: u64, u: u64, p: &Params) -> Harmony {
        let defs = harmony_defs(p);
        let place_grid = harmony_place_grid(p);
        if self.harmony.tri.len() != defs.len() {
            self.harmony.tri = vec![HarmonyTri::default(); defs.len()];
        }
        let q = self.quantum as u64;
        let slot_s = q as f64 / self.rate;
        let temporal = [self.tp9, self.tp10];
        let sd = p.harmony_band_sd_hz;
        let available = p.harmony_enabled && temporal.iter().any(|c| c.is_some()) && (!self.frontal.is_empty() || !p.harmony_watchdog);
        let alpha = if available { self.harmony_alpha(p) } else { None };
        // Why nothing can be measured now, if so.
        let mut why = if !available {
            Reason::NotAvailable
        } else if alpha.is_none() {
            Reason::NotConfirmed
        } else {
            Reason::Ok
        };

        if let Some((_, fa, _)) = alpha {
            // A different alpha: a different set of bands. The slots so far are not these bands.
            if self.harmony.alpha_ref.is_none_or(|r| (fa - r).abs() > p.harmony_reclock_hz) {
                if self.harmony.alpha_ref.is_some() {
                    for tr in self.harmony.tri.iter_mut() {
                        *tr = HarmonyTri::default();
                    }
                }
                self.harmony.alpha_ref = Some(fa);
            }
            // This update's slot: centred in the slow window, where the flags are final.
            let back = ((self.wlen as u64 / 2) / q).max(1) * q;
            let half = harmony::gabor_half(sd, p.harmony_window_sds, self.rate) as u64;
            let ctr = end.saturating_sub(back + q / 2);
            let key = ctr / q;
            let first = self.first_idx.unwrap_or(0);
            let in_reach = ctr >= first + half && ctr + half < end;
            let (ta, tb) = ((ctr.saturating_sub(half)) as f64 / self.rate, (ctr + half) as f64 / self.rate);
            let clean = |c: usize| -> bool {
                let ch = &self.chans[c];
                ch.usable && (ctr - half..=ctr + half).all(|i| ch.flags.contains(i) && ch.flags.get(i) & flag::GATED == 0)
            };
            let watch = in_reach && (!p.harmony_watchdog || self.frontal.iter().all(|&c| clean(c)));
            let watch_quiet = !p.harmony_watchdog || self.frontal.iter().all(|&c| self.muscle_quiet(c, ta, tb, p.harmony_muscle_db));
            let mut any_usable = false;
            for (ci, c) in temporal.iter().enumerate() {
                let Some(c) = *c else { continue };
                any_usable |= self.chans[c].usable;
                if !watch || !clean(c) {
                    continue;
                }
                let quiet = watch_quiet && self.muscle_quiet(c, ta, tb, p.harmony_muscle_db);
                let x: Vec<f64> = (ctr - half..=ctr + half).map(|i| self.chans[c].x.get(i) as f64).collect();
                // Each band is read once, however many triplets share it.
                let mut cache: Vec<(f64, f64, C)> = Vec::new();
                let mut wins: Vec<(f64, Vec<f64>)> = Vec::new();
                let mut band = |f: f64, bsd: f64| -> C {
                    if let Some(hit) = cache.iter().find(|e| e.0 == f && e.1 == bsd) {
                        return hit.2;
                    }
                    if !wins.iter().any(|w| w.0 == bsd) {
                        let h = (harmony::gabor_half(bsd, p.harmony_window_sds, self.rate) as u64).min(half) as usize;
                        wins.push((bsd, harmony::gabor_window(h, bsd, self.rate)));
                    }
                    let win = &wins.iter().find(|w| w.0 == bsd).expect("just made").1;
                    let v = harmony::gabor_with(&x, half as usize, win, f, self.rate);
                    cache.push((f, bsd, v));
                    v
                };
                for (d, tri) in defs.iter().zip(self.harmony.tri.iter_mut()) {
                    let (c1, c2) = (d.parents[0] * fa, d.parents[1] * fa);
                    let c3 = c1 + c2;
                    if c3 > p.harmony_muscle_above_hz && !quiet {
                        continue;
                    }
                    let top_sd = if d.parents[0] == d.parents[1] { 2.0 * sd } else { core::f64::consts::SQRT_2 * sd };
                    let (a1, a2, a3) = (band(c1, sd), band(c2, sd), band(c3, top_sd));
                    if let Some(sl) = harmony::slot(key, a1, a2, a3) {
                        if tri.slots[ci].back().is_none_or(|b| b.key < key) {
                            tri.slots[ci].push_back(sl);
                            tri.dirty = true;
                            // Where along the spacings this lock sits: the same product at each.
                            let lower = d.kind == HarmonyKind::GoldenLower;
                            if lower || d.kind == HarmonyKind::GoldenMiddle {
                                let t: Vec<C> = place_grid
                                    .iter()
                                    .map(|&r| {
                                        let g = r * fa;
                                        if lower {
                                            a3 * band(g, sd).conj() * band(fa - g, sd).conj()
                                        } else {
                                            band(fa + g, top_sd) * band(g, sd).conj() * a2.conj()
                                        }
                                    })
                                    .collect();
                                if let Some(pl) = harmony::place_slot(key, t) {
                                    tri.places[ci].push_back(pl);
                                }
                            }
                        }
                    }
                }
            }
            if !any_usable {
                why = Reason::BadContact;
            } else if p.harmony_watchdog && !self.frontal.iter().all(|&c| self.chans[c].usable) {
                // The watchdog cannot see: nothing is taken, and the reason says so.
                why = Reason::BadContact;
            }
        }

        // Age out, refresh the statistics, run the marked states.
        let key_now = end.saturating_sub(((self.wlen as u64 / 2) / q).max(1) * q + q / 2) / q;
        let keep = (m::round(p.harmony_span_s / slot_s) as u64).max(1);
        let refresh = (m::round(p.harmony_refresh_s / slot_s) as u64).max(1);
        let shift_min = (m::round(p.harmony_shift_min_s / slot_s) as usize).max(1);
        let shift_step = (m::round(p.harmony_shift_step_s / slot_s) as usize).max(1);
        for tri in self.harmony.tri.iter_mut() {
            for sl in tri.slots.iter_mut() {
                while sl.front().is_some_and(|s| s.key + keep <= key_now) {
                    sl.pop_front();
                    tri.dirty = true;
                }
            }
            for sl in tri.places.iter_mut() {
                while sl.front().is_some_and(|s| s.key + keep <= key_now) {
                    sl.pop_front();
                }
            }
            if tri.dirty && u % refresh == 0 {
                let a: Vec<harmony::Slot> = tri.slots[0].iter().copied().collect();
                let b: Vec<harmony::Slot> = tri.slots[1].iter().copied().collect();
                tri.stat = harmony::evaluate([&a, &b], slot_s, shift_min, shift_step);
                // Read from the channels the lock was read from.
                let use_ch = tri.stat.map(|st| st.used).unwrap_or([false; 2]);
                let [pa, pb] = &tri.places;
                let at = harmony::place(
                    [&mut pa.iter().filter(|_| use_ch[0]), &mut pb.iter().filter(|_| use_ch[1])],
                    place_grid.len(),
                );
                tri.spacing = at.map(|k| place_grid[0] + k * p.harmony_place_step);
                tri.dirty = false;
            }
            // The marked state runs on the lock in multiples of chance when it can be judged:
            // alpha confirmed, the span behind it, the shifted copies not locked themselves.
            // A lock that some shifted copy matches counts as none.
            let judged = tri
                .stat
                .filter(|st| why == Reason::Ok && st.span_s >= p.harmony_lock_min_span_s.max(p.harmony_min_span_s) && st.steadiness < p.harmony_steady)
                .map(|st| if st.excess() > 0.0 { st.times_chance() } else { 0.0 });
            tri.sm.update_dwell(t, judged, Some(p.harmony_enter), Some(p.harmony_exit), p.harmony_dwell_s, p.harmony_exit_dwell_s, !available);
        }

        // Output.
        // The best lock among the controls that are locked now. A golden row is broadband while
        // that is a large share of its own lock: what locks every spacing alike is not this one.
        let control_lock = defs
            .iter()
            .zip(self.harmony.tri.iter())
            .filter(|(d, tr)| d.kind == HarmonyKind::Control && tr.sm.active)
            .filter_map(|(_, tr)| tr.stat.map(|st| st.lock))
            .fold(None, |a: Option<f64>, b| Some(a.map_or(b, |a| a.max(b))));
        for (d, tri) in defs.iter().zip(self.harmony.tri.iter_mut()) {
            let golden = matches!(d.kind, HarmonyKind::GoldenLower | HarmonyKind::GoldenMiddle);
            tri.broadband = match (golden && tri.sm.active, control_lock, tri.stat) {
                (true, Some(c), Some(st)) => c >= st.lock * if tri.broadband { p.harmony_broadband_exit } else { p.harmony_broadband_enter },
                _ => false,
            };
            // The free rhythm's share of alpha, as the ratio of the row's two upper rhythms.
            let gold = d.ratio;
            tri.elsewhere = golden && tri.sm.active && {
                let lim = if tri.elsewhere { p.harmony_place_enter } else { p.harmony_place_exit };
                harmony_ratio(d.kind, tri.spacing).is_none_or(|r| (r - gold).abs() > lim)
            };
        }
        let marked_harmonic = |lo: u32, hi: u32| self.harmonics.iter().any(|((l, _), h)| *l == lo && h.marked && h.his.contains_key(&hi));
        let mut out: Vec<HarmonyTriplet> = Vec::with_capacity(defs.len());
        for (d, tri) in defs.iter().zip(self.harmony.tri.iter()) {
            let nw = |w: Reason| Measured::null(w);
            let (clocks, members) = match alpha {
                Some((_, fa, _)) => {
                    let (c1, c2) = (d.parents[0] * fa, d.parents[1] * fa);
                    let cl = [c1, c2, c1 + c2];
                    let top_sd = if d.parents[0] == d.parents[1] { 2.0 * sd } else { core::f64::consts::SQRT_2 * sd };
                    let mem: Vec<HarmonyMember> = cl
                        .iter()
                        .enumerate()
                        .map(|(i, &f)| {
                            let reach = if i == 2 { top_sd } else { sd };
                            let hit = self
                                .tracks
                                .iter()
                                .filter(|tr| tr.cur.is_some())
                                .filter_map(|tr| tr.f_int.map(|(fi, se)| (tr.id, fi, se)))
                                .filter(|(_, fi, _)| (fi - f).abs() <= reach)
                                .min_by(|a, b| (a.1 - f).abs().total_cmp(&(b.1 - f).abs()).then(a.0.cmp(&b.0)));
                            HarmonyMember { f, track: hit.map(|h| h.0), track_f: hit.map(|h| Measured::with_se(h.1, h.2)).unwrap_or(nw(Reason::NotConfirmed)) }
                        })
                        .collect();
                    (Some(cl), mem)
                }
                None => (None, Vec::new()),
            };
            let ids: Vec<u32> = members.iter().filter_map(|mb| mb.track).collect();
            let one_waveform = ids.iter().any(|&lo| ids.iter().any(|&hi| hi != lo && marked_harmonic(lo, hi)));
            let span_slots = {
                let (a, b) = (tri.slots[0].len(), tri.slots[1].len());
                match tri.stat {
                    Some(st) => st.span_s,
                    None => a.max(b) as f64 * slot_s,
                }
            };
            let channels: Vec<String> = match tri.stat {
                Some(st) => (0..2).filter(|&i| st.used[i]).filter_map(|i| temporal[i]).map(|c| self.chans[c].name.clone()).collect(),
                None => Vec::new(),
            };
            let broadband = tri.broadband;
            let (state, twhy) = match (why, tri.stat) {
                (w, _) if w != Reason::Ok => (HarmonyState::Null, w),
                (_, None) => (HarmonyState::Building, Reason::WarmingUp),
                (_, Some(st)) if st.span_s < p.harmony_min_span_s => (HarmonyState::Building, Reason::WarmingUp),
                (_, Some(st)) if st.steadiness >= p.harmony_steady => (HarmonyState::Steady, Reason::Ok),
                (_, Some(_)) if tri.sm.active && broadband => (HarmonyState::Broadband, Reason::Ok),
                (_, Some(_)) if tri.sm.active && tri.elsewhere => (HarmonyState::OtherSpacing, Reason::Ok),
                (_, Some(_)) if tri.sm.active => (HarmonyState::Locked, Reason::Ok),
                (_, Some(_)) => (HarmonyState::NotLocked, Reason::Ok),
            };
            let locked = tri.sm.active && !broadband && !tri.elsewhere;
            let spacing = match (d.kind, state) {
                (HarmonyKind::GoldenLower | HarmonyKind::GoldenMiddle, HarmonyState::Locked | HarmonyState::Broadband | HarmonyState::OtherSpacing) => {
                    harmony_ratio(d.kind, tri.spacing).map(Measured::ok).unwrap_or(nw(Reason::Unresolved))
                }
                (HarmonyKind::GoldenLower | HarmonyKind::GoldenMiddle, _) => nw(Reason::NotConfirmed),
                _ => nw(Reason::NotAvailable),
            };
            // The numbers: null when nothing can be measured now; the level only over the minimum span.
            let (level, lock, lock_shifted, excess, chance, times_chance, percentile) = match (state, tri.stat) {
                (HarmonyState::Null, _) => (nw(twhy), nw(twhy), nw(twhy), nw(twhy), nw(twhy), nw(twhy), nw(twhy)),
                (_, None) => {
                    let w = Reason::WarmingUp;
                    (nw(w), nw(w), nw(w), nw(w), nw(w), nw(w), nw(w))
                }
                (st8, Some(st)) => {
                    // No level while building, and none for a steady row: its lock stands above
                    // its shifted copies by an accident of constant phases, not by a relation.
                    let lv = match st8 {
                        HarmonyState::Building => nw(Reason::WarmingUp),
                        HarmonyState::Steady => nw(Reason::Unresolved),
                        _ => Measured::ok(st.level()),
                    };
                    (lv, Measured::ok(st.lock), Measured::ok(st.lock_shifted), Measured::ok(st.excess()), Measured::ok(st.chance), Measured::ok(st.times_chance()), Measured::ok(st.percentile))
                }
            };
            out.push(HarmonyTriplet {
                kind: d.kind,
                ratio: d.ratio,
                clocks,
                members,
                state,
                why: twhy,
                locked,
                locked_since: if locked { tri.sm.since_t } else { None },
                level,
                spacing,
                lock,
                lock_shifted,
                excess,
                chance,
                times_chance,
                percentile,
                span_s: span_slots,
                channels,
                one_waveform,
            });
        }
        let controls = out.split_off(4);
        let mut it = out.into_iter();
        let (lower, middle, ol, om) = (it.next().unwrap(), it.next().unwrap(), it.next().unwrap(), it.next().unwrap());
        Harmony {
            alpha: alpha.map(|(_, f, se)| Measured::with_se(f, se)).unwrap_or(Measured::null(if available { Reason::NotConfirmed } else { Reason::NotAvailable })),
            alpha_track: alpha.map(|a| a.0),
            lower,
            middle,
            octave: HarmonyOctave { lower: ol, middle: om },
            controls,
        }
    }

    /// The pairs kept out of octave alignment and cascades (spec 6.6), each with why: marked
    /// harmonic, pending (in a harmonic's band and not yet decided), or two harmonics, or
    /// candidate harmonics, of one fundamental (2f and 3f are one waveform, and their ratio of
    /// 1.5 is no relationship between rhythms).
    fn harmonic_states(&self, t: f64, p: &Params) -> BTreeMap<(u32, u32), HarmonicState> {
        let key = |a: u32, b: u32| if a < b { (a, b) } else { (b, a) };
        let mut out = BTreeMap::new();
        let mut by_base: BTreeMap<u32, Vec<u32>> = BTreeMap::new();
        let live = |id: u32| self.tracks.iter().any(|t| t.id == id);
        for (&(lo, _), h) in self.harmonics.iter() {
            for (&hi, &seen) in h.his.iter() {
                if !live(hi) {
                    continue;
                }
                if h.marked {
                    out.insert(key(lo, hi), HarmonicState::Marked);
                    by_base.entry(lo).or_default().push(hi);
                } else if !h.decided && t - seen <= p.slow_window_s {
                    // Pending while the upper track has been in the band within a slow window
                    // (a broad rhythm's window estimate leaves the band now and then).
                    out.entry(key(lo, hi)).or_insert(HarmonicState::Pending);
                    by_base.entry(lo).or_default().push(hi);
                }
            }
        }
        // Pending also covers a pair that sits at an integer ratio by its integrated
        // frequencies and has no decided test behind it (a track just born or just resumed).
        for (i, a) in self.tracks.iter().enumerate() {
            for b in self.tracks.iter().skip(i + 1) {
                let (Some((fa, _)), Some((fb, _))) = (a.f_int, b.f_int) else { continue };
                let (lo, hi, r) = if fa <= fb { (a.id, b.id, fb / fa) } else { (b.id, a.id, fa / fb) };
                let nn = m::round(r);
                if nn < 2.0 || nn as usize > p.harmonic_max_n || m::ln(r / nn).abs() > 2.0 * p.tolerance {
                    continue;
                }
                let decided = self.harmonics.get(&(lo, nn as u32)).is_some_and(|h| h.decided || h.marked);
                if !decided {
                    out.entry(key(lo, hi)).or_insert(HarmonicState::Pending);
                    by_base.entry(lo).or_default().push(hi);
                }
            }
        }
        for ups in by_base.values_mut() {
            ups.sort_unstable();
            ups.dedup();
            for (i, a) in ups.iter().enumerate() {
                for b in &ups[i + 1..] {
                    if a != b {
                        out.entry(key(*a, *b)).or_insert(HarmonicState::Family);
                    }
                }
            }
        }
        out
    }

    /// The harmonic test of a pair for the frame (either order of ids), if it has one.
    fn harmonic_test_out(&self, a: u32, b: u32, state: Option<HarmonicState>) -> Option<HarmonicTest> {
        let h = self.harmonics.iter().find(|((lo, _), h)| (*lo == a && h.his.contains_key(&b)) || (*lo == b && h.his.contains_key(&a))).map(|(_, h)| h);
        if h.is_none() && state.is_none() {
            return None;
        }
        let st = state.unwrap_or(HarmonicState::NotHarmonic);
        let none = |why| Measured::null(why);
        let (span_s, lock, lock_shifted, clock) = match h.and_then(|h| h.last) {
            Some(c) => (c.span_s, Measured::ok(c.lock), Measured::ok(c.lock_shifted), Measured::ok(c.clock)),
            None => {
                let w = if h.is_some() { Reason::WarmingUp } else { Reason::NotAvailable };
                (0.0, none(w), none(w), none(w))
            }
        };
        Some(HarmonicTest { state: st, n: h.map(|h| h.n), span_s, lock, lock_shifted, clock })
    }

    #[allow(clippy::type_complexity)]
    fn score(&mut self, t: f64, u: u64, p: &Params) -> (Vec<PairScore>, PhiOctave<Cascade>, States) {
        // Tracks above `ratio_search_hi_hz` are output but never paired (spec 8.1).
        let ratio_hi = ratios::ratio_hi(p);
        let mut scored: Vec<ScoreTrack> =
            self.tracks.iter().filter_map(|tr| tr.f_int.filter(|v| v.0 <= ratio_hi).map(|(f, se)| ScoreTrack { id: tr.id, f, se })).collect();
        scored.sort_by(|a, b| a.f.total_cmp(&b.f).then(a.id.cmp(&b.id)));
        let harm_states = self.harmonic_states(t, p);
        let harm: BTreeSet<(u32, u32)> = harm_states.keys().copied().collect();
        let baselines = self.baselines.clone();
        let mut ctx = ScoreCtx::new(p, &harm, &baselines);
        // Chance A places each surrogate inside the band in force for its real track.
        let edges = self.band_edges();
        let bands: Vec<[f64; 2]> = BandName::ALL.iter().map(|b| *edges.get(*b)).collect();
        ctx.null_bands = ratios::clip_null_bands(&bands, p);
        let sc = ratios::score_set(&scored, &ctx);

        // Chance refresh: every chance_refresh_s, or when the scored set changes.
        let sig: Vec<u32> = {
            let mut v: Vec<u32> = scored.iter().map(|s| s.id).collect();
            v.sort();
            v
        };
        let refresh_every = (m::round(p.chance_refresh_s / p.slow_update_s) as u64).max(1);
        if !self.chance.valid || sig != self.chance.sig {
            self.chance.set_at = u;
        }
        let need_refresh = !self.chance.valid || sig != self.chance.sig || u - self.chance.at_update >= refresh_every;
        if need_refresh {
            self.diag.chance_refreshes += 1;
            self.chance.valid = true;
            self.chance.sig = sig;
            self.chance.at_update = u;
            if scored.len() >= 2 {
                // The same random placements at every refresh while the scored set is the
                // same: the generator is seeded from the update at which the set last
                // changed. The chance level then moves only when something measured moved (a
                // track's uncertainty, its band, the harmonic marks), not with fresh draws.
                let mut rng = Rng::derive(self.seed, 0xA, self.chance.set_at);
                let a = ratios::chance_a(&scored, &ctx, &mut rng);
                self.chance.thr_a = [ratios::static_threshold(&a[0], p), ratios::static_threshold(&a[1], p)];
                self.chance.a = Some(a);
            } else {
                self.chance.a = None;
                self.chance.thr_a = [None, None];
            }
            let us = p.slow_update_s;
            let need = (p.chance_b_need_s() / us) as usize;
            let min_lag = (m::round(p.chance_b_min_lag_s / us) as usize).max(1);
            let by_id: BTreeMap<u32, &TrackInt> = self.tracks.iter().map(|t| (t.id, t)).collect();
            let hists: Vec<ratios::History> = scored
                .iter()
                .filter_map(|s| by_id.get(&s.id).map(|tr| ratios::History { id: tr.id, f: &tr.hist_f, se: &tr.hist_se }))
                .collect();
            let shortest = hists.iter().map(|h| h.f.len()).min().unwrap_or(0);
            if scored.len() >= 2
                && hists.len() == scored.len()
                && shortest >= need.max(2 * min_lag + 2)
                && ratios::chance_b_feasible(p, hists.len(), shortest, min_lag)
            {
                self.diag.chance_b_refreshes += 1;
                let mut rng = Rng::derive(self.seed, 0xB, u);
                let step = (m::round(1.0 / us) as usize).max(1);
                let span = hists.iter().map(|h| h.f.len()).min().unwrap().min((p.chance_b_span_s / us) as usize);
                let dwell_steps = (m::ceil(p.dwell_s / (step as f64 * us)) as usize).max(1);
                let b = ratios::chance_b(&hists, &ctx, &mut rng, min_lag, step, span, dwell_steps, step as f64 * us);
                self.chance.thr_b = b.thresholds;
                self.chance.b = Some(b.dists);
                self.chance.b_p_floor = ratios::chance_b_p_floor(p, shortest as f64 * us);
            } else {
                self.chance.b = None;
                self.chance.thr_b = [None, None];
            }
        }

        // Pairs.
        let pairs_out: Vec<PairScore> = sc
            .pairs
            .iter()
            .map(|pr| {
                let targets = TargetMap::from_fn(|tg| {
                    let ti = ratios::target_index(tg);
                    let unres = Reason::Unresolved;
                    PairTargetScore {
                        miss: Measured::with_se(pr.miss[ti], pr.sx),
                        closeness: pr.closeness[ti].map(Measured::ok).unwrap_or(Measured::null(unres)),
                        log_evidence: pr.log_ev[ti].map(Measured::ok).unwrap_or(Measured::null(unres)),
                        aligned: pr.aligned[ti],
                    }
                });
                let ratio = m::exp(pr.x);
                let (lo, hi) = (scored[pr.lo].id, scored[pr.hi].id);
                let key = if lo < hi { (lo, hi) } else { (hi, lo) };
                PairScore {
                    lo,
                    hi,
                    log_ratio: Measured::with_se(pr.x, pr.sx),
                    ratio: Measured::with_se(ratio, ratio * pr.sx),
                    harmonic: pr.harmonic,
                    harmonic_test: self.harmonic_test_out(lo, hi, harm_states.get(&key).copied()),
                    targets,
                }
            })
            .collect();

        // Cascades. The second look stands in for golden only while the first holds no cascade.
        let look = if sc.cascades[0].members.len() < p.state_min_members { self.second.found.take() } else { None };
        let mut casc: Vec<Cascade> = Vec::with_capacity(2);
        for (ci, target) in [CascadeTarget::Phi, CascadeTarget::Octave].into_iter().enumerate() {
            let lk = if ci == 0 { look.as_ref() } else { None };
            let cr = lk.map_or(&sc.cascades[ci], |l| &l.cascade);
            let scored = lk.map_or(&scored, |l| &l.scored);
            let dist_a = lk.map(|l| &l.dist).or(self.chance.a.as_ref().map(|d| &d[ci]));
            let dist_b = if lk.is_some() { None } else { self.chance.b.as_ref().map(|d| &d[ci]) };
            let steps = cr.steps;
            // held_s: time since the cascade first had at least this many steps without a break.
            let hs = &mut self.held_since[ci];
            if hs.len() < steps + 1 {
                hs.resize(steps + 1, None);
            }
            for (k, slot) in hs.iter_mut().enumerate() {
                if k >= 1 && k <= steps {
                    if slot.is_none() {
                        *slot = Some(t);
                    }
                } else {
                    *slot = None;
                }
            }
            let held_s = if steps >= 1 { hs[steps].map(|s0| t - s0).unwrap_or(0.0) } else { 0.0 };
            let obs_c = cr.closeness.ok();
            // Each level carries the chance line (spec 8.5): the closeness only `excess_level`
            // of surrogates reach (`ref_closeness`).
            let level_a = match dist_a {
                Some(d) => d.level(steps, obs_c, p.excess_level),
                None => ChanceLevel::null(if scored.len() < 2 { Reason::NotConfirmed } else { Reason::WarmingUp }),
            };
            let level_b = match dist_b {
                Some(d) => {
                    // A history of a few correlation times cannot support a small p-value.
                    let mut lv = d.level(steps, obs_c, p.excess_level);
                    let floor = self.chance.b_p_floor;
                    // A history too short to support a percentile that small has no such line.
                    if floor > p.excess_level {
                        lv.ref_closeness = Measured::null(Reason::WarmingUp);
                    }
                    for pm in [&mut lv.p, &mut lv.p_steps] {
                        if let Some(v) = pm.v {
                            pm.v = Some(v.max(floor));
                        }
                    }
                    lv
                }
                None => ChanceLevel::null(if scored.len() < 2 { Reason::NotConfirmed } else { Reason::WarmingUp }),
            };
            // Excess alignment (spec 8.5): above zero only when the observed cascade beats all
            // but a fraction `excess_level` of the surrogates. Null where there is no observed
            // closeness or no chance distribution, and for chance B while its history cannot
            // support a percentile that small.
            let excess = |dist: Option<&ratios::NullDist>, lv: &ChanceLevel, p_floor: f64| -> Measured {
                match (obs_c, dist) {
                    (None, _) => Measured::null(cr.closeness.err().unwrap_or(Reason::NotAvailable)),
                    (Some(_), None) => Measured::null(lv.closeness.why),
                    (Some(_), Some(_)) if p_floor > p.excess_level => Measured::null(Reason::WarmingUp),
                    (Some(c), Some(d)) => match d.excess(steps, c, p.excess_level) {
                        Some((ex, _)) => Measured::ok(ex),
                        None => Measured::null(lv.closeness.why),
                    },
                }
            };
            let excess_a = excess(dist_a, &level_a, 0.0);
            let excess_b = excess(dist_b, &level_b, self.chance.b_p_floor);
            let closeness = match cr.closeness {
                Ok(c) => Measured::ok(c),
                Err(w) => Measured::null(w),
            };
            casc.push(Cascade {
                target,
                tracks: cr.members.iter().map(|&i| scored[i].id).collect(),
                steps: steps as u32,
                skipped: cr.skipped.iter().map(|&i| scored[i].id).collect(),
                closeness,
                held_s,
                excess_a,
                excess_b,
                chance: ChancePair { a: level_a, b: level_b },
            });
        }
        let oct = casc.pop().unwrap();
        let phi = casc.pop().unwrap();

        // States.
        let mut st: Vec<AlignedState> = Vec::with_capacity(2);
        for (ci, target) in [CascadeTarget::Phi, CascadeTarget::Octave].into_iter().enumerate() {
            let lk = if ci == 0 { look.as_ref() } else { None };
            let enter = match p.state_chance.as_str() {
                _ if lk.is_some() => lk.and_then(|l| l.threshold),
                "b" => self.chance.thr_b[ci],
                "both" => match (self.chance.thr_a[ci], self.chance.thr_b[ci]) {
                    (Some(a), Some(b)) => Some(a.max(b)),
                    (Some(a), None) => Some(a),
                    _ => None,
                },
                _ => self.chance.thr_a[ci],
            };
            // Review: the threshold is a quantile of the chance statistic, and when chance can
            // hardly reach the target at all (a theta and a beta track, say) that quantile is
            // far below zero. "Closer than chance" is then still nowhere near the target. The
            // state needs evidence for the target, not only less evidence against it.
            let enter = enter.map(|e| e.max(p.state_min_evidence));
            let exit = enter.map(|e| e - p.state_hysteresis);
            let stat = lk.map_or(sc.stat[ci], |l| l.stat);
            // With no usable channel at this moment there is no current evidence: a state may not
            // start (an integrated statistic alone must not switch one on while the signal is lost),
            // and one that is on starts its exit dwell. The same goes for a cascade that is short of
            // members: one well-matched pair can carry the statistic, and a pair is not a cascade.
            let members = if ci == 0 { phi.tracks.len() } else { oct.tracks.len() };
            let enough = members >= p.state_min_members;
            let stat_now = if enough && self.chans.iter().any(|c| c.usable) { stat.ok() } else { None };
            // A frame tagged by a reinforcement beat is no evidence for or against a state
            // (spec 16.3): the state machine is held as it is and decides again from the
            // first untagged frame.
            // After the tag ends the integrated statistic still holds beat-on data for an
            // integration time. Until that has passed a state may continue or end, but may
            // not start: data touched by a beat can never switch a state on.
            if self.stim_slow.is_none() {
                let enter_now = if self.stim_entry_block { None } else { enter };
                self.states[ci].update_dwell(t, stat_now, enter_now, exit, p.dwell_s, p.exit_dwell_s, self.tracks.is_empty());
            }
            let sm = &self.states[ci];
            st.push(AlignedState {
                target,
                active: sm.active,
                for_s: sm.since_t.map(|s| t - s).unwrap_or(0.0),
                stat: Measured::from_result(stat),
                enter_at: enter,
                exit_at: exit,
            });
        }
        let so = st.pop().unwrap();
        let sp = st.pop().unwrap();
        // The latest look stands until the next one is due.
        if self.second.found.is_none() {
            self.second.found = look;
        }
        // The combined state: both at once. No statistic of its own.
        let both_now = sp.active && so.active;
        if self.both.1.is_none() || both_now != self.both.0 {
            self.both = (both_now, Some(t));
        }
        let both = BothState { active: both_now, for_s: self.both.1.map(|s0| t - s0).unwrap_or(0.0) };
        (pairs_out, PhiOctave { phi, octave: oct }, States { phi: sp, octave: so, both })
    }

    /// Compare side A (site `sa`, channels `ca`) with side B for every track present on both.
    #[allow(clippy::too_many_arguments)]
    fn compare_sites(&mut self, sa: usize, sb: usize, ca: &[usize], cb: &[usize], end: u64, p: &Params) -> Vec<SiteComparison> {
        let mut out = Vec::new();
        if ca.is_empty() || cb.is_empty() {
            return out;
        }
        let both: Vec<usize> = ca.iter().chain(cb.iter()).copied().collect();
        let run = self.joint_run(&both, end);
        let trim = m::round(0.5 * self.rate) as usize;
        let seg = crate::dsp::fft::next_pow2((m::round(p.compare_wpli_seg_s * self.rate) as usize).max(8));
        // Epochs overlap by half: a shift of whole epochs is `seg / 2` samples per step.
        let min_shift = m::ceil(p.compare_min_shift_s * self.rate / (seg / 2) as f64) as usize;
        let sig = run.map(|(s, len)| (self.signal(ca, s, len), self.signal(cb, s, len)));
        let items: Vec<(u32, Peak, Peak, f64)> = self
            .tracks
            .iter()
            .filter_map(|tr| match (&tr.per_site[sa], &tr.per_site[sb]) {
                (Some(a), Some(b)) => Some((tr.id, a.clone(), b.clone(), tr.cur.as_ref().map(|c| c.f).unwrap_or(tr.last_f))),
                _ => None,
            })
            .collect();
        for (id, pa, pb, f) in items {
            let freq_diff = Measured::with_se(pa.f - pb.f, m::sqrt(pa.se * pa.se + pb.se * pb.se));
            let (balance, wpli, wpli_chance) = match &sig {
                Some((xa, xb)) => {
                    let sd = ((pa.width + pb.width) / 2.0 / 2.3548).max(0.3);
                    let za = self.analytic.band(xa, self.rate, f, sd);
                    let zb = self.analytic.band(xb, self.rate, f, sd);
                    let (aa, ab) = (compare::mean_amp(&za, trim), compare::mean_amp(&zb, trim));
                    let bal = if aa + ab > 0.0 { Measured::ok((aa - ab) / (aa + ab)) } else { Measured::null(Reason::Weak) };
                    // Lagged locking in a band around the track (spec 9), with its chance
                    // level from whole-epoch shifts through the same code.
                    let hb = p.compare_wpli_half_band_hz.max((pa.width + pb.width) / 4.0);
                    match compare::wpli_epochs(xa, xb, self.rate, f - hb, f + hb, seg, p.compare_wpli_min_epochs, min_shift) {
                        Some(r) => (bal, Measured::ok(r.wpli), Measured::ok(r.chance)),
                        None => (bal, Measured::null(Reason::InsufficientClean), Measured::null(Reason::InsufficientClean)),
                    }
                }
                None => (Measured::null(Reason::InsufficientClean), Measured::null(Reason::InsufficientClean), Measured::null(Reason::InsufficientClean)),
            };
            // Review, December 2026: `locking_excess` (phase locking over a circular time
            // shift) read low for steady rhythms and counted the shared reference as
            // locking; `match` was built on it and drove hurricane symmetry. Both are
            // retired: null, `not_available`. No summary replaces `match` until one has
            // been validated on a real headset.
            let na = Measured::null(Reason::NotAvailable);
            out.push(SiteComparison { track: id, freq_diff, balance, locking_excess: na, match_: na, wpli, wpli_chance });
        }
        out
    }

    fn sync_trackers(&mut self, p: &Params) {
        let fp = FastParams {
            rate: self.rate,
            block: self.fast_block,
            delay_limit_s: p.fast_delay_limit_s,
            lost_lock_s: p.lost_lock_s,
            relock_s: p.fast_relock_s,
            lock_se: p.fast_lock_se,
            amp_floor: p.fast_amp_floor,
        };
        let ids: BTreeSet<u32> = self.tracks.iter().map(|t| t.id).collect();
        self.trackers.retain(|id, _| ids.contains(id));
        for tr in &self.tracks {
            let centre = tr.cur.as_ref().map(|c| c.f).unwrap_or(tr.last_f);
            let site = tr.site;
            let bg = self.site_bg[site].map(|b| b.at(centre)).unwrap_or(0.0);
            let w = m::TAU * centre / self.rate;
            let c0 = self.sites[site].members[0];
            let ch = &self.chans[c0];
            let mut gd = ch.hp.group_delay_samples(w);
            if let Some(n) = &ch.notch {
                gd += n.group_delay_samples(w);
            }
            // The notches on the headset's own lines are left out: a rhythm is many times wider than
            // they are, so they delay none of it beyond a sliver either side of the line.
            for f in &ch.lp100 {
                gd += f.group_delay_samples(w);
            }
            let target = TrackTarget { centre_hz: centre, se_hz: tr.last_se, width_hz: tr.last_width, bg_psd: bg, cond_delay_s: gd / self.rate };
            match self.trackers.get_mut(&tr.id) {
                Some((s, t)) => {
                    *s = site;
                    t.retune(&target);
                }
                None => {
                    self.trackers.insert(tr.id, (site, Box::new(DemodTracker::new(fp, &target))));
                }
            }
        }
    }

    fn site_output(&self, s: usize, a: &Result<SiteAnalysis, Reason>, edges: &BandMap<[f64; 2]>, p: &Params) -> SiteSpectrum {
        let name = self.sites[s].name.clone();
        let df_out = p.spectrum_out_df_hz;
        let fixed = Self::fixed_band_edges();
        match a {
            Err(w) => SiteSpectrum {
                site: name,
                why: *w,
                f0: p.spectrum_out_lo_hz,
                df: df_out,
                psd: Vec::new(),
                flat: Vec::new(),
                bg_exponent: Measured::null(*w),
                bg_offset: Measured::null(*w),
                k: 0,
                bands: spectral::null_bands(*w),
                bands_fixed: spectral::null_bands(*w),
            },
            Ok(an) => {
                let df = self.mt.df;
                let nout = (m::floor((p.spectrum_out_hi_hz - p.spectrum_out_lo_hz) / df_out + 1e-9) as usize) + 1;
                let bins: Vec<usize> = (0..nout)
                    .map(|i| (m::round((p.spectrum_out_lo_hz + i as f64 * df_out) / df) as usize).min(an.spec.s.len() - 1))
                    .collect();
                match an.bg_fit {
                    Ok(fit) => SiteSpectrum {
                        site: name,
                        why: Reason::Ok,
                        f0: p.spectrum_out_lo_hz,
                        df: df_out,
                        psd: bins.iter().map(|&b| an.spec.s[b] as f32).collect(),
                        flat: bins.iter().map(|&b| an.flat[b] as f32).collect(),
                        bg_exponent: Measured::with_se(fit.exponent, fit.exponent_se),
                        bg_offset: Measured::with_se(fit.offset, fit.offset_se),
                        k: an.spec.k as u32,
                        bands: BandMap::from_fn(|b| {
                            let [lo, hi] = *edges.get(b);
                            spectral::band_summary(&an.spec, &an.bg, df, lo, hi)
                        }),
                        bands_fixed: BandMap::from_fn(|b| {
                            let [lo, hi] = *fixed.get(b);
                            spectral::band_summary(&an.spec, &an.bg, df, lo, hi)
                        }),
                    },
                    Err(w) => SiteSpectrum {
                        site: name,
                        why: w,
                        f0: p.spectrum_out_lo_hz,
                        df: df_out,
                        psd: Vec::new(),
                        flat: Vec::new(),
                        bg_exponent: Measured::null(w),
                        bg_offset: Measured::null(w),
                        k: an.spec.k as u32,
                        bands: BandMap::from_fn(|b| {
                            let [lo, hi] = *edges.get(b);
                            let mut bs = spectral::band_summary(&an.spec, &an.spec.s, df, lo, hi);
                            bs.above_bg_db = Measured::null(w);
                            bs
                        }),
                        bands_fixed: BandMap::from_fn(|b| {
                            let [lo, hi] = *fixed.get(b);
                            let mut bs = spectral::band_summary(&an.spec, &an.spec.s, df, lo, hi);
                            bs.above_bg_db = Measured::null(w);
                            bs
                        }),
                    },
                }
            }
        }
    }

    fn track_output(&self, tr: &TrackInt, t: f64, p: &Params) -> Track {
        let nc = Reason::NotConfirmed;
        let state = match &tr.cur {
            None => TrackState::Fading,
            Some(_) if t - tr.born_t < p.track_new_s => TrackState::New,
            Some(_) => TrackState::Confirmed,
        };
        let harmonic_of = self
            .harmonics
            .iter()
            .filter(|(_, h)| h.his.contains_key(&tr.id) && h.marked)
            .min_by_key(|((lo, _), h)| (h.n, *lo))
            .map(|((lo, _), h)| HarmonicOf { id: *lo, n: h.n });
        let fref = tr.cur.as_ref().map(|c| c.f).or(tr.f_int.map(|v| v.0)).unwrap_or(tr.last_f);
        Track {
            id: tr.id,
            state,
            site: self.sites[tr.site].name.clone(),
            freq: tr.cur.as_ref().map(|c| Measured::with_se(c.f, c.se)).unwrap_or(Measured::null(nc)),
            freq_integrated: tr.f_int.map(|(f, se)| Measured::with_se(f, se)).unwrap_or(Measured::null(nc)),
            height_db: tr.cur.as_ref().map(|c| Measured::opt_se(c.h_db(), c.h_db_se)).unwrap_or(Measured::null(nc)),
            width_hz: tr.cur.as_ref().map(|c| Measured::ok(c.width)).unwrap_or(Measured::null(nc)),
            age_s: t - tr.born_t,
            band: self.band_of(fref),
            harmonic_of,
            heights: (0..self.sites.len())
                .map(|s| SiteHeight {
                    site: self.sites[s].name.clone(),
                    height_db: match (&tr.per_site[s], self.site_why[s]) {
                        (Some(pk), _) => Measured::opt_se(pk.h_db(), pk.h_db_se),
                        (None, Reason::Ok) => Measured::null(nc),
                        (None, why) => Measured::null(why),
                    },
                })
                .collect(),
            low_confidence: fref < p.low_confidence_below_hz,
            at_stimulus: self.stim_slow.is_some_and(|s| {
                let near = |f: f64| (fref - f).abs() <= p.reinforce_at_stimulus_hz;
                near(s.rate_hz) || near(2.0 * s.rate_hz)
            }),
        }
    }
}
