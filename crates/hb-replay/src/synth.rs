//! Deterministic synthetic `.muse.jsonl` recordings (Muse 2, Classic protocol) for the three
//! calibration protocols. Test fixtures only: the content is planted, so a harness result on it
//! says whether the harness finds what was planted, never anything about a brain.
//!
//! Planted content:
//! - EEG: 1/f background (exponent about 1.5) on every channel, a 60 Hz mains line, an alpha
//!   rhythm near 10 Hz (wandering by about 0.2 Hz) that is three times larger at the temporal
//!   pair in `eyes_closed` and `baseline` of breath_6bpm, and two weaker rhythms at 10/phi and
//!   10*phi Hz in eyes_closed (a golden chain to find).
//! - breath_6bpm: heart rate 62 bpm modulated by 6 bpm (0.1 Hz) with 6 bpm amplitude during
//!   `breath_paced`, by about 0.25 Hz natural breathing elsewhere; the optical pulse at 64 Hz.
//! - artifacts_math: blinks (300 uV half-sine, 0.3 s, frontal, at every `blink` cue), jaw clench
//!   (broadband 30-110 Hz bursts on all channels during `clench` cues), head sway (0.25 Hz,
//!   40 deg/s gyroscope and tilt during `sway` cues), mental math (added frontal 20-30 Hz rhythm, a resonator at 25 Hz),
//!   sensor pops (600 uV exponential steps on one channel at `lift` and `reseat`).
//! - Transport: 16-bit counters starting near the wrap, 0.3 % of packets dropped (with the
//!   recorder's `packet_gap` records), arrival latency 25 ms plus exponential jitter (mean 6 ms),
//!   delivered in order; one disconnect of 1.5 s with counters restarting in artifacts_math.

use hb_engine::prng::Rng;
use serde_json::{json, Value};

const PHI: f64 = 1.618_033_988_749_895;
const FS: f64 = 256.0;
const PPG_FS: f64 = 64.0;
const IMU_FS: f64 = 52.0;
const CH: [&str; 4] = ["TP9", "AF7", "AF8", "TP10"];

pub fn schedule(protocol: &str) -> Vec<(&'static str, f64, f64)> {
    match protocol {
        "eyes_closed" => vec![("baseline", 0.0, 120.0), ("eyes_closed", 120.0, 600.0)],
        "breath_6bpm" => vec![("baseline", 0.0, 120.0), ("breath_paced", 120.0, 480.0), ("recovery", 480.0, 600.0)],
        "artifacts_math" => vec![
            ("baseline", 0.0, 60.0),
            ("blinks", 60.0, 120.0),
            ("recovery", 120.0, 150.0),
            ("jaw_clench", 150.0, 210.0),
            ("recovery", 210.0, 240.0),
            ("head_sway", 240.0, 300.0),
            ("recovery", 300.0, 330.0),
            ("mental_math", 330.0, 510.0),
            ("sensor_pop", 510.0, 600.0),
        ],
        _ => vec![],
    }
}

struct Lines {
    recs: Vec<(f64, u64, Value)>,
    order: u64,
}

impl Lines {
    fn push(&mut self, t_ms: f64, v: Value) {
        self.recs.push((t_ms, self.order, v));
        self.order += 1;
    }
}

fn q_us(t_ms: f64) -> f64 {
    libm::round(t_ms * 1000.0) / 1000.0
}

/// Quantize microvolts to the 12-bit Classic scale, exactly as the recorder decodes it.
fn q12(uv: f64) -> f64 {
    let raw = (libm::round(uv / 0.488_281_25) + 2048.0).clamp(0.0, 4095.0);
    0.488_281_25 * (raw - 2048.0)
}

