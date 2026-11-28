//! Optics on synthetic optical signals: planted haemoglobin changes, ambient light, motion bursts,
//! blood oxygen at known ratios, Mayer waves, neurovascular coupling. Deterministic (seeded).

use hb_heart::dsp::Rng;
use hb_heart::optics::{mbll_forward, parse_channel, Optics};
use hb_heart::{HeartConfig, HeartEngine, HeartFrame, HeartParams, Reason};
use std::f64::consts::PI;

const FS: f64 = 64.0;
const A16: [&str; 16] = [
    "LO_NIR", "RO_NIR", "LO_IR", "RO_IR", "LI_NIR", "RI_NIR", "LI_IR", "RI_IR", "LO_RED", "RO_RED", "LO_AMB", "RO_AMB", "LI_RED", "RI_RED", "LI_AMB", "RI_AMB",
];

struct Gen<'a> {
    hbo: &'a dyn Fn(f64) -> f64,
    hbr: &'a dyn Fn(f64) -> f64,
    /// Multiplicative intensity factor (motion).
    gain: &'a dyn Fn(f64) -> f64,
    ambient: &'a dyn Fn(f64) -> f64,
    /// Infrared pulse amplitude as a fraction of DC; red pulse = ratio x that.
    ir_pulse: f64,
    ratio: f64,
    noise: f64,
}

fn pulse(t: f64) -> f64 {
    // 66 bpm, systolic gaussian; intensity dips at the pulse.
    let period = 60.0 / 66.0;
    let ph = t.rem_euclid(period);
    (-(ph - 0.2) * (ph - 0.2) / (2.0 * 0.06 * 0.06)).exp()
}

fn generate(names: &[&str], dur: f64, g: &Gen, seed: u64) -> Vec<f32> {
    let p = HeartParams::default();
    let mut rng = Rng::new(seed);
    let n = (dur * FS) as usize;
    let mut out = Vec::with_capacity(n * names.len());
    let parsed: Vec<_> = names.iter().map(|s| parse_channel(s).expect("known name")).collect();
    for i in 0..n {
        let t = i as f64 / FS;
        let (o, r, gain, amb, pl) = ((g.hbo)(t), (g.hbr)(t), (g.gain)(t), (g.ambient)(t), pulse(t));
        for &(site, wl) in &parsed {
            let v = match wl {
                None => amb,
                Some(w) => {
                    let i0 = [50000.0, 60000.0, 40000.0][w];
                    let outer = site == 0 || site == 3;
                    let dod = if site < 4 { mbll_forward(&p, outer, w, o, r) } else { 0.0 };
                    let pf = match w {
                        2 => g.ir_pulse * g.ratio,
                        1 => g.ir_pulse,
                        _ => g.ir_pulse * 0.9,
                    };
                    i0 * (-dod).exp() * (1.0 - pf * pl) * gain * (1.0 + g.noise * rng.normal()) + amb
                }
            };
            out.push(v as f32);
        }
    }
    out
}

fn run(names: &[&str], data: &[f32], params: HeartParams, setup: impl FnOnce(&mut HeartEngine), chunk: usize) -> Vec<HeartFrame> {
    let mut e = HeartEngine::new(HeartConfig { seed: 3, params });
    e.set_optics_channels(names);
    setup(&mut e);
    let nch = names.len();
    let n = data.len() / nch;
    let mut frames = Vec::new();
    let mut i = 0;
    while i < n {
        let k = chunk.min(n - i);
        e.push_ppg(i as f64 / FS, &data[i * nch..(i + k) * nch], nch);
        frames.extend(e.drain());
        i += k;
    }
    frames
}

fn optics_at(frames: &[HeartFrame], t: f64) -> &Optics {
    frames.iter().rev().find(|f| f.t <= t).and_then(|f| f.optics.as_ref()).expect("optics frame")
}

fn smooth_step(t: f64, t0: f64, t1: f64) -> f64 {
    if t <= t0 {
        0.0
    } else if t >= t1 {
        1.0
    } else {
        let x = (t - t0) / (t1 - t0);
        0.5 - 0.5 * (PI * x).cos()
    }
}

/// Effort blocks 90-120 and 150-180 s: HbO +1.0, HbR -0.3 micromolar; small Mayer-like wobble.
fn effort_hbo(t: f64) -> f64 {
    0.05 * (2.0 * PI * 0.1 * t).sin() + (smooth_step(t, 90.0, 95.0) - smooth_step(t, 120.0, 125.0) + smooth_step(t, 150.0, 155.0) - smooth_step(t, 180.0, 185.0))
}
fn effort_hbr(t: f64) -> f64 {
    -0.3 * (smooth_step(t, 90.0, 95.0) - smooth_step(t, 120.0, 125.0) + smooth_step(t, 150.0, 155.0) - smooth_step(t, 180.0, 185.0))
}

