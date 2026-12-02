"""Synthetic headset pulse (PPG) recordings with planted beats, for the RMSSD test (review fix P1-9).

What is planted and known exactly:
  * heartbeat (R wave) times, with a chosen RMSSD of their intervals;
  * pulse arrival times at the forehead: R time plus a pulse transit time that can vary beat to beat;
  * the pulse waveform, baseline wander, sensor noise and movement artifacts added on top.

What is assumed and NOT verified against a real Muse (every number below is a stated assumption,
recalled from the literature on finger and forehead PPG, not measured on this headset):
  * pulse shape: three Gaussians (systolic wave, reflected "dicrotic" wave, slow diastolic tail);
    rise from foot to peak about 0.15 s;
  * the reflected wave's size varies beat to beat (it moves the peak a little, the upstroke hardly);
  * transit time varies beat to beat by a few milliseconds, partly with breathing;
  * baseline wander with breathing and a slow drift, each of the order of the pulse amplitude;
    the drift is below the pulse band ("smooth") unless a condition says otherwise ("rw");
  * sensor noise as a fraction of the pulse amplitude ("noise" below). The Muse's real figure is
    not known to us; results are therefore given across a range of it.

Everything is deterministic given the seed.
"""
from __future__ import annotations

from dataclasses import dataclass, field, replace

import numpy as np

FS = 64.0
IMU_HZ = 52.0


@dataclass
class Condition:
    name: str
    noise: float = 0.0            # white sensor noise SD, fraction of the pulse amplitude
    pink: float = 0.0             # 1/f noise SD (0.5 to 8 Hz), fraction of the pulse amplitude
    resp_wander: float = 0.0      # baseline wander with breathing, amplitude, fraction of pulse amplitude
    drift: float = 0.0            # slow baseline drift SD (time constant 20 s), fraction of pulse amplitude
    drift_kind: str = "smooth"    # "smooth": the drift has no power above about 0.3 Hz (vasomotion, posture,
                                  #   slow contact change: below the pulse band);
                                  # "rw": a random walk sampled at 4 Hz and joined linearly, whose
                                  #   1/f^2 tail reaches into the pulse band (contact pressure changing
                                  #   continually). With drift 1.5 that tail is about 14% of the pulse
                                  #   amplitude between 0.5 and 5 Hz, the largest timing error source.
    amp_resp: float = 0.0         # pulse amplitude modulation with breathing (fraction)
    amp_rand: float = 0.0         # pulse amplitude random variation per beat (fraction, slowly varying)
    dicrotic_var: float = 0.0     # reflected wave amplitude variation per beat (fraction, slowly varying)
    crest_jitter_ms: float = 0.0  # beat-to-beat jitter of foot-to-peak time, ms (white)
    ptt_resp_ms: float = 0.0      # transit time variation with breathing, amplitude ms
    ptt_rand_ms: float = 0.0      # transit time white jitter SD, ms
    small_moves_per_min: float = 0.0   # movements under the motion gate
    small_move_amp: float = 0.5        # their artifact amplitude, fraction of pulse amplitude
    big_moves_per_min: float = 0.0     # movements the motion gate sees (40 deg/s)
    big_move_amp: float = 5.0
    pulse: bool = True            # False: no pulse at all (headset off the head, or no contact)
    shape: str = "notched"        # "notched": sharp systolic peak, separate reflected wave (finger-like);
                                  # "rounded": the reflected wave merges into a broad top (see make_ppg)


_STILL = dict(resp_wander=0.5, drift=1.5, amp_resp=0.10, amp_rand=0.05, dicrotic_var=0.20, crest_jitter_ms=1.0,
              ptt_resp_ms=2.0, ptt_rand_ms=1.5)

