//! Heart rate and RMSSD from a realistic Muse 2 optical stream, end to end through
//! `HeartEngine::push_ppg` exactly as the app feeds it (6-sample packets, three channels in the
//! stream description's order: ambient, infrared, red; raw 24-bit counts as f32).
//!
//! The generator (`muse2_ppg`) is the reference for what a Muse 2 pulse looks like to the engine:
//!
//! - 64 Hz nominal; the device's optical oscillator may run off nominal (`rate_scale`), and the
//!   device layer stamps each packet with its own trimmed clock, so packet stamps are given at the
//!   true sample times, not at nominal spacing.
//! - Three channels. Infrared: DC about 450 000 counts, pulse about 1.2% of DC. Red: DC about
//!   300 000, pulse about 0.8%. Ambient: DC about 30 000, no pulse to speak of (0.02%), more noise.
//!   (Muse 2 DC levels are not verified against a real headset; the engine is scale free.)
//! - Reflectance polarity: more blood returns less light, so the raw counts dip with each pulse
//!   (`inverted`, the default). The other polarity is tested too.
//! - Pulse shape: a fast systolic upstroke, a rounded peak, a dicrotic notch and a smaller
//!   reflected wave, then a slow diastolic decay into the next pulse. The shape is fixed in time
//!   after each pulse's foot. (A waveform stretched over each beat's phase, as a simulator that
//!   integrates `phase += 2 pi hr dt` produces, puts the systolic peak at a fixed fraction of the
//!   *next* interval, which smooths successive differences: it read RMSSD 22 ms for a true 26.)
//! - Heart rhythm: beat-to-beat intervals with respiratory sinus arrhythmia (0.25 Hz), a 0.1 Hz
//!   component and AR(1) noise, integrated into beat times.
//! - Pulse arrival = heartbeat + pulse transit time (about 200 ms, with 2 ms beat-to-beat jitter
//!   and a 4 ms respiratory swing). Truth for RMSSD is the heartbeat series, so transit jitter
//!   counts as error.
//! - Respiration also modulates the pulse amplitude (plus or minus 12%) and the DC (0.3%).
//! - Slow drift: 2% of DC over 90 s plus a random walk; white noise; integer quantisation.
mod common;

use common::rr_series;
use hb_heart::dsp::Rng;
use hb_heart::{HeartConfig, HeartEngine, HeartFrame, HeartSource, Reason};
use std::f64::consts::PI;

pub struct Muse2Ppg {
    /// Interleaved samples, [ambient, infrared, red] per sample.
    pub samples: Vec<f32>,
    /// True time of every sample on the session clock.
    pub t: Vec<f64>,
    /// Heartbeat times (s) and the cardiac intervals ending at them (ms).
    pub beats: Vec<(f64, f64)>,
    /// Pulse arrival times at the forehead (s), one per heartbeat.
    pub arrivals: Vec<f64>,
}

#[derive(Clone, Copy)]
pub struct Muse2Opts {
    pub seed: u64,
    pub dur: f64,
    pub mean_ibi_ms: f64,
    /// Amplitude of the respiratory sinus arrhythmia in the intervals, ms.
    pub rsa_ms: f64,
    /// Device optical clock relative to nominal 64 Hz (1.015 = 1.5% fast).
    pub rate_scale: f64,
    /// When set, the device rate alternates between `rate_scale` and this every 10 s.
    pub rate_scale_alt: Option<f64>,
    pub inverted: bool,
}

impl Default for Muse2Opts {
    fn default() -> Self {
        Muse2Opts { seed: 1, dur: 180.0, mean_ibi_ms: 900.0, rsa_ms: 30.0, rate_scale: 1.0, rate_scale_alt: None, inverted: true }
    }
}

