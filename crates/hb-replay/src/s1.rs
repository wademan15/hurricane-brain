//! Section 2: Session 1 (eyes_closed): spectrum, 1/f fit comparison, alpha reactivity, IAF, and
//! the cascade / PAC parameter sweep.

use crate::frames::{self, get, in_range, measured, series};
use crate::replay::{replay, Block, Prepared, ReplayOpts};
use crate::util::{band_power, fmt, mean, median, near_mains, num, sd, slope, MtAvg};
use crate::Session;
use hb_engine::spectral::{analyse_site, Member, SiteSpec, WindowAnalyzer};
use hb_engine::types::ParamValue;
use hb_engine::Params;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::fmt::Write;

/// Block-averaged spectra: window, hop, multitaper half-bandwidth.
pub const SPEC_WIN_S: f64 = 4.0;
pub const SPEC_HOP_S: f64 = 2.0;
pub const SPEC_W_HZ: f64 = 0.5;
/// Stretches with a raw peak-to-peak range above this are left out of the block averages (blinks,
/// pops, rail). A harness screen, not the engine's gating.
pub const MAX_P2P_UV: f64 = 400.0;
/// Robust fitting: bins more than this many robust SDs above the fit are excluded (peaks).
pub const ROBUST_K: f64 = 2.0;
pub const MAINS_HALF_HZ: f64 = 2.0;
/// Where the residual alpha peak is searched, Hz.
pub const RESID_LO_HZ: f64 = 7.0;
pub const RESID_HI_HZ: f64 = 13.0;
/// Alpha band for reactivity, Hz.
pub const ALPHA_LO_HZ: f64 = 8.0;
pub const ALPHA_HI_HZ: f64 = 12.0;
/// "Absorbs alpha": the curve's residual alpha height is under this fraction of the linear fit's.
pub const ABSORB_RATIO: f64 = 0.5;
/// Harness IAF: 8 s windows; a window's IAF is reported only when the residual peak is at least
/// this high above the linear fit, dB. Not a confirmed peak (engine rule 2 is not applied).
pub const IAF_WIN_S: f64 = 8.0;
pub const IAF_MIN_DB: f64 = 3.0;
/// Sweep axes.
pub const SWEEP_TOL: [f64; 4] = [0.01, 0.02, 0.035, 0.05];
pub const SWEEP_WIN: [f64; 3] = [2.0, 4.0, 8.0];
/// Cascade background model (`cascade_aperiodic`) x spectrum sites (`cascade_spectrum`).
pub const SWEEP_APERIODIC: [&str; 2] = ["linear", "knee"];
pub const SWEEP_SPECTRUM: [&str; 2] = ["all", "ears"];
pub const TOL_PARAMS: [&str; 2] = ["tolerance", "cascade_sigma_phi"];
pub const WIN_PARAMS: [&str; 3] = ["slow_window_s", "cascade_stft_s", "cascade_pac_window_s"];
/// Carrier (phase) bands for the cycle count, Hz: name, centre.
pub const CARRIERS: [(&str, f64); 3] = [("delta", 2.5), ("theta", 6.0), ("alpha", 10.5)];

pub fn params_json() -> Value {
    json!({
        "spectrum": { "window_s": SPEC_WIN_S, "hop_s": SPEC_HOP_S, "multitaper_w_hz": SPEC_W_HZ, "max_p2p_uv": MAX_P2P_UV },
        "fit": { "robust_k_sd": ROBUST_K, "mains_half_hz": MAINS_HALF_HZ, "resid_band_hz": [RESID_LO_HZ, RESID_HI_HZ], "absorb_ratio": ABSORB_RATIO },
        "alpha_band_hz": [ALPHA_LO_HZ, ALPHA_HI_HZ],
        "iaf": { "window_s": IAF_WIN_S, "min_resid_db": IAF_MIN_DB },
        "sweep": { "tolerance": SWEEP_TOL, "window_s": SWEEP_WIN, "tolerance_params": TOL_PARAMS, "window_params": WIN_PARAMS },
    })
}

// ---------------------------------------------------------------------------------------------
// Background fits (harness)
// ---------------------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Model {
    /// Polynomial in log10 f with this many coefficients (2 = straight line).
    Poly(usize),
    /// FOOOF knee: log10 P = b - log10(k + f^chi).
    Knee,
}

#[derive(Clone, Debug)]
pub struct Fit {
    /// Fitted log10 PSD at every bin (NaN at f = 0).
    pub y: Vec<f64>,
    pub exponent: Option<f64>,
    pub knee: Option<f64>,
    pub inliers: usize,
    pub rms: f64,
}

fn solve(mut a: Vec<Vec<f64>>, mut b: Vec<f64>) -> Option<Vec<f64>> {
    let n = b.len();
    for c in 0..n {
        let p = (c..n).max_by(|&i, &j| a[i][c].abs().total_cmp(&a[j][c].abs()))?;
        if a[p][c].abs() < 1e-300 {
            return None;
        }
        a.swap(c, p);
        b.swap(c, p);
        for r in c + 1..n {
            let f = a[r][c] / a[c][c];
            let (top, bottom) = a.split_at_mut(r);
            for (x, y) in bottom[0][c..n].iter_mut().zip(&top[c][c..n]) {
                *x -= f * y;
            }
            b[r] -= f * b[c];
        }
    }
    let mut x = vec![0.0; n];
    for c in (0..n).rev() {
        let s: f64 = (c + 1..n).map(|k| a[c][k] * x[k]).sum();
        x[c] = (b[c] - s) / a[c][c];
    }
    Some(x)
}

fn poly_fit(xs: &[f64], ys: &[f64], terms: usize, mid: f64, half: f64) -> Option<Vec<f64>> {
    let mut a = vec![vec![0.0; terms]; terms];
    let mut b = vec![0.0; terms];
    for (x, y) in xs.iter().zip(ys) {
        let u = (x - mid) / half;
        let g: Vec<f64> = (0..terms).map(|k| libm::pow(u, k as f64)).collect();
        for i in 0..terms {
            for j in 0..terms {
                a[i][j] += g[i] * g[j];
            }
            b[i] += g[i] * y;
        }
    }
    solve(a, b)
}

fn knee_fit(fs: &[f64], ys: &[f64]) -> Option<(f64, f64, f64)> {
    // (b, k, chi) minimising squared error; b is the mean for fixed (k, chi).
    let sse = |k: f64, chi: f64| -> (f64, f64) {
        let l: Vec<f64> = fs.iter().map(|f| libm::log10(k + libm::pow(*f, chi))).collect();
        let b = ys.iter().zip(&l).map(|(y, l)| y + l).sum::<f64>() / ys.len() as f64;
        (ys.iter().zip(&l).map(|(y, l)| (y - (b - l)) * (y - (b - l))).sum(), b)
    };
    let mut best = (f64::INFINITY, 0.0, 0.0, 0.0);
    let try_ = |k: f64, chi: f64, best: &mut (f64, f64, f64, f64)| {
        let (e, b) = sse(k, chi);
        if e < best.0 {
            *best = (e, b, k, chi);
        }
    };
    for ci in 0..=70 {
        let chi = 0.5 + ci as f64 * 0.05;
        try_(0.0, chi, &mut best);
        for ki in 0..=60 {
            try_(libm::pow(10.0, -2.0 + ki as f64 * 0.1), chi, &mut best);
        }
    }
    // Refine around the best point.
    let (_, _, k0, c0) = best;
    let lk0 = if k0 > 0.0 { libm::log10(k0) } else { -2.0 };
    for ci in -20..=20 {
        let chi = c0 + ci as f64 * 0.005;
        if chi <= 0.0 {
            continue;
        }
        for ki in -20..=20 {
            try_(libm::pow(10.0, lk0 + ki as f64 * 0.01), chi, &mut best);
        }
    }
    if best.0.is_finite() {
        Some((best.1, best.2, best.3))
    } else {
        None
    }
}

