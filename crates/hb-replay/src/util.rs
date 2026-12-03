//! Statistics and spectral helpers for the harness's own (labelled "harness") calculations.
//! Deterministic: libm for transcendental maths, hb-engine's in-crate FFT and multitaper.

use hb_engine::dsp::fft::{next_pow2, Fft, C};
use hb_engine::spectral::Multitaper;
use serde_json::{json, Value};

pub fn finite(v: &[f64]) -> Vec<f64> {
    v.iter().copied().filter(|x| x.is_finite()).collect()
}

pub fn mean(v: &[f64]) -> Option<f64> {
    let f = finite(v);
    if f.is_empty() {
        None
    } else {
        Some(f.iter().sum::<f64>() / f.len() as f64)
    }
}

pub fn sd(v: &[f64]) -> Option<f64> {
    let f = finite(v);
    if f.len() < 2 {
        return None;
    }
    let m = f.iter().sum::<f64>() / f.len() as f64;
    Some(libm::sqrt(f.iter().map(|x| (x - m) * (x - m)).sum::<f64>() / (f.len() - 1) as f64))
}

/// Quantile by linear interpolation between order statistics (type 7).
pub fn quantile(v: &[f64], q: f64) -> Option<f64> {
    let mut f = finite(v);
    if f.is_empty() {
        return None;
    }
    f.sort_by(f64::total_cmp);
    let h = (f.len() - 1) as f64 * q.clamp(0.0, 1.0);
    let lo = libm::floor(h) as usize;
    let hi = (lo + 1).min(f.len() - 1);
    Some(f[lo] + (h - lo as f64) * (f[hi] - f[lo]))
}

pub fn median(v: &[f64]) -> Option<f64> {
    quantile(v, 0.5)
}

/// Least-squares slope of y on x (finite pairs only).
pub fn slope(x: &[f64], y: &[f64]) -> Option<f64> {
    let pts: Vec<(f64, f64)> = x.iter().zip(y).filter(|(a, b)| a.is_finite() && b.is_finite()).map(|(a, b)| (*a, *b)).collect();
    if pts.len() < 3 {
        return None;
    }
    let n = pts.len() as f64;
    let mx = pts.iter().map(|p| p.0).sum::<f64>() / n;
    let my = pts.iter().map(|p| p.1).sum::<f64>() / n;
    let sxx: f64 = pts.iter().map(|p| (p.0 - mx) * (p.0 - mx)).sum();
    let sxy: f64 = pts.iter().map(|p| (p.0 - mx) * (p.1 - my)).sum();
    if sxx > 0.0 {
        Some(sxy / sxx)
    } else {
        None
    }
}

/// Pearson correlation of finite pairs.
pub fn corr(x: &[f64], y: &[f64]) -> Option<f64> {
    let pts: Vec<(f64, f64)> = x.iter().zip(y).filter(|(a, b)| a.is_finite() && b.is_finite()).map(|(a, b)| (*a, *b)).collect();
    if pts.len() < 8 {
        return None;
    }
    let n = pts.len() as f64;
    let mx = pts.iter().map(|p| p.0).sum::<f64>() / n;
    let my = pts.iter().map(|p| p.1).sum::<f64>() / n;
    let (mut sxx, mut syy, mut sxy) = (0.0, 0.0, 0.0);
    for p in &pts {
        sxx += (p.0 - mx) * (p.0 - mx);
        syy += (p.1 - my) * (p.1 - my);
        sxy += (p.0 - mx) * (p.1 - my);
    }
    if sxx > 0.0 && syy > 0.0 {
        Some(sxy / libm::sqrt(sxx * syy))
    } else {
        None
    }
}

/// A number or null, rounded to 6 significant digits so the outputs stay readable and
/// byte-stable.
pub fn num(v: Option<f64>) -> Value {
    match v {
        Some(x) if x.is_finite() => {
            if x == 0.0 {
                return json!(0.0);
            }
            let mag = libm::floor(libm::log10(x.abs()));
            let p = libm::pow(10.0, 5.0 - mag);
            let r = libm::round(x * p) / p;
            json!(r)
        }
        _ => Value::Null,
    }
}

