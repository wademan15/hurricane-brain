//! Brain-heart link: the heart rhythm against the infra-slow EEG, on one 4 Hz grid.
//!
//! FlameInMind "Displays in real time the coupling between HRV (Heart / Breath) and Brain Infra
//! Waves (lowest frequency part of EEG)", around the 0.1 Hz Mayer wave
//! (docs/research/flameinmind-sources.md). Here:
//!
//! - Heart: the interval series of the current source (chest strap when fresh, else the headset
//!   pulse), resampled to 4 Hz by the existing `hrv::window_series` (cubic through clean beats,
//!   flagged and ectopic beats bridged), over `link_window_s`.
//! - Brain, two streams from the raw EEG mean: (A) the direct infra-slow potential, low-passed
//!   and decimated to 4 Hz; (B) the theta-alpha amplitude envelope (4 to 12 Hz band, RMS
//!   envelope, decimated to 4 Hz). Both band-passed to `link_lo_hz..link_hi_hz` over the window
//!   and normalised by their RMS, then blended: x_B = w A + (1 - w) B with w = 0.5 g_IMU, so head
//!   movement shifts all weight to the envelope (immune to electrode drift and sway).
//! - Mayer concentration: power within +-`link_mayer_half_hz` of the heart spectrum's peak in
//!   `link_lf_lo_hz..link_lf_hi_hz`, over power `link_lo_hz..link_hi_hz`.
//! - Golden LF/HF: closeness of f_HF / f_LF to phi or phi^2 (golden steps, sigma
//!   `link_sigma_phi`), with chance from random peak placements in the two bands.
//! - Coupling around the live Mayer carrier: phase locking (PLV), the heart-brain "power factor"
//!   PLV cos(psi - `link_phase_opt_rad`), magnitude-squared coherence, each with chance from
//!   brain series with randomised Fourier phases (`link_phase_surrogates`).
//! - phi^9 bridge: how close the EEG carrier (the live alpha peak, `set_eeg_carrier`) is to
//!   f_LF phi^9, with chance from a uniform f_LF in the LF band.
//! - Combined index: geometric mean of PLV above chance, coherence above chance and the Mayer
//!   concentration; zero unless both beat all but `link_p_max` of the chance draws. Sea surface heat: that index smoothed with `link_tau_sst_s`.
//!
//! Every value is measured or null with its reason; nothing is extrapolated.

use crate::dsp::{analytic_bandpass, atan2, cos, detrend, exp, fft, ln, next_pow2, sin, Biquad, BiquadState, Rng};
use crate::types::{Measured, Reason};
use crate::HeartParams;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, VecDeque};

const PHI: f64 = 1.618_033_988_749_895;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum LinkKind {
    #[serde(rename = "link")]
    Link,
}

/// One brain-heart link frame, `link_rate_hz` times a second while EEG arrives.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LinkFrame {
    pub kind: LinkKind,
    pub schema: u32,
    pub t: f64,
    /// "chest_strap", "headset_ppg" or "none".
    pub heart_source: String,
    /// Peak of the heart rhythm in the LF band, Hz, and the Mayer concentration (0 to 1).
    pub f_lf: Measured,
    pub mayer: Measured,
    /// Peak in the HF band, Hz; golden closeness of f_HF / f_LF (to phi or phi^2) with chance.
    pub f_hf: Measured,
    pub golden_lf_hf: Measured,
    pub golden_lf_hf_chance: Measured,
    /// RMS of the two brain streams over the window (uV and uV of envelope), and the weight of the
    /// direct stream in the blend.
    pub ulf_direct_uv: Measured,
    pub ulf_envelope_uv: Measured,
    pub direct_weight: Measured,
    /// Movement gate, 1 still to 0 moving (null without a movement sensor).
    pub imu_gate: Measured,
    pub plv: Measured,
    pub plv_chance: Measured,
    pub plv_p: Measured,
    /// Mean heart-minus-brain phase, rad.
    pub phase_rad: Measured,
    pub power_factor: Measured,
    pub coherence: Measured,
    pub coherence_chance: Measured,
    pub coherence_p: Measured,
    /// The heart's Mayer phase at the newest sample (causal resonator), and its cosine.
    pub mayer_phase_rad: Measured,
    pub mayer_cos: Measured,
    /// EEG carrier, Hz; distance of log_phi(carrier / f_LF) from 9 golden steps; bridge closeness.
    pub carrier_hz: Measured,
    pub bridge_steps: Measured,
    pub bridge: Measured,
    pub bridge_chance: Measured,
    pub index: Measured,
    /// Smoothed outputs for the storm and the sound.
    pub sst: Measured,
    pub power_factor_smooth: Measured,
    pub bridge_smooth: Measured,
    pub imu_gate_smooth: Measured,
    /// Peak of the brain infra-wave spectrum in the LF band, Hz (FlameInMind's white peak, which
    /// locks onto the heart's red peak). Null when the brain series is not usable.
    pub brain_f_lf: Measured,
    /// FlameInMind display arrays, once every `link_display_every` frames; absent otherwise.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display: Option<LinkDisplay>,
}

