//! Phase and amplitude comparisons between sites (spec 6.6 harmonics, spec 9 hemispheres
//! and front-back). Analytic band signals come from a Gaussian band-pass in the frequency
//! domain over a clean stretch of the slow window. Locking is always reported in excess of
//! time-shifted surrogates, because all Muse channels share one reference electrode.

use crate::dsp::fft::{next_pow2, Fft, C};
use crate::m;
use std::collections::BTreeMap;

#[derive(Default)]
pub struct Analytic {
    plans: BTreeMap<usize, Fft>,
}

impl Analytic {
    /// Analytic signal of `x` band-passed by a Gaussian of standard deviation `sd_hz`
    /// centred on `fc` (positive frequencies only, so the output is complex analytic).
    pub fn band(&mut self, x: &[f64], rate: f64, fc: f64, sd_hz: f64) -> Vec<C> {
        let len = x.len();
        let n = next_pow2(2 * len);
        let plan = self.plans.entry(n).or_insert_with(|| Fft::new(n));
        let mean = x.iter().sum::<f64>() / len.max(1) as f64;
        let mut buf = vec![C::default(); n];
        for (i, v) in x.iter().enumerate() {
            buf[i].re = v - mean;
        }
        plan.forward(&mut buf);
        let df = rate / n as f64;
        for (k, b) in buf.iter_mut().enumerate() {
            if k == 0 || k >= n / 2 {
                *b = C::default();
            } else {
                let f = k as f64 * df;
                let g = 2.0 * m::exp(-0.5 * ((f - fc) / sd_hz) * ((f - fc) / sd_hz));
                *b = b.scale(g);
            }
        }
        plan.inverse(&mut buf);
        buf.truncate(len);
        buf
    }
}

/// Phase locking of `hi` to `lo` at ratio n:1, |mean e^{i(phi_hi - n phi_lo)}|, over the
/// stretch with `trim` samples dropped at each end, and the mean over `nshift` circular
/// time shifts of `hi` of at least `min_shift` samples. None if too short.
pub fn locking(lo: &[C], hi: &[C], n: u32, trim: usize, nshift: usize, min_shift: usize) -> Option<(f64, f64)> {
    locking_vector(lo, hi, n, trim, nshift, min_shift).map(|(z, sur)| (z.abs(), sur))
}

/// As `locking`, but the mean vector itself: its length is the locking and its angle is the
/// phase at which `hi` sits against n times the phase of `lo`. A waveform's harmonic keeps
/// that angle from one window to the next; two rhythms that only happen to lock for a while
/// do not, which is what lets the harmonic test add windows up (spec 6.6).
pub fn locking_vector(lo: &[C], hi: &[C], n: u32, trim: usize, nshift: usize, min_shift: usize) -> Option<(C, f64)> {
    let len = lo.len().min(hi.len());
    if len <= 2 * trim {
        return None;
    }
    let l = len - 2 * trim;
    if l <= 2 * min_shift + 1 || nshift == 0 {
        return None;
    }
    let ua: Vec<C> = lo[trim..trim + l].iter().map(|z| C::cis(n as f64 * z.arg())).collect();
    let ub: Vec<C> = hi[trim..trim + l].iter().map(|z| C::cis(z.arg())).collect();
    let vec_at = |shift: usize| {
        let mut acc = C::default();
        for i in 0..l {
            acc = acc + ub[(i + shift) % l] * ua[i].conj();
        }
        acc.scale(1.0 / l as f64)
    };
    let obs = vec_at(0);
    let span = l - 2 * min_shift;
    let mut sur = 0.0;
    for j in 0..nshift {
        let s = min_shift + if nshift > 1 { j * span / (nshift - 1) } else { span / 2 };
        sur += vec_at(s).abs();
    }
    Some((obs, sur / nshift as f64))
}

/// Locking in excess of the surrogate, scaled to 0..1.
pub fn excess(obs: f64, sur: f64) -> f64 {
    if sur >= 1.0 {
        0.0
    } else {
        ((obs - sur) / (1.0 - sur)).clamp(0.0, 1.0)
    }
}

/// Mean amplitude of an analytic signal over the trimmed stretch.
pub fn mean_amp(z: &[C], trim: usize) -> f64 {
    let len = z.len();
    if len <= 2 * trim {
        return 0.0;
    }
    z[trim..len - trim].iter().map(|v| v.abs()).sum::<f64>() / (len - 2 * trim) as f64
}

/// Lagged locking of two sites around one frequency, with its chance level (spec 9).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LaggedLocking {
    /// Weighted phase lag index (Vinck et al. 2011) over the epochs, 0..1.
    pub wpli: f64,
    /// Mean of the same index with `b`'s epochs shifted against `a`'s by whole epochs.
    pub chance: f64,
    pub epochs: usize,
    pub shifts: usize,
}

