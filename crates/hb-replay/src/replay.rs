//! Replay of one recording through `hb_wasm::Core`, the session glue the browser runs.
//!
//! Input is rebuilt from the raw packets (`assemble`) and pushed in arrival order. Clocks: EEG
//! session time is `index / 256`. A secondary stream (PPG, motion) is placed on that clock by the
//! offline minimum-latency offsets: `t_session = off_stream + idx / rate - off_eeg`, where each
//! offset is the minimum over the stream's complete frames of `arrival_s - end_index / rate`.
//! Live, the app estimates the same offsets over a sliding window (app/src/device/clock.ts);
//! offline the global minimum over the whole recording is used, which is the better estimate and
//! can differ from what the app had at the time by the latency drift inside the window.

use crate::assemble::{assemble, offset_s, Assembled, StreamSpec};
use crate::jsonl::Recording;
use hb_wasm::Core;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::time::Instant;

/// Fixed seed for every replay (surrogates); recorded in calibration.json.
pub const SEED: u64 = 20261203;

/// Numeric arrays longer than this are replaced by `{"_len": n}` when frames are kept, to bound
/// memory (spectra, wave traces). No analysis here reads them.
pub const SLIM_ARRAY_MAX: usize = 64;

/// Bench tick, s of session time.
pub const TICK_S: f64 = 0.25;

/// A named block on the session clock.
#[derive(Clone, Debug, PartialEq)]
pub struct Block {
    pub name: String,
    pub t0: f64,
    pub t1: f64,
}

/// A cue marker on the session clock.
#[derive(Clone, Debug, PartialEq)]
pub struct Cue {
    pub t: f64,
    pub block: String,
    pub note: String,
}

/// One motion sample on the session clock.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MotionSample {
    pub t: f64,
    pub acc: [f64; 3],
    pub gyro: [f64; 3],
}

/// A recording made ready for replay and for the harness's own analyses.
pub struct Prepared {
    pub rec: Recording,
    pub eeg: Assembled,
    pub ppg: Option<Assembled>,
    pub motion: Option<Assembled>,
    pub off_eeg: f64,
    pub off_ppg: Option<f64>,
    pub off_motion: Option<f64>,
    /// EEG per channel on the session index grid, for the harness's own analyses. Runs of
    /// missing samples no longer than the engine's `gap_repair_max_samples` are filled by linear
    /// interpolation (the engine repairs the same gaps, spec 3); longer gaps stay NaN.
    pub grid: Vec<Vec<f32>>,
    /// Samples filled that way, per channel.
    pub repaired: Vec<usize>,
    pub motion_samples: Vec<MotionSample>,
    pub blocks: Vec<Block>,
    pub cues: Vec<Cue>,
    /// Session time of every `ble` disconnect.
    pub disconnects: Vec<f64>,
    pub duration_s: f64,
    /// Channel names the engine is given for the optical stream (Classic `ir` -> `infrared`, the
    /// app's live name, `CLASSIC_PPG_NAMES` in app/src/device/muse/constants.ts).
    pub ppg_engine_names: Vec<String>,
}

impl Prepared {
    pub fn session_t(&self, host_ms: f64) -> f64 {
        host_ms / 1000.0 - self.off_eeg
    }

    pub fn block(&self, name: &str) -> Option<&Block> {
        self.blocks.iter().find(|b| b.name == name)
    }

    pub fn blocks_named(&self, name: &str) -> Vec<&Block> {
        self.blocks.iter().filter(|b| b.name == name).collect()
    }

    pub fn block_at(&self, t: f64) -> Option<&str> {
        self.blocks.iter().find(|b| t >= b.t0 && t < b.t1).map(|b| b.name.as_str())
    }

    pub fn eeg_rate(&self) -> f64 {
        self.rec.eeg_rate
    }
}

