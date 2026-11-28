//! Breathing from the movement sensor, fusion with the heart-rhythm estimate, the breath pacer
//! pattern, and breath harmony (headset features A.5).
//!
//! Breathing sway. The head rises and falls slightly with each breath. The accelerometer is averaged
//! into bins at `accel_breath_grid_hz`. Over the last `accel_breath_window_s` (every bin present, no
//! gated motion, body `still`), each axis is band-passed (zero phase, 0.05 to 1 Hz), the three axes
//! are reduced to their principal axis (3x3 covariance, power iteration from a fixed start, sign
//! chosen so the largest component is positive), and the projection gets a sine multitaper spectrum.
//! The tallest peak in `accel_breath_lo_hz`..`accel_breath_hi_hz` is the candidate rate.
//! Quality = (share of band power within +-`accel_breath_halfwidth_hz` of the peak) / (the same share
//! for a pure sinusoid of that frequency and length), 0..1. A rate is reported when quality reaches
//! `accel_breath_min_quality` and the sway amplitude reaches `accel_breath_min_amp_mg`. Phase is a
//! sinusoid fit over the last `accel_breath_fit_cycles` cycles, projected to frame time. Phase 0 is
//! the maximum along the principal axis; which half of the breath that is depends on how the headset
//! sits, so the phase is only used relative to itself (harmony uses phase locking, which ignores a
//! constant offset).
//!
//! Fusion. Both estimates are reported. When both exist and lie within `breath_fuse_tol_bpm`, the
//! combined rate is their inverse-variance mean (source `fused`); when they disagree the one with the
//! smaller standard error wins; when one exists it is used. The combined phase is the accelerometer's
//! when it exists (less delay than the heart rhythm's 120 s window), else the heart rhythm's.
//!
//! Harmony. With the pacer on: per second, the measured combined phase minus the pacer's cycle phase.
//! Over `harmony_window_s`, harmony = rate match x phase locking, where rate match =
//! exp(-0.5 ((measured bpm - pacer bpm) / harmony_rate_tol_bpm)^2) and phase locking = |mean of
//! exp(i x relative phase)|. Null until the window holds `harmony_min_cover` of its seconds. Bands as
//! in the Muse app: low under 0.5, medium 0.5 to 0.9, high 0.9 and up (parameters).

use crate::dsp::{atan2, cos, detrend, filtfilt_bandpass, sin, wrap_pi, Spectrum};
use crate::hrv::inst_freq_se;
use crate::motion::GridBin;
use crate::params::HeartParams;
use crate::types::{BreathSource, HarmonyBand, Measured, PacerOut, PacerSegment, Reason};
use std::collections::{BTreeMap, VecDeque};
use std::f64::consts::PI;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AccelBreath {
    pub bpm: Measured,
    pub phase: Measured,
    pub quality: Measured,
    pub amp_mg: Measured,
}

impl AccelBreath {
    pub fn null(r: Reason) -> Self {
        let m = Measured::null(r);
        AccelBreath { bpm: m, phase: m, quality: m, amp_mg: m }
    }
}

/// Principal axis of three zero-mean series (power iteration, deterministic).
fn principal_axis(x: &[Vec<f64>; 3]) -> Option<[f64; 3]> {
    let n = x[0].len();
    let mut c = [[0.0; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            c[i][j] = (0..n).map(|k| x[i][k] * x[j][k]).sum::<f64>() / n as f64;
        }
    }
    let mut v = [1.0, 0.7, 0.4];
    for _ in 0..100 {
        let w = [
            c[0][0] * v[0] + c[0][1] * v[1] + c[0][2] * v[2],
            c[1][0] * v[0] + c[1][1] * v[1] + c[1][2] * v[2],
            c[2][0] * v[0] + c[2][1] * v[1] + c[2][2] * v[2],
        ];
        let nn = (w[0] * w[0] + w[1] * w[1] + w[2] * w[2]).sqrt();
        if !(nn > 0.0) || !nn.is_finite() {
            return None;
        }
        v = [w[0] / nn, w[1] / nn, w[2] / nn];
    }
    let k = (0..3).max_by(|&a, &b| v[a].abs().total_cmp(&v[b].abs())).unwrap();
    if v[k] < 0.0 {
        v = [-v[0], -v[1], -v[2]];
    }
    Some(v)
}