fn check_null_contract(frames: &[HeartFrame]) {
    for f in frames {
        let Some(o) = &f.optics else { continue };
        let mut ms = vec![o.hbo_um, o.hbr_um, o.asymmetry_um, o.focus.level, o.focus.z, o.focus.score, o.spo2.pct, o.spo2.ratio, o.mayer_share, o.mayer_hz];
        for s in &o.sites {
            ms.extend([s.hbo_um, s.hbr_um, s.hbt_um]);
        }
        for s in [o.left, o.right] {
            ms.extend([s.hbo_um, s.hbr_um, s.hbt_um, s.hbo_deep_um]);
        }
        for m in ms {
            match m.v {
                None => assert!(m.why != Reason::Ok, "null with ok at {}", f.t),
                Some(v) => assert!(m.why == Reason::Ok && v.is_finite(), "value with {:?} at {}", m.why, f.t),
            }
        }
    }
}

#[test]
fn planted_hbo_rise_with_ambient_light_focus_boosts_and_recovery() {
    let amb = |t: f64| 3000.0 + 2000.0 * (2.0 * PI * 0.03 * t).sin();
    let g = Gen { hbo: &effort_hbo, hbr: &effort_hbr, gain: &|_| 1.0, ambient: &amb, ir_pulse: 0.004, ratio: 0.6, noise: 2e-4 };
    let data = generate(&A16, 215.0, &g, 1);
    let frames = run(&A16, &data, HeartParams::default(), |e| e.mark_baseline(0.0, 60.0), 4);
    check_null_contract(&frames);

    let o = optics_at(&frames, 30.0);
    assert_eq!(o.layout, "athena16");
    assert!(o.ambient_subtracted);
    assert_eq!(o.baseline.state, "collecting");
    assert_eq!(o.hbo_um.why, Reason::WarmingUp);
    assert_eq!(o.sites.len(), 4);

    let o = optics_at(&frames, 80.0);
    assert_eq!(o.baseline.state, "set");
    assert!(o.hbo_um.v.unwrap().abs() < 0.15, "rest hbo {:?}", o.hbo_um);
    assert!(!o.focus.active);

    let o = optics_at(&frames, 115.0);
    for s in &o.sites {
        let (ho, hr) = (s.hbo_um.v.unwrap(), s.hbr_um.v.unwrap());
        assert!((ho - 1.0).abs() < 0.12, "{} hbo {ho}", s.site);
        assert!((hr + 0.3).abs() < 0.08, "{} hbr {hr}", s.site);
    }
    assert!(o.asymmetry_um.v.unwrap().abs() < 0.05);
    assert!(o.focus.active, "focused during effort");
    assert!(o.focus.level.v.unwrap() > 90.0);
    assert_eq!(o.focus.boosts, 1);

    let o = optics_at(&frames, 145.0);
    assert!(!o.focus.active, "out of focus after effort");
    let o = optics_at(&frames, 175.0);
    assert!(o.focus.active);
    assert_eq!(o.focus.boosts, 2);
    assert_eq!(o.focus.recoveries, 1, "re-entry within the recovery window");
    let events: Vec<_> = frames.iter().filter_map(|f| f.optics.as_ref()).flat_map(|o| o.focus.events.clone()).collect();
    assert_eq!(events.iter().filter(|e| e.kind == "boost").count(), 2);
    assert_eq!(events.iter().filter(|e| e.kind == "recovery").count(), 1);
    let score = optics_at(&frames, 214.0).focus.score.v.unwrap();
    assert!(score > 55.0 && score < 95.0, "score {score}");

    // Without ambient subtraction the planted change is wrong (the ambient drift is read as haemoglobin).
    let p = HeartParams { optics_ambient_subtract: 0.0, ..Default::default() };
    let frames2 = run(&A16, &data, p, |e| e.mark_baseline(0.0, 60.0), 4);
    let o = optics_at(&frames2, 115.0);
    assert!(!o.ambient_subtracted);
    let err = o.sites.iter().map(|s| (s.hbo_um.v.unwrap_or(9.0) - 1.0).abs()).fold(0.0, f64::max);
    assert!(err > 0.2, "ambient matters: err {err}");
}

