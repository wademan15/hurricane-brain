//! Headset features A on synthetic signals: pulse motion rejection, pulse quality, body stillness
//! zones and events, breathing from movement, fusion and harmony, head position, heart rate zones,
//! the automatic pulse-artifact flag, determinism and the JSON shape.

mod common;

use common::*;
use hb_heart::dsp::Rng;
use hb_heart::{
    BodyZone, BreathSource, EventKind, HarmonyBand, HeartConfig, HeartEngine, HeartFrame, HeartParams, HrZoneKind, PacerSegment,
    ParamValue, PositionLabel, Reason,
};
use std::collections::BTreeMap;
use std::f64::consts::PI;

const IMU_HZ: f64 = 52.0;

/// Movement scenario: what the head does at time t.
#[derive(Clone)]
struct Scene {
    gravity: [f64; 3],
    /// (start, end, gyro amplitude dps, acc amplitude g) bursts of movement.
    bursts: Vec<(f64, f64, f64, f64)>,
    sway_hz: f64,
    sway_mg: f64,
    noise_mg: f64,
    seed: u64,
}

impl Scene {
    fn still(seed: u64) -> Self {
        Scene { gravity: [0.0, 0.0, 1.0], bursts: vec![], sway_hz: 0.0, sway_mg: 0.0, noise_mg: 0.4, seed }
    }
}

/// IMU samples (t, acc g, gyro dps) at 52 Hz over [t0, t1).
fn imu(sc: &Scene, t0: f64, t1: f64) -> Vec<(f64, [f32; 3], [f32; 3])> {
    let mut rng = Rng::new(sc.seed ^ 0x1111);
    let mut out = Vec::new();
    let mut k = (t0 * IMU_HZ).ceil() as i64;
    loop {
        let t = k as f64 / IMU_HZ;
        if t >= t1 {
            break;
        }
        k += 1;
        let mut a = sc.gravity;
        let sw = sc.sway_mg / 1000.0 * (2.0 * PI * sc.sway_hz * t).sin();
        // Breathing sway mostly on the forward axis, a little vertical.
        a[0] += sw;
        a[2] += 0.4 * sw;
        let mut g = [0.0f64; 3];
        for k in 0..3 {
            a[k] += sc.noise_mg / 1000.0 * rng.normal();
            g[k] = 0.3 * rng.normal();
        }
        for &(s, e, gd, ag) in &sc.bursts {
            if t >= s && t < e {
                let ph = 2.0 * PI * 1.1 * (t - s);
                g[0] += gd * ph.sin();
                g[1] += 0.5 * gd * (1.3 * ph).cos();
                a[0] += ag * ph.cos();
                a[1] += 0.5 * ag * (0.7 * ph).sin();
            }
        }
        out.push((t, [a[0] as f32, a[1] as f32, a[2] as f32], [g[0] as f32, g[1] as f32, g[2] as f32]));
    }
    out
}

fn eng(seed: u64, over: &[(&str, f64)]) -> HeartEngine {
    let mut m = BTreeMap::new();
    for (k, v) in over {
        m.insert(k.to_string(), ParamValue::Num(*v));
    }
    HeartEngine::new(HeartConfig::with_overrides(seed, &m).unwrap())
}

fn run_motion(e: &mut HeartEngine, sc: &Scene, t1: f64) -> Vec<HeartFrame> {
    for (t, a, g) in imu(sc, 0.0, t1) {
        e.push_motion(t, a, g);
    }
    e.drain()
}

fn at(frames: &[HeartFrame], t: f64) -> &HeartFrame {
    frames.iter().rev().find(|f| f.t <= t).expect("frame")
}

// ---------------------------------------------------------------------------
// A.1 / A.2: pulse with motion bursts
// ---------------------------------------------------------------------------

fn pulse_peaks(dur: f64) -> Vec<f64> {
    let mut peaks = Vec::new();
    let mut t = 0.5;
    while t < dur {
        let hr = 70.0 + 5.0 * (2.0 * PI * 0.15 * t).sin();
        t += 60.0 / hr;
        peaks.push(t);
    }
    peaks
}

