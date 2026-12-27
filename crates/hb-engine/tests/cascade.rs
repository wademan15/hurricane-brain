//! The five-stage cascade pipeline (crate::cascade) on synthetic signals: one test or more per
//! stage, plus timing, nulls and determinism.
mod common;
use common::*;
use hb_engine::m;
use hb_engine::prng::Rng;
use hb_engine::types::*;

fn cascade(frames: &[Frame]) -> Vec<&CascadeFrame> {
    frames.iter().filter_map(|f| if let Frame::Cascade(c) = f { Some(&**c) } else { None }).collect()
}

fn late<'a>(c: &[&'a CascadeFrame], from_s: f64) -> Vec<&'a CascadeFrame> {
    c.iter().filter(|f| f.t >= from_s && f.why == Reason::Ok).copied().collect()
}

fn r(f: f64, snr: f64) -> Rhythm {
    Rhythm { f, bw: 0.15, snr_db: snr }
}

fn frac<T>(v: &[T], pred: impl Fn(&T) -> bool) -> f64 {
    v.iter().filter(|x| pred(x)).count() as f64 / v.len().max(1) as f64
}

#[test]
fn sixteen_a_second_warming_then_measured_and_deterministic() {
    let ch = four((20.0 * RATE) as usize, 1.0, &[r(10.0, 12.0)], 20.0, 1);
    let (fa, _) = run(&ch, 3, &[]);
    let c = cascade(&fa);
    assert!((318..=321).contains(&c.len()), "{} frames in 20 s", c.len());
    for w in c.windows(2) {
        assert!((w[1].t - w[0].t - 1.0 / 16.0).abs() < 1e-9);
    }
    assert_eq!(c[0].why, Reason::WarmingUp);
    assert!(c[0].uniforms.eye_coherence.v.is_none());
    let ok = late(&c, 8.0);
    assert!(ok.len() > 150, "{} measured frames", ok.len());
    assert!(ok.iter().all(|f| f.uniforms.surface_drag.v.is_some() && f.uniforms.thermal_floor.v.is_some()));
    // Bit for bit on replay and whatever the push size.
    let (fb, _) = run(&ch, 3, &[]);
    let mut e = hb_engine::Engine::new(config(3, &[])).unwrap();
    let fc = run_engine(&mut e, &interleave(&ch), 4, 77);
    let j = |v: &[&CascadeFrame]| v.iter().map(|f| serde_json::to_string(f).unwrap()).collect::<Vec<_>>();
    assert_eq!(j(&c), j(&cascade(&fb)));
    assert_eq!(j(&c), j(&cascade(&fc)));
}

#[test]
fn off_switch() {
    let ch = four((6.0 * RATE) as usize, 1.0, &[], 20.0, 1);
    let (f, _) = run(&ch, 1, &[("cascade_enabled", ParamValue::Bool(false))]);
    assert!(cascade(&f).is_empty());
}

// ---- Stage 1 ---------------------------------------------------------------------------------

#[test]
fn stage1_blink_freezes_then_releases() {
    let n = (24.0 * RATE) as usize;
    let mut ch = four(n, 1.0, &[r(10.0, 12.0)], 15.0, 2);
    // A 250 uV, 300 ms blink on both frontal channels at 15 s.
    let b0 = (15.0 * RATE) as usize;
    let bl = (0.3 * RATE) as usize;
    for i in 0..bl {
        let v = 250.0 * m::sin(m::PI * i as f64 / bl as f64);
        ch[1][b0 + i] += v;
        ch[2][b0 + i] += v;
    }
    let (f, _) = run(&ch, 1, &[]);
    let c = cascade(&f);
    let during: Vec<_> = c.iter().filter(|x| x.t > 15.25 && x.t < 15.6).collect();
    assert!(!during.is_empty() && during.iter().all(|x| x.blink && x.why == Reason::Artifact), "{:?}", during.iter().map(|x| (x.t, x.why)).collect::<Vec<_>>());
    assert!(during.iter().all(|x| x.uniforms.eye_coherence.v.is_none() && x.uniforms.surface_drag.v.is_none() && x.peaks.is_empty()));
    // Released 300 ms after the blink (plus the 100 ms look-back delay).
    let after: Vec<_> = c.iter().filter(|x| x.t > 16.0 && x.t < 17.0).collect();
    assert!(after.iter().all(|x| x.why == Reason::Ok && !x.blink));
    // Before the blink nothing was gated.
    assert!(c.iter().filter(|x| x.t > 10.0 && x.t < 14.9).all(|x| x.why == Reason::Ok));
}

/// Broadband muscle: white noise, 0 to 128 Hz, on the temporal channels.
fn add_emg(ch: &mut [Vec<f64>], from: usize, to: usize, sd: f64, seed: u64) {
    let mut rng = Rng::new(seed);
    for c in [0, 3] {
        for i in from..to {
            ch[c][i] += sd * rng.normal();
        }
    }
}

