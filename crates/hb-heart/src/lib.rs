//! Hurricane Brain heart and breath engine (spec section 13).
//!
//! Pure library: no I/O, no clocks, no threads. Deterministic: the same inputs in the same order
//! give byte-identical frames, on native and wasm32 (all transcendental functions come from `libm`;
//! random numbers only for surrogates, from the configured seed).
//!
//! Inputs: chest strap intervals (`push_rr`), headset optical pulse (`push_ppg`), slow brain series
//! for coupling (`push_brain`), the breath pacer (`set_pacer`), the baseline window
//! (`mark_baseline`) and the pulse-artifact flag (`set_suspect_artifact`).
//! Output: `HeartFrame`s from `drain()`: one whenever beats are detected, and at least once a
//! second (`frame_max_interval_s`) once any input has arrived.
//!
//! Headset inputs (headset features A): the movement sensor (`push_motion`) gates the pulse sensor
//! and drives body stillness, head position and breathing from movement; raw EEG (`set_eeg_layout`,
//! `push_eeg`) drives the automatic pulse-artifact check for coupling; `mark_calibration` (or
//! `mark_baseline` when no calibration was marked) sets the window that body zones and heart rate
//! zones are relative to; `set_pacer_pattern` gives the pacer as in/hold/out/hold seconds.

pub mod beats;
pub mod coherence;
pub mod coupling;
pub mod dsp;
pub mod hrv;
pub mod optics;
pub mod params;
pub mod ppg;
pub mod state;
pub mod types;
pub mod accel_breath;
pub mod body;
pub mod hr_zone;
pub mod motion;
pub mod position;
pub mod pulse_artifact;
pub mod vagal;
pub mod link;
pub mod ceps;

pub use params::{HeartParams, ParamValue};
pub use optics::{Optics, OpticsEngine};
pub use types::{Beat, Coupling, HeartFrame, HeartKind, HeartSource, HighHrv, Measured, Reason, SCHEMA_VERSION};
pub use types::{
    Body, BodyZone, BreathSource, EventKind, HarmonyBand, HrZone, HrZoneKind, MotionInfo, PacerOut, PacerSegment, Position,
    PositionLabel, PositionTotals, PulseLeak, Respiration, ZoneEvent,
};

use beats::{BeatSeries, RrClock};
use hrv::{SeriesKind, TimeDomain};
use ppg::PpgDetector;
use state::HighState;
use std::collections::BTreeMap;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Engine configuration.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct HeartConfig {
    /// Seed for surrogates. Stored with the session.
    pub seed: u64,
    pub params: HeartParams,
}

impl HeartConfig {
    /// Defaults with overrides by name (unknown names are an error).
    pub fn with_overrides(seed: u64, overrides: &BTreeMap<String, ParamValue>) -> Result<Self, String> {
        Ok(HeartConfig { seed, params: HeartParams::with_overrides(overrides)? })
    }
}

#[derive(Debug, Clone, Default)]
struct BrainSeries {
    /// Grid index (round(t * resample_hz)) -> value; None is a null from the EEG engine.
    vals: BTreeMap<i64, Option<f64>>,
    suspect_artifact: bool,
}

pub struct HeartEngine {
    p: HeartParams,
    seed: u64,
    start_t: Option<f64>,
    now: f64,
    last_frame_t: Option<f64>,

    rr_clock: RrClock,
    strap: BeatSeries,
    ppg: PpgDetector,
    ppg_beats: BeatSeries,
    ppg_last_pulse: Option<f64>,
    /// Session time of the newest optical sample pushed (for the reason of a null heart rate).
    ppg_arrived_t: Option<f64>,

    emitted_strap: u64,
    emitted_ppg: u64,

    brain: BTreeMap<String, BrainSeries>,
    pacer: Option<(f64, f64)>,
    high: HighState,

    coupling: Vec<types::Coupling>,
    coupling_slot: Option<i64>,

    out: Vec<HeartFrame>,