/// FlameInMind's brain-heart display (V2 0:11:43-0:13:35): the HRV infrasound (FFT, band
/// `link_display_lo_hz..link_display_hi_hz`, inverse FFT), the brain infra-wave from the back
/// channels drawn 180 degrees opposite (multiplied by -1, so its troughs meet the heart's peaks
/// when they are in step), and the two low-frequency spectra laid over each other.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LinkDisplay {
    /// Sample rate of the traces, Hz; the last sample is at the frame time.
    pub trace_hz: f64,
    /// Heart rate deviation (minus the interval deviation, so up = faster), unit RMS.
    pub hrv_trace: Vec<f64>,
    /// Brain infra-wave x -1, unit RMS; null where the EEG was not usable.
    pub brain_trace: Vec<Option<f64>>,
    /// Spectrum bin width, Hz; bins from 0 to `link_display_hi_hz`, each spectrum scaled to max 1.
    pub spectrum_df_hz: f64,
    pub hrv_spectrum: Vec<f64>,
    pub brain_spectrum: Vec<f64>,
}

#[derive(Debug, Clone, Default)]
struct Ema {
    v: Option<f64>,
    t: Option<f64>,
}

impl Ema {
    fn step(&mut self, x: Option<f64>, t: f64, tau: f64, reset_s: f64) -> Option<f64> {
        let x = x.filter(|v| v.is_finite())?;
        let v = match (self.v, self.t) {
            (Some(v), Some(lt)) if t - lt <= reset_s => v + (1.0 - exp(-(t - lt).max(0.0) / tau.max(1e-9))) * (x - v),
            _ => x,
        };
        self.v = Some(v);
        self.t = Some(t);
        Some(v)
    }
}

struct Chain {
    f: Vec<Biquad>,
    s: Vec<BiquadState>,
}

impl Chain {
    fn new(f: Vec<Biquad>) -> Chain {
        let n = f.len();
        Chain { f, s: vec![BiquadState::default(); n] }
    }
    fn prime(&mut self, x: f64) {
        let mut v = x;
        for (f, s) in self.f.iter().zip(self.s.iter_mut()) {
            *s = f.prime(v);
            let g = f.step(&mut s.clone(), v);
            v = g;
        }
    }
    fn step(&mut self, x: f64) -> f64 {
        let mut v = x;
        for (f, s) in self.f.iter().zip(self.s.iter_mut()) {
            v = f.step(s, v);
        }
        v
    }
}

/// Running state of the link.
pub struct LinkState {
    rate: f64,
    decim: usize,
    direct: Chain,
    band: Chain,
    env_lp: Chain,
    primed: bool,
    settle_until: u64,
    block_ok: bool,
    /// 4 Hz grid index -> (direct, envelope) or None (invalid).
    grid: BTreeMap<i64, Option<(f64, f64)>>,
    motion: VecDeque<(f64, f64)>,
    has_motion: bool,
    carrier: Option<(f64, f64)>,
    ema: [Ema; 4],
    out: Vec<LinkFrame>,
    frames: u64,
}

impl LinkState {
    pub fn new(rate: f64, p: &HeartParams) -> LinkState {
        let fs = rate;
        let lp = p.link_direct_lp_hz;
        LinkState {
            rate,
            decim: ((rate / p.resample_hz).round() as usize).max(1),
            direct: Chain::new(vec![Biquad::lowpass(lp, fs), Biquad::lowpass(lp, fs)]),
            band: Chain::new(vec![
                Biquad::highpass(p.link_env_lo_hz, fs),
                Biquad::highpass(p.link_env_lo_hz, fs),
                Biquad::lowpass(p.link_env_hi_hz, fs),
                Biquad::lowpass(p.link_env_hi_hz, fs),
            ]),
            env_lp: Chain::new(vec![Biquad::lowpass(lp, fs), Biquad::lowpass(lp, fs)]),
            primed: false,
            settle_until: 0,
            block_ok: true,
            grid: BTreeMap::new(),
            motion: VecDeque::new(),
            has_motion: false,
            carrier: None,
            ema: Default::default(),
            out: vec![],
            frames: 0,
        }
    }