/// Weighted phase lag index between `a` and `b` in `[f_lo, f_hi]` Hz, from Hann-windowed
/// epochs of `seg` samples (a power of two) that overlap by half, and its chance level.
///
/// The index is |sum Im(A conj B)| / sum |Im(A conj B)| over epochs and the bins of the band:
/// a cross-spectrum on the real axis (zero lag, which is what a shared reference electrode
/// produces) contributes nothing to either sum.
///
/// The chance level is the same computation with epoch e of `a` paired with epoch e + s of
/// `b` (wrapping), averaged over every shift s of at least `min_shift` epochs from either end.
/// A shift of whole epochs keeps each side's spectrum, the number of epochs and the bias of the
/// estimator (which is large for few epochs), and removes the relationship in time. It does
/// not remove it for a rhythm that stays coherent for longer than the shift: a pure sinusoid
/// is locked to any copy of itself, shifted or not, and then `chance` is as high as `wpli`.
/// That is the correct reading of such a signal: its locking cannot be told from steadiness.
///
/// None with fewer than `min_epochs` epochs, no admissible shift, no bin in the band, or no
/// imaginary cross-spectrum at all.
#[allow(clippy::too_many_arguments)]
pub fn wpli_epochs(a: &[f64], b: &[f64], rate: f64, f_lo: f64, f_hi: f64, seg: usize, min_epochs: usize, min_shift: usize) -> Option<LaggedLocking> {
    let n = a.len().min(b.len());
    if seg < 8 || !seg.is_power_of_two() || n < seg {
        return None;
    }
    let hop = seg / 2;
    let ne = (n - seg) / hop + 1;
    let min_shift = min_shift.max(2); // neighbouring epochs share half their samples
    if ne < min_epochs.max(2 * min_shift + 1) {
        return None;
    }
    let df = rate / seg as f64;
    let k0 = (m::ceil(f_lo / df) as usize).max(1);
    let k1 = (m::floor(f_hi / df) as usize).min(seg / 2 - 1);
    if k1 < k0 {
        return None;
    }
    let nb = k1 - k0 + 1;
    let fft = Fft::new(seg);
    let win: Vec<f64> = (0..seg).map(|i| 0.5 - 0.5 * m::cos(m::TAU * i as f64 / seg as f64)).collect();
    let mut buf = vec![C::default(); seg];
    let mut spec = |x: &[f64]| -> Vec<C> {
        let mut out = Vec::with_capacity(ne * nb);
        for e in 0..ne {
            let xs = &x[e * hop..e * hop + seg];
            let mean = xs.iter().sum::<f64>() / seg as f64;
            for i in 0..seg {
                buf[i] = C::new((xs[i] - mean) * win[i], 0.0);
            }
            fft.forward(&mut buf);
            out.extend_from_slice(&buf[k0..=k1]);
        }
        out
    };
    let sa = spec(a);
    let sb = spec(b);
    let at = |shift: usize| -> Option<f64> {
        let (mut num, mut den) = (0.0, 0.0);
        for e in 0..ne {
            let e2 = (e + shift) % ne;
            for k in 0..nb {
                let im = (sa[e * nb + k] * sb[e2 * nb + k].conj()).im;
                num += im;
                den += im.abs();
            }
        }
        if den > 0.0 {
            Some(num.abs() / den)
        } else {
            None
        }
    };
    let wpli = at(0)?;
    let (mut sum, mut cnt) = (0.0, 0usize);
    for s in min_shift..=(ne - min_shift) {
        if let Some(v) = at(s) {
            sum += v;
            cnt += 1;
        }
    }
    if cnt == 0 {
        return None;
    }
    Some(LaggedLocking { wpli, chance: sum / cnt as f64, epochs: ne, shifts: cnt })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::prng::Rng;

    const RATE: f64 = 256.0;
    const N: usize = 8 * 256;

    /// A narrow-band rhythm at `fc` (Gaussian spectral shape, SD `sd` Hz), unit variance,
    /// with `extra` samples in front so a delayed copy can be cut from the same realization.
    fn rhythm(an: &mut Analytic, rng: &mut Rng, fc: f64, sd: f64, len: usize) -> Vec<f64> {
        let w: Vec<f64> = (0..len).map(|_| rng.normal()).collect();
        let z = an.band(&w, RATE, fc, sd);
        let x: Vec<f64> = z.iter().map(|c| c.re).collect();
        let var = x.iter().map(|v| v * v).sum::<f64>() / len as f64;
        x.iter().map(|v| v / m::sqrt(var)).collect()
    }

    fn noise(rng: &mut Rng, len: usize, sd: f64) -> Vec<f64> {
        (0..len).map(|_| sd * rng.normal()).collect()
    }

    fn add(parts: &[&[f64]]) -> Vec<f64> {
        (0..N).map(|i| parts.iter().map(|p| p[i]).sum()).collect()
    }

    /// Mean wPLI and mean chance over `trials` 8 s windows of a construction.
    fn run(trials: usize, seed: u64, make: impl Fn(&mut Analytic, &mut Rng) -> (Vec<f64>, Vec<f64>)) -> (f64, f64, f64) {
        let mut an = Analytic::default();
        let mut rng = Rng::new(seed);
        let (mut w, mut c, mut above) = (0.0, 0.0, 0.0);
        for _ in 0..trials {
            let (xa, xb) = make(&mut an, &mut rng);
            let r = wpli_epochs(&xa, &xb, RATE, 9.0, 11.0, 256, 6, 2).expect("measurable");
            assert_eq!(r.epochs, 15);
            w += r.wpli;
            c += r.chance;
            if r.wpli > r.chance {
                above += 1.0;
            }
        }
        let t = trials as f64;
        (w / t, c / t, above / t)
    }

    /// Nothing there: two independent rhythms of the same spectrum. The index must sit at
    /// its chance level, which is far from zero with 15 epochs.
    #[test]
    fn wpli_of_independent_rhythms_sits_at_chance() {
        let (w, c, above) = run(300, 11, |an, rng| {
            let (s1, s2) = (rhythm(an, rng, 10.0, 0.5, N), rhythm(an, rng, 10.0, 0.5, N));
            (add(&[&s1, &noise(rng, N, 0.5)]), add(&[&s2, &noise(rng, N, 0.5)]))
        });
        println!("independent: wpli {w:.3}, chance {c:.3}, above chance in {:.0} %", above * 100.0);
        assert!((w - c).abs() < 0.03, "{w} vs {c}");
        assert!(c > 0.15, "the estimator's bias must show in the chance level: {c}");
        assert!((above - 0.5).abs() < 0.1, "{above}");
    }

    /// The shared reference: independent rhythms plus one rhythm of equal amplitude that is
    /// in both channels at the same instant. The old locking excess read 0.27 here (spec 9).
    #[test]
    fn wpli_ignores_a_shared_reference() {
        let (w, c, above) = run(300, 12, |an, rng| {
            let (s1, s2, r) = (rhythm(an, rng, 10.0, 0.5, N), rhythm(an, rng, 10.0, 0.5, N), rhythm(an, rng, 10.0, 0.5, N));
            (add(&[&s1, &r, &noise(rng, N, 0.5)]), add(&[&s2, &r, &noise(rng, N, 0.5)]))
        });
        println!("shared reference: wpli {w:.3}, chance {c:.3}, above chance in {:.0} %", above * 100.0);
        assert!((w - c).abs() < 0.03, "{w} vs {c}");
        assert!((above - 0.5).abs() < 0.1, "{above}");
    }

    /// A true common source that reaches the second site a quarter cycle later.
    #[test]
    fn wpli_finds_a_lagged_common_source() {
        let lag = 6; // samples: 23 ms, 0.23 of a 10 Hz cycle
        let (w, c, above) = run(100, 13, |an, rng| {
            let s = rhythm(an, rng, 10.0, 0.5, N + lag);
            let (a, b) = (&s[lag..], &s[..N]);
            (add(&[a, &noise(rng, N, 0.5)]), add(&[b, &noise(rng, N, 0.5)]))
        });
        println!("lagged source: wpli {w:.3}, chance {c:.3}, above chance in {:.0} %", above * 100.0);
        assert!(w > 0.9, "{w}");
        assert!(c < 0.5, "{c}");
        assert!(above > 0.98, "{above}");
    }

    /// The limit, stated: a common source at zero lag is invisible to this index.
    #[test]
    fn wpli_is_blind_to_zero_lag() {
        let (w, c, _) = run(200, 14, |an, rng| {
            let s = rhythm(an, rng, 10.0, 0.5, N);
            (add(&[&s, &noise(rng, N, 0.5)]), add(&[&s, &noise(rng, N, 0.5)]))
        });
        println!("zero-lag source: wpli {w:.3}, chance {c:.3}");
        assert!((w - c).abs() < 0.08, "{w} vs {c}");
    }

    /// And the other limit: two pure sinusoids a quarter cycle apart are locked whether or
    /// not their epochs are shifted, so the chance level is as high as the index.
    #[test]
    fn wpli_chance_is_high_for_pure_sinusoids() {
        let xa: Vec<f64> = (0..N).map(|i| m::sin(m::TAU * 10.0 * i as f64 / RATE)).collect();
        let xb: Vec<f64> = (0..N).map(|i| m::sin(m::TAU * 10.0 * i as f64 / RATE - 1.2)).collect();
        let r = wpli_epochs(&xa, &xb, RATE, 9.0, 11.0, 256, 6, 2).unwrap();
        assert!(r.wpli > 0.99 && r.chance > 0.99, "{r:?}");
    }

    #[test]
    fn wpli_needs_enough_epochs() {
        let x = vec![0.0; 3 * 256];
        assert!(wpli_epochs(&x, &x, RATE, 9.0, 11.0, 256, 6, 2).is_none());
    }
}
