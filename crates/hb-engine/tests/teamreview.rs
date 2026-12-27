//! Team review, 1 December 2026: the wave frame, the five small frame fields, chance A that
//! holds still, the scoring range, and lagged locking between sites. Each test plants a known
//! thing and checks the frame against it, or plants nothing and checks for nothing.

mod common;
use common::*;
use hb_engine::m;
use hb_engine::prng::Rng;
use hb_engine::types::*;
use hb_engine::Engine;

fn wave(frames: &[Frame]) -> Vec<&WaveFrame> {
    frames.iter().filter_map(|f| if let Frame::Wave(w) = f { Some(w) } else { None }).collect()
}

/// A sinusoid of `amp` microvolts at `f` on every channel, on a small 1/f background.
fn sine_on_bg(secs: f64, f: f64, amp: f64, bg_uv: f64, seed: u64) -> Vec<Vec<f64>> {
    let n = (secs * RATE) as usize;
    let mut ch = four(n, 1.5, &[], bg_uv, seed);
    for c in ch.iter_mut() {
        for (i, v) in c.iter_mut().enumerate() {
            *v += amp * m::sin(m::TAU * f * i as f64 / RATE);
        }
    }
    ch
}

/// Every sample of every wave frame of one channel after `from_t`, with its session time.
fn trace(w: &[&WaveFrame], name: &str, from_t: f64) -> Vec<(f64, f64)> {
    let mut out = Vec::new();
    for f in w {
        let c = f.channels.iter().find(|c| c.name == name).unwrap();
        let n = c.uv.len();
        for (j, v) in c.uv.iter().enumerate() {
            let t = f.t - (n - 1 - j) as f64 / f.rate_hz;
            if t >= from_t {
                out.push((t, *v as f64));
            }
        }
    }
    out
}

#[test]
fn wave_frames_carry_the_planted_signal_at_the_right_time() {
    let ch = sine_on_bg(30.0, 10.0, 20.0, 2.0, 5);
    let (frames, e) = run(&ch, 1, &[]);
    let w = wave(&frames);
    // 8 a second from the first full frame; 16 samples at 128 Hz; held 0.75 s.
    assert!(w.len() >= 8 * 28 && w.len() <= 8 * 30, "{}", w.len());
    for pair in w.windows(2) {
        assert!((pair[1].t - pair[0].t - 0.125).abs() < 1e-9);
    }
    let last = w.last().unwrap();
    assert_eq!(last.kind, WaveKind::Wave);
    assert_eq!(last.rate_hz, 128.0);
    assert!((last.delay_s - 193.0 / 256.0).abs() < 1e-9, "{}", last.delay_s);
    assert_eq!(last.channels.len(), 4);
    assert!(last.pulse.is_empty());
    for c in &last.channels {
        assert_eq!(c.why, Reason::Ok, "{}", c.name);
        assert_eq!(c.uv.len(), 16);
        assert!(c.gated.is_empty(), "{:?}", c.gated);
    }
    // Against the planted sinusoid at each sample's own time: the low-pass adds no shift,
    // the high-pass leads by a few degrees at 10 Hz, the background is 2 uV.
    let tr = trace(&w, "TP9", 12.0);
    assert!(tr.len() > 2000);
    let err = m::sqrt(tr.iter().map(|(t, v)| (v - 20.0 * m::sin(m::TAU * 10.0 * t)).powi(2)).sum::<f64>() / tr.len() as f64);
    let rms = m::sqrt(tr.iter().map(|(_, v)| v * v).sum::<f64>() / tr.len() as f64);
    println!("wave: rms {rms:.2} uV (planted 14.14 + 2 background), error against the planted sinusoid {err:.2} uV rms");
    assert!((rms - m::sqrt(200.0 + 4.0)).abs() < 0.5, "{rms}");
    assert!(err < 2.6, "{err}");
    // A quarter-cycle shift (25 ms) would give an error of 20 uV rms; check the timing directly.
    let shifted = m::sqrt(tr.iter().map(|(t, v)| (v - 20.0 * m::sin(m::TAU * 10.0 * (t - 1.0 / 128.0))).powi(2)).sum::<f64>() / tr.len() as f64);
    assert!(shifted > err + 3.0, "one output sample of shift must show: {shifted} vs {err}");
    assert_eq!(e.param_struct().wave_hold_s, 0.75);
}

