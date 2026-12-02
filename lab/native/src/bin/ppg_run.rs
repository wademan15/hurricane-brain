//! ppg-run: a headset pulse recording through the heart engine's own code, compact JSON out.
//!
//! Usage: ppg-run path/to/name MODE [band_hi_hz] [search_s] [level]
//!   name.json        {"rate_hz": 64, "n_ch": 3, "params": {"ppg_band_hi_hz": 5.0, ...}}
//!   name.f32         little-endian float32 pulse samples, interleaved by channel
//!   name.motion.f32  optional; rows of 7 float32: t s, accelerometer x y z (g), gyroscope x y z (deg/s)
//!
//! MODE
//!   engine   `hb_heart::HeartEngine` exactly as the app runs it: `push_motion` and `push_ppg`
//!            (packets of 6 samples), frames from `drain`. Beats, RMSSD and quality are the
//!            frame's own fields.
//!   peak | slope | foot | half | rise
//!            the detector of src/ppg_variant.rs (the engine's detector plus the pulse timing
//!            mode), fed the same packets and the same motion gates, then the engine's own
//!            beat cleaning (`hb_heart::beats::BeatSeries`) and RMSSD (`hb_heart::hrv::time_domain`),
//!            evaluated once a second as the engine's frames are. `peak` must reproduce `engine`.
//!
//! Output: {"beats": [[t, ibi_ms, flagged, contiguous]...], "rmssd": [[t, value or null, reason]...],
//!          "quality": [[t, best quality or null, channel or null]...]}

#[path = "../ppg_variant.rs"]
mod ppg_variant;

use hb_heart::beats::BeatSeries;
use hb_heart::motion::MotionTracker;
use hb_heart::params::{HeartParams, ParamValue};
use hb_heart::{HeartConfig, HeartEngine};
use ppg_variant::{PpgDetector, Timing, TimingMode};
use serde_json::{json, Value};
use std::collections::BTreeMap;

#[derive(serde::Deserialize)]
struct Meta {
    rate_hz: f64,
    n_ch: usize,
    #[serde(default)]
    params: BTreeMap<String, f64>,
}

fn die(msg: String) -> ! {
    eprintln!("{msg}");
    std::process::exit(1)
}

fn read_f32(path: &str) -> Option<Vec<f32>> {
    let bytes = std::fs::read(path).ok()?;
    Some(bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect())
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: ppg-run path/to/name engine|peak|slope|foot|half|rise [band_hi_hz] [search_s] [level]");
        std::process::exit(2);
    }
    let base = &args[1];
    let mode = args[2].as_str();
    let num = |k: usize, d: f64| args.get(k).map(|s| s.parse::<f64>().unwrap_or_else(|_| die(format!("bad number {s}")))).unwrap_or(d);
    let meta: Meta = serde_json::from_str(&std::fs::read_to_string(format!("{base}.json")).unwrap_or_else(|e| die(format!("{base}.json: {e}"))))
        .unwrap_or_else(|e| die(format!("bad {base}.json: {e}")));
    let sig = read_f32(&format!("{base}.f32")).unwrap_or_else(|| die(format!("cannot read {base}.f32")));
    let motion = read_f32(&format!("{base}.motion.f32")).unwrap_or_default();
    let imu: Vec<(f64, [f32; 3], [f32; 3])> = motion.chunks_exact(7).map(|r| (r[0] as f64, [r[1], r[2], r[3]], [r[4], r[5], r[6]])).collect();
    let over: BTreeMap<String, ParamValue> = meta.params.iter().map(|(k, v)| (k.clone(), ParamValue::Num(*v))).collect();
    let cfg = HeartConfig::with_overrides(1, &over).unwrap_or_else(|e| die(format!("params: {e}")));
    let p: HeartParams = cfg.params.clone();
    let fs = meta.rate_hz;
    let nch = meta.n_ch;
    let n = sig.len() / nch;
    let packet = 6usize;

    let mut beats_out: Vec<Value> = Vec::new();
    let mut rmssd_out: Vec<Value> = Vec::new();
    let mut quality_out: Vec<Value> = Vec::new();
    let why = |r: hb_heart::Reason| serde_json::to_value(r).unwrap();

    if mode == "engine" {
        let mut e = HeartEngine::new(cfg);
        let (mut i, mut j) = (0usize, 0usize);
        while i < n {
            let k = packet.min(n - i);
            let t_last = (i + k - 1) as f64 / fs;
            while j < imu.len() && imu[j].0 <= t_last {
                e.push_motion(imu[j].0, imu[j].1, imu[j].2);
                j += 1;
            }
            e.push_ppg(i as f64 / fs, &sig[i * nch..(i + k) * nch], nch);
            for f in e.drain() {
                for b in &f.beats {
                    beats_out.push(json!([b.t, b.ibi_ms, b.flagged, Value::Null]));
                }
                rmssd_out.push(json!([f.t, f.rmssd_ms.v, why(f.rmssd_ms.why)]));
                quality_out.push(json!([f.t, f.ppg_quality.v, f.ppg_channel]));
            }
            i += k;
        }
    } else {
        let tm_mode = match mode {
            "peak" => TimingMode::Peak,
            "slope" => TimingMode::Slope,
            "foot" => TimingMode::Foot,
            "half" => TimingMode::Half,
            "rise" => TimingMode::Rise,
            _ => die(format!("unknown mode {mode}")),
        };
        let mut det = PpgDetector::new();
        det.timing = Timing { mode: tm_mode, band_hi_hz: num(3, 0.0), search_s: num(4, 0.35), level: num(5, 0.5) };
        let mut mt = MotionTracker::new();
        let mut series = BeatSeries::default();
        let mut last_pulse: Option<f64> = None;
        let (mut i, mut j) = (0usize, 0usize);
        let mut next_sec = 1.0f64;
        while i < n {
            let k = packet.min(n - i);
            let t_last = (i + k - 1) as f64 / fs;
            while j < imu.len() && imu[j].0 <= t_last {
                let (t, a, g) = imu[j];
                let _ = mt.close_before(&p, t);
                mt.push(&p, t, [a[0] as f64, a[1] as f64, a[2] as f64], [g[0] as f64, g[1] as f64, g[2] as f64]);
                mt.prune(&p, t);
                j += 1;
            }
            if p.ppg_motion_gate != 0.0 {
                det.gates = mt.gates.iter().copied().collect();
            }
            let pulses = det.push(&p, i as f64 / fs, &sig[i * nch..(i + k) * nch], nch);
            for pl in pulses {
                if let Some(prev) = last_pulse {
                    let b = series.push(&p, pl.t, (pl.t - prev) * 1000.0, pl.contiguous);
                    beats_out.push(json!([b.t, b.ibi_ms, b.flagged, b.contiguous]));
                }
                last_pulse = Some(pl.t);
            }
            while next_sec <= t_last {
                let t = next_sec;
                let td = hb_heart::hrv::time_domain(&p, series.first_t, t, series.window(t - p.hrv_window_s, t));
                rmssd_out.push(json!([t, td.rmssd.v, why(td.rmssd.why)]));
                let best = det.quality.iter().flatten().copied().fold(None::<f64>, |a, q| Some(a.map_or(q, |x| x.max(q))));
                quality_out.push(json!([t, best, det.active_channel()]));
                next_sec += 1.0;
            }
            i += k;
        }
    }
    println!("{}", json!({"beats": beats_out, "rmssd": rmssd_out, "quality": quality_out}));
}
