//! Depth measures: signal complexity, criticality, cross-frequency coupling and lagged
//! synchrony, computed from the same clean samples the slow path uses.
//!
//! Research and evidence grades: `docs/research/frontier-measures.md`. Every number that may
//! move is a `Params` field (`depth_*`). Everything here is a pure function of its inputs,
//! except the PAC chance level, which draws circular shifts from a generator the caller seeds
//! from the session seed and the update count, so a replay gives the same numbers.
//!
//! Measures (all null when the data is too short or degenerate, never zero in place of null):
//!
//! - `lempel_ziv`: LZ76 phrase count of the median-binarised signal, c(n) log2(n) / n.
//! - `sample_entropy` / `multiscale_entropy`: SampEn(m, r) on coarse-grained series (Costa).
//! - `higuchi_fd`: Higuchi fractal dimension, slope of log L(k) against log(1/k).
//! - `dfa_exponent`: detrended fluctuation analysis exponent of a series (alpha envelope).
//! - `modulation_index`: Tort's phase-amplitude coupling index with N phase bins.
//! - `wpli`: weighted phase lag index from segment cross-spectra.
//! - `kuramoto`: time-averaged order parameter of several phase series.

use crate::dsp::fft::{next_pow2, Fft, C};
use crate::m;
use crate::prng::Rng;

/// Lempel-Ziv (1976) complexity of the signal binarised about its median, normalised so that
/// a long random sequence scores about 1. None for fewer than 16 samples or a constant signal.
pub fn lempel_ziv(x: &[f64]) -> Option<f64> {
    let n = x.len();
    if n < 16 {
        return None;
    }
    let med = m::median(x)?;
    let s: Vec<u8> = x.iter().map(|&v| u8::from(v > med)).collect();
    if s.iter().all(|&b| b == s[0]) {
        return None;
    }
    let c = lz76_count(&s);
    Some(c as f64 * m::ln(n as f64) / m::ln(2.0) / n as f64)
}

/// Number of phrases in the LZ76 parsing (Kaspar and Schuster 1987 algorithm).
pub fn lz76_count(s: &[u8]) -> usize {
    let n = s.len();
    if n == 0 {
        return 0;
    }
    if n == 1 {
        return 1;
    }
    let (mut i, mut k, mut l, mut c, mut k_max) = (0usize, 1usize, 1usize, 1usize, 1usize);
    loop {
        if s[i + k - 1] == s[l + k - 1] {
            k += 1;
            if l + k > n {
                c += 1;
                break;
            }
        } else {
            if k > k_max {
                k_max = k;
            }
            i += 1;
            if i == l {
                c += 1;
                l += k_max;
                if l + 1 > n {
                    break;
                }
                i = 0;
                k = 1;
                k_max = 1;
            } else {
                k = 1;
            }
        }
    }
    c
}

fn sd(x: &[f64]) -> f64 {
    let n = x.len() as f64;
    let mean = x.iter().sum::<f64>() / n;
    m::sqrt(x.iter().map(|v| (v - mean) * (v - mean)).sum::<f64>() / n)
}

/// Sample entropy -ln(A/B): B counts pairs of templates of length m within tolerance r
/// (Chebyshev distance, self-matches excluded), A the same for length m + 1. None when either
/// count is zero or the series is shorter than m + 2.
pub fn sample_entropy(x: &[f64], mm: usize, r: f64) -> Option<f64> {
    let n = x.len();
    if mm == 0 || n < mm + 2 || !(r > 0.0) {
        return None;
    }
    // Both counts over the same n - m templates, so A and B are comparable.
    let nt = n - mm;
    let (mut a, mut b) = (0u64, 0u64);
    for i in 0..nt {
        for j in (i + 1)..nt {
            let mut ok = true;
            for k in 0..mm {
                if (x[i + k] - x[j + k]).abs() > r {
                    ok = false;
                    break;
                }
            }
            if ok {
                b += 1;
                if (x[i + mm] - x[j + mm]).abs() <= r {
                    a += 1;
                }
            }
        }
    }
    if a == 0 || b == 0 {
        return None;
    }
    Some(-m::ln(a as f64 / b as f64))
}