#[test]
fn stage1_soft_muscle_gate_and_drag() {
    let n = (30.0 * RATE) as usize;
    // A clean scalp spectrum falls steeply above 30 Hz (chi near 2); with chi near 1 the
    // 30-100 Hz share already sits at the spec's 0.15 inflection (a calibration question).
    let mut ch = four(n, 1.8, &[r(10.0, 12.0)], 15.0, 4);
    add_emg(&mut ch, (15.0 * RATE) as usize, (22.0 * RATE) as usize, 25.0, 9);
    let (f, _) = run(&ch, 1, &[]);
    let c = cascade(&f);
    let clean = late(&c, 8.0).into_iter().filter(|x| x.t < 15.0).collect::<Vec<_>>();
    let musc = c.iter().filter(|x| x.t > 17.0 && x.t < 22.0 && x.why == Reason::Ok).collect::<Vec<_>>();
    let rest = c.iter().filter(|x| x.t > 25.0 && x.why == Reason::Ok).collect::<Vec<_>>();
    let g = |x: &&CascadeFrame| x.emg_gate.v.unwrap();
    assert!(clean.iter().all(|x| g(x) > 0.8), "clean gate min {:?}", clean.iter().map(g).fold(1.0, f64::min));
    assert!(musc.iter().all(|x| g(x) < 0.2), "muscle gate max {:?}", musc.iter().map(|x| g(x)).fold(0.0, f64::max));
    assert!(rest.iter().all(|x| g(x) > 0.8));
    // Rho and flatness both rise under muscle.
    let tp9 = |x: &&CascadeFrame| (x.emg[0].rho.v.unwrap(), x.emg[0].sfm.v.unwrap());
    let (r0, s0) = tp9(&clean[0]);
    let (r1, s1) = tp9(musc[0]);
    assert!(r0 < 0.1 && r1 > 0.2 && s1 > s0, "rho {r0} -> {r1}, sfm {s0} -> {s1}");
    // Upper tier frozen: no peak above 30 Hz and null high beta while the gate is shut.
    assert!(musc.iter().all(|x| x.peaks.iter().all(|p| p.f <= 30.0) && x.flow.beta_front.v.is_none()));
    // Drag is 1 - gate, smoothed with its 0.25 s time constant: it ramps, never steps.
    let d: Vec<f64> = c.iter().filter(|x| x.t > 14.0 && x.t < 18.0).filter_map(|x| x.uniforms.surface_drag.v).collect();
    assert!(d.last().unwrap() > &0.75);
    let raw_jump = c.iter().filter(|x| x.t > 14.0 && x.t < 18.0).filter_map(|x| x.raw.surface_drag.v).collect::<Vec<_>>().windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f64::max);
    let sm_jump = d.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f64::max);
    assert!(sm_jump < raw_jump * 0.6, "smoothed step {sm_jump} vs raw {raw_jump}");
}

#[test]
fn stage1_band_pass_takes_out_drift_and_mains() {
    // A large slow drift and 50 Hz mains on every channel leave the spectrum fit and the muscle
    // check where they were.
    let n = (20.0 * RATE) as usize;
    let base = four(n, 1.2, &[r(10.0, 12.0)], 15.0, 5);
    let mut dirty = base.clone();
    for c in dirty.iter_mut() {
        for (i, v) in c.iter_mut().enumerate() {
            let t = i as f64 / RATE;
            *v += 300.0 * m::sin(m::TAU * 0.05 * t) + 40.0 * m::sin(m::TAU * 50.0 * t);
        }
    }
    let (fa, _) = run(&base, 1, &[]);
    let (fb, _) = run(&dirty, 1, &[]);
    let a = late(&cascade(&fa), 10.0);
    let b = late(&cascade(&fb), 10.0);
    let ex = |v: &[&CascadeFrame]| v.iter().map(|x| x.aperiodic_exponent.v.unwrap()).sum::<f64>() / v.len() as f64;
    let rho = |v: &[&CascadeFrame]| v.iter().map(|x| x.emg[0].rho.v.unwrap()).sum::<f64>() / v.len() as f64;
    assert!((ex(&a) - ex(&b)).abs() < 0.1, "{} vs {}", ex(&a), ex(&b));
    assert!((rho(&b) - rho(&a)).abs() < 0.02, "mains or drift leaked into the muscle ratio: {} vs {}", rho(&b), rho(&a));
}

// ---- Stage 2 ---------------------------------------------------------------------------------

#[test]
fn stage2_fit_and_peak_refinement() {
    let ch = four((30.0 * RATE) as usize, 1.5, &[r(10.3, 14.0)], 15.0, 6);
    let (f, _) = run(&ch, 1, &[]);
    let c = late(&cascade(&f), 8.0);
    let ex = c.iter().map(|x| x.aperiodic_exponent.v.unwrap()).sum::<f64>() / c.len() as f64;
    assert!((ex - 1.5).abs() < 0.3, "exponent {ex}");
    let hits: Vec<f64> = c.iter().filter_map(|x| x.peaks.iter().find(|p| (p.f - 10.3).abs() < 0.5).map(|p| p.f)).collect();
    assert!(hits.len() as f64 > 0.8 * c.len() as f64, "alpha found in {} of {}", hits.len(), c.len());
    let mean = hits.iter().sum::<f64>() / hits.len() as f64;
    assert!((mean - 10.3).abs() < 0.1, "refined {mean}");
    // The live alpha peak follows.
    assert!(frac(&c, |x| x.iaf.v.map(|v| (v - 10.3).abs() < 0.3).unwrap_or(false)) > 0.8);
}