/// PPG with a large motion artifact inside the bursts, delivered interleaved with the IMU by time.
fn run_ppg_with_motion(gate: bool, seed: u64) -> (Vec<HeartFrame>, Vec<f64>, Vec<(f64, f64)>) {
    let dur = 120.0;
    let fs = 64.0;
    let bursts = vec![(40.0, 46.0, 80.0, 0.2), (80.0, 84.0, 60.0, 0.15)];
    let peaks = pulse_peaks(dur);
    let mut sig = ppg_signal(seed, &peaks, dur, fs);
    let n = sig.len() / 3;
    let mut rng = Rng::new(seed ^ 0x77);
    for i in 0..n {
        let t = i as f64 / fs;
        for &(s, e, _, _) in &bursts {
            if t >= s && t < e {
                let art = 4.0 * (2.0 * PI * 1.7 * t).sin() + 2.0 * (2.0 * PI * 2.9 * t + 0.5).sin() + 1.0 * rng.normal();
                for c in 0..3 {
                    sig[i * 3 + c] += art as f32;
                }
            }
        }
    }
    let sc = Scene { bursts: bursts.iter().map(|&(s, e, g, a)| (s, e, g, a)).collect(), ..Scene::still(seed) };
    let imu_s = imu(&sc, 0.0, dur);
    let mut e = eng(seed, &[("ppg_motion_gate", if gate { 1.0 } else { 0.0 })]);
    let mut j = 0;
    let mut i = 0;
    while i < n {
        let k = 12.min(n - i);
        let tc = i as f64 / fs;
        let t_last = (i + k - 1) as f64 / fs;
        while j < imu_s.len() && imu_s[j].0 <= t_last {
            let (t, a, g) = imu_s[j];
            e.push_motion(t, a, g);
            j += 1;
        }
        e.push_ppg(tc, &sig[i * 3..(i + k) * 3], 3);
        i += k;
    }
    (e.drain(), peaks, bursts.iter().map(|b| (b.0, b.1)).collect())
}

#[test]
fn ppg_motion_bursts_are_rejected() {
    let (frames, peaks, bursts) = run_ppg_with_motion(true, 5);
    let beats: Vec<_> = frames.iter().flat_map(|f| f.beats.iter().copied()).collect();
    assert!(beats.len() > 100, "{} beats", beats.len());
    for b in &beats {
        for &(s, e) in &bursts {
            assert!(!(b.t > s - 0.1 && b.t < e + 0.1), "beat at {:.2} inside burst {s}-{e}", b.t);
        }
        // Every detected beat is a true pulse.
        let err = peaks.iter().map(|p| (p - b.t).abs()).fold(f64::INFINITY, f64::min);
        assert!(err < 0.03, "beat at {:.3} is {err:.3} s from any true pulse", b.t);
    }
    // No beat interval spans a burst unflagged: the first beat after a burst has a short ibi only
    // if it is contiguous, so intervals > 2 s never appear unflagged.
    assert!(beats.iter().all(|b| b.ibi_ms < 2000.0 || b.flagged));
    // Pulse quality: null with reason artifact inside bursts, a value elsewhere after warm-up.
    let f = at(&frames, 43.0);
    assert!(f.motion.gated, "motion gate at 43 s");
    assert_eq!(f.ppg_quality.why, Reason::Artifact);
    let f = at(&frames, 30.0);
    assert!(!f.motion.gated);
    assert!(f.ppg_quality.v.unwrap() > 0.45, "quality {:?}", f.ppg_quality);
    assert_eq!(f.ppg_channel, Some(2));
    assert!(at(&frames, 119.0).motion.gated_s_60 >= 4.0);

    // Without the gate the artifact produces false or flagged beats inside the bursts.
    let (frames0, peaks0, _) = run_ppg_with_motion(false, 5);
    let bad = frames0
        .iter()
        .flat_map(|f| f.beats.iter())
        .filter(|b| b.flagged || peaks0.iter().map(|p| (p - b.t).abs()).fold(f64::INFINITY, f64::min) > 0.03)
        .count();
    let bad_gated = beats.iter().filter(|b| b.flagged).count();
    println!("ppg motion: gated {} beats ({} flagged); ungated bad beats {}", beats.len(), bad_gated, bad);
    assert!(bad > bad_gated, "ungated {bad} vs gated {bad_gated}");
}

// ---------------------------------------------------------------------------
// A.4: body stillness
// ---------------------------------------------------------------------------

