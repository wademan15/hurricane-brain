//! Heart second-order spectrum (FlameInMind / itHRVe "cepstrum").
//!
//! Dan Winter's recipe (hrv-app.com/coherence.html, docs/research/flameinmind-video-audit.md
//! section 3): the power output of a first FFT, on a linear Hz axis, is the input of a second FFT
//! (a power spectrum of a power spectrum, not an inverse FFT). The primary peak is read between
//! 0.4 and 1.2 on a 0 to 2 axis: near 1.0 reads "in your head", moving toward 0.6 (1/phi) reads
//! "in the heart"; the peak's size is the internal coherence (V1 0:56:16, 0:57:05).
//!
//! Neither the input signal nor the axis unit is published. OUR READING, stated plainly:
//! - Input: the beat train of the current heart source (strap R waves or headset pulses) as unit
//!   impulses at the beat times, `ceps_fs_hz`, over `ceps_window_s`. Its first spectrum is a comb
//!   at the heart rate and its harmonics, with breathing and Mayer sidebands.
//! - Axis: quefrency divided by the mean beat interval, so 1.0 is the plain heart-rate comb.
//!   A peak toward 0.6 means the comb's dominant spacing is phi times the heart rate.
//! - Size: the peak's share of the second-order power over 0.1 to 2 on that axis.
//! Provisional until compared with the app on real data.

use crate::beats::BeatRec;
use crate::dsp::{cos, fft, next_pow2};
use crate::params::HeartParams;
use crate::types::{Measured, Reason};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct SecondOrder {
    /// Primary peak position on the 0-2 axis (quefrency / mean interval), read in
    /// `ceps_peak_lo..ceps_peak_hi`. 1.0 = heart-rate comb; 0.618 = 1/phi.
    pub position: Measured,
    /// The same peak in seconds of quefrency.
    pub quefrency_s: Measured,
    /// Peak share of the second-order power over 0.1-2 (0 to 1).
    pub size: Measured,
}

impl SecondOrder {
    pub fn null(why: Reason) -> Self {
        let m = Measured::null(why);
        SecondOrder { position: m, quefrency_s: m, size: m }
    }
}

impl Default for SecondOrder {
    fn default() -> Self {
        SecondOrder::null(Reason::NoData)
    }
}

pub fn compute(p: &HeartParams, beats: &[BeatRec], first_t: Option<f64>, t: f64) -> SecondOrder {
    let w = p.ceps_window_s;
    match first_t {
        Some(f) if t - f >= w => {}
        Some(_) => return SecondOrder::null(Reason::WarmingUp),
        None => return SecondOrder::null(Reason::NoData),
    }
    let t0 = t - w;
    let win: Vec<&BeatRec> = beats.iter().filter(|b| b.t > t0 && b.t <= t).collect();
    let clean: Vec<&&BeatRec> = win.iter().filter(|b| b.clean()).collect();
    if clean.len() < p.ceps_min_beats as usize || (clean.len() as f64) < p.ceps_min_clean * win.len() as f64 {
        return SecondOrder::null(Reason::InsufficientClean);
    }
    let mean_ibi = clean.iter().map(|b| b.ibi_ms).sum::<f64>() / clean.len() as f64 / 1000.0;
    // Beat train: each clean beat split linearly between its two nearest samples.
    let fs = p.ceps_fs_hz;
    let n = (w * fs).round() as usize;
    let mut x = vec![0.0; n];
    for b in &clean {
        let u = (b.t - t0) * fs;
        let i = u.floor() as usize;
        let fr = u - i as f64;
        if i < n {
            x[i] += 1.0 - fr;
        }
        if i + 1 < n {
            x[i + 1] += fr;
        }
    }
    let m = x.iter().sum::<f64>() / n as f64;
    let nfft = next_pow2(n);
    let mut re = vec![0.0; nfft];
    let mut im = vec![0.0; nfft];
    for i in 0..n {
        re[i] = (x[i] - m) * (0.5 - 0.5 * cos(2.0 * std::f64::consts::PI * i as f64 / n as f64));
    }
    fft(&mut re, &mut im, false);
    let df = fs / nfft as f64;
    let k0 = (p.ceps_spec_lo_hz / df).ceil() as usize;
    let k1 = ((p.ceps_spec_hi_hz / df).floor() as usize).min(nfft / 2);
    if k1 <= k0 + 8 {
        return SecondOrder::null(Reason::NotAvailable);
    }
    let spec: Vec<f64> = (k0..=k1).map(|k| re[k] * re[k] + im[k] * im[k]).collect();
    let tot: f64 = spec.iter().sum();
    if tot <= 0.0 {
        return SecondOrder::null(Reason::NotConfirmed);
    }
    let sm = spec.iter().sum::<f64>() / spec.len() as f64;
    // Second FFT of the (mean-removed) power spectrum, zero padded for a fine quefrency grid.
    let n2 = next_pow2(spec.len() * p.ceps_pad.max(1.0) as usize);
    let mut r2 = vec![0.0; n2];
    let mut i2 = vec![0.0; n2];
    let len = spec.len();
    for (j, v) in spec.iter().enumerate() {
        r2[j] = (v - sm) / tot * (0.5 - 0.5 * cos(2.0 * std::f64::consts::PI * j as f64 / len as f64));
    }
    fft(&mut r2, &mut i2, false);
    let dq = 1.0 / (n2 as f64 * df); // seconds per second-order bin
    let pw: Vec<f64> = (0..=n2 / 2).map(|k| r2[k] * r2[k] + i2[k] * i2[k]).collect();
    let pos = |k: usize| k as f64 * dq / mean_ibi;
    let total: f64 = (1..pw.len()).filter(|&k| pos(k) >= 0.1 && pos(k) <= 2.0).map(|k| pw[k]).sum();
    let mut best: Option<usize> = None;
    for k in 1..pw.len() - 1 {
        let q = pos(k);
        if q < p.ceps_peak_lo || q > p.ceps_peak_hi || !(pw[k] > pw[k - 1] && pw[k] >= pw[k + 1]) {
            continue;
        }
        if best.is_none_or(|b| pw[k] > pw[b]) {
            best = Some(k);
        }
    }
    let Some(k) = best else { return SecondOrder::null(Reason::NotConfirmed) };
    let (a, b, c) = (pw[k - 1], pw[k], pw[k + 1]);
    let den = a - 2.0 * b + c;
    let off = if den < 0.0 { (0.5 * (a - c) / den).clamp(-0.5, 0.5) } else { 0.0 };
    let q_s = (k as f64 + off) * dq;
    // Peak share: the bins within half a cycle of the peak's width (one zero-padded main lobe).
    let half = p.ceps_pad.max(1.0) as usize;
    let lo = k.saturating_sub(half).max(1);
    let hi = (k + half).min(pw.len() - 1);
    let peak: f64 = pw[lo..=hi].iter().sum();
    SecondOrder {
        position: Measured::ok(q_s / mean_ibi),
        quefrency_s: Measured::ok(q_s),
        size: if total > 0.0 { Measured::ok((peak / total).min(1.0)) } else { Measured::null(Reason::NotConfirmed) },
    }
}