#[test]
fn stage2_background_alone_gives_few_peaks() {
    for (seed, chi) in [(7, 1.0), (8, 2.0), (9, 0.5)] {
        let ch = four((40.0 * RATE) as usize, chi, &[], 15.0, seed);
        let (f, _) = run(&ch, 1, &[]);
        let c = late(&cascade(&f), 8.0);
        let per = c.iter().map(|x| x.peaks.len()).sum::<usize>() as f64 / c.len() as f64;
        assert!(per < 0.25, "chi {chi}: {per} false peaks per frame");
    }
}

// ---- Stage 3 ---------------------------------------------------------------------------------

#[test]
fn stage3_golden_chain_against_chance_and_octave() {
    let gold = [4.51, 7.29, 11.80, 19.09];
    let rh: Vec<Rhythm> = gold.iter().map(|f| r(*f, 14.0)).collect();
    let ch = four((40.0 * RATE) as usize, 1.0, &rh, 20.0, 10);
    let (f, _) = run(&ch, 1, &[("cascade_landmark_ladders", ParamValue::Bool(true))]);
    let c = late(&cascade(&f), 10.0);
    let deep = frac(&c, |x| x.golden.length >= 3);
    // From your alpha peak, in series (FlameInMind's "Alpha Phi Ratios"), above chance.
    assert!(frac(&c, |x| x.alpha_golden.length >= 3) > 0.6, "alpha golden series");
    assert!(frac(&c, |x| x.alpha_golden.p.v.map(|p| p < 0.05).unwrap_or(false)) > 0.6);
    assert!(frac(&c, |x| x.alpha_octave.length >= 3) < 0.05);
    assert!(deep > 0.6, "golden chain of 3+ in {deep}");
    let sig = frac(&c, |x| x.golden.p.v.map(|p| p < 0.05).unwrap_or(false));
    assert!(sig > 0.6, "golden above chance in {sig}");
    assert!(frac(&c, |x| x.octave.length >= 3) < 0.05);
    // Chance is reported beside, and the ladder at 7.29 Hz fits.
    assert!(c.iter().all(|x| x.golden.chance.v.is_some() && x.octave.chance.v.is_some()));
    let lad = |x: &&CascadeFrame, n: &str| x.ladders.iter().find(|l| l.name == n).and_then(|l| l.score.v);
    let la = c.iter().filter_map(|x| lad(x, "a")).sum::<f64>() / c.len() as f64;
    assert!(la > 0.7, "ladder a {la}");
    // Log-golden cepstrum: q = 1 beats chance more than q_oct does.
    let ceg = c.iter().filter_map(|x| x.cepstrum_golden.excess.v).sum::<f64>() / c.len() as f64;
    let ceo = c.iter().filter_map(|x| x.cepstrum_octave.excess.v).sum::<f64>() / c.len() as f64;
    assert!(ceg > 0.5 && ceg > ceo + 0.3, "golden {ceg} octave {ceo}");
    let eye = c.iter().filter_map(|x| x.uniforms.eye_coherence.v).sum::<f64>() / c.len() as f64;
    assert!(eye > 0.3, "eye {eye}");
}

#[test]
fn stage3_octave_chain() {
    let oct = [5.0, 10.0, 20.0];
    let rh: Vec<Rhythm> = oct.iter().map(|f| r(*f, 14.0)).collect();
    let ch = four((40.0 * RATE) as usize, 1.0, &rh, 20.0, 11);
    let (f, _) = run(&ch, 1, &[]);
    let c = late(&cascade(&f), 10.0);
    assert!(frac(&c, |x| x.octave.length == 3) > 0.6);
    assert!(frac(&c, |x| x.golden.length >= 2) < 0.05);
    let ceg = c.iter().filter_map(|x| x.cepstrum_golden.excess.v).sum::<f64>() / c.len() as f64;
    let ceo = c.iter().filter_map(|x| x.cepstrum_octave.excess.v).sum::<f64>() / c.len() as f64;
    assert!(ceo > ceg, "octave {ceo} golden {ceg}");
    let eye = c.iter().filter_map(|x| x.uniforms.eye_coherence.v).sum::<f64>() / c.len() as f64;
    assert!(eye < 0.05, "eye {eye} on an octave set");
}

#[test]
fn stage3_one_alpha_is_no_cascade() {
    let ch = four((30.0 * RATE) as usize, 1.0, &[r(10.0, 14.0)], 20.0, 12);
    let (f, _) = run(&ch, 1, &[]);
    let c = late(&cascade(&f), 8.0);
    assert!(c.iter().all(|x| x.golden.index.v.unwrap_or(0.0) == 0.0 || x.golden.length >= 2));
    let eye = c.iter().filter_map(|x| x.uniforms.eye_coherence.v).sum::<f64>() / c.len() as f64;
    assert!(eye < 0.05, "eye {eye}");
}

