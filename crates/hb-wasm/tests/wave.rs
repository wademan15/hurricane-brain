//! The display trace through the session glue: wave frames carry the EEG trace from the EEG
//! engine and the pulse trace from the heart engine, over the same stretch of time.

use hb_wasm::Core;
use serde_json::Value;

fn eeg(n: usize, first: usize) -> Vec<f32> {
    let mut out = Vec::with_capacity(n * 4);
    for i in first..first + n {
        let t = i as f64 / 256.0;
        for c in 0..4u64 {
            let mut x = (i as u64).wrapping_mul(6364136223846793005).wrapping_add(c * 1442695040888963407);
            x ^= x >> 33;
            let noise = (x % 2000) as f64 / 100.0 - 10.0;
            out.push((noise + 8.0 * (std::f64::consts::TAU * 10.0 * t).sin()) as f32);
        }
    }
    out
}

/// A pulse at 1.25 Hz on channel 1 of 3 (the others noise-free constants), 64 Hz.
fn ppg(first: usize, n: usize) -> Vec<f32> {
    let mut out = Vec::with_capacity(n * 3);
    for i in first..first + n {
        let t = i as f64 / 64.0;
        let ph = (t * 1.25).fract();
        let pulse = (-(ph - 0.2) * (ph - 0.2) / (2.0 * 0.06 * 0.06)).exp();
        out.push(1000.0);
        out.push((2000.0 + 50.0 * pulse) as f32);
        out.push(1500.0);
    }
    out
}

fn run(with_ppg: bool, secs: usize) -> Vec<Value> {
    let ppg_desc = if with_ppg { r#"{"channels":["a","b","c"],"rate_hz":64}"# } else { "null" };
    let cfg = format!(r#"{{"streams":{{"eeg":{{"channels":["TP9","AF7","AF8","TP10"],"rate_hz":256,"bits":12,"model":"test"}},"ppg":{ppg_desc},"motion":null,"chest_strap":null}},"seed":7}}"#);
    let mut core = Core::new(&cfg).unwrap();
    let mut out = Vec::new();
    // 12 EEG samples and 3 pulse samples per packet, the pulse packet first.
    for k in 0..(secs * 256 / 12) {
        if with_ppg {
            core.push_ppg((k * 3) as f64 / 64.0, &ppg(k * 3, 3));
        }
        core.push_eeg((k * 12) as u64, &eeg(12, k * 12));
        let v: Value = serde_json::from_str(&core.drain_json()).unwrap();
        out.extend(v.as_array().unwrap().iter().cloned());
    }
    out
}

#[test]
fn wave_frames_carry_the_pulse_when_there_is_one() {
    let all = run(true, 40);
    let wave: Vec<&Value> = all.iter().filter(|f| f["kind"] == "wave").collect();
    assert!(wave.len() > 8 * 36, "{}", wave.len());
    // Before a pulse channel passes quality the pulse is empty; afterwards 8 samples a frame.
    assert_eq!(wave[0]["pulse"].as_array().unwrap().len(), 0);
    let late: Vec<&&Value> = wave.iter().filter(|f| f["t"].as_f64().unwrap() > 20.0).collect();
    let mut trace: Vec<(f64, f64)> = Vec::new();
    for f in &late {
        let p = f["pulse"].as_array().unwrap();
        assert_eq!(p.len(), 8, "at {}", f["t"]);
        assert_eq!(f["channels"].as_array().unwrap().len(), 4);
        assert_eq!(f["channels"][0]["uv"].as_array().unwrap().len(), 16);
        assert!(f.get("produced_t").is_none());
        let t = f["t"].as_f64().unwrap();
        for (j, v) in p.iter().enumerate() {
            trace.push((t - (7 - j) as f64 / 64.0, v.as_f64().unwrap()));
        }
    }
    // The trace is the planted pulse: it repeats every 0.8 s, and its maxima sit at the
    // planted peaks (0.2 of each cycle) within the causal band-pass's delay.
    let amp = trace.iter().map(|v| v.1).fold(0.0, f64::max);
    assert!(amp > 10.0 && amp < 50.0, "{amp}");
    let mut offs = Vec::new();
    for w in trace.windows(3) {
        if w[1].1 > w[0].1 && w[1].1 >= w[2].1 && w[1].1 > 0.6 * amp {
            let ph = (w[1].0 * 1.25).fract();
            offs.push(((ph - 0.2 + 0.5).rem_euclid(1.0) - 0.5) / 1.25);
        }
    }
    let mean = offs.iter().sum::<f64>() / offs.len() as f64;
    println!("pulse trace: {} peaks, amplitude {amp:.1} (planted 50, band-passed), peaks {:.0} ms after the planted ones", offs.len(), mean * 1000.0);
    assert!(offs.len() >= 20 && offs.iter().all(|o| (o - mean).abs() < 0.02), "{offs:?}");
    assert!(mean > -0.02 && mean < 0.08, "{mean}");
    // Deterministic bytes.
    assert_eq!(serde_json::to_string(&all).unwrap(), serde_json::to_string(&run(true, 40)).unwrap());
}

#[test]
fn wave_frames_have_no_pulse_without_a_pulse_stream() {
    let all = run(false, 15);
    let wave: Vec<&Value> = all.iter().filter(|f| f["kind"] == "wave").collect();
    assert!(wave.len() > 80);
    assert!(wave.iter().all(|f| f["pulse"].as_array().unwrap().is_empty()));
    // Production order: slow, fast and heart frames never go back in time.
    for k in ["slow", "fast", "wave"] {
        let ts: Vec<f64> = all.iter().filter(|f| f["kind"] == k).map(|f| f["t"].as_f64().unwrap()).collect();
        assert!(ts.windows(2).all(|w| w[0] <= w[1]), "{k} not in order");
    }
}