/// Robust fit of log10 PSD over [lo, hi] Hz, mains zones excluded.
pub fn fit(psd: &[f64], df: f64, lo: f64, hi: f64, model: Model, mains: Option<u32>) -> Option<Fit> {
    let idx: Vec<usize> = (1..psd.len()).filter(|&i| {
        let f = i as f64 * df;
        f >= lo && f <= hi && psd[i] > 0.0 && !near_mains(f, mains, MAINS_HALF_HZ)
    }).collect();
    if idx.len() < 10 {
        return None;
    }
    let xs: Vec<f64> = idx.iter().map(|&i| libm::log10(i as f64 * df)).collect();
    let fs: Vec<f64> = idx.iter().map(|&i| i as f64 * df).collect();
    let ys: Vec<f64> = idx.iter().map(|&i| libm::log10(psd[i])).collect();
    let (mid, half) = ((libm::log10(lo.max(df)) + libm::log10(hi)) / 2.0, (libm::log10(hi) - libm::log10(lo.max(df))) / 2.0);
    let mut inl = vec![true; idx.len()];
    let mut model_y: Box<dyn Fn(f64) -> f64> = Box::new(|_| f64::NAN);
    let (mut exponent, mut knee) = (None, None);
    for _ in 0..10 {
        let sx: Vec<f64> = xs.iter().zip(&inl).filter(|(_, k)| **k).map(|(x, _)| *x).collect();
        let sf: Vec<f64> = fs.iter().zip(&inl).filter(|(_, k)| **k).map(|(x, _)| *x).collect();
        let sy: Vec<f64> = ys.iter().zip(&inl).filter(|(_, k)| **k).map(|(x, _)| *x).collect();
        if sx.len() < 8 {
            return None;
        }
        match model {
            Model::Poly(terms) => {
                let c = poly_fit(&sx, &sy, terms, mid, half)?;
                // Exponent: minus the curve's slope in log-log at 10 Hz (for a line, its slope).
                let u10 = (1.0 - mid) / half;
                let d: f64 = c.iter().enumerate().skip(1).map(|(k, ck)| k as f64 * ck * libm::pow(u10, (k - 1) as f64)).sum();
                exponent = Some(-d / half);
                model_y = Box::new(move |x: f64| {
                    let u = (x - mid) / half;
                    c.iter().enumerate().map(|(k, ck)| ck * libm::pow(u, k as f64)).sum()
                });
            }
            Model::Knee => {
                let (b, k, chi) = knee_fit(&sf, &sy)?;
                exponent = Some(chi);
                knee = Some(k);
                model_y = Box::new(move |x: f64| b - libm::log10(k + libm::pow(libm::pow(10.0, x), chi)));
            }
        }
        let r: Vec<f64> = xs.iter().zip(&ys).map(|(x, y)| y - model_y(*x)).collect();
        let ri: Vec<f64> = r.iter().zip(&inl).filter(|(_, k)| **k).map(|(v, _)| *v).collect();
        let med = median(&ri).unwrap_or(0.0);
        let dev: Vec<f64> = ri.iter().map(|v| (v - med).abs()).collect();
        let s = 1.4826 * median(&dev).unwrap_or(0.0);
        let new: Vec<bool> = r.iter().map(|v| s <= 0.0 || *v - med <= ROBUST_K * s).collect();
        if new == inl {
            break;
        }
        inl = new;
    }
    let r: Vec<f64> = xs.iter().zip(&ys).zip(&inl).filter(|(_, k)| **k).map(|((x, y), _)| y - model_y(*x)).collect();
    let rms = libm::sqrt(r.iter().map(|v| v * v).sum::<f64>() / r.len().max(1) as f64);
    let y = (0..psd.len()).map(|i| if i == 0 { f64::NAN } else { model_y(libm::log10(i as f64 * df)) }).collect();
    Some(Fit { y, exponent, knee, inliers: inl.iter().filter(|k| **k).count(), rms })
}

/// Residual alpha: (height dB, frequency, area above fit dB*Hz, area above fit uV^2).
pub fn residual_alpha(psd: &[f64], df: f64, f: &Fit) -> (Option<f64>, Option<f64>, f64, f64) {
    let mut best: Option<(f64, f64)> = None;
    let (mut a_db, mut a_uv) = (0.0, 0.0);
    for (i, (&pv, &fy)) in psd.iter().zip(&f.y).enumerate().skip(1) {
        let fr = i as f64 * df;
        if !(RESID_LO_HZ..=RESID_HI_HZ).contains(&fr) || pv <= 0.0 || !fy.is_finite() {
            continue;
        }
        let r = 10.0 * (libm::log10(pv) - fy);
        if best.is_none_or(|b| r > b.0) {
            best = Some((r, fr));
        }
        a_db += r.max(0.0) * df;
        a_uv += (pv - libm::pow(10.0, fy)).max(0.0) * df;
    }
    (best.map(|b| b.0), best.map(|b| b.1), a_db, a_uv)
}

fn channels(p: &Prepared, names: &[&str]) -> Vec<usize> {
    names.iter().filter_map(|n| p.rec.eeg_channels.iter().position(|c| c == n)).collect()
}

/// Site spectrum (mean over the site's channels) averaged over a block. None if any channel has
/// no usable stretch.
fn site_spectrum(p: &Prepared, b: &Block, chans: &[usize], mt: &MtAvg, win: usize, hop: usize) -> Option<(Vec<f64>, usize)> {
    if chans.is_empty() {
        return None;
    }
    let rate = p.eeg_rate();
    let i0 = libm::ceil(b.t0.max(0.0) * rate) as usize;
    let i1 = (libm::floor(b.t1 * rate) as usize).min(p.grid[0].len());
    let mut starts = Vec::new();
    let mut s = i0;
    while s + win <= i1 {
        starts.push(s);
        s += hop;
    }
    let mut acc: Vec<f64> = Vec::new();
    let mut nmin = usize::MAX;
    for &c in chans {
        let (sp, n) = mt.average(&p.grid[c], &starts, MAX_P2P_UV);
        if n == 0 {
            return None;
        }
        nmin = nmin.min(n);
        if acc.is_empty() {
            acc = vec![0.0; sp.len()];
        }
        for (a, v) in acc.iter_mut().zip(&sp) {
            *a += v / chans.len() as f64;
        }
    }
    Some((acc, nmin))
}

struct FitRow {
    name: String,
    model: Model,
    lo: f64,
    hi: f64,
    label: String,
}