// ---- Stage 4 ---------------------------------------------------------------------------------

/// The same alpha process on left and right with a lag, plus independent backgrounds.
fn lagged_pair(n: usize, lag: usize, seed: u64) -> Vec<Vec<f64>> {
    let mut rng = Rng::new(seed);
    let src = synth(n + lag, 0.0, &[], 1.0, &mut rng);
    // Band-limit the source to alpha by synthesizing it as a rhythm on a quiet floor instead.
    let alpha = synth(n + lag, 3.0, &[Rhythm { f: 10.0, bw: 0.5, snr_db: 30.0 }], 12.0, &mut rng);
    let _ = src;
    let mut ch = four(n, 1.0, &[], 6.0, seed + 100);
    for i in 0..n {
        ch[0][i] += alpha[i + lag];
        ch[1][i] += alpha[i + lag];
        ch[2][i] += alpha[i];
        ch[3][i] += alpha[i];
    }
    ch
}

#[test]
fn stage4_lagged_synchrony_balance_and_flow() {
    let n = (20.0 * RATE) as usize;
    let lagged = lagged_pair(n, 6, 13);
    let (f, _) = run(&lagged, 1, &[]);
    let c = late(&cascade(&f), 8.0);
    let w = c.iter().filter_map(|x| x.flow.wpli_lr.v).sum::<f64>() / c.len() as f64;
    let wc = c.iter().filter_map(|x| x.flow.wpli_chance.v).sum::<f64>() / c.len() as f64;
    assert!(w > 0.7 && wc < 0.5, "wPLI {w} chance {wc}");
    assert!(c.iter().all(|x| x.flow.balance.v.unwrap() > 0.7));
    // Independent hemispheres: low lagged synchrony.
    let indep = four(n, 1.0, &[Rhythm { f: 10.0, bw: 0.5, snr_db: 20.0 }], 15.0, 14);
    let (fi, _) = run(&indep, 1, &[]);
    let ci = late(&cascade(&fi), 8.0);
    let wi = ci.iter().filter_map(|x| x.flow.wpli_lr.v).sum::<f64>() / ci.len() as f64;
    assert!(wi < w - 0.3, "independent {wi} vs lagged {w}");
    // Flow: frontal high beta raises shear.
    let mut beta = four(n, 1.0, &[Rhythm { f: 10.0, bw: 0.5, snr_db: 15.0 }], 15.0, 15);
    let ex = four(n, 0.0, &[Rhythm { f: 25.0, bw: 2.0, snr_db: 25.0 }], 10.0, 16);
    for c in [1, 2] {
        for i in 0..n {
            beta[c][i] += ex[c][i];
        }
    }
    let (fb, _) = run(&beta, 1, &[]);
    let cb = late(&cascade(&fb), 8.0);
    let (fq, _) = run(&four(n, 1.0, &[Rhythm { f: 10.0, bw: 0.5, snr_db: 15.0 }], 15.0, 15), 1, &[]);
    let cq = late(&cascade(&fq), 8.0);
    let sh = |v: &[&CascadeFrame]| v.iter().filter_map(|x| x.raw.wind_shear.v).sum::<f64>() / v.len() as f64;
    assert!(sh(&cb) > sh(&cq) + 0.1, "shear with beta {} without {}", sh(&cb), sh(&cq));
}

// ---- Stage 5 ---------------------------------------------------------------------------------

/// Alpha at 10 Hz, and 20 Hz whose phase is locked 1:2 to alpha's (or independent).
fn octave_signal(n: usize, locked: bool, seed: u64) -> Vec<Vec<f64>> {
    let mut rng = Rng::new(seed);
    // White floor 40 dB under the rhythm: the phase is the rhythm's, not a slow drift's.
    let alpha = synth(n, 0.0, &[Rhythm { f: 10.0, bw: 0.3, snr_db: 40.0 }], 12.0, &mut rng);
    let other = synth(n, 0.0, &[Rhythm { f: 20.0, bw: 0.6, snr_db: 40.0 }], 6.0, &mut rng);
    let pha = hb_test_phase(&alpha);
    let pho = hb_test_phase(&other);
    let mut ch = four(n, 1.0, &[], 4.0, seed + 1);
    for c in ch.iter_mut() {
        for i in 0..n {
            let ph = if locked { 2.0 * pha[i] + 0.4 } else { pho[i] };
            c[i] += alpha[i] + 6.0 * m::cos(ph);
        }
    }
    ch
}

/// Phase of a narrow-band signal from its FFT analytic signal (test helper only).
fn hb_test_phase(x: &[f64]) -> Vec<f64> {
    use hb_engine::dsp::fft::{next_pow2, Fft, C};
    let n = next_pow2(x.len());
    let fft = Fft::new(n);
    let mut b: Vec<C> = (0..n).map(|i| C::new(*x.get(i).unwrap_or(&0.0), 0.0)).collect();
    fft.forward(&mut b);
    for k in 1..n / 2 {
        b[k] = b[k].scale(2.0);
    }
    for k in n / 2 + 1..n {
        b[k] = C::default();
    }
    fft.inverse(&mut b);
    b[..x.len()].iter().map(|z| m::atan2(z.im, z.re)).collect()
}

