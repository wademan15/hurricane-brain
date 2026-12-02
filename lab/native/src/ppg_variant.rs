//! Pulse detection from the headset's optical sensor (PPG), 64 Hz, up to 3 channels.
//!
//! Every `ppg_step_samples` samples (on a fixed grid of the sample index, so the result does not
//! depend on how the input was chunked) the last `ppg_window_s` of every channel is band-passed with
//! a zero-phase filter. Each channel gets a quality: the peak normalized autocorrelation at pulse
//! periods. The best channel (with a switching margin) is searched for pulse peaks in the stretch
//! that is at least `ppg_margin_s` old, so the zero-phase filter has data on both sides of it.
//! Peaks must pass an adaptive threshold (a fraction of the recent pulse amplitude) and a
//! refractory period; peak times are refined to sub-sample precision with a parabola.

use hb_heart::dsp::{filtfilt_bandpass, median};
use hb_heart::params::HeartParams;
use std::collections::VecDeque;

/// Where on the pulse its time is read.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum TimingMode {
    /// The systolic peak of the band-passed pulse, refined with a parabola (the engine today).
    #[default]
    Peak,
    /// The steepest point of the upstroke (maximum of the first difference, parabola-refined).
    Slope,
    /// The foot by intersecting tangents: the tangent at the steepest point meets the level of
    /// the trough before the upstroke.
    Foot,
    /// Where the upstroke crosses a fixed fraction of the way from the trough to the peak.
    Half,
    /// The mean time of the rise: the average, over every level between trough and peak, of the
    /// time the upstroke crosses that level (sum of t dz over the rise, divided by the rise).
    Rise,
}

/// Timing settings (candidates for the parameter table).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Timing {
    pub mode: TimingMode,
    /// Low-pass corner of the signal the upstroke is read on, Hz. 0: the detection band itself.
    pub band_hi_hz: f64,
    /// How far before the peak the trough is searched, s.
    pub search_s: f64,
    /// `Half`: the fraction of the rise at which the crossing is timed.
    pub level: f64,
}

impl Default for Timing {
    fn default() -> Self {
        Timing { mode: TimingMode::Peak, band_hi_hz: 0.0, search_s: 0.35, level: 0.5 }
    }
}

/// Catmull-Rom value between samples 1 and 2 of (z0, z1, z2, z3) at fraction u.
fn cubic(z0: f64, z1: f64, z2: f64, z3: f64, u: f64) -> f64 {
    let a = -0.5 * z0 + 1.5 * z1 - 1.5 * z2 + 0.5 * z3;
    let b = z0 - 2.5 * z1 + 2.0 * z2 - 0.5 * z3;
    let c = -0.5 * z0 + 0.5 * z2;
    ((a * u + b) * u + c) * u + z1
}