#[test]
fn body_zones_recovery_and_rewards() {
    let sc = Scene { bursts: vec![(60.0, 90.0, 25.0, 0.03)], ..Scene::still(2) };
    let mut e = eng(2, &[]);
    e.mark_calibration(0.0, 60.0);
    let frames = run_motion(&mut e, &sc, 150.0);
    // Before the calibration ends: level yes, stillness null.
    let f = at(&frames, 30.0);
    assert!(f.body.level.is_ok());
    assert!(f.body.stillness.v.is_none());
    assert!(f.body.still);
    assert!(f.body.zone.is_none());
    // Moving.
    let f = at(&frames, 80.0);
    assert_eq!(f.body.zone, Some(BodyZone::Active), "{:?}", f.body);
    assert!(!f.body.still);
    assert!(f.body.stillness.v.unwrap() < 0.1);
    // Still again.
    let f = at(&frames, 149.5);
    assert_eq!(f.body.zone, Some(BodyZone::Relaxed));
    assert!(f.body.still);
    assert!(f.body.stillness.v.unwrap() > 0.9);
    assert_eq!(f.body.recoveries, 1);
    let events: Vec<_> = frames.iter().flat_map(|f| f.body.events.iter().copied()).collect();
    let rec: Vec<_> = events.iter().filter(|e| e.kind == EventKind::Recovery).collect();
    let rew: Vec<_> = events.iter().filter(|e| e.kind == EventKind::Reward).collect();
    assert_eq!(rec.len(), 1);
    assert!(rec[0].t > 90.0 && rec[0].t < 95.0, "recovery at {}", rec[0].t);
    // Relaxed from about 92 to 150 (about 58 s: 5 rewards).
    assert!(rew.len() >= 4 && rew.len() <= 6, "{} rewards", rew.len());
    assert_eq!(f.body.rewards as usize, rew.len());
    assert!(f.body.measured_s >= 148.0);
    assert!(f.body.still_s > 110.0 && f.body.still_s < 125.0, "still {}", f.body.still_s);
    assert!(f.body.active_s >= 25.0);
    // Tremor (Frontier) is a value only while still.
    assert!(f.body.tremor_mg.is_ok());
    assert_eq!(at(&frames, 80.0).body.tremor_mg.why, Reason::Artifact);
    // Events are emitted once: each event's time lies at or before its frame's time.
    for f in &frames {
        for ev in &f.body.events {
            assert!(ev.t <= f.t + 1e-9);
        }
    }
}

#[test]
fn mark_baseline_doubles_as_calibration() {
    let sc = Scene::still(3);
    let mut e = eng(3, &[]);
    e.mark_baseline(0.0, 30.0);
    let frames = run_motion(&mut e, &sc, 50.0);
    assert!(at(&frames, 45.0).body.stillness.is_ok());
    assert!(at(&frames, 45.0).body.calibration_level.is_ok());
}

// ---------------------------------------------------------------------------
// A.5: breathing from movement, fusion, harmony
// ---------------------------------------------------------------------------