CONDITIONS = {
    # nothing but the waveform: isolates sampling, the filter and the algorithm
    "ideal": Condition("ideal"),
    # a little noise and wander, no transit time variation: the detector alone
    "clean": Condition("clean", noise=0.02, pink=0.01, resp_wander=0.3, drift=0.5, amp_resp=0.05, amp_rand=0.03,
                       dicrotic_var=0.10),
    # sitting still: breathing wander, drift, shape and transit time variation, moderate sensor noise
    "still": Condition("still", noise=0.05, pink=0.02, **_STILL),
    # the same with twice the sensor noise
    "still_noisy": Condition("still_noisy", noise=0.10, pink=0.04, **_STILL),
    # "still" plus small movements the motion gate does not see (2 a minute, half the pulse amplitude)
    # and larger ones it does (1 every 2 minutes)
    "moving": Condition("moving", noise=0.05, pink=0.02, small_moves_per_min=2.0, small_move_amp=0.5,
                        big_moves_per_min=0.5, **_STILL),
    # "nothing there": the same noise, wander and movement with no pulse
    "no_pulse": Condition("no_pulse", noise=0.05, pink=0.02, resp_wander=0.5, drift=1.5,
                          small_moves_per_min=2.0, small_move_amp=0.5, big_moves_per_min=0.5, pulse=False),
}
for _k in ("clean", "still", "still_noisy", "moving"):
    CONDITIONS[_k + "_rounded"] = replace(CONDITIONS[_k], name=_k + "_rounded", shape="rounded")
# "still" with the contact-pressure random walk: drift power reaching into the pulse band
CONDITIONS["still_rw"] = replace(CONDITIONS["still"], name="still_rw", drift_kind="rw")


@dataclass
class PpgRecording:
    data: np.ndarray                  # (n, 3) float32: ambient (no pulse), infrared (full pulse), red (weak pulse)
    imu: np.ndarray                   # (m, 7) float32: t, acc xyz (g), gyro xyz (deg/s)
    r_times: np.ndarray               # planted heartbeat times, s
    onset_times: np.ndarray           # planted pulse arrival (foot) times, s
    truth: dict = field(default_factory=dict)


def _ar1(rng, n, rho):
    z = np.empty(n)
    z[0] = rng.standard_normal()
    e = rng.standard_normal(n) * np.sqrt(1 - rho * rho)
    for i in range(1, n):
        z[i] = rho * z[i - 1] + e[i]
    return z


def rmssd_ms(intervals_s):
    d = np.diff(np.asarray(intervals_s)) * 1000.0
    return float(np.sqrt(np.mean(d * d))) if d.size else float("nan")


def planted_beats(rng, duration, rmssd_target_ms, mean_rr=None):
    """Heartbeat times with respiratory, slow and beat-to-beat variability, scaled so that the RMSSD
    of the whole series is exactly rmssd_target_ms. Returns (times, breathing phase at each beat)."""
    mean_rr = float(rng.uniform(0.78, 1.08)) if mean_rr is None else mean_rr
    n = int(duration / mean_rr * 1.6) + 20
    f_resp = 0.25 + 0.03 * _ar1(rng, n, 0.98)                       # breaths per second, wandering
    resp_phase = np.cumsum(2 * np.pi * f_resp * mean_rr) + rng.uniform(0, 2 * np.pi)
    lf_phase = np.cumsum(2 * np.pi * (0.095 + 0.01 * _ar1(rng, n, 0.95)) * mean_rr) + rng.uniform(0, 2 * np.pi)
    dev = 1.0 * np.sin(resp_phase) + 0.8 * np.sin(lf_phase) + 1.0 * _ar1(rng, n, 0.985) + 0.2 * rng.standard_normal(n)
    dev -= dev.mean()
    c = rmssd_target_ms / 1000.0 / np.sqrt(np.mean(np.diff(dev) ** 2))
    rr = np.clip(mean_rr + c * dev, 0.45, 1.8)
    t = np.concatenate([[0.0], np.cumsum(rr)]) + rng.uniform(0.2, 0.9)
    keep = t < duration + 3.0
    t = t[keep]
    # exact rescale after the cut (clipping and the cut move the RMSSD slightly)
    rr = np.diff(t)
    m = rr.mean()
    rr = m + (rr - m) * (rmssd_target_ms / rmssd_ms(rr))
    t = t[0] + np.concatenate([[0.0], np.cumsum(rr)])
    return t, resp_phase[: t.size], mean_rr