/// Time of the pulse on its upstroke, as a fractional sample index into `z`, for the pulse
/// whose peak in the detection signal is at sample `i`. None when the upstroke cannot be read
/// (the pulse is then not emitted: a time read at another point of the pulse would be off by
/// a tenth of a second and must never be mixed in).
pub fn upstroke_index(z: &[f64], i: usize, fs: f64, tm: &Timing) -> Option<f64> {
    let n = z.len();
    let s = ((tm.search_s * fs).round() as usize).max(3);
    // The peak of z belonging to the detected peak (z may have a wider band than the
    // detection signal, so its maximum can sit a sample or two away).
    let mut ip = i;
    for _ in 0..3 {
        if ip + 2 < n && z[ip + 1] > z[ip] {
            ip += 1;
        } else if ip > 1 && z[ip - 1] > z[ip] {
            ip -= 1;
        } else {
            break;
        }
    }
    if ip < s + 2 || ip + 2 >= n {
        return None;
    }
    // The trough: the lowest point in the search stretch before the peak.
    let mut it = ip - s;
    for j in ip - s..ip {
        if z[j] < z[it] {
            it = j;
        }
    }
    let rise = z[ip] - z[it];
    if !(rise > 0.0) || ip - it < 2 {
        return None;
    }
    let d = |j: usize| 0.5 * (z[j + 1] - z[j - 1]);
    // Steepest point of the upstroke and its sub-sample position.
    let steepest = || -> Option<(usize, f64, f64)> {
        let mut jm = it.max(1);
        for j in it.max(1)..=ip {
            if d(j) > d(jm) {
                jm = j;
            }
        }
        if jm < 2 || jm + 2 >= n || !(d(jm) > 0.0) {
            return None;
        }
        let (d0, d1, d2) = (d(jm - 1), d(jm), d(jm + 1));
        let den = d0 - 2.0 * d1 + d2;
        let dl = if den != 0.0 { (0.5 * (d0 - d2) / den).clamp(-0.5, 0.5) } else { 0.0 };
        Some((jm, dl, d1 - 0.25 * (d0 - d2) * dl))
    };
    match tm.mode {
        TimingMode::Peak => None,
        TimingMode::Rise => {
            let mut acc = 0.0;
            for j in it..ip {
                acc += (j as f64 + 0.5) * (z[j + 1] - z[j]);
            }
            Some(acc / rise)
        }
        TimingMode::Half => {
            let level = z[it] + tm.level * rise;
            let mut j = ip - 1;
            loop {
                if z[j] < level && z[j + 1] >= level {
                    break;
                }
                if j <= it {
                    return None;
                }
                j -= 1;
            }
            if j < 1 || j + 2 >= n {
                return None;
            }
            let (mut a, mut b) = (0.0f64, 1.0f64);
            for _ in 0..30 {
                let u = 0.5 * (a + b);
                if cubic(z[j - 1], z[j], z[j + 1], z[j + 2], u) < level {
                    a = u;
                } else {
                    b = u;
                }
            }
            Some(j as f64 + 0.5 * (a + b))
        }
        TimingMode::Slope => {
            let (jm, dl, _) = steepest()?;
            Some(jm as f64 + dl)
        }
        TimingMode::Foot => {
            let (jm, dl, slope) = steepest()?;
            if !(slope > 0.0) {
                return None;
            }
            let (j0, u) = if dl >= 0.0 { (jm, dl) } else { (jm - 1, 1.0 + dl) };
            let zm = cubic(z[j0 - 1], z[j0], z[j0 + 1], z[j0 + 2], u);
            let zt = if it >= 1 && z[it - 1] >= z[it] && z[it + 1] >= z[it] {
                let (a, b, c) = (z[it - 1], z[it], z[it + 1]);
                let den = a - 2.0 * b + c;
                let dt = if den != 0.0 { (0.5 * (a - c) / den).clamp(-0.5, 0.5) } else { 0.0 };
                b - 0.25 * (a - c) * dt
            } else {
                z[it]
            };
            Some(jm as f64 + dl - (zm - zt) / slope)
        }
    }
}

#[derive(Debug, Clone)]
struct Candidate {
    t: f64,
    amp: f64,
}

/// A detected pulse: time on the session clock and whether it continues the previous pulse
/// without a dropout.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pulse {
    pub t: f64,
    pub contiguous: bool,
}

#[derive(Debug, Clone, Default)]
pub struct PpgDetector {
    n_ch: usize,
    anchor_t: f64,
    started: bool,
    /// Samples received since the anchor.
    n_total: u64,
    /// Ring buffers, one per channel; buf[c][0] is sample index `buf_start`.
    buf: Vec<VecDeque<f64>>,
    buf_start: u64,
    next_step_end: u64,
    region_done: u64,
    active_ch: Option<usize>,
    /// Latest quality per channel (None before the first full analysis).
    pub quality: Vec<Option<f64>>,
    pending: Option<Candidate>,
    last_pulse_t: Option<f64>,
    last_pulse_segment: u64,
    segment: u64,
    recent_amps: VecDeque<f64>,
    out: Vec<Pulse>,
    /// Motion-gated stretches on the session clock (set by the engine before each push). Peaks in
    /// them are dropped, and the first pulse after one is not contiguous with the one before.
    pub gates: Vec<(f64, f64)>,
    in_gate: bool,
    /// Where the pulse time is read (lab variant).
    pub timing: Timing,
}

impl PpgDetector {
    pub fn new() -> Self {
        Self::default()
    }

