//! Harmony: phase lock of three bands whose frequencies sum (spec 8.7).
//!
//! The cascade score ("rhythm") asks where the confirmed peaks sit. Harmony asks whether the
//! phases of three bands move as one: for bands at f1, f2 and f3 = f1 + f2, whether the
//! biphase psi = phi3 - phi1 - phi2 holds still. It is the harmonic test's statistic (spec
//! 6.6, `crate::harmonic`) with two different parents in place of one parent taken twice.
//!
//! One slot per slow update and channel. For each band a Gabor coefficient at the slot's
//! centre, C_k = sum_j w(j) x(c + j) e^{-i 2 pi f_k j / rate}, w a Gaussian. The three clocks
//! sum exactly (f3 = f1 + f2 in the arithmetic, not within a tolerance), so the clocks' own
//! phases cancel in T = C3 conj(C1) conj(C2) whatever the clocks are: the angle of T is the
//! biphase at the slot's centre, and slots taken with slightly different clocks (the clocks
//! follow the alpha frequency) are comparable. Phase only: each slot contributes the unit
//! phasor T / |T|, so a loud moment counts as much as a quiet one and a leaked transient is
//! one slot among hundreds.
//!
//! - `lock` = |sum_k u_k| / n over the span, per channel, then pooled over channels as the
//!   root mean square weighted by slot count. Statistics are pooled, never phasors: the
//!   biphase a channel sits at is its own.
//! - shifted locks: the same with the top band's slots shifted against the parents' by 2 s or
//!   more (in 1 s steps, exact in time, circularly over the stretch the slots cover), the same
//!   shift on every channel, pooled the same way. A shift keeps each band's own steadiness
//!   and wander and breaks only the relation in time.
//! - `lock_shifted` is the largest of them, `chance` their mean, `excess` = lock - lock_shifted
//!   (the co-movement of 6.6), and `level` = excess / (1 - lock_shifted), floored at 0: how far
//!   the lock stands above every time-shifted copy of itself. `times_chance` = lock / chance
//!   is what the marked state is judged on: it has no scale of its own, so it means the same
//!   after 60 s as after 120 s and for narrow rhythms as for broad ones.
//!
//! When the shifted copies are themselves locked (`steadiness` high) nothing moves, and
//! locking cannot be told from three steady clocks: that is reported as "steady", never as
//! locked.

use crate::dsp::fft::C;
use crate::m;

/// One slot of one channel: its key (slow update index of its centre) and the unit phasors of
/// the parents' product and of the top band.
#[derive(Clone, Copy, Debug)]
pub struct Slot {
    pub key: u64,
    pub p: C,
    pub q: C,
}

/// The statistic over the pooled channels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Stat {
    /// Seconds of slots behind it: the mean over the channels used.
    pub span_s: f64,
    pub lock: f64,
    /// The largest shifted lock.
    pub lock_shifted: f64,
    /// The mean shifted lock.
    pub chance: f64,
    /// How locked the shifted copies are when each side of the wrap is taken on its own,
    /// unscaled, averaged over the shifts: 1 for three clocks that never move.
    pub steadiness: f64,
    /// Share of (shifted copies and the real pairing) that lock at least as well as the real
    /// pairing: (1 + count) / (1 + shifts). Never under 1 / (1 + shifts).
    pub percentile: f64,
    pub shifts: usize,
    /// Which of the offered channels were used.
    pub used: [bool; 2],
}

impl Stat {
    /// Lock that only the real pairing in time has.
    pub fn excess(&self) -> f64 {
        self.lock - self.lock_shifted
    }

    /// The lock in multiples of the chance level (the mean shifted lock). The lock of
    /// unrelated phases is Rayleigh distributed, so unrelated bands reach z times their mean
    /// with probability exp(-pi z^2 / 4): 0.0009 at 3, 0.000003 at 4.
    pub fn times_chance(&self) -> f64 {
        if self.chance > 0.0 {
            self.lock / self.chance
        } else {
            0.0
        }
    }

    /// Excess as a share of the room above the shifted copies, 0 at or below them.
    pub fn level(&self) -> f64 {
        let room = 1.0 - self.lock_shifted;
        if room <= 0.0 {
            return 0.0;
        }
        (self.excess() / room).clamp(0.0, 1.0)
    }
}

/// Gabor coefficient of `x` at sample `centre` for frequency `f`: Gaussian window of spectral
/// standard deviation `sd_hz`, cut at `half` samples each side. The phase is taken at the
/// centre sample. The caller makes sure `centre - half .. centre + half` is inside `x`.
pub fn gabor(x: &[f64], centre: usize, half: usize, f: f64, sd_hz: f64, rate: f64) -> C {
    gabor_with(x, centre, &gabor_window(half, sd_hz, rate), f, rate)
}