pub fn prepare(rec: Recording) -> Result<Prepared, String> {
    let breaks: Vec<f64> = rec.ble.iter().filter(|b| b.event == "reconnect").map(|b| b.t_ms).collect();
    let nch = rec.eeg_channels.len();
    let athena = rec.family == "athena";
    let eeg_spec = if athena { StreamSpec { n_ch: 1, width: nch, rate: rec.eeg_rate, modulus: 256 } } else { StreamSpec { n_ch: nch, width: 1, rate: rec.eeg_rate, modulus: 65536 } };
    let eeg = assemble(&rec.eeg, &eeg_spec, &breaks);
    let off_eeg = offset_s(&eeg.frames, rec.eeg_rate).ok_or("no complete EEG frame in the recording")?;

    let (ppg, ppg_engine_names) = if !rec.ppg.is_empty() && !rec.ppg_channels.is_empty() {
        let spec = StreamSpec { n_ch: rec.ppg_channels.len(), width: 1, rate: rec.ppg_rate, modulus: 65536 };
        let names = rec.ppg_channels.iter().map(|c| if c == "ir" { "infrared".to_string() } else { c.clone() }).collect();
        (Some(assemble(&rec.ppg, &spec, &breaks)), names)
    } else if !rec.fnirs.is_empty() && !rec.ppg_channels.is_empty() {
        let spec = StreamSpec { n_ch: 1, width: rec.ppg_channels.len(), rate: rec.ppg_rate, modulus: 256 };
        (Some(assemble(&rec.fnirs, &spec, &breaks)), rec.ppg_channels.clone())
    } else {
        (None, Vec::new())
    };
    let ppg = ppg.filter(|a| !a.frames.is_empty());
    let off_ppg = ppg.as_ref().and_then(|a| offset_s(&a.frames, rec.ppg_rate));

    let motion = if !rec.accel.is_empty() && !rec.gyro.is_empty() {
        // Accelerometer and gyroscope packets with the same counter make one frame of 3 samples.
        let mut pk: Vec<crate::jsonl::Packet> = Vec::with_capacity(rec.accel.len() + rec.gyro.len());
        let (mut i, mut j) = (0, 0);
        while i < rec.accel.len() || j < rec.gyro.len() {
            let take_a = j >= rec.gyro.len() || (i < rec.accel.len() && rec.accel[i].t_ms <= rec.gyro[j].t_ms);
            if take_a {
                let mut p = rec.accel[i].clone();
                p.ch = 0;
                pk.push(p);
                i += 1;
            } else {
                let mut p = rec.gyro[j].clone();
                p.ch = 1;
                pk.push(p);
                j += 1;
            }
        }
        let spec = StreamSpec { n_ch: 2, width: 3, rate: rec.imu_rate, modulus: if athena { 256 } else { 65536 } };
        Some(assemble(&pk, &spec, &breaks)).filter(|a| !a.frames.is_empty())
    } else {
        None
    };
    let off_motion = motion.as_ref().and_then(|a| offset_s(&a.frames, rec.imu_rate));

    // EEG grid.
    let len = eeg.frames.iter().map(|f| f.first_index as usize + f.n).max().unwrap_or(0);
    let mut grid = vec![vec![f32::NAN; len]; nch];
    for f in &eeg.frames {
        for i in 0..f.n {
            for (c, g) in grid.iter_mut().enumerate() {
                g[f.first_index as usize + i] = f.data[i * nch + c] as f32;
            }
        }
    }
    let max_run = hb_engine::Params::default().gap_repair_max_samples;
    let repaired: Vec<usize> = grid.iter_mut().map(|g| repair(g, max_run)).collect();
    let mut motion_samples = Vec::new();
    if let (Some(m), Some(om)) = (&motion, off_motion) {
        for f in &m.frames {
            for i in 0..f.n {
                let d = &f.data[i * 6..i * 6 + 6];
                let t = om + (f.first_index + i as u64) as f64 / rec.imu_rate - off_eeg;
                motion_samples.push(MotionSample { t, acc: [d[0], d[1], d[2]], gyro: [d[3], d[4], d[5]] });
            }
        }
    }
    let duration_s = len as f64 / rec.eeg_rate;

    // Blocks: start/end markers when the recording has them, else the header schedule.
    let st = |ms: f64| ms / 1000.0 - off_eeg;
    let mut blocks = Vec::new();
    let mut open: BTreeMap<String, f64> = BTreeMap::new();
    for m in &rec.markers {
        if m.block == "flag" {
            continue;
        }
        match m.phase.as_str() {
            "start" => {
                open.insert(m.block.clone(), st(m.t_ms));
            }
            "end" => {
                if let Some(t0) = open.remove(&m.block) {
                    blocks.push(Block { name: m.block.clone(), t0, t1: st(m.t_ms) });
                }
            }
            _ => {}
        }
    }
    if blocks.is_empty() {
        if let Some(t0) = rec.t0_ms {
            for b in &rec.schedule {
                blocks.push(Block { name: b.block.clone(), t0: st(t0 + b.start_s * 1000.0), t1: st(t0 + b.end_s * 1000.0) });
            }
        }
    }
    blocks.sort_by(|a, b| a.t0.total_cmp(&b.t0));
    let cues = rec.markers.iter().filter(|m| m.phase == "cue").map(|m| Cue { t: st(m.t_ms), block: m.block.clone(), note: m.note.clone().unwrap_or_default() }).collect();
    let disconnects = rec.ble.iter().filter(|b| b.event == "disconnect").map(|b| st(b.t_ms)).collect();
    Ok(Prepared { rec, eeg, ppg, motion, off_eeg, off_ppg, off_motion, grid, repaired, motion_samples, blocks, cues, disconnects, duration_s, ppg_engine_names })
}