/// Least-squares phase of a sinusoid at f over the last `len` samples of y, at the last sample,
/// projected `ahead` seconds. Phase 0 is the maximum. Returns (phase, se) or a reason.
pub fn fit_phase(y_all: &[f64], fs: f64, f: f64, cycles: f64, ahead: f64) -> Measured {
    let len = ((cycles / f) * fs).round() as usize;
    if len < 6 || len > y_all.len() {
        return Measured::null(Reason::InsufficientClean);
    }
    let y = detrend(&y_all[y_all.len() - len..], None);
    let w = 2.0 * PI * f;
    let (mut scc, mut sss, mut scs, mut syc, mut sys) = (0.0, 0.0, 0.0, 0.0, 0.0);
    for (i, &v) in y.iter().enumerate() {
        let tau = (i as f64 - (len - 1) as f64) / fs;
        let (c, s) = (cos(w * tau), sin(w * tau));
        scc += c * c;
        sss += s * s;
        scs += c * s;
        syc += v * c;
        sys += v * s;
    }
    let det = scc * sss - scs * scs;
    if det.abs() < 1e-12 {
        return Measured::null(Reason::Unresolved);
    }
    let a = (syc * sss - sys * scs) / det;
    let b = (sys * scc - syc * scs) / det;
    let amp = (a * a + b * b).sqrt();
    if !(amp > 0.0) {
        return Measured::null(Reason::Weak);
    }
    let mut ss = 0.0;
    for (i, &v) in y.iter().enumerate() {
        let tau = (i as f64 - (len - 1) as f64) / fs;
        let e = v - (a * cos(w * tau) + b * sin(w * tau));
        ss += e * e;
    }
    let resid = (ss / (len as f64 - 2.0).max(1.0)).sqrt();
    let se = resid / (amp * (len as f64 / 2.0).sqrt());
    let theta_end = atan2(-b, a);
    Measured::ok_se(wrap_pi(theta_end + w * ahead), se)
}

/// The breathing estimate from the slow accelerometer grid at frame time t.
pub fn estimate(p: &HeartParams, grid: &VecDeque<GridBin>, t: f64, still: bool, present: bool) -> AccelBreath {
    if !present {
        return AccelBreath::null(Reason::NoData);
    }
    let fs = p.accel_breath_grid_hz;
    let n = (p.accel_breath_window_s * fs).round() as usize;
    if grid.len() < n || n < 16 {
        return AccelBreath::null(Reason::WarmingUp);
    }
    let bins: Vec<&GridBin> = grid.iter().skip(grid.len() - n).collect();
    let last_center = (bins[n - 1].idx as f64 + 0.5) / fs;
    let ahead = t - last_center;
    if ahead > 1.5 {
        return AccelBreath::null(Reason::Gap);
    }
    if !still || bins.iter().any(|b| b.gated) {
        return AccelBreath::null(Reason::Artifact);
    }
    if bins.iter().any(|b| b.acc.iter().any(|v| !v.is_finite())) {
        return AccelBreath::null(Reason::Gap);
    }
    let pad = (5.0 * fs) as usize;
    let mut ax: [Vec<f64>; 3] = [Vec::new(), Vec::new(), Vec::new()];
    for k in 0..3 {
        let x: Vec<f64> = bins.iter().map(|b| b.acc[k]).collect();
        let y = filtfilt_bandpass(&x, fs, 0.02, 1.0f64.min(0.45 * fs), pad);
        let m = y.iter().sum::<f64>() / n as f64;
        ax[k] = y.iter().map(|v| v - m).collect();
    }
    let Some(v) = principal_axis(&ax) else {
        return AccelBreath::null(Reason::Weak);
    };
    let proj: Vec<f64> = (0..n).map(|i| v[0] * ax[0][i] + v[1] * ax[1][i] + v[2] * ax[2][i]).collect();
    let tapers = p.accel_breath_tapers.max(1.0) as usize;
    let s = Spectrum::multitaper(&proj, fs, 8.0, tapers);
    let (lo, hi, hw) = (p.accel_breath_lo_hz, p.accel_breath_hi_hz, p.accel_breath_halfwidth_hz);
    let Some((f, _)) = s.peak(lo, hi) else {
        return AccelBreath::null(Reason::NotConfirmed);
    };
    let band = s.band_power(lo, hi);
    if !(band > 0.0) {
        return AccelBreath::null(Reason::Weak);
    }
    let pk = s.band_power(f - hw, f + hw);
    let share = pk / band;
    let pure: Vec<f64> = (0..n).map(|i| cos(2.0 * PI * f * i as f64 / fs)).collect();
    let sp = Spectrum::multitaper(&pure, fs, 8.0, tapers);
    let ref_share = sp.band_power(f - hw, f + hw) / sp.band_power(lo, hi).max(1e-300);
    let quality = (share / ref_share.max(1e-9)).clamp(0.0, 1.0);
    let amp_mg = (2.0 * pk).sqrt() * 1000.0;
    let q = Measured::ok(quality);
    let a = Measured::ok(amp_mg);
    if quality < p.accel_breath_min_quality {
        return AccelBreath { bpm: Measured::null(Reason::NotConfirmed), phase: Measured::null(Reason::NotConfirmed), quality: q, amp_mg: a };
    }
    if amp_mg < p.accel_breath_min_amp_mg {
        return AccelBreath { bpm: Measured::null(Reason::Weak), phase: Measured::null(Reason::Weak), quality: q, amp_mg: a };
    }
    let bpm = match inst_freq_se(&proj, fs, f, hw.max(0.02)) {
        Some(se) => Measured::ok_se(f * 60.0, se * 60.0),
        None => Measured::ok(f * 60.0),
    };
    let phase = fit_phase(&proj, fs, f, p.accel_breath_fit_cycles, ahead);
    AccelBreath { bpm, phase, quality: q, amp_mg: a }
}