#[test]
fn wave_low_pass_keeps_39_hz_and_removes_55_hz() {
    let amp_at = |f: f64| {
        let ch = sine_on_bg(20.0, f, 20.0, 1.0, 6);
        // Mains fixed at 60 so that the notch is away from both test frequencies. 39 Hz and not 40,
        // because a pure 40.0 Hz line is one of the headset's own and is removed (`device_lines_hz`).
        let mut cfg = config(1, &[]);
        cfg.mains_hz = Some(60);
        let mut e = Engine::new(cfg).unwrap();
        let frames = run_engine(&mut e, &interleave(&ch), 4, 12);
        let tr = trace(&wave(&frames), "TP10", 10.0);
        m::sqrt(2.0 * tr.iter().map(|(_, v)| v * v).sum::<f64>() / tr.len() as f64)
    };
    let (a39, a55) = (amp_at(39.0), amp_at(55.0));
    println!("wave low-pass: 20 uV at 39 Hz reads {a39:.2} uV, at 55 Hz {a55:.2} uV (1 uV of background in both)");
    assert!((a39 - 20.0).abs() < 1.0, "{a39}");
    // What is left is the background (1 uV rms, 1.4 as an amplitude), not the 55 Hz line.
    assert!(a55 < 2.0, "{a55}");
}

#[test]
fn wave_marks_a_blink_from_its_start_and_only_on_the_frontal_pair() {
    let n = (40.0 * RATE) as usize;
    let mut ch = four(n, 1.5, &[Rhythm { f: 10.0, bw: 0.4, snr_db: 10.0 }], 10.0, 61);
    let s0 = (30.0 * RATE) as usize;
    let len = (0.3 * RATE) as usize;
    for i in s0..s0 + len {
        let v = 150.0 * m::sin(m::PI * (i - s0) as f64 / len as f64);
        ch[1][i] += v;
        ch[2][i] += v;
    }
    let (frames, _) = run(&ch, 1, &[]);
    let w = wave(&frames);
    // Per output sample of AF7 around the blink: is it inside a blink range?
    let mut marked: Vec<(f64, bool, f64)> = Vec::new();
    let mut tp9_blink = false;
    for f in &w {
        for c in &f.channels {
            for g in &c.gated {
                assert!(g.from < g.to && g.to as usize <= c.uv.len(), "{g:?}");
                if c.name == "TP9" && g.kind == ArtifactKind::Blink {
                    tp9_blink = true;
                }
            }
        }
        let c = f.channels.iter().find(|c| c.name == "AF7").unwrap();
        if c.uv.is_empty() {
            continue;
        }
        for j in 0..c.uv.len() {
            let t = f.t - (c.uv.len() - 1 - j) as f64 / f.rate_hz;
            if (29.0..32.0).contains(&t) {
                let b = c.gated.iter().any(|g| g.kind == ArtifactKind::Blink && (g.from as usize) <= j && j < g.to as usize);
                marked.push((t, b, c.uv[j] as f64));
            }
        }
    }
    let on: Vec<f64> = marked.iter().filter(|m| m.1).map(|m| m.0).collect();
    let (first, last) = (on.first().copied().expect("blink marked"), on.last().copied().unwrap());
    println!("blink 30.00 to 30.30 s: marked from {first:.3} to {last:.3} s; peak in the trace {:.0} uV", marked.iter().map(|m| m.2).fold(0.0, f64::max));
    // The mark starts before the blink does (padding), which a frame sent at once could not do.
    assert!(first <= 30.0 && first > 29.3, "{first}");
    assert!(last >= 30.3 && last < 31.2, "{last}");
    // The blink itself is in the trace, not removed.
    assert!(marked.iter().map(|m| m.2).fold(0.0, f64::max) > 100.0);
    assert!(!tp9_blink, "a blink must not be marked on a temporal channel");
}