#[test]
fn motion_bursts_are_gated_and_rejoined() {
    // A burst at 100-103 s: intensity jumps 15% and settles 6% off (sensor shifted).
    let gain = |t: f64| if (100.0..103.0).contains(&t) { 1.15 + 0.05 * (2.0 * PI * 2.0 * t).sin() } else if t >= 103.0 { 1.06 } else { 1.0 };
    let g = Gen { hbo: &effort_hbo, hbr: &effort_hbr, gain: &gain, ambient: &|_| 1000.0, ir_pulse: 0.004, ratio: 0.6, noise: 2e-4 };
    let data = generate(&A16, 125.0, &g, 2);
    let frames = run(&A16, &data, HeartParams::default(), |e| e.mark_baseline(0.0, 60.0), 4);
    check_null_contract(&frames);
    let o = optics_at(&frames, 101.5);
    assert!(o.motion);
    assert_eq!(o.hbo_um.why, Reason::Artifact);
    assert_eq!(o.spo2.pct.why, Reason::Artifact);
    // After the hold the series continues; the 6% offset is not read as haemoglobin.
    let o = optics_at(&frames, 115.0);
    assert!(!o.motion);
    let v = o.hbo_um.v.unwrap();
    assert!((v - 1.0).abs() < 0.2, "rejoined hbo {v}");

    // External motion flag (movement sensor / EEG artifact) gates as well.
    let g = Gen { hbo: &effort_hbo, hbr: &effort_hbr, gain: &|_| 1.0, ambient: &|_| 1000.0, ir_pulse: 0.004, ratio: 0.6, noise: 2e-4 };
    let data = generate(&A16, 90.0, &g, 3);
    let mut e = HeartEngine::new(HeartConfig { seed: 3, ..Default::default() });
    e.set_optics_channels(&A16);
    e.mark_baseline(0.0, 60.0);
    let nch = 16;
    let mut frames = Vec::new();
    for i in (0..data.len() / nch).step_by(4) {
        let t = i as f64 / FS;
        if (t - 75.0).abs() < 1e-9 {
            e.set_optics_motion(t, true);
        }
        if (t - 78.0).abs() < 1e-9 {
            e.set_optics_motion(t, false);
        }
        e.push_ppg(t, &data[i * nch..(i + 4) * nch], nch);
        frames.extend(e.drain());
    }
    assert_eq!(optics_at(&frames, 77.0).hbo_um.why, Reason::Artifact);
    assert!(optics_at(&frames, 70.0).hbo_um.is_ok());
    assert!(optics_at(&frames, 85.0).hbo_um.is_ok(), "released after hold");
}

fn spo2_run(names: &[&str], ratio: f64, ir_pulse: f64) -> Vec<HeartFrame> {
    let g = Gen { hbo: &|_| 0.0, hbr: &|_| 0.0, gain: &|_| 1.0, ambient: &|_| 500.0, ir_pulse, ratio, noise: 1e-4 };
    let data = generate(names, 20.0, &g, 4);
    run(names, &data, HeartParams::default(), |_| {}, 6)
}

#[test]
fn spo2_at_known_ratios_classic_and_athena() {
    let classic = ["ambient", "infrared", "red"];
    for (ratio, expect) in [(0.52, 97.0), (0.8, 90.0), (0.6, 95.0)] {
        let frames = spo2_run(&classic, ratio, 0.01);
        check_null_contract(&frames);
        let o = optics_at(&frames, 19.5);
        assert_eq!(o.layout, "classic");
        assert!(o.sites.is_empty());
        assert_eq!(o.hbo_um.why, Reason::NotAvailable);
        let s = &o.spo2;
        let r = s.ratio.v.unwrap();
        assert!((r - ratio).abs() < 0.02, "ratio {r} vs {ratio}");
        let v = s.pct.v.unwrap();
        assert!((v - expect).abs() < 0.6, "spo2 {v} vs {expect}");
        assert!(s.quality.v.unwrap() > 0.95);
        assert_eq!(s.site.as_deref(), Some("C"));
    }
    // Too little perfusion: null, never a guess.
    let frames = spo2_run(&classic, 0.52, 0.0001);
    let s = &optics_at(&frames, 19.5).spo2;
    assert_eq!(s.pct.v, None);
    assert!(s.perfusion_pct.v.unwrap() < 0.05);
    // Athena 16 channels: red and infrared at every site.
    let frames = spo2_run(&A16, 0.52, 0.01);
    let s = &optics_at(&frames, 19.5).spo2;
    assert!((s.pct.v.unwrap() - 97.0).abs() < 0.6);
    // Athena 8 channels: no red, so no estimate.
    let frames = spo2_run(&A16[..8], 0.52, 0.01);
    let o = optics_at(&frames, 19.5);
    assert_eq!(o.layout, "athena8");
    assert_eq!(o.spo2.pct.why, Reason::NotAvailable);
    assert!(!o.ambient_subtracted);
}

