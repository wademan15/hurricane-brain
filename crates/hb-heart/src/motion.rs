//! Movement sensor intake: the motion gate for the pulse sensor, per-second movement statistics,
//! the slow accelerometer grid used for breathing, and the gravity estimate used for head position.
//!
//! Input: accelerometer in g and gyroscope in deg/s at about 52 Hz, each sample with its session
//! time. Samples must arrive in time order; a sample older than the previous one is ignored.
//!
//! Motion gate. The rule is the EEG engine's (hb-engine `push_motion`), with the same defaults, so
//! pulse and EEG are gated at the same moments: a sample is "moving" when the rotation rate exceeds
//! max(motion_gyro_min_dps, motion_gyro_k x resting rate) or the accelerometer deviates from its
//! gravity estimate (one-pole low-pass, `motion_gravity_tau_s`) by more than `motion_acc_g`. The
//! resting rate is the `motion_ref_quantile` quantile of the rotation rate over the first
//! `motion_ref_s` seconds. Each moving sample gates [t - pad - dt/2, t + pad] for the pulse.
//!
//! Per second (bins of whole session seconds): RMS of the accelerometer deviation from gravity (mg),
//! RMS rotation rate (deg/s), the tremor band RMS (Frontier), the position gravity estimate at the
//! end of the second, and whether any sample in it was gated. A bin is final when a sample of a later
//! second arrives. Seconds without samples are simply absent.

use crate::dsp::{cos, exp, sin};
use crate::params::HeartParams;
use std::collections::VecDeque;
use std::f64::consts::PI;

/// Statistics of one complete second.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SecondStat {
    /// Whole second index: the bin covers [sec, sec + 1).
    pub sec: i64,
    pub acc_mg: f64,
    pub gyro_dps: f64,
    pub tremor_mg: f64,
    /// Position gravity estimate (low-pass of the accelerometer) at the end of the second, g.
    pub gravity: [f64; 3],
    pub gated: bool,
    pub n: usize,
}

/// One bin of the slow accelerometer grid.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GridBin {
    pub idx: i64,
    /// Mean accelerometer in the bin, g; NaN when the bin has no samples.
    pub acc: [f64; 3],
    pub gated: bool,
}

/// Streaming biquad (direct form II transposed).
#[derive(Debug, Clone, Copy, Default)]
struct StreamBiquad {
    b: [f64; 3],
    a: [f64; 2],
    z1: f64,
    z2: f64,
    primed: bool,
}

impl StreamBiquad {
    fn new(kind_high: bool, fc: f64, fs: f64) -> Self {
        let w = 2.0 * PI * (fc / fs).clamp(1e-4, 0.49);
        let alpha = sin(w) / (2.0 * std::f64::consts::FRAC_1_SQRT_2);
        let c = cos(w);
        let a0 = 1.0 + alpha;
        let (b, a) = if kind_high {
            ([(1.0 + c) / 2.0 / a0, -(1.0 + c) / a0, (1.0 + c) / 2.0 / a0], [-2.0 * c / a0, (1.0 - alpha) / a0])
        } else {
            ([(1.0 - c) / 2.0 / a0, (1.0 - c) / a0, (1.0 - c) / 2.0 / a0], [-2.0 * c / a0, (1.0 - alpha) / a0])
        };
        StreamBiquad { b, a, z1: 0.0, z2: 0.0, primed: false }
    }

    fn step(&mut self, x: f64) -> f64 {
        if !self.primed {
            // Start in the steady state for a constant input x.
            let g = (self.b[0] + self.b[1] + self.b[2]) / (1.0 + self.a[0] + self.a[1]);
            let y0 = g * x;
            self.z1 = y0 - self.b[0] * x;
            self.z2 = self.b[2] * x - self.a[1] * y0;
            self.primed = true;
        }
        let y = self.b[0] * x + self.z1;
        self.z1 = self.b[1] * x - self.a[0] * y + self.z2;
        self.z2 = self.b[2] * x - self.a[1] * y;
        y
    }
}