/// Combined rate and phase: (bpm, phase, source, phase_source, agree).
pub fn fuse(p: &HeartParams, accel: &AccelBreath, heart_bpm: Measured, heart_phase: Measured) -> (Measured, Measured, BreathSource, BreathSource, Option<bool>) {
    let (phase, phase_src) = if accel.phase.is_ok() {
        (accel.phase, BreathSource::Accel)
    } else if heart_phase.is_ok() {
        (heart_phase, BreathSource::Heart)
    } else {
        (Measured::null(if accel.phase.why != Reason::Ok { accel.phase.why } else { heart_phase.why }), BreathSource::None)
    };
    match (accel.bpm.v, heart_bpm.v) {
        (Some(a), Some(h)) => {
            let agree = (a - h).abs() <= p.breath_fuse_tol_bpm;
            let sa = accel.bpm.se.filter(|s| *s > 0.0).unwrap_or(1.0);
            let sh = heart_bpm.se.filter(|s| *s > 0.0).unwrap_or(1.0);
            if agree {
                let (wa, wh) = (1.0 / (sa * sa), 1.0 / (sh * sh));
                let v = (wa * a + wh * h) / (wa + wh);
                (Measured::ok_se(v, (1.0 / (wa + wh)).sqrt()), phase, BreathSource::Fused, phase_src, Some(true))
            } else if sa <= sh {
                (accel.bpm, phase, BreathSource::Accel, phase_src, Some(false))
            } else {
                (heart_bpm, phase, BreathSource::Heart, phase_src, Some(false))
            }
        }
        (Some(_), None) => (accel.bpm, phase, BreathSource::Accel, phase_src, None),
        (None, Some(_)) => (heart_bpm, phase, BreathSource::Heart, phase_src, None),
        (None, None) => (Measured::null(accel.bpm.why), phase, BreathSource::None, phase_src, None),
    }
}

/// Breath pacer pattern: in, hold after in, out, hold after out, seconds. A guide, not a measurement.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pacer {
    pub in_s: f64,
    pub hold_in_s: f64,
    pub out_s: f64,
    pub hold_out_s: f64,
    /// Session time the pattern started.
    pub since: f64,
}