#[test]
fn wave_is_empty_with_a_reason_for_a_channel_that_is_not_usable() {
    let n = (20.0 * RATE) as usize;
    let mut ch = four(n, 1.5, &[], 10.0, 7);
    // TP10 off the head from 10 s: a flat line.
    for v in ch[3][(10.0 * RATE) as usize..].iter_mut() {
        *v = 0.0;
    }
    let (frames, _) = run(&ch, 1, &[]);
    let w = wave(&frames);
    let first = w.first().unwrap();
    // The first frames come before the gating detectors have a reference: no trace yet.
    assert!(first.channels.iter().all(|c| c.uv.is_empty() && c.why == Reason::WarmingUp), "{:?}", first.channels.iter().map(|c| c.why).collect::<Vec<_>>());
    let at = |t: f64| w.iter().find(|f| f.t >= t).unwrap();
    let tp10 = |f: &WaveFrame| f.channels.iter().find(|c| c.name == "TP10").unwrap().clone();
    assert_eq!(tp10(at(8.0)).uv.len(), 16);
    let late = tp10(at(13.0));
    assert!(late.uv.is_empty() && late.gated.is_empty());
    assert_eq!(late.why, Reason::BadContact);
    // The other channels are untouched.
    assert_eq!(at(13.0).channels[0].uv.len(), 16);
    // Never a frame that is neither a trace nor a reason.
    for f in &w {
        for c in &f.channels {
            assert!((c.uv.len() == 16 && c.why == Reason::Ok) || (c.uv.is_empty() && c.why != Reason::Ok), "{} at {}", c.name, f.t);
            assert!(c.uv.iter().all(|v| v.is_finite()));
        }
    }
}

#[test]
fn wave_can_be_switched_off_and_frames_drain_in_production_order() {
    let ch = sine_on_bg(12.0, 10.0, 20.0, 2.0, 5);
    let (frames, _) = run(&ch, 1, &[("wave_enabled", ParamValue::Bool(false))]);
    assert!(wave(&frames).is_empty());
    let mut e = Engine::new(config(1, &[])).unwrap();
    let data = interleave(&ch);
    for (k, chunk) in data.chunks(12 * 4).enumerate() {
        e.push_eeg(k as u64 * 12, chunk);
        let d = e.drain();
        assert!(d.windows(2).all(|p| p[0].order_t() <= p[1].order_t()), "a drain out of production order");
    }
}

fn phi_session(secs: f64, seed: u64) -> Vec<Vec<f64>> {
    let rh = [Rhythm { f: 10.0 / phi(), bw: 0.3, snr_db: 12.0 }, Rhythm { f: 10.0, bw: 0.3, snr_db: 12.0 }];
    four((secs * RATE) as usize, 1.5, &rh, 10.0, seed)
}

