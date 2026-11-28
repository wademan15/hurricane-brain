//! Heart rhythm coherence (competitor-gap work).
//!
//! The coherence ratio published by McCraty et al. (2009): find the tallest peak of the heart
//! rhythm spectrum in 0.04-0.26 Hz, take the power within +-`coherence_halfwidth_hz` of it, and
//! divide by the rest of the power in `coherence_total_lo_hz`-0.4 Hz. The score is ln(1 + ratio),
//! which compresses the ratio onto a calm 0-about-3 range; levels (low / medium / high) are
//! thresholds in the parameter table. This is our implementation of the published formula, not
//! any vendor's proprietary score. Window: `coherence_window_s` (64 s by default, as published).

use crate::beats::BeatRec;
use crate::dsp::{ln, Spectrum};
use crate::hrv::window_series;
use crate::params::HeartParams;
use crate::types::{Measured, Reason};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Coherence {
    /// Peak power / (total power - peak power).
    pub ratio: Measured,
    /// ln(1 + ratio).
    pub score: Measured,
    /// 0 low, 1 medium, 2 high (thresholds coherence_medium / coherence_high on the score).
    pub level: Measured,
    /// Frequency of the peak, Hz.
    pub peak_hz: Measured,
}

impl Coherence {
    pub fn null(why: Reason) -> Self {
        let m = Measured::null(why);
        Coherence { ratio: m, score: m, level: m, peak_hz: m }
    }
}

pub fn compute(p: &HeartParams, beats_all: &[BeatRec], first_t: Option<f64>, t: f64) -> Coherence {
    let r = match window_series(p, beats_all, first_t, t, p.coherence_window_s) {
        Ok(r) => r,
        Err(why) => return Coherence::null(why),
    };
    let s = Spectrum::multitaper(&r.v, r.fs, p.spec_pad_factor, p.coherence_tapers.max(1.0) as usize);
    let total = s.band_power(p.coherence_total_lo_hz, p.hf_hi_hz);
    let Some((f, _)) = s.peak(p.resonance_lo_hz, p.resonance_hi_hz) else {
        return Coherence::null(Reason::NotConfirmed);
    };
    // The peak window is never narrower than the spectrum's own half resolution, so a pure slow
    // wave keeps its power inside the window whatever the taper count.
    let hw = p.coherence_halfwidth_hz.max((s.tapers as f64 + 1.0) / (2.0 * s.duration_s));
    let peak = s.band_power(f - hw, f + hw);
    let rest = total - peak;
    if total <= 0.0 || rest <= 0.0 {
        return Coherence::null(Reason::Unresolved);
    }
    let ratio = peak / rest;
    let score = ln(1.0 + ratio);
    let level = if score >= p.coherence_high { 2.0 } else if score >= p.coherence_medium { 1.0 } else { 0.0 };
    Coherence { ratio: Measured::ok(ratio), score: Measured::ok(score), level: Measured::ok(level), peak_hz: Measured::ok(f) }
}