/// The Gaussian window of `gabor`, `half` samples each side: made once for all bands of a width.
pub fn gabor_window(half: usize, sd_hz: f64, rate: f64) -> Vec<f64> {
    let st = rate / (m::TAU * sd_hz);
    (0..=2 * half)
        .map(|j| {
            let d = (j as f64 - half as f64) / st;
            m::exp(-0.5 * d * d)
        })
        .collect()
}

/// `gabor` with its window given (an odd number of samples).
pub fn gabor_with(x: &[f64], centre: usize, win: &[f64], f: f64, rate: f64) -> C {
    let half = win.len() / 2;
    let w = m::TAU * f / rate;
    let mut acc = C::default();
    // Rotate by a fixed step: one sine and cosine for the whole sum.
    let step = C::cis(-w);
    let mut rot = C::cis(w * half as f64);
    for (g, v) in win.iter().zip(&x[centre - half..=centre + half]) {
        acc = acc + rot.scale(g * v);
        rot = rot * step;
    }
    acc
}

/// Samples each side of the centre that `gabor` reads for a band `sd_hz` wide, cut at
/// `sds` standard deviations of its window in time.
pub fn gabor_half(sd_hz: f64, sds: f64, rate: f64) -> usize {
    m::ceil(sds * rate / (m::TAU * sd_hz)) as usize
}

/// A slot from the three coefficients, or None when one of them is exactly nothing.
pub fn slot(key: u64, c1: C, c2: C, c3: C) -> Option<Slot> {
    let pp = c1 * c2;
    let (a, b) = (pp.abs(), c3.abs());
    if !(a > 0.0 && b > 0.0 && a.is_finite() && b.is_finite()) {
        return None;
    }
    Some(Slot { key, p: pp.scale(1.0 / a), q: c3.scale(1.0 / b) })
}

/// Where along the family of spacings a lock sits. Every triplet with alpha as one member is
/// fixed by one number, `rho`: the free lower rhythm as a share of alpha. A band is about 1 Hz
/// wide, so the phase lock of one triplet cannot tell its spacing from a near neighbour's. The
/// strength of the locked part can: it falls off on both sides of where the rhythms really are.
///
/// `PlaceSlot::t[k]` is C3 conj(C1) conj(C2) at the k-th `rho` of the grid, the whole slot
/// divided by its largest value so that a loud moment counts no more than a quiet one.
#[derive(Clone, Debug)]
pub struct PlaceSlot {
    pub key: u64,
    pub t: Vec<C>,
}

/// The slot's products over the grid, or None when they are all nothing.
pub fn place_slot(key: u64, mut t: Vec<C>) -> Option<PlaceSlot> {
    let mx = t.iter().map(|z| z.abs()).fold(0.0f64, f64::max);
    if !(mx > 0.0 && mx.is_finite()) {
        return None;
    }
    for z in t.iter_mut() {
        *z = z.scale(1.0 / mx);
    }
    Some(PlaceSlot { key, t })
}

/// The grid position (in steps, with a fraction) at which the locked part is strongest, over
/// the channels: each channel's coherent sum squared, so opposite biphases do not cancel. None
/// without slots or when the strongest point is an end of the grid (the lock sits outside it).
pub fn place<'a>(ch: [&mut dyn Iterator<Item = &'a PlaceSlot>; 2], n: usize) -> Option<f64> {
    let mut pw = vec![0.0f64; n];
    for it in ch {
        let mut acc = vec![C::default(); n];
        for s in it {
            for (a, z) in acc.iter_mut().zip(&s.t) {
                *a = *a + *z;
            }
        }
        for (p, a) in pw.iter_mut().zip(&acc) {
            *p += a.norm_sqr();
        }
    }
    let k = (0..n).max_by(|&a, &b| pw[a].total_cmp(&pw[b]).then(b.cmp(&a)))?;
    if k == 0 || k + 1 >= n || pw[k] <= 0.0 || pw[k - 1] <= 0.0 || pw[k + 1] <= 0.0 {
        return None;
    }
    // The bands are Gaussian, so the logarithm of the strength is a parabola near its top.
    let (l, c, r) = (m::ln(pw[k - 1]), m::ln(pw[k]), m::ln(pw[k + 1]));
    let den = l - 2.0 * c + r;
    let d = if den < 0.0 { (0.5 * (l - r) / den).clamp(-0.5, 0.5) } else { 0.0 };
    Some(k as f64 + d)
}

/// One channel laid out on the time grid: slot `i` is at key `k0 + i`, or absent.
struct Grid {
    p: Vec<C>,
    q: Vec<C>,
    have: Vec<bool>,
    n: usize,
}