def _gauss(x, mu, sig):
    return np.exp(-0.5 * ((x - mu) / sig) ** 2)


def make_ppg(seed, rmssd_target_ms, cond: Condition, duration=300.0, amp=200.0, dc=20000.0):
    rng = np.random.default_rng(seed)
    n = int(duration * FS)
    t = np.arange(n) / FS
    r_times, resp_at_beat, mean_rr = planted_beats(rng, duration, rmssd_target_ms)
    nb = r_times.size
    ptt = 0.200 + cond.ptt_resp_ms / 1000.0 * np.sin(resp_at_beat + 1.0) + cond.ptt_rand_ms / 1000.0 * rng.standard_normal(nb)
    onset = r_times + ptt
    a = 1.0 + cond.amp_resp * np.sin(resp_at_beat + 0.5) + cond.amp_rand * _ar1(rng, nb, 0.8)
    b = 0.40 * (1.0 + cond.dicrotic_var * _ar1(rng, nb, 0.6))
    crest = 0.170 + cond.crest_jitter_ms / 1000.0 * rng.standard_normal(nb)
    pulse = np.zeros(n)
    if cond.pulse:
        nxt = np.append(np.diff(onset), mean_rr)
        for k in range(nb):
            i0 = max(0, int((onset[k] - 0.3) * FS))
            i1 = min(n, int((onset[k] + 2.2) * FS) + 1)
            if i1 <= i0:
                continue
            x = t[i0:i1] - onset[k]
            tail_mu = 0.62 * (nxt[k] / 0.9) ** 0.5
            # The foot stays at the arrival time: a longer rise is a wider systolic wave, so the
            # peak moves by the whole crest jitter and the middle of the upstroke by about half.
            sig1 = 0.065 * crest[k] / 0.170
            if cond.shape == "rounded":
                # the reflected wave arrives early and large: one broad top, no notch
                refl = 1.9 * b[k] * _gauss(x, crest[k] + 0.13, 0.11)
            else:
                refl = b[k] * _gauss(x, crest[k] + 0.21, 0.09)
            pulse[i0:i1] += a[k] * (_gauss(x, crest[k], sig1) + refl + 0.20 * _gauss(x, tail_mu, 0.16))
    # breathing phase as a function of time (interpolated from the beats), for the baseline wander
    resp_t = np.interp(t, r_times, resp_at_beat)
    wander = cond.resp_wander * np.sin(resp_t + 2.0)
    if cond.drift > 0 and cond.drift_kind == "rw":
        m = n // 16 + 2
        z = _ar1(rng, m, float(np.exp(-16 / FS / 20.0)))
        wander = wander + cond.drift * np.interp(np.arange(n) / 16.0, np.arange(m), z)
    elif cond.drift > 0:
        # the same 20 s Lorentzian, rolled off steeply above 0.3 Hz
        f = np.fft.rfftfreq(n, 1 / FS)
        w = 1.0 / np.sqrt(1.0 + (f / (1.0 / (2 * np.pi * 20.0))) ** 2) / np.sqrt(1.0 + (f / 0.3) ** 8)
        z = np.fft.irfft(w * (rng.standard_normal(f.size) + 1j * rng.standard_normal(f.size)), n)
        wander = wander + cond.drift * z / z.std()

    def pink(sd):
        if sd <= 0:
            return np.zeros(n)
        f = np.fft.rfftfreq(n, 1 / FS)
        w = np.where((f >= 0.5) & (f <= 8.0), 1.0 / np.sqrt(np.maximum(f, 0.5)), 0.0)
        x = np.fft.irfft(w * (rng.standard_normal(f.size) + 1j * rng.standard_normal(f.size)), n)
        return sd * x / x.std()

    # movements: an oscillating transient in the pulse band on every channel, with or without a
    # rotation the motion gate can see
    art = np.zeros(n)
    m_imu = int(duration * IMU_HZ)
    ti = np.arange(m_imu) / IMU_HZ
    imu = np.zeros((m_imu, 7), np.float32)
    acc = np.array([0.05, 0.0, 0.998])[None, :] + 0.002 * rng.standard_normal((m_imu, 3))
    gyro = 0.3 * rng.standard_normal((m_imu, 3))
    events = []
    for rate, amp_frac, gyro_dps, kind in ((cond.small_moves_per_min, cond.small_move_amp, 4.0, "small"),
                                           (cond.big_moves_per_min, cond.big_move_amp, 40.0, "big")):
        k = rng.poisson(rate * duration / 60.0) if rate > 0 else 0
        for _ in range(k):
            t0 = float(rng.uniform(5.0, duration - 5.0))
            dur = float(rng.uniform(0.4, 1.5))
            f = float(rng.uniform(1.0, 3.0))
            w = (t >= t0) & (t < t0 + dur)
            art[w] += amp_frac * np.sin(2 * np.pi * f * (t[w] - t0) + rng.uniform(0, 2 * np.pi)) * np.sin(np.pi * (t[w] - t0) / dur) ** 2
            wi = (ti >= t0) & (ti < t0 + dur)
            gyro[wi, 0] += gyro_dps * np.sin(2 * np.pi * 1.1 * (ti[wi] - t0))
            gyro[wi, 1] += 0.5 * gyro_dps * np.cos(2 * np.pi * 1.4 * (ti[wi] - t0))
            events.append({"t0": round(t0, 3), "dur": round(dur, 3), "kind": kind})
    imu[:, 0] = ti
    imu[:, 1:4] = acc
    imu[:, 4:7] = gyro

    data = np.empty((n, 3), np.float32)
    gains = (0.0, 1.0, 0.4)          # ambient, infrared, red
    inband = {}
    for c, g in enumerate(gains):
        sensor = cond.noise * rng.standard_normal(n) + pink(cond.pink)
        x = dc + amp * (g * pulse + wander + art + sensor)
        data[:, c] = x.astype(np.float32)
        if c == 1:
            inband = inband_levels(g * pulse, sensor, wander)
    truth = {"seed": seed, "rmssd_target_ms": rmssd_target_ms, "condition": cond.name, "mean_rr_s": mean_rr,
             "duration_s": duration, "events": events, **inband}
    return PpgRecording(data=data, imu=imu, r_times=r_times, onset_times=onset, truth=truth)


def _band(x, lo=0.5, hi=5.0):
    from scipy.signal import butter, sosfiltfilt
    sos = np.vstack([butter(2, lo, "high", fs=FS, output="sos"), butter(2, hi, "low", fs=FS, output="sos")])
    return sosfiltfilt(sos, x)


def inband_levels(pulse, sensor, wander):
    """Noise in the detector's band (0.5 to 5 Hz, the engine's ppg_band), as a fraction of the
    band-passed pulse's typical height (median beat peak minus trough). This is the axis on which
    a real recording can be placed: on a real headset the same ratio can be measured from the
    residual around an averaged pulse."""
    bp = _band(pulse)
    if not np.any(bp):
        return {"inband_sensor": None, "inband_wander": None}
    k = int(1.0 * FS)
    heights = [bp[i:i + k].max() - bp[i:i + k].min() for i in range(int(10 * FS), bp.size - k, k)]
    h = float(np.median(heights))
    return {"inband_sensor": float(_band(sensor).std() / h), "inband_wander": float(_band(wander).std() / h)}