#[test]
fn the_new_slow_frame_fields_agree_with_the_ones_they_come_from() {
    let (frames, e) = run(&phi_session(90.0, 21), 3, &[]);
    let s = slow(&frames);
    let last = *s.last().unwrap();
    assert_eq!(last.engine_version, hb_engine::ENGINE_VERSION);
    assert_eq!(last.param_id, e.param_id());
    assert_eq!(last.param_id.len(), 16);
    // A different parameter set has a different id; the same set the same one.
    let other = Engine::new(config(3, &[("tolerance", ParamValue::Num(0.02))])).unwrap();
    assert_ne!(other.param_id(), e.param_id());
    assert_eq!(Engine::new(config(9, &[])).unwrap().param_id(), e.param_id());

    let (mut heights, mut nulls) = (0, 0);
    for f in &s {
        for tr in &f.tracks {
            assert_eq!(tr.heights.len(), f.spectra.len());
            for (h, sp) in tr.heights.iter().zip(f.spectra.iter()) {
                assert_eq!(h.site, sp.site);
                match h.height_db.v {
                    Some(v) => {
                        assert!(v > 0.0 && sp.why == Reason::Ok);
                        heights += 1;
                    }
                    None => {
                        assert_eq!(h.height_db.why, if sp.why == Reason::Ok { Reason::NotConfirmed } else { sp.why });
                        nulls += 1;
                    }
                }
            }
            // The height at the track's own site is the track's height.
            if let Some(v) = tr.height_db.v {
                let own = tr.heights.iter().find(|h| h.site == tr.site).unwrap();
                assert_eq!(own.height_db.v, Some(v), "track {} at {}", tr.id, f.t);
            }
            assert_eq!(tr.low_confidence, tr.freq.v.or(tr.freq_integrated.v).unwrap() < 2.0);
        }
        for pr in &f.pairs {
            let (x, sx) = (pr.log_ratio.v.unwrap(), pr.log_ratio.se.unwrap());
            assert!((pr.ratio.v.unwrap() - x.exp()).abs() < 1e-12);
            assert!((pr.ratio.se.unwrap() - x.exp() * sx).abs() < 1e-12);
        }
        for c in [&f.cascades.phi, &f.cascades.octave] {
            let lv = &c.chance.a;
            match (lv.ref_closeness.v, c.closeness.v, c.excess_a.v) {
                (Some(r), Some(cl), Some(ex)) => {
                    assert!((0.0..=1.0).contains(&r));
                    let want = if r < 1.0 && cl > r { (cl - r) / (1.0 - r) } else { 0.0 };
                    assert!((ex - want).abs() < 1e-12, "excess {ex} is not measured from the chance line {r} (closeness {cl})");
                }
                (None, _, ex) => assert!(ex.is_none() && lv.ref_closeness.why != Reason::Ok),
                _ => {}
            }
            // Chance B's excess is measured from chance B's line.
            if c.excess_b.v.is_some() {
                assert!(c.chance.b.ref_closeness.v.is_some());
            }
        }
    }
    println!("heights measured {heights}, null {nulls}; last pair ratio {:?}", last.pairs.first().map(|p| p.ratio));
    assert!(heights > 500 && nulls > 0);
    let pr = last.pairs.first().expect("the planted pair");
    assert!((pr.ratio.v.unwrap() - phi()).abs() < 0.03, "{:?}", pr.ratio);
    assert!(pr.ratio.se.unwrap() < 0.03);
    assert!(last.cascades.phi.chance.a.ref_closeness.v.is_some());
}

/// Finding 4 of the review: with fresh placements at every refresh the chance level of a
/// steady signal moved by about its own standard error every 5 s.
#[test]
fn chance_a_holds_still_while_the_scored_tracks_are_the_same() {
    let (frames, _) = run(&phi_session(120.0, 22), 3, &[]);
    let s = slow(&frames);
    // Stretches over which the scored pair is the same two ids.
    let mut vals: Vec<(Vec<u32>, f64, f64)> = Vec::new();
    for f in s.iter().filter(|f| f.t > 45.0) {
        let lv = &f.cascades.phi.chance.a;
        if let (Some(v), Some(se)) = (lv.closeness.v, lv.closeness.se) {
            let ids: Vec<u32> = f.tracks.iter().filter(|t| t.freq_integrated.v.is_some()).map(|t| t.id).collect();
            vals.push((ids, v, se));
        }
    }
    assert!(vals.len() > 200);
    let mut steps = Vec::new();
    let mut ses = Vec::new();
    for w in vals.windows(2) {
        if w[0].0 == w[1].0 {
            steps.push((w[1].1 - w[0].1).abs());
            ses.push(w[1].2);
        }
    }
    let changed = steps.iter().filter(|d| **d > 0.0).count();
    let mean_se = ses.iter().sum::<f64>() / ses.len() as f64;
    let rms_step = m::sqrt(steps.iter().map(|d| d * d).sum::<f64>() / changed.max(1) as f64);
    println!("chance A closeness over {} same-set frame pairs: changed at {changed}, rms change where it did {rms_step:.4}, reported se {mean_se:.4}", steps.len());
    // Fresh draws moved it by about sqrt(2) standard errors at every refresh.
    assert!(rms_step < 0.5 * mean_se, "{rms_step} against se {mean_se}");
}