    pub fn set_carrier(&mut self, t: f64, hz: Option<f64>) {
        self.carrier = hz.filter(|h| h.is_finite() && *h > 0.0).map(|h| (t, h));
    }

    pub fn push_motion(&mut self, t: f64, acc: [f64; 3], gyro: [f64; 3], p: &HeartParams) {
        self.has_motion = true;
        let g = (gyro[0] * gyro[0] + gyro[1] * gyro[1] + gyro[2] * gyro[2]).sqrt();
        let a = (acc[0] * acc[0] + acc[1] * acc[1] + acc[2] * acc[2]).sqrt();
        self.motion.push_back((t, g + p.link_imu_acc_weight * a));
        while self.motion.front().is_some_and(|m| m.0 < t - p.link_imu_window_s) {
            self.motion.pop_front();
        }
    }

    fn imu_gate(&self, t: f64, p: &HeartParams) -> Option<f64> {
        if !self.has_motion {
            return None;
        }
        let v: Vec<f64> = self.motion.iter().filter(|m| m.0 > t - p.link_imu_window_s && m.0 <= t).map(|m| m.1).collect();
        if v.len() < 4 {
            return None;
        }
        let mean = v.iter().sum::<f64>() / v.len() as f64;
        let sd = (v.iter().map(|x| (x - mean) * (x - mean)).sum::<f64>() / v.len() as f64).sqrt();
        Some(1.0 / (1.0 + exp(p.link_imu_kappa * (sd - p.link_imu_theta))))
    }
}

/// The EEG side of the link and its outputs.
pub struct LinkEeg {
    pub st: LinkState,
    last_direct: f64,
    last_env: f64,
    /// Channels averaged into the brain stream (empty = all).
    pick: Vec<usize>,
}

impl LinkEeg {
    pub fn new(rate: f64, p: &HeartParams) -> LinkEeg {
        LinkEeg { st: LinkState::new(rate, p), last_direct: 0.0, last_env: 0.0, pick: vec![] }
    }

    /// The brain stream from the back channels (TP9, TP10) when `link_back_only` and the layout
    /// names them; otherwise every channel.
    pub fn with_layout(rate: f64, p: &HeartParams, channels: &[String]) -> LinkEeg {
        let mut l = LinkEeg::new(rate, p);
        if p.link_back_only != 0.0 {
            l.pick = channels.iter().enumerate().filter(|(_, c)| matches!(c.to_ascii_uppercase().as_str(), "TP9" | "TP10")).map(|(i, _)| i).collect();
        }
        l
    }

    /// One EEG frame at sample index `idx`. Returns the session time of a completed 4 Hz sample.
    pub fn push(&mut self, idx: u64, frame: &[f32], p: &HeartParams) -> Option<f64> {
        let s = &mut self.st;
        let used: Vec<f32> = if self.pick.is_empty() { frame.to_vec() } else { self.pick.iter().filter_map(|&i| frame.get(i).copied()).collect() };
        let fin: Vec<f64> = used.iter().filter(|v| v.is_finite()).map(|v| *v as f64).collect();
        if fin.len() < used.len() || fin.is_empty() {
            s.primed = false;
            s.block_ok = false;
            s.settle_until = idx + (p.link_settle_s * s.rate) as u64;
        } else {
            let x = fin.iter().sum::<f64>() / fin.len() as f64;
            if !s.primed {
                s.direct.prime(x);
                s.band.prime(x);
                s.env_lp.prime(0.0);
                s.primed = true;
            }
            self.last_direct = s.direct.step(x);
            let b = s.band.step(x);
            self.last_env = (2.0 * s.env_lp.step(b * b).max(0.0)).sqrt();
        }
        if (idx + 1) % s.decim as u64 != 0 {
            return None;
        }
        let k = ((idx + 1) / s.decim as u64) as i64;
        let ok = s.block_ok && s.primed && idx >= s.settle_until;
        s.block_ok = true;
        s.grid.insert(k, if ok { Some((self.last_direct, self.last_env)) } else { None });
        let keep = (p.link_window_s * p.resample_hz) as i64 + 16;
        while s.grid.first_key_value().is_some_and(|(g, _)| *g < k - keep) {
            s.grid.pop_first();
        }
        Some(k as f64 / p.resample_hz)
    }
}

