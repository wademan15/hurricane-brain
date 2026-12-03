//! Section 4: Session 3 (artifacts_math): per-block artifact feature distributions, Youden
//! thresholds, confusion by block, the engine's own artifact flags, and two critical checks.

use crate::frames::{self, get, in_range, leaves, measured};
use crate::replay::{Block, Prepared};
use crate::util::{dist, fmt, fmtv, mann_whitney_z, median, near_mains, num, quantile};
use crate::{rec, Session};
use hb_engine::dsp::fft::{Fft, C};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::fmt::Write;

pub const EPOCH_S: f64 = 0.25;
/// Step amplitude lag, samples (0.1 s at 256 Hz): max |x[n] - x[n-k]| over the epoch.
pub const STEP_K: usize = 26;
/// Spectral features: 1 s Hann window ending at the epoch's end.
pub const SPEC_WIN: usize = 256;
pub const EMG_LO_HZ: f64 = 55.0;
pub const EMG_HI_HZ: f64 = 115.0;
pub const REF_LO_HZ: f64 = 1.0;
pub const REF_HI_HZ: f64 = 45.0;
pub const SFM_LO_HZ: f64 = 35.0;
pub const SFM_HI_HZ: f64 = 100.0;
pub const HB_LO_HZ: f64 = 20.0;
pub const HB_HI_HZ: f64 = 30.0;
pub const MAINS_HALF_HZ: f64 = 2.0;
/// Transient cue windows (blinks, pops) last at most this long after the cue, s.
pub const TRANSIENT_S: f64 = 1.5;
/// Harness sigmoid gate: slope = this fraction of the threshold; "open" above GATE_OPEN.
pub const GATE_KAPPA_REL: f64 = 0.1;
pub const GATE_OPEN: f64 = 0.85;
/// Critical check acceptance: gate open share in mental_math, effect z, sway gate share.
pub const CHECK_OPEN_SHARE: f64 = 0.9;
pub const CHECK_Z: f64 = 1.96;
pub const CHECK_SWAY_GATED_SHARE: f64 = 0.5;
pub const YOUDEN_MAX_CANDIDATES: usize = 400;

pub const CLEAN: [&str; 3] = ["baseline", "recovery", "mental_math"];
pub const ARTIFACT: [&str; 4] = ["blinks", "jaw_clench", "head_sway", "sensor_pop"];

pub fn params_json() -> Value {
    json!({
        "epoch_s": EPOCH_S, "step_k_samples": STEP_K, "spectral_window_samples": SPEC_WIN,
        "emg_band_hz": [EMG_LO_HZ, EMG_HI_HZ], "emg_reference_band_hz": [REF_LO_HZ, REF_HI_HZ], "sfm_band_hz": [SFM_LO_HZ, SFM_HI_HZ], "high_beta_hz": [HB_LO_HZ, HB_HI_HZ], "mains_half_hz": MAINS_HALF_HZ,
        "transient_cue_window_s": TRANSIENT_S, "gate_kappa_rel": GATE_KAPPA_REL, "gate_open": GATE_OPEN,
        "check": { "open_share": CHECK_OPEN_SHARE, "z": CHECK_Z, "sway_gated_share": CHECK_SWAY_GATED_SHARE },
    })
}

#[derive(Clone, Debug)]
struct Epoch {
    t: f64,
    block: String,
    step: f64,
    rho: f64,
    sfm: f64,
    imu: f64,
    hb: f64,
}

const FEATURES: [(&str, &str); 5] = [
    ("step_uv", "frontal step amplitude: max over AF7/AF8 and the epoch of |x[n] - x[n-26]| (0.1 s), uV"),
    ("rho_emg", "rho_EMG: power 55-115 Hz / power 1-45 Hz (mains +-2 Hz and harmonics excluded; Nyquist 128 Hz), 1 s Hann window ending at the epoch end, max over channels"),
    ("sfm", "spectral flatness 35-100 Hz (geometric / arithmetic mean of the PSD bins, mains excluded), same window, max over channels"),
    ("sigma_imu", "gyroscope variance in the epoch: sum over x, y, z of the variance, (deg/s)^2"),
    ("high_beta_uv2", "frontal (AF7, AF8 mean) power 20-30 Hz, same window, uV^2"),
];

