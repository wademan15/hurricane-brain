//! Is the pulse leaking into the EEG? (headset features A.3, spec 13 "Pulse artifact".)
//!
//! The heart engine keeps the raw EEG of the last `pulse_leak_window_s` (+ margin), handed over by
//! the session glue. Every coupling update it averages the EEG of each channel time-locked to the
//! beats of the current heart source (epoch `pulse_leak_epoch_start_s`..`pulse_leak_epoch_end_s`
//! around each beat; each epoch has its own mean removed; epochs with a missing sample or a
//! peak-to-peak above `pulse_leak_max_uv` are skipped). The statistic is the RMS of that average.
//!
//! Chance: the same statistic with all beat times circularly shifted by one common random offset
//! within the window (`pulse_leak_surrogates` offsets from the session seed; the shift keeps the
//! number and spacing of beats). p = (1 + #surrogates >= observed) / (1 + surrogates). A channel is
//! suspect when p <= `pulse_leak_p`, observed / surrogate mean >= `pulse_leak_min_ratio`, and at least
//! `pulse_leak_min_epochs` epochs were used.
//!
//! The heartbeat-evoked EEG response is real brain activity too (a few microvolts at most), so a
//! suspect channel means "time-locked to the pulse", which for coupling is exactly what must not be
//! read as brain-heart coupling. Optical pulse beats lag the heartbeat with a slowly varying delay;
//! the delay is constant enough within a beat-locked average for the test, smearing it slightly.

use crate::dsp::{fnv1a, Rng};
use crate::params::HeartParams;
use crate::types::{Measured, PulseLeak, Reason};
use std::collections::VecDeque;

#[derive(Debug, Clone, Default)]
pub struct PulseLeakDetector {
    pub names: Vec<String>,
    rate: f64,
    buf: Vec<VecDeque<f32>>,
    buf_start: u64,
    next_idx: Option<u64>,
}

impl PulseLeakDetector {
    pub fn set_layout(&mut self, names: Vec<String>, rate_hz: f64) {
        self.buf = vec![VecDeque::new(); names.len()];
        self.names = names;
        self.rate = rate_hz;
        self.buf_start = 0;
        self.next_idx = None;
    }

    pub fn active(&self) -> bool {
        !self.names.is_empty() && self.rate > 0.0
    }

    /// EEG samples interleaved by channel; `first_index` on the session's EEG sample clock.
    pub fn push(&mut self, p: &HeartParams, first_index: u64, samples: &[f32]) {
        let nch = self.names.len();
        if nch == 0 || samples.len() < nch {
            return;
        }
        let n = samples.len() / nch;
        let keep = ((p.pulse_leak_window_s + p.pulse_leak_epoch_end_s.abs() + 5.0) * self.rate).ceil() as u64;
        let mut skip = 0usize;
        match self.next_idx {
            None => {
                self.buf_start = first_index;
                self.next_idx = Some(first_index);
            }
            Some(nx) if first_index > nx => {
                let gap = first_index - nx;
                if gap > keep {
                    for b in self.buf.iter_mut() {
                        b.clear();
                    }
                    self.buf_start = first_index;
                } else {
                    for b in self.buf.iter_mut() {
                        for _ in 0..gap {
                            b.push_back(f32::NAN);
                        }
                    }
                }
            }
            Some(nx) if first_index < nx => skip = (nx - first_index).min(n as u64) as usize,
            _ => {}
        }
        for i in skip..n {
            for c in 0..nch {
                self.buf[c].push_back(samples[i * nch + c]);
            }
        }
        self.next_idx = Some(first_index.max(self.next_idx.unwrap()) + (n - skip) as u64);
        let len = self.buf[0].len() as u64;
        if len > keep {
            let drop = (len - keep) as usize;
            for b in self.buf.iter_mut() {
                b.drain(..drop);
            }
            self.buf_start += drop as u64;
        }
    }