/// One pulse's blood volume at `tau` seconds after its arrival (the foot): a fast systolic
/// upstroke to a rounded peak about 130 ms later, the dicrotic notch, a smaller reflected wave
/// about 360 ms after the foot, then a slow diastolic decay that runs into the next pulse. The
/// shape is fixed in time (the upstroke does not stretch with a long beat), as in a real pulse.
fn pulse_shape(tau: f64) -> f64 {
    if !(-0.2..2.5).contains(&tau) {
        return 0.0;
    }
    let g = |m: f64, s: f64| (-(tau - m) * (tau - m) / (2.0 * s * s)).exp();
    let step = 1.0 / (1.0 + (-(tau - 0.1) / 0.02).exp());
    g(0.13, 0.045) + 0.4 * g(0.36, 0.06) + 0.3 * step * (-(tau - 0.1).max(0.0) / 0.45).exp()
}

pub fn muse2_ppg(o: &Muse2Opts) -> Muse2Ppg {
    let mut rng = Rng::new(o.seed ^ 0x0A11_CE);
    let breath_hz = 0.25;
    // Heartbeats: RSA at the breathing rate plus a 0.1 Hz component and AR(1) noise.
    let ibis = rr_series(o.seed, o.dur + 5.0, o.mean_ibi_ms, 0.0, 0.1, 6.0);
    let mut beats = Vec::new();
    let mut tb = 0.3;
    for (k, base) in ibis.iter().enumerate() {
        let ibi = base + o.rsa_ms * (2.0 * PI * breath_hz * tb).sin() + 0.25 * o.rsa_ms * (2.0 * PI * 0.1 * tb + 0.7).sin();
        tb += ibi / 1000.0;
        if k > 0 {
            beats.push((tb, ibi));
        }
        if tb > o.dur + 2.0 {
            break;
        }
    }
    // Pulse arrivals at the forehead.
    let arrivals: Vec<f64> = beats
        .iter()
        .map(|&(t, _)| t + 0.200 + 0.002 * rng.normal() + 0.004 * (2.0 * PI * breath_hz * t).sin())
        .collect();
    // Sample times from the device clock.
    let mut t = Vec::new();
    let mut tt = 0.0;
    let mut i = 0usize;
    while tt < o.dur {
        t.push(tt);
        let seg = (tt / 10.0).floor() as i64;
        let scale = match o.rate_scale_alt {
            Some(alt) if seg % 2 == 1 => alt,
            _ => o.rate_scale,
        };
        tt += 1.0 / (64.0 * scale);
        i += 1;
    }
    let n = i;
    let dc = [30_000.0, 450_000.0, 300_000.0];
    let ac = [0.0002, 0.012, 0.008];
    let noise = [0.003, 0.0005, 0.0008];
    let mut walk = [0.0f64; 3];
    let mut samples = Vec::with_capacity(n * 3);
    let mut k = 0usize;
    for &ts in &t {
        while k + 1 < arrivals.len() && arrivals[k + 1] <= ts {
            k += 1;
        }
        let breath = (2.0 * PI * breath_hz * ts).sin();
        // The pulses around this sample (the diastolic tail of earlier ones overlaps the next).
        let vol = (k.saturating_sub(3)..(k + 2).min(arrivals.len())).map(|j| pulse_shape(ts - arrivals[j])).sum::<f64>() * (1.0 + 0.12 * breath);
        for c in 0..3 {
            walk[c] += 0.0004 * rng.normal();
            walk[c] = walk[c].clamp(-0.05, 0.05);
            let base = dc[c] * (1.0 + 0.02 * (2.0 * PI * ts / 90.0 + c as f64).sin() + 0.003 * breath + walk[c] * 0.1);
            let sign = if o.inverted { -1.0 } else { 1.0 };
            let v = base * (1.0 + sign * ac[c] * vol) + dc[c] * noise[c] * rng.normal();
            samples.push(v.round().clamp(0.0, 16_777_215.0) as f32);
        }
    }
    Muse2Ppg { samples, t, beats, arrivals }
}