/// Gaussian noise with a power spectrum proportional to 1/f^exponent above 1 Hz (flat below),
/// unit standard deviation, by spectral shaping of white noise.
fn colored(n: usize, exponent: f64, r: &mut Rng) -> Vec<f64> {
    use hb_engine::dsp::fft::{next_pow2, Fft, C};
    let nn = next_pow2(n.max(2));
    let mut a = vec![C::default(); nn];
    for k in 1..nn / 2 {
        let f = (k as f64 * FS / nn as f64).max(1.0);
        let g = libm::pow(f, -exponent / 2.0);
        let v = C::new(r.normal() * g, r.normal() * g);
        a[k] = v;
        a[nn - k] = v.conj();
    }
    Fft::new(nn).inverse(&mut a);
    let x: Vec<f64> = a.iter().take(n).map(|c| c.re).collect();
    let sd = libm::sqrt(x.iter().map(|v| v * v).sum::<f64>() / n as f64).max(1e-300);
    x.into_iter().map(|v| v / sd).collect()
}

/// Write a synthetic recording of `protocol`, the schedule scaled to `duration_s`.
pub fn generate(protocol: &str, duration_s: f64, seed: u64) -> String {
    let full = schedule(protocol);
    let scale = duration_s / full.last().map_or(duration_s, |b| b.2);
    let sched: Vec<(&str, f64, f64)> = full.iter().map(|(b, a, e)| (*b, a * scale, e * scale)).collect();
    let block_at = |t: f64| sched.iter().find(|(_, a, e)| t >= *a && t < *e).map(|b| b.0).unwrap_or("");
    let mut r = Rng::new(seed);
    let mut lines = Lines { recs: Vec::new(), order: 0 };
    let t0 = 5.0; // first data line, ms

    // Cues: every block with cues gets them on a fixed rhythm.
    let mut cues: Vec<(f64, &str, &str)> = Vec::new();
    for (b, a, e) in &sched {
        let (notes, every): (&[&str], f64) = match *b {
            "blinks" => (&["blink"], 3.0),
            "jaw_clench" => (&["clench", "relax"], 2.0),
            "head_sway" => (&["sway", "relax"], 4.0),
            "sensor_pop" => (&["lift", "reseat"], 3.0),
            "breath_paced" => (&["inhale", "exhale"], 5.0),
            _ => (&[], 0.0),
        };
        if every > 0.0 {
            let mut t = a + 1.0;
            let mut i = 0;
            while t < e - 0.5 {
                cues.push((t, b, notes[i % notes.len()]));
                t += every;
                i += 1;
            }
        }
    }
    let cue_active = |t: f64, note: &str, len: f64| cues.iter().any(|(c, _, n)| *n == note && t >= *c && t < c + len);

    // ---- EEG samples -----------------------------------------------------------------------
    let n = (duration_s * FS) as usize;
    let bg: Vec<Vec<f64>> = (0..4).map(|_| colored(n, 1.5, &mut r)).collect();
    let mut eeg = vec![vec![0.0f64; n]; 4];
    let mut alpha_phase = 0.0;
    let mut alpha_f = 10.0;
    let (mut th_phase, mut be_phase) = (0.0, 0.0);
    let mut emg_lp = [0.0f64; 4];
    let mut beta_st = [[0.0f64; 2]; 2];
    let mut pop = [0.0f64; 4];
    for i in 0..n {
        let t = i as f64 / FS;
        let blk = block_at(t);
        alpha_f += 0.002 * (10.0 - alpha_f) + 0.004 * r.normal();
        alpha_phase += 2.0 * std::f64::consts::PI * alpha_f / FS;
        th_phase += 2.0 * std::f64::consts::PI * (alpha_f / PHI) / FS;
        be_phase += 2.0 * std::f64::consts::PI * (alpha_f * PHI) / FS;
        let closed = blk == "eyes_closed" || (protocol == "breath_6bpm");
        let a_amp = if closed { 12.0 } else { 4.0 };
        let golden = blk == "eyes_closed";
        let jaw = cue_active(t, "clench", 1.6);
        let math = blk == "mental_math";
        for c in 0..4 {
            let temporal = c == 0 || c == 3;
            let mut x = 10.0 * bg[c][i] + 1.0 * r.normal();
            x += 3.0 * libm::sin(2.0 * std::f64::consts::PI * 60.0 * t + c as f64);
            x += (if temporal { a_amp } else { a_amp * 0.4 }) * libm::sin(alpha_phase + 0.3 * c as f64);
            if golden {
                x += 3.5 * libm::sin(th_phase) + 2.5 * libm::sin(be_phase + 0.5);
            }
            if jaw {
                // White noise minus its low-passed self: broadband above about 30 Hz.
                let w = r.normal() * 40.0;
                emg_lp[c] = 0.5 * emg_lp[c] + 0.5 * w;
                x += w - emg_lp[c];
            }
            if math && !temporal {
                // Band-limited 20-30 Hz noise: a resonator at 25 Hz.
                let k = c - 1;
                let rr: f64 = 0.93;
                let w0 = 2.0 * std::f64::consts::PI * 25.0 / FS;
                let y = 2.0 * rr * libm::cos(w0) * beta_st[k][0] - rr * rr * beta_st[k][1] + 0.5 * r.normal();
                beta_st[k][1] = beta_st[k][0];
                beta_st[k][0] = y;
                x += y;
            }
            pop[c] *= 0.995;
            x += pop[c];
            eeg[c][i] = x;
        }
        // Sensor pops: a step on one channel at each lift/reseat cue.
        for (ct, _, note) in &cues {
            if (*note == "lift" || *note == "reseat") && (t - ct).abs() < 0.5 / FS {
                let ch = if *note == "lift" { 1 } else { 3 };
                pop[ch] += if *note == "lift" { 600.0 } else { -600.0 };
            }
        }
    }
    // Blinks: half-sine 0.3 s on the frontal pair at each blink cue (+0.2 s reaction).
    for (ct, _, note) in &cues {
        if *note == "blink" {
            let s0 = ((ct + 0.2) * FS) as usize;
            let len = (0.3 * FS) as usize;
            for j in 0..len {
                if s0 + j < n {
                    let v = 300.0 * libm::sin(std::f64::consts::PI * j as f64 / len as f64);
                    eeg[1][s0 + j] += v;
                    eeg[2][s0 + j] += 0.9 * v;
                }
            }
        }
    }

    // ---- transport ---------------------------------------------------------------------------
    let disconnect = if protocol == "artifacts_math" { Some((duration_s * 0.42, 1.5)) } else { None };
    let in_disc = |t: f64| disconnect.is_some_and(|(a, l)| t >= a && t < a + l);
    let latency = |r: &mut Rng| 25.0 + 6.0 * -libm::log(1.0 - r.f64() * 0.999_999);
    let mut seq_base: u32 = 65_500;
    let mut seg_start = 0usize; // packet index where counters restarted
    let mut last_arrival = 0.0f64;
    let npk = n / 12;
    let mut dropped = 0u64;
    let mut written = 0u64;
    for k in 0..npk {
        let t_end = (k * 12 + 12) as f64 / FS;
        if in_disc(t_end) {
            continue;
        }
        if let Some((a, l)) = disconnect {
            if seg_start == 0 && t_end >= a + l {
                seg_start = k;
                seq_base = 0;
                lines.push(q_us(t0 + a * 1000.0 + 10.0), json!({"type":"ble","event":"disconnect","detail":"synthetic"}));
                lines.push(q_us(t0 + (a + l) * 1000.0 - 5.0), json!({"type":"ble","event":"reconnect","detail":"Muse-SYN0 classic p50"}));
            }
        }
        let seq = ((seq_base as usize + k - seg_start) % 65536) as u32;
        let arrival = (t0 + t_end * 1000.0 + latency(&mut r)).max(last_arrival);
        last_arrival = arrival;
        for (c, name) in CH.iter().enumerate() {
            if r.f64() < 0.003 {
                dropped += 1;
                lines.push(q_us(arrival + 47.0), json!({"type":"ble","event":"packet_gap","stream":"eeg","ch":name,"detail":"synthetic drop","missing":1}));
                continue;
            }
            let s: Vec<f64> = (0..12).map(|j| q12(eeg[c][k * 12 + j])).collect();
            lines.push(q_us(arrival + c as f64 * 0.01), json!({"type":"eeg","seq":seq,"ch":name,"samples":s}));
            written += 1;
        }
    }

    // ---- PPG ---------------------------------------------------------------------------------
    let np = (duration_s * PPG_FS) as usize;
    let mut phase = 0.0;
    let mut ppg = vec![0.0f64; np];
    for (i, p) in ppg.iter_mut().enumerate() {
        let t = i as f64 / PPG_FS;
        let hr = if block_at(t) == "breath_paced" { 62.0 + 6.0 * libm::sin(2.0 * std::f64::consts::PI * 0.1 * t) } else { 62.0 + 2.0 * libm::sin(2.0 * std::f64::consts::PI * 0.25 * t) };
        phase += hr / 60.0 / PPG_FS;
        let ph = phase - libm::floor(phase);
        // Systolic upstroke then a slower decay: an asymmetric pulse.
        *p = if ph < 0.15 { libm::sin(std::f64::consts::PI / 2.0 * ph / 0.15) } else { libm::exp(-(ph - 0.15) * 4.0) };
    }
    let mut seq_p: u32 = 65_530;
    let mut last_p = 0.0f64;
    for k in 0..np / 6 {
        let t_end = (k * 6 + 6) as f64 / PPG_FS;
        if in_disc(t_end) {
            continue;
        }
        if let Some((a, l)) = disconnect {
            if t_end >= a + l && seq_p > 60000 && k > 0 && ((k - 1) * 6 + 6) as f64 / PPG_FS < a + l {
                seq_p = 0;
            }
        }
        let arrival = (t0 + t_end * 1000.0 + latency(&mut r)).max(last_p);
        last_p = arrival;
        for (c, name) in ["ambient", "ir", "red"].iter().enumerate() {
            let s: Vec<f64> = (0..6)
                .map(|j| {
                    let v = ppg[k * 6 + j];
                    let x = match c {
                        0 => 12_000.0 + 40.0 * r.normal(),
                        1 => 210_000.0 - 2500.0 * v + 30.0 * r.normal(),
                        _ => 150_000.0 - 1200.0 * v + 30.0 * r.normal(),
                    };
                    libm::round(x)
                })
                .collect();
            lines.push(q_us(arrival + 2.0 + c as f64 * 0.01), json!({"type":"ppg","seq":seq_p,"ch":name,"samples":s}));
        }
        seq_p = (seq_p + 1) % 65536;
    }

    // ---- IMU ---------------------------------------------------------------------------------
    let ni = (duration_s * IMU_FS) as usize;
    let mut seq_i: u32 = 65_520;
    let mut last_i = 0.0f64;
    let mut restarted = false;
    for k in 0..ni / 3 {
        let t_end = (k * 3 + 3) as f64 / IMU_FS;
        if in_disc(t_end) {
            continue;
        }
        if let Some((a, l)) = disconnect {
            if !restarted && t_end >= a + l {
                seq_i = 0;
                restarted = true;
            }
        }
        let arrival = (t0 + t_end * 1000.0 + latency(&mut r)).max(last_i);
        last_i = arrival;
        let mut acc = Vec::new();
        let mut gyr = Vec::new();
        for j in 0..3 {
            let t = (k * 3 + j) as f64 / IMU_FS;
            let sway = cue_active(t, "sway", 3.0);
            let g = if sway { 40.0 * libm::sin(2.0 * std::f64::consts::PI * 0.25 * t) } else { 0.0 };
            let tilt = if sway { 0.2 * libm::cos(2.0 * std::f64::consts::PI * 0.25 * t) } else { 0.0 };
            let breath = 0.002 * libm::sin(2.0 * std::f64::consts::PI * 0.2 * t);
            acc.push(json!([q4(tilt + 0.001 * r.normal()), q4(0.0 + 0.001 * r.normal()), q4(1.0 + breath + 0.001 * r.normal())]));
            gyr.push(json!([q4(g + 0.4 * r.normal()), q4(0.3 * r.normal()), q4(0.3 * r.normal())]));
        }
        lines.push(q_us(arrival + 1.0), json!({"type":"accel","seq":seq_i,"samples":acc}));
        lines.push(q_us(arrival + 1.0), json!({"type":"gyro","seq":seq_i,"samples":gyr}));
        seq_i = (seq_i + 1) % 65536;
    }

    // ---- derived contact, telemetry, markers --------------------------------------------------
    let mut sec = 1.0;
    while sec <= duration_s {
        let i1 = (sec * FS) as usize;
        let mut vals = serde_json::Map::new();
        let mut sds = serde_json::Map::new();
        for (c, name) in CH.iter().enumerate() {
            let w = &eeg[c][i1.saturating_sub(256)..i1.min(n)];
            let m = w.iter().sum::<f64>() / w.len() as f64;
            let sd = libm::sqrt(w.iter().map(|x| (x - m) * (x - m)).sum::<f64>() / w.len() as f64);
            let rail = w.iter().any(|x| x.abs() >= 980.0);
            let v = if rail || sd <= 1.0 || sd > 100.0 { 4 } else if sd > 50.0 { 2 } else { 1 };
            vals.insert(name.to_string(), json!(v));
            sds.insert(name.to_string(), json!(libm::round(sd * 10.0) / 10.0));
        }
        lines.push(q_us(t0 + sec * 1000.0 + 30.0), json!({"type":"hsi","derived":true,"values":vals,"sd_uv":sds,"battery_pct":84}));
        if (sec as u64).is_multiple_of(10) {
            lines.push(q_us(t0 + sec * 1000.0 + 31.0), json!({"type":"telemetry","seq":(sec as u64) / 10,"battery_pct":84.0,"fuel_gauge_mv":3920.0,"temperature_raw":1240}));
        }
        sec += 1.0;
    }
    for (b, a, e) in &sched {
        lines.push(q_us(t0 + a * 1000.0), json!({"type":"marker","block":b,"phase":"start"}));
        lines.push(q_us(t0 + e * 1000.0 - 0.001), json!({"type":"marker","block":b,"phase":"end"}));
    }
    for (t, b, note) in &cues {
        lines.push(q_us(t0 + t * 1000.0), json!({"type":"marker","block":b,"phase":"cue","note":note}));
    }

    lines.recs.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
    let sched_json: Vec<Value> = sched.iter().map(|(b, a, e)| json!({"block": b, "start_s": a, "end_s": e})).collect();
    let header = json!({
        "type":"header","schema_version":1,"t_ms":0.0,
        "session_id": format!("synthetic_{protocol}_{seed}"),"protocol":protocol,"started_utc":"2026-12-03T15:00:00.000Z",
        "device_model":"muse_2","device_name":"Muse-SYN0","firmware":"synthetic","hardware":"synthetic","protocol_family":"classic",
        "preset":"p50","eeg_fs_hz":256,"ppg_fs_hz":64,"imu_fs_hz":52,"mains_hz":60,"eeg_units":"uV",
        "raw_unfiltered":true,"simulated":true,
        "eeg_channels":CH,"ppg_channels":["ambient","ir","red"],
        "hsi":{"derived":true,"method":"sd_1s","good_max_sd_uv":50,"ok_max_sd_uv":100,"flat_sd_uv":1,"rail_uv":980},
        "schedule": sched_json,
        "app_version":"hb-replay-synth"
    });
    let mut out = String::new();
    out.push_str(&header.to_string());
    out.push('\n');
    let mut last = 0.0;
    for (t, _, mut v) in lines.recs {
        v.as_object_mut().expect("object").insert("t_ms".into(), json!(t));
        // Put "type" and "t_ms" first is not required; serde_json sorts keys.
        out.push_str(&v.to_string());
        out.push('\n');
        last = t;
    }
    out.push_str(&json!({"type":"footer","t_ms":q_us(last + 1.0),"packets_written":written,"dropped_seq_count":dropped,"ended":"complete"}).to_string());
    out.push('\n');
    out
}

fn q4(x: f64) -> f64 {
    libm::round(x * 10_000.0) / 10_000.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deterministic_and_parseable() {
        let a = generate("artifacts_math", 12.0, 7);
        let b = generate("artifacts_math", 12.0, 7);
        assert_eq!(a, b);
        let r = crate::jsonl::parse(&a).unwrap();
        assert_eq!(r.protocol, "artifacts_math");
        assert_eq!(r.schedule.last().unwrap().end_s, 12.0);
        assert!(r.ble.iter().any(|x| x.event == "reconnect"));
        assert!(!r.eeg.is_empty() && !r.ppg.is_empty() && !r.gyro.is_empty());
    }
}
