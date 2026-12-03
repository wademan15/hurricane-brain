//! Output types. These serialize (serde) to exactly the `HeartFrame` shape in
//! `app/src/engine/frames.ts`, schema version 1.
//!
//! `Measured` and `Reason` are local copies of the shared types; they will be unified
//! with `hb-engine`'s copies later (see NOTES.md).

use serde::{Deserialize, Serialize};

pub const SCHEMA_VERSION: u32 = 1;

/// Why a value is null, or `ok`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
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

/// A measured value or null with a reason. `se` is one standard error where it can be estimated.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Measured {
    pub v: Option<f64>,
    pub se: Option<f64>,
    pub why: Reason,
}

impl Measured {
    /// A measured value. A non-finite value becomes null with reason `unresolved`,
    /// so NaN or infinity can never reach the output.
    pub fn ok(v: f64) -> Self {
        if v.is_finite() {
            Measured { v: Some(v), se: None, why: Reason::Ok }
        } else {
            Measured::null(Reason::Unresolved)
        }
    }

    pub fn ok_se(v: f64, se: f64) -> Self {
        let mut m = Measured::ok(v);
        if m.v.is_some() && se.is_finite() && se >= 0.0 {
            m.se = Some(se);
        }
        m
    }

    pub fn null(why: Reason) -> Self {
        debug_assert!(why != Reason::Ok, "a null must carry a reason other than ok");
        Measured { v: None, se: None, why }
    }

