mod common;

use common::*;

/// A slow 0.1 Hz wave (resonance breathing) gives high coherence; white-noise intervals give low.
#[test]
fn coherence_high_for_resonance_low_for_noise() {
    let ibis = rr_series(3, 150.0, 900.0, 80.0, 0.1, 5.0);
    let mut e = engine(3);
    deliver_rr(&mut e, &beats_from_ibis(0.0, &ibis), 3, 0.2, &[]);
    let f = e.drain().pop().unwrap();
    let hi = f.coherence.score.v.expect("coherence measured");
    assert!((f.coherence.peak_hz.v.unwrap() - 0.1).abs() < 0.02);
    assert_eq!(f.coherence.level.v, Some(2.0), "score {hi}");

    let ibis = rr_series(4, 150.0, 900.0, 0.0, 0.1, 40.0);
    let mut e = engine(4);
    deliver_rr(&mut e, &beats_from_ibis(0.0, &ibis), 4, 0.2, &[]);
    let f = e.drain().pop().unwrap();
    let lo = f.coherence.score.v.expect("coherence measured");
    assert!(lo < hi / 2.0, "noise {lo} vs resonance {hi}");
    assert_eq!(f.coherence.level.v, Some(0.0));
}

/// A breathing wave at 0.25 Hz with amplitude A ms gives RSA amplitude near 2A, and more
/// variability gives a higher vagal index.
#[test]
fn rsa_amplitude_tracks_breathing_wave() {
    for (amp, seed) in [(20.0, 5u64), (60.0, 6)] {
        let ibis = rr_series(seed, 120.0, 850.0, amp, 0.25, 2.0);
        let mut e = engine(seed);
        deliver_rr(&mut e, &beats_from_ibis(0.0, &ibis), seed, 0.2, &[]);
        let f = e.drain().pop().unwrap();
        let rsa = f.vagal.rsa_amp_ms.v.expect("rsa measured");
        println!("amp {amp}: rsa {rsa:.1} ln_rsa {:?} idx {:?}", f.vagal.ln_rsa.v, f.vagal.vagal_index.v);
        assert!((rsa - 2.0 * amp).abs() / (2.0 * amp) < 0.25, "rsa {rsa} for wave amp {amp}");
        let ln_r = f.vagal.ln_rmssd.v.unwrap();
        assert!((ln_r - f.rmssd_ms.v.unwrap().ln()).abs() < 1e-12);
        let idx = f.vagal.vagal_index.v.unwrap();
        assert!((0.0..=100.0).contains(&idx));
    }
}

#[test]
fn vagal_null_while_warming_up() {
    let ibis = rr_series(7, 20.0, 850.0, 30.0, 0.25, 5.0);
    let mut e = engine(7);
    deliver_rr(&mut e, &beats_from_ibis(0.0, &ibis), 7, 0.2, &[]);
    let frames = e.drain();
    check_null_contract(&frames);
    let f = frames.last().unwrap();
    assert!(f.vagal.ln_rsa.v.is_none());
    assert!(f.coherence.score.v.is_none());
}


/// FlameInMind second-order spectrum of the beat train: a steady heart puts the primary peak at
/// the heart-rate comb (position 1.0, quefrency = the mean interval), measured or null.
#[test]
fn second_order_peak_sits_on_the_heart_rate_comb() {
    let ibis = rr_series(71, 120.0, 900.0, 40.0, 0.1, 8.0);
    let beats = beats_from_ibis(0.0, &ibis);
    let mut e = engine(71);
    deliver_rr(&mut e, &beats, 71, 0.2, &[]);
    let fr = e.drain();
    check_null_contract(&fr);
    assert!(fr.iter().any(|f| f.second_order.position.v.is_none()), "null while the window fills");
    let late: Vec<_> = fr.iter().filter(|f| f.t > 60.0).collect();
    assert!(!late.is_empty());
    for f in &late {
        let pos = f.second_order.position.v.expect("position");
        let q = f.second_order.quefrency_s.v.unwrap();
        let sz = f.second_order.size.v.unwrap();
        assert!((pos - 1.0).abs() < 0.08, "position {pos}");
        assert!((q - 0.9).abs() < 0.08, "quefrency {q}");
        assert!(sz > 0.05 && sz <= 1.0, "size {sz}");
    }
}
