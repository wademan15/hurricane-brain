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
    let (f, _) = run(&ch, 1, &[]);
    let c = late(&cascade(&f), 10.0);
    let deep = frac(&c, |x| x.golden.length >= 3);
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
    assert!(sh(&cb) > sh(&cq) + 0.2, "shear with beta {} without {}", sh(&cb), sh(&cq));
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
    if !cfg!(debug_assertions) {
        assert!(share < 0.15, "cascade branch {:.1} % of real time", 100.0 * share);
    }
}