    /// Channel currently used for detection, if its quality passes.
    pub fn active_channel(&self) -> Option<usize> {
        self.active_ch
    }

    fn reset(&mut self, t_first: f64, n_ch: usize) {
        self.n_ch = n_ch;
        self.anchor_t = t_first;
        self.started = true;
        self.n_total = 0;
        self.buf = vec![VecDeque::new(); n_ch];
        self.buf_start = 0;
        self.next_step_end = 0;
        self.region_done = 0;
        self.active_ch = None;
        self.quality = vec![None; n_ch];
        self.pending = None;
        self.recent_amps.clear();
        self.segment += 1;
    }

    /// Time of the newest sample, if any.
    pub fn newest_t(&self, fs: f64) -> Option<f64> {
        if self.started && self.n_total > 0 {
            Some(self.anchor_t + (self.n_total - 1) as f64 / fs)
        } else {
            None
        }
    }

    /// Add samples (interleaved by channel). Returns pulses finalized during this call.
    pub fn push(&mut self, p: &HeartParams, t_first: f64, data: &[f32], n_ch: usize) -> Vec<Pulse> {
        let fs = p.ppg_rate_hz;
        if n_ch == 0 || data.len() < n_ch {
            return Vec::new();
        }
        let n_new = data.len() / n_ch;
        let expected = self.anchor_t + self.n_total as f64 / fs;
        if !self.started || n_ch != self.n_ch || (t_first - expected).abs() > 2.0 / fs {
            // First packet, a change of layout, or a gap: start a new segment.
            self.reset(t_first, n_ch);
        }
        for i in 0..n_new {
            for c in 0..n_ch {
                let v = data[i * n_ch + c] as f64;
                // A non-finite sample is a dropout of this channel; keep it as NaN, the
                // analysis rejects windows that contain one.
                self.buf[c].push_back(if v.is_finite() { v } else { f64::NAN });
            }
        }
        self.n_total += n_new as u64;
        let step = p.ppg_step_samples.max(1.0) as u64;
        if self.next_step_end == 0 {
            self.next_step_end = step;
        }
        while self.next_step_end <= self.n_total {
            let e = self.next_step_end;
            self.step(p, e);
            self.next_step_end += step;
        }
        // Keep only what the next window needs.
        let wlen = (p.ppg_window_s * fs).round() as u64;
        let keep_from = self.next_step_end.saturating_sub(wlen + step);
        while self.buf_start < keep_from {
            for c in 0..self.n_ch {
                self.buf[c].pop_front();
            }
            self.buf_start += 1;
        }
        std::mem::take(&mut self.out)
    }