    /// Beat-locked statistic per channel for beats (session times) in (t - window, t].
    pub fn compute(&self, p: &HeartParams, seed: u64, slot: i64, beats: &[f64], t: f64) -> Vec<PulseLeak> {
        if !self.active() || self.buf.is_empty() {
            return Vec::new();
        }
        let fs = self.rate;
        let w = p.pulse_leak_window_s;
        let t0 = t - w;
        let e0 = (p.pulse_leak_epoch_start_s * fs).round() as i64;
        let e1 = (p.pulse_leak_epoch_end_s * fs).round() as i64;
        let len = (e1 - e0).max(2) as usize;
        let in_win: Vec<f64> = beats.iter().copied().filter(|&b| b > t0 && b <= t).collect();
        let n_sur = p.pulse_leak_surrogates.max(1.0) as usize;
        let mut rng = Rng::new(seed ^ fnv1a("pulse_leak") ^ (slot as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let offsets: Vec<f64> = (0..n_sur).map(|_| w * (0.1 + 0.8 * rng.uniform())).collect();
        let buf_lo = self.buf_start as i64;
        let buf_hi = buf_lo + self.buf[0].len() as i64;
        let mut out = Vec::with_capacity(self.names.len());
        for (c, name) in self.names.iter().enumerate() {
            let b = &self.buf[c];
            let epoch = |bt: f64, acc: &mut Vec<f64>| -> bool {
                let s0 = (bt * fs).round() as i64 + e0;
                if s0 < buf_lo || s0 + len as i64 > buf_hi {
                    return false;
                }
                let mut seg = Vec::with_capacity(len);
                let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
                for k in 0..len {
                    let v = b[(s0 - buf_lo) as usize + k] as f64;
                    if !v.is_finite() {
                        return false;
                    }
                    lo = lo.min(v);
                    hi = hi.max(v);
                    seg.push(v);
                }
                if hi - lo > p.pulse_leak_max_uv {
                    return false;
                }
                let m = seg.iter().sum::<f64>() / len as f64;
                for k in 0..len {
                    acc[k] += seg[k] - m;
                }
                true
            };
            let stat = |times: &mut dyn Iterator<Item = f64>| -> (f64, usize) {
                let mut acc = vec![0.0; len];
                let mut used = 0usize;
                for bt in times {
                    if epoch(bt, &mut acc) {
                        used += 1;
                    }
                }
                if used == 0 {
                    return (0.0, 0);
                }
                let avg: Vec<f64> = acc.iter().map(|v| v / used as f64).collect();
                let m = avg.iter().sum::<f64>() / len as f64;
                ((avg.iter().map(|v| (v - m) * (v - m)).sum::<f64>() / len as f64).sqrt(), used)
            };
            let (obs, used) = stat(&mut in_win.iter().copied());
            if (used as f64) < p.pulse_leak_min_epochs {
                out.push(PulseLeak {
                    channel: name.clone(),
                    ratio: Measured::null(Reason::TooFewBeats),
                    p: Measured::null(Reason::TooFewBeats),
                    suspect: false,
                });
                continue;
            }
            let mut sur = Vec::with_capacity(n_sur);
            for &off in &offsets {
                let mut it = in_win.iter().map(|&bt| t0 + ((bt - t0 + off) % w));
                sur.push(stat(&mut it).0);
            }
            let mean = sur.iter().sum::<f64>() / n_sur as f64;
            let ge = sur.iter().filter(|&&s| s >= obs).count();
            let pv = (1 + ge) as f64 / (1 + n_sur) as f64;
            let ratio = if mean > 0.0 { obs / mean } else { f64::NAN };
            let suspect = pv <= p.pulse_leak_p && ratio >= p.pulse_leak_min_ratio;
            out.push(PulseLeak { channel: name.clone(), ratio: Measured::ok(ratio), p: Measured::ok(pv), suspect });
        }
        out
    }
}

/// Channels a brain series is computed from, by its name's site suffix.
pub fn channels_for(series: &str, names: &[String]) -> Vec<String> {
    let want: &[&str] = if series.ends_with("@temporal") {
        &["TP9", "TP10"]
    } else if series.ends_with("@frontal") {
        &["AF7", "AF8"]
    } else {
        &[]
    };
    if want.is_empty() {
        names.to_vec()
    } else {
        names.iter().filter(|n| want.contains(&n.as_str())).cloned().collect()
    }
}
