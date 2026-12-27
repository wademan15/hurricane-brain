//! Brain-heart link (link.rs), synthetic: a heart rhythm around the 0.1 Hz Mayer wave and a
//! four-channel EEG whose alpha amplitude follows (or ignores) it.

mod common;

use common::*;
use hb_heart::dsp::Rng;
use hb_heart::link::LinkFrame;
use hb_heart::Reason;
use std::f64::consts::PI;

const PHI: f64 = 1.618_033_988_749_895;
const RATE: f64 = 256.0;
const NCH: usize = 4;

/// A narrow-band rhythm around 0.1 Hz: unit sine whose phase wanders (coherence time tens of s).
fn wandering(rng: &mut Rng, n: usize, fs: f64) -> Vec<f64> {
    let mut ph = rng.uniform() * 2.0 * PI;
    (0..n)
        .map(|_| {
            ph += 2.0 * PI * 0.1 / fs + 0.3 * (1.0 / fs).sqrt() * rng.normal();
            ph.sin()
        })
        .collect()
}

struct Run {
    frames: Vec<LinkFrame>,
}

/// `locked`: the alpha envelope follows the heart rhythm 1 s later; otherwise its own rhythm.
/// `motion`: None (no sensor), Some(false) still, Some(true) moving the head.
fn run(seed: u64, dur: f64, locked: bool, motion: Option<bool>, carrier: Option<f64>) -> Run {
    let mut rng = Rng::new(9_000 + seed);
    let fs4 = 4.0;
    let n4 = (dur * fs4) as usize + 8;
    let heart = wandering(&mut rng, n4, fs4);
    let own = wandering(&mut rng, n4, fs4);
    let at = |v: &[f64], t: f64| v[((t.max(0.0) * fs4) as usize).min(v.len() - 1)];
    // Heart: intervals 900 ms +- 60 ms with the rhythm, small noise.
    let mut ibis = Vec::new();
    let mut t = 0.0;
    while t < dur - 1.0 {
        let i = 900.0 + 60.0 * at(&heart, t) + 5.0 * rng.normal();
        ibis.push(i);
        t += i / 1000.0;
    }
    let beats = beats_from_ibis(0.0, &ibis);
    let mut e = engine(seed);
    e.set_eeg_layout(["TP9", "AF7", "AF8", "TP10"].iter().map(|s| s.to_string()).collect(), RATE);
    let ns = (dur * RATE) as usize;
    let chunk = 12usize;
    let mut bi = 0usize;
    let mut notif = 1.0;
    let mut alpha_ph = 0.0;
    let mut motion_t = 0.0;
    let mut idx = 0usize;
    while idx < ns {
        let t0 = idx as f64 / RATE;
        while notif <= t0 {
            let mut rr = Vec::new();
            while bi < beats.len() && beats[bi].0 <= notif {
                rr.push(beats[bi].1 as f32);
                bi += 1;
            }
            e.push_rr(notif + 0.05, &rr);
            notif += 1.0;
        }
        if let Some(moving) = motion {
            while motion_t <= t0 {
                let s = if moving { 40.0 } else { 0.3 };
                let g = [s * rng.normal() as f32, s * rng.normal() as f32, s * rng.normal() as f32];
                e.push_motion(motion_t, [0.0, 0.0, 1.0], g);
                motion_t += 1.0 / 52.0;
            }
        }
        if let Some(c) = carrier {
            e.set_eeg_carrier(t0, Some(c));
        }
        let mut buf = Vec::with_capacity(chunk * NCH);
        for k in 0..chunk {
            let tk = (idx + k) as f64 / RATE;
            let drive = if locked { at(&heart, tk - 1.0) } else { at(&own, tk) };
            let amp = 20.0 * (1.0 + 0.5 * drive);
            alpha_ph += 2.0 * PI * 10.0 / RATE;
            for _ in 0..NCH {
                buf.push((amp * alpha_ph.sin() + 5.0 * rng.normal()) as f32);
            }
        }
        e.push_eeg(idx as u64, &buf);
        idx += chunk;
    }
    Run { frames: e.drain_link() }
}

fn late(fr: &[LinkFrame], t0: f64) -> Vec<&LinkFrame> {
    fr.iter().filter(|f| f.t >= t0).collect()
}

fn median(mut v: Vec<f64>) -> f64 {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    v[v.len() / 2]
}