/// Coarse-grain by non-overlapping means of `tau` samples.
pub fn coarse_grain(x: &[f64], tau: usize) -> Vec<f64> {
    if tau <= 1 {
        return x.to_vec();
    }
    x.chunks_exact(tau).map(|c| c.iter().sum::<f64>() / tau as f64).collect()
}

/// Multiscale entropy at scales 1..=scales with r = r_sd times the SD of the original series
/// (fixed across scales, as Costa et al. 2002). One entry per scale.
pub fn multiscale_entropy(x: &[f64], mm: usize, r_sd: f64, scales: usize) -> Vec<Option<f64>> {
    if x.len() < 4 {
        return vec![None; scales];
    }
    let s = sd(x);
    if !(s > 0.0) {
        return vec![None; scales];
    }
    let r = r_sd * s;
    (1..=scales).map(|tau| sample_entropy(&coarse_grain(x, tau), mm, r)).collect()
}

/// Least-squares slope of y on x. None with fewer than 2 distinct x.
fn slope(xs: &[f64], ys: &[f64]) -> Option<f64> {
    let n = xs.len() as f64;
    if xs.len() < 2 {
        return None;
    }
    let mx = xs.iter().sum::<f64>() / n;
    let my = ys.iter().sum::<f64>() / n;
    let sxx: f64 = xs.iter().map(|x| (x - mx) * (x - mx)).sum();
    let sxy: f64 = xs.iter().zip(ys).map(|(x, y)| (x - mx) * (y - my)).sum();
    if sxx > 0.0 {
        Some(sxy / sxx)
    } else {
        None
    }
}

/// Higuchi (1988) fractal dimension with k = 1..=kmax.
pub fn higuchi_fd(x: &[f64], kmax: usize) -> Option<f64> {
    let n = x.len();
    if kmax < 2 || n < 4 * kmax {
        return None;
    }
    let mut lx = Vec::with_capacity(kmax);
    let mut ly = Vec::with_capacity(kmax);
    for k in 1..=kmax {
        let mut lsum = 0.0;
        let mut cnt = 0usize;
        for mstart in 0..k {
            let steps = (n - 1 - mstart) / k;
            if steps == 0 {
                continue;
            }
            let mut len = 0.0;
            for i in 1..=steps {
                len += (x[mstart + i * k] - x[mstart + (i - 1) * k]).abs();
            }
            lsum += len * (n - 1) as f64 / (steps * k) as f64 / k as f64;
            cnt += 1;
        }
        if cnt == 0 {
            return None;
        }
        let l = lsum / cnt as f64;
        if !(l > 0.0) {
            return None;
        }
        lx.push(m::ln(1.0 / k as f64));
        ly.push(m::ln(l));
    }
    slope(&lx, &ly)
}

/// Detrended fluctuation analysis exponent over the given box sizes (in samples). Boxes are
/// non-overlapping from the start; each box's linear trend is removed from the profile. None
/// unless at least 3 box sizes have 4 or more boxes.
pub fn dfa_exponent(x: &[f64], boxes: &[usize]) -> Option<f64> {
    let n = x.len();
    if n < 16 {
        return None;
    }
    let mean = x.iter().sum::<f64>() / n as f64;
    let mut y = Vec::with_capacity(n);
    let mut acc = 0.0;
    for v in x {
        acc += v - mean;
        y.push(acc);
    }
    let mut lx = Vec::new();
    let mut ly = Vec::new();
    for &b in boxes {
        if b < 4 || n / b < 4 {
            continue;
        }
        let nb = n / b;
        let mut f2 = 0.0;
        for j in 0..nb {
            let seg = &y[j * b..(j + 1) * b];
            let ts: Vec<f64> = (0..b).map(|i| i as f64).collect();
            let sl = slope(&ts, seg).unwrap_or(0.0);
            let mt = (b - 1) as f64 / 2.0;
            let my = seg.iter().sum::<f64>() / b as f64;
            for (i, v) in seg.iter().enumerate() {
                let r = v - (my + sl * (i as f64 - mt));
                f2 += r * r;
            }
        }
        let f = m::sqrt(f2 / (nb * b) as f64);
        if !(f > 0.0) {
            continue;
        }
        lx.push(m::ln(b as f64));
        ly.push(m::ln(f));
    }
    if lx.len() < 3 {
        return None;
    }
    slope(&lx, &ly)
}