#[test]
fn stage5_octave_phase_locking_against_shifts() {
    let n = (30.0 * RATE) as usize;
    let (fc, _) = run(&octave_signal(n, true, 20), 1, &[]);
    let (fu, _) = run(&octave_signal(n, false, 20), 1, &[]);
    let pick = |v: &[&CascadeFrame]| -> Vec<f64> {
        v.iter().filter_map(|x| x.pac.iter().find(|t| (t.f_lo - 10.0).abs() < 0.6 && t.ppl_p.v.is_some()).map(|t| t.ppl_p.v.unwrap())).collect()
    };
    let c = pick(&late(&cascade(&fc), 15.0));
    let u = pick(&late(&cascade(&fu), 15.0));
    assert!(c.len() > 100 && u.len() > 100, "{} {}", c.len(), u.len());
    let sc = frac(&c, |p| *p < 0.05);
    let su = frac(&u, |p| *p < 0.05);
    assert!(sc > 0.7 && su < 0.3, "locked significant in {sc}, independent in {su}");
    // Octave tiers sit on the live alpha: alpha/4 .. 4 alpha; dPAC is reported with its chance.
    let any = late(&cascade(&fc), 15.0)[0];
    let fs: Vec<f64> = any.pac.iter().map(|t| t.f_lo).collect();
    assert!((fs[0] - 2.5).abs() < 0.3 && (fs[2] - 10.0).abs() < 0.3, "{fs:?}");
    assert!(any.pac.iter().filter(|t| t.f_hi < 30.0).all(|t| t.dpac.v.is_some() && t.chance.v.is_some()));
    assert!(any.octave_cascade.v.is_some());
}

/// Phone budget (spec 11): the cascade branch's share of the engine's time, natively. Printed;
/// fails only if the branch costs more than 15 % of real time natively in a release build.
#[test]
fn cpu_budget() {
    let secs = 60.0;
    let ch = four((secs * RATE) as usize, 1.5, &[r(6.18, 12.0), r(10.0, 12.0), r(16.18, 10.0)], 15.0, 30);
    let data = interleave(&ch);
    let time = |on: bool| {
        let mut e = hb_engine::Engine::new(config(1, &[("cascade_enabled", ParamValue::Bool(on))])).unwrap();
        let t0 = std::time::Instant::now();
        let _ = run_engine(&mut e, &data, 4, 64);
        t0.elapsed().as_secs_f64()
    };
    let off = time(false);
    let on = time(true);
    let no_cx = {
        let mut e = hb_engine::Engine::new(config(1, &[("cascade_enabled", ParamValue::Bool(false)), ("depth_complexity", ParamValue::Bool(false))])).unwrap();
        let t0 = std::time::Instant::now();
        let _ = run_engine(&mut e, &data, 4, 64);
        t0.elapsed().as_secs_f64()
    };
    println!("complexity measures (LZ, MSE, Higuchi): {:.1} % of real time", 100.0 * (off - no_cx) / secs);
    let share = (on - off) / secs;
    println!("engine {:.2} s without the cascade branch, {:.2} s with, for {secs} s of data: branch = {:.1} % of real time", off, on, 100.0 * share);
    let knee = {
        let mut e = hb_engine::Engine::new(config(1, &[("cascade_aperiodic", ParamValue::Str("knee".to_string()))])).unwrap();
        let t0 = std::time::Instant::now();
        let _ = run_engine(&mut e, &data, 4, 64);
        t0.elapsed().as_secs_f64()
    };
    let knee_share = (knee - off) / secs;
    println!("with the knee background: branch = {:.1} % of real time", 100.0 * knee_share);
    if !cfg!(debug_assertions) {
        assert!(share < 0.15, "cascade branch {:.1} % of real time", 100.0 * share);
        assert!(knee_share < 0.15, "cascade branch with knee {:.1} % of real time", 100.0 * knee_share);
    }
}

// ---- Stage 2 background model: straight line against the Lorentzian knee ----

fn synth_pts(seed: u64, fk: f64, chi: f64, peaks: &[(f64, f64)]) -> (Vec<(f64, f64, f64)>, impl Fn(f64) -> f64) {
    let mut s = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
    let mut nrm = move || {
        let mut u = || {
            s = s.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((s >> 11) as f64 + 0.5) / (1u64 << 53) as f64
        };
        let (a, b) = (u(), u());
        (-2.0 * a.ln()).sqrt() * (2.0 * std::f64::consts::PI * b).cos()
    };
    let bg = move |f: f64| 1e3 / (fk.powf(chi) + f.powf(chi));
    let mut pts = vec![];
    let mut k = 8;
    while (k as f64) * 0.125 <= 45.0 {
        let f = k as f64 * 0.125;
        let pk: f64 = peaks.iter().map(|(c, a)| a * (-(f - c) * (f - c) / (2.0 * 0.4 * 0.4)).exp()).sum();
        let pw = bg(f) * (1.0 + pk) * (0.25 * nrm()).exp();
        pts.push((f.log10(), pw.log10(), 1.0 / f));
        k += 1;
    }
    (pts, bg)
}