fn grid(sl: &[Slot], k0: u64, len: usize) -> Grid {
    let mut g = Grid { p: vec![C::default(); len], q: vec![C::default(); len], have: vec![false; len], n: 0 };
    for s in sl {
        let i = (s.key - k0) as usize;
        if i < len && !g.have[i] {
            g.p[i] = s.p;
            g.q[i] = s.q;
            g.have[i] = true;
            g.n += 1;
        }
    }
    g
}

/// One channel's lock with the top band `s` slots later in time, circularly over the grid.
/// Returns (pairs, root of the summed squares of the two sides of the wrap, sum of their
/// lengths). A pair exists where both slots do. The two sides are summed apart because a
/// steady rhythm sits at a different constant phase on each side.
fn shifted(g: &Grid, s: usize) -> (usize, f64, f64) {
    let len = g.have.len();
    let (mut a, mut b, mut n) = (C::default(), C::default(), 0usize);
    for i in 0..len {
        if !g.have[i] {
            continue;
        }
        let j = i + s;
        if j < len {
            if g.have[j] {
                a = a + g.q[j] * g.p[i].conj();
                n += 1;
            }
        } else if g.have[j - len] {
            b = b + g.q[j - len] * g.p[i].conj();
            n += 1;
        }
    }
    (n, m::sqrt(a.norm_sqr() + b.norm_sqr()), a.abs() + b.abs())
}