#[test]
fn accel_breath_rate_and_false_rate() {
    // Planted sway at 12 breaths/min, 3 mg.
    let sc = Scene { sway_hz: 0.2, sway_mg: 3.0, ..Scene::still(4) };
    let mut e = eng(4, &[]);
    let frames = run_motion(&mut e, &sc, 120.0);
    let late: Vec<_> = frames.iter().filter(|f| f.t >= 61.0).collect();
    let ok = late.iter().filter(|f| f.respiration.accel_bpm.is_ok()).count();
    assert!(ok as f64 >= 0.95 * late.len() as f64, "{ok}/{}", late.len());
    for f in &late {
        if let Some(b) = f.respiration.accel_bpm.v {
            assert!((b - 12.0).abs() < 0.5, "rate {b} at {}", f.t);
            assert_eq!(f.respiration.source, BreathSource::Accel);
            assert!(f.respiration.accel_quality.v.unwrap() > 0.5);
            assert!(f.respiration.phase.is_ok());
        }
    }
    let f = at(&frames, 100.0);
    assert!((f.respiration.accel_amp_mg.v.unwrap() - 3.2).abs() < 1.0, "amp {:?}", f.respiration.accel_amp_mg);
    // Phase: compare with the planted sway (maximum on the principal axis = sway maximum, since the
    // axis is sign-fixed so its largest component, forward, is positive).
    let mut err = Vec::new();
    for f in late.iter().filter(|f| f.respiration.accel_phase.is_ok()) {
        let truth = 2.0 * PI * 0.2 * f.t - PI / 2.0;
        err.push(hb_heart::dsp::wrap_pi(f.respiration.accel_phase.v.unwrap() - truth).abs());
    }
    let mean_err = err.iter().sum::<f64>() / err.len() as f64;
    println!("accel breath: {} frames with phase, mean |phase error| {:.3} rad", err.len(), mean_err);
    assert!(mean_err < 0.35);

    // No sway: false detections are rare.
    let (mut n, mut fp) = (0, 0);
    for seed in 0..6 {
        let sc = Scene::still(100 + seed);
        let mut e = eng(seed, &[]);
        let frames = run_motion(&mut e, &sc, 130.0);
        for f in frames.iter().filter(|f| f.t >= 61.0) {
            n += 1;
            if f.respiration.accel_bpm.is_ok() {
                fp += 1;
            }
        }
    }
    println!("accel breath: false rate {fp}/{n}");
    assert!((fp as f64) <= 0.05 * n as f64, "false {fp}/{n}");

    // Moving: null with reason artifact.
    let sc = Scene { sway_hz: 0.2, sway_mg: 3.0, bursts: vec![(50.0, 60.0, 30.0, 0.05)], ..Scene::still(4) };
    let mut e = eng(4, &[]);
    let frames = run_motion(&mut e, &sc, 70.0);
    assert_eq!(at(&frames, 65.0).respiration.accel_bpm.why, Reason::Artifact);
}

#[test]
fn harmony_follows_the_pacer() {
    let run = |sway_hz: f64| {
        let sc = Scene { sway_hz, sway_mg: 3.0, ..Scene::still(6) };
        let mut e = eng(6, &[]);
        e.push_motion(0.0, [0.0, 0.0, 1.0], [0.0; 3]);
        e.set_pacer_pattern(Some([5.0, 0.0, 5.0, 0.0])); // 6 per minute
        run_motion(&mut e, &sc, 130.0)
    };
    let good = run(0.1);
    let f = at(&good, 129.0);
    let p = f.respiration.pacer.unwrap();
    assert!((p.bpm - 6.0).abs() < 1e-12);
    println!("harmony at pacer rate: {:?} {:?}", f.respiration.harmony, f.respiration.harmony_band);
    assert!(f.respiration.harmony.v.unwrap() > 0.9);
    assert_eq!(f.respiration.harmony_band, Some(HarmonyBand::High));
    let bad = run(0.15);
    let f = at(&bad, 129.0);
    println!("harmony off pacer: {:?} {:?}", f.respiration.harmony, f.respiration.harmony_band);
    assert!(f.respiration.harmony.v.unwrap() < 0.5);
    assert_eq!(f.respiration.harmony_band, Some(HarmonyBand::Low));
    // Pacer off: harmony null, not available.
    let sc = Scene { sway_hz: 0.1, sway_mg: 3.0, ..Scene::still(6) };
    let mut e = eng(6, &[]);
    let fr = run_motion(&mut e, &sc, 60.0);
    assert_eq!(at(&fr, 59.0).respiration.harmony.why, Reason::NotAvailable);
    assert!(at(&fr, 59.0).respiration.pacer.is_none());
}

#[test]
fn pacer_pattern_segments_and_bpm_call() {
    let mut e = eng(1, &[]);
    e.push_motion(0.0, [0.0, 0.0, 1.0], [0.0; 3]);
    e.set_pacer_pattern(Some([4.0, 4.0, 4.0, 4.0]));
    assert_eq!(e.pacer_pattern(), Some([4.0, 4.0, 4.0, 4.0]));
    let pc = hb_heart::accel_breath::Pacer::new(4.0, 4.0, 4.0, 4.0, 0.0).unwrap();
    assert_eq!(pc.at(1.0).segment, PacerSegment::In);
    assert_eq!(pc.at(5.0).segment, PacerSegment::HoldIn);
    assert_eq!(pc.at(9.0).segment, PacerSegment::Out);
    assert_eq!(pc.at(13.0).segment, PacerSegment::HoldOut);
    assert!((pc.at(18.0).segment_progress - 0.5).abs() < 1e-12);
    assert!((pc.bpm() - 3.75).abs() < 1e-12);
    let p478 = hb_heart::accel_breath::Pacer::new(4.0, 7.0, 8.0, 0.0, 0.0).unwrap();
    assert_eq!(p478.at(18.5).segment, PacerSegment::Out);
    assert_eq!(p478.at(19.5).segment, PacerSegment::In);
    assert!(hb_heart::accel_breath::Pacer::new(0.0, 1.0, 4.0, 0.0, 0.0).is_none());
    // The bpm call still works and is the even pattern.
    e.set_pacer(Some(6.0));
    assert_eq!(e.pacer_pattern(), Some([5.0, 0.0, 5.0, 0.0]));
    e.set_pacer(None);
    assert_eq!(e.pacer_pattern(), None);
}

