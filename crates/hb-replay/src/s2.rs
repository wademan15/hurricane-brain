//! Section 3: Session 2 (breath_6bpm): optical beats, HRV continuity, slow-rhythm and
//! brain-heart measures by block, the baroreflex-to-cortex lag, and the SST trace.

use crate::frames::{self, get, in_range, leaves, measured};
use crate::replay::{Block, Prepared, SEED};
use crate::util::{band_envelope, corr, fmt, fmtv, median, num, quantile, slope};
use crate::Session;
use hb_engine::prng::Rng;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::fmt::Write;

pub const BLOCKS: [&str; 3] = ["baseline", "breath_paced", "recovery"];
/// Slow band around the 6 breaths per minute, Hz, and the reference band it is a share of.
pub const ULF_LO_HZ: f64 = 0.08;
pub const ULF_HI_HZ: f64 = 0.12;
pub const ULF_REF_LO_HZ: f64 = 0.02;
pub const ULF_REF_HI_HZ: f64 = 0.5;
pub const ULF_MIN_BLOCK_S: f64 = 30.0;
pub const MAX_GAP_FRACTION: f64 = 0.05;
/// Lag search.
pub const LAG_MAX_S: f64 = 10.0;
pub const SERIES_HZ: f64 = 4.0;
pub const LAG_MIN_BLOCK_S: f64 = 60.0;
pub const LAG_SURROGATES: usize = 200;
pub const LAG_MIN_SHIFT_S: f64 = 20.0;
/// The protocol's breathing frequency, Hz (5 s in, 5 s out), used to turn a lag into a phase.
pub const BREATH_HZ: f64 = 0.1;
pub const SST_TRACE_EVERY_S: f64 = 30.0;

pub fn params_json() -> Value {
    json!({
        "ulf_band_hz": [ULF_LO_HZ, ULF_HI_HZ], "ulf_reference_band_hz": [ULF_REF_LO_HZ, ULF_REF_HI_HZ], "ulf_min_block_s": ULF_MIN_BLOCK_S,
        "max_gap_fraction": MAX_GAP_FRACTION,
        "lag": { "max_s": LAG_MAX_S, "series_hz": SERIES_HZ, "min_block_s": LAG_MIN_BLOCK_S, "surrogates": LAG_SURROGATES, "min_shift_s": LAG_MIN_SHIFT_S, "breath_hz": BREATH_HZ },
        "sst_trace_every_s": SST_TRACE_EVERY_S,
    })
}

const HEART_FIELDS: [&str; 13] = ["hr_bpm", "rmssd_ms", "sdnn_ms", "lf_power", "hf_power", "resonance_hz", "resonance_strength", "coherence.score", "coherence.peak_hz", "breath_bpm", "pacer_adherence", "rsa_bpm", "hrv_clean_s"];

/// Link metrics looked up by name tokens in link frames (all tokens must appear in the path).
const LINK_NAMED: [(&str, &[&str]); 10] = [
    ("Mayer 0.1 Hz concentration", &["mayer"]),
    ("LF/HF golden score", &["golden"]),
    ("ULF direct", &["ulf", "direct"]),
    ("ULF envelope", &["ulf", "env"]),
    ("brain-heart PLV", &["plv"]),
    ("power factor", &["power_factor"]),
    ("coherence", &["coherence"]),
    ("IMU gate (g_IMU)", &["imu_gate"]),
    ("combined index", &[".index"]),
    ("SST", &["sst"]),
];

fn block_frames<'a>(s: &'a Session, b: &Block) -> Vec<&'a Value> {
    in_range(&s.main.frames, "heart", b.t0, b.t1)
}

