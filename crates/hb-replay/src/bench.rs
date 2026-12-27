//! Section 5: compute budget. Wall-clock time of the engine (push, drain and serialization in
//! `Core`) per 0.25 s tick of session time, native build. Separable costs are measured by
//! difference: the same prefix replayed with one feature's work turned down. Not deterministic;
//! kept out of every other output.

use crate::replay::{replay, ReplayOpts, TICK_S};
use crate::util::{fmt, mean, num, quantile};
use crate::Session;
use serde_json::{json, Map, Value};
use std::fmt::Write;

pub const PREFIX_FULL_S: f64 = 120.0;
pub const PREFIX_QUICK_S: f64 = 60.0;
pub const FLAG_MS: f64 = 25.0;

struct Run {
    total_ms: f64,
    ticks: Vec<f64>,
    unknown: Vec<String>,
}

fn timed(s: &Session, params: &[(&str, Value)], prefix: f64) -> Result<Run, String> {
    let mut m = Map::new();
    for (k, v) in params {
        m.insert(k.to_string(), v.clone());
    }
    let out = replay(&s.prep, &m, &ReplayOpts { timed: true, until_s: Some(prefix), ..Default::default() })?;
    let n = ((prefix / TICK_S) as usize).min(out.tick_ms.len());
    let ticks: Vec<f64> = out.tick_ms[..n].to_vec();
    Ok(Run { total_ms: ticks.iter().sum(), ticks, unknown: out.unknown_params })
}

pub fn run(ss: &[Option<&Session>; 3], quick: bool) -> (Value, String) {
    let mut md = String::from("## 5. Compute budget benchmark\n\n");
    let Some(s) = ss.iter().flatten().next() else {
        md.push_str("No session.\n\n");
        return (json!("no session"), md);
    };
    let prefix = (if quick { PREFIX_QUICK_S } else { PREFIX_FULL_S }).min(s.prep.duration_s);
    let _ = writeln!(md, "Recording `{}`, first {} s of session time ({} ticks of {TICK_S} s). Native desktop build, one thread, wall clock; includes `drain` and JSON serialization. A phone running the WebAssembly build is typically 3 to 10 times slower (an estimate, not measured here). Costs marked \"by difference\" are the base run minus a run with that work turned down, over the same prefix; single runs, so differences under about 0.2 ms/tick are noise.\n", s.file, fmt(Some(prefix)), (prefix / TICK_S) as usize);
    let base = match timed(s, &[], prefix) {
        Ok(r) => r,
        Err(e) => {
            let _ = writeln!(md, "Base replay failed: {e}\n");
            return (json!({ "error": e }), md);
        }
    };
    let nt = base.ticks.len().max(1) as f64;
    let mut j = Map::new();
    let bm = mean(&base.ticks);
    let bp = quantile(&base.ticks, 0.99);
    let flag = |v: Option<f64>| if v.is_some_and(|x| x > FLAG_MS) { " **over 25 ms**" } else { "" };
    md.push_str("| cost | mean ms/tick | p99 ms/tick | how |\n|---|---|---|---|\n");
    let _ = writeln!(md, "| core DSP, whole Core | {}{} | {}{} | base replay, all defaults |", fmt(bm), flag(bm), fmt(bp), flag(bp));
    j.insert("core_total".into(), json!({ "mean_ms_per_tick": num(bm), "p99_ms_per_tick": num(bp), "ticks": base.ticks.len() }));
    type Variant<'a> = (&'a str, &'a str, Vec<(&'a str, Value)>, f64);
    let variants: [Variant; 5] = [
        ("chance surrogates (200, engine `surrogates`)", "surrogates", vec![("surrogates", json!(20))], 200.0 / 180.0),
        ("200 cascade surrogates (`cascade_surrogates`)", "cascade_surrogates", vec![("cascade_surrogates", json!(0))], 1.0),
        ("50 PAC surrogates (`depth_pac_surrogates`)", "depth_pac_surrogates", vec![("depth_pac_surrogates", json!(0))], 1.0),
        ("PAC surrogates, cascade path (`cascade_pac_surrogates`)", "cascade_pac_surrogates", vec![("cascade_pac_surrogates", json!(0))], 1.0),
        ("depth frames: LZ, MSE, Higuchi, DFA, Tort PAC, wPLI (`depth_enabled`)", "depth_enabled", vec![("depth_enabled", json!(false))], 1.0),
    ];
    for (label, key, params, scale) in variants {
        match timed(s, &params, prefix) {
            Ok(r) if r.unknown.iter().any(|u| params.iter().any(|(p, _)| p == u)) => {
                let _ = writeln!(md, "| {label} | not in engine yet (parameter {}) | | |", r.unknown.join(", "));
                j.insert(key.into(), json!({ "why": format!("not in engine yet (parameter {})", r.unknown.join(", ")) }));
            }
            Ok(r) => {
                let d = (base.total_ms - r.total_ms) / nt * scale;
                let how = if scale != 1.0 { format!("by difference: default 200 minus 20 (the engine's minimum), scaled by {}", fmt(Some(scale))) } else { format!("by difference: {} = {}", params[0].0, params[0].1) };
                let shown = if d.abs() < 0.2 { format!("{} (below the noise of single runs)", fmt(Some(d))) } else { fmt(Some(d)) };
                let _ = writeln!(md, "| {label} | {shown}{} | | {how} |", flag(Some(d)));
                j.insert(key.into(), json!({ "mean_ms_per_tick": num(Some(d)), "method": how }));
            }
            Err(e) => {
                let _ = writeln!(md, "| {label} | engine rejected the variant: {e} | | |");
                j.insert(key.into(), json!({ "why": e }));
            }
        }
    }
    md.push_str("\nComplexity alone (LZ, SampEn, Higuchi, DFA) is not separable through parameters: it is inside the depth-frame row, together with Tort PAC (its surrogate share is the PAC surrogate row) and the alpha wPLI.\n\n");
    j.insert("prefix_s".into(), num(Some(prefix)));
    j.insert("recording".into(), json!(s.file));
    j.insert("flag_ms".into(), json!(FLAG_MS));
    j.insert("note".into(), json!("native desktop wall clock; phone wasm typically 3-10x slower (estimate)"));
    (Value::Object(j), md)
}