fn feat(e: &Epoch, name: &str) -> f64 {
    match name {
        "step_uv" => e.step,
        "rho_emg" => e.rho,
        "sfm" => e.sfm,
        "sigma_imu" => e.imu,
        _ => e.hb,
    }
}

fn epochs(p: &Prepared) -> Vec<Epoch> {
    let rate = p.eeg_rate();
    let per = (EPOCH_S * rate) as usize;
    let n = p.grid[0].len();
    let idx = |name: &str| p.rec.eeg_channels.iter().position(|c| c == name);
    let frontal: Vec<usize> = ["AF7", "AF8"].iter().filter_map(|c| idx(c)).collect();
    let nch = p.rec.eeg_channels.len();
    let fft = Fft::new(SPEC_WIN);
    let hann: Vec<f64> = (0..SPEC_WIN).map(|i| 0.5 * (1.0 - libm::cos(2.0 * std::f64::consts::PI * i as f64 / SPEC_WIN as f64))).collect();
    let u: f64 = hann.iter().map(|w| w * w).sum();
    let df = rate / SPEC_WIN as f64;
    let mains = p.rec.mains_hz;
    let mut out = Vec::new();
    let mut mi = 0usize;
    let nep = n / per;
    for e in 0..nep {
        let (a, b) = (e * per, (e + 1) * per);
        let t = (a as f64 + per as f64 / 2.0) / rate;
        let Some(block) = p.block_at(t) else { continue };
        // Step.
        let mut step = f64::NAN;
        if !frontal.is_empty() && a >= STEP_K {
            let mut m: f64 = 0.0;
            let mut ok = true;
            for &c in &frontal {
                for i in a..b {
                    let d = (p.grid[c][i] - p.grid[c][i - STEP_K]) as f64;
                    if !d.is_finite() {
                        ok = false;
                    }
                    m = m.max(d.abs());
                }
            }
            if ok {
                step = m;
            }
        }
        // Spectral features.
        let (mut rho, mut sfm, mut hb) = (f64::NAN, f64::NAN, f64::NAN);
        if b >= SPEC_WIN {
            let mut rhos = Vec::new();
            let mut sfms = Vec::new();
            let mut hbs = Vec::new();
            for c in 0..nch {
                let x: Vec<f64> = p.grid[c][b - SPEC_WIN..b].iter().map(|v| *v as f64).collect();
                if x.iter().any(|v| !v.is_finite()) {
                    continue;
                }
                let m = x.iter().sum::<f64>() / x.len() as f64;
                let mut buf: Vec<C> = x.iter().zip(&hann).map(|(v, w)| C::new((v - m) * w, 0.0)).collect();
                fft.forward(&mut buf);
                let psd: Vec<f64> = buf.iter().take(SPEC_WIN / 2 + 1).enumerate().map(|(k, z)| z.norm_sqr() / (rate * u) * if k == 0 || k == SPEC_WIN / 2 { 1.0 } else { 2.0 }).collect();
                let band = |lo: f64, hi: f64| -> Vec<f64> { psd.iter().enumerate().filter(|(k, _)| { let f = *k as f64 * df; f >= lo && f <= hi && !near_mains(f, mains, MAINS_HALF_HZ) }).map(|(_, v)| *v).collect() };
                let emg: f64 = band(EMG_LO_HZ, EMG_HI_HZ).iter().sum::<f64>() * df;
                let refp: f64 = band(REF_LO_HZ, REF_HI_HZ).iter().sum::<f64>() * df;
                if refp > 0.0 {
                    rhos.push(emg / refp);
                }
                let sb = band(SFM_LO_HZ, SFM_HI_HZ);
                let am = sb.iter().sum::<f64>() / sb.len().max(1) as f64;
                if am > 0.0 && sb.iter().all(|v| *v > 0.0) {
                    let gm = libm::exp(sb.iter().map(|v| libm::log(*v)).sum::<f64>() / sb.len() as f64);
                    sfms.push(gm / am);
                }
                if frontal.contains(&c) {
                    hbs.push(band(HB_LO_HZ, HB_HI_HZ).iter().sum::<f64>() * df);
                }
            }
            rho = rhos.iter().copied().fold(f64::NAN, f64::max);
            sfm = sfms.iter().copied().fold(f64::NAN, f64::max);
            if hbs.len() == frontal.len() && !hbs.is_empty() {
                hb = hbs.iter().sum::<f64>() / hbs.len() as f64;
            }
        }
        // Gyro variance.
        let (t0, t1) = (a as f64 / rate, b as f64 / rate);
        while mi < p.motion_samples.len() && p.motion_samples[mi].t < t0 {
            mi += 1;
        }
        let mut k = mi;
        let mut g: Vec<[f64; 3]> = Vec::new();
        while k < p.motion_samples.len() && p.motion_samples[k].t < t1 {
            g.push(p.motion_samples[k].gyro);
            k += 1;
        }
        let imu = if g.len() >= 3 {
            (0..3).map(|ax| {
                let m = g.iter().map(|v| v[ax]).sum::<f64>() / g.len() as f64;
                g.iter().map(|v| (v[ax] - m) * (v[ax] - m)).sum::<f64>() / (g.len() - 1) as f64
            }).sum()
        } else {
            f64::NAN
        };
        out.push(Epoch { t, block: block.to_string(), step, rho, sfm, imu, hb });
    }
    out
}