/// Temporal-mean EEG over [t0, t1) with NaN gaps linearly filled; None if too gappy.
fn temporal(p: &Prepared, t0: f64, t1: f64) -> Option<(Vec<f64>, f64)> {
    let ch: Vec<usize> = ["TP9", "TP10"].iter().filter_map(|n| p.rec.eeg_channels.iter().position(|c| c == n)).collect();
    if ch.is_empty() {
        return None;
    }
    let rate = p.eeg_rate();
    let i0 = libm::ceil(t0.max(0.0) * rate) as usize;
    let i1 = (libm::floor(t1 * rate) as usize).min(p.grid[0].len());
    if i1 <= i0 + 16 {
        return None;
    }
    let mut x: Vec<f64> = (i0..i1).map(|i| ch.iter().map(|&c| p.grid[c][i] as f64).sum::<f64>() / ch.len() as f64).collect();
    let nan = x.iter().filter(|v| !v.is_finite()).count();
    let gap = nan as f64 / x.len() as f64;
    if gap > MAX_GAP_FRACTION {
        return None;
    }
    // Linear fill.
    let mut last: Option<usize> = None;
    for i in 0..x.len() {
        if x[i].is_finite() {
            if let Some(l) = last {
                if i > l + 1 {
                    for k in l + 1..i {
                        x[k] = x[l] + (x[i] - x[l]) * (k - l) as f64 / (i - l) as f64;
                    }
                }
            } else {
                for k in 0..i {
                    x[k] = x[i];
                }
            }
            last = Some(i);
        }
    }
    let l = last?;
    let xl = x[l];
    x[l + 1..].iter_mut().for_each(|v| *v = xl);
    Some((x, gap))
}

/// Hann-windowed periodogram power in [lo, hi] and in the reference band.
fn slow_power(x: &[f64], rate: f64) -> (f64, f64) {
    use hb_engine::dsp::fft::{next_pow2, Fft, C};
    let n = x.len();
    let nn = next_pow2(n);
    let m = x.iter().sum::<f64>() / n as f64;
    let mut a: Vec<C> = (0..nn)
        .map(|i| if i < n { C::new((x[i] - m) * 0.5 * (1.0 - libm::cos(2.0 * std::f64::consts::PI * i as f64 / (n - 1) as f64)), 0.0) } else { C::default() })
        .collect();
    Fft::new(nn).forward(&mut a);
    let df = rate / nn as f64;
    let (mut p_band, mut p_ref) = (0.0, 0.0);
    for (k, v) in a.iter().enumerate().take(nn / 2) {
        let f = k as f64 * df;
        let pw = v.norm_sqr();
        if (ULF_LO_HZ..=ULF_HI_HZ).contains(&f) {
            p_band += pw;
        }
        if (ULF_REF_LO_HZ..=ULF_REF_HI_HZ).contains(&f) {
            p_ref += pw;
        }
    }
    // Scale to uV^2 (one-sided, Hann power gain 3/8).
    let scale = 2.0 / (rate * n as f64 * 0.375) * df;
    (p_band * scale, p_ref * scale)
}

fn ulf_block(p: &Prepared, b: &Block) -> Value {
    if b.t1 - b.t0 < ULF_MIN_BLOCK_S {
        return json!({ "why": format!("block shorter than {ULF_MIN_BLOCK_S} s (fewer than 3 cycles of 0.1 Hz)") });
    }
    let Some((x, gap)) = temporal(p, b.t0, b.t1) else {
        return json!({ "why": format!("temporal EEG missing or more than {}% gaps", MAX_GAP_FRACTION * 100.0) });
    };
    let rate = p.eeg_rate();
    let (d, dref) = slow_power(&x, rate);
    let ea = band_envelope(&x, rate, 8.0, 12.0);
    let (a, aref) = slow_power(&ea, rate);
    let et = band_envelope(&x, rate, 4.0, 8.0);
    let (t, tref) = slow_power(&et, rate);
    let share = |a: f64, r: f64| if r > 0.0 { Some(a / r) } else { None };
    json!({
        "direct_uv2": num(Some(d)), "direct_share": num(share(d, dref)),
        "alpha_envelope_uv2": num(Some(a)), "alpha_envelope_share": num(share(a, aref)),
        "theta_envelope_uv2": num(Some(t)), "theta_envelope_share": num(share(t, tref)),
        "gap_filled_fraction": num(Some(gap)),
        "source": "harness",
    })
}