/// The statistic over up to two channels' slots (each in time order, possibly with gaps),
/// `slot_s` seconds a slot.
///
/// Shifts are exact in time: the top band's slot `s` slots later is paired with the parents'
/// slot, circularly over the stretch of time the slots cover, and a pair exists only where
/// both slots do. So a shifted copy keeps each band's own steadiness whatever the gaps. A
/// shifted lock over fewer pairs than the real pairing is scaled by the square root of the
/// share of pairs it has, because the lock of unrelated phases falls as the square root of
/// their number; a shift with under a quarter of the pairs is not used. Shifts run from
/// `shift_min` in steps of `shift_step` up to the stretch's length less `shift_min`.
///
/// A channel is used when it has at least `2 shift_min + 1` slots and at least half as many
/// as the other. None when no channel has that, or no shift has enough pairs.
pub fn evaluate(ch: [&[Slot]; 2], slot_s: f64, shift_min: usize, shift_step: usize) -> Option<Stat> {
    let shift_min = shift_min.max(1);
    let shift_step = shift_step.max(1);
    let need = 2 * shift_min + 1;
    let best = ch[0].len().max(ch[1].len());
    let used = [ch[0].len() >= need && 2 * ch[0].len() >= best, ch[1].len() >= need && 2 * ch[1].len() >= best];
    if !used[0] && !used[1] {
        return None;
    }
    let lists: Vec<&[Slot]> = (0..2).filter(|&c| used[c]).map(|c| ch[c]).collect();
    let k0 = lists.iter().map(|l| l[0].key).min()?;
    let k1 = lists.iter().map(|l| l[l.len() - 1].key).max()?;
    let len = (k1 - k0 + 1) as usize;
    let grids: Vec<Grid> = lists.iter().map(|l| grid(l, k0, len)).collect();
    let total: f64 = grids.iter().map(|g| g.n as f64).sum();
    // The real pairing.
    let mut acc = 0.0;
    for g in &grids {
        let mut z = C::default();
        for i in 0..len {
            if g.have[i] {
                z = z + g.q[i] * g.p[i].conj();
            }
        }
        let v = z.abs() / g.n as f64;
        acc += g.n as f64 * v * v;
    }
    let lock = m::sqrt(acc / total).min(1.0);
    let (mut mx, mut sum, mut steady, mut n, mut ge) = (0.0f64, 0.0, 0.0, 0usize, 0usize);
    let mut s = shift_min;
    while s + shift_min <= len {
        // Pooled like the real pairing; every used channel must have enough pairs at this shift.
        let (mut acc, mut st, mut ok) = (0.0, 0.0, true);
        for g in &grids {
            let (pairs, rss, sides) = shifted(g, s);
            if 4 * pairs < g.n || pairs == 0 {
                ok = false;
                break;
            }
            let v = rss / pairs as f64 * m::sqrt(pairs as f64 / g.n as f64);
            acc += g.n as f64 * v * v;
            st += g.n as f64 * sides / pairs as f64;
        }
        if ok {
            let v = m::sqrt(acc / total);
            mx = mx.max(v);
            sum += v;
            steady += st / total;
            n += 1;
            if v >= lock {
                ge += 1;
            }
        }
        s += shift_step;
    }
    if n == 0 {
        return None;
    }
    Some(Stat {
        span_s: total / grids.len() as f64 * slot_s,
        lock,
        lock_shifted: mx,
        chance: sum / n as f64,
        steadiness: steady / n as f64,
        percentile: (1 + ge) as f64 / (1 + n) as f64,
        shifts: n,
        used,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::prng::Rng;

    fn walk(n: usize, step: f64, rng: &mut Rng) -> Vec<f64> {
        let mut ph = rng.uniform(0.0, m::TAU);
        (0..n)
            .map(|_| {
                ph += step * rng.normal();
                ph
            })
            .collect()
    }

    #[test]
    fn a_top_phase_that_is_the_sum_of_two_wandering_phases_is_locked() {
        let mut rng = Rng::new(3);
        let (a, b) = (walk(240, 0.5, &mut rng), walk(240, 0.5, &mut rng));
        let sl: Vec<Slot> = (0..240).map(|i| Slot { key: i as u64, p: C::cis(a[i] + b[i]), q: C::cis(a[i] + b[i] + 0.9) }).collect();
        let st = evaluate([&sl, &[]], 0.25, 8, 4).unwrap();
        assert!(st.lock > 0.999 && st.lock_shifted < 0.4 && st.level() > 0.99, "{st:?}");
        assert_eq!(st.used, [true, false]);
        assert!((st.span_s - 60.0).abs() < 1e-9);
        assert!((st.percentile - 1.0 / (1.0 + st.shifts as f64)).abs() < 1e-12);
    }

    #[test]
    fn three_independent_wandering_phases_are_not() {
        let mut worst: f64 = -1.0;
        for seed in 0..40 {
            let mut rng = Rng::new(100 + seed);
            let (a, b, c) = (walk(240, 0.5, &mut rng), walk(240, 0.5, &mut rng), walk(240, 0.5, &mut rng));
            let sl: Vec<Slot> = (0..240).map(|i| Slot { key: i as u64, p: C::cis(a[i] + b[i]), q: C::cis(c[i]) }).collect();
            let st = evaluate([&sl, &[]], 0.25, 8, 4).unwrap();
            worst = worst.max(st.excess());
        }
        assert!(worst < 0.1, "largest excess over 40 independent sets {worst}");
    }

    #[test]
    fn three_steady_clocks_are_locked_in_every_shifted_copy_too() {
        let sl: Vec<Slot> = (0..240).map(|i| Slot { key: i as u64, p: C::cis(0.4), q: C::cis(1.1) }).collect();
        let st = evaluate([&sl, &sl], 0.25, 8, 4).unwrap();
        assert!(st.lock > 0.999 && st.steadiness > 0.999 && st.chance > 0.7, "{st:?}");
        assert_eq!(st.used, [true, true]);
    }

    #[test]
    fn pooling_takes_statistics_not_phasors() {
        // The same lock on two channels at opposite biphase: pooled phasors would cancel.
        let mut rng = Rng::new(9);
        let (a, b) = (walk(200, 0.5, &mut rng), walk(200, 0.5, &mut rng));
        let one: Vec<Slot> = (0..200).map(|i| Slot { key: i as u64, p: C::cis(a[i]), q: C::cis(a[i]) }).collect();
        let two: Vec<Slot> = (0..200).map(|i| Slot { key: i as u64, p: C::cis(b[i]), q: C::cis(b[i] + m::PI) }).collect();
        let st = evaluate([&one, &two], 0.25, 8, 4).unwrap();
        assert!(st.lock > 0.999, "{st:?}");
        // A channel with under half the other's slots is left out.
        let st2 = evaluate([&one, &two[..60]], 0.25, 8, 4).unwrap();
        assert_eq!(st2.used, [true, false]);
    }

    #[test]
    fn a_gabor_coefficient_reads_the_phase_at_the_centre() {
        let rate = 256.0;
        let x: Vec<f64> = (0..1024).map(|i| m::cos(m::TAU * 10.0 * i as f64 / rate + 0.7)).collect();
        let half = gabor_half(0.4, 2.5, rate);
        let c = gabor(&x, 512, half, 10.0, 0.4, rate);
        let want = m::wrap_pi(m::TAU * 10.0 * 512.0 / rate + 0.7);
        assert!(m::wrap_pi(c.arg() - want).abs() < 1e-3, "{} against {want}", c.arg());
        // A rhythm three standard deviations away is nearly out of the band.
        let off = gabor(&x, 512, half, 11.2, 0.4, rate);
        assert!(off.abs() < 0.02 * c.abs(), "{} of {}", off.abs(), c.abs());
    }
}
