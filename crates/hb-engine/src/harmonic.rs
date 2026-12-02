//! The harmonic test's co-movement statistic (spec 6.6).
//!
//! A harmonic of a non-sinusoidal rhythm is the same waveform seen at n times the frequency:
//! whatever the fundamental does, the harmonic does with it, at exactly n times. When the
//! fundamental's frequency wanders, the harmonic's wanders n times as much and in step; when
//! its amplitude waxes and wanes, so does the harmonic's. An independent rhythm that happens
//! to sit near n times the frequency wanders on its own.
//!
//! The test works on phasor pairs over short stretches ("slots", a quarter of a slow update): for the lower rhythm
//! A = sum |a_lo| e^{i n phi_lo} and for the upper B = sum a_hi, both demodulated by one fixed
//! clock at n times a reference frequency, over the slot's samples. Then
//!
//! - `lock` = |sum_k B_k conj(A_k)| / sum_k |B_k| |A_k|: how steady the upper rhythm's phase
//!   stays against n times the lower one's over the whole span (amplitude weighted, so it is
//!   the time-domain form of the bicoherence at (f, f) -> 2f, or its n:1 analogue).
//! - `lock_shifted`: the largest of the same with the upper slots shifted against the lower
//!   ones by 2 s or more (circularly, whole slots). The shift keeps each rhythm's own
//!   steadiness and its own wander, and breaks only their relationship in time. For two
//!   independent rhythms the shifted copies are as locked as the real pairing; for a harmonic
//!   only the real pairing follows the fundamental's movements.
//! - `clock`: how steady the lower rhythm itself keeps time over the span, the largest
//!   |sum_k A_k e^{-i 2 pi n d t_k}| / sum_k |A_k| over clock offsets d. Near 1 when the lower
//!   rhythm does not move: then there is nothing for the upper one to follow, and the shift
//!   test cannot see a harmonic (a strictly periodic waveform is its own shifted copy).
//!
//! Co-movement is `lock - lock_shifted`. Measured on the battery (tests/harmonic.rs and the
//! lab prototype numbers in spec 6.6) it is at most 0.15 in 99 % of 30 s spans for
//! independent rhythms, and at least 0.18 in 99 % of spans for a harmonic.

use crate::dsp::fft::C;
use crate::m;

/// One slot of the test: its index (absolute sample index of its end divided by the slot
/// length) and the two demodulated phasors.
#[derive(Clone, Copy, Debug)]
pub struct Slot {
    pub key: u64,
    pub a: C,
    pub b: C,
}

/// The statistic over a span of slots.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Comove {
    /// Seconds of slots behind it.
    pub span_s: f64,
    pub lock: f64,
    pub lock_shifted: f64,
    pub clock: f64,
}

impl Comove {
    /// Co-movement: the locking that only the real pairing in time has.
    pub fn excess(&self) -> f64 {
        self.lock - self.lock_shifted
    }
}

/// Demodulate one slot. `a_lo` and `a_hi` are the analytic band signals, `first` the absolute
/// sample index of their first sample, `from..to` the slot's sample indices into them,
/// `n` the multiple and `f_clock` the clock (n times the reference frequency), Hz.
pub fn slot_phasors(a_lo: &[C], a_hi: &[C], first: u64, from: usize, to: usize, n: u32, f_clock: f64, rate: f64) -> (C, C) {
    let (mut a, mut b) = (C::default(), C::default());
    // The clock's phase at absolute sample i, as a fraction of a cycle reduced first, so that a
    // long session does not lose precision.
    let per = f_clock / rate;
    for i in from..to {
        let abs_i = first + i as u64;
        let cyc = (abs_i as f64 * per).fract();
        let clk = C::cis(-m::TAU * cyc);
        let zl = a_lo[i];
        a = a + C::cis(n as f64 * zl.arg()).scale(zl.abs()) * clk;
        b = b + a_hi[i] * clk;
    }
    (a, b)
}