#[test]
fn athena4_inner_sites_only_and_auto_baseline() {
    let g = Gen { hbo: &effort_hbo, hbr: &effort_hbr, gain: &|_| 1.0, ambient: &|_| 0.0, ir_pulse: 0.004, ratio: 0.6, noise: 2e-4 };
    let names = &A16[4..8];
    let data = generate(names, 118.0, &g, 5);
    let frames = run(names, &data, HeartParams::default(), |_| {}, 3);
    let o = optics_at(&frames, 117.0);
    assert_eq!(o.layout, "athena4");
    assert_eq!(o.baseline.source.as_deref(), Some("auto"));
    let sites: Vec<&str> = o.sites.iter().map(|s| s.site.as_str()).collect();
    assert_eq!(sites, ["LI", "RI"]);
    assert_eq!(o.left.hbo_deep_um.why, Reason::NotAvailable);
    assert!((o.hbo_um.v.unwrap() - 1.0).abs() < 0.12);
}

#[test]
fn no_wavelength_names_means_no_optics_and_determinism() {
    let g = Gen { hbo: &effort_hbo, hbr: &effort_hbr, gain: &|_| 1.0, ambient: &|_| 0.0, ir_pulse: 0.004, ratio: 0.6, noise: 2e-4 };
    let names = &A16[4..8];
    let data = generate(names, 20.0, &g, 6);
    let mut e = HeartEngine::new(HeartConfig { seed: 3, ..Default::default() });
    e.push_ppg(0.0, &data, 4);
    let f = e.drain();
    assert!(f.iter().all(|f| f.optics.is_none()));
    let v = serde_json::to_value(f.last().unwrap()).unwrap();
    assert!(v.get("optics").is_none(), "key absent when there are no optics");

    let a = serde_json::to_string(&run(names, &data, HeartParams::default(), |_| {}, 3)).unwrap();
    let b = serde_json::to_string(&run(names, &data, HeartParams::default(), |_| {}, 3)).unwrap();
    assert_eq!(a, b);
    assert!(a.contains("\"optics\""));
}

#[test]
fn mayer_wave_share_and_peak() {
    let wave = |t: f64| 0.4 * (2.0 * PI * 0.1 * t).sin();
    let g = Gen { hbo: &wave, hbr: &|t| -0.1 * (2.0 * PI * 0.1 * t).sin(), gain: &|_| 1.0, ambient: &|_| 0.0, ir_pulse: 0.004, ratio: 0.6, noise: 5e-4 };
    let names = &A16[4..8];
    let data = generate(names, 190.0, &g, 7);
    let frames = run(names, &data, HeartParams::default(), |_| {}, 3);
    let o = optics_at(&frames, 189.0);
    let share = o.mayer_share.v.unwrap();
    assert!(share > 0.6, "share {share}");
    let hz = o.mayer_hz.v.unwrap();
    assert!((hz - 0.1).abs() < 0.01, "hz {hz}");

    let g = Gen { hbo: &|_| 0.0, hbr: &|_| 0.0, gain: &|_| 1.0, ambient: &|_| 0.0, ir_pulse: 0.004, ratio: 0.6, noise: 5e-4 };
    let data = generate(names, 190.0, &g, 8);
    let frames = run(names, &data, HeartParams::default(), |_| {}, 3);
    let o = optics_at(&frames, 189.0);
    assert!(o.mayer_share.v.unwrap() < 0.4, "noise share {:?}", o.mayer_share);
}

#[test]
fn neurovascular_coupling_against_surrogates() {
    // Alpha (slow wandering) leads HbO by 5 s with negative sign.
    let alpha = |t: f64| (2.0 * PI * 0.05 * t).sin() + 0.6 * (2.0 * PI * 0.13 * t + 1.0).sin() + 0.4 * (2.0 * PI * 0.083 * t + 2.0).sin();
    let hbo = move |t: f64| -0.3 * alpha(t - 5.0);
    let g = Gen { hbo: &hbo, hbr: &|_| 0.0, gain: &|_| 1.0, ambient: &|_| 0.0, ir_pulse: 0.004, ratio: 0.6, noise: 3e-4 };
    let names = &A16[4..8];
    let dur = 330.0;
    let data = generate(names, dur, &g, 9);
    let mut e = HeartEngine::new(HeartConfig { seed: 3, ..Default::default() });
    e.set_optics_channels(names);
    e.mark_baseline(0.0, 20.0);
    let nch = 4;
    let mut frames = Vec::new();
    let mut next_brain = 0.0;
    for i in (0..data.len() / nch).step_by(4) {
        let t = i as f64 / FS;
        while next_brain <= t {
            e.push_brain(next_brain, "alpha", Some(alpha(next_brain)));
            next_brain += 0.25;
        }
        e.push_ppg(t, &data[i * nch..(i + 4) * nch], nch);
        frames.extend(e.drain());
    }
    let o = optics_at(&frames, dur - 1.0);
    let c = o.nvc.iter().find(|c| c.measure == "correlation").unwrap();
    assert!(c.value.v.unwrap() < -0.8, "r {:?}", c.value);
    assert!(c.p.v.unwrap() < 0.05, "p {:?}", c.p);
}