/// Background error (dB) at a few frequencies and spurious 4x crossings away from the planted peaks.
fn judge(ap: &hb_engine::cascade::Aperiodic, pts: &[(f64, f64, f64)], bg: &dyn Fn(f64) -> f64, peaks: &[(f64, f64)]) -> (f64, usize, f64) {
    let err = [2.0, 5.0, 10.0, 20.0, 40.0].iter().map(|f| (10.0 * (ap.background(*f) / bg(*f)).log10()).abs()).fold(0.0, f64::max);
    let spurious = pts
        .iter()
        .filter(|(x, y, _)| {
            let f = 10f64.powf(*x);
            peaks.iter().all(|(c, _)| (f - c).abs() > 2.0) && 10f64.powf(*y) / ap.background(f) >= 4.0
        })
        .count();
    let f10 = 10.0;
    let ratio = 10f64.powf(pts.iter().min_by(|a, b| (10f64.powf(a.0) - f10).abs().total_cmp(&(10f64.powf(b.0) - f10).abs())).unwrap().1) / ap.background(f10);
    (err, spurious, ratio)
}

#[test]
fn stage2_knee_fit_against_the_line() {
    use hb_engine::cascade::fit_aperiodic;
    let peaks = [(10.0, 8.0), (16.18, 3.0)];
    let mut rows = vec![];
    for (name, fk, chi) in [("pure 1/f^1.5", 0.0, 1.5), ("knee 4 Hz, chi 2", 4.0, 2.0), ("knee 8 Hz, chi 2.5", 8.0, 2.5)] {
        let (mut el, mut ek, mut sl, mut sk, mut rl, mut rk, mut xl, mut xk, mut kk) = (0.0, 0.0, 0, 0, 0.0, 0.0, 0.0, 0.0, 0.0);
        let n = 20;
        for seed in 0..n {
            let (pts, bg) = synth_pts(100 + seed, fk, chi, &peaks);
            let lin = fit_aperiodic(&pts, false, None);
            let kn = fit_aperiodic(&pts, true, None);
            let (e1, s1, r1) = judge(&lin, &pts, &bg, &peaks);
            let (e2, s2, r2) = judge(&kn, &pts, &bg, &peaks);
            el += e1 / n as f64;
            ek += e2 / n as f64;
            sl += s1;
            sk += s2;
            rl += r1 / n as f64;
            rk += r2 / n as f64;
            xl += lin.exponent / n as f64;
            xk += kn.exponent / n as f64;
            kk += kn.knee_hz / n as f64;
            assert!(kn.rms <= lin.rms + 0.01, "{name}: knee rms {} line {}", kn.rms, lin.rms);
        }
        let truth = 1.0 + 8.0;
        println!("| {name} | line: worst bg error {el:.1} dB, chi {xl:.2}, spurious {sl}, 10 Hz ratio {rl:.1} | knee: worst bg error {ek:.1} dB, chi {xk:.2}, knee {kk:.1} Hz, spurious {sk}, 10 Hz ratio {rk:.1} | true ratio {truth:.0} |");
        rows.push((name, el, ek, sl, sk));
    }
    // Pure power law: both fits close; the knee fit no worse.
    assert!(rows[0].1 < 2.0 && rows[0].2 < 2.0);
    // With a knee the line is badly off somewhere in 1 to 45 Hz; the knee fit stays close.
    for r in &rows[1..] {
        assert!(r.2 < 2.0, "{}: knee fit error {}", r.0, r.2);
        assert!(r.1 > 2.0 * r.2, "{}: line {} knee {}", r.0, r.1, r.2);
        assert!(r.4 <= r.3, "{}: spurious knee {} line {}", r.0, r.4, r.3);
    }
}

#[test]
fn stage2_knee_option_runs_end_to_end() {
    let ch = four((14.0 * RATE) as usize, 1.5, &[r(10.3, 14.0)], 15.0, 6);
    let (fk, _) = run(&ch, 1, &[("cascade_aperiodic", ParamValue::Str("knee".to_string()))]);
    let ck = late(&cascade(&fk), 8.0);
    assert!(!ck.is_empty());
    assert!(ck.iter().all(|c| c.aperiodic_knee_hz.v.is_some() && c.aperiodic_rms_db.v.is_some()));
    // Alpha is still found with the knee background.
    assert!(frac(&ck, |x| x.peaks.iter().any(|p| (p.f - 10.3).abs() < 0.5)) > 0.8);
    let (fl, _) = run(&ch, 1, &[]);
    assert!(cascade(&fl).iter().all(|c| c.aperiodic_knee_hz.v.is_none()));
}