    optics: OpticsEngine,
    // ---- headset package A ----
    motion: motion::MotionTracker,
    body: body::BodyState,
    position: position::PositionState,
    hr_zone: hr_zone::HrZoneState,
    pacer_pattern: Option<accel_breath::Pacer>,
    harmony: accel_breath::Harmony,
    calibration_explicit: bool,
    leak: pulse_artifact::PulseLeakDetector,
    leak_out: Vec<types::PulseLeak>,
    accel_slot: Option<i64>,
    accel: Option<accel_breath::AccelBreath>,
    link: Option<link::LinkEeg>,
    link_nch: usize,
    link_out: Vec<link::LinkFrame>,
}

impl HeartEngine {
    pub fn new(config: HeartConfig) -> Self {
        HeartEngine {
            p: config.params,
            seed: config.seed,
            start_t: None,
            now: f64::NEG_INFINITY,
            last_frame_t: None,
            rr_clock: RrClock::default(),
            strap: BeatSeries::default(),
            ppg: PpgDetector::new(),
            ppg_beats: BeatSeries::default(),
            ppg_last_pulse: None,
            ppg_arrived_t: None,
            emitted_strap: 0,
            emitted_ppg: 0,
            brain: BTreeMap::new(),
            pacer: None,
            high: HighState::default(),
            coupling: Vec::new(),
            coupling_slot: None,
            out: Vec::new(),
            optics: OpticsEngine::new(),
            motion: motion::MotionTracker::new(),
            body: body::BodyState::default(),
            position: position::PositionState::default(),
            hr_zone: hr_zone::HrZoneState::default(),
            pacer_pattern: None,
            harmony: accel_breath::Harmony::default(),
            calibration_explicit: false,
            leak: pulse_artifact::PulseLeakDetector::default(),
            leak_out: Vec::new(),
            accel_slot: None,
            accel: None,
            link: None,
            link_nch: 0,
            link_out: Vec::new(),
        }
    }