/// Analytic signal of `x` restricted to the band [lo, hi] Hz, by zeroing FFT bins (x is
/// demeaned and zero padded to a power of two). Returns the first x.len() complex samples.
pub fn analytic_band(x: &[f64], fs: f64, lo: f64, hi: f64) -> Vec<C> {
    let n = x.len();
    let nf = next_pow2(n.max(2));
    let fft = Fft::new(nf);
    let mean = x.iter().sum::<f64>() / n.max(1) as f64;
    let mut a: Vec<C> = (0..nf).map(|i| C::new(if i < n { x[i] - mean } else { 0.0 }, 0.0)).collect();
    fft.forward(&mut a);
    let df = fs / nf as f64;
    for (k, v) in a.iter_mut().enumerate() {
        let f = k as f64 * df;
        let keep = k > 0 && k < nf / 2 && f >= lo && f <= hi;
        *v = if keep { v.scale(2.0) } else { C::default() };
    }
    fft.inverse(&mut a);
    a.truncate(n);
    a
}

/// Tort et al. (2010) modulation index of amplitude `amp` by phase `phase` (radians), with
/// `nbins` equal phase bins. 0 = no coupling, 1 = all amplitude in one bin.
pub fn modulation_index(phase: &[f64], amp: &[f64], nbins: usize) -> Option<f64> {
    let n = phase.len().min(amp.len());
    if nbins < 2 || n < nbins * 4 {
        return None;
    }
    let mut sum = vec![0.0; nbins];
    let mut cnt = vec![0usize; nbins];
    for i in 0..n {
        let u = (phase[i] + m::PI) / m::TAU;
        let mut b = m::floor(u * nbins as f64) as isize;
        if b < 0 {
            b = 0;
        }
        let b = (b as usize).min(nbins - 1);
        sum[b] += amp[i];
        cnt[b] += 1;
    }
    if cnt.iter().any(|&c| c == 0) {
        return None;
    }
    let means: Vec<f64> = sum.iter().zip(&cnt).map(|(s, &c)| s / c as f64).collect();
    let tot: f64 = means.iter().sum();
    if !(tot > 0.0) {
        return None;
    }
    let mut h = 0.0;
    for v in &means {
        let p = v / tot;
        if p > 0.0 {
            h -= p * m::ln(p);
        }
    }
    let hmax = m::ln(nbins as f64);
    Some((hmax - h) / hmax)
}

/// Result of a coupling test: the observed index, the surrogate mean and SD, and z.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CouplingTest {
    pub mi: f64,
    pub chance_mean: f64,
    pub chance_sd: f64,
    pub z: f64,
}