/// Feeds the stream in 6-sample packets stamped with the true time of their first sample, as
/// the device layer does; returns every heart frame.
fn run(o: &Muse2Opts) -> (Vec<HeartFrame>, Muse2Ppg, HeartEngine) {
    let g = muse2_ppg(o);
    let mut e = HeartEngine::new(HeartConfig { seed: 9, ..Default::default() });
    e.set_optics_channels(&["ambient", "infrared", "red"]);
    let n = g.t.len();
    let mut frames = Vec::new();
    let mut i = 0;
    while i + 6 <= n {
        e.push_ppg(g.t[i], &g.samples[i * 3..(i + 6) * 3], 3);
        frames.extend(e.drain());
        i += 6;
    }
    (frames, g, e)
}

fn rmssd(ibis: &[f64]) -> f64 {
    let d2: Vec<f64> = ibis.windows(2).map(|w| (w[1] - w[0]).powi(2)).collect();
    (d2.iter().sum::<f64>() / d2.len() as f64).sqrt()
}

struct Score {
    covered: f64,
    hr_err_p95: f64,
    hr_err_max: f64,
    rmssd_true: f64,
    rmssd_got: Option<f64>,
}

/// Coverage and errors over frames after `warm` s. Heart-rate truth: the true pulse-to-pulse
/// rate over the same 5 s window, up to the newest detected beat (beats are reported about 1 s
/// after they happen). RMSSD truth: the cardiac intervals over the span of the engine's 60 s
/// window, up to the newest detected beat.
fn score(frames: &[HeartFrame], g: &Muse2Ppg, warm: f64) -> Score {
    let late: Vec<&HeartFrame> = frames.iter().filter(|f| f.t >= warm).collect();
    let ok = late.iter().filter(|f| f.hr_bpm.v.is_some() && f.source == HeartSource::HeadsetPpg).count();
    let mut errs = Vec::new();
    let mut newest_beat: f64 = f64::NEG_INFINITY;
    for f in frames {
        if let Some(b) = f.beats.last() {
            newest_beat = newest_beat.max(b.t);
        }
        if f.t < warm {
            continue;
        }
        if let Some(hr) = f.hr_bpm.v {
            // Pulse times are heartbeat + about 0.2 s; use the heartbeats shifted by the mean delay.
            let win: Vec<f64> = g.beats.iter().filter(|b| b.0 + 0.2 > f.t - 5.0 && b.0 + 0.2 <= newest_beat + 0.05).map(|b| b.1).collect();
            if win.len() >= 2 {
                let truth = 60000.0 * win.len() as f64 / win.iter().sum::<f64>();
                errs.push((hr - truth).abs());
            }
        }
    }
    errs.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let last = frames.last().unwrap();
    let win: Vec<f64> = g.beats.iter().filter(|b| b.0 + 0.2 > last.t - 60.0 && b.0 + 0.2 <= newest_beat + 0.05).map(|b| b.1).collect();
    Score {
        covered: ok as f64 / late.len().max(1) as f64,
        hr_err_p95: errs.get((errs.len() as f64 * 0.95) as usize).copied().unwrap_or(f64::NAN),
        hr_err_max: errs.last().copied().unwrap_or(f64::NAN),
        rmssd_true: rmssd(&win),
        rmssd_got: last.rmssd_ms.v,
    }
}

fn report(name: &str, s: &Score) {
    println!(
        "{name}: heart rate in {:.1}% of frames after warm-up, |error| p95 {:.2} bpm, max {:.2} bpm; RMSSD true {:.1} ms, measured {}",
        100.0 * s.covered,
        s.hr_err_p95,
        s.hr_err_max,
        s.rmssd_true,
        s.rmssd_got.map_or("null".to_string(), |v| format!("{v:.1} ms (error {:+.1})", v - s.rmssd_true)),
    );
}