fn spectrum(x: &[f64], fs: f64, pad: usize) -> (Vec<f64>, f64) {
    let n = x.len();
    let nfft = next_pow2(n * pad.max(1));
    let y = detrend(x, None);
    let mut re = vec![0.0; nfft];
    let mut im = vec![0.0; nfft];
    for i in 0..n {
        let w = 0.5 - 0.5 * cos(2.0 * std::f64::consts::PI * i as f64 / n as f64);
        re[i] = y[i] * w;
    }
    fft(&mut re, &mut im, false);
    let p: Vec<f64> = (0..=nfft / 2).map(|k| re[k] * re[k] + im[k] * im[k]).collect();
    (p, fs / nfft as f64)
}

fn band(p: &[f64], df: f64, lo: f64, hi: f64) -> f64 {
    p.iter().enumerate().filter(|(k, _)| { let f = *k as f64 * df; f >= lo && f <= hi }).map(|(_, v)| *v).sum()
}

fn peak(p: &[f64], df: f64, lo: f64, hi: f64) -> Option<f64> {
    let mut best: Option<(usize, f64)> = None;
    for k in 1..p.len() - 1 {
        let f = k as f64 * df;
        if f < lo || f > hi || !(p[k] > p[k - 1] && p[k] >= p[k + 1]) {
            continue;
        }
        if best.is_none_or(|b| p[k] > b.1) {
            best = Some((k, p[k]));
        }
    }
    best.map(|(k, _)| {
        let (a, b, c) = (ln(p[k - 1].max(1e-300)), ln(p[k].max(1e-300)), ln(p[k + 1].max(1e-300)));
        let den = a - 2.0 * b + c;
        let off = if den < 0.0 { (0.5 * (a - c) / den).clamp(-0.5, 0.5) } else { 0.0 };
        (k as f64 + off) * df
    })
}

fn golden_close(ratio: f64, sigma: f64) -> f64 {
    let u = ln(ratio) / ln(PHI);
    [1.0, 2.0].iter().map(|k| exp(-(u - k) * (u - k) / (2.0 * sigma * sigma))).fold(0.0, f64::max)
}

fn bridge_close(carrier: f64, f_lf: f64, sigma: f64) -> (f64, f64) {
    let d = ln(carrier / f_lf) / ln(PHI) - 9.0;
    (d, exp(-d * d / (2.0 * sigma * sigma)))
}

/// Band-limit by FFT, zeroing bins outside lo..hi, and inverse FFT (FlameInMind V2 0:12:53).
fn fft_band(x: &[f64], fs: f64, lo: f64, hi: f64) -> Vec<f64> {
    let n = x.len();
    let nfft = next_pow2(n);
    let mut re = vec![0.0; nfft];
    let mut im = vec![0.0; nfft];
    re[..n].copy_from_slice(x);
    fft(&mut re, &mut im, false);
    let df = fs / nfft as f64;
    for k in 0..nfft {
        let f = (if k <= nfft / 2 { k } else { nfft - k }) as f64 * df;
        if f < lo || f > hi {
            re[k] = 0.0;
            im[k] = 0.0;
        }
    }
    fft(&mut re, &mut im, true);
    re.truncate(n);
    re
}

fn display(p: &HeartParams, hv: &[f64], xb: &[f64], ok: &[bool], ph: &[f64], pb: &[f64], df: f64) -> LinkDisplay {
    let fs = p.resample_hz;
    let (lo, hi) = (p.link_display_lo_hz, p.link_display_hi_hz);
    let unit = |v: Vec<f64>, m: &[bool]| -> Vec<f64> {
        let cnt = m.iter().filter(|o| **o).count().max(1) as f64;
        let rms = (v.iter().zip(m).filter(|(_, o)| **o).map(|(x, _)| x * x).sum::<f64>() / cnt).sqrt();
        v.into_iter().map(|x| if rms > 0.0 { x / rms } else { 0.0 }).collect()
    };
    let all = vec![true; hv.len()];
    let h: Vec<f64> = detrend(hv, None).into_iter().map(|v| -v).collect();
    let hrv_trace = unit(fft_band(&h, fs, lo, hi), &all);
    let b = unit(fft_band(xb, fs, lo, hi), ok);
    let brain_trace = b.iter().zip(ok).map(|(v, o)| o.then_some(-v)).collect();
    let kmax = ((hi / df).floor() as usize).min(ph.len() - 1).min(pb.len() - 1);
    let scale = |s: &[f64]| -> Vec<f64> {
        let m = s[1..=kmax].iter().cloned().fold(0.0, f64::max);
        s[..=kmax].iter().enumerate().map(|(k, v)| if k == 0 || m <= 0.0 { 0.0 } else { v / m }).collect()
    };
    LinkDisplay { trace_hz: fs, hrv_trace, brain_trace, spectrum_df_hz: df, hrv_spectrum: scale(ph), brain_spectrum: scale(pb) }
}

