"""Pulse timing estimators with the beats located by an oracle (P1-9, side study).

    python3 lab/ppg_timing_oracle.py            # prints a Markdown table

The engine run (run_headset_rmssd.py) tests timing modes inside the engine's own detector. This
script asks a narrower question with the detector taken out: given that a pulse is known to be
near a planted arrival time, how precisely can each estimator time it at 64 Hz? It adds one
estimator the engine variant does not have, a matched template:

  template   the mean of the beats' upstrokes (from 0.15 s before to 0.10 s after the steepest
             point, read on the band-passed signal through a cubic spline), re-aligned three times;
             each beat's time is the shift (1 ms grid, +-30 ms) that best fits
             a x template + b + c t (amplitude, offset and a linear trend free).

Filter: 0.5 to 5 Hz, second-order Butterworth high- and low-pass, forward and backward (the
engine's ppg band). Error: estimated time minus planted arrival, median removed (each estimator
times a different point of the pulse), beats with |error| > 100 ms dropped (none were).
"""
from __future__ import annotations

import os
import sys

import numpy as np
from scipy.interpolate import CubicSpline
from scipy.signal import butter, sosfiltfilt

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from hb_lab import ppg_sim as S  # noqa: E402

FS = S.FS
ESTIMATORS = ("peak", "slope", "half", "template")


def estimate(rec, hi=5.0, pre=0.15, post=0.10):
    x = rec.data[:, 1].astype(float)
    sos = np.vstack([butter(2, 0.5, "high", fs=FS, output="sos"), butter(2, hi, "low", fs=FS, output="sos")])
    y = sosfiltfilt(sos, x)
    t = np.arange(y.size) / FS
    cs = CubicSpline(t, y)
    dy = np.gradient(y)
    on = rec.onset_times[(rec.onset_times > 12) & (rec.onset_times < rec.truth["duration_s"] - 10)]
    est = {k: [] for k in ESTIMATORS}
    for o in on:
        i0, i1 = int((o + 0.05) * FS), int((o + 0.35) * FS)
        ip = i0 + int(np.argmax(y[i0:i1]))
        a, b, c = y[ip - 1], y[ip], y[ip + 1]
        den = a - 2 * b + c
        est["peak"].append((ip + (0.5 * (a - c) / den if den else 0.0)) / FS)
        s0 = ip - int(0.35 * FS)
        it = s0 + int(np.argmin(y[s0:ip]))
        jm = it + int(np.argmax(dy[it:ip + 1]))
        a, b, c = dy[jm - 1], dy[jm], dy[jm + 1]
        den = a - 2 * b + c
        est["slope"].append((jm + (0.5 * (a - c) / den if den else 0.0)) / FS)
        lev = y[it] + 0.5 * (y[ip] - y[it])
        j = ip
        while y[j - 1] >= lev:
            j -= 1
        lo, hi_ = (j - 1) / FS, j / FS
        for _ in range(40):
            m = 0.5 * (lo + hi_)
            lo, hi_ = (m, hi_) if cs(m) < lev else (lo, m)
        est["half"].append(0.5 * (lo + hi_))
    tc = np.array(est["slope"])
    g = np.arange(-pre, post + 1e-9, 1 / FS / 4)
    gg = np.arange(-pre, post + 1e-9, 1 / FS)
    taus = np.arange(-0.03, 0.0301, 0.001)
    for _ in range(3):
        tmpl = CubicSpline(g, np.mean([cs(tk + g) for tk in tc], axis=0))
        A = np.column_stack([tmpl(gg), np.ones_like(gg), gg])
        pinv = np.linalg.pinv(A)
        new = []
        for tk in tc:
            best = None
            for tau in taus:
                z = cs(tk + tau + gg)
                r = z - A @ (pinv @ z)
                r2 = float(r @ r)
                if best is None or r2 < best[0]:
                    best = (r2, tau)
            new.append(tk + best[1])
        tc = np.array(new)
    est["template"] = list(tc)
    out = {}
    for k in ESTIMATORS:
        v = np.array(est[k])
        e = v - on
        e -= np.median(e)
        out[k] = {"sd_ms": float(1000 * e[np.abs(e) < 0.1].std()), "rmssd": S.rmssd_ms(np.diff(v))}
    rr = rec.r_times[(rec.r_times > 12) & (rec.r_times < rec.truth["duration_s"] - 10)]
    return out, S.rmssd_ms(np.diff(rr)), S.rmssd_ms(np.diff(on))


