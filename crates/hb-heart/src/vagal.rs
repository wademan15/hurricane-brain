//! Vagal tone readouts (competitor-gap work, docs/research/competitor-gap-research.md).
//!
//! - `ln_rmssd`: natural log of RMSSD over the variability window. The standard field marker of
//!   vagal tone (Grade A as a measure).
//! - `ln_rsa`: natural log of heart-rhythm power in the respiratory band (default 0.12-0.40 Hz,
//!   the band used for RSA in Porges-style and Mindware analyses; children breathe faster, so the
//!   child preset widens it with `vagal_lo_hz` / `vagal_hi_hz`). Units ln(ms^2).
//! - `rsa_amp_ms`: peak-to-trough size of the breathing wave in the beat intervals, ms: twice the
//!   mean envelope of the band-passed interval series. Close to the peak-valley method.
//! - `vagal_index`: ln RMSSD on a 0-100 scale (ln RMSSD x 100 / `vagal_index_ln_max`), the same
//!   scaling used by common HRV apps so numbers feel familiar. A reading, not a diagnosis.
//!
//! All four are null with a reason whenever the window is not clean enough. Deterministic.

use crate::beats::BeatRec;
use crate::dsp::{analytic_bandpass, detrend, ln, mean, Spectrum};
use crate::hrv::window_series;
use crate::params::HeartParams;
use crate::types::{Measured, Reason};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Vagal {
    pub ln_rmssd: Measured,
    pub ln_rsa: Measured,
    pub rsa_amp_ms: Measured,
    pub vagal_index: Measured,
}

impl Vagal {
    pub fn null(why: Reason) -> Self {
        let m = Measured::null(why);
        Vagal { ln_rmssd: m, ln_rsa: m, rsa_amp_ms: m, vagal_index: m }
    }
}

/// ln RMSSD and the 0-100 index from an RMSSD measurement.
pub fn from_rmssd(p: &HeartParams, rmssd: Measured) -> (Measured, Measured) {
    match rmssd.v {
        Some(r) if r > 0.0 => {
            let l = ln(r);
            // se of ln x ~ se(x) / x
            let ln_m = match rmssd.se {
                Some(se) => Measured::ok_se(l, se / r),
                None => Measured::ok(l),
            };
            let idx = (l * 100.0 / p.vagal_index_ln_max).clamp(0.0, 100.0);
            (ln_m, Measured::ok(idx))
        }
        Some(_) => (Measured::null(Reason::Unresolved), Measured::null(Reason::Unresolved)),
        None => (Measured::null(rmssd.why), Measured::null(rmssd.why)),
    }
}

/// Respiratory-band power (ln) and RSA amplitude over the window ending at t.
pub fn rsa(p: &HeartParams, beats_all: &[BeatRec], first_t: Option<f64>, t: f64) -> (Measured, Measured) {
    let r = match window_series(p, beats_all, first_t, t, p.vagal_window_s) {
        Ok(r) => r,
        Err(why) => return (Measured::null(why), Measured::null(why)),
    };
    let s = Spectrum::multitaper(&r.v, r.fs, p.spec_pad_factor, p.spec_tapers.max(1.0) as usize);
    let pw = s.band_power(p.vagal_lo_hz, p.vagal_hi_hz);
    let ln_rsa = if pw > 0.0 { Measured::ok(ln(pw)) } else { Measured::null(Reason::Weak) };
    let y = detrend(&r.v, None);
    let (re, im) = analytic_bandpass(&y, r.fs, p.vagal_lo_hz, p.vagal_hi_hz);
    // Drop the edges (circular filter wrap-around), keep the middle.
    let n = re.len();
    let edge = ((p.vagal_edge_s * r.fs) as usize).min(n / 4);
    let env: Vec<f64> = (edge..n - edge).map(|i| (re[i] * re[i] + im[i] * im[i]).sqrt()).collect();
    let amp = if env.is_empty() { Measured::null(Reason::InsufficientClean) } else { Measured::ok(2.0 * mean(&env)) };
    (ln_rsa, amp)
}

pub fn compute(p: &HeartParams, beats_all: &[BeatRec], first_t: Option<f64>, t: f64, rmssd: Measured) -> Vagal {
    let (ln_rmssd, vagal_index) = from_rmssd(p, rmssd);
    let (ln_rsa, rsa_amp_ms) = rsa(p, beats_all, first_t, t);
    Vagal { ln_rmssd, ln_rsa, rsa_amp_ms, vagal_index }
}