impl Pacer {
    /// Valid pattern: finite non-negative parts, breathing in and out each > 0.
    pub fn new(in_s: f64, hold_in_s: f64, out_s: f64, hold_out_s: f64, since: f64) -> Option<Pacer> {
        let ok = |x: f64| x.is_finite() && x >= 0.0;
        if !(ok(in_s) && ok(hold_in_s) && ok(out_s) && ok(hold_out_s) && in_s > 0.0 && out_s > 0.0) {
            return None;
        }
        Some(Pacer { in_s, hold_in_s, out_s, hold_out_s, since })
    }

    pub fn period(&self) -> f64 {
        self.in_s + self.hold_in_s + self.out_s + self.hold_out_s
    }

    pub fn bpm(&self) -> f64 {
        60.0 / self.period()
    }

    pub fn same_pattern(&self, o: &Pacer) -> bool {
        self.in_s == o.in_s && self.hold_in_s == o.hold_in_s && self.out_s == o.out_s && self.hold_out_s == o.hold_out_s
    }

    pub fn at(&self, t: f64) -> PacerOut {
        let per = self.period();
        let x = (t - self.since).max(0.0) % per;
        let cycle = x / per;
        let bounds = [self.in_s, self.in_s + self.hold_in_s, self.in_s + self.hold_in_s + self.out_s, per];
        let segs = [PacerSegment::In, PacerSegment::HoldIn, PacerSegment::Out, PacerSegment::HoldOut];
        let lens = [self.in_s, self.hold_in_s, self.out_s, self.hold_out_s];
        let mut k = 0;
        while k < 3 && (x >= bounds[k] || lens[k] == 0.0) {
            k += 1;
        }
        let start = if k == 0 { 0.0 } else { bounds[k - 1] };
        let prog = if lens[k] > 0.0 { ((x - start) / lens[k]).clamp(0.0, 1.0) } else { 0.0 };
        PacerOut {
            bpm: self.bpm(),
            in_s: self.in_s,
            hold_in_s: self.hold_in_s,
            out_s: self.out_s,
            hold_out_s: self.hold_out_s,
            cycle,
            segment: segs[k],
            segment_progress: prog,
        }
    }
}

/// Per-second relative phases for the harmony window.
#[derive(Debug, Clone, Default)]
pub struct Harmony {
    rel: BTreeMap<i64, f64>,
    since: Option<f64>,
}

impl Harmony {
    pub fn reset(&mut self, since: f64) {
        self.rel.clear();
        self.since = Some(since);
    }

    pub fn update(&mut self, p: &HeartParams, t: f64, pacer: Option<&Pacer>, bpm: Measured, phase: Measured) -> (Measured, Option<HarmonyBand>) {
        let Some(pc) = pacer else {
            self.rel.clear();
            self.since = None;
            return (Measured::null(Reason::NotAvailable), None);
        };
        if self.since.is_none() {
            self.since = Some(pc.since);
        }
        if let Some(ph) = phase.v {
            let pacer_phase = 2.0 * PI * pc.at(t).cycle;
            self.rel.insert(t.floor() as i64, wrap_pi(ph - pacer_phase));
        }
        let w = p.harmony_window_s;
        let keep_from = (t - w).ceil() as i64;
        while self.rel.keys().next().is_some_and(|&k| k < keep_from) {
            let k = *self.rel.keys().next().unwrap();
            self.rel.remove(&k);
        }
        if t - self.since.unwrap() < w {
            return (Measured::null(Reason::WarmingUp), None);
        }
        let Some(b) = bpm.v else {
            return (Measured::null(bpm.why), None);
        };
        if (self.rel.len() as f64) < p.harmony_min_cover * w {
            return (Measured::null(Reason::InsufficientClean), None);
        }
        let (mut c, mut s) = (0.0, 0.0);
        for &r in self.rel.values() {
            c += cos(r);
            s += sin(r);
        }
        let n = self.rel.len() as f64;
        let plv = ((c / n).powi(2) + (s / n).powi(2)).sqrt();
        let d = (b - pc.bpm()) / p.harmony_rate_tol_bpm.max(1e-6);
        let rate = crate::dsp::exp(-0.5 * d * d);
        let h = (plv * rate).clamp(0.0, 1.0);
        let band = if h >= p.harmony_high_at {
            HarmonyBand::High
        } else if h >= p.harmony_medium_at {
            HarmonyBand::Medium
        } else {
            HarmonyBand::Low
        };
        (Measured::ok(h), Some(band))
    }
}