#[test]
fn breath_fusion_rules() {
    use hb_heart::accel_breath::{fuse, AccelBreath};
    use hb_heart::Measured;
    let p = HeartParams::default();
    let acc = AccelBreath { bpm: Measured::ok_se(12.0, 0.2), phase: Measured::ok(0.5), quality: Measured::ok(0.8), amp_mg: Measured::ok(2.0) };
    let (b, ph, src, psrc, agree) = fuse(&p, &acc, Measured::ok_se(12.6, 0.4), Measured::ok(1.0));
    assert_eq!(src, BreathSource::Fused);
    assert_eq!(psrc, BreathSource::Accel);
    assert_eq!(agree, Some(true));
    assert!((b.v.unwrap() - 12.12).abs() < 1e-9);
    assert_eq!(ph.v, Some(0.5));
    let (b, _, src, _, agree) = fuse(&p, &acc, Measured::ok_se(16.0, 0.4), Measured::ok(1.0));
    assert_eq!((src, agree, b.v), (BreathSource::Accel, Some(false), Some(12.0)));
    let none = AccelBreath::null(Reason::Artifact);
    let (b, ph, src, psrc, _) = fuse(&p, &none, Measured::ok(15.0), Measured::ok(1.0));
    assert_eq!((src, psrc, b.v, ph.v), (BreathSource::Heart, BreathSource::Heart, Some(15.0), Some(1.0)));
    let (b, _, src, _, _) = fuse(&p, &none, Measured::null(Reason::NoData), Measured::null(Reason::NoData));
    assert_eq!((src, b.v), (BreathSource::None, None));
}

// ---------------------------------------------------------------------------
// A.6: head position
// ---------------------------------------------------------------------------

#[test]
fn head_positions_with_dwell() {
    let cases = [
        ([0.0, 0.0, 1.0], PositionLabel::Upright),
        ([0.98, 0.0, 0.2], PositionLabel::Back),
        ([-0.98, 0.0, 0.2], PositionLabel::Front),
        ([0.1, -0.98, 0.1], PositionLabel::Left),
        ([0.1, 0.98, 0.1], PositionLabel::Right),
    ];
    for (g, want) in cases {
        let sc = Scene { gravity: g, ..Scene::still(9) };
        let mut e = eng(9, &[]);
        let frames = run_motion(&mut e, &sc, 20.0);
        let f = at(&frames, 19.5);
        assert_eq!(f.position.label, Some(want), "gravity {g:?}");
        assert!(f.position.pitch_deg.is_ok() && f.position.roll_deg.is_ok());
        // Not before still (3 s) + dwell (5 s).
        assert!(at(&frames, 6.0).position.label.is_none());
    }
    // Pitch and roll signs.
    let p = HeartParams::default();
    let (pitch, roll, _) = hb_heart::position::classify(&p, &[0.5, 0.0, 0.866]).unwrap();
    assert!((pitch - 30.0).abs() < 0.1 && roll.abs() < 1e-9);
    let (_, roll, _) = hb_heart::position::classify(&p, &[0.0, 0.5, 0.866]).unwrap();
    assert!((roll - 30.0).abs() < 0.1);
    // While moving: no label, null angles with reason artifact; totals keep counting only confirmed seconds.
    let sc = Scene { gravity: [0.98, 0.0, 0.2], bursts: vec![(20.0, 30.0, 40.0, 0.1)], ..Scene::still(9) };
    let mut e = eng(9, &[]);
    let frames = run_motion(&mut e, &sc, 45.0);
    assert!(at(&frames, 25.0).position.label.is_none());
    assert_eq!(at(&frames, 25.0).position.pitch_deg.why, Reason::Artifact);
    let f = at(&frames, 44.5);
    assert_eq!(f.position.label, Some(PositionLabel::Back));
    assert!(f.position.totals_s.back > 15.0 && f.position.totals_s.back < 40.0, "{:?}", f.position.totals_s);
    assert_eq!(f.position.totals_s.upright, 0.0);
}