/// The statistic over `slots` (in time order, possibly with gaps), each `slot_s` seconds long.
/// Shifts are whole slots: from `shift_min` in steps of `shift_step`, up to `len - shift_min`.
/// The clock steadiness is searched within `clock_half_hz`, on sums of `clock_agg`
/// consecutive slot keys. None when there are too few slots for a single shift, or nothing to
/// weigh.
pub fn evaluate(slots: &[Slot], slot_s: f64, n: u32, shift_min: usize, shift_step: usize, clock_half_hz: f64, clock_agg: u64) -> Option<Comove> {
    let k = slots.len();
    let shift_min = shift_min.max(1);
    if k < 2 * shift_min + 1 {
        return None;
    }
    let lock_at = |s: usize| -> Option<f64> {
        let (mut acc, mut w) = (C::default(), 0.0);
        for i in 0..k {
            let bb = slots[(i + s) % k].b;
            let aa = slots[i].a;
            acc = acc + bb * aa.conj();
            w += bb.abs() * aa.abs();
        }
        (w > 0.0).then(|| acc.abs() / w)
    };
    let lock = lock_at(0)?;
    let mut lock_shifted: f64 = 0.0;
    let mut s = shift_min;
    while s + shift_min <= k {
        if let Some(v) = lock_at(s) {
            lock_shifted = lock_shifted.max(v);
        }
        s += shift_step.max(1);
    }
    // How steady the lower rhythm keeps time: the best clock offset on a grid fine enough
    // that the phase at the span's ends moves by under a quarter cycle per step.
    let agg = clock_agg.max(1);
    let mut groups: Vec<(u64, C)> = Vec::new();
    for sl in slots {
        let g = sl.key / agg;
        match groups.last_mut() {
            Some((gk, acc)) if *gk == g => *acc = *acc + sl.a,
            _ => groups.push((g, sl.a)),
        }
    }
    let span_s = k as f64 * slot_s;
    let g_s = agg as f64 * slot_s;
    let wa: f64 = groups.iter().map(|g| g.1.abs()).sum();
    let mut clock: f64 = 0.0;
    if wa > 0.0 {
        let g0 = groups[0].0;
        let span_g = (groups[groups.len() - 1].0 - g0 + 1) as f64;
        let step = 1.0 / (4.0 * n as f64 * span_g * g_s);
        let nstep = m::ceil(clock_half_hz / step) as i64;
        for j in -nstep..=nstep {
            let d = j as f64 * step;
            let w = -m::TAU * n as f64 * d * g_s;
            let r1 = C::cis(w);
            let mut rot = C::new(1.0, 0.0);
            let mut prev = g0;
            let mut acc = C::default();
            for &(gk, a) in &groups {
                let gap = gk - prev;
                rot = if gap == 1 { rot * r1 } else if gap == 0 { rot } else { C::cis(w * (gk - g0) as f64) };
                prev = gk;
                acc = acc + a * rot;
            }
            clock = clock.max(acc.abs() / wa);
        }
    }
    Some(Comove { span_s, lock, lock_shifted, clock })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn steady(k: usize, psi: f64) -> Vec<Slot> {
        (0..k).map(|i| Slot { key: i as u64, a: C::cis(0.3), b: C::cis(0.3 + psi) }).collect()
    }

    #[test]
    fn a_steady_pair_has_no_co_movement_and_keeps_clock_time() {
        let c = evaluate(&steady(120, 1.0), 0.25, 2, 8, 4, 0.3, 1).unwrap();
        assert!((c.lock - 1.0).abs() < 1e-9 && (c.lock_shifted - 1.0).abs() < 1e-9 && c.clock > 0.999, "{c:?}");
        assert!(c.excess().abs() < 1e-9);
    }

    #[test]
    fn an_upper_phase_that_follows_a_wandering_lower_one_is_co_movement() {
        // The lower phase wanders (a random walk); the upper follows it exactly.
        let mut rng = crate::prng::Rng::new(5);
        let mut ph = 0.0;
        let slots: Vec<Slot> = (0..120)
            .map(|i| {
                ph += 0.4 * rng.normal();
                Slot { key: i as u64, a: C::cis(ph), b: C::cis(ph + 0.7) }
            })
            .collect();
        let c = evaluate(&slots, 0.25, 2, 8, 4, 0.3, 1).unwrap();
        assert!(c.lock > 0.999 && c.lock_shifted < 0.6 && c.clock < 0.7, "{c:?}");
        // And an upper phase that wanders on its own is not.
        let mut ph2 = 0.0;
        let indep: Vec<Slot> = slots
            .iter()
            .map(|s| {
                ph2 += 0.4 * rng.normal();
                Slot { b: C::cis(ph2), ..*s }
            })
            .collect();
        let c2 = evaluate(&indep, 0.25, 2, 8, 4, 0.3, 1).unwrap();
        assert!(c2.excess() < 0.15, "{c2:?}");
    }
}
