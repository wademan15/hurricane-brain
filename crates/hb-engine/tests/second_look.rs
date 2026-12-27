//! The second look for a golden cascade (spec 8.8): it finds a cascade too weak for one 8 s
//! window, finds nothing in unrelated rhythms or plain background, and never changes the bands
//! or a cascade the first look already holds.
mod common;

use common::*;
use hb_engine::types::{ParamValue, SlowFrame};
use hb_engine::Engine;

fn frames(ladder: &[f64], snr_db: f64, seed: u64, windows: f64) -> Vec<hb_engine::types::Frame> {
    let n = (120.0 * RATE) as usize;
    let rh: Vec<Rhythm> = ladder.iter().map(|&f| Rhythm { f, bw: 0.5, snr_db }).collect();
    let ch = four(n, 1.4, &rh, 12.0, seed);
    let mut e = Engine::new(config(seed, &[("second_look_windows", ParamValue::Num(windows)), ("cascade_enabled", ParamValue::Bool(false))])).unwrap();
    run_engine(&mut e, &interleave(&ch), 4, 12)
}

fn golden(s: &[&SlowFrame]) -> usize {
    s.iter().filter(|f| f.cascades.phi.tracks.len() >= 3 && f.cascades.phi.excess_a.v.unwrap_or(0.0) > 0.0).count()
}

#[test]
fn a_weak_golden_cascade_is_found_and_unrelated_rhythms_are_not() {
    let g = phi();
    let (mut on, mut off, mut wrong, mut total) = (0, 0, 0, 0);
    for seed in [11, 12, 13] {
        let weak = [6.3, 6.3 * g, 6.3 * g * g];
        let with = frames(&weak, 5.0, seed, 4.0);
        let s = slow(&with);
        for f in &s {
            for id in &f.cascades.phi.tracks {
                assert!(f.tracks.iter().any(|t| t.id == *id), "a member of the cascade is missing from the tracks at {}", f.t);
            }
        }
        total += s.len();
        on += golden(&s);
        off += golden(&slow(&frames(&weak, 5.0, seed, 0.0)));
        for other in [&[6.3, 6.3 * 1.45, 6.3 * 1.45 * 1.8][..], &[]] {
            wrong += golden(&slow(&frames(other, 5.0, seed, 4.0)));
        }
    }
    println!("weak golden cascade: second look on {on}, off {off}, of {total}; unrelated rhythms and background {wrong}");
    assert!(on >= off + total / 10, "on {on}, off {off} of {total}");
    assert_eq!(wrong, 0);
}

/// Members only the second look sees must not reach a frame without their cascade.
#[test]
fn the_second_look_adds_tracks_only_with_its_cascade() {
    let g = phi();
    let ladder = [6.3, 6.3 * g, 6.3 * g * g];
    let (a, b) = (frames(&ladder, 5.0, 12, 4.0), frames(&ladder, 5.0, 12, 0.0));
    for (x, y) in slow(&a).iter().zip(slow(&b)) {
        let key = |f: &SlowFrame| f.tracks.iter().map(|t| format!("{:?}{:?}", t.freq.v, t.height_db.v)).collect::<Vec<_>>();
        let bands = |f: &SlowFrame| format!("{:?}", f.spectra.iter().map(|s| &s.bands).collect::<Vec<_>>());
        assert_eq!(bands(x), bands(y));
        if x.cascades.phi.tracks.len() < 3 {
            assert_eq!(key(x), key(y), "at {}", x.t);
        }
    }
}