fn fit_rows(params: &Value) -> Vec<FitRow> {
    let pnum = |k: &str| params.get(k).and_then(Value::as_f64);
    let terms = pnum("bg_curve_terms").unwrap_or(3.0) as usize;
    let (lo, hi) = (pnum("bg_fit_lo_hz").unwrap_or(2.0), pnum("bg_fit_hi_hz").unwrap_or(45.0));
    let shape = |t: usize| match t {
        2 => "linear",
        3 => "quadratic",
        4 => "cubic",
        5 => "quartic",
        _ => "polynomial",
    };
    let mut v = vec![FitRow { name: "slow_path_current".into(), model: Model::Poly(terms), lo, hi, label: format!("current slow-path background shape: {} in log-log ({terms} coefficients, bg_curve_terms), {lo}-{hi} Hz", shape(terms)) }];
    if terms != 5 {
        v.push(FitRow { name: "quartic".into(), model: Model::Poly(5), lo, hi, label: format!("quartic in log-log, {lo}-{hi} Hz") });
    }
    v.push(FitRow { name: "linear".into(), model: Model::Poly(2), lo: 1.0, hi: 45.0, label: "linear in log-log (single power law), 1-45 Hz".into() });
    v.push(FitRow { name: "knee".into(), model: Model::Knee, lo: 1.0, hi: 45.0, label: "Lorentzian knee, log10 P = b - log10(k + f^chi), 1-45 Hz".into() });
    if let (Some(a), Some(b)) = (pnum("cascade_fit_lo_hz"), pnum("cascade_fit_hi_hz")) {
        v.push(FitRow { name: "cascade_linear".into(), model: Model::Poly(2), lo: a, hi: b, label: format!("linear in log-log over the cascade path's range cascade_fit_lo_hz..hi_hz ({a}-{b} Hz); harness, unweighted (the engine's weighting is not replicated)") });
    }
    v
}

// ---------------------------------------------------------------------------------------------
// Engine background fit on 8 s windows (the engine's own fit_background code)
// ---------------------------------------------------------------------------------------------

fn engine_window_fits(p: &Prepared, b: &Block, chans: &[usize], terms: usize, lo_hz: f64) -> Value {
    let mut over = BTreeMap::new();
    over.insert("bg_curve_terms".to_string(), ParamValue::Num(terms as f64));
    over.insert("bg_fit_lo_hz".to_string(), ParamValue::Num(lo_hz));
    let params = match Params::from_overrides(Some(&over)) {
        Ok(x) => x,
        Err(e) => return json!({ "error": e }),
    };
    let rate = p.eeg_rate();
    let wa = WindowAnalyzer::new(params.clone(), rate);
    let win = wa.window_len();
    let mains: Vec<f64> = p.rec.mains_hz.map(|m| vec![m as f64]).unwrap_or_default();
    let i0 = libm::ceil(b.t0.max(0.0) * rate) as usize;
    let i1 = (libm::floor(b.t1 * rate) as usize).min(p.grid[0].len());
    let (mut heights, mut fails, mut confirmed, mut n) = (Vec::new(), 0usize, 0usize, 0usize);
    let mut s = i0;
    while s + win <= i1 {
        let mut members = Vec::new();
        for &c in chans {
            let x: Vec<f64> = p.grid[c][s..s + win].iter().map(|v| *v as f64).collect();
            if x.iter().any(|v| !v.is_finite()) {
                break;
            }
            let mut eig = Vec::new();
            wa.mt.eigenspectra(&x, &mut eig);
            members.push(Member::new(eig));
        }
        s += win;
        if members.len() != chans.len() || members.is_empty() {
            continue;
        }
        n += 1;
        let an = analyse_site(SiteSpec::from_members(members), wa.mt.df, &params, &mains, params.alpha_peak, &[]);
        if an.bg_fit.is_err() {
            fails += 1;
            continue;
        }
        let df = wa.mt.df;
        let h = an.flat.iter().enumerate().filter(|(i, _)| {
            let f = *i as f64 * df;
            (RESID_LO_HZ..=RESID_HI_HZ).contains(&f)
        }).map(|(_, v)| 10.0 * libm::log10(*v)).fold(f64::NEG_INFINITY, f64::max);
        heights.push(h);
        if an.peaks.iter().any(|pk| pk.f >= RESID_LO_HZ && pk.f <= RESID_HI_HZ) {
            confirmed += 1;
        }
    }
    json!({
        "windows": n,
        "fit_failed": fails,
        "resid_alpha_db_median": num(median(&heights)),
        "alpha_peak_passes_height_width_test_frac": num(if n > fails { Some(confirmed as f64 / (n - fails) as f64) } else { None }),
    })
}

// ---------------------------------------------------------------------------------------------
// Sweep
// ---------------------------------------------------------------------------------------------

fn frac(v: &[bool]) -> Option<f64> {
    if v.is_empty() {
        None
    } else {
        Some(v.iter().filter(|x| **x).count() as f64 / v.len() as f64)
    }
}

fn opt_mean(v: Vec<Option<f64>>) -> Option<f64> {
    mean(&v.into_iter().flatten().collect::<Vec<_>>())
}

/// Golden or octave statistics from the current slow frames (`cascades.<target>`).
fn slow_cascade(slow: &[&Value], target: &str) -> Value {
    let key = format!("cascades.{target}");
    if slow.is_empty() {
        return json!({ "why": "no slow frames in the eyes_closed block" });
    }
    if !slow.iter().any(|f| get(f, &key).is_some()) {
        return json!({ "why": frames::absent(&format!("slow.{key}")) });
    }
    let peaks: Vec<usize> = slow.iter().map(|f| get(f, &format!("{key}.tracks")).and_then(Value::as_array).map_or(0, Vec::len)).collect();
    let hits: Vec<bool> = peaks.iter().map(|n| *n >= 3).collect();
    let max_l = peaks.iter().map(|n| n.saturating_sub(1)).max().unwrap_or(0);
    let chance_mean = opt_mean(slow.iter().map(|f| get(f, &format!("{key}.chance.a.closeness")).and_then(measured)).collect());
    let chance_ref = opt_mean(slow.iter().map(|f| get(f, &format!("{key}.chance.a.ref_closeness")).and_then(measured)).collect());
    let excess: Vec<bool> = slow.iter().filter_map(|f| get(f, &format!("{key}.excess_a")).and_then(measured)).map(|x| x > 0.0).collect();
    let p_hits = opt_mean(slow.iter().zip(&hits).filter(|(_, h)| **h).map(|(f, _)| get(f, &format!("{key}.chance.a.p_steps")).and_then(measured)).collect());
    json!({
        "source": format!("engine slow.{key}"),
        "frames": slow.len(),
        "hit_rate": num(frac(&hits)),
        "hit_rule": "3 or more tracks in the cascade (2 or more links)",
        "max_links": max_l,
        "chance_a_mean_closeness": num(chance_mean),
        "chance_a_ref_closeness_mean": num(chance_ref),
        "beats_chance_a_frac": num(frac(&excess)),
        "beats_chance_rule": "excess_a > 0 (the cascade beats all but 5 % of chance A surrogates, same procedure)",
        "p_steps_mean_on_hits": num(p_hits),
    })
}