/// Inputs of one link computation.
pub struct LinkInputs<'a> {
    pub t: f64,
    pub source: &'a str,
    /// The heart's 4 Hz series over the window (grid start g0), or why there is none.
    pub heart: Result<(i64, Vec<f64>), Reason>,
}

impl LinkEeg {
    pub fn set_carrier(&mut self, t: f64, hz: Option<f64>) {
        self.st.set_carrier(t, hz);
    }

    pub fn push_motion(&mut self, t: f64, acc: [f64; 3], gyro: [f64; 3], p: &HeartParams) {
        self.st.push_motion(t, acc, gyro, p);
    }

    pub fn drain(&mut self) -> Vec<LinkFrame> {
        std::mem::take(&mut self.st.out)
    }

    pub fn compute(&mut self, p: &HeartParams, seed: u64, inp: LinkInputs) -> LinkFrame {
        let t = inp.t;
        let fs = p.resample_hz;
        let s = &mut self.st;
        let n = |w: Reason| Measured::null(w);
        let g_imu = s.imu_gate(t, p);
        let carrier = s.carrier.filter(|(ct, _)| t - ct <= p.link_carrier_fresh_s).map(|c| c.1);
        let mut fr = LinkFrame {
            kind: LinkKind::Link,
            schema: 1,
            t,
            heart_source: inp.source.to_string(),
            f_lf: n(Reason::NoData),
            mayer: n(Reason::NoData),
            f_hf: n(Reason::NoData),
            golden_lf_hf: n(Reason::NoData),
            golden_lf_hf_chance: n(Reason::NoData),
            ulf_direct_uv: n(Reason::NoData),
            ulf_envelope_uv: n(Reason::NoData),
            direct_weight: n(Reason::NoData),
            imu_gate: g_imu.map(Measured::ok).unwrap_or(n(Reason::NoData)),
            plv: n(Reason::NoData),
            plv_chance: n(Reason::NoData),
            plv_p: n(Reason::NoData),
            phase_rad: n(Reason::NoData),
            power_factor: n(Reason::NoData),
            coherence: n(Reason::NoData),
            coherence_chance: n(Reason::NoData),
            coherence_p: n(Reason::NoData),
            mayer_phase_rad: n(Reason::NoData),
            mayer_cos: n(Reason::NoData),
            carrier_hz: carrier.map(Measured::ok).unwrap_or(n(Reason::NotConfirmed)),
            bridge_steps: n(Reason::NoData),
            bridge: n(Reason::NoData),
            bridge_chance: n(Reason::NoData),
            index: n(Reason::NoData),
            sst: n(Reason::NoData),
            power_factor_smooth: n(Reason::NoData),
            bridge_smooth: n(Reason::NoData),
            imu_gate_smooth: n(Reason::NoData),
            brain_f_lf: n(Reason::NoData),
            display: None,
        };
        s.frames += 1;
        let show = s.frames % (p.link_display_every.max(1.0) as u64) == 0;
        let smooth = |s: &mut LinkState, fr: &mut LinkFrame| {
            fr.sst = s.ema[0].step(fr.index.v, t, p.link_tau_sst_s, p.link_ema_reset_s).map(Measured::ok).unwrap_or(n(fr.index.why));
            fr.power_factor_smooth = s.ema[1].step(fr.power_factor.v, t, p.link_tau_pf_s, p.link_ema_reset_s).map(Measured::ok).unwrap_or(n(fr.power_factor.why));
            fr.bridge_smooth = s.ema[2].step(fr.bridge.v, t, p.link_tau_bridge_s, p.link_ema_reset_s).map(Measured::ok).unwrap_or(n(fr.bridge.why));
            fr.imu_gate_smooth = s.ema[3].step(fr.imu_gate.v, t, p.link_tau_imu_s, p.link_ema_reset_s).map(Measured::ok).unwrap_or(n(fr.imu_gate.why));
        };
        let (g0, hv) = match inp.heart {
            Ok(h) => h,
            Err(why) => {
                for f in [&mut fr.f_lf, &mut fr.mayer, &mut fr.f_hf, &mut fr.golden_lf_hf, &mut fr.golden_lf_hf_chance, &mut fr.plv, &mut fr.plv_chance, &mut fr.plv_p, &mut fr.phase_rad, &mut fr.power_factor, &mut fr.coherence, &mut fr.coherence_chance, &mut fr.coherence_p, &mut fr.mayer_phase_rad, &mut fr.mayer_cos, &mut fr.bridge_steps, &mut fr.bridge, &mut fr.bridge_chance, &mut fr.index] {
                    *f = n(why);
                }
                smooth(s, &mut fr);
                return fr;
            }
        };
        // ---- heart spectrum ----
        let (ph, df) = spectrum(&hv, fs, p.link_pad as usize);
        let tot = band(&ph, df, p.link_lo_hz, p.link_hi_hz);
        let f_lf = peak(&ph, df, p.link_lf_lo_hz, p.link_lf_hi_hz);
        let f_hf = peak(&ph, df, p.link_hf_lo_hz, p.link_hi_hz);
        if let Some(fl) = f_lf {
            fr.f_lf = Measured::ok(fl);
            if tot > 0.0 {
                fr.mayer = Measured::ok(band(&ph, df, fl - p.link_mayer_half_hz, fl + p.link_mayer_half_hz) / tot);
            }
        } else {
            fr.f_lf = n(Reason::NotConfirmed);
            fr.mayer = n(Reason::NotConfirmed);
        }
        let mut rng = Rng::new(seed ^ 0x1D4E_A11E ^ ((t * fs).round() as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let nsur = p.link_surrogates as usize;
        match (f_lf, f_hf) {
            (Some(fl), Some(fh)) => {
                fr.f_hf = Measured::ok(fh);
                fr.golden_lf_hf = Measured::ok(golden_close(fh / fl, p.link_sigma_phi));
                let mut acc = 0.0;
                for _ in 0..nsur {
                    let a = p.link_lf_lo_hz + rng.uniform() * (p.link_lf_hi_hz - p.link_lf_lo_hz);
                    let b = p.link_hf_lo_hz + rng.uniform() * (p.link_hi_hz - p.link_hf_lo_hz);
                    acc += golden_close(b / a, p.link_sigma_phi);
                }
                fr.golden_lf_hf_chance = Measured::ok(acc / nsur.max(1) as f64);
            }
            (_, None) => {
                fr.f_hf = n(Reason::NotConfirmed);
                fr.golden_lf_hf = n(Reason::NotConfirmed);
                fr.golden_lf_hf_chance = n(Reason::NotConfirmed);
            }
            (None, Some(fh)) => {
                fr.f_hf = Measured::ok(fh);
                fr.golden_lf_hf = n(Reason::NotConfirmed);
                fr.golden_lf_hf_chance = n(Reason::NotConfirmed);
            }
        }
        // ---- bridge ----
        match (carrier, f_lf) {
            (Some(c), Some(fl)) => {
                let (d, b) = bridge_close(c, fl, p.link_sigma_bridge);
                fr.bridge_steps = Measured::ok(d);
                fr.bridge = Measured::ok(b);
                let mut acc = 0.0;
                for _ in 0..nsur {
                    let a = p.link_lf_lo_hz + rng.uniform() * (p.link_lf_hi_hz - p.link_lf_lo_hz);
                    acc += bridge_close(c, a, p.link_sigma_bridge).1;
                }
                fr.bridge_chance = Measured::ok(acc / nsur.max(1) as f64);
            }
            (None, _) => {
                for f in [&mut fr.bridge_steps, &mut fr.bridge, &mut fr.bridge_chance] {
                    *f = n(Reason::NotConfirmed);
                }
            }
            (_, None) => {
                for f in [&mut fr.bridge_steps, &mut fr.bridge, &mut fr.bridge_chance] {
                    *f = n(Reason::NotConfirmed);
                }
            }
        }
        // ---- Mayer phase now: causal resonator over the window ----
        if let Some(fl) = f_lf {
            let y = detrend(&hv, None);
            let r = 1.0 - 2.0 * std::f64::consts::PI * p.link_band_half_hz / fs;
            let (pc, ps) = (r * cos(2.0 * std::f64::consts::PI * fl / fs), r * sin(2.0 * std::f64::consts::PI * fl / fs));
            let (mut zr, mut zi) = (0.0, 0.0);
            for v in &y {
                let nr = pc * zr - ps * zi + (1.0 - r) * v;
                let ni = ps * zr + pc * zi;
                zr = nr;
                zi = ni;
            }
            // The interval series falls when the heart speeds up: report the heart rate's phase.
            let ph = atan2(-zi, -zr);
            fr.mayer_phase_rad = Measured::ok(ph);
            fr.mayer_cos = Measured::ok(cos(ph));
        } else {
            fr.mayer_phase_rad = n(Reason::NotConfirmed);
            fr.mayer_cos = n(Reason::NotConfirmed);
        }
        // ---- brain series on the heart's grid ----
        let len = hv.len();
        let mut a = vec![0.0; len];
        let mut b = vec![0.0; len];
        let mut ok = vec![false; len];
        for i in 0..len {
            if let Some(Some((d, e))) = s.grid.get(&(g0 + i as i64)) {
                a[i] = *d;
                b[i] = *e;
                ok[i] = true;
            }
        }
        let have = ok.iter().filter(|v| **v).count() as f64 / len.max(1) as f64;
        let Some(fl) = f_lf else {
            for f in [&mut fr.plv, &mut fr.plv_chance, &mut fr.plv_p, &mut fr.phase_rad, &mut fr.power_factor, &mut fr.coherence, &mut fr.coherence_chance, &mut fr.coherence_p, &mut fr.index] {
                *f = n(Reason::NotConfirmed);
            }
            smooth(s, &mut fr);
            return fr;
        };
        if have < p.link_min_brain_cover {
            for f in [&mut fr.ulf_direct_uv, &mut fr.ulf_envelope_uv, &mut fr.direct_weight, &mut fr.plv, &mut fr.plv_chance, &mut fr.plv_p, &mut fr.phase_rad, &mut fr.power_factor, &mut fr.coherence, &mut fr.coherence_chance, &mut fr.coherence_p, &mut fr.index] {
                *f = n(Reason::InsufficientClean);
            }
            smooth(s, &mut fr);
            return fr;
        }
        let prep = |x: &[f64]| -> (Vec<f64>, f64) {
            let mut d = detrend(x, Some(&ok));
            for i in 0..len {
                if !ok[i] {
                    d[i] = 0.0;
                }
            }
            let (re, _) = analytic_bandpass(&d, fs, p.link_lo_hz, p.link_hi_hz);
            let cnt = ok.iter().filter(|v| **v).count().max(1) as f64;
            let rms = (re.iter().zip(&ok).filter(|(_, o)| **o).map(|(v, _)| v * v).sum::<f64>() / cnt).sqrt();
            (re, rms)
        };
        let (ab, arms) = prep(&a);
        let (bb, brms) = prep(&b);
        fr.ulf_direct_uv = Measured::ok(arms);
        fr.ulf_envelope_uv = Measured::ok(brms);
        let w = 0.5 * g_imu.unwrap_or(0.0);
        fr.direct_weight = Measured::ok(w);
        let xb: Vec<f64> = (0..len)
            .map(|i| if ok[i] { w * if arms > 0.0 { ab[i] / arms } else { 0.0 } + (1.0 - w) * if brms > 0.0 { bb[i] / brms } else { 0.0 } } else { 0.0 })
            .collect();
        let (pb, _) = spectrum(&xb, fs, p.link_pad as usize);
        fr.brain_f_lf = peak(&pb, df, p.link_lf_lo_hz, p.link_lf_hi_hz).map(Measured::ok).unwrap_or(n(Reason::NotConfirmed));
        if show {
            fr.display = Some(display(p, &hv, &xb, &ok, &ph, &pb, df));
        }
        let (hr, hi) = analytic_bandpass(&detrend(&hv, None), fs, fl - p.link_band_half_hz, fl + p.link_band_half_hz);
        let (br, bi) = analytic_bandpass(&xb, fs, fl - p.link_band_half_hz, fl + p.link_band_half_hz);
        let edge = (p.link_edge_s * fs) as usize;
        let stat = |br: &[f64], bi: &[f64]| -> (f64, f64, f64) {
            let (mut pr, mut pi, mut cn) = (0.0, 0.0, 0.0);
            let (mut xr, mut xi, mut sh, mut sb) = (0.0, 0.0, 0.0, 0.0);
            for i in edge..len - edge {
                if !ok[i] {
                    continue;
                }
                // heart x conj(brain)
                let (h_r, h_i) = (hr[i], hi[i]);
                let (b_r, b_i) = (br[i], bi[i]);
                let cr = h_r * b_r + h_i * b_i;
                let ci = h_i * b_r - h_r * b_i;
                let m = (cr * cr + ci * ci).sqrt();
                if m > 0.0 {
                    pr += cr / m;
                    pi += ci / m;
                    cn += 1.0;
                }
                xr += cr;
                xi += ci;
                sh += h_r * h_r + h_i * h_i;
                sb += b_r * b_r + b_i * b_i;
            }
            let plv = if cn > 0.0 { (pr * pr + pi * pi).sqrt() / cn } else { f64::NAN };
            let psi = atan2(pi, pr);
            let msc = if sh > 0.0 && sb > 0.0 { (xr * xr + xi * xi) / (sh * sb) } else { f64::NAN };
            (plv, psi, msc)
        };
        if len <= 2 * edge + 8 {
            for f in [&mut fr.plv, &mut fr.plv_chance, &mut fr.plv_p, &mut fr.phase_rad, &mut fr.power_factor, &mut fr.coherence, &mut fr.coherence_chance, &mut fr.coherence_p, &mut fr.index] {
                *f = n(Reason::WarmingUp);
            }
            smooth(s, &mut fr);
            return fr;
        }
        let (plv, psi, msc) = stat(&br, &bi);
        // Chance: the brain series with its Fourier phases randomised (same spectrum, so the same
        // narrow-band wandering, but no relation to the heart). A circular shift is not enough here:
        // two unrelated rhythms both near 0.1 Hz stay in step over a minute by themselves.
        let nfft = next_pow2(len);
        let (mut sp, mut sm) = (vec![], vec![]);
        for _ in 0..p.link_phase_surrogates as usize {
            let mut re = vec![0.0; nfft];
            let mut im = vec![0.0; nfft];
            re[..len].copy_from_slice(&xb);
            fft(&mut re, &mut im, false);
            for k in 1..nfft / 2 {
                let a = (re[k] * re[k] + im[k] * im[k]).sqrt();
                let th = 2.0 * std::f64::consts::PI * rng.uniform();
                re[k] = a * cos(th);
                im[k] = a * sin(th);
                re[nfft - k] = re[k];
                im[nfft - k] = -im[k];
            }
            fft(&mut re, &mut im, true);
            let mut xs: Vec<f64> = re[..len].to_vec();
            for i in 0..len {
                if !ok[i] {
                    xs[i] = 0.0;
                }
            }
            let (sr, si) = analytic_bandpass(&xs, fs, fl - p.link_band_half_hz, fl + p.link_band_half_hz);
            let (a, _, c) = stat(&sr, &si);
            sp.push(a);
            sm.push(c);
        }
        let mean = |v: &[f64]| v.iter().sum::<f64>() / v.len().max(1) as f64;
        let pval = |v: &[f64], o: f64| v.iter().filter(|x| **x >= o).count() as f64 / v.len().max(1) as f64;
        let (cp, cm) = (mean(&sp), mean(&sm));
        fr.plv = Measured::ok(plv);
        fr.plv_chance = Measured::ok(cp);
        fr.plv_p = Measured::ok(pval(&sp, plv));
        fr.phase_rad = Measured::ok(psi);
        fr.power_factor = Measured::ok(plv * cos(psi - p.link_phase_opt_rad));
        fr.coherence = Measured::ok(msc);
        fr.coherence_chance = Measured::ok(cm);
        fr.coherence_p = Measured::ok(pval(&sm, msc));
        let ex = |o: f64, c: f64| if c < 1.0 { ((o - c) / (1.0 - c)).max(0.0) } else { 0.0 };
        let parts = [ex(plv, cp), ex(msc, cm), fr.mayer.v.unwrap_or(0.0)];
        // Better than the average of chance is what chance itself does half the time. The index, and
        // the picture and sound that follow it, stay at zero until both numbers beat the draws.
        let beats = |v: &[f64], o: f64| pval(v, o) < p.link_p_max;
        let gm = if beats(&sp, plv) && beats(&sm, msc) { exp(parts.iter().map(|x| ln(x.max(1e-6))).sum::<f64>() / 3.0) } else { 0.0 };
        fr.index = Measured::ok(gm);
        smooth(s, &mut fr);
        fr
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn golden_and_bridge_closeness() {
        assert!(golden_close(PHI, 0.1) > 0.99);
        assert!(golden_close(PHI * PHI, 0.1) > 0.99);
        assert!(golden_close(1.3, 0.1) < 0.2);
        let (d, b) = bridge_close(0.1 * PHI.powi(9), 0.1, 0.25);
        assert!(d.abs() < 1e-9 && b > 0.999);
    }

    #[test]
    fn spectrum_peak_finds_mayer() {
        let fs = 4.0;
        let x: Vec<f64> = (0..256).map(|i| (2.0 * std::f64::consts::PI * 0.1 * i as f64 / fs).sin()).collect();
        let (p, df) = spectrum(&x, fs, 4);
        let f = peak(&p, df, 0.07, 0.13).unwrap();
        assert!((f - 0.1).abs() < 0.004, "{f}");
    }
}