// ---------------------------------------------------------------------------
// Heart rate zones, rewards, recoveries
// ---------------------------------------------------------------------------

#[test]
fn heart_rate_zones_rewards_and_recovery() {
    // 70 bpm for 60 s (calibration), 80 bpm for 30 s, 62 bpm for 60 s.
    let mut ibis = Vec::new();
    let mut t = 0.0;
    while t < 150.0 {
        let hr = if t < 60.0 { 70.0 } else if t < 90.0 { 80.0 } else { 62.0 };
        let i = 60000.0 / hr;
        t += i / 1000.0;
        ibis.push(i);
    }
    let mut e = engine(11);
    e.mark_calibration(0.0, 60.0);
    deliver_rr(&mut e, &beats_from_ibis(0.0, &ibis), 11, 0.2, &[]);
    let frames = e.drain();
    let f = at(&frames, 80.0);
    assert!((f.hr_zone.calibration_bpm.v.unwrap() - 70.0).abs() < 0.2);
    assert_eq!(f.hr_zone.zone, Some(HrZoneKind::High));
    let f = at(&frames, 149.0);
    assert_eq!(f.hr_zone.zone, Some(HrZoneKind::Low));
    assert!((f.hr_zone.delta_bpm.v.unwrap() + 8.0).abs() < 0.3);
    assert_eq!(f.hr_zone.recoveries, 1);
    let ev: Vec<_> = frames.iter().flat_map(|f| f.hr_zone.events.iter().copied()).collect();
    let n = |k: EventKind| ev.iter().filter(|e| e.kind == k).count();
    println!("hr zone events: {} rewards, {} new lows, {} recoveries", n(EventKind::Reward), n(EventKind::NewLow), n(EventKind::Recovery));
    assert_eq!(n(EventKind::Recovery), 1);
    assert!(n(EventKind::Reward) >= 4 && n(EventKind::Reward) <= 6);
    assert!(n(EventKind::NewLow) >= 1 && n(EventKind::NewLow) <= 3);
    assert_eq!(f.hr_zone.rewards as usize, n(EventKind::Reward) + n(EventKind::NewLow));
    assert!((f.hr_zone.session_low_bpm.v.unwrap() - 62.0).abs() < 0.3);
    assert!((f.hr_zone.session_high_bpm.v.unwrap() - 80.0).abs() < 0.3);
    assert!(f.hr_zone.high_s > 20.0 && f.hr_zone.low_s > 50.0);
}

// ---------------------------------------------------------------------------
// A.3: pulse leaking into the EEG
// ---------------------------------------------------------------------------

fn leak_run(leak_uv: f64, seed: u64) -> Vec<HeartFrame> {
    let ibis = rr_series(seed, 200.0, 850.0, 30.0, 0.1, 10.0);
    let beats = beats_from_ibis(0.0, &ibis);
    let mut e = engine(seed);
    e.set_eeg_layout(vec!["TP9".into(), "AF7".into(), "AF8".into(), "TP10".into()], 256.0);
    let mut rng = Rng::new(seed ^ 0xEE);
    let n = (190.0 * 256.0) as usize;
    let mut x = vec![0.0f32; n * 4];
    for i in 0..n {
        for c in 0..4 {
            x[i * 4 + c] = (10.0 * rng.normal()) as f32;
        }
    }
    // Pulse-locked wave on TP9: 150 ms after each beat, 3 microvolts.
    for &(tb, _) in &beats {
        for k in 0..(0.3 * 256.0) as usize {
            let i = ((tb + 0.05) * 256.0) as usize + k;
            if i < n {
                let s = k as f64 / 256.0;
                x[i * 4] += (leak_uv * (PI * s / 0.3).sin()) as f32;
            }
        }
    }
    let mut next = 0usize;
    let mut bi = 0usize;
    let mut sec = 1.0;
    while next < n {
        let k = 256.min(n - next);
        e.push_eeg(next as u64, &x[next * 4..(next + k) * 4]);
        next += k;
        // Strap notifications up to this second, and two slow brain series.
        let mut rr = Vec::new();
        while bi < beats.len() && beats[bi].0 <= sec {
            rr.push(beats[bi].1 as f32);
            bi += 1;
        }
        e.push_rr(sec, &rr);
        e.push_brain(sec, "alpha.above_bg_db@temporal", Some(rng.normal()));
        e.push_brain(sec, "alpha.above_bg_db@frontal", Some(rng.normal()));
        sec += 1.0;
    }
    e.drain()
}