#[test]
fn four_frames_a_second_measured_or_null_and_deterministic() {
    let a = run(1, 120.0, true, None, None);
    let b = run(1, 120.0, true, None, None);
    assert_eq!(serde_json::to_string(&a.frames).unwrap(), serde_json::to_string(&b.frames).unwrap());
    let n = a.frames.len() as f64;
    assert!((n - 120.0 * 4.0).abs() < 4.0, "{n} frames in 120 s");
    for w in a.frames.windows(2) {
        assert!(w[1].t > w[0].t);
    }
    // Early on the heart window is not full: every heart-derived value is null with a reason.
    let first = &a.frames[0];
    assert!(first.plv.v.is_none() && first.plv.why != Reason::Ok);
    assert!(first.sst.v.is_none());
}

#[test]
fn mayer_peak_and_concentration() {
    let r = run(2, 200.0, true, None, None);
    let l = late(&r.frames, 120.0);
    let f = median(l.iter().filter_map(|f| f.f_lf.v).collect());
    let m = median(l.iter().filter_map(|f| f.mayer.v).collect());
    assert!((f - 0.1).abs() < 0.01, "f_lf {f}");
    assert!(m > 0.3, "mayer {m}");
    assert!(l.iter().all(|f| f.heart_source == "chest_strap"));
}

#[test]
fn locked_brain_beats_chance_and_independent_does_not() {
    let mut lock_hits = 0;
    let mut free_hits = 0;
    let (mut il, mut ifr) = (vec![], vec![]);
    let (mut lit_l, mut lit_f, mut n_l, mut n_f) = (0, 0, 0, 0);
    for seed in 0..4 {
        for (locked, hits, idx) in [(true, &mut lock_hits, &mut il), (false, &mut free_hits, &mut ifr)] {
            let r = run(10 + seed, 200.0, locked, None, None);
            let l = late(&r.frames, 140.0);
            let plv = median(l.iter().filter_map(|f| f.plv.v).collect());
            let ch = median(l.iter().filter_map(|f| f.plv_chance.v).collect());
            let p = median(l.iter().filter_map(|f| f.plv_p.v).collect());
            let msc = median(l.iter().filter_map(|f| f.coherence.v).collect());
            let mch = median(l.iter().filter_map(|f| f.coherence_chance.v).collect());
            let v: Vec<f64> = l.iter().filter_map(|f| f.index.v).collect();
            let lit = v.iter().filter(|x| **x > 0.05).count();
            if locked { lit_l += lit; n_l += v.len() } else { lit_f += lit; n_f += v.len() }
            idx.push(median(v));
            if p < 0.05 && plv > ch && msc > mch {
                *hits += 1;
            }
        }
    }
    assert!(lock_hits >= 3, "locked detected in {lock_hits} of 4");
    assert!(free_hits <= 1, "independent detected in {free_hits} of 4");
    // What the picture and the sound follow: lit for most of a real link, dark for nearly all of a false one.
    let (sl, sf) = (lit_l as f64 / n_l as f64, lit_f as f64 / n_f as f64);
    assert!(sl > 0.5 && sf < 0.1, "index lit {sl:.2} of the time locked, {sf:.2} free");
    println!("index lit {sl:.2} locked, {sf:.2} free");
    assert!(median(il.clone()) > median(ifr.clone()), "index locked {il:?} free {ifr:?}");
}

#[test]
fn power_factor_and_phase_follow_the_lag() {
    let r = run(30, 200.0, true, None, None);
    let l = late(&r.frames, 140.0);
    // The brain follows 1 s later: heart leads by 2 pi 0.1 x 1 = 0.63 rad (sign set by the
    // interval-to-rate convention); the power factor is PLV cos(phase), so |pf| <= plv.
    for f in &l {
        if let (Some(pf), Some(plv)) = (f.power_factor.v, f.plv.v) {
            assert!(pf.abs() <= plv + 1e-12);
        }
    }
    let ph = median(l.iter().filter_map(|f| f.phase_rad.v).map(|v| v.abs()).collect());
    assert!(ph > 2.0 * PI * 0.1 - 0.5 && ph < 2.0 * PI * 0.1 + 0.5 || (PI - ph - 0.63).abs() < 0.5, "phase {ph}");
}