/// Golden or octave statistics from cascade frames (`golden` / `octave`), when the engine has them.
fn cascade_frames(cas: &[&Value], field: &str) -> Value {
    if cas.is_empty() {
        return json!({ "why": frames::absent("cascade frames") });
    }
    let len = match series(cas, "cascade", &format!("{field}.length")) {
        Ok(v) => v,
        Err(why) => return json!({ "why": why }),
    };
    let hits: Vec<bool> = len.iter().map(|l| l.is_some_and(|x| x >= 2.0)).collect();
    let maxl = len.iter().flatten().copied().fold(f64::NEG_INFINITY, f64::max);
    let ser = |k: &str| series(cas, "cascade", &format!("{field}.{k}")).ok();
    let chance = ser("chance").map(opt_mean);
    let p_sig = ser("p").map(|v| frac(&v.iter().flatten().map(|p| *p < 0.05).collect::<Vec<_>>()));
    let excess = ser("excess").map(opt_mean);
    json!({
        "source": format!("engine cascade.{field}"),
        "frames": cas.len(),
        "hit_rate": num(frac(&hits)),
        "hit_rule": "length >= 2 (read as links; if the engine counts peaks in `length`, this is >= 2 peaks)",
        "max_length": num(if maxl.is_finite() { Some(maxl) } else { None }),
        "chance_mean": chance.map_or(json!(frames::absent(&format!("cascade.{field}.chance"))), num),
        "p_below_0_05_frac": p_sig.map_or(json!(frames::absent(&format!("cascade.{field}.p"))), num),
        "excess_mean": excess.map_or(json!(frames::absent(&format!("cascade.{field}.excess"))), num),
    })
}

fn tort_pac(depth: &[&Value]) -> Value {
    if depth.is_empty() {
        return json!({ "why": "no depth frames in the eyes_closed block" });
    }
    if !depth.iter().any(|f| f.get("coupling").is_some()) {
        return json!({ "why": frames::absent("depth.coupling") });
    }
    let any: Vec<bool> = depth.iter().map(|f| f.get("coupling").and_then(Value::as_array).is_some_and(|a| a.iter().any(|c| c.get("coupled").and_then(Value::as_bool) == Some(true)))).collect();
    let measured_frames = depth.iter().filter(|f| f.get("coupling").and_then(Value::as_array).is_some_and(|a| a.iter().any(|c| c.get("mi").and_then(measured).is_some()))).count();
    let mi = opt_mean(depth.iter().flat_map(|f| f.get("coupling").and_then(Value::as_array).cloned().unwrap_or_default()).map(|c| c.get("mi").and_then(measured)).collect());
    let ch = opt_mean(depth.iter().flat_map(|f| f.get("coupling").and_then(Value::as_array).cloned().unwrap_or_default()).map(|c| c.get("chance").and_then(measured)).collect());
    json!({
        "source": "engine depth.coupling (Tort MI; coupled = z >= depth_pac_z)",
        "frames": depth.len(),
        "frames_with_mi": measured_frames,
        "hit_rate": num(frac(&any)),
        "mi_mean": num(mi),
        "chance_mi_mean": num(ch),
    })
}

fn dpac(cas: &[&Value]) -> Value {
    if cas.is_empty() {
        return json!({ "why": frames::absent("cascade frames (cascade.pac)") });
    }
    if !cas.iter().any(|f| f.get("pac").is_some()) {
        return json!({ "why": frames::absent("cascade.pac") });
    }
    let items: Vec<Value> = cas.iter().flat_map(|f| f.get("pac").and_then(Value::as_array).cloned().unwrap_or_default()).collect();
    // Generic hit rule by the fields the items carry.
    let rule = if items.iter().any(|i| i.get("coupled").is_some()) {
        "coupled"
    } else if items.iter().any(|i| i.get("significant").is_some()) {
        "significant"
    } else if items.iter().any(|i| i.get("p").is_some()) {
        "p"
    } else if items.iter().any(|i| i.get("z").is_some()) {
        "z"
    } else {
        "none"
    };
    let hit = |i: &Value| match rule {
        "coupled" | "significant" => i.get(rule).and_then(Value::as_bool) == Some(true),
        "p" => i.get("p").and_then(measured).is_some_and(|p| p < 0.05),
        "z" => i.get("z").and_then(measured).is_some_and(|z| z > 3.0),
        _ => false,
    };
    let any: Vec<bool> = cas.iter().map(|f| f.get("pac").and_then(Value::as_array).is_some_and(|a| a.iter().any(hit))).collect();
    let cycles: Vec<f64> = items.iter().filter_map(|i| ["valid_cycles", "cycles", "n_cycles"].iter().find_map(|k| i.get(*k).and_then(measured))).collect();
    json!({
        "source": "engine cascade.pac",
        "hit_rule": match rule { "coupled" => "item.coupled", "significant" => "item.significant", "p" => "item.p < 0.05", "z" => "item.z > 3", _ => "no recognised significance field in cascade.pac items" },
        "hit_rate": num(frac(&any)),
        "valid_cycles_median": if cycles.is_empty() { json!(frames::absent("cascade.pac[].cycles")) } else { num(median(&cycles)) },
    })
}

pub struct CellOut {
    pub tol: Option<f64>,
    pub win: Option<f64>,
    pub json: Value,
}

fn cell_metrics(frames_: &[Value], ec: &Block, win_s: f64, unknown: &[String], slow_rejected: Option<&str>) -> Value {
    let slow = in_range(frames_, "slow", ec.t0, ec.t1);
    let cas = in_range(frames_, "cascade", ec.t0, ec.t1);
    let depth = in_range(frames_, "depth", ec.t0, ec.t1);
    let (sg, so) = match slow_rejected {
        Some(e) => (json!({ "why": e }), json!({ "why": e })),
        None => (slow_cascade(&slow, "phi"), slow_cascade(&slow, "octave")),
    };
    let cycles: Map<String, Value> = CARRIERS.iter().map(|(n, f)| (n.to_string(), num(Some(win_s * f)))).collect();
    json!({
        "golden_slow": sg,
        "octave_slow": so,
        "golden_cascade": cascade_frames(&cas, "golden"),
        "octave_cascade": cascade_frames(&cas, "octave"),
        "pac_tort": tort_pac(&depth),
        "pac_dpac": dpac(&cas),
        "carrier_cycles_per_window_harness": { "values": Value::Object(cycles), "method": "harness: window length x carrier band centre (cycles one analysis window holds; validity per window needs clean data)" },
        "not_in_engine_yet": unknown.iter().map(|u| format!("not in engine yet (parameter {u})")).collect::<Vec<_>>(),
    })
}

fn run_cell(p: &Prepared, ec: &Block, tol: f64, win: f64) -> Value {
    let mut params = Map::new();
    for k in TOL_PARAMS {
        params.insert(k.into(), json!(tol));
    }
    for k in WIN_PARAMS {
        params.insert(k.into(), json!(win));
    }
    match replay(p, &params, &ReplayOpts::default()) {
        Ok(out) => cell_metrics(&out.frames, ec, win, &out.unknown_params, None),
        Err(e) => {
            // The engine rejected a value (not an unknown name): retry without the slow window so
            // the other axes still run, and mark the slow-frame metrics.
            params.remove("slow_window_s");
            let why = format!("engine rejects slow_window_s = {win}: {e}");
            match replay(p, &params, &ReplayOpts::default()) {
                Ok(out) => cell_metrics(&out.frames, ec, win, &out.unknown_params, Some(&why)),
                Err(e2) => json!({ "error": format!("{why}; without it: {e2}") }),
            }
        }
    }
}

pub fn sweep(p: &Prepared, ec: &Block, cells: &[(f64, f64)]) -> Vec<Value> {
    let next = std::sync::atomic::AtomicUsize::new(0);
    let results: std::sync::Mutex<Vec<Option<Value>>> = std::sync::Mutex::new(vec![None; cells.len()]);
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get()).min(cells.len()).max(1);
    std::thread::scope(|s| {
        for _ in 0..threads {
            s.spawn(|| loop {
                let i = next.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                if i >= cells.len() {
                    break;
                }
                let v = run_cell(p, ec, cells[i].0, cells[i].1);
                results.lock().expect("lock")[i] = Some(v);
            });
        }
    });
    results.into_inner().expect("lock").into_iter().map(|v| v.unwrap_or(Value::Null)).collect()
}