CONDS = ("clean", "still", "still_noisy", "still_rw", "clean_rounded", "still_rounded", "still_noisy_rounded")


def main(seeds=(9_150_001, 9_150_002, 9_150_003), level=15):
    print("| Condition | in-band noise, % of pulse height | true heart / pulse RMSSD | " + " | ".join(f"{k}: time SD ms / RMSSD" for k in ESTIMATORS) + " |")
    print("|---|---|---|" + "---|" * len(ESTIMATORS))
    for c in CONDS:
        sd = {k: [] for k in ESTIMATORS}
        rm = {k: [] for k in ESTIMATORS}
        th, tp, ib = [], [], []
        for seed in seeds:
            rec = S.make_ppg(seed, level, S.CONDITIONS[c])
            o, a, b = estimate(rec)
            th.append(a)
            tp.append(b)
            ib.append(rec.truth["inband_sensor"])
            for k in ESTIMATORS:
                sd[k].append(o[k]["sd_ms"])
                rm[k].append(o[k]["rmssd"])
        cells = [f"{np.sqrt(np.mean(np.square(sd[k]))):.1f} / {np.mean(rm[k]):.1f}" for k in ESTIMATORS]
        print(f"| {c} | {100 * np.mean(ib):.1f} | {np.mean(th):.1f} / {np.mean(tp):.1f} | " + " | ".join(cells) + " |")




def residual_ratio(rec, times, hi=5.0, pre=0.35, post=0.35, n_avg=16):
    """A pulse noise measure the engine could compute from its own output: the band-passed signal
    around each detected pulse time, minus the mean of the previous `n_avg` pulses (fitted with a
    free scale and offset), as an SD relative to that mean pulse's height (max - min). Median over
    the recording."""
    x = rec.data[:, 1].astype(float)
    sos = np.vstack([butter(2, 0.5, "high", fs=FS, output="sos"), butter(2, hi, "low", fs=FS, output="sos")])
    y = sosfiltfilt(sos, x)
    a, b = int(round(pre * FS)), int(round(post * FS))
    segs = []
    for t in times:
        i = int(round(t * FS))
        if i - a >= 0 and i + b < y.size:
            segs.append(y[i - a:i + b])
    segs = np.array(segs)
    out = []
    for k in range(n_avg, len(segs)):
        m = segs[k - n_avg:k].mean(0)
        A = np.column_stack([m, np.ones_like(m)])
        coef = np.linalg.lstsq(A, segs[k], rcond=None)[0]
        r = segs[k] - A @ coef
        out.append(r.std() / (m.max() - m.min()))
    return float(np.median(out))


def noise_measure_study(seeds=(9_160_001, 9_160_002)):
    """Does the residual ratio predict the peak timing error? Noise swept on both pulse shapes."""
    from dataclasses import replace
    print("| Shape | white noise % | in-band noise % (planted) | residual ratio % (measured) | peak time SD ms |")
    print("|---|---|---|---|---|")
    for shape in ("notched", "rounded"):
        for nz in (0.0, 0.02, 0.05, 0.08, 0.12, 0.16):
            cond = replace(S.CONDITIONS["still"], name="nm", noise=nz, pink=nz / 2, shape=shape)
            rr, sd, ib = [], [], []
            for seed in seeds:
                rec = S.make_ppg(seed, 30, cond)
                o, _, _ = estimate(rec)
                sd.append(o["peak"]["sd_ms"])
                ib.append(rec.truth["inband_sensor"])
                rr.append(residual_ratio(rec, rec.onset_times + 0.17))
            print(f"| {shape} | {100 * nz:g} | {100 * np.mean(ib):.1f} | {100 * np.mean(rr):.1f} | {np.sqrt(np.mean(np.square(sd))):.1f} |")


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "noise":
        noise_measure_study()
    else:
        main()