fn check(name: &str, o: &Muse2Opts, rmssd_tol: f64) {
    let (frames, g, e) = run(o);
    let s = score(&frames, &g, 20.0);
    report(name, &s);
    println!("{name}: channel quality {:?}, active channel {:?}", e.ppg_quality(), e.ppg_active_channel());
    assert!(s.covered >= 0.98, "{name}: heart rate measured in only {:.1}% of frames", 100.0 * s.covered);
    assert!(s.hr_err_p95 <= 2.0 && s.hr_err_max <= 3.0, "{name}: heart rate error p95 {:.2} max {:.2} bpm", s.hr_err_p95, s.hr_err_max);
    let got = s.rmssd_got.expect("RMSSD measured at the end");
    assert!((got - s.rmssd_true).abs() <= rmssd_tol, "{name}: RMSSD {got:.1} vs true {:.1} ms", s.rmssd_true);
    // The detector uses a pulse channel, never the ambient one.
    assert!(matches!(e.ppg_active_channel(), Some(1) | Some(2)), "{name}: active channel {:?}", e.ppg_active_channel());
}

/// RMSSD tolerance against the cardiac truth, ms (the signal architect's 5 ms bar).
const RMSSD_TOL_MS: f64 = 5.0;

#[test]
fn muse2_nominal_rate() {
    check("nominal 64 Hz", &Muse2Opts::default(), RMSSD_TOL_MS);
}

#[test]
fn muse2_upright_polarity() {
    check("upright polarity", &Muse2Opts { inverted: false, seed: 2, ..Default::default() }, RMSSD_TOL_MS);
}

/// The device layer stamps optical packets with its own clock, trimmed against EEG by up to 2%.
/// Before the fix the detector checked every packet against the nominal 64 Hz counted from the
/// first packet, so a stream stamped 1% off looked like a gap every 3 s and was restarted before
/// its first 4 s window: heart rate for the first seconds, then null for good.
#[test]
fn muse2_off_nominal_device_clock() {
    check("device clock +1.5%", &Muse2Opts { rate_scale: 1.015, seed: 3, ..Default::default() }, RMSSD_TOL_MS);
    check("device clock -2%", &Muse2Opts { rate_scale: 0.98, seed: 4, ..Default::default() }, RMSSD_TOL_MS);
    check("device clock trimmed back and forth", &Muse2Opts { rate_scale: 0.99, rate_scale_alt: Some(1.01), seed: 5, ..Default::default() }, RMSSD_TOL_MS);
}

/// RMSSD error against the cardiac truth across the range the signal architect asked for.
#[test]
fn muse2_rmssd_range() {
    for (k, target) in [15.0, 30.0, 50.0, 80.0].iter().enumerate() {
        // rsa amplitude A at 0.25 Hz with 0.9 s beats gives RMSSD close to 0.92 A.
        let o = Muse2Opts { rsa_ms: target / 0.92, seed: 20 + k as u64, ..Default::default() };
        check(&format!("RMSSD target {target} ms"), &o, RMSSD_TOL_MS);
    }
}

/// A gap in the stream is still a gap: the detector restarts and the first pulse after it is not
/// joined to the one before.
#[test]
fn a_real_gap_still_restarts() {
    let o = Muse2Opts { dur: 90.0, ..Default::default() };
    let g = muse2_ppg(&o);
    let mut e = HeartEngine::new(HeartConfig { seed: 9, ..Default::default() });
    let n = g.t.len();
    let mut frames = Vec::new();
    let mut i = 0;
    while i + 6 <= n {
        // Lose 3 packets (0.28 s) at 40 s.
        let lost = g.t[i] >= 40.0 && g.t[i] < 40.28;
        if !lost {
            e.push_ppg(g.t[i], &g.samples[i * 3..(i + 6) * 3], 3);
            frames.extend(e.drain());
        }
        i += 6;
    }
    let beats: Vec<_> = frames.iter().flat_map(|f| f.beats.iter().copied()).collect();
    assert!(beats.iter().any(|b| b.t > 41.0 && b.t < 50.0), "beats resume after the gap");
    // No interval spans the gap as if it were one beat.
    assert!(beats.iter().filter(|b| b.t > 40.0 && b.t < 46.0).all(|b| b.ibi_ms < 1300.0 || b.flagged));
}