/// Median of a numeric cascade-frame field (plain number or {v, why}), with its count.
fn cascade_field_median(cas: &[&Value], path: &str) -> Value {
    if cas.is_empty() {
        return json!({ "why": "no cascade frames in the eyes-closed block" });
    }
    if !cas.iter().any(|f| get(f, path).is_some()) {
        return json!({ "why": frames::absent(&format!("cascade.{path}")) });
    }
    let v: Vec<f64> = cas.iter().filter_map(|f| get(f, path).and_then(|x| x.as_f64().or_else(|| measured(x)))).collect();
    json!({ "median": num(median(&v)), "n": v.len() })
}

/// One cell of the background-model sweep: default tolerance and window, the two string params set.
fn run_model_cell(p: &Prepared, ec: &Block, aperiodic: &str, spectrum: &str) -> Value {
    let mut params = Map::new();
    params.insert("cascade_aperiodic".into(), json!(aperiodic));
    params.insert("cascade_spectrum".into(), json!(spectrum));
    match replay(p, &params, &ReplayOpts::default()) {
        Ok(out) => {
            let cas = in_range(&out.frames, "cascade", ec.t0, ec.t1);
            json!({
                "golden_cascade": cascade_frames(&cas, "golden"),
                "octave_cascade": cascade_frames(&cas, "octave"),
                "aperiodic_exponent": cascade_field_median(&cas, "aperiodic_exponent"),
                "aperiodic_knee_hz": cascade_field_median(&cas, "aperiodic_knee_hz"),
                "aperiodic_rms_db": cascade_field_median(&cas, "aperiodic_rms_db"),
                "iaf": cascade_field_median(&cas, "iaf"),
                "not_in_engine_yet": out.unknown_params.iter().map(|u| format!("not in engine yet (parameter {u})")).collect::<Vec<_>>(),
            })
        }
        Err(e) => json!({ "error": e }),
    }
}

fn model_sweep(p: &Prepared, ec: &Block) -> Vec<(String, String, Value)> {
    let cells: Vec<(&str, &str)> = SWEEP_APERIODIC.iter().flat_map(|a| SWEEP_SPECTRUM.iter().map(move |s| (*a, *s))).collect();
    let out: std::sync::Mutex<Vec<Option<Value>>> = std::sync::Mutex::new(vec![None; cells.len()]);
    std::thread::scope(|sc| {
        for (i, (a, s)) in cells.iter().enumerate() {
            let out = &out;
            sc.spawn(move || {
                let v = run_model_cell(p, ec, a, s);
                out.lock().expect("lock")[i] = Some(v);
            });
        }
    });
    let vals = out.into_inner().expect("lock");
    cells.into_iter().zip(vals).map(|((a, s), v)| (a.to_string(), s.to_string(), v.unwrap_or(Value::Null))).collect()
}

fn median_cell(v: &Value, key: &str) -> String {
    match v.get(key) {
        Some(o) if o.get("why").is_some() => "n/a".into(),
        Some(o) => o.get("median").map(crate::util::fmtv).unwrap_or_else(|| "n/a".into()),
        None => "n/a".into(),
    }
}

// ---------------------------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------------------------

fn cell_cell(v: &Value, path: &str, key: &str) -> String {
    match get(v, path) {
        Some(o) if o.get("why").is_some() => "n/a".into(),
        Some(o) => o.get(key).map(crate::util::fmtv).unwrap_or_else(|| "n/a".into()),
        None => "n/a".into(),
    }
}