    pub fn version(&self) -> &'static str {
        VERSION
    }

    /// The parameter set in force, by name.
    pub fn params(&self) -> BTreeMap<String, ParamValue> {
        self.p.to_map()
    }

    pub fn param_struct(&self) -> &HeartParams {
        &self.p
    }

    /// Number of times the strap clock re-anchored after lost intervals.
    pub fn strap_lost_events(&self) -> u64 {
        self.rr_clock.lost_events
    }

    /// PPG channel currently used for pulse detection (None when no channel passes quality).
    pub fn ppg_active_channel(&self) -> Option<usize> {
        self.ppg.active_channel()
    }

    /// The band-passed pulse signal of the channel in use over (t0, t1], for the display
    /// trace of a wave frame. Empty when there is no pulse (see `PpgDetector::trace`).
    pub fn pulse_trace(&self, t0: f64, t1: f64) -> Vec<f32> {
        self.ppg.trace(self.p.ppg_rate_hz, t0, t1)
    }

    /// Latest quality per PPG channel (None before the first analysis or on a dropout).
    pub fn ppg_quality(&self) -> &[Option<f64>] {
        &self.ppg.quality
    }

    // -----------------------------------------------------------------------
    // Inputs
    // -----------------------------------------------------------------------

    /// Chest strap beat-to-beat intervals, ms; `t` is the session time the notification arrived.
    /// A notification may carry zero, one or several intervals.
    pub fn push_rr(&mut self, t: f64, rr_ms: &[f32]) {
        if !t.is_finite() {
            return;
        }
        self.advance(t, true);
        let placed = self.rr_clock.push(&self.p, t, rr_ms);
        for (tb, rr, contiguous) in placed.iter().copied() {
            self.strap.push(&self.p, tb, rr, contiguous);
        }
        if !placed.is_empty() {
            self.emit(self.now);
        }
    }

    /// Headset optical pulse at `ppg_rate_hz`, interleaved by channel; `t_first` is the session
    /// time of the first sample.
    pub fn push_ppg(&mut self, t_first: f64, interleaved: &[f32], n_channels: usize) {
        if !t_first.is_finite() || n_channels == 0 {
            return;
        }
        let n = interleaved.len() / n_channels;
        if n == 0 {
            return;
        }
        let t_last = t_first + (n - 1) as f64 / self.p.ppg_rate_hz;
        self.ppg_arrived_t = Some(self.ppg_arrived_t.map_or(t_last, |a| a.max(t_last)));
        self.advance(t_last, false);
        if self.p.ppg_motion_gate != 0.0 {
            self.ppg.gates = self.motion.gates.iter().copied().collect();
        }
        let pulses = self.ppg.push(&self.p, t_first, interleaved, n_channels);
        self.optics.push(&self.p, t_first, interleaved, n_channels);
        let before = self.ppg_beats.total;
        for pl in pulses {
            if let Some(prev) = self.ppg_last_pulse {
                let ibi = (pl.t - prev) * 1000.0;
                self.ppg_beats.push(&self.p, pl.t, ibi, pl.contiguous);
            }
            self.ppg_last_pulse = Some(pl.t);
        }
        if self.ppg_beats.total > before && self.source_at(self.now) == HeartSource::HeadsetPpg {
            self.emit(self.now);
        }
    }

    /// One sample of a slow brain series (about 4 Hz), e.g. "alpha.above_bg_db@temporal".
    /// `None` means the EEG engine reported null at that time.
    pub fn push_brain(&mut self, t: f64, name: &str, value: Option<f64>) {
        if !t.is_finite() {
            return;
        }
        self.advance(t, false);
        let g = (t * self.p.resample_hz).round() as i64;
        let s = self.brain.entry(name.to_string()).or_default();
        s.vals.insert(g, value.filter(|v| v.is_finite()));
        let keep_from = g - ((self.p.coupling_window_s + 60.0) * self.p.resample_hz) as i64;
        while let Some((&k, _)) = s.vals.iter().next() {
            if k >= keep_from {
                break;
            }
            s.vals.remove(&k);
        }
    }

    /// Mark a brain series as suspected pulse artifact (spec 13). Its coupling is then null with
    /// reason `artifact` and `suspect_artifact: true`.
    pub fn set_suspect_artifact(&mut self, name: &str, suspect: bool) {
        self.brain.entry(name.to_string()).or_default().suspect_artifact = suspect;
    }

    /// Breath pacer rate in breaths per minute, or None when off. The pacer is a guide, not a
    /// measurement; adherence restarts its window whenever the rate changes.
    pub fn set_pacer(&mut self, bpm: Option<f64>) {
        let bpm = bpm.filter(|b| b.is_finite() && *b > 0.0);
        match (self.pacer, bpm) {
            (Some((old, _)), Some(new)) if old == new => {}
            (_, Some(new)) => {
                let since = self.now.max(self.start_t.unwrap_or(0.0));
                self.pacer = Some((new, since));
                // A plain rate is the even pattern: breathe in for half the cycle, out for half.
                self.pacer_pattern = accel_breath::Pacer::new(30.0 / new, 0.0, 30.0 / new, 0.0, since);
                self.harmony.reset(since);
            }
            (_, None) => {
                self.pacer = None;
                self.pacer_pattern = None;
            }
        }
    }

    /// Breath pacer as a pattern: breathe in, hold, breathe out, hold, in seconds (box 4-4-4-4,
    /// balanced 4-0-4-0, 4-7-8-0, ...). None turns the pacer off; an invalid pattern (a negative or
    /// non-finite part, or zero in or out) is ignored. The same pattern again keeps the running cycle.
    /// Pacer adherence and harmony use the pattern's rate, 60 / (in + hold + out + hold).
    pub fn set_pacer_pattern(&mut self, pattern: Option<[f64; 4]>) {
        let Some([a, b, c, d]) = pattern else {
            self.set_pacer(None);
            return;
        };
        let since = self.now.max(self.start_t.unwrap_or(0.0));
        let Some(pc) = accel_breath::Pacer::new(a, b, c, d, since) else { return };
        if self.pacer_pattern.is_some_and(|old| old.same_pattern(&pc)) {
            return;
        }
        self.pacer = Some((pc.bpm(), since));
        self.pacer_pattern = Some(pc);
        self.harmony.reset(since);
    }

    /// The pacer pattern in force: [in, hold, out, hold] seconds.
    pub fn pacer_pattern(&self) -> Option<[f64; 4]> {
        self.pacer_pattern.map(|p| [p.in_s, p.hold_in_s, p.out_s, p.hold_out_s])
    }

    /// Movement sensor sample: accelerometer in g, gyroscope in deg/s, at session time t.
    /// Gates the pulse sensor and drives body, position and breathing from movement.
    pub fn push_motion(&mut self, t: f64, acc: [f32; 3], gyro: [f32; 3]) {
        if !t.is_finite() || acc.iter().chain(gyro.iter()).any(|v| !v.is_finite()) {
            return;
        }
        if self.motion.last_t.is_some_and(|lt| t < lt) {
            return;
        }
        // Seconds that ended at or before t are final: fold them in before frames up to t are made.
        let done = self.motion.close_before(&self.p, t);
        for s in done {
            self.body.push_second(&self.p, s);
            let still = self.body.is_still();
            self.position.push_second(&self.p, &s, still);
        }
        self.advance(t, false);
        let a = [acc[0] as f64, acc[1] as f64, acc[2] as f64];
        let g = [gyro[0] as f64, gyro[1] as f64, gyro[2] as f64];
        self.motion.push(&self.p, t, a, g);
        self.motion.prune(&self.p, t);
        if let Some(lk) = self.link.as_mut() {
            lk.push_motion(t, a, g, &self.p);
        }
    }

    /// EEG channel names and rate, for the automatic pulse-artifact check. Call before `push_eeg`.
    pub fn set_eeg_layout(&mut self, channels: Vec<String>, rate_hz: f64) {
        self.link_nch = channels.len();
        self.link = (self.p.link_enabled != 0.0 && rate_hz > 0.0 && !channels.is_empty())
            .then(|| link::LinkEeg::with_layout(rate_hz, &self.p, &channels));
        self.leak.set_layout(channels, rate_hz);
    }

    /// Raw EEG (interleaved by channel, microvolts) for the pulse-artifact check. Produces no frames
    /// and does not advance the clock.
    pub fn push_eeg(&mut self, first_index: u64, samples: &[f32]) {
        if self.p.pulse_leak_auto != 0.0 {
            self.leak.push(&self.p, first_index, samples);
        }
        self.push_link_eeg(first_index, samples);
    }

    /// The brain-heart link: each completed 4 Hz EEG sample gives one link frame, computed against
    /// the current heart source's interval series (`drain_link`).
    fn push_link_eeg(&mut self, first_index: u64, samples: &[f32]) {
        let Some(mut lk) = self.link.take() else { return };
        let n = self.link_nch.max(1);
        let p = self.p.clone();
        for (i, fr) in samples.chunks_exact(n).enumerate() {
            let Some(t) = lk.push(first_index + i as u64, fr, &p) else { continue };
            let source = self.source_at(t);
            let (name, series) = match source {
                HeartSource::ChestStrap => ("chest_strap", Some(&self.strap)),
                HeartSource::HeadsetPpg => ("headset_ppg", Some(&self.ppg_beats)),
                HeartSource::None => ("none", None),
            };
            let heart = match series {
                Some(s) => hrv::window_series(&p, &s.beats, s.first_t, t, p.link_window_s).map(|r| (r.g0, r.v)),
                None => Err(Reason::NoData),
            };
            let f = lk.compute(&p, self.seed, link::LinkInputs { t, source: name, heart });
            self.link_out.push(f);
        }
        self.link = Some(lk);
    }

    /// The EEG carrier for the phi^9 bridge (the live alpha peak, Hz) at session time t.
    pub fn set_eeg_carrier(&mut self, t: f64, hz: Option<f64>) {
        if let Some(lk) = self.link.as_mut() {
            lk.set_carrier(t, hz);
        }
    }

    /// Stop the brain-heart link (a session with no heart sensor: every value would be null).
    pub fn disable_link(&mut self) {
        self.link = None;
    }

    /// Brain-heart link frames made since the last call, in time order.
    pub fn drain_link(&mut self) -> Vec<link::LinkFrame> {
        std::mem::take(&mut self.link_out)
    }

    /// Set the calibration window that body zones and heart rate zones are relative to (the
    /// session's calibration minute). Takes precedence over `mark_baseline`.
    pub fn mark_calibration(&mut self, t0: f64, t1: f64) {
        self.calibration_explicit = true;
        self.body.mark_calibration(t0, t1);
        self.hr_zone.mark_calibration(t0, t1);
    }

    pub fn clear_calibration(&mut self) {
        self.calibration_explicit = false;
        self.body.clear_calibration();
        self.hr_zone.clear_calibration();
    }

    /// Set the baseline window for the high variability state. May be called before, during or
    /// after the window; thresholds are fixed once frame time passes t1.
    pub fn mark_baseline(&mut self, t0: f64, t1: f64) {
        self.high.mark_baseline(t0, t1);
        self.optics.mark_baseline(t0, t1);
        if !self.calibration_explicit {
            self.body.mark_calibration(t0, t1);
            self.hr_zone.mark_calibration(t0, t1);
        }
    }

    pub fn clear_baseline(&mut self) {
        self.high.clear_baseline();
        self.optics.clear_baseline();
    }

    /// Names of the optical channels in `push_ppg` order (the stream description's `ppg.channels`).
    /// Enables the optics analysis (`HeartFrame.optics`) when wavelengths are recognised.
    pub fn set_optics_channels<S: AsRef<str>>(&mut self, names: &[S]) {
        self.optics.set_channels(names);
    }

    /// Motion flag for the optics, effective from `t` (movement sensor or EEG motion artifact).
    pub fn set_optics_motion(&mut self, t: f64, moving: bool) {
        self.optics.set_motion(t, moving);
    }

    /// Optics baseline only (the heart baseline is unchanged).
    pub fn mark_optics_baseline(&mut self, t0: f64, t1: f64) {
        self.optics.mark_baseline(t0, t1);
    }

    /// Effort marking for the optics focus score (None: every valid second counts).
    pub fn set_optics_effort(&mut self, effort: Option<bool>) {
        self.optics.set_effort(effort);
    }

    /// All frames produced since the last call, in time order.
    pub fn drain(&mut self) -> Vec<HeartFrame> {
        std::mem::take(&mut self.out)
    }

    // -----------------------------------------------------------------------
    // Clock and frames
    // -----------------------------------------------------------------------

    fn advance(&mut self, t: f64, beat_frame_follows: bool) {
        if self.start_t.is_none() {
            self.start_t = Some(t);
            self.now = t;
            if !beat_frame_follows {
                self.emit(t);
            }
            return;
        }
        let step = self.p.frame_max_interval_s;
        if let Some(mut last) = self.last_frame_t {
            loop {
                let next = last + step;
                let due = if beat_frame_follows { next < t } else { next <= t };
                if !due {
                    break;
                }
                self.now = self.now.max(next);
                self.emit(next);
                last = next;
            }
        }
        self.now = self.now.max(t);
    }

    fn source_at(&self, t: f64) -> HeartSource {
        if self.strap.last_t().is_some_and(|lt| t - lt <= self.p.strap_fresh_s) {
            HeartSource::ChestStrap
        } else if self.ppg_beats.last_t().is_some_and(|lt| t - lt <= self.p.ppg_fresh_s) {
            HeartSource::HeadsetPpg
        } else {
            HeartSource::None
        }
    }

    fn emit(&mut self, t: f64) {
        let f = self.compute_frame(t);
        self.last_frame_t = Some(t);
        self.out.push(f);
    }

    fn compute_frame(&mut self, t: f64) -> HeartFrame {
        let p = self.p.clone();
        let source = self.source_at(t);
        let keep = p.coupling_window_s.max(p.spec_window_s).max(p.hrv_window_s) + 60.0;
        self.strap.prune(t - keep);
        self.ppg_beats.prune(t - keep);

        let series = match source {
            HeartSource::ChestStrap => Some(&self.strap),
            HeartSource::HeadsetPpg => Some(&self.ppg_beats),
            HeartSource::None => None,
        };

        let beats: Vec<Beat> = match source {
            HeartSource::ChestStrap => self.strap.since(self.emitted_strap),
            HeartSource::HeadsetPpg => self.ppg_beats.since(self.emitted_ppg),
            HeartSource::None => &[],
        }
        .iter()
        .map(|b| Beat { t: b.t, ibi_ms: b.ibi_ms, flagged: b.flagged })
        .collect();
        self.emitted_strap = self.strap.total;
        self.emitted_ppg = self.ppg_beats.total;

        let hrv_clean_s = series.map_or(0.0, |s| hrv::clean_seconds(s.window(t - p.hrv_window_s, t), p.hrv_window_s));
        let none_why = if series.is_none() { self.no_source_reason(t) } else { Reason::NoData };
        let (hr, td, fd, pacer) = match series {
            None => {
                let m = Measured::null(none_why);
                (m, TimeDomain { rmssd: m, sdnn: m, corrected_fraction: 0.0 }, hrv::FreqDomain::null(none_why), {
                    if self.pacer.is_some() {
                        m
                    } else {
                        Measured::null(Reason::NotAvailable)
                    }
                })
            }
            Some(s) => {
                let hr = hrv::heart_rate(s.window(t - p.hr_window_s, t));
                let td = hrv::time_domain(&p, s.first_t, t, s.window(t - p.hrv_window_s, t));
                let fd = hrv::freq_domain(&p, &s.beats, s.first_t, t);
                let pa = hrv::pacer_adherence(&p, &s.beats, s.first_t, t, self.pacer);
                (hr, td, fd, pa)
            }
        };

        let second_order = match series {
            None => ceps::SecondOrder::null(none_why),
            Some(s) => ceps::compute(&p, &s.beats, s.first_t, t),
        };
        let (vag, coh) = match series {
            None => (vagal::Vagal::null(none_why), coherence::Coherence::null(none_why)),
            Some(s) => (vagal::compute(&p, &s.beats, s.first_t, t, td.rmssd), coherence::compute(&p, &s.beats, s.first_t, t)),
        };

        let measure = match p.high_hrv_measure.as_str() {
            "sdnn" => td.sdnn,
            "lf_power" => fd.lf,
            "hf_power" => fd.hf,
            "resonance_strength" => fd.resonance_strength,
            _ => td.rmssd,
        };
        let high_hrv = self.high.update(&p, t, measure);

        // Coupling, recomputed every coupling_update_s.
        let slot = (t / p.coupling_update_s).floor() as i64;
        if self.coupling_slot != Some(slot) {
            self.coupling_slot = Some(slot);
            self.leak_out = self.compute_leak(t, source, slot);
            self.coupling = self.compute_coupling(t, source);
        }

        // ---- headset package A ----
        let ext = self.headset_blocks(t, source, hr, fd.breath_bpm, fd.breath_phase);

        HeartFrame {
            kind: HeartKind::Heart,
            schema: SCHEMA_VERSION,
            t,
            source,
            beats,
            hr_bpm: hr,
            rmssd_ms: td.rmssd,
            hrv_clean_s,
            sdnn_ms: td.sdnn,
            lf_power: fd.lf,
            hf_power: fd.hf,
            resonance_hz: fd.resonance_hz,
            resonance_strength: fd.resonance_strength,
            breath_bpm: fd.breath_bpm,
            breath_phase: fd.breath_phase,
            pacer_adherence: pacer,
            corrected_fraction: td.corrected_fraction,
            high_hrv,
            coupling: self.coupling.clone(),
            optics: {
                let brain: Vec<(&str, &BTreeMap<i64, Option<f64>>, bool)> =
                    self.brain.iter().map(|(k, b)| (k.as_str(), &b.vals, b.suspect_artifact)).collect();
                self.optics.frame(&p, self.seed, t, &brain)
            },
            ppg_quality: ext.ppg_quality,
            ppg_channel: ext.ppg_channel,
            motion: ext.motion,
            body: ext.body,
            position: ext.position,
            respiration: ext.respiration,
            hr_zone: ext.hr_zone,
            pulse_leak: self.leak_out.clone(),
            rsa_bpm: ext.rsa_bpm,
            vagal: vag,
            coherence: coh,
            second_order,
        }
    }

    /// Why no heart source is in use at `t`. `NoData` only when no heart data is arriving at all;
    /// while the optical stream is arriving: `Artifact` during a motion gate, `Weak` when every
    /// pulse channel was analysed and none passes the quality bar (sensor off the skin, too
    /// faint), otherwise `WarmingUp` (the first window is filling or pulses are being confirmed).
    fn no_source_reason(&self, t: f64) -> Reason {
        let p = &self.p;
        let optical = self.ppg_arrived_t.is_some_and(|a| t - a <= p.ppg_fresh_s);
        if !optical {
            return Reason::NoData;
        }
        if self.motion.present() && self.motion.is_gated(t) {
            return Reason::Artifact;
        }
        if self.ppg.active_channel().is_none() && self.ppg.quality.iter().any(|q| q.is_some()) {
            return Reason::Weak;
        }
        Reason::WarmingUp
    }

    fn series_of(&self, source: HeartSource) -> Option<&BeatSeries> {
        match source {
            HeartSource::ChestStrap => Some(&self.strap),
            HeartSource::HeadsetPpg => Some(&self.ppg_beats),
            HeartSource::None => None,
        }
    }

    fn compute_leak(&self, t: f64, source: HeartSource, slot: i64) -> Vec<types::PulseLeak> {
        let p = &self.p;
        match self.series_of(source) {
            Some(s) if p.pulse_leak_auto != 0.0 && self.leak.active() => {
                let bt: Vec<f64> = s.window(t - p.pulse_leak_window_s, t).iter().map(|b| b.t).collect();
                self.leak.compute(p, self.seed, slot, &bt, t)
            }
            _ => Vec::new(),
        }
    }

    fn headset_blocks(&mut self, t: f64, source: HeartSource, hr: Measured, heart_bpm: Measured, heart_phase: Measured) -> HeadsetBlocks {
        let p = self.p.clone();
        let present = self.motion.present();
        let gated = present && self.motion.moving_now;
        // Pulse quality: best channel.
        let best = self.ppg.quality.iter().filter_map(|q| *q).fold(None::<f64>, |a, q| Some(a.map_or(q, |x| x.max(q))));
        let ppg_quality = if self.ppg.quality.is_empty() {
            Measured::null(Reason::NoData)
        } else if present && self.motion.is_gated(t) {
            Measured::null(Reason::Artifact)
        } else {
            match best {
                Some(q) => Measured::ok(q),
                None => Measured::null(Reason::WarmingUp),
            }
        };
        let motion = types::MotionInfo { present, gated, gated_s_60: self.motion.gated_s_60(t) };
        let body = self.body.frame(t, present);
        let position = self.position.frame(t);

        // Breathing from movement, recomputed once per whole second.
        let aslot = t.floor() as i64;
        if self.accel_slot != Some(aslot) || self.accel.is_none() {
            self.accel_slot = Some(aslot);
            self.accel = Some(accel_breath::estimate(&p, &self.motion.grid, t, self.body.is_still(), present));
        }
        let accel = self.accel.unwrap();
        let (bpm, phase, bsource, phase_source, agree) = accel_breath::fuse(&p, &accel, heart_bpm, heart_phase);
        let pacer = self.pacer_pattern.map(|pc| pc.at(t));
        let (harmony, harmony_band) = self.harmony.update(&p, t, self.pacer_pattern.as_ref(), bpm, phase);
        let respiration = types::Respiration {
            accel_bpm: accel.bpm,
            accel_phase: accel.phase,
            accel_quality: accel.quality,
            accel_amp_mg: accel.amp_mg,
            heart_bpm,
            bpm,
            phase,
            source: bsource,
            phase_source,
            agree,
            pacer,
            harmony,
            harmony_band,
        };
        let hr_zone = self.hr_zone.update(&p, t, hr);
        let rsa_bpm = match (self.series_of(source), bpm.v) {
            (None, _) => Measured::null(Reason::NoData),
            (Some(_), None) => Measured::null(bpm.why),
            (Some(s), Some(b)) => rsa_amplitude(&p, s, t, b / 60.0),
        };
        HeadsetBlocks { ppg_quality, ppg_channel: self.ppg.active_channel(), motion, body, position, respiration, hr_zone, rsa_bpm }
    }

    fn suspect_auto(&self, name: &str) -> bool {
        let chans = pulse_artifact::channels_for(name, &self.leak.names);
        self.leak_out.iter().any(|l| l.suspect && chans.contains(&l.channel))
    }

    fn compute_coupling(&self, t: f64, source: HeartSource) -> Vec<types::Coupling> {
        let p = &self.p;
        let fs = p.resample_hz;
        let n = (p.coupling_window_s * fs).round() as i64;
        let g_end = (t * fs).floor() as i64;
        let g0 = g_end - n + 1;
        let series = match source {
            HeartSource::ChestStrap => Some(&self.strap),
            HeartSource::HeadsetPpg => Some(&self.ppg_beats),
            HeartSource::None => None,
        };
        let (hr, hr_ok) = match series {
            Some(s) => {
                let in_win = s.window((g0 as f64 - 1.0) / fs - p.clean_max_rr_ms / 1000.0, t);
                let r = hrv::resample(in_win, SeriesKind::HeartRateBpm, fs, g0, g_end, p.resample_cubic != 0.0);
                let ok: Vec<bool> = (0..r.v.len()).map(|i| r.valid[i] && !r.bridged[i]).collect();
                (r.v, ok)
            }
            None => (vec![0.0; n as usize], vec![false; n as usize]),
        };
        let warming = t - self.start_t.unwrap_or(t) < p.coupling_window_s;
        let mut out = Vec::new();
        for (name, bs) in &self.brain {
            let mut br = vec![0.0; n as usize];
            let mut br_ok = vec![false; n as usize];
            for (&g, v) in bs.vals.range(g0..=g_end) {
                if let Some(v) = v {
                    br[(g - g0) as usize] = *v;
                    br_ok[(g - g0) as usize] = true;
                }
            }
            let suspect = bs.suspect_artifact || self.suspect_auto(name);
            out.extend(coupling::couple(p, self.seed, name, g_end, fs, &hr, &hr_ok, &br, &br_ok, suspect, warming));
        }
        out
    }
}