    pub fn is_ok(&self) -> bool {
        self.v.is_some()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HeartSource {
    ChestStrap,
    HeadsetPpg,
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Beat {
    /// Time of the beat on the session clock, s.
    pub t: f64,
    /// Interval since the previous beat, ms.
    pub ibi_ms: f64,
    /// True if beat cleaning marked this interval as missed, extra or ectopic.
    pub flagged: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct HighHrv {
    pub active: bool,
    pub for_s: f64,
    pub stat: Measured,
    pub enter_at: Option<f64>,
    pub exit_at: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Coupling {
    pub brain: String,
    /// "correlation" or "phase_locking".
    pub measure: String,
    pub value: Measured,
    pub chance: Measured,
    pub p: Measured,
    pub suspect_artifact: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum HeartKind {
    #[serde(rename = "heart")]
    Heart,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HeartFrame {
    pub kind: HeartKind,
    pub schema: u32,
    pub t: f64,
    pub source: HeartSource,
    pub beats: Vec<Beat>,
    pub hr_bpm: Measured,
    pub rmssd_ms: Measured,
    /// Seconds of clean intervals now inside the variability window (0 to `hrv_window_s`), so
    /// the first minute can be drawn as a measured window filling. 0 without a heart source.
    #[serde(default)]
    pub hrv_clean_s: f64,
    pub sdnn_ms: Measured,
    pub lf_power: Measured,
    pub hf_power: Measured,
    pub resonance_hz: Measured,
    pub resonance_strength: Measured,
    pub breath_bpm: Measured,
    pub breath_phase: Measured,
    pub pacer_adherence: Measured,
    pub corrected_fraction: f64,
    pub high_hrv: HighHrv,
    pub coupling: Vec<Coupling>,
    /// Headset optics (fNIRS, blood oxygen estimate). Absent when the stream names no wavelengths.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub optics: Option<crate::optics::Optics>,
    // ---- headset package A (appended; see NOTES.md "Headset heart, breath and body") ----
    /// Quality of the best headset pulse channel, 0..1. Null without a pulse stream, before the
    /// first analysis, or (reason `artifact`) while the motion gate is on.
    pub ppg_quality: Measured,
    /// Pulse channel in use for detection (index into streams.ppg.channels), or None.
    pub ppg_channel: Option<usize>,
    pub motion: MotionInfo,
    pub body: Body,
    pub position: Position,
    pub respiration: Respiration,
    pub hr_zone: HrZone,
    /// Beat-locked EEG check per channel (pulse leaking into the EEG). Empty when not computed.
    pub pulse_leak: Vec<PulseLeak>,
    /// Frontier: respiratory sinus arrhythmia amplitude, peak to trough, bpm, from the heart rate
    /// series of the current source at the measured breathing rate.
    pub rsa_bpm: Measured,
    /// Vagal tone readouts (vagal.rs).
    pub vagal: crate::vagal::Vagal,
    /// Heart rhythm coherence (coherence.rs).
    pub coherence: crate::coherence::Coherence,
    /// FlameInMind second-order spectrum of the beat train (ceps.rs): peak position (1.0 head,
    /// toward 0.618 heart) and size. Our reading of an unpublished method.
    #[serde(default)]
    pub second_order: crate::ceps::SecondOrder,
}

/// Events carried by the frame in which they happened.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EventKind {
    /// Sustained relaxed (body) or low heart rate (heart).
    Reward,
    /// Heart: a new low heart rate for the session.
    NewLow,
    /// Body: active back to relaxed. Heart: high back to low.
    Recovery,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ZoneEvent {
    pub t: f64,
    pub kind: EventKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct MotionInfo {
    /// Movement sensor samples have arrived.
    pub present: bool,
    /// The motion gate (same rule as the EEG engine's) is on at frame time.
    pub gated: bool,
    /// Seconds of gated motion in the last 60 s.
    pub gated_s_60: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BodyZone {
    Relaxed,
    Neutral,
    Active,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Body {
    /// Time of the last complete second the values below describe.
    pub second_t: Option<f64>,
    /// Movement level of that second (acc_mg + body_gyro_weight x gyro_dps).
    pub level: Measured,
    pub acc_mg: Measured,
    pub gyro_dps: Measured,
    /// Median level in the calibration window.
    pub calibration_level: Measured,
    /// 0..1 relative to the calibration window (1 = as still as calibration or stiller).
    pub stillness: Measured,
    pub zone: Option<BodyZone>,
    pub zone_for_s: f64,
    /// Absolute stillness with hysteresis and dwell (gates breath and position).
    pub still: bool,
    pub still_for_s: f64,
    /// Totals since the first movement sample: seconds with a level, and of those seconds still.
    pub measured_s: f64,
    pub still_s: f64,
    /// Totals since the calibration window ended.
    pub relaxed_s: f64,
    pub neutral_s: f64,
    pub active_s: f64,
    pub recoveries: u32,
    pub rewards: u32,
    pub events: Vec<ZoneEvent>,
    /// Frontier: accelerometer magnitude RMS in the tremor band, mg; null unless still.
    pub tremor_mg: Measured,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PositionLabel {
    Upright,
    Back,
    Left,
    Right,
    Front,
}

#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
pub struct PositionTotals {
    pub upright: f64,
    pub back: f64,
    pub left: f64,
    pub right: f64,
    pub front: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Position {
    /// Degrees; positive = chin up / reclined back.
    pub pitch_deg: Measured,
    /// Degrees; positive = tilted toward the right ear.
    pub roll_deg: Measured,
    /// Confirmed position (with dwell); None while moving or before the first confirmation.
    pub label: Option<PositionLabel>,
    pub label_for_s: f64,
    /// Seconds with each confirmed label.
    pub totals_s: PositionTotals,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BreathSource {
    Accel,
    Heart,
    Fused,
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PacerSegment {
    In,
    HoldIn,
    Out,
    HoldOut,
}

/// The breath pacer: a guide, not a measurement.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct PacerOut {
    pub bpm: f64,
    pub in_s: f64,
    pub hold_in_s: f64,
    pub out_s: f64,
    pub hold_out_s: f64,
    /// Fraction of the cycle, 0..1 (0 = start of breathing in).
    pub cycle: f64,
    pub segment: PacerSegment,
    /// Fraction of the current segment, 0..1.
    pub segment_progress: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HarmonyBand {
    Low,
    Medium,
    High,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Respiration {
    /// From the head's breathing sway (accelerometer), only while still.
    pub accel_bpm: Measured,
    /// Radians; 0 = maximum of the sway's main axis (not identified as in- or out-breath).
    pub accel_phase: Measured,
    pub accel_quality: Measured,
    pub accel_amp_mg: Measured,
    /// From the heart rhythm (same as breath_bpm above).
    pub heart_bpm: Measured,
    /// Combined estimate and where it came from.
    pub bpm: Measured,
    pub phase: Measured,
    pub source: BreathSource,
    pub phase_source: BreathSource,
    /// Both estimates present and within breath_fuse_tol_bpm (None unless both present).
    pub agree: Option<bool>,
    pub pacer: Option<PacerOut>,
    /// 0..1: how closely measured breathing follows the pacer (rate match x phase locking).
    pub harmony: Measured,
    pub harmony_band: Option<HarmonyBand>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HrZoneKind {
    Low,
    Neutral,
    High,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HrZone {
    /// Median heart rate in the calibration window.
    pub calibration_bpm: Measured,
    /// hr_bpm minus calibration_bpm.
    pub delta_bpm: Measured,
    pub zone: Option<HrZoneKind>,
    pub zone_for_s: f64,
    /// Lowest, highest and mean of the per-second heart rate since the session began.
    pub session_low_bpm: Measured,
    pub session_high_bpm: Measured,
    pub session_mean_bpm: Measured,
    /// Totals since the calibration window ended.
    pub low_s: f64,
    pub neutral_s: f64,
    pub high_s: f64,
    pub recoveries: u32,
    pub rewards: u32,
    pub events: Vec<ZoneEvent>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PulseLeak {
    pub channel: String,
    /// Beat-locked EEG RMS over the surrogate mean.
    pub ratio: Measured,
    /// Fraction of surrogates at least as large (with +1 correction).
    pub p: Measured,
    pub suspect: bool,
}