/// Fill interior NaN runs of at most `max_run` samples linearly; returns the samples filled.
pub fn repair(g: &mut [f32], max_run: usize) -> usize {
    let mut filled = 0;
    let mut i = 0;
    while i < g.len() {
        if g[i].is_nan() {
            let s = i;
            while i < g.len() && g[i].is_nan() {
                i += 1;
            }
            if s > 0 && i < g.len() && i - s <= max_run {
                let (a, b) = (g[s - 1], g[i]);
                let n = (i - s + 1) as f32;
                for (k, v) in g[s..i].iter_mut().enumerate() {
                    *v = a + (b - a) * (k + 1) as f32 / n;
                }
                filled += i - s;
            }
        } else {
            i += 1;
        }
    }
    filled
}

/// Engine configuration (`EngineConfig` in app/src/engine/frames.ts) for a recording.
pub fn config(p: &Prepared, params: &Map<String, Value>) -> Value {
    let rec = &p.rec;
    let bits = if rec.family == "athena" { 14 } else { 12 };
    let ppg = if p.ppg.is_some() { json!({ "channels": p.ppg_engine_names, "rate_hz": rec.ppg_rate }) } else { Value::Null };
    let motion = if p.motion.is_some() { json!({ "rate_hz": rec.imu_rate }) } else { Value::Null };
    json!({
        "streams": {
            "eeg": { "channels": rec.eeg_channels, "rate_hz": rec.eeg_rate, "bits": bits, "model": rec.device_model },
            "ppg": ppg,
            "motion": motion,
            "chest_strap": null,
        },
        "params": Value::Object(params.clone()),
        "seed": SEED,
        "mains_hz": rec.mains_hz,
    })
}

/// The parameter name in a "unknown parameter X" error from `Core::new`, if it is one.
pub fn unknown_param(err: &str) -> Option<String> {
    for pat in ["unknown heart parameter ", "unknown parameter "] {
        if let Some(i) = err.find(pat) {
            let rest = &err[i + pat.len()..];
            let name: String = rest.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '.').collect();
            if !name.is_empty() {
                return Some(name);
            }
        }
    }
    None
}

