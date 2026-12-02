"""Regenerate lab/native/src/ppg_variant.rs from crates/hb-heart/src/ppg.rs.

    python3 lab/native/patches/make_ppg_variant.py

The variant is the engine's detector, text for text, with one addition: where the pulse TIME is
read. Mode `Peak` runs the unchanged code path (ppg-run checks that it gives the same pulses as
the heart engine, bit for bit). The other modes time the pulse on its upstroke. Everything else
(filter, channel choice, quality, threshold, refractory rule, motion gates) is the engine's.
A unified diff against the engine's file is written to patches/ppg_upstroke.patch for the port.
"""
import difflib
import os

here = os.path.dirname(os.path.abspath(__file__))
src = os.path.normpath(os.path.join(here, "..", "..", "..", "crates", "hb-heart", "src", "ppg.rs"))
dst = os.path.normpath(os.path.join(here, "..", "src", "ppg_variant.rs"))
orig = open(src).read()
s = orig


def rep(a, b, count=1):
    global s
    assert s.count(a) == count, (s.count(a), a)
    s = s.replace(a, b)


rep("use crate::dsp::{filtfilt_bandpass, median};\nuse crate::params::HeartParams;",
    "use hb_heart::dsp::{filtfilt_bandpass, median};\nuse hb_heart::params::HeartParams;")

rep("""#[derive(Debug, Clone)]
struct Candidate {""", """/// Where on the pulse its time is read.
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
struct Candidate {""")

rep("""    pub gates: Vec<(f64, f64)>,
    in_gate: bool,
}""", """    pub gates: Vec<(f64, f64)>,
    in_gate: bool,
    /// Where the pulse time is read (lab variant).
    pub timing: Timing,
}""")

rep("""        let y = filtered[c].as_ref().unwrap();
        let refr = p.ppg_refractory_s;
""", """        let y = filtered[c].as_ref().unwrap();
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
""")

rep("""            let cand = Candidate { t: self.anchor_t + (abs as f64 + d) / fs, amp };
""", """            let cand = if tm.mode == TimingMode::Peak {
                Candidate { t: self.anchor_t + (abs as f64 + d) / fs, amp }
            } else {
                let z: &[f64] = z_own.as_deref().unwrap_or(y);
                match upstroke_index(z, i, fs, &tm) {
                    Some(ti) => Candidate { t: self.anchor_t + (ws as f64 + ti) / fs, amp },
                    None => continue,
                }
            };
""")

open(dst, "w").write(s)
diff = difflib.unified_diff(orig.splitlines(True), s.splitlines(True), "crates/hb-heart/src/ppg.rs", "lab/native/src/ppg_variant.rs")
open(os.path.join(here, "ppg_upstroke.patch"), "w").write("".join(diff))
print("wrote", dst)