#[test]
fn stage2_ears_only_spectrum_option() {
    // Alpha on the ear channels only; the frontal pair carries only background.
    let n = (14.0 * RATE) as usize;
    let mut ch = four(n, 1.5, &[], 15.0, 9);
    let ear = four(n, 1.5, &[r(10.3, 14.0)], 15.0, 9);
    ch[0] = ear[0].clone();
    ch[3] = ear[3].clone();
    let (fe, _) = run(&ch, 1, &[("cascade_spectrum", ParamValue::Str("ears".to_string()))]);
    let (fa, _) = run(&ch, 1, &[]);
    let ratio = |f: &[Frame]| {
        let c = late(&cascade(f), 8.0);
        c.iter().filter_map(|x| x.peaks.iter().find(|p| (p.f - 10.3).abs() < 0.5).map(|p| p.ratio)).sum::<f64>() / c.len() as f64
    };
    let (re, ra) = (ratio(&fe), ratio(&fa));
    assert!(re > 1.3 * ra, "ears {re} all {ra}");
}

// ---- FlameInMind's own readouts (docs/research/flameinmind-video-audit.md) ---------------------

#[test]
fn fim_alpha_octave_series_and_landmarks_off_by_default() {
    let oct = [5.0, 10.0, 20.0];
    let rh: Vec<Rhythm> = oct.iter().map(|f| r(*f, 14.0)).collect();
    let ch = four((30.0 * RATE) as usize, 1.5, &rh, 20.0, 41);
    let (f, _) = run(&ch, 1, &[]);
    let c = late(&cascade(&f), 10.0);
    assert!(frac(&c, |x| x.alpha_octave.length >= 3) > 0.6, "octave series from alpha");
    assert!(frac(&c, |x| x.alpha_octave.p.v.map(|p| p < 0.05).unwrap_or(false)) > 0.6);
    assert!(frac(&c, |x| x.alpha_golden.length >= 3) < 0.05);
    let oi = c.iter().filter_map(|x| x.raw.octave_intensity.v).sum::<f64>() / c.len() as f64;
    let ei = c.iter().filter_map(|x| x.raw.eye_coherence.v).sum::<f64>() / c.len() as f64;
    assert!(oi > 0.2 && oi > ei + 0.15, "octave {oi} eye {ei}");
    assert!(c.iter().all(|x| x.ladders.len() == 1 && x.ladders[0].name == "iaf"));
}

#[test]
fn fim_alpha_sync_dominance_and_symmetry() {
    let n = (20.0 * RATE) as usize;
    // Same alpha both sides, left stronger.
    let mut same = four(n, 1.5, &[r(10.0, 12.0)], 15.0, 51);
    let strong = four(n, 1.5, &[r(10.0, 20.0)], 15.0, 52);
    same[0] = strong[0].iter().map(|v| 1.6 * v).collect();
    let (fs, _) = run(&same, 1, &[]);
    let cs = late(&cascade(&fs), 8.0);
    assert!(frac(&cs, |x| x.hemispheres.alpha_sync.v == Some(1.0)) > 0.8);
    assert!(frac(&cs, |x| x.hemispheres.alpha_dominance.v.map(|d| d > 0.2).unwrap_or(false)) > 0.8);
    // Different alpha each side: no sync, lower spectrum symmetry.
    let mut diff = four(n, 1.5, &[r(9.0, 14.0)], 15.0, 53);
    let other = four(n, 1.5, &[r(11.5, 14.0)], 15.0, 54);
    diff[3] = other[3].clone();
    let (fd, _) = run(&diff, 1, &[]);
    let cd = late(&cascade(&fd), 8.0);
    assert!(frac(&cd, |x| x.hemispheres.alpha_sync.v == Some(0.0)) > 0.8);
    let sym = |v: &[&CascadeFrame]| v.iter().filter_map(|x| x.hemispheres.spectrum_symmetry_pct.v).sum::<f64>() / v.len() as f64;
    let (ok_same, _) = run(&four(n, 1.5, &[r(10.0, 14.0)], 15.0, 55), 1, &[]);
    let s_same = sym(&late(&cascade(&ok_same), 8.0));
    let s_diff = sym(&cd);
    assert!(s_same > s_diff + 5.0, "symmetry same {s_same} different {s_diff}");
}

#[test]
fn fim_in_the_flow_back_over_front() {
    let n = (20.0 * RATE) as usize;
    // Back: big alpha and theta; front: small and flat.
    let mut ch = four(n, 1.5, &[r(6.0, 14.0), r(10.0, 16.0)], 20.0, 61);
    let quiet = four(n, 1.5, &[], 6.0, 62);
    ch[1] = quiet[1].clone();
    ch[2] = quiet[2].clone();
    let (f, _) = run(&ch, 1, &[]);
    let c = late(&cascade(&f), 8.0);
    assert!(frac(&c, |x| x.in_the_flow.size_ratio_db.v.map(|d| d > 6.0).unwrap_or(false)) > 0.9);
    assert!(frac(&c, |x| x.in_the_flow.theta_hz.v.map(|t| (t - 6.0).abs() < 0.5).unwrap_or(false)) > 0.7);
    let fsum = c.iter().filter_map(|x| x.in_the_flow.summary.v).sum::<f64>() / c.len() as f64;
    // Reverse: busy front, quiet back.
    let mut rv = four(n, 1.5, &[r(10.0, 8.0)], 6.0, 63);
    let busy = four(n, 1.5, &[r(22.0, 10.0)], 25.0, 64);
    rv[1] = busy[1].clone();
    rv[2] = busy[2].clone();
    let (fr, _) = run(&rv, 1, &[]);
    let cr = late(&cascade(&fr), 8.0);
    let rsum = cr.iter().filter_map(|x| x.in_the_flow.summary.v).sum::<f64>() / cr.len() as f64;
    assert!(fsum > rsum + 0.2, "flow {fsum} reverse {rsum}");
    let sh = |v: &[&CascadeFrame]| v.iter().filter_map(|x| x.raw.wind_shear.v).sum::<f64>() / v.len() as f64;
    assert!(sh(&cr) > sh(&c) + 0.3);
}