/// Build a Core, dropping (and reporting) overrides the engine does not know. Any other error
/// is returned.
pub fn core_with_fallback(p: &Prepared, params: &Map<String, Value>) -> Result<(Core, Vec<String>), String> {
    let mut params = params.clone();
    let mut unknown = Vec::new();
    loop {
        match Core::new(&config(p, &params).to_string()) {
            Ok(c) => return Ok((c, unknown)),
            Err(e) => match unknown_param(&e) {
                Some(name) if params.contains_key(&name) => {
                    params.remove(&name);
                    unknown.push(name);
                }
                _ => return Err(e),
            },
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct ReplayOut {
    /// Every frame except wave frames, slimmed, in drain order.
    pub frames: Vec<Value>,
    pub wave_frames: usize,
    pub unknown_params: Vec<String>,
    pub version: String,
    pub params: Value,
    /// Wall-clock ms spent in the engine per session tick (only when timed).
    pub tick_ms: Vec<f64>,
    pub total_ms: f64,
}

/// Replace long numeric arrays by their length.
pub fn slim(v: &mut Value) {
    match v {
        Value::Array(a) => {
            if a.len() > SLIM_ARRAY_MAX && a.iter().all(Value::is_number) {
                *v = json!({ "_len": a.len() });
            } else {
                a.iter_mut().for_each(slim);
            }
        }
        Value::Object(m) => m.values_mut().for_each(slim),
        _ => {}
    }
}

enum Ev {
    Eeg(usize),
    Ppg(usize),
    Motion(usize),
    Marker(usize),
    PacerOn,
    PacerOff,
}

#[derive(Clone, Debug, Default)]
pub struct ReplayOpts {
    /// Measure wall-clock time per tick.
    pub timed: bool,
    /// Only push input whose session time is below this (benchmarks on a prefix).
    pub until_s: Option<f64>,
    /// Keep long arrays (spectra) in the frames instead of replacing them by their length.
    pub keep_arrays: bool,
}

/// Replay the recording through a fresh Core.
pub fn replay(p: &Prepared, params: &Map<String, Value>, opts: &ReplayOpts) -> Result<ReplayOut, String> {
    let (mut core, unknown) = core_with_fallback(p, params)?;
    let rec = &p.rec;
    let nch = rec.eeg_channels.len();
    // Arrival-ordered events (host ms, at the arrival that lets each frame be emitted); stable on ties: EEG, PPG, motion, markers.
    let mut evs: Vec<(f64, u8, Ev)> = Vec::new();
    for (i, f) in p.eeg.frames.iter().enumerate() {
        evs.push((f.emit_ms, 0, Ev::Eeg(i)));
    }
    if let Some(a) = &p.ppg {
        for (i, f) in a.frames.iter().enumerate() {
            evs.push((f.emit_ms, 1, Ev::Ppg(i)));
        }
    }
    if let Some(a) = &p.motion {
        for (i, f) in a.frames.iter().enumerate() {
            evs.push((f.emit_ms, 2, Ev::Motion(i)));
        }
    }
    for (i, m) in rec.markers.iter().enumerate() {
        if (m.phase == "start" || m.phase == "end") && m.block != "flag" {
            evs.push((m.t_ms, 3, Ev::Marker(i)));
        }
    }
    // The breath_6bpm protocol paces 5 s in, 5 s out during breath_paced.
    if rec.protocol == "breath_6bpm" {
        for b in p.blocks_named("breath_paced") {
            evs.push(((b.t0 + p.off_eeg) * 1000.0, 4, Ev::PacerOn));
            evs.push(((b.t1 + p.off_eeg) * 1000.0, 4, Ev::PacerOff));
        }
    }
    evs.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));

    let mut out = ReplayOut { unknown_params: unknown, version: core.version(), ..Default::default() };
    out.params = serde_json::from_str(&core.params_json()).map_err(|e| e.to_string())?;
    let ntick = (p.duration_s / TICK_S) as usize + 2;
    if opts.timed {
        out.tick_ms = vec![0.0; ntick];
    }
    let mut buf: Vec<f32> = Vec::new();
    let t_start = Instant::now();
    for (t_ms, _, ev) in &evs {
        let ts = t_ms / 1000.0 - p.off_eeg;
        if opts.until_s.is_some_and(|u| ts >= u) {
            break;
        }
        let clock = if opts.timed { Some(Instant::now()) } else { None };
        match ev {
            Ev::Eeg(i) => {
                let f = &p.eeg.frames[*i];
                buf.clear();
                buf.extend(f.data[..f.n * nch].iter().map(|v| *v as f32));
                core.push_eeg(f.first_index, &buf);
            }
            Ev::Ppg(i) => {
                let (a, off) = (p.ppg.as_ref().expect("ppg"), p.off_ppg.expect("off"));
                let f = &a.frames[*i];
                let t = off + f.first_index as f64 / rec.ppg_rate - p.off_eeg;
                buf.clear();
                buf.extend(f.data.iter().map(|v| *v as f32));
                core.push_ppg(t, &buf);
            }
            Ev::Motion(i) => {
                let (a, off) = (p.motion.as_ref().expect("motion"), p.off_motion.expect("off"));
                let f = &a.frames[*i];
                for s in 0..f.n {
                    let d: Vec<f32> = f.data[s * 6..s * 6 + 6].iter().map(|v| *v as f32).collect();
                    let t = off + (f.first_index + s as u64) as f64 / rec.imu_rate - p.off_eeg;
                    core.push_motion(t, &d[0..3], &d[3..6]);
                }
            }
            Ev::Marker(i) => {
                let m = &rec.markers[*i];
                let ty = if m.phase == "start" { "block_start" } else { "block_end" };
                let mk = json!({ "t": ts, "type": ty, "label": m.block });
                core.push_marker(&mk.to_string())?;
            }
            Ev::PacerOn => core.set_pacer_pattern(5.0, 0.0, 5.0, 0.0),
            Ev::PacerOff => core.set_pacer_pattern(f64::NAN, 0.0, 0.0, 0.0),
        }
        if core.pending() > 0 {
            let s = core.drain_json();
            if let Some(c) = clock {
                let k = ((ts.max(0.0) / TICK_S) as usize).min(ntick - 1);
                out.tick_ms[k] += c.elapsed().as_secs_f64() * 1000.0;
            }
            let arr: Value = serde_json::from_str(&s).map_err(|e| format!("engine frames: {e}"))?;
            if let Value::Array(a) = arr {
                for mut fr in a {
                    if fr.get("kind").and_then(Value::as_str) == Some("wave") {
                        out.wave_frames += 1;
                        continue;
                    }
                    if !opts.keep_arrays {
                        slim(&mut fr);
                    }
                    // Brain-heart link frames (kind "link", their own frame kind) are also offered
                    // under kind "heart_link" as `{t, link: <frame>}`, the shape the link sections
                    // read, so a `link` block inside heart frames and a separate link frame both work.
                    if fr.get("kind").and_then(Value::as_str) == Some("link") {
                        let t = fr.get("t").cloned().unwrap_or(Value::Null);
                        out.frames.push(json!({ "kind": "heart_link", "t": t, "link": fr.clone() }));
                    }
                    out.frames.push(fr);
                }
            }
        } else if let Some(c) = clock {
            let k = ((ts.max(0.0) / TICK_S) as usize).min(ntick - 1);
            out.tick_ms[k] += c.elapsed().as_secs_f64() * 1000.0;
        }
    }
    out.total_ms = t_start.elapsed().as_secs_f64() * 1000.0;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_unknown_parameter_names() {
        assert_eq!(unknown_param("EEG engine: unknown parameter cascade_sigma_phi").as_deref(), Some("cascade_sigma_phi"));
        assert_eq!(unknown_param("unknown heart parameter heart.link_x").as_deref(), Some("heart.link_x"));
        assert_eq!(unknown_param("parameter tolerance expects a number"), None);
    }

    #[test]
    fn repairs_short_gaps_only() {
        let mut g = vec![0.0, f32::NAN, f32::NAN, 3.0, f32::NAN, f32::NAN, f32::NAN, f32::NAN, 8.0, f32::NAN];
        assert_eq!(repair(&mut g, 3), 2);
        assert_eq!(&g[0..4], &[0.0, 1.0, 2.0, 3.0]);
        assert!(g[4].is_nan() && g[9].is_nan());
    }

    #[test]
    fn slim_replaces_long_numeric_arrays() {
        let mut v = json!({ "a": (0..100).collect::<Vec<i32>>(), "b": [1, 2], "c": [{ "d": (0..70).collect::<Vec<i32>>() }] });
        slim(&mut v);
        assert_eq!(v["a"], json!({ "_len": 100 }));
        assert_eq!(v["b"], json!([1, 2]));
        assert_eq!(v["c"][0]["d"], json!({ "_len": 70 }));
    }
}