/// Heart rate at 4 Hz from the engine's unflagged beats inside [t0, t1): (grid times, bpm).
fn hr_series(s: &Session, t0: f64, t1: f64) -> Vec<f64> {
    let mut beats: Vec<(f64, f64)> = Vec::new();
    for f in frames::of_kind(&s.main.frames, "heart") {
        for b in f.get("beats").and_then(Value::as_array).into_iter().flatten() {
            let (Some(t), Some(ibi)) = (b.get("t").and_then(Value::as_f64), b.get("ibi_ms").and_then(Value::as_f64)) else { continue };
            if b.get("flagged").and_then(Value::as_bool) == Some(true) || ibi <= 0.0 {
                continue;
            }
            beats.push((t, 60000.0 / ibi));
        }
    }
    beats.sort_by(|a, b| a.0.total_cmp(&b.0));
    let n = ((t1 - t0) * SERIES_HZ) as usize;
    let mut out = vec![f64::NAN; n];
    let mut j = 0;
    for (k, o) in out.iter_mut().enumerate() {
        let t = t0 + k as f64 / SERIES_HZ;
        while j + 1 < beats.len() && beats[j + 1].0 <= t {
            j += 1;
        }
        if j + 1 < beats.len() && beats[j].0 <= t {
            let (a, b) = (beats[j], beats[j + 1]);
            // Interpolate only across a normal interval (under 2 s).
            if b.0 - a.0 < 2.0 {
                *o = a.1 + (b.1 - a.1) * (t - a.0) / (b.0 - a.0);
            }
        }
    }
    out
}

fn max_xcorr(hr: &[f64], env: &[f64], max_lag: usize) -> Option<(f64, i64)> {
    let mut best: Option<(f64, i64)> = None;
    for l in -(max_lag as i64)..=(max_lag as i64) {
        // env leads HR for negative lags; positive lag = EEG envelope follows HR.
        let (a, b): (Vec<f64>, Vec<f64>) = (0..hr.len()).filter_map(|i| {
            let j = i as i64 + l;
            if j < 0 || j as usize >= env.len() {
                None
            } else {
                Some((hr[i], env[j as usize]))
            }
        }).unzip();
        if let Some(r) = corr(&a, &b) {
            if best.is_none_or(|x| r.abs() > x.0.abs()) {
                best = Some((r, l));
            }
        }
    }
    best
}

fn lag_analysis(s: &Session, b: &Block) -> Value {
    if b.t1 - b.t0 < LAG_MIN_BLOCK_S {
        return json!({ "why": format!("breath_paced block shorter than {LAG_MIN_BLOCK_S} s") });
    }
    let p = &s.prep;
    let Some((x, gap)) = temporal(p, b.t0, b.t1) else {
        return json!({ "why": "temporal EEG missing or too gappy" });
    };
    let rate = p.eeg_rate();
    let env = band_envelope(&x, rate, 8.0, 12.0);
    let per = (rate / SERIES_HZ) as usize;
    let env4: Vec<f64> = env.chunks(per).filter(|c| c.len() == per).map(|c| c.iter().sum::<f64>() / per as f64).collect();
    let hr = hr_series(s, b.t0, b.t0 + env4.len() as f64 / SERIES_HZ);
    let valid = hr.iter().filter(|v| v.is_finite()).count();
    if (valid as f64) < 0.5 * hr.len() as f64 {
        return json!({ "why": format!("engine beats cover only {valid} of {} heart-rate samples in breath_paced", hr.len()) });
    }
    let max_lag = (LAG_MAX_S * SERIES_HZ) as usize;
    let Some((r, l)) = max_xcorr(&hr, &env4, max_lag) else {
        return json!({ "why": "correlation not computable (constant series)" });
    };
    let n = env4.len();
    let min_shift = ((LAG_MIN_SHIFT_S * SERIES_HZ) as usize).min(n / 4).max(1);
    let mut rng = Rng::new(SEED ^ 0x4C41_4721);
    let mut sur = Vec::with_capacity(LAG_SURROGATES);
    for _ in 0..LAG_SURROGATES {
        let sh = rng.range(min_shift as u64, (n - min_shift) as u64) as usize;
        let e: Vec<f64> = (0..n).map(|i| env4[(i + sh) % n]).collect();
        if let Some((rs, _)) = max_xcorr(&hr, &e, max_lag) {
            sur.push(rs.abs());
        }
    }
    let ge = sur.iter().filter(|v| **v >= r.abs()).count();
    let lag_s = l as f64 / SERIES_HZ;
    json!({
        "source": "harness",
        "method": "Pearson correlation of the 4 Hz heart rate (linear interpolation of the engine's unflagged beats) with the temporal 8-12 Hz envelope averaged to 4 Hz, lags +-10 s; chance: the same maximum-|r| search on 200 circular shifts of the envelope (shift >= 20 s), seeded",
        "peak_r": num(Some(r)),
        "lag_s": num(Some(lag_s)),
        "lag_rad_at_0_1_hz": num(Some(2.0 * std::f64::consts::PI * BREATH_HZ * lag_s)),
        "lag_sign": "positive = the EEG envelope follows heart rate",
        "chance_abs_r_mean": num(crate::util::mean(&sur)),
        "chance_abs_r_p95": num(quantile(&sur, 0.95)),
        "p_value": num(Some((1 + ge) as f64 / (1 + sur.len()) as f64)),
        "hr_samples_valid": valid,
        "eeg_gap_filled_fraction": num(Some(gap)),
    })
}