#[test]
fn fim_contact_noise_percent() {
    let n = (10.0 * RATE) as usize;
    let mut ch = four(n, 1.5, &[r(10.0, 12.0)], 15.0, 71);
    let (f, _) = run(&ch, 1, &[]);
    let c = late(&cascade(&f), 5.0);
    assert!(frac(&c, |x| x.emg.len() == 4 && x.emg.iter().all(|e| e.noise_ok && e.noise_pct.v.unwrap() < 10.0)) > 0.9);
    // Broadband hiss on one channel (a loose electrode): that channel over 10 %, the rest fine.
    let hiss = four(n, 0.0, &[], 40.0, 72);
    for i in 0..n {
        ch[2][i] += hiss[2][i];
    }
    let (fh, _) = run(&ch, 1, &[]);
    let ch2 = late(&cascade(&fh), 5.0);
    assert!(frac(&ch2, |x| x.emg.len() == 4 && !x.emg[2].noise_ok && x.emg[0].noise_ok) > 0.9);
}

/// The back sensors read stronger than the forehead on nearly everyone, so the quiet forehead
/// reading is held against the wearer's own first minute: nothing in that minute, about nothing
/// when nothing changes, and the size of the change when the forehead really quietens.
#[test]
fn quiet_forehead_is_measured_against_the_first_minute() {
    let n = (150.0 * RATE) as usize;
    let base = |seed: u64| {
        let mut ch = four(n, 1.0, &[r(10.0, 12.0)], 12.0, seed);
        for c in [1, 2] {
            ch[c].iter_mut().for_each(|v| *v *= 0.5);
        }
        ch
    };
    let quiet = |ch: &[Vec<f64>], from: f64| -> Vec<f64> {
        let (f, _) = run(ch, 1, &[]);
        cascade(&f).iter().filter(|c| c.t >= from).filter_map(|c| c.in_the_flow.quiet_db.v).collect()
    };
    let same = quiet(&base(5), 0.0);
    assert!(!same.is_empty());
    println!("nothing changes: over 0.5 dB in {:.3} of readings", frac(&same, |v| *v > 0.5));
    assert!(frac(&same, |v| *v > 0.5) < 0.1);

    let mut ch = base(5);
    let from = (75.0 * RATE) as usize;
    for c in [1, 2] {
        ch[c][from..].iter_mut().for_each(|v| *v *= 0.5); // 6 dB
    }
    let (f, _) = run(&ch, 1, &[]);
    let c = cascade(&f);
    assert!(c.iter().filter(|c| c.t < 60.0).all(|c| c.in_the_flow.quiet_db.v.is_none()), "a value inside the reference minute");
    let after = quiet(&ch, 95.0);
    let mean = after.iter().sum::<f64>() / after.len() as f64;
    println!("forehead 6 dB quieter: read {mean:.1} dB past the first minute");
    assert!(mean > 3.0 && mean < 6.5 && frac(&after, |v| *v > 0.5) > 0.95);
    // Everything 6 dB weaker, back included, is a contact or gain change and not a quiet forehead.
    let mut all = base(5);
    for c in 0..4 {
        all[c][from..].iter_mut().for_each(|v| *v *= 0.5);
    }
    let gain = quiet(&all, 95.0);
    assert!(frac(&gain, |v| *v > 0.5) < 0.1);
}

/// A session that begins later takes its reference from there.
#[test]
fn a_new_session_takes_a_new_first_minute() {
    let ch = four((100.0 * RATE) as usize, 1.0, &[r(10.0, 12.0)], 12.0, 6);
    let mut e = hb_engine::Engine::new(config(1, &[])).unwrap();
    let data = interleave(&ch);
    let cut = (80.0 * RATE) as usize * 4;
    let a = run_engine(&mut e, &data[..cut], 4, 64);
    assert!(cascade(&a).iter().any(|c| c.in_the_flow.quiet_db.v.is_some()));
    e.begin_rest(80.0);
    let b = run_engine(&mut e, &data[cut..], 4, 64);
    assert!(cascade(&b).iter().filter(|c| c.t >= 80.0).all(|c| c.in_the_flow.quiet_db.v.is_none()));
}