/// Positive windows of a detector: cue-bounded where the block has cues, else the whole block.
fn positive_windows(p: &Prepared, blocks: &[&str], notes: &[&str], transient: bool) -> Vec<(f64, f64)> {
    let mut w = Vec::new();
    for b in p.blocks.iter().filter(|b| blocks.contains(&b.name.as_str())) {
        let cues: Vec<&crate::replay::Cue> = p.cues.iter().filter(|c| c.t >= b.t0 && c.t < b.t1).collect();
        if cues.is_empty() {
            w.push((b.t0, b.t1));
            continue;
        }
        for (i, c) in cues.iter().enumerate() {
            if !notes.contains(&c.note.as_str()) {
                continue;
            }
            let next = cues.get(i + 1).map_or(b.t1, |n| n.t);
            let end = if transient { next.min(c.t + TRANSIENT_S) } else { next };
            w.push((c.t, end));
        }
    }
    w
}

struct Detector {
    param: &'static str,
    feature: &'static str,
    blocks: &'static [&'static str],
    notes: &'static [&'static str],
    transient: bool,
    /// Engine parameter whose value is applied to the harness feature, when the engine has it.
    engine_param: Option<&'static str>,
}

const DETECTORS: [Detector; 4] = [
    Detector { param: "theta_a", feature: "step_uv", blocks: &["blinks", "sensor_pop"], notes: &["blink", "look_left", "look_right", "lift", "reseat"], transient: true, engine_param: Some("cascade_blink_p2p_uv") },
    Detector { param: "theta_rho", feature: "rho_emg", blocks: &["jaw_clench"], notes: &["clench", "furrow"], transient: false, engine_param: Some("cascade_theta_rho") },
    Detector { param: "theta_sfm", feature: "sfm", blocks: &["jaw_clench"], notes: &["clench", "furrow"], transient: false, engine_param: Some("cascade_theta_sfm") },
    Detector { param: "theta_imu", feature: "sigma_imu", blocks: &["head_sway"], notes: &["nod", "turn", "sway"], transient: false, engine_param: None },
];

/// Best threshold by Youden's J (flag when feature >= threshold): (thr, J, TPR, FPR).
pub fn youden(pos: &[f64], neg: &[f64]) -> Option<(f64, f64, f64, f64)> {
    let pos: Vec<f64> = pos.iter().copied().filter(|x| x.is_finite()).collect();
    let neg: Vec<f64> = neg.iter().copied().filter(|x| x.is_finite()).collect();
    if pos.is_empty() || neg.is_empty() {
        return None;
    }
    let all: Vec<f64> = pos.iter().chain(neg.iter()).copied().collect();
    let mut cand: Vec<f64> = (0..=YOUDEN_MAX_CANDIDATES).filter_map(|i| quantile(&all, i as f64 / YOUDEN_MAX_CANDIDATES as f64)).collect();
    cand.dedup();
    let mut best: Option<(f64, f64, f64, f64)> = None;
    for thr in cand {
        let tpr = pos.iter().filter(|x| **x >= thr).count() as f64 / pos.len() as f64;
        let fpr = neg.iter().filter(|x| **x >= thr).count() as f64 / neg.len() as f64;
        let j = tpr - fpr;
        if best.is_none_or(|b| j > b.1) {
            best = Some((thr, j, tpr, fpr));
        }
    }
    best
}