/// While the optical stream is present but no pulse is measured yet, the null says why.
#[test]
fn null_heart_rate_carries_a_reason() {
    let o = Muse2Opts { dur: 30.0, ..Default::default() };
    let g = muse2_ppg(&o);
    let mut e = HeartEngine::new(HeartConfig { seed: 9, ..Default::default() });
    let mut frames = Vec::new();
    let mut i = 0;
    while i + 6 <= g.t.len() {
        e.push_ppg(g.t[i], &g.samples[i * 3..(i + 6) * 3], 3);
        frames.extend(e.drain());
        i += 6;
    }
    let early: Vec<_> = frames.iter().filter(|f| f.hr_bpm.v.is_none()).collect();
    assert!(!early.is_empty());
    for f in &early {
        assert_ne!(f.hr_bpm.why, Reason::Ok);
        assert_ne!(f.hr_bpm.why, Reason::NoData, "optical data is arriving at {:.1} s: the reason is not 'no data'", f.t);
    }
    // Flat optical data (sensor off the skin): the reason is a weak pulse, not "no data".
    let mut e = HeartEngine::new(HeartConfig { seed: 9, ..Default::default() });
    let mut rng = Rng::new(3);
    let mut frames = Vec::new();
    for p in 0..(30 * 64 / 6) {
        let x: Vec<f32> = (0..18).map(|k| (200_000.0 + 50.0 * rng.normal() + 1000.0 * (k % 3) as f64) as f32).collect();
        e.push_ppg(p as f64 * 6.0 / 64.0, &x, 3);
        frames.extend(e.drain());
    }
    let last = frames.last().unwrap();
    assert!(last.hr_bpm.v.is_none());
    assert_eq!(last.hr_bpm.why, Reason::Weak, "flat optical stream at {:.1} s", last.t);
    assert_eq!(last.rmssd_ms.why, Reason::Weak);
}

/// Every pulse is found, timed to the systolic peak with a few ms of jitter, in both polarities.
#[test]
fn pulse_timing_both_polarities() {
    for inv in [false, true] {
        let o = Muse2Opts { inverted: inv, seed: 40, ..Default::default() };
        let (frames, g, _) = run(&o);
        let det: Vec<_> = frames.iter().flat_map(|f| f.beats.iter().copied()).collect();
        let mut errs = Vec::new();
        for b in &det {
            let k = g.arrivals.partition_point(|&a| a < b.t);
            let e = (b.t - g.arrivals[k.saturating_sub(1)]) * 1000.0;
            assert!(e > 0.0 && e < 300.0, "inverted {inv}: beat at {:.2} s is {e:.0} ms after the nearest earlier pulse", b.t);
            errs.push(e);
        }
        let m = errs.iter().sum::<f64>() / errs.len() as f64;
        let sd = (errs.iter().map(|e| (e - m).powi(2)).sum::<f64>() / errs.len() as f64).sqrt();
        let flagged = det.iter().filter(|b| b.flagged).count();
        let expected = g.arrivals.iter().filter(|&&a| a > 6.0 && a < o.dur - 1.0).count();
        let found = det.iter().filter(|b| b.t > 6.0).count();
        println!("inverted {inv}: {found} of {expected} pulses after 6 s, {flagged} flagged; beat time - pulse foot: mean {m:.1} ms, sd {sd:.2} ms");
        assert_eq!(flagged, 0, "inverted {inv}");
        assert!(found + 1 >= expected, "inverted {inv}: {found} of {expected}");
        assert!(sd < 5.0, "inverted {inv}: timing sd {sd:.2} ms");
    }
}