pub fn run(s: Option<&Session>, quick: bool, recs: &mut Vec<Value>) -> (Value, String) {
    let mut md = String::from("## 2. Session 1 (eyes_closed): spectrum, 1/f fit and cascade calibration\n\n");
    let Some(s) = s else {
        md.push_str("Not recorded.\n\n");
        return (json!("not recorded"), md);
    };
    let p = &s.prep;
    let rate = p.eeg_rate();
    let mut j = Map::new();
    let eo = p.block("baseline").cloned();
    let ec = p.block("eyes_closed").cloned();
    let _ = writeln!(md, "Blocks (session clock, s): eyes open (baseline) {}, eyes closed {}.\n", eo.as_ref().map_or("absent".into(), |b| format!("{}-{}", fmt(Some(b.t0)), fmt(Some(b.t1)))), ec.as_ref().map_or("absent".into(), |b| format!("{}-{}", fmt(Some(b.t0)), fmt(Some(b.t1)))));

    // ---- spectra and fits (harness) ----
    let win = (SPEC_WIN_S * rate) as usize;
    let hop = (SPEC_HOP_S * rate) as usize;
    let mt = MtAvg::new(rate, win, SPEC_W_HZ);
    let df = mt.df();
    let rows = fit_rows(&s.main.params);
    let sites: [(&str, Vec<usize>); 2] = [("temporal", channels(p, &["TP9", "TP10"])), ("frontal", channels(p, &["AF7", "AF8"]))];
    let _ = writeln!(md, "### Aperiodic fit comparison (harness)\n\nMethod: block-averaged multitaper spectra (4 s stretches, 2 s hop, W = {SPEC_W_HZ} Hz, stretches with raw peak-to-peak over {MAX_P2P_UV} uV left out), site = mean of its two channels; each curve fitted to log10 PSD by least squares with robust exclusion of bins more than {ROBUST_K} robust SDs above the curve, mains +-{MAINS_HALF_HZ} Hz excluded. Residual alpha = largest log residual in {RESID_LO_HZ}-{RESID_HI_HZ} Hz (dB), its frequency, and the area above the curve. Curves:\n");
    for r in &rows {
        let _ = writeln!(md, "- `{}`: {}", r.name, r.label);
    }
    md.push_str("\n| block | site | stretches | curve | exponent (-slope at 10 Hz; knee: chi) | residual alpha, dB | at Hz | area above, dB*Hz | area above, uV^2 | inlier RMS, log10 |\n|---|---|---|---|---|---|---|---|---|---|\n");
    let mut spectra_j = Map::new();
    let mut site_spec: BTreeMap<(String, String), Vec<f64>> = BTreeMap::new();
    let mut resid_height: BTreeMap<(String, String, String), f64> = BTreeMap::new();
    for (bname, blk) in [("eyes_open", &eo), ("eyes_closed", &ec)] {
        let mut bj = Map::new();
        for (site, chans) in &sites {
            let Some(b) = blk else {
                bj.insert(site.to_string(), json!({ "why": "block absent" }));
                continue;
            };
            let Some((psd, n)) = site_spectrum(p, b, chans, &mt, win, hop) else {
                bj.insert(site.to_string(), json!({ "why": "no usable stretch (gaps or every stretch over the peak-to-peak screen)" }));
                let _ = writeln!(md, "| {bname} | {site} | 0 | | | | | | | |");
                continue;
            };
            site_spec.insert((bname.to_string(), site.to_string()), psd.clone());
            let mut fj = Map::new();
            for r in &rows {
                match fit(&psd, df, r.lo, r.hi, r.model, p.rec.mains_hz) {
                    Some(f) => {
                        let (h, at, a_db, a_uv) = residual_alpha(&psd, df, &f);
                        if let Some(h) = h {
                            resid_height.insert((bname.into(), site.to_string(), r.name.clone()), h);
                        }
                        let _ = writeln!(md, "| {bname} | {site} | {n} | {} | {} | {} | {} | {} | {} | {} |", r.name, fmt(f.exponent), fmt(h), fmt(at), fmt(Some(a_db)), fmt(Some(a_uv)), fmt(Some(f.rms)));
                        fj.insert(r.name.clone(), json!({ "exponent": num(f.exponent), "knee": num(f.knee), "resid_alpha_db": num(h), "resid_alpha_hz": num(at), "area_above_db_hz": num(Some(a_db)), "area_above_uv2": num(Some(a_uv)), "inliers": f.inliers, "rms_log10": num(Some(f.rms)), "range_hz": [r.lo, r.hi] }));
                    }
                    None => {
                        let _ = writeln!(md, "| {bname} | {site} | {n} | {} | fit failed | | | | | |", r.name);
                        fj.insert(r.name.clone(), json!({ "why": "fit failed (too few bins)" }));
                    }
                }
            }
            bj.insert(site.to_string(), json!({ "stretches": n, "fits": fj, "source": "harness" }));
        }
        spectra_j.insert(bname.into(), Value::Object(bj));
    }
    j.insert("aperiodic_fits".into(), Value::Object(spectra_j));

    // Absorption verdicts.
    md.push_str("\nDoes the curve absorb alpha? Ratio of the curve's residual alpha height to the linear fit's (eyes closed); under ");
    let _ = writeln!(md, "{ABSORB_RATIO} reads as absorbing.\n\n| site | curve | ratio to linear | verdict |\n|---|---|---|---|");
    let mut absorb = Map::new();
    for (site, _) in &sites {
        let lin = resid_height.get(&("eyes_closed".into(), site.to_string(), "linear".into())).copied();
        for r in rows.iter().filter(|r| r.name != "linear") {
            let h = resid_height.get(&("eyes_closed".into(), site.to_string(), r.name.clone())).copied();
            let ratio = match (h, lin) {
                (Some(h), Some(l)) if l > 0.0 => Some(h / l),
                _ => None,
            };
            let verdict = match ratio {
                Some(x) if x < ABSORB_RATIO => "absorbs alpha",
                Some(_) => "keeps alpha",
                None => "not measurable",
            };
            let _ = writeln!(md, "| {site} | {} | {} | {verdict} |", r.name, fmt(ratio));
            absorb.insert(format!("{site}.{}", r.name), json!({ "ratio_to_linear": num(ratio), "verdict": verdict }));
        }
    }
    j.insert("absorbs_alpha_harness".into(), Value::Object(absorb));

    // The engine's own fit_background on 8 s windows.
    md.push_str("\n### The engine's own background fit on 8 s windows (engine code, run by the harness)\n\nMethod: `hb_engine::spectral::analyse_site` (the slow path's multitaper, `fit_background` and peak test) on each non-overlapping 8 s window of the eyes-closed block, temporal site (TP9 + TP10), raw samples (no conditioning filters), default parameters except the curve. Residual = flattened spectrum (spectrum / fitted background) maximum in 7-13 Hz, median over windows.\n\n| curve | windows | fit failed | residual alpha, dB (median) | alpha peak passes the height and width test, fraction |\n|---|---|---|---|---|\n");
    let mut ej = Map::new();
    if let Some(b) = &ec {
        let terms_now = s.main.params.get("bg_curve_terms").and_then(Value::as_f64).unwrap_or(3.0) as usize;
        let lo_now = s.main.params.get("bg_fit_lo_hz").and_then(Value::as_f64).unwrap_or(2.0);
        let mut variants = vec![(format!("current ({terms_now} coefficients, {lo_now}-45 Hz)"), terms_now, lo_now)];
        if terms_now != 5 {
            variants.push((format!("quartic (5 coefficients, {lo_now}-45 Hz)"), 5, lo_now));
        }
        if terms_now != 2 {
            variants.push(("linear (2 coefficients, 1-45 Hz)".into(), 2, 1.0));
        }
        for (name, t, lo) in variants {
            let v = engine_window_fits(p, b, &sites[0].1, t, lo);
            let _ = writeln!(md, "| {name} | {} | {} | {} | {} |", crate::util::fmtv(&v["windows"]), crate::util::fmtv(&v["fit_failed"]), crate::util::fmtv(&v["resid_alpha_db_median"]), crate::util::fmtv(&v["alpha_peak_passes_height_width_test_frac"]));
            ej.insert(name, v);
        }
    } else {
        md.push_str("| (no eyes_closed block) | | | | |\n");
    }
    j.insert("engine_fit_background_8s".into(), json!({ "source": "engine code (hb_engine::spectral::analyse_site) run by harness on raw 8 s windows", "variants": ej }));

    // ---- alpha reactivity (harness) ----
    md.push_str("\n### Alpha reactivity (harness)\n\nEyes-closed / eyes-open power from the block-averaged spectra above, 8-12 Hz and IAF +- 2 Hz (IAF = harness IAF below; temporal).\n\n| site | 8-12 Hz ratio | IAF +- 2 Hz ratio |\n|---|---|---|\n");
    let harness_iaf = harness_iaf(p, ec.as_ref(), &sites[0].1);
    let iaf_mean = harness_iaf.as_ref().ok().and_then(|v| mean(&v.iter().map(|x| x.1).collect::<Vec<_>>()));
    let mut react = Map::new();
    for (site, _) in &sites {
        let (a, b) = (site_spec.get(&("eyes_closed".into(), site.to_string())), site_spec.get(&("eyes_open".into(), site.to_string())));
        let ratio = |lo: f64, hi: f64| match (a, b) {
            (Some(a), Some(b)) => {
                let d = band_power(b, df, lo, hi);
                if d > 0.0 {
                    Some(band_power(a, df, lo, hi) / d)
                } else {
                    None
                }
            }
            _ => None,
        };
        let r1 = ratio(ALPHA_LO_HZ, ALPHA_HI_HZ);
        let r2 = iaf_mean.and_then(|f| ratio(f - 2.0, f + 2.0));
        let _ = writeln!(md, "| {site} | {} | {} |", fmt(r1), fmt(r2));
        react.insert(site.to_string(), json!({ "ratio_8_12": num(r1), "ratio_iaf_pm2": num(r2), "source": "harness" }));
    }
    j.insert("alpha_reactivity".into(), Value::Object(react));

    // ---- IAF ----
    md.push_str("\n### Individual alpha frequency\n\n| source | n | mean, Hz | SD, Hz | drift, Hz/min |\n|---|---|---|---|---|\n");
    let mut iaf = Map::new();
    let stats = |pts: &[(f64, f64)]| {
        let t: Vec<f64> = pts.iter().map(|p| p.0 / 60.0).collect();
        let v: Vec<f64> = pts.iter().map(|p| p.1).collect();
        json!({ "n": v.len(), "mean_hz": num(mean(&v)), "sd_hz": num(sd(&v)), "drift_hz_per_min": num(slope(&t, &v)) })
    };
    let ecb = ec.clone().unwrap_or(Block { name: String::new(), t0: 0.0, t1: 0.0 });
    let slow = in_range(&s.main.frames, "slow", ecb.t0, ecb.t1);
    let eng: Vec<(f64, f64)> = slow
        .iter()
        .filter_map(|f| {
            let tr = f.get("tracks")?.as_array()?;
            let best = tr.iter().filter(|x| x.get("band").and_then(Value::as_str) == Some("alpha")).max_by(|a, b| {
                let ha = a.get("height_db").and_then(measured).unwrap_or(f64::NEG_INFINITY);
                let hb = b.get("height_db").and_then(measured).unwrap_or(f64::NEG_INFINITY);
                ha.total_cmp(&hb)
            })?;
            let v = best.get("freq_integrated").and_then(measured).or_else(|| best.get("freq").and_then(measured))?;
            Some((frames::t(f), v))
        })
        .collect();
    let e1 = stats(&eng);
    let _ = writeln!(md, "| engine slow.tracks[band = alpha, tallest].freq_integrated | {} | {} | {} | {} |", e1["n"], crate::util::fmtv(&e1["mean_hz"]), crate::util::fmtv(&e1["sd_hz"]), crate::util::fmtv(&e1["drift_hz_per_min"]));
    iaf.insert("engine_slow_alpha_track".into(), json!({ "source": "engine slow.tracks[band=alpha, tallest height_db].freq_integrated (freq when null)", "frames_in_block": slow.len(), "stats": e1 }));
    let cas = in_range(&s.main.frames, "cascade", ecb.t0, ecb.t1);
    match series(&cas, "cascade", "iaf") {
        Ok(v) => {
            let pts: Vec<(f64, f64)> = cas.iter().zip(v).filter_map(|(f, x)| x.map(|x| (frames::t(f), x))).collect();
            let e2 = stats(&pts);
            let _ = writeln!(md, "| engine cascade.iaf | {} | {} | {} | {} |", e2["n"], crate::util::fmtv(&e2["mean_hz"]), crate::util::fmtv(&e2["sd_hz"]), crate::util::fmtv(&e2["drift_hz_per_min"]));
            iaf.insert("engine_cascade_iaf".into(), json!({ "source": "engine cascade.iaf", "stats": e2 }));
        }
        Err(why) => {
            let why = if cas.is_empty() { frames::absent("cascade.iaf") } else { why };
            let _ = writeln!(md, "| engine cascade.iaf | {why} | | | |");
            iaf.insert("engine_cascade_iaf".into(), json!({ "why": why }));
        }
    }
    match &harness_iaf {
        Ok(pts) => {
            let h = stats(pts);
            let _ = writeln!(md, "| harness: residual peak of a linear log-log fit, temporal, 8 s windows (residual >= {IAF_MIN_DB} dB; not a confirmed peak) | {} | {} | {} | {} |", h["n"], crate::util::fmtv(&h["mean_hz"]), crate::util::fmtv(&h["sd_hz"]), crate::util::fmtv(&h["drift_hz_per_min"]));
            iaf.insert("harness".into(), json!({ "source": "harness", "method": "8 s windows, temporal mean multitaper spectrum, robust linear log-log fit 1-45 Hz, peak of the residual in 7-13 Hz when >= 3 dB; the bin of the maximum (0.125 Hz grid, multitaper smoothing +-0.5 Hz), so its precision is a few tenths of a Hz", "stats": h }));
        }
        Err(why) => {
            let _ = writeln!(md, "| harness | {why} | | | |");
            iaf.insert("harness".into(), json!({ "why": why }));
        }
    }
    j.insert("iaf".into(), Value::Object(iaf));

    // ---- sweep ----
    md.push_str("\n### Cascade and PAC sweep (eyes-closed block)\n\n");
    let _ = writeln!(md, "Axes: log-ratio tolerance (natural-log units) mapped to `{}`; window length mapped to `{}`; coupling method: Tort MI with z >= `depth_pac_z` (engine `depth.coupling`, not affected by these axes) and dPAC (`cascade.pac`). A parameter the engine does not know is dropped from that cell's overrides and listed; metrics whose fields are absent are null with the reason. Golden is always shown beside octave and the chance level from the same procedure (chance A, engine).\n", TOL_PARAMS.join("`, `"), WIN_PARAMS.join("`, `"));
    let mut cells_j = Vec::new();
    if let Some(ecb) = &ec {
        let default = cell_metrics(&s.main.frames, ecb, s.main.params.get("slow_window_s").and_then(Value::as_f64).unwrap_or(8.0), &[], None);
        let mut outs: Vec<CellOut> = vec![CellOut { tol: None, win: None, json: default }];
        if !quick {
            let cells: Vec<(f64, f64)> = SWEEP_TOL.iter().flat_map(|t| SWEEP_WIN.iter().map(move |w| (*t, *w))).collect();
            for (c, v) in cells.iter().zip(sweep(p, ecb, &cells)) {
                outs.push(CellOut { tol: Some(c.0), win: Some(c.1), json: v });
            }
        }
        md.push_str("| tolerance | window, s | golden hit (slow) | golden excess over chance A > 0 (any length) | golden chance A mean closeness | octave hit (slow) | octave excess over chance A > 0 (any length) | octave chance A mean closeness | max links golden / octave | golden hit (cascade) | golden chance (cascade) | octave hit (cascade) | PAC Tort hit | PAC Tort chance MI | dPAC hit |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|\n");
        for c in &outs {
            let v = &c.json;
            if let Some(e) = v.get("error") {
                let _ = writeln!(md, "| {} | {} | error: {} |||||||||||||", fmt(c.tol), fmt(c.win), crate::util::fmtv(e));
            } else {
                let _ = writeln!(
                    md,
                    "| {} | {} | {} | {} | {} | {} | {} | {} | {} / {} | {} | {} | {} | {} | {} | {} |",
                    c.tol.map_or("default".into(), |x| fmt(Some(x))),
                    c.win.map_or("default".into(), |x| fmt(Some(x))),
                    cell_cell(v, "golden_slow", "hit_rate"),
                    cell_cell(v, "golden_slow", "beats_chance_a_frac"),
                    cell_cell(v, "golden_slow", "chance_a_mean_closeness"),
                    cell_cell(v, "octave_slow", "hit_rate"),
                    cell_cell(v, "octave_slow", "beats_chance_a_frac"),
                    cell_cell(v, "octave_slow", "chance_a_mean_closeness"),
                    cell_cell(v, "golden_slow", "max_links"),
                    cell_cell(v, "octave_slow", "max_links"),
                    cell_cell(v, "golden_cascade", "hit_rate"),
                    cell_cell(v, "golden_cascade", "chance_mean"),
                    cell_cell(v, "octave_cascade", "hit_rate"),
                    cell_cell(v, "pac_tort", "hit_rate"),
                    cell_cell(v, "pac_tort", "chance_mi_mean"),
                    cell_cell(v, "pac_dpac", "hit_rate"),
                );
            }
            cells_j.push(json!({ "tolerance": num(c.tol), "window_s": num(c.win), "default_cell": c.tol.is_none(), "metrics": v }));
        }
        // Reasons for n/a, once.
        let mut reasons: Vec<String> = Vec::new();
        for c in &outs {
            for k in ["golden_slow", "octave_slow", "golden_cascade", "octave_cascade", "pac_tort", "pac_dpac"] {
                if let Some(w) = c.json.get(k).and_then(|o| o.get("why")).and_then(Value::as_str) {
                    let r = format!("{k}: {w}");
                    if !reasons.contains(&r) {
                        reasons.push(r);
                    }
                }
            }
            for u in c.json.get("not_in_engine_yet").and_then(Value::as_array).into_iter().flatten() {
                let r = u.as_str().unwrap_or("").to_string();
                if !reasons.contains(&r) {
                    reasons.push(r);
                }
            }
        }
        if !reasons.is_empty() {
            md.push_str("\nn/a and dropped overrides:\n\n");
            for r in reasons {
                let _ = writeln!(md, "- {r}");
            }
        }
        md.push_str("\nCarrier cycles per analysis window (harness: window length x carrier centre; delta 2.5, theta 6, alpha 10.5 Hz): ");
        let cyc: Vec<String> = SWEEP_WIN.iter().map(|w| format!("{w} s: {}", CARRIERS.iter().map(|(n, f)| format!("{n} {}", fmt(Some(w * f)))).collect::<Vec<_>>().join(", "))).collect();
        md.push_str(&cyc.join("; "));
        md.push_str(".\n\n");
        if quick {
            md.push_str("Quick mode: only the default cell was run.\n\n");
        }
    } else {
        md.push_str("No eyes_closed block: sweep not run.\n\n");
    }
    j.insert("sweep".into(), Value::Array(cells_j));

    // ---- background model x spectrum sites (cascade path) ----
    md.push_str("\n### Cascade background model and spectrum sites (eyes-closed block)\n\n");
    md.push_str("Axes: `cascade_aperiodic` (linear = weighted linear log-log 1/f; knee = Lorentzian background) x `cascade_spectrum` (all = every channel; ears = TP9/TP10 only). Default tolerance and window. `aperiodic_rms_db` is the scatter of the background about its fit: lower fits better. Golden is shown beside octave and the chance from the same procedure (engine cascade frames).\n\n");
    let mut mj = Vec::new();
    match (&ec, quick) {
        (None, _) => md.push_str("No eyes_closed block: not run.\n\n"),
        (Some(_), true) => md.push_str("Quick mode: not run.\n\n"),
        (Some(ecb), false) => {
            md.push_str("| aperiodic | spectrum | golden hit | golden chance | octave hit | octave chance | exponent | knee, Hz | background rms, dB | IAF, Hz |\n|---|---|---|---|---|---|---|---|---|---|\n");
            let mut reasons: Vec<String> = Vec::new();
            for (a, sp, v) in model_sweep(p, ecb) {
                if let Some(e) = v.get("error") {
                    let _ = writeln!(md, "| {a} | {sp} | error: {} ||||||||", crate::util::fmtv(e));
                } else {
                    let _ = writeln!(
                        md,
                        "| {a} | {sp} | {} | {} | {} | {} | {} | {} | {} | {} |",
                        cell_cell(&v, "golden_cascade", "hit_rate"),
                        cell_cell(&v, "golden_cascade", "chance_mean"),
                        cell_cell(&v, "octave_cascade", "hit_rate"),
                        cell_cell(&v, "octave_cascade", "chance_mean"),
                        median_cell(&v, "aperiodic_exponent"),
                        median_cell(&v, "aperiodic_knee_hz"),
                        median_cell(&v, "aperiodic_rms_db"),
                        median_cell(&v, "iaf"),
                    );
                    for k in ["golden_cascade", "octave_cascade", "aperiodic_exponent", "aperiodic_knee_hz", "aperiodic_rms_db", "iaf"] {
                        if let Some(w) = v.get(k).and_then(|o| o.get("why")).and_then(Value::as_str) {
                            let r = format!("{k}: {w}");
                            if !reasons.contains(&r) {
                                reasons.push(r);
                            }
                        }
                    }
                    for u in v.get("not_in_engine_yet").and_then(Value::as_array).into_iter().flatten() {
                        let r = u.as_str().unwrap_or("").to_string();
                        if !reasons.contains(&r) {
                            reasons.push(r);
                        }
                    }
                }
                mj.push(json!({ "cascade_aperiodic": a, "cascade_spectrum": sp, "metrics": v }));
            }
            if !reasons.is_empty() {
                md.push_str("\nn/a and dropped overrides:\n\n");
                for r in reasons {
                    let _ = writeln!(md, "- {r}");
                }
            }
            md.push('\n');
        }
    }
    j.insert("background_model_sweep".into(), Value::Array(mj));
    let _ = recs;
    (Value::Object(j), md)
}

