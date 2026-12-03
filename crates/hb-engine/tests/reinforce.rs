//! Reinforce (spec 16.3): the engine tags every frame a beat touches and never lets a tagged
//! frame decide a state.
mod common;
use common::*;
use hb_engine::m;
use hb_engine::types::*;
use hb_engine::Engine;

fn alpha_10(secs: f64, seed: u64) -> Vec<Vec<f64>> {
    let n = (secs * RATE) as usize;
    let bg = four(n, 1.5, &[], 4.0, seed);
    bg.into_iter().map(|b| b.iter().enumerate().map(|(i, v)| v + 10.0 * m::sin(m::TAU * 10.0 * i as f64 / RATE)).collect()).collect()
}

fn rec(t: f64, depth: f64, rate_hz: f64) -> StimulusRecord {
    StimulusRecord { t, method: StimulusMethod::Binaural, rate_hz, depth, state: Some("alpha".into()) }
}

fn run_with(ch: &[Vec<f64>], recs: &[StimulusRecord], chunk: usize) -> Vec<Frame> {
    let mut e = Engine::new(config(3, &[])).unwrap();
    for r in recs {
        e.push_stimulus(r.clone()).unwrap();
    }
    run_engine(&mut e, &interleave(ch), 4, chunk)
}

#[test]
fn with_no_beat_nothing_is_tagged_and_the_output_has_no_new_fields() {
    let frames = run_with(&alpha_10(40.0, 7), &[], 12);
    assert!(slow(&frames).iter().all(|s| s.stimulus.is_none() && s.tracks.iter().all(|t| !t.at_stimulus)));
    assert!(fast(&frames).iter().all(|f| f.stimulus.is_none()));
    let js = to_jsonl(&frames);
    assert!(!js.contains("stimulus"), "an untouched session must serialize exactly as before");
}

#[test]
fn frames_are_tagged_while_the_beat_plays_and_until_the_window_is_clean() {
    let ch = alpha_10(100.0, 7);
    let recs = [rec(30.0, 0.2, 10.0), rec(34.0, 0.5, 10.0), rec(70.0, 0.0, 10.0)];
    let frames = run_with(&ch, &recs, 12);
    let e = Engine::new(config(3, &[])).unwrap();
    let p = e.param_struct();
    let slow_tail = p.slow_window_s + p.reinforce_echo_decay_s;
    for s in slow(&frames) {
        let on = s.t >= 30.0 && s.t < 70.0;
        let tail = s.t >= 70.0 && s.t < 70.0 + slow_tail;
        match s.stimulus {
            Some(tag) => {
                assert!(on || tail, "tagged at {} s", s.t);
                assert_eq!(tag.tail, tail);
                assert_eq!(tag.rate_hz, 10.0);
                assert_eq!(tag.depth, if tail { 0.0 } else if s.t < 34.0 { 0.2 } else { 0.5 });
            }
            None => assert!(!on && !tail, "untagged at {} s", s.t),
        }
        // The 10 Hz track is marked as sitting on the beat exactly in tagged frames.
        if let Some(tr) = track_near(s, 10.0, 0.3) {
            assert_eq!(tr.at_stimulus, s.stimulus.is_some(), "at {} s", s.t);
        }
    }
    for f in fast(&frames) {
        let want = f.t >= 30.0 && f.t < 70.0 + p.reinforce_fast_tail_s;
        assert_eq!(f.stimulus.is_some(), want, "fast frame at {} s", f.t);
    }
    assert!(slow(&frames).iter().any(|s| s.t > 80.0 && s.stimulus.is_none() && track_near(s, 10.0, 0.3).is_some()), "the track is seen again, untagged, after the rest");
}

#[test]
fn a_tag_never_changes_a_measurement() {
    let ch = alpha_10(60.0, 9);
    let plain = run_with(&ch, &[], 12);
    let tagged = run_with(&ch, &[rec(20.0, 0.5, 10.0), rec(40.0, 0.0, 10.0)], 12);
    for (a, b) in slow(&plain).iter().zip(slow(&tagged).iter()) {
        assert_eq!(a.spectra, b.spectra);
        assert_eq!(a.pairs, b.pairs);
        assert_eq!(a.tracks.len(), b.tracks.len());
        for (x, y) in a.tracks.iter().zip(b.tracks.iter()) {
            assert_eq!((x.id, &x.freq, &x.freq_integrated, &x.height_db), (y.id, &y.freq, &y.freq_integrated, &y.height_db));
        }
    }
}