#[test]
fn tracks_above_30_hz_are_marked_and_never_paired() {
    // 20.4 Hz and 33.0 Hz: a ratio of 1.618 made of what would be an alpha harmonic and a
    // muscle hump (review D3).
    let rh = [Rhythm { f: 20.4, bw: 0.3, snr_db: 14.0 }, Rhythm { f: 33.0, bw: 0.3, snr_db: 14.0 }];
    let ch = four((90.0 * RATE) as usize, 1.5, &rh, 10.0, 31);
    let count = |params: &[(&str, ParamValue)]| {
        let (frames, _) = run(&ch, 3, params);
        let s = slow(&frames);
        let both = s.iter().filter(|f| track_near(f, 20.4, 0.6).is_some() && track_near(f, 33.0, 0.8).is_some()).count();
        let paired = s.iter().filter(|f| !f.pairs.is_empty()).count();
        let state = s.iter().filter(|f| f.states.phi.active).count();
        let steps = s.iter().map(|f| f.cascades.phi.steps).max().unwrap();
        (both, paired, state, steps)
    };
    let (both, paired, state, steps) = count(&[]);
    let wide = count(&[("ratio_search_hi_hz", ParamValue::Num(45.0))]);
    println!("20.4 and 33.0 Hz: both tracked in {both} frames; paired {paired}, golden state {state} frames, steps {steps}. With the limit at 45 Hz: paired {}, state {}, steps {}", wide.1, wide.2, wide.3);
    assert!(both > 150, "{both}");
    assert_eq!((paired, state, steps), (0, 0, 0));
    // The limit is what did it: without it this pair is a golden ratio pair.
    assert!(wide.1 > 150 && wide.3 == 1, "{wide:?}");
}

#[test]
fn hemisphere_match_is_null_and_lagged_locking_is_measured() {
    // A shared alpha source that reaches TP10 23 ms after TP9, plus independent background.
    let n = (60.0 * RATE) as usize;
    let lag = 6;
    let mut rng = Rng::new(101);
    let shared = synth(n + lag, 1.5, &[Rhythm { f: 10.0, bw: 0.3, snr_db: 20.0 }], 8.0, &mut rng);
    let mk = |rng: &mut Rng, off: usize| -> Vec<f64> {
        let bg = synth(n, 1.5, &[], 5.0, rng);
        bg.iter().enumerate().map(|(i, b)| b + shared[i + off]).collect()
    };
    let lagged = vec![mk(&mut rng, lag), mk(&mut rng, lag), mk(&mut rng, 0), mk(&mut rng, 0)];
    let zero = vec![mk(&mut rng, 0), mk(&mut rng, 0), mk(&mut rng, 0), mk(&mut rng, 0)];
    let read = |ch: &[Vec<f64>]| {
        let (frames, _) = run(ch, 1, &[]);
        let s = slow(&frames);
        let mut w = Vec::new();
        let mut c = Vec::new();
        for f in s.iter().filter(|f| f.t > 30.0) {
            for h in &f.hemispheres {
                assert_eq!((h.match_.v, h.match_.why), (None, Reason::NotAvailable));
                assert_eq!((h.locking_excess.v, h.locking_excess.why), (None, Reason::NotAvailable));
                assert_eq!(h.wpli.v.is_some(), h.wpli_chance.v.is_some());
                if let (Some(a), Some(b)) = (h.wpli.v, h.wpli_chance.v) {
                    assert!((0.0..=1.0).contains(&a) && (0.0..=1.0).contains(&b));
                    w.push(a);
                    c.push(b);
                }
            }
            for h in &f.front_back {
                assert_eq!(h.match_.why, Reason::NotAvailable);
            }
        }
        assert!(w.len() > 60, "{}", w.len());
        (w.iter().sum::<f64>() / w.len() as f64, c.iter().sum::<f64>() / c.len() as f64)
    };
    let (wl, cl) = read(&lagged);
    let (wz, cz) = read(&zero);
    println!("TP9-TP10 lagged source: wpli {wl:.3}, chance {cl:.3}; the same source at zero lag: wpli {wz:.3}, chance {cz:.3}");
    assert!(wl > 0.9 && wl - cl > 0.3, "{wl} {cl}");
    // A source at zero lag is what the shared reference looks like: not counted.
    assert!((wz - cz).abs() < 0.15, "{wz} {cz}");
}
