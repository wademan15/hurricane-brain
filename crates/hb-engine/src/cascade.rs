//! The five-stage cascade pipeline, beside the slow and fast paths.
//!
//! 1. Conditioning and gating: a 4th-order Butterworth band-pass (0.5 to 100 Hz), mains notch
//!    (Q 35, with its second harmonic), a blink gate on the frontal channels that freezes the
//!    accumulators, and a soft muscle gate from the high-frequency noise ratio and the gamma
//!    spectral flatness.
//! 2. A zero-padded 2 s Hann STFT (0.125 Hz grid), a weighted log-log 1/f fit over 1 to 45 Hz,
//!    peaks over the fit refined with a parabola, confirmed against the background and against
//!    the spectrum one second earlier.
//! 3. Golden and octave chains (longest chain by dynamic programming, depth-weighted index),
//!    closeness to the golden ladders at 7.29 Hz, 7.83 Hz and the live alpha peak, and the
//!    cepstrum on a log-golden axis at q = 1 (golden) and q = log2(phi) (octave).
//! 4. Theta-alpha phase locking between hemispheres, left-right balance, and the "flow" index
//!    (back theta-alpha over front high beta).
//! 5. Octave tiers anchored on the live alpha peak (alpha/4 .. 4 alpha) from complex resonators,
//!    debiased direct coupling (dPAC) and 1:2 phase locking per neighbouring pair, and the
//!    multi-octave index (geometric mean of coupling above chance, times the muscle gate).
//!
//! Every score in stages 3 to 5 carries a chance level computed by the same code on surrogates
//! (random peak placements on the log axis, or time shifts), from a seeded generator. Nothing is
//! held: while the blink gate is on, or before the window is full, the stages are null.
//! This runs beside the multitaper slow path, which stays the measured reference (spec 6).

use crate::dsp::biquad::Biquad;
use crate::dsp::fft::{Fft, C};
use crate::m;
use crate::params::Params;
use crate::prng::Rng;
use crate::types::*;
use std::collections::VecDeque;

const PHI: f64 = 1.618_033_988_749_895;

fn ln_phi() -> f64 {
    m::ln(PHI)
}

fn mains_hit(mains: Option<f64>, f: f64, excl: f64) -> bool {
    match mains {
        Some(mf) => (f - mf).abs() <= excl || (f - 2.0 * mf).abs() <= excl,
        None => false,
    }
}

fn logistic(x: f64) -> f64 {
    1.0 / (1.0 + m::exp(-x))
}

/// Butterworth Q values of the two sections of a 4th-order filter.
const BW4_Q: [f64; 2] = [0.541_196_100_146_197, 1.306_562_964_876_376_6];

/// One-pole smoothing that restarts after a long null.
#[derive(Clone, Debug, Default)]
struct Ema {
    v: Option<f64>,
    last_t: Option<f64>,
}

impl Ema {
    fn step(&mut self, x: Option<f64>, t: f64, tau: f64, reset_s: f64) -> Option<f64> {
        match x {
            Some(x) if x.is_finite() => {
                let v = match (self.v, self.last_t) {
                    (Some(v), Some(lt)) if t - lt <= reset_s => {
                        let dt = (t - lt).max(0.0);
                        let a = 1.0 - m::exp(-dt / tau.max(1e-9));
                        v + a * (x - v)
                    }
                    _ => x,
                };
                self.v = Some(v);
                self.last_t = Some(t);
                Some(v)
            }
            _ => None,
        }
    }
}

/// The wearer's own first minute, for the quiet forehead reading (spec 9.2): the last few seconds
/// of forehead size and back over front ratio, and the reference they are held against.
#[derive(Clone, Debug, Default)]
struct Rest {
    /// Where the minute begins; None until the first reading after `begin`.
    from: Option<f64>,
    /// Readings before this do not count.
    not_before: f64,
    recent: VecDeque<(f64, f64, f64)>,
    /// Lowest smoothed forehead size and highest smoothed ratio of the reference, dB.
    lowest_front: Option<f64>,
    highest_ratio: Option<f64>,
}

impl Rest {
    fn begin(&mut self, t0: f64) {
        *self = Rest { not_before: t0, ..Rest::default() };
    }

    /// One clean reading. The margin past the whole reference, or None while it is being taken.
    fn push(&mut self, t: f64, front: f64, ratio: f64, minute_s: f64, smooth_s: f64) -> Option<f64> {
        if t < self.not_before {
            return None;
        }
        let from = *self.from.get_or_insert(t);
        self.recent.push_back((t, front, ratio));
        while self.recent.front().is_some_and(|r| r.0 < t - smooth_s) {
            self.recent.pop_front();
        }
        let n = self.recent.len() as f64;
        let f = self.recent.iter().map(|r| r.1).sum::<f64>() / n;
        let q = self.recent.iter().map(|r| r.2).sum::<f64>() / n;
        if t < from + smooth_s {
            return None;
        }
        if t < from + minute_s || self.lowest_front.is_none() {
            self.lowest_front = Some(self.lowest_front.map_or(f, |v| v.min(f)));
            self.highest_ratio = Some(self.highest_ratio.map_or(q, |v| v.max(q)));
            return None;
        }
        // The window must have left the reference behind.
        if t < from + minute_s + smooth_s {
            return None;
        }
        Some((self.lowest_front? - f).min(q - self.highest_ratio?).max(0.0))
    }
}

/// Two cascaded complex one-pole resonators: unit gain at the centre, a bell close to a Morlet
/// wavelet's in width.
#[derive(Clone, Debug)]
struct Resonator {
    p: C,
    g: f64,
    z1: C,
    z2: C,
}