struct HeadsetBlocks {
    ppg_quality: Measured,
    ppg_channel: Option<usize>,
    motion: types::MotionInfo,
    body: types::Body,
    position: types::Position,
    respiration: types::Respiration,
    hr_zone: types::HrZone,
    rsa_bpm: Measured,
}

/// Frontier: respiratory sinus arrhythmia amplitude, peak to trough in bpm: a sinusoid at the
/// breathing frequency fitted (least squares) to the 4 Hz heart rate series of the last
/// `rsa_window_s`. Null unless every sample of the window is valid and not bridged.
fn rsa_amplitude(p: &HeartParams, s: &BeatSeries, t: f64, f: f64) -> Measured {
    let fs = p.resample_hz;
    // The series ends at the last clean beat (nothing can be interpolated after it).
    let Some(t_last) = s.beats.iter().rev().find(|b| b.clean() && b.t <= t).map(|b| b.t) else {
        return Measured::null(Reason::NoData);
    };
    if t - t_last > p.spec_max_bridge_s {
        return Measured::null(Reason::Gap);
    }
    let g1 = (t_last * fs).floor() as i64;
    let g0 = g1 - (p.rsa_window_s * fs).round() as i64 + 1;
    if !(f > 0.0) || g1 <= g0 + 8 {
        return Measured::null(Reason::Unresolved);
    }
    let win = s.window(g0 as f64 / fs - p.clean_max_rr_ms / 1000.0, t);
    let r = hrv::resample(win, SeriesKind::HeartRateBpm, fs, g0, g1, p.resample_cubic != 0.0);
    if r.v.is_empty() || r.valid.iter().zip(&r.bridged).any(|(v, b)| !v || *b) {
        return Measured::null(Reason::Gap);
    }
    let y = dsp::detrend(&r.v, None);
    let w = 2.0 * std::f64::consts::PI * f;
    let (mut scc, mut sss, mut scs, mut syc, mut sys) = (0.0, 0.0, 0.0, 0.0, 0.0);
    for (i, &v) in y.iter().enumerate() {
        let tau = i as f64 / fs;
        let (c, sn) = (dsp::cos(w * tau), dsp::sin(w * tau));
        scc += c * c;
        sss += sn * sn;
        scs += c * sn;
        syc += v * c;
        sys += v * sn;
    }
    let det = scc * sss - scs * scs;
    if det.abs() < 1e-12 {
        return Measured::null(Reason::Unresolved);
    }
    let a = (syc * sss - sys * scs) / det;
    let b = (sys * scc - syc * scs) / det;
    Measured::ok(2.0 * (a * a + b * b).sqrt())
}