/// {median, p10, p90, n} of a sample.
pub fn dist(v: &[f64]) -> Value {
    json!({ "median": num(median(v)), "p10": num(quantile(v, 0.1)), "p90": num(quantile(v, 0.9)), "n": finite(v).len() })
}

pub fn fmt(v: Option<f64>) -> String {
    match v {
        Some(x) if x.is_finite() => {
            let a = x.abs();
            if x.fract() == 0.0 && a < 1e6 {
                format!("{x:.0}")
            } else if a != 0.0 && !(1e-3..1e5).contains(&a) {
                format!("{x:.3e}")
            } else if a >= 100.0 {
                format!("{x:.1}")
            } else if a >= 1.0 {
                format!("{x:.3}")
            } else {
                format!("{x:.4}")
            }
        }
        _ => "null".into(),
    }
}

pub fn fmtv(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Number(n) => fmt(n.as_f64()),
        Value::String(s) => s.clone(),
        Value::Bool(b) => b.to_string(),
        other => other.to_string(),
    }
}

/// Whether `f` lies within `half` Hz of the mains line or a harmonic.
pub fn near_mains(f: f64, mains: Option<u32>, half: f64) -> bool {
    let Some(m) = mains else { return false };
    let m = m as f64;
    let k = libm::round(f / m);
    k >= 1.0 && (f - k * m).abs() <= half
}

/// Averaged multitaper spectrum over stretches of `win` samples (hop `hop`) taken from `x`;
/// stretches holding any NaN or a peak-to-peak range above `max_p2p` are skipped. Returns
/// (frequencies, PSD in uV^2/Hz, number of stretches).
pub struct MtAvg {
    mt: Multitaper,
    win: usize,
}

impl MtAvg {
    pub fn new(rate: f64, win: usize, w_hz: f64) -> MtAvg {
        let grid = rate / win as f64;
        MtAvg { mt: Multitaper::new(rate, win, win, win, w_hz, grid, rate / 2.0), win }
    }

    pub fn df(&self) -> f64 {
        self.mt.df
    }

    /// Mean eigenspectrum of one stretch (len == win), or None.
    pub fn one(&self, x: &[f64]) -> Option<Vec<f64>> {
        if x.len() != self.win || x.iter().any(|v| !v.is_finite()) {
            return None;
        }
        let mut eig = Vec::new();
        self.mt.eigenspectra(x, &mut eig);
        if eig.is_empty() {
            return None;
        }
        let mut s = vec![0.0; eig[0].len()];
        for e in &eig {
            for (a, b) in s.iter_mut().zip(e) {
                *a += b;
            }
        }
        let k = eig.len() as f64;
        s.iter_mut().for_each(|v| *v /= k);
        Some(s)
    }

    /// Average over windows starting at `starts`.
    pub fn average(&self, x: &[f32], starts: &[usize], max_p2p: f64) -> (Vec<f64>, usize) {
        let mut acc: Vec<f64> = Vec::new();
        let mut n = 0;
        for &s in starts {
            if s + self.win > x.len() {
                continue;
            }
            let seg: Vec<f64> = x[s..s + self.win].iter().map(|v| *v as f64).collect();
            let lo = seg.iter().copied().fold(f64::INFINITY, f64::min);
            let hi = seg.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            if hi - lo > max_p2p || hi.is_nan() || lo.is_nan() {
                continue;
            }
            if let Some(sp) = self.one(&seg) {
                if acc.is_empty() {
                    acc = vec![0.0; sp.len()];
                }
                for (a, b) in acc.iter_mut().zip(&sp) {
                    *a += b;
                }
                n += 1;
            }
        }
        if n > 0 {
            acc.iter_mut().for_each(|v| *v /= n as f64);
        }
        (acc, n)
    }
}

