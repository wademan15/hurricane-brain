//! Head position from the gravity vector (headset features A.6), for sleep.
//!
//! At rest the accelerometer reads +1 g along the world's up direction. With the device axes mapped
//! to the head (`position_up_axis`, `position_forward_axis`, `position_left_axis`; UNVERIFIED for
//! every Muse model) the gravity estimate (low-pass, `position_tau_s`) gives u, f, l components:
//!
//! - pitch = atan2(f, u) in degrees: positive when the chin goes up / the head reclines back.
//! - roll = atan2(l, u): positive when the head tilts toward the right ear (left axis rises).
//! - label: tilt from upright (angle between gravity and the up axis) up to
//!   `position_upright_max_deg` is upright. Otherwise lying: the larger of |f| and |l| decides:
//!   f > 0 back (face up), f < 0 front (face down), l < 0 left side down, l > 0 right side down.
//!
//! Valid only while the body is still (absolute `still`). A label different from the last
//! confirmed one needs `position_dwell_s` still seconds in a row; returning to the confirmed label
//! after movement shows it again at once.

use crate::dsp::{atan2, cos};
use crate::motion::SecondStat;
use crate::params::HeartParams;
use crate::types::{Measured, Position, PositionLabel, PositionTotals, Reason};
use std::f64::consts::PI;

#[derive(Debug, Clone, Default)]
pub struct PositionState {
    pitch: Option<f64>,
    roll: Option<f64>,
    shown: Option<PositionLabel>,
    confirmed: Option<PositionLabel>,
    confirmed_since: Option<f64>,
    cand: Option<(PositionLabel, u32)>,
    totals: PositionTotals,
    seen: bool,
}

fn axis(acc: &[f64; 3], code: f64) -> f64 {
    let k = code.abs().round() as usize;
    let sign = if code < 0.0 { -1.0 } else { 1.0 };
    if (1..=3).contains(&k) {
        sign * acc[k - 1]
    } else {
        0.0
    }
}

/// (pitch deg, roll deg, label) from a gravity vector in device axes.
pub fn classify(p: &HeartParams, g: &[f64; 3]) -> Option<(f64, f64, PositionLabel)> {
    let u = axis(g, p.position_up_axis);
    let f = axis(g, p.position_forward_axis);
    let l = axis(g, p.position_left_axis);
    let norm = (u * u + f * f + l * l).sqrt();
    if !(norm > 0.3) || !norm.is_finite() {
        return None;
    }
    let pitch = atan2(f, u) * 180.0 / PI;
    let roll = atan2(l, u) * 180.0 / PI;
    let label = if u / norm >= cos(p.position_upright_max_deg * PI / 180.0) {
        PositionLabel::Upright
    } else if f.abs() >= l.abs() {
        if f > 0.0 {
            PositionLabel::Back
        } else {
            PositionLabel::Front
        }
    } else if l < 0.0 {
        PositionLabel::Left
    } else {
        PositionLabel::Right
    };
    Some((pitch, roll, label))
}

impl PositionState {
    pub fn push_second(&mut self, p: &HeartParams, s: &SecondStat, still: bool) {
        self.seen = true;
        let t_end = (s.sec + 1) as f64;
        let c = if still { classify(p, &s.gravity) } else { None };
        let Some((pitch, roll, label)) = c else {
            self.pitch = None;
            self.roll = None;
            self.shown = None;
            self.cand = None;
            return;
        };
        self.pitch = Some(pitch);
        self.roll = Some(roll);
        if Some(label) == self.confirmed {
            self.cand = None;
        } else {
            let n = match self.cand {
                Some((l, n)) if l == label => n + 1,
                _ => 1,
            };
            self.cand = Some((label, n));
            if n as f64 >= p.position_dwell_s {
                self.confirmed = Some(label);
                self.confirmed_since = Some(t_end);
                self.cand = None;
            }
        }
        self.shown = if Some(label) == self.confirmed { self.confirmed } else { None };
        if let Some(l) = self.shown {
            let tt = &mut self.totals;
            match l {
                PositionLabel::Upright => tt.upright += 1.0,
                PositionLabel::Back => tt.back += 1.0,
                PositionLabel::Left => tt.left += 1.0,
                PositionLabel::Right => tt.right += 1.0,
                PositionLabel::Front => tt.front += 1.0,
            }
        }
    }

    pub fn frame(&self, t: f64) -> Position {
        let why = if !self.seen { Reason::NoData } else { Reason::Artifact };
        let m = |v: Option<f64>| v.map(Measured::ok).unwrap_or(Measured::null(why));
        Position {
            pitch_deg: m(self.pitch),
            roll_deg: m(self.roll),
            label: self.shown,
            label_for_s: if self.shown.is_some() { (t - self.confirmed_since.unwrap_or(t)).max(0.0) } else { 0.0 },
            totals_s: self.totals,
        }
    }
}