#[derive(Debug, Clone, Default)]
struct SecAcc {
    sec: i64,
    n: usize,
    acc_ss: f64,
    gyro_ss: f64,
    trem_ss: f64,
    gated: bool,
}

#[derive(Debug, Clone, Default)]
pub struct MotionTracker {
    pub first_t: Option<f64>,
    pub last_t: Option<f64>,
    acc_lp: Option<[f64; 3]>,
    pos_lp: Option<[f64; 3]>,
    gyro_ref_vals: Vec<f64>,
    gyro_ref: Option<f64>,
    /// Merged gated intervals for the pulse, oldest first.
    pub gates: VecDeque<(f64, f64)>,
    /// Gate state of the newest sample (unpadded).
    pub moving_now: bool,
    cur: Option<SecAcc>,
    trem_hp: Option<StreamBiquad>,
    trem_lp: Option<StreamBiquad>,
    /// Slow grid: completed bins, oldest first.
    pub grid: VecDeque<GridBin>,
    grid_cur: Option<(i64, [f64; 3], usize, bool)>,
    /// Per-second gated flags for the last minute (sec, gated).
    recent_gated: VecDeque<(i64, bool)>,
}

impl MotionTracker {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn present(&self) -> bool {
        self.first_t.is_some()
    }

    /// True when `t` lies in a gated stretch.
    pub fn is_gated(&self, t: f64) -> bool {
        self.gates.iter().any(|&(a, b)| t >= a && t <= b)
    }

    /// Seconds of gated motion among the completed seconds in (t - 60, t].
    pub fn gated_s_60(&self, t: f64) -> f64 {
        self.recent_gated.iter().filter(|(s, g)| *g && (*s as f64) + 1.0 > t - 60.0 && (*s as f64) < t).count() as f64
    }

    /// Finalize the second and grid bins that end at or before `t` (no later sample can fall in them).
    pub fn close_before(&mut self, p: &HeartParams, t: f64) -> Vec<SecondStat> {
        let mut out = Vec::new();
        if let Some(c) = &self.cur {
            if (t.floor() as i64) > c.sec {
                let c = self.cur.take().unwrap();
                out.push(self.finish_second(c));
            }
        }
        let gi = (t * p.accel_breath_grid_hz).floor() as i64;
        if let Some((idx, sum, n, g)) = self.grid_cur {
            if gi > idx {
                self.push_grid(idx, sum, n, g);
                self.grid_cur = None;
            }
        }
        out
    }

    fn finish_second(&mut self, c: SecAcc) -> SecondStat {
        let n = c.n.max(1) as f64;
        self.recent_gated.push_back((c.sec, c.gated));
        while self.recent_gated.len() > 70 {
            self.recent_gated.pop_front();
        }
        SecondStat {
            sec: c.sec,
            acc_mg: (c.acc_ss / n).sqrt() * 1000.0,
            gyro_dps: (c.gyro_ss / n).sqrt(),
            tremor_mg: (c.trem_ss / n).sqrt() * 1000.0,
            gravity: self.pos_lp.unwrap_or([0.0; 3]),
            gated: c.gated,
            n: c.n,
        }
    }

    fn push_grid(&mut self, idx: i64, sum: [f64; 3], n: usize, gated: bool) {
        // Fill skipped bins as missing so the grid stays contiguous.
        if let Some(last) = self.grid.back().map(|b| b.idx) {
            let mut k = last + 1;
            while k < idx && idx - k < 100_000 {
                self.grid.push_back(GridBin { idx: k, acc: [f64::NAN; 3], gated: false });
                k += 1;
            }
        }
        let acc = if n > 0 { [sum[0] / n as f64, sum[1] / n as f64, sum[2] / n as f64] } else { [f64::NAN; 3] };
        self.grid.push_back(GridBin { idx, acc, gated });
    }