#[test]
fn movement_gate_moves_weight_to_the_envelope() {
    let still = run(40, 120.0, true, Some(false), None);
    let moving = run(40, 120.0, true, Some(true), None);
    let none = run(40, 120.0, true, None, None);
    let g_still = median(late(&still.frames, 20.0).iter().filter_map(|f| f.imu_gate_smooth.v).collect());
    let g_move = median(late(&moving.frames, 20.0).iter().filter_map(|f| f.imu_gate_smooth.v).collect());
    assert!(g_still > 0.9, "still gate {g_still}");
    assert!(g_move < 0.1, "moving gate {g_move}");
    assert!(none.frames.iter().all(|f| f.imu_gate.v.is_none()));
    let w_still = median(late(&still.frames, 100.0).iter().filter_map(|f| f.direct_weight.v).collect());
    let w_move = median(late(&moving.frames, 100.0).iter().filter_map(|f| f.direct_weight.v).collect());
    assert!(w_still > 0.4 && w_move < 0.05, "weights {w_still} {w_move}");
}

#[test]
fn phi9_bridge_against_chance() {
    let on = run(50, 140.0, true, None, Some(0.1 * PHI.powi(9)));
    let off = run(50, 140.0, true, None, Some(0.1 * PHI.powf(9.6)));
    let b_on = median(late(&on.frames, 100.0).iter().filter_map(|f| f.bridge.v).collect());
    let c_on = median(late(&on.frames, 100.0).iter().filter_map(|f| f.bridge_chance.v).collect());
    let b_off = median(late(&off.frames, 100.0).iter().filter_map(|f| f.bridge.v).collect());
    assert!(b_on > 0.8 && b_on > c_on, "bridge {b_on} chance {c_on}");
    assert!(b_off < 0.15, "off bridge {b_off}");
    let none = run(50, 140.0, true, None, None);
    assert!(none.frames.iter().all(|f| f.bridge.v.is_none()));
}

fn corr(a: &[f64], b: &[Option<f64>]) -> f64 {
    let pairs: Vec<(f64, f64)> = a.iter().zip(b).filter_map(|(x, y)| y.map(|y| (*x, y))).collect();
    let n = pairs.len() as f64;
    let (ma, mb) = (pairs.iter().map(|p| p.0).sum::<f64>() / n, pairs.iter().map(|p| p.1).sum::<f64>() / n);
    let (mut sab, mut saa, mut sbb) = (0.0, 0.0, 0.0);
    for (x, y) in &pairs {
        sab += (x - ma) * (y - mb);
        saa += (x - ma) * (x - ma);
        sbb += (y - mb) * (y - mb);
    }
    sab / (saa * sbb).sqrt()
}

/// FlameInMind display: arrays once a second; with the brain following the heart, the brain trace
/// drawn 180 degrees opposite rides with the heart-rate trace and the two LF peaks meet.
#[test]
fn flameinmind_display_traces_and_spectra() {
    let r = run(60, 200.0, true, None, None);
    let shown: Vec<&LinkFrame> = r.frames.iter().filter(|f| f.display.is_some()).collect();
    let after: Vec<&LinkFrame> = r.frames.iter().filter(|f| f.t >= 100.0).collect();
    let ratio = after.iter().filter(|f| f.display.is_some()).count() as f64 / after.len() as f64;
    assert!((ratio - 0.25).abs() < 0.02, "display share {ratio}");
    let l: Vec<&&LinkFrame> = shown.iter().filter(|f| f.t >= 140.0).collect();
    let cs: Vec<f64> = l.iter().map(|f| { let d = f.display.as_ref().unwrap(); corr(&d.hrv_trace, &d.brain_trace) }).collect();
    let c = median(cs);
    assert!(c > 0.5, "locked trace correlation {c}");
    let d = l[0].display.as_ref().unwrap();
    assert_eq!(d.hrv_spectrum.len(), d.brain_spectrum.len());
    assert!(d.hrv_spectrum.iter().all(|v| (0.0..=1.0).contains(v)));
    let gap = median(l.iter().filter_map(|f| Some((f.brain_f_lf.v? - f.f_lf.v?).abs())).collect());
    assert!(gap < 0.01, "LF peaks apart by {gap} Hz");
    let free = run(61, 200.0, false, None, None);
    let cf = median(free.frames.iter().filter(|f| f.t >= 140.0).filter_map(|f| f.display.as_ref()).map(|d| corr(&d.hrv_trace, &d.brain_trace).abs()).collect());
    assert!(cf < c, "free {cf} locked {c}");
}