/// Power in [lo, hi] Hz of a PSD on a grid of spacing df, uV^2.
pub fn band_power(psd: &[f64], df: f64, lo: f64, hi: f64) -> f64 {
    psd.iter().enumerate().filter(|(i, _)| {
        let f = *i as f64 * df;
        f >= lo && f <= hi
    }).map(|(_, p)| p * df).sum()
}

/// Analytic-signal amplitude envelope of `x` band-passed to [lo, hi] Hz by an ideal FFT mask
/// (zero-padded to a power of two). NaN in, NaN out is not supported: the caller fills gaps.
pub fn band_envelope(x: &[f64], rate: f64, lo: f64, hi: f64) -> Vec<f64> {
    let n = next_pow2(x.len().max(2));
    let fft = Fft::new(n);
    let m = x.iter().sum::<f64>() / x.len().max(1) as f64;
    let mut a: Vec<C> = (0..n).map(|i| C::new(if i < x.len() { x[i] - m } else { 0.0 }, 0.0)).collect();
    fft.forward(&mut a);
    for (k, v) in a.iter_mut().enumerate() {
        let f = k as f64 * rate / n as f64;
        // Positive frequencies inside the band doubled, everything else zeroed: analytic signal.
        if k == 0 || k >= n / 2 || f < lo || f > hi {
            *v = C::default();
        } else {
            *v = v.scale(2.0);
        }
    }
    fft.inverse(&mut a);
    a.iter().take(x.len()).map(|c| c.abs()).collect()
}

/// Two-sided p-value-free summary: Mann-Whitney U as a z score (normal approximation, ties
/// averaged). Positive when `a` tends to exceed `b`. Epochs are autocorrelated, so this
/// overstates significance; it is reported as a descriptive effect size.
pub fn mann_whitney_z(a: &[f64], b: &[f64]) -> Option<f64> {
    let a = finite(a);
    let b = finite(b);
    if a.len() < 3 || b.len() < 3 {
        return None;
    }
    let mut all: Vec<(f64, bool)> = a.iter().map(|x| (*x, true)).chain(b.iter().map(|x| (*x, false))).collect();
    all.sort_by(|x, y| x.0.total_cmp(&y.0));
    let mut ranks = vec![0.0; all.len()];
    let mut i = 0;
    while i < all.len() {
        let mut j = i;
        while j + 1 < all.len() && all[j + 1].0 == all[i].0 {
            j += 1;
        }
        let r = (i + j) as f64 / 2.0 + 1.0;
        for rk in ranks.iter_mut().take(j + 1).skip(i) {
            *rk = r;
        }
        i = j + 1;
    }
    let (na, nb) = (a.len() as f64, b.len() as f64);
    let ra: f64 = all.iter().zip(&ranks).filter(|(x, _)| x.1).map(|(_, r)| r).sum();
    let u = ra - na * (na + 1.0) / 2.0;
    let mu = na * nb / 2.0;
    let s = libm::sqrt(na * nb * (na + nb + 1.0) / 12.0);
    Some((u - mu) / s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quantiles() {
        let v = [1.0, 2.0, 3.0, 4.0, 5.0];
        assert_eq!(median(&v), Some(3.0));
        assert_eq!(quantile(&v, 0.25), Some(2.0));
        assert_eq!(quantile(&[], 0.5), None);
    }

    #[test]
    fn envelope_of_tone() {
        let x: Vec<f64> = (0..1024).map(|i| 3.0 * libm::sin(2.0 * std::f64::consts::PI * 10.0 * i as f64 / 256.0)).collect();
        let e = band_envelope(&x, 256.0, 8.0, 12.0);
        assert!((e[512] - 3.0).abs() < 0.05, "{}", e[512]);
    }

    #[test]
    fn mains_zone() {
        assert!(near_mains(119.0, Some(60), 2.0));
        assert!(!near_mains(100.0, Some(60), 2.0));
        assert!(!near_mains(60.0, None, 2.0));
    }

    #[test]
    fn num_rounds() {
        assert_eq!(num(Some(1.23456789)), json!(1.23457));
        assert_eq!(num(None), Value::Null);
    }
}