    /// Drop grid bins and gates no longer needed.
    pub fn prune(&mut self, p: &HeartParams, t: f64) {
        let keep_bins = ((p.accel_breath_window_s + 5.0) * p.accel_breath_grid_hz).ceil() as usize;
        while self.grid.len() > keep_bins {
            self.grid.pop_front();
        }
        while self.gates.front().is_some_and(|&(_, b)| b < t - 30.0) {
            self.gates.pop_front();
        }
    }

    /// One sample. Call `close_before(t)` first.
    pub fn push(&mut self, p: &HeartParams, t: f64, acc: [f64; 3], gyro: [f64; 3]) {
        if self.last_t.is_some_and(|lt| t < lt) {
            return;
        }
        let dt = self.last_t.map(|lt| (t - lt).clamp(0.0, 1.0)).unwrap_or(1.0 / p.motion_rate_hz.max(1.0));
        self.last_t = Some(t);
        let first = *self.first_t.get_or_insert(t);

        // Gravity estimate and deviation (EEG gate rule).
        let alpha = 1.0 - exp(-dt / p.motion_gravity_tau_s.max(1e-3));
        let lp = self.acc_lp.get_or_insert(acc);
        for k in 0..3 {
            lp[k] += alpha * (acc[k] - lp[k]);
        }
        let d = [acc[0] - lp[0], acc[1] - lp[1], acc[2] - lp[2]];
        let dev2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
        let g2 = gyro[0] * gyro[0] + gyro[1] * gyro[1] + gyro[2] * gyro[2];
        let g = g2.sqrt();
        if t - first <= p.motion_ref_s {
            self.gyro_ref_vals.push(g);
            let mut v = self.gyro_ref_vals.clone();
            v.sort_by(|a, b| a.total_cmp(b));
            let q = p.motion_ref_quantile.clamp(0.0, 1.0);
            let pos = q * (v.len() - 1) as f64;
            let (lo, hi) = (pos.floor() as usize, pos.ceil() as usize);
            self.gyro_ref = Some(v[lo] + (v[hi] - v[lo]) * (pos - lo as f64));
        }
        let gthr = p.motion_gyro_min_dps.max(p.motion_gyro_k * self.gyro_ref.unwrap_or(0.0));
        let moving = g > gthr || dev2.sqrt() > p.motion_acc_g;
        self.moving_now = moving;
        if moving {
            let a = t - p.ppg_motion_pad_s - 0.5 * dt;
            let b = t + p.ppg_motion_pad_s;
            match self.gates.back_mut() {
                Some(last) if a <= last.1 => last.1 = last.1.max(b),
                _ => self.gates.push_back((a, b)),
            }
        }

        // Position gravity estimate.
        let pa = 1.0 - exp(-dt / p.position_tau_s.max(1e-3));
        let pl = self.pos_lp.get_or_insert(acc);
        for k in 0..3 {
            pl[k] += pa * (acc[k] - pl[k]);
        }

        // Tremor band (Frontier): accelerometer magnitude through a causal band-pass.
        let fs = p.motion_rate_hz.max(1.0);
        let hp = self.trem_hp.get_or_insert_with(|| StreamBiquad::new(true, p.tremor_lo_hz, fs));
        let mag = (acc[0] * acc[0] + acc[1] * acc[1] + acc[2] * acc[2]).sqrt();
        let x = hp.step(mag);
        let lpf = self.trem_lp.get_or_insert_with(|| StreamBiquad::new(false, p.tremor_hi_hz, fs));
        let tr = lpf.step(x);

        // Per-second accumulation.
        let sec = t.floor() as i64;
        let c = self.cur.get_or_insert_with(|| SecAcc { sec, ..Default::default() });
        c.n += 1;
        c.acc_ss += dev2;
        c.gyro_ss += g2;
        c.trem_ss += tr * tr;
        c.gated |= moving;

        // Slow grid.
        let gi = (t * p.accel_breath_grid_hz).floor() as i64;
        let gc = self.grid_cur.get_or_insert((gi, [0.0; 3], 0, false));
        for k in 0..3 {
            gc.1[k] += acc[k];
        }
        gc.2 += 1;
        gc.3 |= moving;
    }
}
