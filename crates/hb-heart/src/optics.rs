//! Headset optics: prefrontal oxygenation (fNIRS) and a blood oxygen estimate.
//!
//! Input: the same optical stream as the pulse detector (`push_ppg`), with its channel names from
//! the stream description (`set_channels`). Names understood:
//! - Athena (OpenMuse names, unverified by us): `LO|LI|RI|RO` x `NIR|IR|RED|AMB`, e.g. `LO_NIR`.
//!   16-channel mode has all four wavelengths at four sites; 8-channel mode NIR and IR at four
//!   sites (no ambient); 4-channel mode NIR and IR at the inner sites only.
//! - Classic (Muse 2, Muse S classic firmware): `ambient`, `infrared`, `red`, one site `C`.
//!
//! Method (see NOTES.md, "Optics", and the parameter table `optics_*`):
//! 1. Ambient subtraction per site when an ambient channel exists.
//! 2. Block mean into 4 Hz bins (`resample_hz`), natural log of intensity.
//! 3. Motion gating: a log-intensity step above `optics_motion_step` between bins, a gap in the
//!    stream, or an external motion flag (`set_motion`) gates the bins for `optics_motion_hold_s`
//!    afterwards. After a gated stretch the series is shifted to continue from its last good value.
//! 4. Causal second-order Butterworth low-pass (`optics_lowpass_hz`).
//! 5. Modified Beer-Lambert law: dOD(l) = ln(I0/I) = ln(10) * d * DPF(l) * (eps_HbO(l) dHbO + eps_HbR(l) dHbR),
//!    solved by least squares over the wavelengths in use. I0 is the mean over the baseline window.
//!    Output in micromolar under the assumed separation and DPF: a relative change, comparable
//!    within one session only.
//! 6. Focus ("mental strength"): z = prefrontal dHbO / baseline SD; level = 50 + 50 z / z_full.
//!    Boosts (sustained entry into the focused state) and recoveries (re-entry soon after a lapse).
//!    Session score /100 = mean level over valid bins after the baseline (during effort, if the app
//!    marks effort).
//! 7. SpO2 by ratio of ratios of red and infrared pulse amplitude over DC (regression slope over
//!    `optics_spo2_window_s`), SpO2 = a - b R. Uncalibrated estimate.
//! 8. Frontier: hemispheric asymmetry, short-separation regression (outer minus beta x inner),
//!    Mayer-wave (~0.1 Hz) share of HbO power, neurovascular coupling of HbO with EEG series.

#![allow(clippy::needless_range_loop)]

use crate::coupling;
use crate::dsp::{filtfilt_bandpass, ln, Spectrum};
use crate::params::HeartParams;
use crate::types::{Coupling, Measured, Reason};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, VecDeque};
use std::f64::consts::{LN_10, PI};

/// A slow brain series for neurovascular coupling: (name, values on the `resample_hz` grid, suspect artifact).
pub type BrainRef<'a> = (&'a str, &'a BTreeMap<i64, Option<f64>>, bool);

/// Site names: left outer, left inner, right inner, right outer, centre (Classic).
pub const SITES: [&str; 5] = ["LO", "LI", "RI", "RO", "C"];
/// Light wavelengths by index. Ambient is handled separately.
pub const WAVELENGTHS: [&str; 3] = ["NIR", "IR", "RED"];
const NIR: usize = 0;
const IR: usize = 1;
const RED: usize = 2;
const C: usize = 4;
/// Sites of each side, outer first.
const SIDES: [[usize; 2]; 2] = [[0, 1], [3, 2]];