#[test]
fn a_state_cannot_start_in_tagged_frames() {
    let p = phi();
    let rh: Vec<Rhythm> = [10.0 / p, 10.0, 10.0 * p].iter().map(|&f| Rhythm { f, bw: 0.25, snr_db: 10.0 }).collect();
    let ch = four((150.0 * RATE) as usize, 1.5, &rh, 12.0, 21);
    let plain = run_with(&ch, &[], 12);
    assert!(slow(&plain).last().unwrap().states.phi.active, "the planted cascade reaches the state with no beat");
    let beat = run_with(&ch, &[rec(0.0, 0.5, 10.0)], 12);
    assert!(slow(&beat).iter().all(|s| s.stimulus.is_some() && !s.states.phi.active), "no tagged frame may switch a state on");
    // Beat stops at 60 s: the state forms from untagged frames afterwards.
    let rest = run_with(&ch, &[rec(0.0, 0.5, 10.0), rec(60.0, 0.0, 10.0)], 12);
    let s = slow(&rest);
    assert!(s.iter().filter(|f| f.stimulus.is_some()).all(|f| !f.states.phi.active));
    // Nor from untagged frames whose integrated statistic still holds beat-on data.
    let e = Engine::new(config(3, &[])).unwrap();
    let pr = e.param_struct();
    let clean_from = 60.0 + pr.integration_s + pr.slow_window_s + pr.reinforce_echo_decay_s;
    assert!(s.iter().filter(|f| f.t < clean_from).all(|f| !f.states.phi.active), "started before {clean_from} s");
    assert!(s.last().unwrap().stimulus.is_none() && s.last().unwrap().states.phi.active);
}

#[test]
fn a_state_that_is_on_is_held_not_ended_by_tagged_frames() {
    let p = phi();
    let rh: Vec<Rhythm> = [10.0 / p, 10.0, 10.0 * p].iter().map(|&f| Rhythm { f, bw: 0.25, snr_db: 10.0 }).collect();
    let ch = four((200.0 * RATE) as usize, 1.5, &rh, 12.0, 21);
    let plain = run_with(&ch, &[], 12);
    let on_at = slow(&plain).iter().find(|s| s.states.phi.active).expect("state").t;
    let t0 = on_at + 5.0;
    let beat = run_with(&ch, &[rec(t0, 0.5, 10.0), rec(t0 + 40.0, 0.0, 10.0)], 12);
    for s in slow(&beat).iter().filter(|s| s.stimulus.is_some()) {
        assert!(s.states.phi.active, "held through the beat at {} s", s.t);
    }
}

#[test]
fn bad_records_are_refused() {
    let mut e = Engine::new(config(3, &[])).unwrap();
    assert!(e.push_stimulus(rec(1.0, 0.5, 40.0)).is_err(), "40 Hz is above the limit");
    assert!(e.push_stimulus(rec(1.0, 1.5, 10.0)).is_err());
    assert!(e.push_stimulus(rec(1.0, 0.5, 0.0)).is_err());
    assert!(e.push_stimulus(rec(5.0, 0.5, 10.0)).is_ok());
    assert!(e.push_stimulus(rec(4.0, 0.0, 10.0)).is_err(), "out of time order");
    assert_eq!(e.stimulus_log().len(), 1);
}

#[test]
fn replay_and_chunking_give_the_same_tags() {
    let ch = alpha_10(60.0, 5);
    let recs = [rec(10.0, 0.3, 10.0), rec(25.0, 0.0, 10.0), rec(40.0, 0.4, 9.7), rec(50.0, 0.0, 9.7)];
    let a = to_jsonl(&run_with(&ch, &recs, 12));
    let b = to_jsonl(&run_with(&ch, &recs, 12));
    let c = to_jsonl(&run_with(&ch, &recs, 37));
    assert!(a.contains("\"stimulus\""));
    assert!(a == b && a == c);
}