pub fn run(s: Option<&Session>) -> (Value, String) {
    let mut md = String::from("## 3. Session 2 (breath_6bpm): heart, breath and brain-heart measures\n\n");
    let Some(s) = s else {
        md.push_str("Not recorded.\n\n");
        return (json!("not recorded"), md);
    };
    let p = &s.prep;
    let mut j = Map::new();
    let heart_all = frames::of_kind(&s.main.frames, "heart");
    if heart_all.is_empty() {
        md.push_str("The engine produced no heart frames on this recording (no optical stream?).\n\n");
    }
    let blocks: Vec<Block> = BLOCKS.iter().filter_map(|n| p.block(n).cloned()).collect();
    let _ = writeln!(md, "Blocks (session s): {}.\n", blocks.iter().map(|b| format!("{} {}-{}", b.name, fmt(Some(b.t0)), fmt(Some(b.t1)))).collect::<Vec<_>>().join(", "));
    md.push_str("Pacer: the replay sets the engine's pacer to 5 s in, 5 s out during breath_paced (`set_pacer_pattern`), as the protocol does.\n\n");

    // ---- beats and continuity (engine) ----
    md.push_str("### Optical beats and HRV continuity (engine)\n\nBeats = `heart.beats` (each beat once); ectopic rejection = beats with `flagged` (missed, extra or ectopic). Continuity = share of heart frames whose `lf_power` is measured (it needs the 4 Hz resampled interval series to be complete over its window) and whose `rmssd_ms` is measured.\n\n| block | heart frames | source headset_ppg % | beats | flagged % | lf_power measured % | rmssd measured % | hrv_clean_s median |\n|---|---|---|---|---|---|---|---|\n");
    let mut bj = Map::new();
    let mut rows: Vec<(String, Vec<&Value>)> = blocks.iter().map(|b| (b.name.clone(), block_frames(s, b))).collect();
    rows.push(("whole session".into(), heart_all.clone()));
    for (name, fr) in &rows {
        let n = fr.len();
        let pct = |k: usize| if n > 0 { Some(100.0 * k as f64 / n as f64) } else { None };
        let ppg = fr.iter().filter(|f| f.get("source").and_then(Value::as_str) == Some("headset_ppg")).count();
        let beats: Vec<&Value> = fr.iter().flat_map(|f| f.get("beats").and_then(Value::as_array).map(|a| a.iter().collect::<Vec<_>>()).unwrap_or_default()).collect();
        let flagged = beats.iter().filter(|b| b.get("flagged").and_then(Value::as_bool) == Some(true)).count();
        let lf = fr.iter().filter(|f| f.get("lf_power").and_then(measured).is_some()).count();
        let rm = fr.iter().filter(|f| f.get("rmssd_ms").and_then(measured).is_some()).count();
        let hc: Vec<f64> = fr.iter().filter_map(|f| f.get("hrv_clean_s").and_then(Value::as_f64)).collect();
        let fl = if beats.is_empty() { None } else { Some(100.0 * flagged as f64 / beats.len() as f64) };
        let _ = writeln!(md, "| {name} | {n} | {} | {} | {} | {} | {} | {} |", fmt(pct(ppg)), beats.len(), fmt(fl), fmt(pct(lf)), fmt(pct(rm)), fmt(median(&hc)));
        bj.insert(name.clone(), json!({ "heart_frames": n, "source_headset_ppg_pct": num(pct(ppg)), "beats": beats.len(), "flagged_pct": num(fl), "lf_power_measured_pct": num(pct(lf)), "rmssd_measured_pct": num(pct(rm)), "hrv_clean_s_median": num(median(&hc)), "source": "engine heart.beats, heart.lf_power, heart.rmssd_ms, heart.hrv_clean_s" }));
    }
    j.insert("beats_continuity".into(), Value::Object(bj));

    // ---- heart fields by block (engine) ----
    md.push_str("\n### Heart fields by block (engine, medians over heart frames)\n\n| field | ");
    md.push_str(&blocks.iter().map(|b| b.name.clone()).collect::<Vec<_>>().join(" | "));
    md.push_str(" |\n|---|");
    md.push_str(&"---|".repeat(blocks.len()));
    md.push('\n');
    let mut fj = Map::new();
    for field in HEART_FIELDS {
        let mut cells = Vec::new();
        let mut per = Map::new();
        for b in &blocks {
            let fr = block_frames(s, b);
            let v: Vec<f64> = fr.iter().filter_map(|f| get(f, field).and_then(measured)).collect();
            let present = fr.iter().any(|f| get(f, field).is_some());
            let m = median(&v);
            cells.push(if present || fr.is_empty() { fmt(m) } else { "absent".into() });
            per.insert(b.name.clone(), num(m));
        }
        let _ = writeln!(md, "| heart.{field} | {} |", cells.join(" | "));
        fj.insert(field.to_string(), Value::Object(per));
    }
    // Derived: LF/HF and its distance from phi.
    let phi = (1.0 + libm::sqrt(5.0)) / 2.0;
    let mut cells = Vec::new();
    let mut cells2 = Vec::new();
    let mut per = Map::new();
    for b in &blocks {
        let fr = block_frames(s, b);
        let r: Vec<f64> = fr.iter().filter_map(|f| match (f.get("lf_power").and_then(measured), f.get("hf_power").and_then(measured)) {
            (Some(l), Some(h)) if h > 0.0 && l > 0.0 => Some(l / h),
            _ => None,
        }).collect();
        let d: Vec<f64> = r.iter().map(|x| (libm::log(*x) - libm::log(phi)).abs()).collect();
        cells.push(fmt(median(&r)));
        cells2.push(fmt(median(&d)));
        per.insert(b.name.clone(), json!({ "lf_hf": num(median(&r)), "abs_ln_distance_to_phi": num(median(&d)) }));
    }
    let _ = writeln!(md, "| LF/HF (derived from engine lf_power / hf_power) | {} |", cells.join(" | "));
    let _ = writeln!(md, "| abs(ln(LF/HF) - ln phi) (derived) | {} |", cells2.join(" | "));
    fj.insert("lf_hf_derived".into(), Value::Object(per));
    j.insert("heart_fields".into(), Value::Object(fj));

    // ---- coupling (engine) ----
    md.push_str("\n### Brain-heart coupling (engine `heart.coupling`)\n\n");
    let mut keys: BTreeMap<(String, String), ()> = BTreeMap::new();
    for f in &heart_all {
        for c in f.get("coupling").and_then(Value::as_array).into_iter().flatten() {
            keys.insert((c.get("brain").and_then(Value::as_str).unwrap_or("").into(), c.get("measure").and_then(Value::as_str).unwrap_or("").into()), ());
        }
    }
    let mut cj = Map::new();
    if keys.is_empty() {
        md.push_str("No coupling entries in the heart frames.\n");
    } else {
        md.push_str("| brain series | measure | block | value median | chance median | p < 0.05 % | suspect_artifact % |\n|---|---|---|---|---|---|---|\n");
        for (brain, meas) in keys.keys() {
            for b in &blocks {
                let fr = block_frames(s, b);
                let items: Vec<&Value> = fr.iter().flat_map(|f| f.get("coupling").and_then(Value::as_array).map(|a| a.iter().collect::<Vec<_>>()).unwrap_or_default()).filter(|c| c.get("brain").and_then(Value::as_str) == Some(brain) && c.get("measure").and_then(Value::as_str) == Some(meas)).collect();
                let val: Vec<f64> = items.iter().filter_map(|c| c.get("value").and_then(measured)).collect();
                let ch: Vec<f64> = items.iter().filter_map(|c| c.get("chance").and_then(measured)).collect();
                let pv: Vec<f64> = items.iter().filter_map(|c| c.get("p").and_then(measured)).collect();
                let sus = items.iter().filter(|c| c.get("suspect_artifact").and_then(Value::as_bool) == Some(true)).count();
                let psig = if pv.is_empty() { None } else { Some(100.0 * pv.iter().filter(|p| **p < 0.05).count() as f64 / pv.len() as f64) };
                let spct = if items.is_empty() { None } else { Some(100.0 * sus as f64 / items.len() as f64) };
                let _ = writeln!(md, "| {brain} | {meas} | {} | {} | {} | {} | {} |", b.name, fmt(median(&val)), fmt(median(&ch)), fmt(psig), fmt(spct));
                cj.insert(format!("{brain}|{meas}|{}", b.name), json!({ "value_median": num(median(&val)), "chance_median": num(median(&ch)), "p_lt_0_05_pct": num(psig), "suspect_artifact_pct": num(spct), "n": items.len() }));
            }
        }
    }
    j.insert("coupling".into(), json!({ "source": "engine heart.coupling", "entries": cj }));

    // ---- link block (engine, when present) ----
    md.push_str("\n### Brain-heart link measures (engine link frames)\n\n");
    let link_all = frames::link_sources(&s.main.frames);
    let link_block = |b: &Block| -> Vec<&Value> { link_all.iter().copied().filter(|f| frames::t(f) >= b.t0 && frames::t(f) < b.t1).collect() };
    let has_link = link_all.iter().any(|f| f.get("link").is_some());
    let mut lj = Map::new();
    if !has_link {
        let why = frames::absent("link frames");
        let _ = writeln!(md, "{why}: Mayer concentration, LF/HF golden score, ULF direct and envelope, PLV, power factor, coherence, g_IMU, combined index and SST are reported here once it does. The existing equivalents are the coherence, resonance and coupling rows above.\n");
        for (name, _) in LINK_NAMED {
            lj.insert(name.into(), json!({ "why": why }));
        }
    } else {
        md.push_str("| measure | path | ");
        md.push_str(&blocks.iter().map(|b| b.name.clone()).collect::<Vec<_>>().join(" | "));
        md.push_str(" |\n|---|---|");
        md.push_str(&"---|".repeat(blocks.len()));
        md.push('\n');
        // All leaf paths seen.
        let mut paths: Vec<String> = Vec::new();
        for f in &link_all {
            if let Some(l) = f.get("link") {
                let mut lv = Vec::new();
                leaves(l, "link", &mut lv);
                for (pth, _) in lv {
                    if !paths.contains(&pth) {
                        paths.push(pth);
                    }
                }
            }
        }
        paths.sort();
        for (name, toks) in LINK_NAMED {
            let Some(path) = paths.iter().find(|pth| toks.iter().all(|t| pth.to_ascii_lowercase().contains(t))) else {
                let why = frames::absent(&format!("link.{}", toks.join("_")));
                let _ = writeln!(md, "| {name} | {why} | {} |", vec![""; blocks.len()].join(" | "));
                lj.insert(name.into(), json!({ "why": why }));
                continue;
            };
            let mut per = Map::new();
            let mut cells = Vec::new();
            for b in &blocks {
                let v: Vec<f64> = link_block(b).iter().filter_map(|f| get(f, path).and_then(measured)).collect();
                cells.push(fmt(median(&v)));
                per.insert(b.name.clone(), num(median(&v)));
            }
            let _ = writeln!(md, "| {name} | `{path}` | {} |", cells.join(" | "));
            lj.insert(name.into(), json!({ "path": format!("{path}"), "median_by_block": per }));
        }
        // Everything else under link, for completeness.
        let mut all = Map::new();
        for pth in &paths {
            let mut per = Map::new();
            for b in &blocks {
                let v: Vec<f64> = link_block(b).iter().filter_map(|f| get(f, pth).and_then(measured)).collect();
                per.insert(b.name.clone(), num(median(&v)));
            }
            all.insert(pth.clone(), Value::Object(per));
        }
        lj.insert("_all_link_leaves".into(), Value::Object(all));
    }
    j.insert("link".into(), Value::Object(lj));

    // ---- ULF (harness) ----
    md.push_str("\n### ULF EEG power near 0.1 Hz (harness)\n\nMethod: temporal mean (TP9, TP10) raw EEG per block, short gaps filled linearly; Hann periodogram of the whole block; power in 0.08-0.12 Hz and its share of 0.02-0.5 Hz, for the signal directly (the Muse's DC-coupled raw; a dry electrode's drift dominates it) and for the 8-12 Hz and 4-8 Hz amplitude envelopes.\n\n| block | direct uV^2 | direct share | alpha envelope share | theta envelope share |\n|---|---|---|---|---|\n");
    let mut uj = Map::new();
    for b in &blocks {
        let v = ulf_block(p, b);
        if let Some(w) = v.get("why") {
            let _ = writeln!(md, "| {} | {} | | | |", b.name, fmtv(w));
        } else {
            let _ = writeln!(md, "| {} | {} | {} | {} | {} |", b.name, fmtv(&v["direct_uv2"]), fmtv(&v["direct_share"]), fmtv(&v["alpha_envelope_share"]), fmtv(&v["theta_envelope_share"]));
        }
        uj.insert(b.name.clone(), v);
    }
    j.insert("ulf_harness".into(), Value::Object(uj));

    // ---- lag (harness) ----
    md.push_str("\n### Baroreflex-to-cortex lag during breath_paced (harness)\n\n");
    let lag = match p.block("breath_paced") {
        Some(b) => lag_analysis(s, b),
        None => json!({ "why": "no breath_paced block" }),
    };
    if let Some(w) = lag.get("why") {
        let _ = writeln!(md, "Not measurable: {}.\n", fmtv(w));
    } else {
        let _ = writeln!(md, "{}.\n\nPeak r = {} at lag {} s ({} rad at 0.1 Hz; {}). Chance (same search on circular shifts): mean |r| {}, 95th percentile {}; p = {}.\n", lag["method"].as_str().unwrap_or(""), fmtv(&lag["peak_r"]), fmtv(&lag["lag_s"]), fmtv(&lag["lag_rad_at_0_1_hz"]), lag["lag_sign"].as_str().unwrap_or(""), fmtv(&lag["chance_abs_r_mean"]), fmtv(&lag["chance_abs_r_p95"]), fmtv(&lag["p_value"]));
    }
    j.insert("lag_harness".into(), lag);

    // ---- SST ----
    md.push_str("### SST thermal inertia trace\n\n");
    let mut sst_path: Option<String> = None;
    let sst_src = frames::link_sources(&s.main.frames);
    'outer: for f in &sst_src {
        let mut lv = Vec::new();
        leaves(f, "", &mut lv);
        for (pth, _) in lv {
            if pth.to_ascii_lowercase().split('.').any(|seg| seg.contains("sst")) {
                sst_path = Some(pth);
                break 'outer;
            }
        }
    }
    match sst_path {
        None => {
            let why = frames::absent("link SST value");
            let _ = writeln!(md, "{why}.\n");
            j.insert("sst".into(), json!({ "why": why }));
        }
        Some(path) => {
            let pts: Vec<(f64, f64)> = sst_src.iter().filter_map(|f| get(f, &path).and_then(measured).map(|v| (frames::t(f), v))).collect();
            let mut trace = Vec::new();
            let mut next = f64::NEG_INFINITY;
            for (t, v) in &pts {
                if *t >= next {
                    trace.push(json!([num(Some(*t)), num(Some(*v))]));
                    next = t + SST_TRACE_EVERY_S;
                }
            }
            let t: Vec<f64> = pts.iter().map(|x| x.0 / 60.0).collect();
            let v: Vec<f64> = pts.iter().map(|x| x.1).collect();
            let _ = writeln!(md, "`{path}` (engine), every {SST_TRACE_EVERY_S} s: {}. Slope {} per min.\n", trace.iter().map(|x| format!("{}: {}", fmtv(&x[0]), fmtv(&x[1]))).collect::<Vec<_>>().join(", "), fmt(slope(&t, &v)));
            j.insert("sst".into(), json!({ "source": format!("engine {path}"), "trace": trace, "slope_per_min": num(slope(&t, &v)) }));
        }
    }
    (Value::Object(j), md)
}