/// Phase-amplitude coupling of `x` (fs Hz): phase of [lo] band, amplitude envelope of [hi]
/// band, `edge` samples dropped from both ends, chance by `nsur` circular shifts of the
/// amplitude by at least `min_shift` samples, drawn from `rng`.
#[allow(clippy::too_many_arguments)]
pub fn pac_test(x: &[f64], fs: f64, lo: [f64; 2], hi: [f64; 2], nbins: usize, edge: usize, nsur: usize, min_shift: usize, rng: &mut Rng) -> Option<CouplingTest> {
    if x.len() <= 2 * edge + 2 * min_shift + nbins * 4 || nsur < 2 {
        return None;
    }
    let lo_a = analytic_band(x, fs, lo[0], lo[1]);
    let hi_a = analytic_band(x, fs, hi[0], hi[1]);
    let n = x.len() - 2 * edge;
    let ph: Vec<f64> = lo_a[edge..edge + n].iter().map(|c| c.arg()).collect();
    let am: Vec<f64> = hi_a[edge..edge + n].iter().map(|c| c.abs()).collect();
    let mi = modulation_index(&ph, &am, nbins)?;
    let mut sur = Vec::with_capacity(nsur);
    let mut shifted = vec![0.0; n];
    for _ in 0..nsur {
        let s = rng.range(min_shift as u64, (n - min_shift) as u64) as usize;
        for i in 0..n {
            shifted[i] = am[(i + s) % n];
        }
        if let Some(v) = modulation_index(&ph, &shifted, nbins) {
            sur.push(v);
        }
    }
    if sur.len() < 2 {
        return None;
    }
    let mean = sur.iter().sum::<f64>() / sur.len() as f64;
    let var = sur.iter().map(|v| (v - mean) * (v - mean)).sum::<f64>() / (sur.len() - 1) as f64;
    let sdv = m::sqrt(var);
    let z = if sdv > 0.0 { (mi - mean) / sdv } else { 0.0 };
    Some(CouplingTest { mi, chance_mean: mean, chance_sd: sdv, z })
}

/// Weighted phase lag index (Vinck et al. 2011) between x and y in [lo, hi] Hz, from
/// Hann-windowed non-overlapping segments of `seg` samples (a power of two). None with fewer
/// than `min_segs` segments or no imaginary cross-spectrum at all.
pub fn wpli(x: &[f64], y: &[f64], fs: f64, lo: f64, hi: f64, seg: usize, min_segs: usize) -> Option<f64> {
    let n = x.len().min(y.len());
    if seg < 8 || !seg.is_power_of_two() || n / seg < min_segs.max(1) {
        return None;
    }
    let fft = Fft::new(seg);
    let win: Vec<f64> = (0..seg).map(|i| 0.5 - 0.5 * m::cos(m::TAU * i as f64 / seg as f64)).collect();
    let df = fs / seg as f64;
    let (mut num, mut den) = (0.0, 0.0);
    let mut a = vec![C::default(); seg];
    let mut b = vec![C::default(); seg];
    for s in 0..n / seg {
        let xs = &x[s * seg..(s + 1) * seg];
        let ys = &y[s * seg..(s + 1) * seg];
        let mx = xs.iter().sum::<f64>() / seg as f64;
        let my = ys.iter().sum::<f64>() / seg as f64;
        for i in 0..seg {
            a[i] = C::new((xs[i] - mx) * win[i], 0.0);
            b[i] = C::new((ys[i] - my) * win[i], 0.0);
        }
        fft.forward(&mut a);
        fft.forward(&mut b);
        for k in 1..seg / 2 {
            let f = k as f64 * df;
            if f < lo || f > hi {
                continue;
            }
            let im = (a[k] * b[k].conj()).im;
            num += im;
            den += im.abs();
        }
    }
    if !(den > 0.0) {
        return None;
    }
    Some(num.abs() / den)
}

/// Time-averaged Kuramoto order parameter of several equal-length phase series.
pub fn kuramoto(phases: &[Vec<f64>]) -> Option<f64> {
    let k = phases.len();
    if k < 2 {
        return None;
    }
    let n = phases.iter().map(|p| p.len()).min()?;
    if n == 0 {
        return None;
    }
    let mut acc = 0.0;
    for t in 0..n {
        let (mut re, mut im) = (0.0, 0.0);
        for p in phases {
            re += m::cos(p[t]);
            im += m::sin(p[t]);
        }
        acc += m::hypot(re, im) / k as f64;
    }
    Some(acc / n as f64)
}