#[test]
fn pulse_leak_is_detected_and_flags_coupling() {
    let frames = leak_run(5.0, 21);
    let f = frames.last().unwrap();
    println!("pulse leak: {:?}", f.pulse_leak.iter().map(|l| (&l.channel, l.ratio.v, l.p.v, l.suspect)).collect::<Vec<_>>());
    let tp9 = f.pulse_leak.iter().find(|l| l.channel == "TP9").unwrap();
    assert!(tp9.suspect);
    for l in f.pulse_leak.iter().filter(|l| l.channel != "TP9") {
        assert!(!l.suspect, "{} suspect", l.channel);
    }
    let temporal: Vec<_> = f.coupling.iter().filter(|c| c.brain == "alpha.above_bg_db@temporal").collect();
    let frontal: Vec<_> = f.coupling.iter().filter(|c| c.brain == "alpha.above_bg_db@frontal").collect();
    assert!(!temporal.is_empty() && temporal.iter().all(|c| c.suspect_artifact));
    assert!(!frontal.is_empty() && frontal.iter().all(|c| !c.suspect_artifact));
    // No leak: nothing suspect over several seeds (false alarms at most one channel-check in all).
    let mut fa = 0;
    let mut checks = 0;
    for seed in 30..36 {
        let fr = leak_run(0.0, seed);
        for l in &fr.last().unwrap().pulse_leak {
            checks += 1;
            if l.suspect {
                fa += 1;
            }
        }
    }
    println!("pulse leak: false alarms {fa}/{checks}");
    assert!(fa <= 1, "{fa}/{checks}");
}

// ---------------------------------------------------------------------------
// Determinism, contract, frames without a heart source
// ---------------------------------------------------------------------------

#[test]
fn deterministic_and_null_contract() {
    let a = run_ppg_with_motion(true, 7).0;
    let b = run_ppg_with_motion(true, 7).0;
    assert_eq!(serde_json::to_string(&a).unwrap(), serde_json::to_string(&b).unwrap());
    check_null_contract(&a);
    for f in &a {
        for m in [
            f.ppg_quality, f.body.level, f.body.stillness, f.body.tremor_mg, f.position.pitch_deg, f.respiration.accel_bpm,
            f.respiration.bpm, f.respiration.harmony, f.hr_zone.delta_bpm, f.rsa_bpm,
        ] {
            match m.v {
                None => assert!(m.why != Reason::Ok),
                Some(v) => assert!(m.why == Reason::Ok && v.is_finite()),
            }
        }
    }
}

#[test]
fn motion_alone_gives_frames_with_no_heart_source() {
    let mut e = eng(1, &[]);
    let frames = run_motion(&mut e, &Scene::still(1), 10.0);
    assert!(frames.len() >= 9 && frames.len() <= 12, "{}", frames.len());
    let f = frames.last().unwrap();
    assert_eq!(f.source, hb_heart::HeartSource::None);
    assert!(f.hr_bpm.v.is_none());
    assert!(f.motion.present && f.body.level.is_ok());
    assert_eq!(f.ppg_quality.why, Reason::NoData);
}

#[test]
fn rsa_amplitude_frontier() {
    // Strap intervals with a 0.25 Hz rhythm of +-40 ms around 850 ms: about +-3.3 bpm, 6.6 peak to trough.
    let ibis = rr_series(3, 200.0, 850.0, 40.0, 0.25, 3.0);
    let mut e = engine(3);
    deliver_rr(&mut e, &beats_from_ibis(0.0, &ibis), 3, 0.2, &[]);
    let frames = e.drain();
    let f = frames.last().unwrap();
    println!("rsa: breath {:?}, rsa {:?}", f.respiration.bpm, f.rsa_bpm);
    assert_eq!(f.respiration.source, BreathSource::Heart);
    let r = f.rsa_bpm.v.unwrap();
    assert!((r - 6.6).abs() < 1.0, "rsa {r}");
}