    fn step(&mut self, p: &HeartParams, e: u64) {
        let fs = p.ppg_rate_hz;
        let wlen = (p.ppg_window_s * fs).round() as u64;
        let ws = e.saturating_sub(wlen).max(self.buf_start);
        let n = (e - ws) as usize;
        let margin = (p.ppg_margin_s * fs).round() as u64;
        if (n as f64) < p.ppg_min_window_s * fs {
            return;
        }
        let off = (ws - self.buf_start) as usize;
        // Filter and score every channel.
        let mut filtered: Vec<Option<Vec<f64>>> = Vec::with_capacity(self.n_ch);
        for c in 0..self.n_ch {
            let x: Vec<f64> = self.buf[c].range(off..off + n).copied().collect();
            if x.iter().any(|v| !v.is_finite()) {
                self.quality[c] = None;
                filtered.push(None);
                continue;
            }
            let y = filtfilt_bandpass(&x, fs, p.ppg_band_lo_hz, p.ppg_band_hi_hz, fs as usize);
            // Quality over the newest ppg_quality_window_s of the window, excluding the margin
            // (short, so that a changing heart rate does not smear the autocorrelation).
            let qe = n.saturating_sub((p.ppg_margin_s * fs * 0.5) as usize);
            let qs = qe.saturating_sub((p.ppg_quality_window_s * fs) as usize);
            self.quality[c] = Some(pulse_quality(&y[qs..qe], fs, p.ppg_refractory_s, p.ppg_max_period_s, p.ppg_regularity_tol));
            filtered.push(Some(y));
        }
        // Choose the channel.
        let best = (0..self.n_ch)
            .filter_map(|c| self.quality[c].map(|q| (c, q)))
            .fold(None::<(usize, f64)>, |acc, (c, q)| match acc {
                Some((_, bq)) if bq >= q => acc,
                _ => Some((c, q)),
            });
        let prev = self.active_ch;
        let mut chosen = match (prev, best) {
            (Some(a), Some((b, qb))) => match self.quality[a] {
                Some(qa) if qa + p.ppg_switch_margin >= qb => Some(a),
                _ => Some(b),
            },
            (_, Some((b, _))) => Some(b),
            _ => None,
        };
        if let Some(c) = chosen {
            if self.quality[c].is_none_or(|q| q < p.ppg_min_quality) {
                chosen = None;
            }
        }
        if chosen != prev {
            self.pending = None;
            self.recent_amps.clear();
            if chosen.is_none() {
                // Dropout: the next pulse does not continue the previous one.
                self.segment += 1;
            }
        }
        self.active_ch = chosen;

        // Region to search: [region_start, e - margin), never closer than margin to either end.
        let region_end = e.saturating_sub(margin);
        let region_start = self.region_done.max(ws + margin);
        if region_end <= region_start {
            return;
        }
        self.region_done = region_end;
        let c = match chosen {
            Some(c) => c,
            None => return,
        };
        let y = filtered[c].as_ref().unwrap();
        let refr = p.ppg_refractory_s;
        // Lab variant: the signal the upstroke is read on (the detection signal, or the same
        // window band-passed with a higher low-pass corner).
        let tm = self.timing;
        let z_own: Option<Vec<f64>> = if tm.mode != TimingMode::Peak && tm.band_hi_hz > 0.0 && tm.band_hi_hz != p.ppg_band_hi_hz {
            let x: Vec<f64> = self.buf[c].range(off..off + n).copied().collect();
            Some(filtfilt_bandpass(&x, fs, p.ppg_band_lo_hz, tm.band_hi_hz, fs as usize))
        } else {
            None
        };

        // Forget a stale amplitude memory.
        let region_end_t = self.anchor_t + region_end as f64 / fs;
        if let Some(lt) = self.last_pulse_t {
            if region_end_t - lt > p.ppg_amp_reset_s {
                self.recent_amps.clear();
            }
        }
        let reference = if self.recent_amps.len() >= 3 {
            median(&self.recent_amps.iter().copied().collect::<Vec<_>>())
        } else {
            y.iter().copied().fold(f64::NEG_INFINITY, f64::max)
        };
        let thr = p.ppg_threshold_frac * reference;

        // Look two samples back into the previous region: a peak on the boundary may fail the
        // local-maximum test in both windows by a rounding-level difference. A peak seen twice is
        // merged by the refractory logic.
        let search_start = region_start.saturating_sub(2).max(ws + 1);
        for abs in search_start..region_end {
            let i = (abs - ws) as usize;
            if i == 0 || i + 1 >= y.len() {
                continue;
            }
            if !self.gates.is_empty() {
                let ta = self.anchor_t + abs as f64 / fs;
                if self.gates.iter().any(|&(a, b)| ta >= a && ta <= b) {
                    if !self.in_gate {
                        // Entering a gated stretch: a peak already pending before it stands; the
                        // next pulse starts a new segment; the amplitude memory is distrusted.
                        self.in_gate = true;
                        if let Some(pd) = self.pending.take() {
                            if pd.t < ta {
                                self.finalize(pd, refr);
                            }
                        }
                        self.segment += 1;
                        self.recent_amps.clear();
                    }
                    continue;
                }
                self.in_gate = false;
            } else {
                self.in_gate = false;
            }
            let (y0, y1, y2) = (y[i - 1], y[i], y[i + 1]);
            if !(y1 > y0 && y1 >= y2 && y1 > thr && y1 > 0.0) {
                continue;
            }
            let den = y0 - 2.0 * y1 + y2;
            let d = if den != 0.0 { (0.5 * (y0 - y2) / den).clamp(-0.5, 0.5) } else { 0.0 };
            let amp = y1 - 0.25 * (y0 - y2) * d;
            let cand = if tm.mode == TimingMode::Peak {
                Candidate { t: self.anchor_t + (abs as f64 + d) / fs, amp }
            } else {
                let z: &[f64] = z_own.as_deref().unwrap_or(y);
                match upstroke_index(z, i, fs, &tm) {
                    Some(ti) => Candidate { t: self.anchor_t + (ws as f64 + ti) / fs, amp },
                    None => continue,
                }
            };
            match self.pending.take() {
                None => self.pending = Some(cand),
                Some(pd) => {
                    if cand.t - pd.t < refr {
                        self.pending = Some(if cand.amp > pd.amp { cand } else { pd });
                    } else {
                        self.finalize(pd, refr);
                        self.pending = Some(cand);
                    }
                }
            }
        }
        // A pending peak is final once the search has moved a refractory period past it.
        if let Some(pd) = self.pending.clone() {
            if region_end_t - pd.t >= refr {
                self.pending = None;
                self.finalize(pd, refr);
            }
        }
    }