/// Harness IAF per 8 s window on the temporal site: (window centre time, frequency).
fn harness_iaf(p: &Prepared, ec: Option<&Block>, chans: &[usize]) -> Result<Vec<(f64, f64)>, String> {
    let ec = ec.ok_or("no eyes_closed block")?;
    if chans.is_empty() {
        return Err("no temporal channels".into());
    }
    let rate = p.eeg_rate();
    let win = (IAF_WIN_S * rate) as usize;
    let mt = MtAvg::new(rate, win, SPEC_W_HZ);
    let df = mt.df();
    let i0 = libm::ceil(ec.t0.max(0.0) * rate) as usize;
    let i1 = (libm::floor(ec.t1 * rate) as usize).min(p.grid[0].len());
    let mut out = Vec::new();
    let mut s = i0;
    while s + win <= i1 {
        let mut acc: Option<Vec<f64>> = None;
        for &c in chans {
            let (sp, n) = mt.average(&p.grid[c], &[s], MAX_P2P_UV);
            if n == 0 {
                acc = None;
                break;
            }
            let a = acc.get_or_insert_with(|| vec![0.0; sp.len()]);
            for (x, v) in a.iter_mut().zip(&sp) {
                *x += v / chans.len() as f64;
            }
        }
        if let Some(psd) = acc {
            if let Some(f) = fit(&psd, df, 1.0, 45.0, Model::Poly(2), p.rec.mains_hz) {
                let (h, at, _, _) = residual_alpha(&psd, df, &f);
                if let (Some(h), Some(at)) = (h, at) {
                    if h >= IAF_MIN_DB {
                        out.push(((s + win / 2) as f64 / rate, at));
                    }
                }
            }
        }
        s += win;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn synth_psd(df: f64, n: usize, alpha: f64) -> Vec<f64> {
        (0..n).map(|i| {
            let f = (i as f64 * df).max(df);
            100.0 / libm::pow(f, 1.5) * (1.0 + alpha * libm::exp(-(f - 10.0) * (f - 10.0) / 2.0))
        }).collect()
    }

    #[test]
    fn linear_fit_recovers_exponent_and_alpha() {
        let psd = synth_psd(0.25, 400, 4.0);
        let f = fit(&psd, 0.25, 1.0, 45.0, Model::Poly(2), None).unwrap();
        assert!((f.exponent.unwrap() - 1.5).abs() < 0.02, "{:?}", f.exponent);
        let (h, at, _, _) = residual_alpha(&psd, 0.25, &f);
        assert!((h.unwrap() - 10.0 * libm::log10(5.0)).abs() < 0.3, "{h:?}");
        assert!((at.unwrap() - 10.0).abs() < 0.3);
    }

    #[test]
    fn knee_fit_recovers_knee() {
        let df = 0.25;
        let psd: Vec<f64> = (0..400).map(|i| {
            let f = (i as f64 * df).max(df);
            libm::pow(10.0, 2.0 - libm::log10(5.0 + libm::pow(f, 2.0)))
        }).collect();
        let f = fit(&psd, df, 1.0, 45.0, Model::Knee, None).unwrap();
        assert!((f.exponent.unwrap() - 2.0).abs() < 0.02, "{:?}", f.exponent);
        assert!((f.knee.unwrap() - 5.0).abs() < 0.3, "{:?}", f.knee);
    }
}