fn in_windows(t: f64, w: &[(f64, f64)]) -> bool {
    w.iter().any(|(a, b)| t >= *a && t < *b)
}

fn sigmoid(x: f64) -> f64 {
    1.0 / (1.0 + libm::exp(-x))
}

fn frac(n: usize, d: usize) -> Option<f64> {
    if d == 0 {
        None
    } else {
        Some(n as f64 / d as f64)
    }
}

pub fn run(s: Option<&Session>, recs: &mut Vec<Value>) -> (Value, String) {
    let mut md = String::from("## 4. Session 3 (artifacts_math): artifact features, thresholds and critical checks\n\n");
    let Some(s) = s else {
        md.push_str("Not recorded.\n\n");
        return (json!("not recorded"), md);
    };
    let p = &s.prep;
    let params = &s.main.params;
    let mut j = Map::new();
    let ep = epochs(p);
    let block_names: Vec<String> = {
        let mut v: Vec<String> = Vec::new();
        for b in &p.blocks {
            if !v.contains(&b.name) {
                v.push(b.name.clone());
            }
        }
        v
    };

    // ---- distributions (harness) ----
    md.push_str("### Per-block feature distributions (harness, 0.25 s epochs)\n\nFeatures:\n\n");
    for (n, d) in FEATURES {
        let _ = writeln!(md, "- `{n}`: {d}");
    }
    md.push_str("\n| block | epochs | ");
    md.push_str(&FEATURES.iter().map(|f| format!("{} median [p10, p90]", f.0)).collect::<Vec<_>>().join(" | "));
    md.push_str(" |\n|---|---|");
    md.push_str(&"---|".repeat(FEATURES.len()));
    md.push('\n');
    let mut dj = Map::new();
    for b in &block_names {
        let e: Vec<&Epoch> = ep.iter().filter(|x| x.block == *b).collect();
        let mut row = Map::new();
        let mut cells = Vec::new();
        for (f, _) in FEATURES {
            let v: Vec<f64> = e.iter().map(|x| feat(x, f)).collect();
            let d = dist(&v);
            cells.push(format!("{} [{}, {}]", fmtv(&d["median"]), fmtv(&d["p10"]), fmtv(&d["p90"])));
            row.insert(f.into(), d);
        }
        let _ = writeln!(md, "| {b} | {} | {} |", e.len(), cells.join(" | "));
        dj.insert(b.clone(), Value::Object(row));
    }
    j.insert("distributions".into(), json!({ "source": "harness", "features": FEATURES.iter().map(|(n, d)| json!({ "name": n, "method": d })).collect::<Vec<_>>(), "by_block": dj }));

    // ---- thresholds (harness) ----
    md.push_str("\n### Recommended thresholds by Youden's J (harness)\n\nPositives: epochs inside the cue windows of the artifact blocks (from a cue to the next cue; at most 1.5 s for blinks and pops), or the whole block where it has no cues. Negatives: every epoch of baseline, recovery and mental_math. Flag when feature >= threshold.\n\n| threshold | feature | positive blocks | recommended | J | TPR | FPR | n pos / neg | engine value now |\n|---|---|---|---|---|---|---|---|---|\n");
    let neg_epochs: Vec<&Epoch> = ep.iter().filter(|e| CLEAN.contains(&e.block.as_str())).collect();
    let mut thr: BTreeMap<&str, Option<f64>> = BTreeMap::new();
    let mut eng_thr: BTreeMap<&str, Result<f64, String>> = BTreeMap::new();
    let mut tj = Map::new();
    for d in &DETECTORS {
        let w = positive_windows(p, d.blocks, d.notes, d.transient);
        let pos: Vec<f64> = ep.iter().filter(|e| d.blocks.contains(&e.block.as_str()) && in_windows(e.t, &w)).map(|e| feat(e, d.feature)).collect();
        let neg: Vec<f64> = neg_epochs.iter().map(|e| feat(e, d.feature)).collect();
        let y = youden(&pos, &neg);
        let engine_now: Result<f64, String> = match d.engine_param {
            Some(name) => params.get(name).and_then(Value::as_f64).ok_or_else(|| format!("not in engine yet (parameter {name})")),
            None => Err("no engine parameter on this feature (the engine's motion gate is relative: motion_gyro_min_dps, motion_gyro_k on the gyro magnitude)".into()),
        };
        let npos = pos.iter().filter(|x| x.is_finite()).count();
        let nneg = neg.iter().filter(|x| x.is_finite()).count();
        let _ = writeln!(md, "| {} | {} | {} | {} | {} | {} | {} | {npos} / {nneg} | {} |", d.param, d.feature, d.blocks.join(", "), fmt(y.map(|v| v.0)), fmt(y.map(|v| v.1)), fmt(y.map(|v| v.2)), fmt(y.map(|v| v.3)), match &engine_now { Ok(v) => fmt(Some(*v)), Err(e) => e.clone() });
        thr.insert(d.param, y.map(|v| v.0));
        tj.insert(d.param.into(), json!({ "feature": d.feature, "positive_blocks": d.blocks, "recommended": num(y.map(|v| v.0)), "youden_j": num(y.map(|v| v.1)), "tpr": num(y.map(|v| v.2)), "fpr": num(y.map(|v| v.3)), "n_pos": npos, "n_neg": nneg, "engine_now": match &engine_now { Ok(v) => num(Some(*v)), Err(e) => json!(e) } }));
        let rec_param = match d.engine_param {
            Some(n) => n.to_string(),
            None => format!("{} (harness {}; no engine parameter yet)", d.param, d.feature),
        };
        let note = if d.engine_param == Some("cascade_blink_p2p_uv") { "; the harness feature is a 0.1 s step, the engine parameter is named peak-to-peak: check the definitions match before adopting" } else { "" };
        if let Some(yv) = y {
            recs.push(rec(&rec_param, engine_now.as_ref().map(|v| num(Some(*v))).unwrap_or(Value::Null), num(Some(yv.0)), &format!("Youden's J = {} (TPR {}, FPR {}) for {} cue epochs vs clean epochs, feature {}{note}", fmt(Some(yv.1)), fmt(Some(yv.2)), fmt(Some(yv.3)), d.blocks.join("+"), d.feature), npos + nneg, "harness"));
        }
        eng_thr.insert(d.param, engine_now);
    }
    j.insert("thresholds".into(), Value::Object(tj));

    // ---- confusion by block (harness features) ----
    md.push_str("\n### Flag rate by block (harness features; artifact blocks = TPR, clean blocks = FPR)\n\n| block | thresholds | ");
    md.push_str(&DETECTORS.iter().map(|d| d.param).collect::<Vec<_>>().join(" | "));
    md.push_str(" | any |\n|---|---|");
    md.push_str(&"---|".repeat(DETECTORS.len() + 1));
    md.push('\n');
    let mut cj = Map::new();
    for (label, set) in [("recommended", &thr), ("engine_now", &eng_thr.iter().map(|(k, v)| (*k, v.as_ref().ok().copied())).collect::<BTreeMap<_, _>>())] {
        let mut per = Map::new();
        for b in &block_names {
            let e: Vec<&Epoch> = ep.iter().filter(|x| x.block == *b).collect();
            let mut cells = Vec::new();
            let mut row = Map::new();
            let mut any = vec![false; e.len()];
            for d in &DETECTORS {
                match set.get(d.param).copied().flatten() {
                    Some(t) => {
                        let fl: Vec<bool> = e.iter().map(|x| feat(x, d.feature) >= t).collect();
                        for (a, f) in any.iter_mut().zip(&fl) {
                            *a |= *f;
                        }
                        let r = frac(fl.iter().filter(|x| **x).count(), e.len());
                        cells.push(fmt(r));
                        row.insert(d.param.into(), num(r));
                    }
                    None => {
                        cells.push("n/a".into());
                        row.insert(d.param.into(), Value::Null);
                    }
                }
            }
            let ra = frac(any.iter().filter(|x| **x).count(), e.len());
            row.insert("any".into(), num(ra));
            let _ = writeln!(md, "| {b} | {label} | {} | {} |", cells.join(" | "), fmt(ra));
            per.insert(b.clone(), Value::Object(row));
        }
        cj.insert(label.into(), Value::Object(per));
    }
    md.push_str("\nn/a under engine_now: the engine has no parameter for that threshold yet (see the table above).\n");
    j.insert("flag_rate_by_block".into(), json!({ "source": "harness features; engine_now applies the engine's parameter values to the harness features, assuming the definitions match", "rates": cj }));

    // ---- engine's own flags by block ----
    md.push_str("\n### The engine's own artifact flags by block (engine)\n\nShare of slow frames whose `quality[].artifacts` (any channel) holds each kind; fast frames with `artifact`; heart frames with `motion.gated`; cascade `emg_gate` median when present.\n\n| block | slow frames | blink | eye_movement | muscle | motion | pop | gap | fast artifact | heart motion.gated | cascade emg_gate median |\n|---|---|---|---|---|---|---|---|---|---|---|\n");
    let mut ej = Map::new();
    for b in &block_names {
        let bl: Vec<&Block> = p.blocks_named(b);
        let take = |k: &str| -> Vec<&Value> { bl.iter().flat_map(|x| in_range(&s.main.frames, k, x.t0, x.t1)).collect() };
        let slow = take("slow");
        let fast = take("fast");
        let heart = take("heart");
        let cas = take("cascade");
        let kinds = ["blink", "eye_movement", "muscle", "motion", "pop", "gap"];
        let mut row = Map::new();
        let mut cells = Vec::new();
        for k in kinds {
            let n = slow.iter().filter(|f| f.get("quality").and_then(Value::as_array).is_some_and(|q| q.iter().any(|c| c.get("artifacts").and_then(Value::as_array).is_some_and(|a| a.iter().any(|x| x.as_str() == Some(k)))))).count();
            let r = frac(n, slow.len());
            cells.push(fmt(r));
            row.insert(k.into(), num(r));
        }
        let fa = frac(fast.iter().filter(|f| f.get("artifact").and_then(Value::as_bool) == Some(true)).count(), fast.len());
        let hg = frac(heart.iter().filter(|f| get(f, "motion.gated").and_then(Value::as_bool) == Some(true)).count(), heart.len());
        let eg: Vec<f64> = cas.iter().filter_map(|f| f.get("emg_gate").and_then(measured)).collect();
        let eg_cell = if cas.is_empty() || !cas.iter().any(|f| f.get("emg_gate").is_some()) { frames::absent("cascade.emg_gate") } else { fmt(median(&eg)) };
        let _ = writeln!(md, "| {b} | {} | {} | {} | {} | {eg_cell} |", slow.len(), cells.join(" | "), fmt(fa), fmt(hg));
        row.insert("fast_artifact".into(), num(fa));
        row.insert("heart_motion_gated".into(), num(hg));
        row.insert("cascade_emg_gate_median".into(), if eg_cell.starts_with("engine does not") { json!(eg_cell) } else { num(median(&eg)) });
        row.insert("slow_frames".into(), json!(slow.len()));
        ej.insert(b.clone(), Value::Object(row));
    }
    j.insert("engine_flags_by_block".into(), json!({ "source": "engine slow.quality[].artifacts, fast.artifact, heart.motion.gated, cascade.emg_gate", "by_block": ej }));

    // ---- critical check (a) ----
    md.push_str("\n### Critical checks\n\n");
    let hb = |b: &str| -> Vec<f64> { ep.iter().filter(|e| e.block == b).map(|e| e.hb).collect() };
    let (hb_math, hb_base) = (hb("mental_math"), hb("baseline"));
    let ratio = match (median(&hb_math), median(&hb_base)) {
        (Some(a), Some(b)) if b > 0.0 => Some(a / b),
        _ => None,
    };
    let z = mann_whitney_z(&hb_math, &hb_base);
    // Gate: engine emg_gate when present, else harness sigmoid with the recommended thresholds.
    let math_blocks = p.blocks_named("mental_math");
    let cas_math: Vec<&Value> = math_blocks.iter().flat_map(|x| in_range(&s.main.frames, "cascade", x.t0, x.t1)).collect();
    let eng_gate: Vec<f64> = cas_math.iter().filter_map(|f| f.get("emg_gate").and_then(measured)).collect();
    let (open_share, gate_src) = if !eng_gate.is_empty() {
        (frac(eng_gate.iter().filter(|g| **g > GATE_OPEN).count(), eng_gate.len()), "engine cascade.emg_gate".to_string())
    } else {
        match (thr.get("theta_rho").copied().flatten(), thr.get("theta_sfm").copied().flatten()) {
            (Some(tr), Some(ts)) => {
                let g: Vec<f64> = ep.iter().filter(|e| e.block == "mental_math" && e.rho.is_finite() && e.sfm.is_finite()).map(|e| sigmoid((tr - e.rho) / (GATE_KAPPA_REL * tr)) * sigmoid((ts - e.sfm) / (GATE_KAPPA_REL * ts))).collect();
                (frac(g.iter().filter(|x| **x > GATE_OPEN).count(), g.len()), format!("harness sigmoid gate g = s((theta_rho - rho)/k) s((theta_sfm - SFM)/k), k = {GATE_KAPPA_REL} x theta, recommended thresholds ({}; engine does not output cascade.emg_gate yet)", if cas_math.is_empty() { "no cascade frames" } else { "cascade frames without emg_gate" }))
            }
            _ => (None, "no gate available (no engine emg_gate, no recommended thresholds)".into()),
        }
    };
    // Diagnostic: the same harness gate on rho alone.
    let open_rho = thr.get("theta_rho").copied().flatten().and_then(|tr| {
        let g: Vec<f64> = ep.iter().filter(|e| e.block == "mental_math" && e.rho.is_finite()).map(|e| sigmoid((tr - e.rho) / (GATE_KAPPA_REL * tr))).collect();
        frac(g.iter().filter(|x| **x > GATE_OPEN).count(), g.len())
    });
    let verdict_a = match (ratio, z, open_share) {
        (Some(r), Some(z), Some(o)) => {
            if r > 1.0 && z > CHECK_Z && o >= CHECK_OPEN_SHARE {
                "PASS"
            } else {
                "FAIL"
            }
        }
        _ => "NOT MEASURABLE",
    };
    let _ = writeln!(md, "(a) Mental math raises frontal high beta while the jaw EMG gate stays open: **{verdict_a}**. High-beta median ratio mental_math / baseline = {} (Mann-Whitney z = {}; epochs are autocorrelated, so z overstates significance); gate open (g > {GATE_OPEN}) in {} of mental_math epochs, gate from {gate_src}. Diagnostic: the harness gate on rho_EMG alone is open in {} of mental_math epochs. Pass rule: ratio > 1, z > {CHECK_Z}, open share >= {CHECK_OPEN_SHARE}.\n", fmt(ratio), fmt(z), fmt(open_share), fmt(open_rho));
    let check_a = json!({ "verdict": verdict_a, "high_beta_ratio": num(ratio), "mann_whitney_z": num(z), "gate_open_share": num(open_share), "gate_source": gate_src, "harness_gate_rho_only_open_share": num(open_rho), "rule": format!("ratio > 1 and z > {CHECK_Z} and open share >= {CHECK_OPEN_SHARE}") });

    // ---- critical check (b) ----
    let sway_w = positive_windows(p, &["head_sway"], &["nod", "turn", "sway"], false);
    let heart_all = frames::of_kind(&s.main.frames, "heart");
    let in_sway = |f: &&Value| in_windows(frames::t(f), &sway_w);
    // IMU gate: link g_IMU when present, else heart.motion.gated, else slow motion artifact.
    let mut gimu_path: Option<String> = None;
    let link_all = frames::link_sources(&s.main.frames);
    for f in &link_all {
        if let Some(l) = f.get("link") {
            let mut lv = Vec::new();
            leaves(l, "link", &mut lv);
            if let Some((pth, _)) = lv.into_iter().find(|(pth, _)| { let l = pth.to_ascii_lowercase(); l.contains("imu_gate") || l.contains("g_imu") }) {
                gimu_path = Some(pth);
                break;
            }
        }
    }
    let sway_heart: Vec<&Value> = heart_all.iter().copied().filter(in_sway).collect();
    let sway_link: Vec<&Value> = link_all.iter().copied().filter(in_sway).collect();
    let (gated_share, gate_b_src) = if let Some(pth) = &gimu_path {
        let v: Vec<f64> = sway_link.iter().filter_map(|f| get(f, pth).and_then(measured)).collect();
        (frac(v.iter().filter(|g| **g < 0.5).count(), v.len()), format!("engine link frames {pth} < 0.5 (read as gated)"))
    } else if sway_heart.iter().any(|f| get(f, "motion.gated").is_some()) {
        (frac(sway_heart.iter().filter(|f| get(f, "motion.gated").and_then(Value::as_bool) == Some(true)).count(), sway_heart.len()), "engine heart.motion.gated (the existing IMU gate; link g_IMU not in engine yet)".to_string())
    } else {
        let slow: Vec<&Value> = frames::of_kind(&s.main.frames, "slow").into_iter().filter(in_sway).collect();
        (frac(slow.iter().filter(|f| f.get("quality").and_then(Value::as_array).is_some_and(|q| q.iter().any(|c| c.get("artifacts").and_then(Value::as_array).is_some_and(|a| a.iter().any(|x| x.as_str() == Some("motion")))))).count(), slow.len()), "engine slow.quality[].artifacts motion".to_string())
    };
    // Fake ULF lock: phase-locking coupling with p < 0.05 and not flagged suspect.
    let lock_share = |fr: &[&Value]| -> (Option<f64>, usize) {
        let items: Vec<&Value> = fr.iter().flat_map(|f| f.get("coupling").and_then(Value::as_array).map(|a| a.iter().collect::<Vec<_>>()).unwrap_or_default()).filter(|c| c.get("measure").and_then(Value::as_str) == Some("phase_locking")).filter(|c| c.get("p").and_then(measured).is_some()).collect();
        let n = items.iter().filter(|c| c.get("p").and_then(measured).is_some_and(|p| p < 0.05) && c.get("suspect_artifact").and_then(Value::as_bool) != Some(true)).count();
        (frac(n, items.len()), items.len())
    };
    let rec_heart: Vec<&Value> = p.blocks_named("recovery").iter().flat_map(|b| in_range(&s.main.frames, "heart", b.t0, b.t1)).collect();
    let (lock_sway, n_sway) = lock_share(&sway_heart);
    let (lock_rec, n_rec) = lock_share(&rec_heart);
    let gate_ok = gated_share.map(|g| g >= CHECK_SWAY_GATED_SHARE);
    let lock_ok = match (lock_sway, lock_rec) {
        (Some(a), Some(b)) => Some(a <= b),
        (Some(a), None) => Some(a == 0.0),
        _ => None,
    };
    let verdict_b = match (gate_ok, lock_ok) {
        (Some(true), Some(true)) => "PASS",
        (Some(false), _) | (_, Some(false)) => "FAIL",
        _ => "NOT MEASURABLE",
    };
    let _ = writeln!(md, "(b) Head sway triggers the IMU gate and does not produce a fake 0.1 Hz lock: **{verdict_b}**. Gate on in {} of heart frames inside sway cue windows ({gate_b_src}). Brain-heart phase locking (engine `heart.coupling`, measure phase_locking) with p < 0.05 and not suspect: {} of {n_sway} entries during sway vs {} of {n_rec} in recovery. Pass rule: gate share >= {CHECK_SWAY_GATED_SHARE} and lock share during sway <= recovery's.{}\n", fmt(gated_share), fmt(lock_sway), fmt(lock_rec), if lock_sway.is_none() { " The lock part is not measurable: no phase-locking entry with a p-value in the sway windows (the engine's coupling needs minutes of history)." } else { "" });
    let check_b = json!({ "verdict": verdict_b, "gate_share": num(gated_share), "gate_source": gate_b_src, "lock_share_sway": num(lock_sway), "n_sway": n_sway, "lock_share_recovery": num(lock_rec), "n_recovery": n_rec, "rule": format!("gate share >= {CHECK_SWAY_GATED_SHARE} and sway lock share <= recovery lock share") });
    j.insert("critical_checks".into(), json!({ "a_mental_math_high_beta_with_open_emg_gate": check_a, "b_head_sway_imu_gate_no_fake_ulf_lock": check_b }));
    (Value::Object(j), md)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn youden_separates() {
        let pos = [5.0, 6.0, 7.0, 8.0];
        let neg = [1.0, 2.0, 3.0, 5.5];
        let (t, j, tpr, fpr) = youden(&pos, &neg).unwrap();
        assert!(j >= 0.75 - 1e-9, "{t} {j} {tpr} {fpr}");
        assert!(t > 3.0 && t <= 6.0);
    }
}