/// Band amplitude of one segment: root of the mean power over [lo, hi] Hz bins of a
/// Hann-windowed periodogram (a stable envelope sample for DFA). `x.len()` a power of two.
pub fn band_amplitude(x: &[f64], fs: f64, lo: f64, hi: f64) -> Option<f64> {
    let n = x.len();
    if n < 8 || !n.is_power_of_two() {
        return None;
    }
    let fft = Fft::new(n);
    let mean = x.iter().sum::<f64>() / n as f64;
    let mut a: Vec<C> = (0..n).map(|i| C::new((x[i] - mean) * (0.5 - 0.5 * m::cos(m::TAU * i as f64 / n as f64)), 0.0)).collect();
    fft.forward(&mut a);
    let df = fs / n as f64;
    let (mut s, mut c) = (0.0, 0usize);
    for (k, v) in a.iter().enumerate().take(n / 2).skip(1) {
        let f = k as f64 * df;
        if f >= lo && f <= hi {
            s += v.norm_sqr();
            c += 1;
        }
    }
    if c == 0 {
        return None;
    }
    let v = m::sqrt(s / c as f64);
    if v > 0.0 {
        Some(v)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn noise(n: usize, seed: u64) -> Vec<f64> {
        let mut r = Rng::new(seed);
        (0..n).map(|_| r.normal()).collect()
    }

    fn sine(n: usize, f: f64, fs: f64) -> Vec<f64> {
        (0..n).map(|i| m::sin(m::TAU * f * i as f64 / fs)).collect()
    }

    #[test]
    fn lz_noise_near_one_sine_low() {
        let lz_n = lempel_ziv(&noise(1024, 1)).unwrap();
        let lz_s = lempel_ziv(&sine(1024, 10.0, 256.0)).unwrap();
        assert!(lz_n > 0.85 && lz_n < 1.2, "noise {lz_n}");
        assert!(lz_s < 0.25, "sine {lz_s}");
        assert!(lempel_ziv(&[1.0; 64]).is_none());
    }

    #[test]
    fn lz76_known_count() {
        // 0001101001000101 parses as 0 | 001 | 10 | 100 | 1000 | 101: 6 phrases.
        let s: Vec<u8> = "0001101001000101".bytes().map(|b| b - b'0').collect();
        assert_eq!(lz76_count(&s), 6);
    }

    #[test]
    fn sampen_noise_above_sine() {
        let n = noise(800, 2);
        let s = sine(800, 10.0, 256.0);
        let en = sample_entropy(&n, 2, 0.2 * sd(&n)).unwrap();
        let es = sample_entropy(&s, 2, 0.2 * sd(&s)).unwrap();
        assert!(en > 1.5, "noise {en}");
        assert!(es < 0.6, "sine {es}");
    }

    #[test]
    fn mse_white_noise_falls_with_scale() {
        let v = multiscale_entropy(&noise(2000, 3), 2, 0.15, 5);
        let a = v[0].unwrap();
        let e = v[4].unwrap();
        assert!(e < a, "white noise entropy should fall with scale: {a} -> {e}");
    }

    #[test]
    fn higuchi_noise_two_line_one() {
        let dn = higuchi_fd(&noise(1024, 4), 10).unwrap();
        let ds = higuchi_fd(&sine(1024, 2.0, 256.0), 10).unwrap();
        assert!((dn - 2.0).abs() < 0.1, "noise {dn}");
        assert!((ds - 1.0).abs() < 0.1, "smooth {ds}");
    }

    #[test]
    fn dfa_white_half_brown_one_and_half() {
        let w = noise(4096, 5);
        let mut b = Vec::with_capacity(w.len());
        let mut acc = 0.0;
        for v in &w {
            acc += v;
            b.push(acc);
        }
        let boxes = [16, 32, 64, 128, 256];
        let aw = dfa_exponent(&w, &boxes).unwrap();
        let ab = dfa_exponent(&b, &boxes).unwrap();
        assert!((aw - 0.5).abs() < 0.1, "white {aw}");
        assert!((ab - 1.5).abs() < 0.15, "brown {ab}");
    }

    #[test]
    fn pac_finds_planted_coupling_and_not_noise() {
        let fs = 256.0;
        let n = 2048;
        let mut r = Rng::new(9);
        // Theta as band-limited noise: a perfectly periodic rhythm would defeat time-shift
        // surrogates (every shift of a periodic envelope is equally coupled).
        let th_raw: Vec<f64> = analytic_band(&noise(n, 21), fs, 4.0, 8.0).iter().map(|c| c.re).collect();
        let s = sd(&th_raw);
        let th: Vec<f64> = th_raw.iter().map(|v| v / s).collect();
        let coupled: Vec<f64> = (0..n)
            .map(|i| {
                let t = i as f64 / fs;
                th[i] + (1.0 + 0.6 * th[i].clamp(-1.5, 1.5)) * 0.4 * m::sin(m::TAU * 20.0 * t) + 0.3 * r.normal()
            })
            .collect();
        let plain: Vec<f64> = (0..n)
            .map(|i| {
                let t = i as f64 / fs;
                th[i] + 0.4 * m::sin(m::TAU * 20.0 * t) + 0.3 * r.normal()
            })
            .collect();
        let mut g = Rng::new(1);
        let c = pac_test(&coupled, fs, [4.0, 8.0], [13.0, 30.0], 18, 128, 50, 256, &mut g).unwrap();
        let mut g = Rng::new(1);
        let p = pac_test(&plain, fs, [4.0, 8.0], [13.0, 30.0], 18, 128, 50, 256, &mut g).unwrap();
        assert!(c.z > 5.0, "coupled z {}", c.z);
        assert!(p.z < 3.0, "plain z {}", p.z);
        // Deterministic with the same seed.
        let mut g = Rng::new(1);
        assert_eq!(pac_test(&coupled, fs, [4.0, 8.0], [13.0, 30.0], 18, 128, 50, 256, &mut g).unwrap(), c);
    }

    #[test]
    fn wpli_lagged_vs_zero_lag() {
        let fs = 256.0;
        let n = 2048;
        let base = noise(n + 8, 11);
        // Band-limit to alpha so a lag of 6 samples is a clear phase lag.
        let alpha: Vec<f64> = analytic_band(&base, fs, 8.0, 13.0).iter().map(|c| c.re).collect();
        let x: Vec<f64> = alpha[8..].iter().zip(noise(n, 12)).map(|(a, e)| a + 0.2 * e).collect();
        let lagged: Vec<f64> = alpha[2..2 + n].iter().zip(noise(n, 13)).map(|(a, e)| a + 0.2 * e).collect();
        let zero: Vec<f64> = alpha[8..].iter().zip(noise(n, 14)).map(|(a, e)| a + 0.2 * e).collect();
        let wl = wpli(&x, &lagged, fs, 8.0, 13.0, 256, 4).unwrap();
        let wz = wpli(&x, &zero, fs, 8.0, 13.0, 256, 4).unwrap();
        assert!(wl > 0.8, "lagged {wl}");
        assert!(wz < 0.5, "zero lag {wz}");
    }

    #[test]
    fn kuramoto_locked_and_random() {
        let a: Vec<f64> = (0..500).map(|i| m::wrap_pi(i as f64 * 0.1)).collect();
        let b = a.clone();
        assert!((kuramoto(&[a.clone(), b]).unwrap() - 1.0).abs() < 1e-9);
        let mut r = Rng::new(3);
        let c: Vec<f64> = (0..500).map(|_| r.uniform(-m::PI, m::PI)).collect();
        let d: Vec<f64> = (0..500).map(|_| r.uniform(-m::PI, m::PI)).collect();
        assert!(kuramoto(&[c, d]).unwrap() < 0.75);
    }

    #[test]
    fn band_amplitude_tracks_size() {
        let a = band_amplitude(&sine(256, 10.0, 256.0), 256.0, 8.0, 13.0).unwrap();
        let b = band_amplitude(&sine(256, 10.0, 256.0).iter().map(|v| v * 2.0).collect::<Vec<_>>(), 256.0, 8.0, 13.0).unwrap();
        assert!((b / a - 2.0).abs() < 1e-9);
    }
}