impl Resonator {
    fn new(f: f64, fs: f64, cycles: f64) -> Resonator {
        // Morlet: spectral SD f/cycles; half-power half-width 0.833 of that. Two cascaded poles
        // have a half-power half-width of 0.644 (1 - r) fs / (2 pi).
        let hw = 0.8326 * f / cycles;
        let one_r = (hw * m::TAU / fs / 0.6436).min(0.5);
        let r = 1.0 - one_r;
        Resonator { p: C::cis(m::TAU * f / fs).scale(r), g: one_r, z1: C::default(), z2: C::default() }
    }
    fn retune(&mut self, o: &Resonator) {
        self.p = o.p;
        self.g = o.g;
    }
    fn step(&mut self, x: f64) -> C {
        self.z1 = self.p * self.z1 + C::new(self.g * x, 0.0);
        self.z2 = self.p * self.z2 + self.z1.scale(self.g);
        // Rotate so the gain at the centre is real: each pole gives (1 - r)/(1 - r) = 1 there.
        self.z2
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Pk {
    pub f: f64,
    /// Power over background, minus 1 (the excess, the amplitude weight).
    pub a: f64,
}

/// Longest chain of peaks each `ratio` above the previous (within 2 sigma golden steps), and the
/// index (1 - exp(-lambda (L - 1))) times the amplitude-weighted mean link closeness.
pub(crate) fn chain(peaks: &[Pk], ratio: f64, sigma: f64, lambda: f64) -> (f64, Vec<usize>) {
    let n = peaks.len();
    if n < 2 {
        return (0.0, if n == 1 { vec![0] } else { vec![] });
    }
    let target = m::ln(ratio) / ln_phi();
    let kern = |d: f64| m::exp(-d * d / (2.0 * sigma * sigma));
    // best[j] = (length, sum w k, sum w, prev)
    let mut best: Vec<(usize, f64, f64, Option<usize>)> = vec![(1, 0.0, 0.0, None); n];
    for j in 0..n {
        for i in 0..j {
            let d = (m::ln(peaks[j].f / peaks[i].f) / ln_phi() - target).abs();
            if d >= 2.0 * sigma {
                continue;
            }
            let w = m::sqrt(peaks[i].a.max(0.0) * peaks[j].a.max(0.0)).max(1e-12);
            let cand = (best[i].0 + 1, best[i].1 + w * kern(d), best[i].2 + w, Some(i));
            let cur = best[j];
            let better = cand.0 > cur.0 || (cand.0 == cur.0 && cand.2 > 0.0 && (cur.2 == 0.0 || cand.1 / cand.2 > cur.1 / cur.2));
            if better {
                best[j] = cand;
            }
        }
    }
    let mut end = 0;
    for j in 1..n {
        let (b, e) = (best[j], best[end]);
        let better = b.0 > e.0 || (b.0 == e.0 && b.2 > 0.0 && (e.2 == 0.0 || b.1 / b.2 > e.1 / e.2));
        if better {
            end = j;
        }
    }
    let (len, wk, w, _) = best[end];
    let mut idx = vec![end];
    let mut cur = end;
    while let Some(pv) = best[cur].3 {
        idx.push(pv);
        cur = pv;
    }
    idx.reverse();
    if len < 2 || w <= 0.0 {
        return (0.0, idx);
    }
    ((1.0 - m::exp(-lambda * (len as f64 - 1.0))) * (wk / w), idx)
}

/// Amplitude-weighted closeness of peaks to the ladder f0 phi^n, and each peak's step.
pub(crate) fn ladder(peaks: &[Pk], f0: f64, sigma: f64) -> (f64, Vec<i32>) {
    let mut num = 0.0;
    let mut den = 0.0;
    let mut steps = Vec::with_capacity(peaks.len());
    for p in peaks {
        let u = m::ln(p.f / f0) / ln_phi();
        let n = m::round(u);
        let d = u - n;
        steps.push(n as i32);
        let w = p.a.max(1e-12);
        num += w * m::exp(-d * d / (2.0 * sigma * sigma));
        den += w;
    }
    (if den > 0.0 { num / den } else { 0.0 }, steps)
}

/// FlameInMind's "Show Alpha Phi Ratios" / "Show Alpha Octave Ratios": starting at the alpha
/// peak (`anchor`), step up and down by `ratio` from peak to peak, each next peak within 2 sigma
/// golden steps of the last one times `ratio`; the harmonics in series ("up to 3 to 5", help step 7).
/// Returns the index (1 - exp(-lambda (L - 1))) times the amplitude-weighted mean closeness, and
/// the peaks in series (anchor included), low to high. Ratios are of frequency, never amplitude.
pub(crate) fn series(peaks: &[Pk], anchor: usize, ratio: f64, sigma: f64, lambda: f64) -> (f64, Vec<usize>) {
    if anchor >= peaks.len() {
        return (0.0, vec![]);
    }
    let target = m::ln(ratio) / ln_phi();
    let kern = |d: f64| m::exp(-d * d / (2.0 * sigma * sigma));
    let mut idx = vec![anchor];
    let (mut wk, mut w) = (0.0, 0.0);
    for dir in [1.0, -1.0] {
        let mut cur = anchor;
        loop {
            let mut best: Option<(usize, f64)> = None;
            for (j, q) in peaks.iter().enumerate() {
                if idx.contains(&j) {
                    continue;
                }
                let d = (m::ln(q.f / peaks[cur].f) / ln_phi() - dir * target).abs();
                if d < 2.0 * sigma && best.is_none_or(|b| d < b.1) {
                    best = Some((j, d));
                }
            }
            let Some((j, d)) = best else { break };
            let wt = m::sqrt(peaks[cur].a.max(0.0) * peaks[j].a.max(0.0)).max(1e-12);
            wk += wt * kern(d);
            w += wt;
            idx.push(j);
            cur = j;
        }
    }
    idx.sort_by(|a, b| peaks[*a].f.total_cmp(&peaks[*b].f));
    let len = idx.len();
    if len < 2 || w <= 0.0 {
        return (0.0, idx);
    }
    ((1.0 - m::exp(-lambda * (len as f64 - 1.0))) * (wk / w), idx)
}

/// Power spectrum of a power spectrum (FlameInMind's "Second Order Power Spectrum"; Dan Winter's
/// recipe: the first FFT's power output is the input of a second FFT, not an inverse FFT). `x` is
/// the first-order power over a linear frequency axis; returns the second-order power, normalised
/// to sum 1, DC excluded.
pub(crate) fn second_order(x: &[f64]) -> Vec<f64> {
    let n = x.len();
    if n < 4 {
        return vec![];
    }
    let nf = crate::dsp::fft::next_pow2(n);
    let fft = Fft::new(nf);
    let tot: f64 = x.iter().sum();
    let mean = tot / n as f64;
    let mut a = vec![C::default(); nf];
    for i in 0..n {
        a[i].re = if tot > 0.0 { (x[i] - mean) / tot } else { 0.0 };
    }
    fft.forward(&mut a);
    let mut out: Vec<f64> = (1..nf / 2).map(|k| a[k].norm_sqr()).collect();
    let s: f64 = out.iter().sum();
    if s > 0.0 {
        for v in out.iter_mut() {
            *v /= s;
        }
    }
    out
}

/// A peak's profile on the log-golden axis: (offset from its centre in grid points, value).
type Bump = Vec<(i64, f64)>;

/// Normalised magnitude of the transform of bumps (placed at `centres`, in grid points) at
/// quefrency q cycles per golden step.
pub(crate) fn ceps(bumps: &[Bump], centres: &[f64], per_step: f64, q: f64) -> f64 {
    let (mut re, mut im, mut tot) = (0.0, 0.0, 0.0);
    for (b, c) in bumps.iter().zip(centres) {
        for &(o, v) in b {
            let u = (c + o as f64) / per_step;
            let ph = m::TAU * q * u;
            re += v * m::cos(ph);
            im -= v * m::sin(ph);
            tot += v;
        }
    }
    if tot <= 0.0 {
        0.0
    } else {
        m::hypot(re, im) / tot
    }
}

/// The 2nd-order spectrum of the peak line spectrum: for additive spacings s in lo..hi Hz (never
/// wider than the peaks' own spread), |sum a e^{-2 pi i f / s}| / sum a. Returns the primary
/// (largest) value and its spacing.
pub(crate) fn lin_ceps(peaks: &[Pk], lo: f64, hi: f64) -> Option<(f64, f64)> {
    if peaks.len() < 2 {
        return None;
    }
    let spread = peaks.last()?.f - peaks.first()?.f;
    let hi = hi.min(spread);
    if hi < lo {
        return None;
    }
    let tot: f64 = peaks.iter().map(|q| q.a.max(1e-12)).sum();
    let n = 300;
    let mut best = (0.0, lo);
    // Log-spaced spacings by repeated multiplication (no pow per step).
    let step = m::pow(hi / lo, 1.0 / n as f64);
    let mut sp = lo;
    for i in 0..=n {
        if i == n {
            sp = hi;
        } else if i > 0 {
            sp *= step;
        }
        let inv = m::TAU / sp;
        let (mut re, mut im) = (0.0, 0.0);
        for q in peaks {
            let ph = q.f * inv;
            re += q.a.max(1e-12) * m::cos(ph);
            im -= q.a.max(1e-12) * m::sin(ph);
        }
        let v = m::hypot(re, im) / tot;
        if v > best.0 {
            best = (v, sp);
        }
    }
    Some(best)
}

#[derive(Clone, Debug, Default)]
struct ChanceCache {
    at: u64,
    g: Vec<f64>,
    o: Vec<f64>,
    l: Vec<Vec<f64>>,
    cg: Vec<f64>,
    co: Vec<f64>,
    cl: Vec<f64>,
    ag: Vec<f64>,
    ao: Vec<f64>,
}

fn stats(obs: f64, surr: &[f64]) -> (Measured, Measured, Measured) {
    if surr.is_empty() {
        return (Measured::null(Reason::NotAvailable), Measured::null(Reason::NotAvailable), Measured::null(Reason::NotAvailable));
    }
    let mean = surr.iter().sum::<f64>() / surr.len() as f64;
    let p = surr.iter().filter(|s| **s >= obs - 1e-12).count() as f64 / surr.len() as f64;
    let ex = if mean < 1.0 { ((obs - mean) / (1.0 - mean)).max(0.0) } else { 0.0 };
    (Measured::ok(mean), Measured::ok(p), Measured::ok(ex))
}

fn null_chain(why: Reason) -> ChainScore {
    let n = Measured::null(why);
    ChainScore { index: n, length: 0, chain: vec![], chance: n, p: n, excess: n }
}

fn null_ceps(q: f64, why: Reason) -> CepstrumScore {
    let n = Measured::null(why);
    CepstrumScore { q, value: n, chance: n, p: n, excess: n }
}

fn null_flow(why: Reason) -> FlowReadout {
    let n = Measured::null(why);
    FlowReadout { plv_front: n, plv_back: n, plv_lr: n, plv_chance: n, wpli_front: n, wpli_back: n, wpli_lr: n, wpli_chance: n, balance: n, flow: n, beta_front: n }
}

struct Chan {
    name: String,
    filt: Vec<Biquad>,
    primed: bool,
    /// Conditioned samples waiting `pre` samples before they may be committed.
    delay: VecDeque<f64>,
    /// Recent conditioned samples for the peak-to-peak blink test (frontal only).
    recent: VecDeque<f64>,
    /// Committed clean samples (newest last).
    clean: VecDeque<f64>,
}

/// The cascade pipeline's running state.
pub struct Cascade {
    rate: f64,
    hop: usize,
    pre: usize,
    hold: usize,
    p2p_n: usize,
    nstft: usize,
    nfft: usize,
    nemg: usize,
    npac: usize,
    settle: usize,
    chans: Vec<Chan>,
    frontal: Vec<usize>,
    temporal: Vec<usize>,
    pairs: Vec<(usize, usize, bool)>,
    mains: Option<f64>,
    /// Latest blink detection (sample index), and the latest invalid sample.
    last_blink: Option<u64>,
    last_invalid: Option<u64>,
    /// Gate state of the sample last committed.
    gated_now: bool,
    win: Vec<f64>,
    fft: Fft,
    fft_emg: Fft,
    win_emg: Vec<f64>,
    fft_an: Fft,
    /// Power response of the conditioning on the STFT grid and on the EMG grid.
    resp: Vec<f64>,
    resp_emg: Vec<f64>,
    /// Peak lists of past frames, for persistence.
    history: VecDeque<(u64, Vec<f64>)>,
    /// Octave tier resonators on the temporal mean, their tuning, and delay lines.
    /// Narrow resonators (phase, `cascade_pac_cycles`) and broad ones (amplitude,
    /// `cascade_pac_amp_cycles`: an envelope can follow the lower tier's cycle only if the
    /// upper band is at least that wide on each side).
    tiers: Vec<(Resonator, Resonator)>,
    tier_f: Vec<f64>,
    tier_alpha: Option<f64>,
    tier_delay: Vec<VecDeque<(C, C)>>,
    tier_buf: Vec<VecDeque<(C, C)>>,
    profile_iaf: Option<f64>,
    /// Surrogate pools by (peak count, frozen, alpha present): the count flickers between a few
    /// values, so each keeps its own pool and refreshes only when older than `cascade_chance_every`.
    chance: std::collections::BTreeMap<(usize, bool, bool), ChanceCache>,
    /// Cached time-shift surrogates: per pair (PLV, wPLI), per tier pair (dPAC, PPL).
    sync_surr: Vec<(Vec<f64>, Vec<f64>)>,
    pac_surr: Vec<(Vec<f64>, Vec<f64>)>,
    ema: [Ema; 5],
    seed: u64,
    frames: u64,
    /// Last knee fit (knee Hz, exponent): the next frame refines around it; a full grid search
    /// runs every `cascade_knee_regrid` frames.
    knee_prev: Option<(f64, f64)>,
    /// Per-channel power spectra smoothed over `cascade_side_smooth_s`, for FlameInMind's
    /// left/right and IN THE FLOW readouts (a single 2 s periodogram is too ragged per channel).
    side: Vec<Vec<f64>>,
    seen: u64,
    rest: Rest,
}

impl Cascade {
    pub fn new(names: &[String], rate: f64, p: &Params, mains: Option<f64>, seed: u64) -> Cascade {
        let hop = (m::round(rate / p.cascade_rate_hz) as usize).max(1);
        let nstft = crate::dsp::fft::next_pow2((m::round(p.cascade_stft_s * rate) as usize).max(64));
        let nfft = nstft * p.cascade_stft_pad.max(1).next_power_of_two();
        let nemg = crate::dsp::fft::next_pow2((m::round(p.cascade_emg_window_s * rate) as usize).max(32));
        let npac = (m::round(p.cascade_pac_window_s * rate) as usize).max(64);
        let idx_of = |n: &str| names.iter().position(|c| c.eq_ignore_ascii_case(n));
        let frontal: Vec<usize> = ["AF7", "AF8"].iter().filter_map(|n| idx_of(n)).collect();
        let temporal: Vec<usize> = ["TP9", "TP10"].iter().filter_map(|n| idx_of(n)).collect();
        let mut pairs = vec![];
        if let (Some(a), Some(b)) = (idx_of("AF7"), idx_of("AF8")) {
            pairs.push((a, b, true));
        }
        if let (Some(a), Some(b)) = (idx_of("TP9"), idx_of("TP10")) {
            pairs.push((a, b, false));
        }
        let mut c = Cascade {
            rate,
            hop,
            pre: m::round(p.cascade_blink_pre_s * rate) as usize,
            hold: m::round(p.cascade_blink_hold_s * rate) as usize,
            p2p_n: (m::round(p.cascade_blink_p2p_s * rate) as usize).max(2),
            nstft,
            nfft,
            nemg,
            npac,
            settle: m::round(p.gap_settle_s * rate) as usize,
            chans: vec![],
            frontal,
            temporal,
            pairs,
            mains: None,
            last_blink: None,
            last_invalid: None,
            gated_now: true,
            win: (0..nstft).map(|i| 0.5 - 0.5 * m::cos(m::TAU * i as f64 / nstft as f64)).collect(),
            fft: Fft::new(nfft),
            fft_emg: Fft::new(nemg / 2),
            win_emg: (0..nemg / 2).map(|i| 0.5 - 0.5 * m::cos(m::TAU * i as f64 / (nemg / 2) as f64)).collect(),
            fft_an: Fft::new(nstft),
            resp: vec![],
            resp_emg: vec![],
            history: VecDeque::new(),
            tiers: vec![],
            tier_f: vec![],
            tier_alpha: None,
            tier_delay: vec![],
            tier_buf: vec![],
            profile_iaf: None,
            chance: Default::default(),
            sync_surr: vec![],
            pac_surr: vec![],
            ema: Default::default(),
            seed,
            frames: 0,
            knee_prev: None,
            side: vec![],
            rest: Rest::default(),
            seen: 0,
        };
        for n in names {
            c.chans.push(Chan { name: n.clone(), filt: vec![], primed: false, delay: VecDeque::new(), recent: VecDeque::new(), clean: VecDeque::new() });
        }
        c.set_mains(mains, p);
        c
    }

    /// Mains frequency (detected or configured). Rebuilds the filters' coefficients.
    pub fn set_mains(&mut self, mains: Option<f64>, p: &Params) {
        if self.mains == mains && !self.resp.is_empty() {
            return;
        }
        self.mains = mains;
        let rate = self.rate;
        let nyq = rate / 2.0;
        let mut proto: Vec<Biquad> = vec![];
        for q in BW4_Q {
            proto.push(Biquad::highpass(rate, p.cascade_bp_lo_hz, q));
        }
        if p.cascade_bp_hi_hz < nyq * 0.95 {
            for q in BW4_Q {
                proto.push(Biquad::lowpass(rate, p.cascade_bp_hi_hz, q));
            }
        }
        if let Some(f) = mains {
            if f < nyq * 0.95 {
                proto.push(Biquad::notch(rate, f, p.cascade_notch_q));
            }
            if p.cascade_notch_harmonic && 2.0 * f < nyq * 0.95 {
                proto.push(Biquad::notch(rate, 2.0 * f, p.cascade_notch_q));
            }
        }
        // The response used to undo the conditioning leaves out the notches on the headset's own lines.
        let undo = proto.clone();
        proto.extend(p.device_line_notches(rate));
        for ch in self.chans.iter_mut() {
            if ch.filt.len() == proto.len() {
                for (a, b) in ch.filt.iter_mut().zip(&proto) {
                    a.retune_from(b);
                }
            } else {
                ch.filt = proto.clone();
                ch.primed = false;
            }
        }
        let resp_at = |f: f64| undo.iter().map(|b| b.power_response(m::TAU * f / rate)).product::<f64>();
        let df = rate / self.nfft as f64;
        self.resp = (0..=self.nfft / 2).map(|k| resp_at(k as f64 * df)).collect();
        let ne = self.nemg / 2;
        let dfe = rate / ne as f64;
        self.resp_emg = (0..=ne / 2).map(|k| resp_at(k as f64 * dfe)).collect();
    }

    /// A session begins at `t0`: the wearer's reference minute is taken again from there.
    pub fn begin_rest(&mut self, t0: f64) {
        self.rest.begin(t0);
    }

    pub fn set_profile_iaf(&mut self, hz: Option<f64>) {
        self.profile_iaf = hz.filter(|f| f.is_finite() && *f > 0.0);
    }


    /// One multichannel sample (NaN where invalid) at session index `idx`, with the channels'
    /// usability. Returns a frame every `hop` samples.
    pub fn push(&mut self, idx: u64, vals: &[f64], usable: &[bool], p: &Params) -> Option<CascadeFrame> {
        self.seen += 1;
        let mut any_invalid = false;
        let mut blink = false;
        for (c, ch) in self.chans.iter_mut().enumerate() {
            let x = vals[c];
            let y = if x.is_finite() {
                if !ch.primed {
                    if let Some(f0) = ch.filt.first_mut() {
                        f0.prime(x);
                    }
                    for f in ch.filt.iter_mut().skip(1) {
                        f.reset();
                    }
                    ch.primed = true;
                }
                let mut y = x;
                for f in ch.filt.iter_mut() {
                    y = f.process(y);
                }
                y
            } else {
                any_invalid = true;
                ch.primed = false;
                0.0
            };
            ch.delay.push_back(y);
            if self.frontal.contains(&c) {
                ch.recent.push_back(y);
                while ch.recent.len() > self.p2p_n {
                    ch.recent.pop_front();
                }
                if x.is_finite() && usable.get(c).copied().unwrap_or(false) {
                    let (lo, hi) = ch.recent.iter().fold((f64::MAX, f64::MIN), |(a, b), v| (a.min(*v), b.max(*v)));
                    if y.abs() > p.cascade_blink_abs_uv || hi - lo > p.cascade_blink_p2p_uv {
                        blink = true;
                    }
                }
            }
        }
        if any_invalid {
            self.last_invalid = Some(idx);
        }
        if blink {
            self.last_blink = Some(idx);
        }
        // Tier resonators run on the temporal mean, all the time.
        let tsrc: Vec<usize> = {
            let t: Vec<usize> = self.temporal.iter().copied().filter(|c| usable.get(*c).copied().unwrap_or(false)).collect();
            if t.is_empty() {
                (0..self.chans.len()).filter(|c| usable.get(*c).copied().unwrap_or(false)).collect()
            } else {
                t
            }
        };
        let tm = if tsrc.is_empty() { 0.0 } else { tsrc.iter().map(|c| *self.chans[*c].delay.back().unwrap()).sum::<f64>() / tsrc.len() as f64 };
        for (k, (rn, rb)) in self.tiers.iter_mut().enumerate() {
            let z = (rn.step(tm), rb.step(tm));
            self.tier_delay[k].push_back(z);
        }
        // Commit the sample `pre` samples back, if it is clean.
        if self.chans[0].delay.len() > self.pre {
            let s = idx - self.pre as u64;
            let blinked = self.last_blink.map(|d| d + self.hold as u64 >= s).unwrap_or(false);
            let invalid = self.last_invalid.map(|d| d + self.settle as u64 >= s).unwrap_or(false);
            let gated = blinked || invalid;
            self.gated_now = gated;
            let cap = self.nstft.max(self.nemg);
            for ch in self.chans.iter_mut() {
                let v = ch.delay.pop_front().unwrap();
                if !gated {
                    ch.clean.push_back(v);
                    while ch.clean.len() > cap {
                        ch.clean.pop_front();
                    }
                }
            }
            for k in 0..self.tiers.len() {
                if let Some(z) = self.tier_delay[k].pop_front() {
                    if !gated {
                        self.tier_buf[k].push_back(z);
                        while self.tier_buf[k].len() > self.npac {
                            self.tier_buf[k].pop_front();
                        }
                    }
                }
            }
        }
        if (idx + 1) % self.hop as u64 != 0 {
            return None;
        }
        // Same clock as the fast frames: the time of the newest sample's index.
        let t = idx as f64 / self.rate;
        let data_t = t - self.pre as f64 / self.rate;
        Some(self.frame(t, data_t, usable, p))
    }

    fn null_frame(&mut self, t: f64, data_t: f64, why: Reason, blink: bool) -> CascadeFrame {
        let n = Measured::null(why);
        let mut uni = Uniforms::null(why);
        // The smoothing sees no input; its outputs are null too (nothing is held).
        for e in self.ema.iter_mut() {
            e.step(None, t, 1.0, 0.0);
        }
        uni.surface_drag = n;
        CascadeFrame {
            kind: CascadeKind::Cascade,
            schema: SCHEMA_VERSION,
            t,
            data_t,
            why,
            blink,
            emg: vec![],
            emg_gate: n,
            aperiodic_exponent: n,
            aperiodic_offset: n,
            aperiodic_knee_hz: n,
            aperiodic_rms_db: n,
            peaks: vec![],
            iaf: n,
            golden: null_chain(why),
            octave: null_chain(why),
            alpha_golden: null_chain(why),
            alpha_octave: null_chain(why),
            ladders: vec![],
            cepstrum_golden: null_ceps(1.0, why),
            cepstrum_octave: null_ceps(m::ln(PHI) / m::ln(2.0), why),
            cepstrum_primary: null_ceps(0.0, why),
            flow: null_flow(why),
            hemispheres: Hemispheres::null(why),
            in_the_flow: InTheFlow::null(why),
            pac: vec![],
            octave_cascade: n,
            raw: Uniforms::null(why),
            uniforms: uni,
        }
    }

    fn frame(&mut self, t: f64, data_t: f64, usable: &[bool], p: &Params) -> CascadeFrame {
        self.frames += 1;
        let mains = self.mains;
        let use_ch: Vec<usize> = (0..self.chans.len()).filter(|c| usable.get(*c).copied().unwrap_or(false)).collect();
        if self.gated_now && self.chans[0].clean.len() >= self.nstft {
            let why = if self.last_blink.is_some() && self.last_invalid.map(|i| Some(i) < self.last_blink).unwrap_or(true) { Reason::Artifact } else { Reason::Gap };
            let blink = why == Reason::Artifact;
            return self.null_frame(t, data_t, why, blink);
        }
        if self.chans[0].clean.len() < self.nstft {
            return self.null_frame(t, data_t, Reason::WarmingUp, false);
        }
        if use_ch.is_empty() {
            return self.null_frame(t, data_t, Reason::BadContact, false);
        }
        let rate = self.rate;

        // ---- Stage 1: muscle gate ------------------------------------------------------------
        let ne = self.nemg / 2;
        let dfe = rate / ne as f64;
        let mut emg = vec![];
        let mut gate_min: Option<f64> = None;
        let mut buf: Vec<C> = vec![];
        for (c, ch) in self.chans.iter().enumerate() {
            if !use_ch.contains(&c) {
                emg.push(EmgChannel { name: ch.name.clone(), rho: Measured::null(Reason::BadContact), sfm: Measured::null(Reason::BadContact), gate: Measured::null(Reason::BadContact), noise_pct: Measured::null(Reason::BadContact), noise_ok: false });
                continue;
            }
            let n = ch.clean.len();
            let x: Vec<f64> = ch.clean.range(n - self.nemg..).copied().collect();
            let mut pw = vec![0.0; ne / 2 + 1];
            let mut segs = 0.0;
            let mut st = 0;
            while st + ne <= x.len() {
                buf.clear();
                buf.extend(x[st..st + ne].iter().zip(&self.win_emg).map(|(v, w)| C::new(v * w, 0.0)));
                self.fft_emg.forward(&mut buf);
                for k in 0..pw.len() {
                    pw[k] += buf[k].norm_sqr();
                }
                segs += 1.0;
                st += ne / 2;
            }
            let (mut hf, mut tot, mut nz) = (0.0, 0.0, 0.0);
            let (mut lsum, mut asum, mut cnt) = (0.0, 0.0, 0.0);
            for (k, v) in pw.iter().enumerate() {
                let f = k as f64 * dfe;
                if f < 1.0 || f > p.cascade_emg_hi_hz || mains_hit(mains, f, p.mains_exclusion_hz) {
                    continue;
                }
                let r = self.resp_emg[k];
                if r < 0.25 {
                    continue;
                }
                let v = v / segs / r;
                tot += v;
                if f >= p.cascade_emg_hf_lo_hz {
                    hf += v;
                }
                if f >= p.cascade_noise_lo_hz {
                    nz += v;
                }
                if f >= p.cascade_sfm_lo_hz && v > 0.0 {
                    lsum += m::ln(v);
                    asum += v;
                    cnt += 1.0;
                }
            }
            let rho = if tot > 0.0 { hf / tot } else { f64::NAN };
            let noise = if tot > 0.0 { 100.0 * nz / tot } else { f64::NAN };
            let sfm = if cnt > 0.0 && asum > 0.0 { m::exp(lsum / cnt) / (asum / cnt) } else { f64::NAN };
            let g = if rho.is_finite() && sfm.is_finite() {
                1.0 - logistic(p.cascade_kappa_rho * (rho - p.cascade_theta_rho)) * logistic(p.cascade_kappa_sfm * (sfm - p.cascade_theta_sfm))
            } else {
                f64::NAN
            };
            if g.is_finite() {
                gate_min = Some(gate_min.map_or(g, |m0: f64| m0.min(g)));
            }
            emg.push(EmgChannel { name: ch.name.clone(), rho: Measured::ok(rho), sfm: Measured::ok(sfm), gate: Measured::ok(g), noise_pct: Measured::ok(noise), noise_ok: noise.is_finite() && noise < p.cascade_noise_ok_pct });
        }
        let g_emg = gate_min;
        let frozen = g_emg.map(|g| g < p.cascade_emg_freeze).unwrap_or(true);

        // ---- Stage 2: STFT, 1/f fit, peaks ---------------------------------------------------
        let nb = self.nfft / 2 + 1;
        let df = rate / self.nfft as f64;
        let mut per_ch: Vec<Vec<f64>> = vec![vec![]; self.chans.len()];
        let mut avg = vec![0.0; nb];
        let mut an: Vec<Vec<C>> = vec![vec![]; self.chans.len()];
        // The spectrum the peaks come from: all usable channels, or (FlameInMind's choice) the two
        // ear channels only, falling back to all when neither ear is usable.
        let spec_ch: Vec<usize> = {
            let ears: Vec<usize> = use_ch.iter().copied().filter(|c| self.temporal.contains(c)).collect();
            if p.cascade_spectrum == "ears" && !ears.is_empty() { ears } else { use_ch.clone() }
        };
        for &c in &use_ch {
            let ch = &self.chans[c];
            let n = ch.clean.len();
            let x: Vec<f64> = ch.clean.range(n - self.nstft..).copied().collect();
            buf.clear();
            buf.resize(self.nfft, C::default());
            for i in 0..self.nstft {
                buf[i].re = x[i] * self.win[i];
            }
            self.fft.forward(&mut buf);
            let mut pw = vec![0.0; nb];
            for k in 0..nb {
                let r = self.resp[k];
                pw[k] = if r > 0.05 { buf[k].norm_sqr() / r } else { 0.0 };
                if spec_ch.contains(&c) {
                    avg[k] += pw[k] / spec_ch.len() as f64;
                }
            }
            per_ch[c] = pw;
            // Analytic signal in the theta-alpha band (stage 4).
            let mut a: Vec<C> = x.iter().map(|v| C::new(*v, 0.0)).collect();
            self.fft_an.forward(&mut a);
            let dfa = rate / self.nstft as f64;
            for k in 0..self.nstft {
                let f = if k <= self.nstft / 2 { k as f64 * dfa } else { -1.0 };
                a[k] = if f >= p.cascade_flow_lo_hz && f <= p.cascade_flow_hi_hz { a[k].scale(2.0) } else { C::default() };
            }
            self.fft_an.inverse(&mut a);
            an[c] = a;
        }
        let band = |pw: &[f64], lo: f64, hi: f64| -> f64 {
            let mut s = 0.0;
            for (k, v) in pw.iter().enumerate() {
                let f = k as f64 * df;
                if f >= lo && f <= hi && !mains_hit(mains, f, p.mains_exclusion_hz) {
                    s += v;
                }
            }
            s
        };
        // Weighted log-log fit (weights 1/f: even weight per octave), robust to the peaks.
        let mut pts: Vec<(f64, f64, f64)> = vec![];
        for k in 0..nb {
            let f = k as f64 * df;
            if f >= p.cascade_fit_lo_hz && f <= p.cascade_fit_hi_hz && avg[k] > 0.0 && !mains_hit(mains, f, p.mains_exclusion_hz) {
                pts.push((m::log10(f), m::log10(avg[k]), 1.0 / f));
            }
        }
        let knee_model = p.cascade_aperiodic == "knee";
        let start = if self.frames % (p.cascade_knee_regrid.max(1) as u64) == 0 { None } else { self.knee_prev };
        let ap = fit_aperiodic(&pts, knee_model, start);
        if knee_model {
            self.knee_prev = Some((ap.knee_hz, ap.exponent));
        }
        let (fa, fb) = (ap.offset, -ap.exponent);
        let bg = |f: f64| ap.background(f);
        let mut cand: Vec<(f64, f64)> = vec![];
        for k in 1..nb - 1 {
            let f = k as f64 * df;
            if f < p.cascade_peak_lo_hz || f > p.cascade_peak_hi_hz || mains_hit(mains, f, p.mains_exclusion_hz) {
                continue;
            }
            if frozen && f > p.cascade_upper_tier_hz {
                continue;
            }
            let (y0, y1, y2) = (avg[k - 1], avg[k], avg[k + 1]);
            if !(y1 > y0 && y1 >= y2) || y0 <= 0.0 || y2 <= 0.0 {
                continue;
            }
            let ratio = y1 / bg(f);
            if ratio < p.cascade_peak_ratio {
                continue;
            }
            let (l0, l1, l2) = (m::ln(y0), m::ln(y1), m::ln(y2));
            let den = l0 - 2.0 * l1 + l2;
            let off = if den < 0.0 { (0.5 * (l0 - l2) / den).clamp(-0.5, 0.5) } else { 0.0 };
            cand.push((f + off * df, ratio));
        }
        // Merge peaks closer than the merge distance (keep the taller).
        cand.sort_by(|a, b| b.1.total_cmp(&a.1));
        let mut merged: Vec<(f64, f64)> = vec![];
        for c in cand {
            if merged.iter().all(|m0| (m0.0 - c.0).abs() >= p.cascade_peak_merge_hz) {
                merged.push(c);
            }
        }
        // Persistence: the same peak in the spectrum `cascade_persist_s` earlier.
        let lag = m::round(p.cascade_persist_s * p.cascade_rate_hz) as u64;
        let fr = self.frames;
        let past = self.history.iter().find(|(n, _)| *n + lag == fr).map(|(_, v)| v.clone());
        self.history.push_back((fr, merged.iter().map(|c| c.0).collect()));
        while self.history.len() as u64 > lag + 2 {
            self.history.pop_front();
        }
        let mut peaks: Vec<(f64, f64)> = match &past {
            Some(pv) => merged.into_iter().filter(|c| pv.iter().any(|f| (f - c.0).abs() <= p.cascade_persist_hz)).collect(),
            None => vec![],
        };
        peaks.truncate(p.cascade_max_peaks.max(1));
        peaks.sort_by(|a, b| a.0.total_cmp(&b.0));
        let pks: Vec<Pk> = peaks.iter().map(|(f, r)| Pk { f: *f, a: r - 1.0 }).collect();
        let warming = past.is_none();
        let iaf = pks
            .iter()
            .filter(|q| q.f >= p.cascade_iaf_lo_hz && q.f <= p.cascade_iaf_hi_hz)
            .max_by(|a, b| a.a.total_cmp(&b.a))
            .map(|q| q.f);

        // ---- Stage 3: chains, ladders, cepstrum, and their chance ----------------------------
        let sig = p.cascade_sigma_phi;
        let lo_u = m::ln(p.cascade_peak_lo_hz) / ln_phi();
        let hi_f = if frozen { p.cascade_upper_tier_hz.min(p.cascade_peak_hi_hz) } else { p.cascade_peak_hi_hz };
        let hi_u = m::ln(hi_f) / ln_phi();
        let per = p.cascade_ceps_per_step.max(4) as f64;
        // Bumps: the positive excess over background around each peak, on the log-golden grid.
        let mut bumps: Vec<Bump> = vec![];
        let mut centres: Vec<f64> = vec![];
        for q in &pks {
            let cu = m::round(m::ln(q.f) / ln_phi() * per);
            let mut b: Bump = vec![];
            for dir in [-1i64, 1] {
                let mut o: i64 = if dir < 0 { 0 } else { 1 };
                loop {
                    let u = (cu + o as f64) / per;
                    let f = m::exp(u * ln_phi());
                    let k = m::round(f / df) as usize;
                    if k == 0 || k >= nb || o.abs() > (per as i64) {
                        break;
                    }
                    let ex = avg[k] / bg(f) - 1.0;
                    if ex <= 0.0 {
                        break;
                    }
                    b.push((o, ex));
                    o += dir;
                }
            }
            bumps.push(b);
            centres.push(cu);
        }
        let q_oct = m::ln(PHI) / m::ln(2.0);
        let (g_idx, g_chain) = chain(&pks, PHI, sig, p.cascade_lambda);
        let (o_idx, o_chain) = chain(&pks, 2.0, sig, p.cascade_lambda);
        // Your own alpha ladder always; the 7.29 and 7.83 Hz ladders are landmarks (FlameInSound
        // lattices in FlameInMind, not detector anchors), only when asked for.
        let mut ladders_def: Vec<(&str, Option<f64>)> = vec![("iaf", iaf.or(self.profile_iaf))];
        if p.cascade_landmark_ladders {
            ladders_def.push(("a", Some(p.cascade_ladder_a_hz)));
            ladders_def.push(("b", Some(p.cascade_ladder_b_hz)));
        }
        let lad_obs: Vec<Option<(f64, Vec<i32>)>> = ladders_def.iter().map(|(_, f0)| f0.map(|f0| ladder(&pks, f0, sig))).collect();
        let iaf_at = iaf.and_then(|f| pks.iter().position(|q| q.f == f));
        let (ag_idx, ag_ser) = iaf_at.map(|a| series(&pks, a, PHI, sig, p.cascade_lambda)).unwrap_or((0.0, vec![]));
        let (ao_idx, ao_ser) = iaf_at.map(|a| series(&pks, a, 2.0, sig, p.cascade_lambda)).unwrap_or((0.0, vec![]));
        let cg = ceps(&bumps, &centres, per, 1.0);
        let co = ceps(&bumps, &centres, per, q_oct);
        let cl = lin_ceps(&pks, p.cascade_ceps_lin_lo_hz, p.cascade_ceps_lin_hi_hz);
        let nsur = p.cascade_surrogates;
        let key = (pks.len(), frozen, iaf.is_some());
        let stale = self.chance.get(&key).is_none_or(|c| self.frames >= c.at + p.cascade_chance_every.max(1) as u64);
        let mut rng = Rng::derive(self.seed, 0xCA5C_ADE0, self.frames);
        let iaf_i = iaf.and_then(|f| pks.iter().position(|q| q.f == f));
        let mut s_g = vec![];
        let mut s_o = vec![];
        let mut s_l: Vec<Vec<f64>> = vec![vec![]; ladders_def.len()];
        let mut s_cg = vec![];
        let mut s_co = vec![];
        let mut s_cl = vec![];
        let mut s_ag = vec![];
        let mut s_ao = vec![];
        if pks.len() >= 1 && !warming && stale {
            for _ in 0..nsur {
                // Random log-uniform placements, at least the merge distance apart.
                let mut sp: Vec<(Pk, usize)> = vec![];
                for (i, q) in pks.iter().enumerate() {
                    let mut f = q.f;
                    for _try in 0..50 {
                        let u = rng.uniform(lo_u, hi_u);
                        f = m::exp(u * ln_phi());
                        if !mains_hit(mains, f, p.mains_exclusion_hz) && sp.iter().all(|(o, _)| (o.f - f).abs() >= p.cascade_peak_merge_hz) {
                            break;
                        }
                    }
                    sp.push((Pk { f, a: q.a }, i));
                }
                sp.sort_by(|a, b| a.0.f.total_cmp(&b.0.f));
                let sk: Vec<Pk> = sp.iter().map(|x| x.0).collect();
                s_g.push(chain(&sk, PHI, sig, p.cascade_lambda).0);
                s_o.push(chain(&sk, 2.0, sig, p.cascade_lambda).0);
                for (li, (name, f0)) in ladders_def.iter().enumerate() {
                    if let Some(f0) = f0 {
                        if *name == "iaf" {
                            // The live ladder is anchored on one of the peaks: keep that one.
                            let mut kk: Vec<Pk> = sp.iter().map(|(q, i)| if Some(*i) == iaf_i { pks[*i] } else { *q }).collect();
                            kk.sort_by(|a, b| a.f.total_cmp(&b.f));
                            s_l[li].push(ladder(&kk, *f0, sig).0);
                        } else {
                            s_l[li].push(ladder(&sk, *f0, sig).0);
                        }
                    }
                }
                if let Some(ai) = iaf_i {
                    // Alpha stays where it is; the other peaks move.
                    let mut kk: Vec<Pk> = sp.iter().map(|(q, i)| if *i == ai { pks[*i] } else { *q }).collect();
                    kk.sort_by(|a, b| a.f.total_cmp(&b.f));
                    let at = kk.iter().position(|q| q.f == pks[ai].f).unwrap_or(0);
                    s_ag.push(series(&kk, at, PHI, sig, p.cascade_lambda).0);
                    s_ao.push(series(&kk, at, 2.0, sig, p.cascade_lambda).0);
                }
                let sc: Vec<f64> = sp.iter().map(|(q, _)| m::round(m::ln(q.f) / ln_phi() * per)).collect();
                let sb: Vec<Bump> = sp.iter().map(|(_, i)| bumps[*i].clone()).collect();
                s_cg.push(ceps(&sb, &sc, per, 1.0));
                s_co.push(ceps(&sb, &sc, per, q_oct));
                // The 2nd-order spectrum is the costliest score: its chance uses the first
                // `cascade_ceps_lin_surrogates` placements only.
                if s_g.len() <= p.cascade_ceps_lin_surrogates {
                    if let Some((v, _)) = lin_ceps(&sk, p.cascade_ceps_lin_lo_hz, p.cascade_ceps_lin_hi_hz) {
                        s_cl.push(v);
                    }
                }
            }
            self.chance.insert(key, ChanceCache { at: self.frames, g: s_g, o: s_o, l: s_l, cg: s_cg, co: s_co, cl: s_cl, ag: s_ag, ao: s_ao });
        }
        let (s_g, s_o, s_l, s_cg, s_co, s_cl, s_ag, s_ao) = {
            match self.chance.get(&key) {
                Some(c) => (c.g.clone(), c.o.clone(), c.l.clone(), c.cg.clone(), c.co.clone(), c.cl.clone(), c.ag.clone(), c.ao.clone()),
                None => Default::default(),
            }
        };
        let s_l: Vec<Vec<f64>> = if s_l.len() == ladders_def.len() { s_l } else { vec![vec![]; ladders_def.len()] };
        let chain_score = |idx: f64, ch: &[usize], surr: &[f64]| -> ChainScore {
            if warming {
                return null_chain(Reason::WarmingUp);
            }
            if pks.is_empty() {
                // No confirmed peak: no chain, measured as zero; chance of an empty set is zero.
                let z = Measured::ok(0.0);
                return ChainScore { index: z, length: 0, chain: vec![], chance: z, p: Measured::ok(1.0), excess: z };
            }
            let (c, pp, ex) = stats(idx, surr);
            ChainScore { index: Measured::ok(idx), length: ch.len() as u32, chain: ch.iter().map(|i| pks[*i].f).collect(), chance: c, p: pp, excess: ex }
        };
        let golden = chain_score(g_idx, if g_idx > 0.0 { &g_chain } else { &[] }, &s_g);
        let octave = chain_score(o_idx, if o_idx > 0.0 { &o_chain } else { &[] }, &s_o);
        // From your alpha peak: null without one (no anchor, nothing to step from).
        let alpha_score = |idx: f64, ser: &[usize], surr: &[f64]| -> ChainScore {
            if warming {
                return null_chain(Reason::WarmingUp);
            }
            if iaf_at.is_none() {
                return null_chain(Reason::NotConfirmed);
            }
            let (c, pp, ex) = stats(idx, surr);
            ChainScore { index: Measured::ok(idx), length: ser.len() as u32, chain: ser.iter().map(|i| pks[*i].f).collect(), chance: c, p: pp, excess: ex }
        };
        let alpha_golden = alpha_score(ag_idx, &ag_ser, &s_ag);
        let alpha_octave = alpha_score(ao_idx, &ao_ser, &s_ao);
        let mut ladders = vec![];
        for (li, (name, f0)) in ladders_def.iter().enumerate() {
            let n = |w| Measured::null(w);
            let ls = match (f0, &lad_obs[li]) {
                (Some(f0), Some((sc, steps))) if !warming && !pks.is_empty() => {
                    let (c, pp, ex) = stats(*sc, &s_l[li]);
                    LadderScore { name: name.to_string(), f0: Measured::ok(*f0), score: Measured::ok(*sc), chance: c, p: pp, excess: ex, steps: steps.clone() }
                }
                (f0, _) => {
                    let why = if warming { Reason::WarmingUp } else if f0.is_none() { Reason::NotConfirmed } else { Reason::NotConfirmed };
                    LadderScore { name: name.to_string(), f0: f0.map(Measured::ok).unwrap_or(n(Reason::NotConfirmed)), score: n(why), chance: n(why), p: n(why), excess: n(why), steps: vec![] }
                }
            };
            ladders.push(ls);
        }
        let ceps_score = |q: f64, v: f64, surr: &[f64]| -> CepstrumScore {
            if warming {
                return null_ceps(q, Reason::WarmingUp);
            }
            if pks.len() < 2 {
                return null_ceps(q, Reason::NotConfirmed);
            }
            let (c, pp, ex) = stats(v, surr);
            CepstrumScore { q, value: Measured::ok(v), chance: c, p: pp, excess: ex }
        };
        let cepstrum_golden = ceps_score(1.0, cg, &s_cg);
        let cepstrum_octave = ceps_score(q_oct, co, &s_co);
        let cepstrum_primary = match cl {
            _ if warming => null_ceps(0.0, Reason::WarmingUp),
            Some((v, sp)) => {
                let (c, pp, ex) = stats(v, &s_cl);
                CepstrumScore { q: sp, value: Measured::ok(v), chance: c, p: pp, excess: ex }
            }
            None => null_ceps(0.0, Reason::NotConfirmed),
        };

        // ---- Stage 4: hemispheres, front and back ---------------------------------------------
        let edge = m::round(p.cascade_plv_edge_s * rate) as usize;
        let min_shift = (m::round(p.cascade_min_shift_s * rate) as usize).max(1);
        let ns = self.nstft;
        let mut prng = Rng::derive(self.seed, 0xF10E, self.frames);
        let plv_of = |a: &[C], b: &[C], shift: usize| -> f64 {
            let (mut re, mut im, mut n) = (0.0, 0.0, 0.0);
            for i in edge..ns - edge {
                let j = edge + (i - edge + shift) % (ns - 2 * edge);
                let (za, zb) = (a[i], b[j]);
                let (ma, mb) = (za.abs(), zb.abs());
                if ma > 0.0 && mb > 0.0 {
                    let z = za * zb.conj();
                    re += z.re / (ma * mb);
                    im += z.im / (ma * mb);
                    n += 1.0;
                }
            }
            if n > 0.0 { m::hypot(re, im) / n } else { f64::NAN }
        };
        let wpli_of = |a: &[C], b: &[C], shift: usize| -> f64 {
            let (mut num, mut den) = (0.0, 0.0);
            for i in edge..ns - edge {
                let j = edge + (i - edge + shift) % (ns - 2 * edge);
                let im = (a[i] * b[j].conj()).im;
                num += im;
                den += im.abs();
            }
            if den > 0.0 { num.abs() / den } else { f64::NAN }
        };
        let mut plv_f = None;
        let mut plv_b = None;
        let mut wpli_f = None;
        let mut wpli_b = None;
        let mut chance_v = vec![];
        let mut chance_w = vec![];
        let span = ns - 2 * edge;
        // Staggered from the chain and coupling refreshes so no single frame pays for all three.
        let every = p.cascade_chance_every.max(1) as u64;
        let refresh = self.frames % every == every / 3 || self.sync_surr.len() != self.pairs.len();
        if refresh {
            self.sync_surr = vec![(vec![], vec![]); self.pairs.len()];
        }
        let pairs = self.pairs.clone();
        for (pi, &(a, b, front)) in pairs.iter().enumerate() {
            if !(use_ch.contains(&a) && use_ch.contains(&b)) || span <= 2 * min_shift {
                continue;
            }
            let v = plv_of(&an[a], &an[b], 0);
            let w = wpli_of(&an[a], &an[b], 0);
            if front {
                plv_f = Some(v);
                wpli_f = Some(w);
            } else {
                plv_b = Some(v);
                wpli_b = Some(w);
            }
            if refresh || self.sync_surr[pi].0.is_empty() {
                let mut sv = vec![];
                let mut sw = vec![];
                for _ in 0..p.cascade_plv_surrogates {
                    let sh = prng.range(min_shift as u64, (span - min_shift) as u64) as usize;
                    sv.push(plv_of(&an[a], &an[b], sh));
                    sw.push(wpli_of(&an[a], &an[b], sh));
                }
                self.sync_surr[pi] = (sv, sw);
            }
            chance_v.extend(self.sync_surr[pi].0.iter().copied());
            chance_w.extend(self.sync_surr[pi].1.iter().copied());
        }
        let side = |names: [&str; 2]| -> Option<f64> {
            let v: Vec<f64> = names
                .iter()
                .filter_map(|n| self.chans.iter().position(|c| c.name.eq_ignore_ascii_case(n)))
                .filter(|c| use_ch.contains(c))
                .map(|c| band(&per_ch[c], p.cascade_flow_lo_hz, p.cascade_flow_hi_hz))
                .collect();
            if v.is_empty() { None } else { Some(v.iter().sum::<f64>()) }
        };
        let share = |set: &[usize], lo: f64, hi: f64| -> Option<f64> {
            let v: Vec<f64> = set
                .iter()
                .filter(|c| use_ch.contains(c))
                .filter_map(|c| {
                    let tot = band(&per_ch[*c], p.cascade_fit_lo_hz, p.cascade_fit_hi_hz);
                    if tot > 0.0 { Some(band(&per_ch[*c], lo, hi) / tot) } else { None }
                })
                .collect();
            if v.is_empty() { None } else { Some(v.iter().sum::<f64>() / v.len() as f64) }
        };
        let mean2 = |x: Option<f64>, y: Option<f64>| match (x, y) {
            (Some(a), Some(b)) => Some((a + b) / 2.0),
            (a, b) => a.or(b),
        };
        let plv_lr = mean2(plv_f, plv_b);
        let wpli_lr = mean2(wpli_f, wpli_b);
        let left = side(["TP9", "AF7"]);
        let right = side(["TP10", "AF8"]);
        let balance = match (left, right) {
            (Some(l), Some(r)) if l + r > 0.0 => Some(1.0 - (l - r).abs() / (l + r)),
            _ => None,
        };
        let back_share = share(&self.temporal, p.cascade_flow_lo_hz, p.cascade_flow_hi_hz);
        let beta_front = if frozen { None } else { share(&self.frontal, p.cascade_beta_lo_hz, p.cascade_beta_hi_hz) };
        let flow = match (wpli_b, back_share, beta_front) {
            (Some(pl), Some(bs), Some(bf)) if pl > 0.0 && bs > 0.0 && bf > 0.0 => Some(m::ln(pl * bs / bf)),
            _ => None,
        };
        let mo = |v: Option<f64>, why: Reason| v.map(Measured::ok).unwrap_or(Measured::null(why));
        let flow_r = FlowReadout {
            plv_front: mo(plv_f, Reason::BadContact),
            plv_back: mo(plv_b, Reason::BadContact),
            plv_lr: mo(plv_lr, Reason::BadContact),
            plv_chance: if chance_v.is_empty() { Measured::null(Reason::BadContact) } else { Measured::ok(chance_v.iter().sum::<f64>() / chance_v.len() as f64) },
            wpli_front: mo(wpli_f, Reason::BadContact),
            wpli_back: mo(wpli_b, Reason::BadContact),
            wpli_lr: mo(wpli_lr, Reason::BadContact),
            wpli_chance: if chance_w.is_empty() { Measured::null(Reason::BadContact) } else { Measured::ok(chance_w.iter().sum::<f64>() / chance_w.len() as f64) },
            balance: mo(balance, Reason::BadContact),
            flow: mo(flow, if frozen { Reason::Artifact } else { Reason::BadContact }),
            beta_front: mo(beta_front, if frozen { Reason::Artifact } else { Reason::BadContact }),
        };

        // ---- FlameInMind's left/right and IN THE FLOW readouts ----------------------------------
        {
            let a = 1.0 - m::exp(-1.0 / (p.cascade_side_smooth_s * p.cascade_rate_hz).max(1e-9));
            if self.side.len() != self.chans.len() {
                self.side = vec![vec![]; self.chans.len()];
            }
            for c in 0..self.chans.len() {
                if !use_ch.contains(&c) || per_ch[c].len() != nb {
                    self.side[c].clear();
                    continue;
                }
                if self.side[c].len() != nb {
                    self.side[c] = per_ch[c].clone();
                } else {
                    for k in 0..nb {
                        self.side[c][k] += a * (per_ch[c][k] - self.side[c][k]);
                    }
                }
            }
        }
        let per_ch = &self.side;
        let ch_at = |n: &str| self.chans.iter().position(|c| c.name.eq_ignore_ascii_case(n)).filter(|c| use_ch.contains(c));
        let (l_ear, r_ear) = (ch_at("TP9"), ch_at("TP10"));
        // Dominant alpha peak of one channel: the tallest local maximum over the background in the
        // alpha range that clears the peak ratio.
        let alpha_of = |c: usize| -> Option<f64> {
            let pw = &per_ch[c];
            let mut best: Option<(f64, f64)> = None;
            for k in 1..nb - 1 {
                let f = k as f64 * df;
                if f < p.cascade_iaf_lo_hz || f > p.cascade_iaf_hi_hz || !(pw[k] > pw[k - 1] && pw[k] >= pw[k + 1]) {
                    continue;
                }
                let r = pw[k] / bg(f);
                if r >= p.cascade_side_peak_ratio && best.is_none_or(|b| r > b.1) {
                    best = Some((f, r));
                }
            }
            best.map(|b| b.0)
        };
        let fit_bins: Vec<usize> = (0..nb).filter(|k| { let f = *k as f64 * df; f >= p.cascade_fit_lo_hz && f <= p.cascade_fit_hi_hz }).collect();
        let hemispheres = if frozen {
            Hemispheres::null(Reason::Artifact)
        } else if let (Some(l), Some(r)) = (l_ear, r_ear) {
            let (fl, fr_) = (alpha_of(l), alpha_of(r));
            let sync = match (fl, fr_) {
                (Some(a), Some(b)) => Measured::ok(if (a - b).abs() <= p.cascade_sync_tol_hz { 1.0 } else { 0.0 }),
                _ => Measured::null(Reason::NotConfirmed),
            };
            let (al, ar) = (band(&per_ch[l], p.cascade_iaf_lo_hz, p.cascade_iaf_hi_hz), band(&per_ch[r], p.cascade_iaf_lo_hz, p.cascade_iaf_hi_hz));
            let dom = if al + ar > 0.0 { Measured::ok((al - ar) / (al + ar)) } else { Measured::null(Reason::BadContact) };
            let s2 = |c: usize| second_order(&fit_bins.iter().map(|k| per_ch[c][*k]).collect::<Vec<f64>>());
            let (sl, sr) = (s2(l), s2(r));
            let sym = if !sl.is_empty() && sl.len() == sr.len() {
                Measured::ok(100.0 * (1.0 - 0.5 * sl.iter().zip(&sr).map(|(a, b)| (a - b).abs()).sum::<f64>()))
            } else {
                Measured::null(Reason::BadContact)
            };
            Hemispheres {
                alpha_left_hz: fl.map(Measured::ok).unwrap_or(Measured::null(Reason::NotConfirmed)),
                alpha_right_hz: fr_.map(Measured::ok).unwrap_or(Measured::null(Reason::NotConfirmed)),
                alpha_sync: sync,
                alpha_dominance: dom,
                spectrum_symmetry_pct: sym,
            }
        } else {
            Hemispheres::null(Reason::BadContact)
        };
        let size = |set: &[usize]| -> Option<f64> {
            let v: Vec<f64> = set.iter().filter(|c| use_ch.contains(c)).map(|c| band(&per_ch[*c], p.cascade_fit_lo_hz, p.cascade_fit_hi_hz)).collect();
            if v.is_empty() { None } else { Some(v.iter().sum::<f64>() / v.len() as f64) }
        };
        let front_db = size(&self.frontal).filter(|f| *f > 0.0).map(|f| 10.0 * m::log10(f));
        let size_db = match (size(&self.temporal), size(&self.frontal)) {
            (Some(b), Some(f)) if b > 0.0 && f > 0.0 => Some(10.0 * m::log10(b / f)),
            _ => None,
        };
        // Theta peak on the back channels' mean spectrum.
        let theta = {
            let back: Vec<usize> = self.temporal.iter().copied().filter(|c| use_ch.contains(c)).collect();
            let mut best: Option<(f64, f64)> = None;
            if !back.is_empty() {
                let at = |k: usize| back.iter().map(|c| per_ch[*c][k]).sum::<f64>() / back.len() as f64;
                for k in 1..nb - 1 {
                    let f = k as f64 * df;
                    if f < p.cascade_theta_lo_hz || f > p.cascade_theta_hi_hz {
                        continue;
                    }
                    let (y0, y1, y2) = (at(k - 1), at(k), at(k + 1));
                    let r = y1 / bg(f);
                    if y1 > y0 && y1 >= y2 && r >= p.cascade_peak_ratio && best.is_none_or(|b| r > b.1) {
                        best = Some((f, r));
                    }
                }
            }
            best.map(|b| b.0)
        };
        let cascade_bar = match (alpha_golden.index.v, alpha_octave.index.v) {
            (Some(a), Some(b)) => Some(a.max(b)),
            _ => None,
        };
        let quiet = match (frozen, front_db, size_db) {
            (false, Some(f), Some(sd)) => self.rest.push(t, f, sd, p.cascade_quiet_rest_s, p.cascade_quiet_smooth_s),
            _ => None,
        };
        let in_the_flow = if frozen {
            InTheFlow::null(Reason::Artifact)
        } else if let Some(sd) = size_db {
            let bar = logistic(sd / p.cascade_flow_size_scale_db);
            let parts = [bar, if iaf.is_some() { 1.0 } else { 0.0 }, if theta.is_some() { 1.0 } else { 0.0 }, cascade_bar.unwrap_or(0.0)];
            InTheFlow {
                size_ratio_db: Measured::ok(sd),
                front_db: mo(front_db, Reason::BadContact),
                quiet_db: mo(quiet, Reason::WarmingUp),
                size_bar: Measured::ok(bar),
                alpha_hz: mo(iaf, Reason::NotConfirmed),
                theta_hz: mo(theta, Reason::NotConfirmed),
                cascade: mo(cascade_bar, if warming { Reason::WarmingUp } else { Reason::NotConfirmed }),
                summary: Measured::ok(parts.iter().sum::<f64>() / parts.len() as f64),
            }
        } else {
            InTheFlow::null(Reason::BadContact)
        };

        // ---- Stage 5: octave tiers -------------------------------------------------------------
        let alpha = iaf.or(self.profile_iaf);
        if let Some(a) = alpha {
            let retune = self.tier_alpha.map(|t0| (t0 - a).abs() > p.cascade_pac_retune_hz).unwrap_or(true);
            if retune {
                self.tier_alpha = Some(a);
                self.tier_f = (0..5).map(|k| a * m::pow(2.0, k as f64 - 2.0)).filter(|f| *f < rate * 0.45).collect();
                let fresh: Vec<(Resonator, Resonator)> = self.tier_f.iter().map(|f| (Resonator::new(*f, rate, p.cascade_pac_cycles), Resonator::new(*f, rate, p.cascade_pac_amp_cycles))).collect();
                if fresh.len() == self.tiers.len() {
                    // Retune in place: the resonators keep their state and the window keeps its
                    // samples, so a wandering alpha does not empty the coupling window.
                    for (old, new) in self.tiers.iter_mut().zip(fresh) {
                        old.0.retune(&new.0);
                        old.1.retune(&new.1);
                    }
                } else {
                    self.tiers = fresh;
                    self.tier_delay = vec![VecDeque::new(); self.tiers.len()];
                    self.tier_buf = vec![VecDeque::new(); self.tiers.len()];
                }
            }
        }
        let mut pac = vec![];
        let mut xs: Vec<Option<f64>> = vec![];
        let full = self.tier_buf.iter().all(|b| b.len() >= self.npac) && !self.tier_buf.is_empty();
        let mut qrng = Rng::derive(self.seed, 0x0C7A, self.frames);
        let npairs = self.tiers.len().saturating_sub(1);
        let every = p.cascade_chance_every.max(1) as u64;
        let prefresh = self.frames % every == (2 * every) / 3 || self.pac_surr.len() != npairs;
        if prefresh {
            self.pac_surr = vec![(vec![], vec![]); npairs];
        }
        for k in 0..self.tiers.len().saturating_sub(1) {
            let (flo, fhi) = (self.tier_f[k], self.tier_f[k + 1]);
            let upper = fhi > p.cascade_upper_tier_hz;
            if !full || (upper && frozen) {
                let why = if !full { Reason::WarmingUp } else { Reason::Artifact };
                let n = Measured::null(why);
                pac.push(PacTier { f_lo: flo, f_hi: fhi, dpac: n, chance: n, p: n, ppl: n, ppl_chance: n, ppl_p: n });
                xs.push(None);
                continue;
            }
            let lo: Vec<C> = self.tier_buf[k].iter().map(|z| z.0).collect();
            let hi_n: Vec<C> = self.tier_buf[k + 1].iter().map(|z| z.0).collect();
            let hi: Vec<C> = self.tier_buf[k + 1].iter().map(|z| z.1).collect();
            let w = lo.len();
            let ph: Vec<C> = lo.iter().map(|z| { let a = z.abs(); if a > 0.0 { z.scale(1.0 / a) } else { C::default() } }).collect();
            let amp: Vec<f64> = hi.iter().map(|z| z.abs()).collect();
            let mean_ph = ph.iter().fold(C::default(), |s, z| s + *z).scale(1.0 / w as f64);
            let mean_amp = amp.iter().sum::<f64>() / w as f64;
            let dpac_at = |shift: usize| -> f64 {
                let mut s = C::default();
                for i in 0..w {
                    s = s + (ph[i] - mean_ph).scale(amp[(i + shift) % w]);
                }
                if mean_amp > 0.0 { s.abs() / w as f64 / mean_amp } else { f64::NAN }
            };
            let obs = dpac_at(0);
            let msh = (w / 8).max(1);
            let need = self.pac_surr[k].0.is_empty();
            let uh: Vec<C> = hi_n.iter().map(|z| { let a = z.abs(); if a > 0.0 { z.scale(1.0 / a) } else { C::default() } }).collect();
            let ppl_at = |shift: usize| -> f64 {
                let mut pl = C::default();
                for i in 0..w {
                    pl = pl + ph[i] * ph[i] * uh[(i + shift) % w].conj();
                }
                pl.abs() / w as f64
            };
            let ppl = ppl_at(0);
            if need {
                let mut surr = vec![];
                let mut ps = vec![];
                for _ in 0..p.cascade_pac_surrogates {
                    let sh = qrng.range(msh as u64, (w - msh) as u64) as usize;
                    surr.push(dpac_at(sh));
                    ps.push(ppl_at(sh));
                }
                self.pac_surr[k] = (surr, ps);
            }
            let (surr, ps) = (&self.pac_surr[k].0, &self.pac_surr[k].1);
            let (c, pp, _) = stats(obs, surr);
            let (pc, pp2, _) = stats(ppl, ps);
            // The multi-octave index rests on the 1:2 phase locking above chance. Amplitude
            // coupling between tiers an octave apart is confounded by the lower rhythm itself (the
            // upper envelope's band, f_hi +- f_lo, contains f_lo), so dPAC is reported beside it,
            // with its own chance, but does not drive the index.
            let ch = pc.v.unwrap_or(0.0);
            xs.push(Some(if ch < 1.0 { ((ppl - ch) / (1.0 - ch)).max(0.0) } else { 0.0 }));
            pac.push(PacTier { f_lo: flo, f_hi: fhi, dpac: Measured::ok(obs), chance: c, p: pp, ppl: Measured::ok(ppl), ppl_chance: pc, ppl_p: pp2 });
        }
        let octave_cascade = if xs.is_empty() || xs.iter().any(|x| x.is_none()) {
            Measured::null(if alpha.is_none() { Reason::NotConfirmed } else if frozen { Reason::Artifact } else { Reason::WarmingUp })
        } else {
            let k = xs.len() as f64;
            let gm = m::exp(xs.iter().map(|x| m::ln(x.unwrap().max(1e-6))).sum::<f64>() / k);
            Measured::ok(g_emg.unwrap_or(0.0) * gm)
        };

        // ---- The five uniforms -------------------------------------------------------------------
        // Golden alignment above chance, two independent ways (chain and log-golden cepstrum).
        // Hemispheric synchrony is its own output (flow.wpli_lr), not a factor here: multiplying
        // by a zero-lag-blind lag index would starve the eye, and by PLV would reward the shared
        // reference.
        // FlameInMind's way (docs/research/flameinmind-video-audit.md): golden and octave ratios of
        // peak frequency, stepping from your own alpha peak, above the chance of the same peaks
        // placed at random with alpha kept. The log-golden cepstrum and the 1:2 phase locking are
        // reported beside them (experimental) and drive nothing.
        let eye = alpha_golden.excess.v;
        let oct = alpha_octave.excess.v.map(|x| x * g_emg.unwrap_or(0.0));
        // Shear: a front spectrum as big as or bigger than the back (the opposite of IN THE FLOW).
        let shear = if frozen { None } else { size_db.map(|sd| logistic(-sd / p.cascade_flow_size_scale_db)) };
        let drag = g_emg.map(|g| 1.0 - g);
        let tot_avg = band(&avg, p.cascade_fit_lo_hz, p.cascade_fit_hi_hz);
        let thermal = if tot_avg > 0.0 { Some(band(&avg, p.cascade_delta_lo_hz, p.cascade_delta_hi_hz) / tot_avg) } else { None };
        let raw_v = [eye, oct, shear, drag, thermal];
        let taus = [p.cascade_tau_eye_s, p.cascade_tau_octave_s, p.cascade_tau_shear_s, p.cascade_tau_drag_s, p.cascade_tau_thermal_s];
        let mut sm = [None; 5];
        for i in 0..5 {
            sm[i] = self.ema[i].step(raw_v[i], t, taus[i], p.cascade_ema_reset_s);
        }
        let why_of = |i: usize| match i {
            0 | 1 if warming => Reason::WarmingUp,
            0 | 1 => Reason::NotConfirmed,
            2 if frozen => Reason::Artifact,
            _ => Reason::BadContact,
        };
        let mk = |v: [Option<f64>; 5]| Uniforms {
            eye_coherence: mo(v[0], why_of(0)),
            octave_intensity: mo(v[1], why_of(1)),
            wind_shear: mo(v[2], why_of(2)),
            surface_drag: mo(v[3], why_of(3)),
            thermal_floor: mo(v[4], why_of(4)),
        };
        CascadeFrame {
            kind: CascadeKind::Cascade,
            schema: SCHEMA_VERSION,
            t,
            data_t,
            why: Reason::Ok,
            blink: false,
            emg,
            emg_gate: mo(g_emg, Reason::BadContact),
            aperiodic_exponent: if pts.is_empty() { Measured::null(Reason::BadFit) } else { Measured::ok(-fb) },
            aperiodic_offset: if pts.is_empty() { Measured::null(Reason::BadFit) } else { Measured::ok(fa) },
            aperiodic_knee_hz: if !knee_model { Measured::null(Reason::NotAvailable) } else if pts.is_empty() { Measured::null(Reason::BadFit) } else { Measured::ok(ap.knee_hz) },
            aperiodic_rms_db: if pts.is_empty() { Measured::null(Reason::BadFit) } else { Measured::ok(10.0 * ap.rms) },
            peaks: pks.iter().map(|q| CascadePeak { f: q.f, ratio: q.a + 1.0 }).collect(),
            iaf: mo(iaf, Reason::NotConfirmed),
            golden,
            octave,
            alpha_golden,
            alpha_octave,
            ladders,
            cepstrum_golden,
            cepstrum_octave,
            cepstrum_primary,
            flow: flow_r,
            hemispheres,
            in_the_flow,
            pac,
            octave_cascade,
            raw: mk(raw_v),
            uniforms: mk(sm),
        }
    }
}

/// The 1/f background of one spectrum.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Aperiodic {
    /// log10 power = offset - log10(knee_hz^exponent + f^exponent); knee 0 is the straight line
    /// log10 power = offset - exponent log10 f.
    pub offset: f64,
    pub exponent: f64,
    pub knee_hz: f64,
    /// Weighted RMS of the kept points about the fit, log10 units.
    pub rms: f64,
}

impl Aperiodic {
    pub fn log_background(&self, f: f64) -> f64 {
        if self.knee_hz > 0.0 {
            self.offset - m::log10(m::pow(self.knee_hz, self.exponent) + m::pow(f, self.exponent))
        } else {
            self.offset - self.exponent * m::log10(f)
        }
    }
    pub fn background(&self, f: f64) -> f64 {
        m::pow(10.0, self.log_background(f))
    }
}

/// Robust weighted fit of the 1/f background to points (log10 f, log10 power, weight).
/// `knee` false: straight line in log-log (the default). `knee` true: the Lorentzian knee model
/// log10 P = a - log10(fk^chi + f^chi) (FOOOF's "knee" mode with k = fk^chi), fitted by a fixed
/// grid over (fk, chi) with the offset in closed form, then a finer grid around the best cell
/// (with `start`, the coarse grid is skipped and the fine grid starts from that (fk, chi));
/// fk = 0 is in the grid, so the knee model never fits worse than the line. Both drop points more
/// than 2.5 robust sigmas above the fit (the peaks) over four rounds. Deterministic.
pub fn fit_aperiodic(pts: &[(f64, f64, f64)], knee: bool, start: Option<(f64, f64)>) -> Aperiodic {
    let mut keep = vec![true; pts.len()];
    let mut best = Aperiodic { offset: 0.0, exponent: 0.0, knee_hz: 0.0, rms: 0.0 };
    // Weighted sse for given (fk, chi) over points q, offset in closed form.
    let eval = |q: &[(f64, f64, f64)], fk: f64, chi: f64| -> (f64, f64) {
        let g = |x: f64| if fk > 0.0 { m::log10(m::pow(fk, chi) + m::pow(10.0, chi * x)) } else { chi * x };
        let gs: Vec<f64> = q.iter().map(|(x, _, _)| g(*x)).collect();
        let (mut sw, mut sr) = (0.0, 0.0);
        for ((_, y, w), gv) in q.iter().zip(&gs) {
            sw += w;
            sr += w * (y + gv);
        }
        if sw <= 0.0 {
            return (f64::INFINITY, 0.0);
        }
        let a = sr / sw;
        let mut sse = 0.0;
        for ((_, y, w), gv) in q.iter().zip(&gs) {
            let r = y - (a - gv);
            sse += w * r * r;
        }
        (sse / sw, a)
    };
    let mut first = start.is_none();
    if let Some((fk, chi)) = start {
        best.knee_hz = fk;
        best.exponent = chi;
    }
    for _ in 0..4 {
        if !knee {
            let (mut sw, mut sx, mut sy, mut sxx, mut sxy) = (0.0, 0.0, 0.0, 0.0, 0.0);
            for (i, (x, y, w)) in pts.iter().enumerate() {
                if keep[i] {
                    sw += w;
                    sx += w * x;
                    sy += w * y;
                    sxx += w * x * x;
                    sxy += w * x * y;
                }
            }
            let den = sw * sxx - sx * sx;
            if sw <= 0.0 || den.abs() < 1e-300 {
                break;
            }
            let b = (sw * sxy - sx * sy) / den;
            let a = (sy - b * sx) / sw;
            best = Aperiodic { offset: a, exponent: -b, knee_hz: 0.0, rms: 0.0 };
        } else {
            // The grid works on the kept points pooled into 40 log-spaced bins (the 1/f weights
            // already give each octave equal weight, so this keeps the fit and costs far less).
            let (x0, x1) = pts.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), p| (lo.min(p.0), hi.max(p.0)));
            let nbin = 40usize;
            let mut acc = vec![(0.0, 0.0, 0.0); nbin];
            for (i, (x, y, w)) in pts.iter().enumerate() {
                if keep[i] {
                    let b = (((x - x0) / (x1 - x0).max(1e-12)) * nbin as f64) as usize;
                    let e = &mut acc[b.min(nbin - 1)];
                    e.0 += w * x;
                    e.1 += w * y;
                    e.2 += w;
                }
            }
            let q: Vec<(f64, f64, f64)> = acc.iter().filter(|e| e.2 > 0.0).map(|e| (e.0 / e.2, e.1 / e.2, e.2)).collect();
            let mut cell = (f64::INFINITY, 0.0, best.knee_hz, best.exponent);
            if first {
                let fks: Vec<f64> = std::iter::once(0.0).chain((0..24).map(|j| 0.5 * m::pow(40.0, j as f64 / 23.0))).collect();
                for &fk in &fks {
                    for c in 0..=40 {
                        let chi = c as f64 * 0.1;
                        let (e, a) = eval(&q, fk, chi);
                        if e < cell.0 {
                            cell = (e, a, fk, chi);
                        }
                    }
                }
                first = false;
            }
            // Finer: chi +- 0.1 in 0.01 steps, fk within one grid ratio in 12 steps (and fk = 0).
            let (_, _, fk0, chi0) = cell;
            let r = m::pow(40.0, 1.0 / 23.0);
            let mut fks: Vec<f64> = vec![0.0];
            if fk0 > 0.0 {
                fks.extend((0..=12).map(|j| fk0 * m::pow(r, (j as f64 - 6.0) / 6.0)));
            }
            for fk in fks {
                for c in -10..=10 {
                    let chi = (chi0 + c as f64 * 0.01).max(0.0);
                    let (e, a) = eval(&q, fk, chi);
                    if e < cell.0 {
                        cell = (e, a, fk, chi);
                    }
                }
            }
            best = Aperiodic { offset: cell.1, exponent: cell.3, knee_hz: cell.2, rms: 0.0 };
        }
        let res: Vec<f64> = pts.iter().map(|(x, y, _)| y - best.log_background(m::pow(10.0, *x))).collect();
        let mut ab: Vec<f64> = res.iter().map(|r| r.abs()).collect();
        ab.sort_by(|a, b| a.total_cmp(b));
        let mad = m::median(&ab).unwrap_or(0.0) * 1.4826;
        for (i, r) in res.iter().enumerate() {
            keep[i] = *r <= 2.5 * mad.max(1e-9);
        }
    }
    let (mut sw, mut s2) = (0.0, 0.0);
    for (i, (x, y, w)) in pts.iter().enumerate() {
        if keep[i] {
            let r = y - best.log_background(m::pow(10.0, *x));
            sw += w;
            s2 += w * r * r;
        }
    }
    best.rms = if sw > 0.0 { (s2 / sw).sqrt() } else { 0.0 };
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pk(f: f64) -> Pk {
        Pk { f, a: 3.0 }
    }

    #[test]
    fn golden_chain_depth() {
        let five: Vec<Pk> = [4.51, 7.29, 11.80, 19.09, 30.88].iter().map(|f| pk(*f)).collect();
        let (i5, c5) = chain(&five, PHI, 0.05, 0.65);
        assert_eq!(c5.len(), 5);
        let (i2, c2) = chain(&five[1..3], PHI, 0.05, 0.65);
        assert_eq!(c2.len(), 2);
        assert!(i5 > 0.9 && i2 > 0.4 && i2 < 0.55, "{i5} {i2}");
        // Octaves are not golden links.
        let oct: Vec<Pk> = [2.5, 5.0, 10.0, 20.0, 40.0].iter().map(|f| pk(*f)).collect();
        assert_eq!(chain(&oct, PHI, 0.05, 0.65).0, 0.0);
        assert_eq!(chain(&oct, 2.0, 0.05, 0.65).1.len(), 5);
    }

    #[test]
    fn ladder_closeness() {
        let on: Vec<Pk> = [4.51, 7.29, 11.80].iter().map(|f| pk(*f)).collect();
        assert!(ladder(&on, 7.29, 0.05).0 > 0.99);
        assert_eq!(ladder(&on, 7.29, 0.05).1, vec![-1, 0, 1]);
        let off: Vec<Pk> = [5.8, 9.3].iter().map(|f| pk(*f)).collect();
        assert!(ladder(&off, 7.29, 0.05).0 < 0.05);
    }

    #[test]
    fn cepstrum_quefrencies() {
        let per = 64.0;
        let mk = |fs: &[f64]| -> (Vec<Bump>, Vec<f64>) {
            let b: Vec<Bump> = fs.iter().map(|_| vec![(-1, 0.5), (0, 1.0), (1, 0.5)]).collect();
            let c: Vec<f64> = fs.iter().map(|f| m::round(m::ln(*f) / ln_phi() * per)).collect();
            (b, c)
        };
        let q_oct = m::ln(PHI) / m::ln(2.0);
        let (b, c) = mk(&[4.51, 7.29, 11.80, 19.09]);
        let (g1, o1) = (ceps(&b, &c, per, 1.0), ceps(&b, &c, per, q_oct));
        assert!(g1 > 0.95 && o1 < 0.6, "golden set: q=1 {g1}, q_oct {o1}");
        let (b, c) = mk(&[2.5, 5.0, 10.0, 20.0]);
        let (g2, o2) = (ceps(&b, &c, per, 1.0), ceps(&b, &c, per, q_oct));
        assert!(o2 > 0.95 && g2 < 0.6, "octave set: q=1 {g2}, q_oct {o2}");
    }

    #[test]
    fn ema_and_reset() {
        let mut e = Ema::default();
        assert_eq!(e.step(Some(1.0), 0.0, 1.0, 2.0), Some(1.0));
        let v = e.step(Some(0.0), 1.0, 1.0, 2.0).unwrap();
        assert!((v - m::exp(-1.0)).abs() < 1e-12);
        assert_eq!(e.step(None, 1.5, 1.0, 2.0), None);
        // After a long null the smoothing restarts from the next value.
        assert_eq!(e.step(Some(0.5), 10.0, 1.0, 2.0), Some(0.5));
    }
}

#[cfg(test)]
mod reso_tests {
    use super::*;
    #[test]
    fn resonator_tracks_phase_and_ppl() {
        let fs = 256.0;
        let mut a = Resonator::new(10.0, fs, 6.0);
        let mut b = Resonator::new(20.0, fs, 6.0);
        let mut acc = C::default();
        let mut n = 0.0;
        for i in 0..2048 {
            let t = i as f64 / fs;
            let x = m::cos(m::TAU * 10.0 * t) + 0.5 * m::cos(m::TAU * 20.0 * t + 0.4);
            let (za, zb) = (a.step(x), b.step(x));
            if i > 512 {
                let pa = za.scale(1.0 / za.abs());
                let pb = zb.scale(1.0 / zb.abs());
                acc = acc + pa * pa * pb.conj();
                n += 1.0;
            }
        }
        assert!(acc.abs() / n > 0.95);
    }
}