// ---------------------------------------------------------------------------
// Output types (serialize to `Optics` in app/src/engine/frames.ts)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OpticsSite {
    /// "LO", "LI", "RI" or "RO".
    pub site: String,
    /// Concentration change from the baseline, micromolar under assumed geometry (relative).
    pub hbo_um: Measured,
    pub hbr_um: Measured,
    pub hbt_um: Measured,
    /// Wavelengths in the fit, e.g. ["NIR", "IR"].
    pub wavelengths: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct OpticsSide {
    pub hbo_um: Measured,
    pub hbr_um: Measured,
    pub hbt_um: Measured,
    /// Frontier: outer HbO minus beta x inner HbO (short-separation regression).
    pub hbo_deep_um: Measured,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OpticsEvent {
    pub t: f64,
    /// "boost" or "recovery".
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OpticsFocus {
    /// 0..100, 50 = baseline level.
    pub level: Measured,
    /// HbO change in baseline standard deviations.
    pub z: Measured,
    pub active: bool,
    pub for_s: f64,
    pub boosts: u32,
    pub recoveries: u32,
    /// Session score /100: mean level since the baseline.
    pub score: Measured,
    /// Events since the previous frame.
    pub events: Vec<OpticsEvent>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Spo2 {
    /// Uncalibrated estimate, percent.
    pub pct: Measured,
    /// Ratio of ratios R = (AC/DC red) / (AC/DC infrared).
    pub ratio: Measured,
    /// Infrared perfusion index, percent.
    pub perfusion_pct: Measured,
    /// Correlation of the red and infrared pulse waveforms, 0..1.
    pub quality: Measured,
    pub site: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OpticsBaseline {
    /// "none", "collecting", "set" or "insufficient".
    pub state: String,
    /// "marked" or "auto".
    pub source: Option<String>,
    pub t0: Option<f64>,
    pub t1: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Optics {
    /// "athena16", "athena8", "athena4", "classic" or "other".
    pub layout: String,
    pub ambient_subtracted: bool,
    /// True while the optics are gated for motion.
    pub motion: bool,
    pub baseline: OpticsBaseline,
    pub sites: Vec<OpticsSite>,
    pub left: OpticsSide,
    pub right: OpticsSide,
    /// Mean of the sides.
    pub hbo_um: Measured,
    pub hbr_um: Measured,
    /// Frontier: left minus right HbO.
    pub asymmetry_um: Measured,
    pub focus: OpticsFocus,
    pub spo2: Spo2,
    /// Frontier: share of 0.02-0.4 Hz HbO power in 0.07-0.13 Hz, and its confirmed peak.
    pub mayer_share: Measured,
    pub mayer_hz: Measured,
    /// Frontier: coupling of HbO with EEG series (HbO lagged by `optics_nvc_lag_s`), with surrogates.
    pub nvc: Vec<Coupling>,
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

/// Which channel carries which site and wavelength.
#[derive(Debug, Clone, PartialEq)]
pub struct OpticsLayout {
    pub name: String,
    pub n_channels: usize,
    light: [[Option<usize>; 3]; 5],
    amb: [Option<usize>; 5],
}

/// (site, Some(wavelength) or None for ambient).
pub fn parse_channel(name: &str) -> Option<(usize, Option<usize>)> {
    let u = name.trim().to_ascii_uppercase();
    match u.as_str() {
        "AMBIENT" => return Some((C, None)),
        "INFRARED" => return Some((C, Some(IR))),
        "RED" => return Some((C, Some(RED))),
        _ => {}
    }
    let (s, w) = u.split_once('_')?;
    let site = SITES[..4].iter().position(|x| *x == s)?;
    let wl = match w {
        "NIR" => Some(NIR),
        "IR" => Some(IR),
        "RED" => Some(RED),
        "AMB" => None,
        _ => return None,
    };
    Some((site, wl))
}

impl OpticsLayout {
    /// None when no channel is a recognised light channel.
    pub fn from_names<S: AsRef<str>>(names: &[S]) -> Option<OpticsLayout> {
        let mut light = [[None; 3]; 5];
        let mut amb = [None; 5];
        let mut any = false;
        let mut athena = false;
        for (i, n) in names.iter().enumerate() {
            if let Some((site, wl)) = parse_channel(n.as_ref()) {
                athena |= site < C;
                match wl {
                    Some(w) => {
                        light[site][w].get_or_insert(i);
                        any = true;
                    }
                    None => {
                        amb[site].get_or_insert(i);
                    }
                }
            }
        }
        if !any {
            return None;
        }
        let name = if athena {
            match names.len() {
                16 => "athena16".to_string(),
                8 => "athena8".to_string(),
                4 => "athena4".to_string(),
                _ => "other".to_string(),
            }
        } else {
            "classic".to_string()
        };
        Some(OpticsLayout { name, n_channels: names.len(), light, amb })
    }

    fn has(&self, site: usize, wl: usize) -> bool {
        self.light[site][wl].is_some()
    }

    /// Wavelengths in the haemoglobin fit at a site (empty when fewer than two, or the Classic site).
    fn hb_wavelengths(&self, p: &HeartParams, site: usize) -> Vec<usize> {
        if site == C {
            return Vec::new();
        }
        let v: Vec<usize> = (0..3).filter(|&w| self.has(site, w) && (w != RED || p.optics_use_red_for_hb != 0.0)).collect();
        if v.len() >= 2 {
            v
        } else {
            Vec::new()
        }
    }

    fn spo2_capable(&self, site: usize) -> bool {
        self.has(site, RED) && self.has(site, IR)
    }

    fn any_ambient(&self) -> bool {
        self.amb.iter().any(|a| a.is_some())
    }
}

// ---------------------------------------------------------------------------
// Modified Beer-Lambert solve
// ---------------------------------------------------------------------------

/// dHbO and dHbR in micromolar from natural-log optical density changes at the given wavelengths.
pub fn mbll_solve(p: &HeartParams, outer: bool, wls: &[usize], dod: &[f64]) -> Option<(f64, f64)> {
    if wls.len() < 2 || wls.len() != dod.len() {
        return None;
    }
    let d = if outer { p.optics_sep_outer_cm } else { p.optics_sep_inner_cm };
    let (mut a11, mut a12, mut a22, mut b1, mut b2) = (0.0, 0.0, 0.0, 0.0, 0.0);
    for (k, &w) in wls.iter().enumerate() {
        let (dpf, eo, er) = match w {
            NIR => (p.optics_dpf_nir, p.optics_eps_hbo_nir, p.optics_eps_hbr_nir),
            IR => (p.optics_dpf_ir, p.optics_eps_hbo_ir, p.optics_eps_hbr_ir),
            _ => (p.optics_dpf_red, p.optics_eps_hbo_red, p.optics_eps_hbr_red),
        };
        let g = LN_10 * d * dpf;
        let (x, y) = (g * eo, g * er);
        a11 += x * x;
        a12 += x * y;
        a22 += y * y;
        b1 += x * dod[k];
        b2 += y * dod[k];
    }
    let det = a11 * a22 - a12 * a12;
    if det.is_nan() || det.abs() <= 1e-12 * (a11 * a22).max(1e-300) {
        return None;
    }
    let o = (a22 * b1 - a12 * b2) / det;
    let r = (a11 * b2 - a12 * b1) / det;
    let (o, r) = (o * 1e6, r * 1e6);
    (o.is_finite() && r.is_finite()).then_some((o, r))
}

/// The forward model (for tests and documentation): natural-log optical density change at a
/// wavelength index for concentration changes in micromolar.
pub fn mbll_forward(p: &HeartParams, outer: bool, wl: usize, hbo_um: f64, hbr_um: f64) -> f64 {
    let d = if outer { p.optics_sep_outer_cm } else { p.optics_sep_inner_cm };
    let (dpf, eo, er) = match wl {
        NIR => (p.optics_dpf_nir, p.optics_eps_hbo_nir, p.optics_eps_hbr_nir),
        IR => (p.optics_dpf_ir, p.optics_eps_hbo_ir, p.optics_eps_hbr_ir),
        _ => (p.optics_dpf_red, p.optics_eps_hbo_red, p.optics_eps_hbr_red),
    };
    LN_10 * d * dpf * (eo * hbo_um + er * hbr_um) * 1e-6
}

// ---------------------------------------------------------------------------
// Engine state
// ---------------------------------------------------------------------------

/// Causal RBJ Butterworth low-pass with explicit state.
#[derive(Debug, Clone, Copy, Default)]
struct Lp {
    b: [f64; 3],
    a: [f64; 2],
    z: Option<(f64, f64)>,
}

impl Lp {
    fn new(fc: f64, fs: f64) -> Lp {
        let w = 2.0 * PI * fc / fs;
        let alpha = libm::sin(w) / (2.0 * std::f64::consts::FRAC_1_SQRT_2);
        let c = libm::cos(w);
        let a0 = 1.0 + alpha;
        Lp { b: [(1.0 - c) / 2.0 / a0, (1.0 - c) / a0, (1.0 - c) / 2.0 / a0], a: [-2.0 * c / a0, (1.0 - alpha) / a0], z: None }
    }
    fn step(&mut self, x: f64) -> f64 {
        let (mut z1, mut z2) = match self.z {
            Some(z) => z,
            None => {
                // Steady state for a constant input x (unity DC gain).
                (x - self.b[0] * x, self.b[2] * x - self.a[1] * x)
            }
        };
        let y = self.b[0] * x + z1;
        z1 = self.b[1] * x - self.a[0] * y + z2;
        z2 = self.b[2] * x - self.a[1] * y;
        self.z = Some((z1, z2));
        y
    }
}

#[derive(Debug, Clone, Copy, Default)]
struct Chan {
    sum: f64,
    n: u32,
    prev_raw: Option<f64>,
    offset: f64,
    last_good: Option<f64>,
    needs_correct: bool,
    lp: Lp,
}

#[derive(Debug, Clone)]
struct BinRec {
    g: i64,
    te: f64,
    motion: bool,
    /// Corrected log intensity, and its low-passed value.
    l: [[Option<f64>; 3]; 5],
    lp: [[Option<f64>; 3]; 5],
    hb: [Option<(f64, f64)>; 5],
    hb_raw: [Option<(f64, f64)>; 5],
}

#[derive(Debug, Clone)]
struct Baseline {
    t0: f64,
    t1: f64,
    source: &'static str,
    l0: [[Option<f64>; 3]; 5],
    sd_focus: Option<f64>,
}

#[derive(Debug, Clone, Default)]
struct Focus {
    active: bool,
    above_since: Option<f64>,
    enter_t: Option<f64>,
    last_exit: Option<f64>,
    last_te: Option<f64>,
    boosts: u32,
    recoveries: u32,
    sum: f64,
    n: u64,
    z: Option<f64>,
}

/// Per-bin side values.
#[derive(Debug, Clone, Copy, Default)]
struct SideVals {
    hbo: [Option<f64>; 2],
    hbr: [Option<f64>; 2],
    deep: [Option<f64>; 2],
}

pub struct OpticsEngine {
    layout: Option<OpticsLayout>,
    chans: [[Chan; 3]; 5],
    bin: Option<i64>,
    next_t: Option<f64>,
    /// Per site: (t, red, infrared), ambient subtracted, for the blood oxygen estimate.
    hi: [VecDeque<(f64, f64, f64)>; 5],
    motion_ext: VecDeque<(f64, bool)>,
    motion_until: f64,
    first_te: Option<f64>,
    req: Option<(f64, f64, &'static str)>,
    base: Option<Baseline>,
    base_failed: bool,
    auto_done: bool,
    bins: VecDeque<BinRec>,
    focus: Focus,
    effort: Option<bool>,
    events: Vec<OpticsEvent>,
    beta: [Option<f64>; 2],
    slow_slot: Option<i64>,
    mayer: (Measured, Measured),
    nvc: Vec<Coupling>,
    spo2_slot: Option<i64>,
    spo2: Spo2,
}

impl Default for OpticsEngine {
    fn default() -> Self {
        Self::new()
    }
}

fn mean_of(v: &[Option<f64>]) -> Option<f64> {
    let (s, n) = v.iter().flatten().fold((0.0, 0usize), |(s, n), x| (s + x, n + 1));
    (n > 0).then(|| s / n as f64)
}

fn null_spo2(r: Reason) -> Spo2 {
    let m = Measured::null(r);
    Spo2 { pct: m, ratio: m, perfusion_pct: m, quality: m, site: None }
}

impl OpticsEngine {
    pub fn new() -> Self {
        OpticsEngine {
            layout: None,
            chans: [[Chan::default(); 3]; 5],
            bin: None,
            next_t: None,
            hi: Default::default(),
            motion_ext: VecDeque::new(),
            motion_until: f64::NEG_INFINITY,
            first_te: None,
            req: None,
            base: None,
            base_failed: false,
            auto_done: false,
            bins: VecDeque::new(),
            focus: Focus::default(),
            effort: None,
            events: Vec::new(),
            beta: [None; 2],
            slow_slot: None,
            mayer: (Measured::null(Reason::WarmingUp), Measured::null(Reason::WarmingUp)),
            nvc: Vec::new(),
            spo2_slot: None,
            spo2: null_spo2(Reason::NoData),
        }
    }

    /// Declare the optical channel names (stream description order). Unknown names are ignored.
    /// Resets the optics state.
    pub fn set_channels<S: AsRef<str>>(&mut self, names: &[S]) {
        *self = OpticsEngine::new();
        self.layout = OpticsLayout::from_names(names);
    }

    pub fn layout(&self) -> Option<&OpticsLayout> {
        self.layout.as_ref()
    }

    /// External motion flag (from the movement sensor or the EEG engine's motion artifact), effective
    /// from time `t`. Bins already closed are not revised.
    pub fn set_motion(&mut self, t: f64, moving: bool) {
        if !t.is_finite() {
            return;
        }
        if self.motion_ext.back().map(|x| x.1) != Some(moving) {
            self.motion_ext.push_back((t, moving));
        }
    }

    /// Effort marking for the focus score: Some(true) during effort, Some(false) during rest,
    /// None (default) = every valid second after the baseline counts.
    pub fn set_effort(&mut self, effort: Option<bool>) {
        self.effort = effort;
    }

    /// Baseline window for the optics. Applied once data passes t1; replaces an automatic baseline.
    pub fn mark_baseline(&mut self, t0: f64, t1: f64) {
        if t0.is_finite() && t1.is_finite() && t1 > t0 {
            self.req = Some((t0, t1, "marked"));
        }
    }

    pub fn clear_baseline(&mut self) {
        self.req = None;
        self.base = None;
        self.base_failed = false;
        self.auto_done = true;
        self.focus = Focus::default();
    }

    fn ext_motion_in(&self, t0: f64, t1: f64) -> bool {
        let mut state = false;
        for &(t, m) in &self.motion_ext {
            if t <= t0 {
                state = m;
            } else if t <= t1 {
                if m {
                    return true;
                }
            } else {
                break;
            }
        }
        state
    }

    /// Optical samples interleaved by channel, at `ppg_rate_hz`.
    pub fn push(&mut self, p: &HeartParams, t_first: f64, x: &[f32], nch: usize) {
        if p.optics_enable == 0.0 || !t_first.is_finite() {
            return;
        }
        let Some(layout) = self.layout.clone() else { return };
        if nch != layout.n_channels || nch == 0 {
            return;
        }
        let fs = p.ppg_rate_hz;
        let rate = p.resample_hz;
        let n = x.len() / nch;
        if let Some(nt) = self.next_t {
            if t_first > nt + 1.5 / fs {
                // A gap: the pulse buffers restart and the haemodynamic series is gated and re-joined.
                for h in self.hi.iter_mut() {
                    h.clear();
                }
                self.motion_until = self.motion_until.max(t_first + p.optics_motion_hold_s);
                for site in self.chans.iter_mut() {
                    for c in site.iter_mut() {
                        c.needs_correct = true;
                    }
                }
            }
        }
        let sub = p.optics_ambient_subtract != 0.0;
        for i in 0..n {
            let t = t_first + i as f64 / fs;
            if self.next_t.is_some_and(|nt| t < nt - 0.5 / fs) {
                continue; // overlap: never processed twice
            }
            let b = libm::floor(t * rate + 1e-9) as i64;
            if let Some(cb) = self.bin {
                if b > cb {
                    self.close_bin(p, &layout, cb);
                }
            }
            if self.bin.is_none_or(|cb| b > cb) {
                self.bin = Some(b);
            }
            let row = &x[i * nch..(i + 1) * nch];
            for site in 0..5 {
                let amb = if sub { layout.amb[site].map(|k| row[k] as f64).unwrap_or(0.0) } else { 0.0 };
                let mut vals = [None; 3];
                for w in 0..3 {
                    if let Some(k) = layout.light[site][w] {
                        let v = row[k] as f64 - amb;
                        if v.is_finite() && v > p.optics_min_intensity {
                            let c = &mut self.chans[site][w];
                            c.sum += v;
                            c.n += 1;
                            vals[w] = Some(v);
                        }
                    }
                }
                if layout.spo2_capable(site) {
                    let h = &mut self.hi[site];
                    match (vals[RED], vals[IR]) {
                        (Some(r), Some(ir)) => h.push_back((t, r, ir)),
                        _ => h.clear(),
                    }
                    let keep = t - p.optics_spo2_window_s - 1.0;
                    while h.front().is_some_and(|f| f.0 < keep) {
                        h.pop_front();
                    }
                }
            }
        }
        if n > 0 {
            let end = t_first + n as f64 / fs;
            self.next_t = Some(self.next_t.map_or(end, |nt| nt.max(end)));
        }
    }

    fn close_bin(&mut self, p: &HeartParams, layout: &OpticsLayout, b: i64) {
        let rate = p.resample_hz;
        let te = (b + 1) as f64 / rate;
        let g = b + 1;
        let expected = p.ppg_rate_hz / rate;
        let min_n = (p.optics_bin_min_frac * expected).max(1.0);

        // Raw log intensity and internal motion detection.
        let mut raw = [[None; 3]; 5];
        let mut internal = false;
        for site in 0..5 {
            for w in 0..3 {
                let c = &mut self.chans[site][w];
                if layout.light[site][w].is_some() && c.n as f64 >= min_n {
                    let l = ln(c.sum / c.n as f64);
                    if let Some(pr) = c.prev_raw {
                        if (l - pr).abs() > p.optics_motion_step {
                            internal = true;
                        }
                    }
                    c.prev_raw = Some(l);
                    raw[site][w] = Some(l);
                } else {
                    c.prev_raw = None;
                }
                c.sum = 0.0;
                c.n = 0;
            }
        }
        let ext = self.ext_motion_in(te - 1.0 / rate, te);
        if ext || internal {
            self.motion_until = self.motion_until.max(te + p.optics_motion_hold_s);
        }
        let motion = ext || internal || te <= self.motion_until;
        while self.motion_ext.len() > 1 && self.motion_ext[1].0 < te - 10.0 {
            self.motion_ext.pop_front();
        }

        // Corrected and low-passed series.
        let mut l = [[None; 3]; 5];
        let mut lp = [[None; 3]; 5];
        for site in 0..5 {
            for w in 0..3 {
                if layout.light[site][w].is_none() {
                    continue;
                }
                let c = &mut self.chans[site][w];
                if c.lp.b == [0.0; 3] {
                    c.lp = Lp::new(p.optics_lowpass_hz, rate);
                }
                match raw[site][w] {
                    Some(r) if !motion => {
                        if c.needs_correct {
                            if let (Some(last), true) = (c.last_good, p.optics_motion_offset_correct != 0.0) {
                                c.offset = last - r;
                            }
                            c.needs_correct = false;
                        }
                        let v = r + c.offset;
                        c.last_good = Some(v);
                        l[site][w] = Some(v);
                        lp[site][w] = Some(c.lp.step(v));
                    }
                    _ => {
                        c.needs_correct = true;
                        if let Some(last) = c.last_good {
                            c.lp.step(last); // keep the filter continuous; output is not used
                        }
                    }
                }
            }
        }
        if self.first_te.is_none() && l.iter().flatten().any(|v| v.is_some()) {
            self.first_te = Some(te);
        }
        self.bins.push_back(BinRec { g, te, motion, l, lp, hb: [None; 5], hb_raw: [None; 5] });
        while self.bins.front().is_some_and(|f| f.te < te - p.optics_history_s) {
            self.bins.pop_front();
        }

        // Baseline: automatic request, then application once data passes t1.
        if self.req.is_none() && self.base.is_none() && !self.auto_done && p.optics_auto_baseline_s > 0.0 {
            if let Some(ft) = self.first_te {
                if te >= ft + p.optics_auto_baseline_s - 1e-9 {
                    self.req = Some((ft - 1.0 / rate, ft + p.optics_auto_baseline_s, "auto"));
                }
            }
        }
        if let Some((t0, t1, src)) = self.req {
            if te >= t1 - 1e-9 {
                self.req = None;
                if src == "auto" {
                    self.auto_done = true;
                }
                self.apply_baseline(p, layout, t0, t1, src);
            }
        }

        // Haemoglobin for this bin.
        if let Some((l0, sd)) = self.base.as_ref().map(|b| (b.l0, b.sd_focus)) {
            let mut hb = [None; 5];
            let mut hb_raw = [None; 5];
            for site in 0..4 {
                let wls = layout.hb_wavelengths(p, site);
                if wls.is_empty() {
                    continue;
                }
                hb[site] = solve_site(p, site, &wls, &l0[site], &lp[site]);
                hb_raw[site] = solve_site(p, site, &wls, &l0[site], &l[site]);
            }
            let rec = self.bins.back_mut().expect("just pushed");
            rec.hb = hb;
            rec.hb_raw = hb_raw;
            let sv = self.side_vals(p, &hb);
            let fz = self.focus_metric(p, &sv);
            self.update_focus(p, te, fz.zip(sd).map(|(v, s)| v / s));
        }
    }

    fn apply_baseline(&mut self, p: &HeartParams, layout: &OpticsLayout, t0: f64, t1: f64, src: &'static str) {
        let rate = p.resample_hz;
        let want = ((t1 - t0) * rate).round().max(1.0);
        let mut l0 = [[None; 3]; 5];
        let mut any_site = false;
        for site in 0..4 {
            let wls = layout.hb_wavelengths(p, site);
            if wls.is_empty() {
                continue;
            }
            let mut ok = true;
            for &w in &wls {
                let v: Vec<f64> = self.bins.iter().filter(|b| b.te > t0 && b.te <= t1 + 1e-9).filter_map(|b| b.l[site][w]).collect();
                if (v.len() as f64) < p.optics_baseline_min_frac * want {
                    ok = false;
                    break;
                }
                l0[site][w] = Some(v.iter().sum::<f64>() / v.len() as f64);
            }
            if ok {
                any_site = true;
            } else {
                l0[site] = [None; 3];
            }
        }
        if !any_site {
            self.base_failed = true;
            return;
        }
        // Focus scale: SD of the focus metric over the baseline window, from the low-passed series.
        let mut vals = Vec::new();
        let recs: Vec<BinRec> = self.bins.iter().filter(|b| b.te > t0 && b.te <= t1 + 1e-9).cloned().collect();
        for b in &recs {
            let mut hb = [None; 5];
            for (site, h) in hb.iter_mut().enumerate().take(4) {
                let wls = layout.hb_wavelengths(p, site);
                if !wls.is_empty() {
                    *h = solve_site(p, site, &wls, &l0[site], &b.lp[site]);
                }
            }
            let sv = self.side_vals(p, &hb);
            if let Some(v) = self.focus_metric(p, &sv) {
                vals.push(v);
            }
        }
        let sd_focus = if vals.len() >= 10 {
            let m = vals.iter().sum::<f64>() / vals.len() as f64;
            let var = vals.iter().map(|v| (v - m) * (v - m)).sum::<f64>() / (vals.len() - 1) as f64;
            Some(var.sqrt().max(p.optics_focus_sd_floor_um))
        } else {
            None
        };
        self.base = Some(Baseline { t0, t1, source: src, l0, sd_focus });
        self.base_failed = false;
        self.focus = Focus::default();
    }

    fn side_vals(&self, _p: &HeartParams, hb: &[Option<(f64, f64)>; 5]) -> SideVals {
        let mut sv = SideVals::default();
        for (s, sites) in SIDES.iter().enumerate() {
            sv.hbo[s] = mean_of(&[hb[sites[0]].map(|x| x.0), hb[sites[1]].map(|x| x.0)]);
            sv.hbr[s] = mean_of(&[hb[sites[0]].map(|x| x.1), hb[sites[1]].map(|x| x.1)]);
            if let (Some(o), Some(i), Some(beta)) = (hb[sites[0]], hb[sites[1]], self.beta[s]) {
                sv.deep[s] = Some(o.0 - beta * i.0);
            }
        }
        sv
    }

    fn focus_metric(&self, p: &HeartParams, sv: &SideVals) -> Option<f64> {
        let use_deep = p.optics_focus_use_deep != 0.0;
        let pick = |s: usize| if use_deep { sv.deep[s].or(sv.hbo[s]) } else { sv.hbo[s] };
        mean_of(&[pick(0), pick(1)])
    }

    fn update_focus(&mut self, p: &HeartParams, te: f64, z: Option<f64>) {
        let f = &mut self.focus;
        f.z = z;
        let Some(z) = z else {
            f.above_since = None;
            return;
        };
        let level = (0.5 + z / (2.0 * p.optics_focus_z_full)).clamp(0.0, 1.0);
        if self.effort != Some(false) {
            f.sum += level;
            f.n += 1;
        }
        if f.active {
            if z < p.optics_focus_z_exit {
                f.active = false;
                f.enter_t = None;
                f.last_exit = Some(te);
            }
        } else if z >= p.optics_focus_z_enter {
            let since = *f.above_since.get_or_insert(te);
            if te - since >= p.optics_focus_dwell_s - 1e-9 {
                f.active = true;
                f.enter_t = Some(te);
                f.above_since = None;
                f.boosts += 1;
                self.events.push(OpticsEvent { t: te, kind: "boost".into() });
                if f.last_exit.is_some_and(|x| te - x <= p.optics_focus_recovery_window_s) {
                    f.recoveries += 1;
                    self.events.push(OpticsEvent { t: te, kind: "recovery".into() });
                }
            }
        } else {
            f.above_since = None;
        }
        f.last_te = Some(te);
    }

    // -----------------------------------------------------------------------
    // Frame
    // -----------------------------------------------------------------------

    /// The optics block for a frame at `t`. `brain`: (name, grid series on the `resample_hz` grid, suspect).
    pub fn frame(&mut self, p: &HeartParams, seed: u64, t: f64, brain: &[BrainRef]) -> Option<Optics> {
        if p.optics_enable == 0.0 {
            return None;
        }
        let layout = self.layout.clone()?;
        let rate = p.resample_hz;
        let latest = self.bins.back().filter(|b| t - b.te <= 2.0f64.max(3.0 / rate)).cloned();
        let motion = latest.as_ref().is_some_and(|b| b.motion);

        // Slow measures.
        let slot = libm::floor(t / p.optics_slow_update_s) as i64;
        if self.slow_slot != Some(slot) {
            self.slow_slot = Some(slot);
            self.update_beta(p, &layout);
            self.mayer = self.compute_mayer(p);
            self.nvc = self.compute_nvc(p, seed, brain);
        }
        let s2 = libm::floor(t / 1.0) as i64;
        if self.spo2_slot != Some(s2) {
            self.spo2_slot = Some(s2);
            self.spo2 = self.compute_spo2(p, &layout, t);
        }

        // Why a haemoglobin value is null right now (for sites that could have one).
        let why = if latest.is_none() {
            Reason::NoData
        } else if motion {
            Reason::Artifact
        } else if self.base.is_none() {
            if self.base_failed {
                Reason::InsufficientClean
            } else {
                Reason::WarmingUp
            }
        } else {
            Reason::InsufficientClean
        };
        let hb = latest.as_ref().map(|b| b.hb).unwrap_or([None; 5]);
        let m = |v: Option<f64>| v.map(Measured::ok).unwrap_or(Measured::null(why));

        let mut sites = Vec::new();
        for site in 0..4 {
            let wls = layout.hb_wavelengths(p, site);
            if wls.is_empty() {
                continue;
            }
            let h = hb[site];
            sites.push(OpticsSite {
                site: SITES[site].to_string(),
                hbo_um: m(h.map(|x| x.0)),
                hbr_um: m(h.map(|x| x.1)),
                hbt_um: m(h.map(|x| x.0 + x.1)),
                wavelengths: wls.iter().map(|&w| WAVELENGTHS[w].to_string()).collect(),
            });
        }
        let any_fnirs = !sites.is_empty();
        let sv = self.side_vals(p, &hb);
        let side = |s: usize| -> OpticsSide {
            let capable = SIDES[s].iter().any(|&k| !layout.hb_wavelengths(p, k).is_empty());
            if !capable {
                let n = Measured::null(Reason::NotAvailable);
                return OpticsSide { hbo_um: n, hbr_um: n, hbt_um: n, hbo_deep_um: n };
            }
            let deep_why = if self.beta[s].is_none() && why == Reason::InsufficientClean { Reason::WarmingUp } else { why };
            let deep_capable = SIDES[s].iter().all(|&k| !layout.hb_wavelengths(p, k).is_empty());
            OpticsSide {
                hbo_um: m(sv.hbo[s]),
                hbr_um: m(sv.hbr[s]),
                hbt_um: m(sv.hbo[s].zip(sv.hbr[s]).map(|(a, b)| a + b)),
                hbo_deep_um: if !deep_capable {
                    Measured::null(Reason::NotAvailable)
                } else {
                    sv.deep[s].map(Measured::ok).unwrap_or(Measured::null(deep_why))
                },
            }
        };
        let (left, right) = (side(0), side(1));
        let na = Measured::null(Reason::NotAvailable);
        let hbo = if any_fnirs { m(mean_of(&sv.hbo)) } else { na };
        let hbr = if any_fnirs { m(mean_of(&sv.hbr)) } else { na };
        let asym = if left.hbo_um.why == Reason::NotAvailable || right.hbo_um.why == Reason::NotAvailable {
            na
        } else {
            m(sv.hbo[0].zip(sv.hbo[1]).map(|(a, b)| a - b))
        };

        // Focus.
        let f = &self.focus;
        let fresh_z = if latest.as_ref().is_some_and(|b| Some(b.te) == f.last_te) { f.z } else { None };
        let focus_why = if !any_fnirs {
            Reason::NotAvailable
        } else if self.base.as_ref().is_some_and(|b| b.sd_focus.is_none()) {
            Reason::InsufficientClean
        } else {
            why
        };
        let fm = |v: Option<f64>| if any_fnirs { v.map(Measured::ok).unwrap_or(Measured::null(focus_why)) } else { na };
        let level = fresh_z.map(|z| 100.0 * (0.5 + z / (2.0 * p.optics_focus_z_full)).clamp(0.0, 1.0));
        let score = if !any_fnirs {
            na
        } else if f.n > 0 {
            Measured::ok(100.0 * f.sum / f.n as f64)
        } else {
            Measured::null(if self.base.is_some() { Reason::WarmingUp } else { focus_why })
        };
        let focus = OpticsFocus {
            level: fm(level),
            z: fm(fresh_z),
            active: f.active,
            for_s: match (f.active, f.enter_t, latest.as_ref()) {
                (true, Some(e), Some(b)) => (b.te - e).max(0.0),
                _ => 0.0,
            },
            boosts: f.boosts,
            recoveries: f.recoveries,
            score,
            events: std::mem::take(&mut self.events),
        };

        let baseline = match (&self.base, self.req) {
            (_, Some((t0, t1, src))) => OpticsBaseline { state: "collecting".into(), source: Some(src.into()), t0: Some(t0), t1: Some(t1) },
            (Some(b), None) => OpticsBaseline { state: "set".into(), source: Some(b.source.into()), t0: Some(b.t0), t1: Some(b.t1) },
            (None, None) if self.base_failed => OpticsBaseline { state: "insufficient".into(), source: None, t0: None, t1: None },
            _ => OpticsBaseline { state: "none".into(), source: None, t0: None, t1: None },
        };
        let (mayer_share, mayer_hz) = if any_fnirs { self.mayer } else { (na, na) };

        Some(Optics {
            layout: layout.name.clone(),
            ambient_subtracted: p.optics_ambient_subtract != 0.0 && layout.any_ambient(),
            motion,
            baseline,
            sites,
            left,
            right,
            hbo_um: hbo,
            hbr_um: hbr,
            asymmetry_um: asym,
            focus,
            spo2: self.spo2.clone(),
            mayer_share,
            mayer_hz,
            nvc: if any_fnirs { self.nvc.clone() } else { Vec::new() },
        })
    }

    fn update_beta(&mut self, p: &HeartParams, layout: &OpticsLayout) {
        let Some(last) = self.bins.back() else { return };
        let t_end = last.te;
        let want = p.optics_deep_window_s * p.resample_hz;
        for (s, sites) in SIDES.iter().enumerate() {
            if layout.hb_wavelengths(p, sites[0]).is_empty() || layout.hb_wavelengths(p, sites[1]).is_empty() {
                self.beta[s] = None;
                continue;
            }
            let pairs: Vec<(f64, f64)> = self
                .bins
                .iter()
                .filter(|b| b.te > t_end - p.optics_deep_window_s)
                .filter_map(|b| b.hb[sites[0]].zip(b.hb[sites[1]]).map(|(o, i)| (o.0, i.0)))
                .collect();
            if (pairs.len() as f64) < 0.5 * want {
                continue; // keep the previous fit, if any
            }
            let n = pairs.len() as f64;
            let (mo, mi) = (pairs.iter().map(|x| x.0).sum::<f64>() / n, pairs.iter().map(|x| x.1).sum::<f64>() / n);
            let (mut c, mut v) = (0.0, 0.0);
            for (o, i) in &pairs {
                c += (o - mo) * (i - mi);
                v += (i - mi) * (i - mi);
            }
            self.beta[s] = (v > 0.0).then(|| c / v).filter(|b| b.is_finite());
        }
    }

    /// Overall raw (not low-passed) HbO on the bin grid over the last `dur` seconds, with validity.
    fn hbo_raw_series(&self, g0: i64, g1: i64) -> (Vec<f64>, Vec<bool>) {
        let n = (g1 - g0 + 1).max(0) as usize;
        let mut v = vec![0.0; n];
        let mut ok = vec![false; n];
        for b in self.bins.iter().filter(|b| b.g >= g0 && b.g <= g1) {
            let mut sides = [None; 2];
            for (s, sites) in SIDES.iter().enumerate() {
                sides[s] = mean_of(&[b.hb_raw[sites[0]].map(|x| x.0), b.hb_raw[sites[1]].map(|x| x.0)]);
            }
            if let Some(x) = mean_of(&sides) {
                if !b.motion {
                    v[(b.g - g0) as usize] = x;
                    ok[(b.g - g0) as usize] = true;
                }
            }
        }
        (v, ok)
    }

    fn compute_mayer(&self, p: &HeartParams) -> (Measured, Measured) {
        let warm = (Measured::null(Reason::WarmingUp), Measured::null(Reason::WarmingUp));
        if self.base.is_none() {
            return warm;
        }
        let Some(last) = self.bins.back() else { return warm };
        let rate = p.resample_hz;
        let n = (p.optics_mayer_window_s * rate).round() as i64;
        let (mut v, ok) = self.hbo_raw_series(last.g - n + 1, last.g);
        let good = ok.iter().filter(|&&o| o).count();
        if (good as f64) < p.optics_mayer_min_cover * n as f64 {
            let r = if self.base.as_ref().is_some_and(|b| last.te - b.t1 < p.optics_mayer_window_s) { Reason::WarmingUp } else { Reason::InsufficientClean };
            return (Measured::null(r), Measured::null(r));
        }
        // Linear interpolation over gated bins (at most 1 - min_cover of the window).
        let idx: Vec<usize> = (0..v.len()).filter(|&i| ok[i]).collect();
        for i in 0..v.len() {
            if ok[i] {
                continue;
            }
            let after = idx.iter().position(|&j| j > i);
            let (a, b) = match after {
                Some(0) => (idx[0], idx[0]),
                Some(k) => (idx[k - 1], idx[k]),
                None => (*idx.last().unwrap(), *idx.last().unwrap()),
            };
            v[i] = if a == b { v[a] } else { v[a] + (v[b] - v[a]) * (i - a) as f64 / (b - a) as f64 };
        }
        let s = Spectrum::multitaper(&v, rate, 4.0, 3);
        let total = s.band_power(p.optics_mayer_total_lo_hz, p.optics_mayer_total_hi_hz);
        if total.is_nan() || total <= 0.0 {
            let r = Reason::Unresolved;
            return (Measured::null(r), Measured::null(r));
        }
        let share = Measured::ok(s.band_power(p.optics_mayer_lo_hz, p.optics_mayer_hi_hz) / total);
        let hz = match s.peak(p.optics_mayer_lo_hz, p.optics_mayer_hi_hz) {
            Some((f, d)) => {
                let bg = s.median_excluding(p.optics_mayer_total_lo_hz, p.optics_mayer_total_hi_hz, p.optics_mayer_lo_hz, p.optics_mayer_hi_hz);
                if bg > 0.0 && d >= p.optics_mayer_min_peak_ratio * bg {
                    Measured::ok(f)
                } else {
                    Measured::null(Reason::NotConfirmed)
                }
            }
            None => Measured::null(Reason::NotConfirmed),
        };
        (share, hz)
    }

    fn compute_nvc(&self, p: &HeartParams, seed: u64, brain: &[BrainRef]) -> Vec<Coupling> {
        let Some(last) = self.bins.back() else { return Vec::new() };
        if brain.is_empty() {
            return Vec::new();
        }
        let fs = p.resample_hz;
        let n = (p.coupling_window_s * fs).round() as i64;
        let g_end = last.g;
        let g0 = g_end - n + 1;
        let lag = (p.optics_nvc_lag_s * fs).round() as i64;
        let (hbo, mut ok) = self.hbo_raw_series(g0, g_end);
        if self.base.is_none() {
            ok.iter_mut().for_each(|o| *o = false);
        }
        let warming = self.first_te.is_none_or(|f| last.te - f < p.coupling_window_s);
        let mut out = Vec::new();
        for (name, vals, suspect) in brain {
            let mut br = vec![0.0; n as usize];
            let mut br_ok = vec![false; n as usize];
            for (&g, v) in vals.range(g0 - lag..=g_end - lag) {
                if let Some(v) = v {
                    let i = (g + lag - g0) as usize;
                    br[i] = *v;
                    br_ok[i] = true;
                }
            }
            out.extend(coupling::couple(p, seed ^ 0x0F71_C5A5, name, g_end, fs, &hbo, &ok, &br, &br_ok, *suspect, warming));
        }
        out
    }

    fn compute_spo2(&self, p: &HeartParams, layout: &OpticsLayout, t: f64) -> Spo2 {
        let sites: Vec<usize> = (0..5).filter(|&s| layout.spo2_capable(s)).collect();
        if sites.is_empty() {
            return null_spo2(Reason::NotAvailable);
        }
        let fs = p.ppg_rate_hz;
        let w = p.optics_spo2_window_s;
        let need = (0.9 * w * fs) as usize;
        let motion = t <= self.motion_until || self.bins.iter().rev().take_while(|b| b.te > t - w).any(|b| b.motion);
        let mut best: Option<(f64, Spo2)> = None;
        let mut fallback = Reason::NoData;
        for &site in &sites {
            let buf: Vec<(f64, f64, f64)> = self.hi[site].iter().filter(|x| x.0 > t - w && x.0 <= t).copied().collect();
            if buf.len() < need || buf.last().is_none_or(|x| t - x.0 > 1.0) {
                continue;
            }
            if motion {
                fallback = Reason::Artifact;
                continue;
            }
            let red: Vec<f64> = buf.iter().map(|x| x.1).collect();
            let ir: Vec<f64> = buf.iter().map(|x| x.2).collect();
            let n = red.len() as f64;
            let (dc_r, dc_i) = (red.iter().sum::<f64>() / n, ir.iter().sum::<f64>() / n);
            let pad = fs as usize;
            let ar = filtfilt_bandpass(&red, fs, p.optics_spo2_band_lo_hz, p.optics_spo2_band_hi_hz, pad);
            let ai = filtfilt_bandpass(&ir, fs, p.optics_spo2_band_lo_hz, p.optics_spo2_band_hi_hz, pad);
            let (mr, mi) = (ar.iter().sum::<f64>() / n, ai.iter().sum::<f64>() / n);
            let (mut c, mut vr, mut vi) = (0.0, 0.0, 0.0);
            for k in 0..ar.len() {
                c += (ar[k] - mr) * (ai[k] - mi);
                vr += (ar[k] - mr) * (ar[k] - mr);
                vi += (ai[k] - mi) * (ai[k] - mi);
            }
            if !(vr > 0.0 && vi > 0.0 && dc_r > 0.0 && dc_i > 0.0) {
                fallback = Reason::Weak;
                continue;
            }
            let corr = c / (vr * vi).sqrt();
            let pi = 100.0 * 2.0 * std::f64::consts::SQRT_2 * (vi / n).sqrt() / dc_i;
            let k = c / vi;
            let ratio = k * dc_i / dc_r;
            let mut out = Spo2 {
                pct: Measured::null(Reason::Weak),
                ratio: if k > 0.0 { Measured::ok(ratio) } else { Measured::null(Reason::Weak) },
                perfusion_pct: Measured::ok(pi),
                quality: Measured::ok(corr.max(0.0)),
                site: Some(SITES[site].to_string()),
            };
            if pi >= p.optics_spo2_min_pi_pct && corr >= p.optics_spo2_min_corr && k > 0.0 {
                let s = p.optics_spo2_a - p.optics_spo2_b * ratio;
                out.pct = if s >= p.optics_spo2_min_pct && s <= p.optics_spo2_max_pct { Measured::ok(s) } else { Measured::null(Reason::Unresolved) };
            }
            let rank = corr + if out.pct.is_ok() { 10.0 } else { 0.0 };
            if best.as_ref().is_none_or(|b| rank > b.0) {
                best = Some((rank, out));
            }
        }
        best.map(|b| b.1).unwrap_or_else(|| null_spo2(fallback))
    }
}

fn solve_site(p: &HeartParams, site: usize, wls: &[usize], l0: &[Option<f64>; 3], l: &[Option<f64>; 3]) -> Option<(f64, f64)> {
    let mut dod = Vec::with_capacity(wls.len());
    for &w in wls {
        dod.push(l0[w]? - l[w]?);
    }
    mbll_solve(p, site == 0 || site == 3, wls, &dod)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mbll_roundtrip_two_and_three_wavelengths() {
        let mut p = HeartParams::default();
        for wls in [vec![NIR, IR], vec![NIR, IR, RED]] {
            if wls.len() == 3 {
                p.optics_use_red_for_hb = 1.0;
            }
            for outer in [true, false] {
                let dod: Vec<f64> = wls.iter().map(|&w| mbll_forward(&p, outer, w, 0.8, -0.3)).collect();
                let (o, r) = mbll_solve(&p, outer, &wls, &dod).unwrap();
                assert!((o - 0.8).abs() < 1e-9 && (r + 0.3).abs() < 1e-9, "{o} {r}");
            }
        }
    }

    #[test]
    fn layout_names() {
        let a16 = ["LO_NIR", "RO_NIR", "LO_IR", "RO_IR", "LI_NIR", "RI_NIR", "LI_IR", "RI_IR", "LO_RED", "RO_RED", "LO_AMB", "RO_AMB", "LI_RED", "RI_RED", "LI_AMB", "RI_AMB"];
        let l = OpticsLayout::from_names(&a16).unwrap();
        assert_eq!(l.name, "athena16");
        assert_eq!(l.light[0][NIR], Some(0));
        assert_eq!(l.amb[2], Some(15));
        assert!(l.spo2_capable(0));
        let l4 = OpticsLayout::from_names(&a16[4..8]).unwrap();
        assert_eq!(l4.name, "athena4");
        assert!(!l4.spo2_capable(1));
        let c = OpticsLayout::from_names(&["ambient", "infrared", "red"]).unwrap();
        assert_eq!(c.name, "classic");
        assert!(c.spo2_capable(C));
        assert!(c.hb_wavelengths(&HeartParams::default(), C).is_empty());
        assert!(OpticsLayout::from_names(&["x", "y"]).is_none());
    }
}