    fn finalize(&mut self, c: Candidate, refr: f64) {
        if let Some(lt) = self.last_pulse_t {
            if c.t - lt < refr {
                return;
            }
        }
        let contiguous = self.last_pulse_t.is_some() && self.last_pulse_segment == self.segment;
        self.last_pulse_t = Some(c.t);
        self.last_pulse_segment = self.segment;
        self.recent_amps.push_back(c.amp);
        while self.recent_amps.len() > 8 {
            self.recent_amps.pop_front();
        }
        self.out.push(Pulse { t: c.t, contiguous });
    }
}

/// Channel quality, 0..1: the product of two measures over the analysis stretch.
///
/// - Periodicity: the peak normalized autocorrelation at lags between `min_period` and
///   `max_period` seconds (near 1 for a clean pulse at a steady rate, lowered by a changing rate).
/// - Regularity: the fraction of consecutive pulse-interval pairs that differ by less than
///   `reg_tol` of their median, from a simple peak pick (local maxima above 40% of the stretch
///   maximum, `min_period` apart). Band-limited noise passes the first sometimes, rarely both.
pub fn pulse_quality(y: &[f64], fs: f64, min_period: f64, max_period: f64, reg_tol: f64) -> f64 {
    autocorr_peak(y, fs, min_period, max_period) * regularity(y, fs, min_period, reg_tol)
}

fn regularity(y: &[f64], fs: f64, min_period: f64, tol: f64) -> f64 {
    let mx = y.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    if !(mx > 0.0) {
        return 0.0;
    }
    let refr = (min_period * fs).round() as usize;
    let mut peaks: Vec<(usize, f64)> = Vec::new();
    for i in 1..y.len().saturating_sub(1) {
        if y[i] > y[i - 1] && y[i] >= y[i + 1] && y[i] > 0.4 * mx {
            match peaks.last_mut() {
                Some(last) if i - last.0 < refr => {
                    if y[i] > last.1 {
                        *last = (i, y[i]);
                    }
                }
                _ => peaks.push((i, y[i])),
            }
        }
    }
    if peaks.len() < 4 {
        return 0.0;
    }
    let iv: Vec<f64> = peaks.windows(2).map(|w| (w[1].0 - w[0].0) as f64).collect();
    let med = median(&iv);
    let good = iv.windows(2).filter(|w| (w[1] - w[0]).abs() < tol * med).count();
    good as f64 / (iv.len() - 1) as f64
}

fn autocorr_peak(y: &[f64], fs: f64, min_period: f64, max_period: f64) -> f64 {
    let n = y.len();
    let l0 = (min_period * fs).floor().max(1.0) as usize;
    let l1 = ((max_period * fs).ceil() as usize).min(n / 2);
    let mut best: f64 = 0.0;
    for lag in l0..=l1 {
        let (mut sxy, mut sxx, mut syy) = (0.0, 0.0, 0.0);
        for i in 0..n - lag {
            sxy += y[i] * y[i + lag];
            sxx += y[i] * y[i];
            syy += y[i + lag] * y[i + lag];
        }
        if sxx > 0.0 && syy > 0.0 {
            best = best.max(sxy / (sxx * syy).sqrt());
        }
    }
    best
}
