"""Headset RMSSD against planted truth (team review 1 Dec 2026, fix P1-9, signal architect finding 21).

    lab/native/build.sh                              # once
    python3 lab/run_headset_rmssd.py main            # conditions x true RMSSD x timing modes
    python3 lab/run_headset_rmssd.py sweep           # error against in-band sensor noise, both pulse shapes
    python3 lab/run_headset_rmssd.py gate            # channel-quality settings (GATES) on the same recordings
    python3 lab/run_headset_rmssd.py null            # "nothing there": no pulse, every gate setting
    python3 lab/run_headset_rmssd.py quality         # error against the engine's ppg_quality (not used in the report)
    python3 lab/run_headset_rmssd.py tables          # print the Markdown tables from the saved results
    (LAB_PROCS sets the number of worker processes, default 3.)

Planted beats go through a synthetic 64 Hz pulse waveform (lab/hb_lab/ppg_sim.py) and then through
the heart engine's own code (lab/native/src/bin/ppg_run.rs):
  engine  hb_heart::HeartEngine as the app runs it; RMSSD is the frame's `rmssd_ms`.
  peak    the same detector called directly (must agree with `engine`; checked here on every file).
  slope, foot, half, rise[@band]   the detector with the pulse timed on its upstroke; cleaning and
          RMSSD are still hb_heart's. `@8` reads the upstroke on a 0.5 to 8 Hz band-pass.
          (Report: lab/results/2026-12-01-headset-rmssd-and-sensitivity.md.)

Two truths per 60 s window, both from the planted series, over exactly the beats in the window:
  heart   RMSSD of the planted heartbeat (R wave) intervals: what a chest strap would report.
  pulse   RMSSD of the planted pulse arrival intervals: heart plus transit time variability.
          The difference between the two is physiology, not a detector error.
Results go to lab/results/data/headset_rmssd_*.json.gz (seeds fixed; the run is deterministic).
"""
from __future__ import annotations

import gzip
import json
import os
import subprocess
import sys
from dataclasses import replace
from multiprocessing import Pool

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from hb_lab import ppg_sim as S  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
TARGET = os.environ.get("CARGO_TARGET_DIR", os.path.join(HERE, "native", "target"))
PPG_RUN = os.path.join(TARGET, "release", "ppg-run")
TMP = os.path.join(HERE, "out", "ppg_tmp")
DATA = os.path.join(HERE, "results", "data")
SEED_BASE = 9_100_000
RMSSD_LEVELS = (15, 30, 50, 80)
EVAL_T = (75.0, 105.0, 135.0, 165.0, 195.0, 225.0, 255.0, 285.0)
MATCH_S = 0.15

MODES = ["engine", "peak", "slope", "foot", "half", "rise", "slope@8", "half@8"]


def run_mode(base, mode):
    name, _, band = mode.partition("@")
    cmd = [PPG_RUN, base, name] + ([band] if band else [])
    return json.loads(subprocess.run(cmd, capture_output=True, check=True).stdout)


def window_truth(rec, t_eval, offset, window_s=60.0):
    """True RMSSD (heart and pulse) over the beats whose detected time would fall in (t - 60, t]."""
    tb = rec.onset_times + offset
    idx = np.flatnonzero((tb > t_eval - window_s) & (tb <= t_eval))
    idx = idx[idx >= 1]
    if idx.size < 3:
        return None, None
    k0, k1 = idx[0], idx[-1]
    rr = np.diff(rec.r_times[k0 - 1:k1 + 1])
    pp = np.diff(rec.onset_times[k0 - 1:k1 + 1])
    return S.rmssd_ms(rr), S.rmssd_ms(pp)


def score(rec, out):
    beats = np.array([[b[0], b[1], 1.0 if b[2] else 0.0] for b in out["beats"]]) if out["beats"] else np.zeros((0, 3))
    res = {"n_beats": int(beats.shape[0]), "flagged": int(beats[:, 2].sum()) if beats.size else 0}
    lo, hi = 12.0, rec.truth["duration_s"] - 3.0
    on = rec.onset_times[(rec.onset_times > lo) & (rec.onset_times < hi)]
    res["n_true"] = int(on.size)
    if beats.shape[0] < 10 or not on.size:
        res.update({"offset": None, "sigma_t_ms": None, "missed": int(on.size), "extra": int(beats.shape[0])})
        offset = 0.17
    else:
        td = beats[:, 0]
        j = np.clip(np.searchsorted(rec.onset_times, td), 1, rec.onset_times.size - 1)
        near = np.where(np.abs(td - rec.onset_times[j - 1]) < np.abs(td - rec.onset_times[j]), rec.onset_times[j - 1], rec.onset_times[j])
        raw = td - near
        # the constant from foot to the timed point: a multiple of nothing, so take the median
        # of the offsets folded into one beat
        offset = float(np.median(raw[(raw > -0.2) & (raw < 0.6)])) if np.any((raw > -0.2) & (raw < 0.6)) else 0.17
        tdo = td - offset
        j = np.clip(np.searchsorted(rec.onset_times, tdo), 1, rec.onset_times.size - 1)
        near = np.where(np.abs(tdo - rec.onset_times[j - 1]) < np.abs(tdo - rec.onset_times[j]), rec.onset_times[j - 1], rec.onset_times[j])
        err = tdo - near
        ok = np.abs(err) < MATCH_S
        sel = ok & (td > lo) & (td < hi)
        res["offset"] = offset
        res["sigma_t_ms"] = float(1000.0 * np.std(err[sel])) if sel.sum() > 5 else None
        res["sigma_t_robust_ms"] = float(1000.0 * 1.4826 * np.median(np.abs(err[sel] - np.median(err[sel])))) if sel.sum() > 5 else None
        res["extra"] = int(((~ok) & (td > lo) & (td < hi)).sum())
        tdo_s = np.sort(tdo)
        jj = np.clip(np.searchsorted(tdo_s, on), 1, tdo_s.size - 1)
        dmin = np.minimum(np.abs(on - tdo_s[jj - 1]), np.abs(on - tdo_s[jj]))
        res["missed"] = int((dmin >= MATCH_S).sum())
    rt = np.array([r[0] for r in out["rmssd"]])
    wins = []
    for te in EVAL_T:
        if te > rec.truth["duration_s"] - 1.0 or not rt.size:
            continue
        k = int(np.searchsorted(rt, te, side="right")) - 1
        if k < 0:
            continue
        _, v, why = out["rmssd"][k]
        qk = int(np.searchsorted([q[0] for q in out["quality"]], te, side="right")) - 1
        q = out["quality"][qk][1] if qk >= 0 else None
        th, tp = window_truth(rec, rt[k], offset)
        wins.append({"t": te, "est": v, "why": why, "true_heart": th, "true_pulse": tp, "quality": q})
    res["windows"] = wins
    return res


def planted_flagged(rec, tol=0.2, n_med=11, span_s=30.0):
    """Share of the planted heartbeat intervals that the engine's beat cleaning rule
    (hb_heart::beats::BeatSeries::push, clean_tolerance 0.2 against the median of up to 11 preceding
    intervals within 30 s) would flag on the TRUE series: a limit of the cleaning rule, not of the
    pulse detector, and shared with the chest strap."""
    t = rec.r_times
    rr = np.diff(t) * 1000.0
    flagged = 0
    for k in range(rr.size):
        prev = [rr[j] for j in range(k - 1, max(-1, k - 1 - n_med), -1) if t[j + 1] >= t[k + 1] - span_s]
        if len(prev) >= 3:
            med = float(np.median(prev))
            flagged += abs(rr[k] - med) > tol * med
    return flagged / max(rr.size, 1)


def job(args):
    tag, seed, level, cond, modes = args[:5]
    params = args[5] if len(args) > 5 else {}
    rec = S.make_ppg(seed, level, cond)
    os.makedirs(TMP, exist_ok=True)
    base = os.path.join(TMP, f"{tag}_{cond.name}_{level}_{seed}")
    rec.data.tofile(base + ".f32")
    rec.imu.tofile(base + ".motion.f32")
    with open(base + ".json", "w") as f:
        json.dump({"rate_hz": S.FS, "n_ch": 3, "params": params}, f)
    out = {}
    raw = {}
    for m in modes:
        raw[m] = run_mode(base, m)
        out[m] = score(rec, raw[m])
    if "engine" in raw and "peak" in raw:
        a = [(b[0], b[1], b[2]) for b in raw["engine"]["beats"]]
        b = [(b[0], b[1], b[2]) for b in raw["peak"]["beats"]]
        out["_peak_equals_engine"] = a == b
    for ext in (".f32", ".motion.f32", ".json"):
        os.remove(base + ext)
    return {"seed": seed, "level": level, "cond": cond.name, "noise": cond.noise, "params": params,
            "inband_sensor": rec.truth.get("inband_sensor"), "inband_wander": rec.truth.get("inband_wander"),
            "true_rmssd_heart": S.rmssd_ms(np.diff(rec.r_times)), "planted_flagged": planted_flagged(rec), "modes": out}


def run(tag, jobs, procs=int(os.environ.get("LAB_PROCS", "3"))):
    with Pool(procs) as pool:
        res = pool.map(job, jobs, chunksize=1)
    os.makedirs(DATA, exist_ok=True)
    path = os.path.join(DATA, f"headset_rmssd_{tag}.json")
    with gzip.open(path + ".gz", "wt") as f:
        json.dump(res, f)
    print("wrote", path, len(res), "recordings")
    return res


def load(tag):
    """Saved results: lab/results/data/headset_rmssd_<tag>.json.gz (or an uncompressed .json)."""
    path = os.path.join(DATA, f"headset_rmssd_{tag}.json")
    if os.path.exists(path + ".gz"):
        with gzip.open(path + ".gz", "rt") as f:
            return json.load(f)
    with open(path) as f:
        return json.load(f)


# ------------------------------------------------------------------ summaries


def summarize(rows, mode, truth="true_heart"):
    """One line of the table: every 60 s window of every recording in `rows` for one mode."""
    errs, n_win, n_rep = [], 0, 0
    sig, rob, missed, extra, n_true, flagged, n_beats = [], [], 0, 0, 0, 0, 0
    for r in rows:
        m = r["modes"][mode]
        if m.get("sigma_t_ms") is not None:
            sig.append(m["sigma_t_ms"])
            rob.append(m["sigma_t_robust_ms"])
        missed += m["missed"]
        extra += m["extra"]
        n_true += m["n_true"]
        flagged += m["flagged"]
        n_beats += m["n_beats"]
        for w in m["windows"]:
            n_win += 1
            if w["est"] is not None and w[truth] is not None:
                n_rep += 1
                errs.append(w["est"] - w[truth])
    e = np.array(errs)
    return {
        "windows": n_win, "reported": n_rep / n_win if n_win else float("nan"),
        "bias": float(e.mean()) if e.size else float("nan"),
        "rms": float(np.sqrt(np.mean(e * e))) if e.size else float("nan"),
        "p95": float(np.percentile(np.abs(e), 95)) if e.size else float("nan"),
        "within5": float(np.mean(np.abs(e) <= 5.0)) if e.size else float("nan"),
        "sigma_t": float(np.sqrt(np.mean(np.square(sig)))) if sig else float("nan"),
        "sigma_t_robust": float(np.median(rob)) if rob else float("nan"),
        "missed_per_1000": 1000.0 * missed / max(n_true, 1), "extra_per_1000": 1000.0 * extra / max(n_true, 1),
        "flagged_frac": flagged / max(n_beats, 1),
    }


def fmt(x, d=1):
    return "n/a" if x != x else f"{x:.{d}f}"


MAIN_CONDS = ("ideal", "clean", "still", "still_noisy", "still_rw", "moving", "clean_rounded", "still_rounded",
              "still_noisy_rounded", "moving_rounded")


def table_main(res, modes, truth="true_heart", conds=MAIN_CONDS):
    lines = []
    for cond in conds:
        lines.append(f"\n**{cond}** (error = reported - true {truth.split('_')[1]} RMSSD, ms; 60 s windows)\n")
        lines.append("| Timing | " + " | ".join(f"true {lv}: bias / rms / p95 / within 5 ms" for lv in RMSSD_LEVELS) + " | beat time SD ms: all / robust | missed, extra per 1000 | reported |")
        lines.append("|---|" + "---|" * (len(RMSSD_LEVELS) + 3))
        for m in modes:
            cells = []
            allrows = [r for r in res if r["cond"] == cond]
            for lv in RMSSD_LEVELS:
                s = summarize([r for r in allrows if r["level"] == lv], m, truth)
                cells.append(f"{s['bias']:+.1f} / {fmt(s['rms'])} / {fmt(s['p95'])} / {100 * s['within5']:.0f}%")
            s = summarize(allrows, m, truth)
            lines.append(f"| {m} | " + " | ".join(cells) + f" | {fmt(s['sigma_t'], 1)} / {fmt(s['sigma_t_robust'], 1)} | {fmt(s['missed_per_1000'])}, {fmt(s['extra_per_1000'])} | {100 * s['reported']:.0f}% |")
    return "\n".join(lines)


def cmd_main(n_seeds=16):
    jobs = []
    k = 0
    for cond in MAIN_CONDS:
        for lv in RMSSD_LEVELS:
            for i in range(n_seeds):
                jobs.append(("main", SEED_BASE + k, lv, S.CONDITIONS[cond], MODES))
                k += 1
    res = run("main", jobs)
    bad = [r for r in res if not r["modes"].get("_peak_equals_engine", True)]
    print("peak == engine on", len(res) - len(bad), "of", len(res), "recordings")
    print(table_main(res, MODES))


SWEEP_NOISE = (0.0, 0.01, 0.02, 0.03, 0.05, 0.08, 0.12, 0.16, 0.20)
SWEEP_MODES = ["engine", "half", "slope", "foot"]


def cmd_sweep(n_seeds=10):
    """Sensor noise (white, plus half as much 1/f noise) on top of the 'clean' condition's wander and
    shape variation, no movement and no transit time variation: the detector's own error as a
    function of the noise in its band, for both pulse shapes."""
    jobs = []
    k = 0
    for shape in ("notched", "rounded"):
        for nz in SWEEP_NOISE:
            cond = replace(S.CONDITIONS["clean"], name=f"sweep_{shape}_{nz:g}", noise=nz, pink=nz / 2, shape=shape)
            for lv in RMSSD_LEVELS:
                for i in range(n_seeds):
                    jobs.append(("sweep", SEED_BASE + 500_000 + k, lv, cond, SWEEP_MODES))
                    k += 1
    res = run("sweep", jobs)
    print(table_sweep(res))


def table_sweep(res, modes=None, truth="true_pulse"):
    modes = modes or SWEEP_MODES
    lines = []
    for shape in ("notched", "rounded"):
      for m in modes:
        lines.append(f"\n**{m}, {shape} pulse** (bias / rms of reported - true pulse RMSSD, ms)\n")
        lines.append("| Sensor noise (white SD, % of pulse) | in-band noise, % of pulse height | " + " | ".join(f"true {lv}" for lv in RMSSD_LEVELS) + " | beat time SD ms | reported |")
        lines.append("|---|---|" + "---|" * (len(RMSSD_LEVELS) + 2))
        for nz in SWEEP_NOISE:
            rows = [r for r in res if abs(r["noise"] - nz) < 1e-9 and r["cond"].startswith(f"sweep_{shape}_")]
            if not rows:
                continue
            cells = []
            for lv in RMSSD_LEVELS:
                s = summarize([r for r in rows if r["level"] == lv], m, truth)
                cells.append(f"{s['bias']:+.1f} / {fmt(s['rms'])}")
            s = summarize(rows, m, truth)
            ib = np.median([r["inband_sensor"] for r in rows if r.get("inband_sensor") is not None] or [float("nan")])
            lines.append(f"| {100 * nz:g} | {100 * ib:.1f} | " + " | ".join(cells) + f" | {fmt(s['sigma_t'], 2)} | {100 * s['reported']:.0f}% |")
    return "\n".join(lines)


# Channel-quality settings tried against the dropout of high-variability pulses (the pulse
# quality is periodicity x regularity, and a fast-changing rate lowers both).
GATES = {
    "default": {},
    "regtol25": {"ppg_regularity_tol": 0.25},
    "minq35": {"ppg_min_quality": 0.35},
    "regtol25_minq35": {"ppg_regularity_tol": 0.25, "ppg_min_quality": 0.35},
}
GATE_CONDS = ("clean", "still", "still_noisy", "moving", "still_rounded")
NULL_CONDS = ("no_pulse", "no_pulse_still", "no_pulse_noisy")


def _null_conds():
    S.CONDITIONS.setdefault("no_pulse_still", replace(S.CONDITIONS["no_pulse"], name="no_pulse_still", small_moves_per_min=0.0, big_moves_per_min=0.0))
    S.CONDITIONS.setdefault("no_pulse_noisy", replace(S.CONDITIONS["no_pulse"], name="no_pulse_noisy", noise=0.2, pink=0.2, small_moves_per_min=6.0))
    return [S.CONDITIONS[c] for c in NULL_CONDS]


def cmd_null(n_seeds=20):
    """'Nothing there': noise, wander and movement with no pulse, for every gate setting."""
    jobs = []
    for gname, gp in GATES.items():
        for ci, cond in enumerate(_null_conds()):
            for i in range(n_seeds):
                jobs.append((f"null_{gname}", SEED_BASE + 900_000 + 100 * ci + i, 30, cond, ["engine", "half"], gp))
    res = run("null", jobs)
    print(table_null(res))


def table_null(res):
    lines = ["| Gate setting | Signal | Timing | recordings | 60 s windows | windows with an RMSSD reported | beats emitted per minute |", "|---|---|---|---|---|---|---|"]
    for gname, gp in GATES.items():
        for cn in NULL_CONDS:
            rows = [r for r in res if r["cond"] == cn and r.get("params", {}) == gp]
            if not rows:
                continue
            for m in ("engine", "half"):
                nw = sum(len(r["modes"][m]["windows"]) for r in rows)
                rep = sum(1 for r in rows for w in r["modes"][m]["windows"] if w["est"] is not None)
                nb = sum(r["modes"][m]["n_beats"] for r in rows)
                lines.append(f"| {gname} | {cn} | {m} | {len(rows)} | {nw} | {rep} | {nb / (len(rows) * 5.0):.2f} |")
    return "\n".join(lines)


def cmd_gate(n_seeds=10):
    """The same recordings under each gate setting: how often an RMSSD is reported, and its error."""
    jobs = []
    k = 0
    for cond in GATE_CONDS:
        for lv in RMSSD_LEVELS:
            for i in range(n_seeds):
                for gname, gp in GATES.items():
                    jobs.append((f"gate_{gname}", SEED_BASE + 300_000 + k, lv, S.CONDITIONS[cond], ["engine", "half"], gp))
                k += 1
    res = run("gate", jobs)
    print(table_gate(res))


def table_gate(res):
    lines = ["| Gate setting | Timing | " + " | ".join(f"true {lv}: reported / rms / p95" for lv in RMSSD_LEVELS) + " | missed beats per 1000 | planted intervals the cleaning rule flags |",
             "|---|---|" + "---|" * (len(RMSSD_LEVELS) + 2)]
    for gname, gp in GATES.items():
        rows = [r for r in res if r.get("params", {}) == gp]
        for m in ("engine", "half"):
            cells = []
            for lv in RMSSD_LEVELS:
                sm = summarize([r for r in rows if r["level"] == lv], m)
                cells.append(f"{100 * sm['reported']:.0f}% / {fmt(sm['rms'])} / {fmt(sm['p95'])}")
            sm = summarize(rows, m)
            pf = np.mean([r["planted_flagged"] for r in rows if r["level"] == 80])
            lines.append(f"| {gname} | {m} | " + " | ".join(cells) + f" | {fmt(sm['missed_per_1000'])} | {100 * pf:.1f}% at true 80 |")
    return "\n".join(lines)


def cmd_quality(n_seeds=10):
    """Does `ppg_quality` tell a trustworthy RMSSD from a bad one? Noise swept widely, all else 'typical'."""
    jobs = []
    k = 0
    for nz in (0.02, 0.05, 0.08, 0.12, 0.16, 0.20, 0.25, 0.30, 0.40, 0.50):
        cond = replace(S.CONDITIONS["still"], name=f"q{nz:g}", noise=nz)
        for lv in RMSSD_LEVELS:
            for i in range(n_seeds):
                jobs.append(("quality", SEED_BASE + 700_000 + k, lv, cond, ["engine"]))
                k += 1
    res = run("quality", jobs)
    print(table_quality(res))


def table_quality(res, modes=("engine",)):
    edges = [0.0, 0.45, 0.55, 0.65, 0.75, 0.85, 1.01]
    lines = []
    for m in modes:
        lines.append(f"\n**{m}** (error against true heart RMSSD, ms, by the frame's pulse quality at the time)\n")
        lines.append("| ppg_quality | windows reported | bias | rms | p95 | within 5 ms |")
        lines.append("|---|---|---|---|---|---|")
        for a, b in zip(edges[:-1], edges[1:]):
            e = np.array([w["est"] - w["true_heart"] for r in res for w in r["modes"][m]["windows"]
                          if w["est"] is not None and w["true_heart"] is not None and w["quality"] is not None and a <= w["quality"] < b])
            if e.size:
                lines.append(f"| {a:.2f} to {min(b, 1.0):.2f} | {e.size} | {e.mean():+.1f} | {np.sqrt(np.mean(e * e)):.1f} | {np.percentile(np.abs(e), 95):.1f} | {100 * np.mean(np.abs(e) <= 5):.0f}% |")
            else:
                lines.append(f"| {a:.2f} to {min(b, 1.0):.2f} | 0 | | | | |")
    return "\n".join(lines)


def cmd_tables():
    res = load("main")
    print("## main, against true heart RMSSD")
    print(table_main(res, MODES, "true_heart"))
    print("\n## main, against true pulse RMSSD")
    print(table_main(res, MODES, "true_pulse"))
    for tag, fn in (("sweep", table_sweep), ("null", table_null), ("gate", table_gate), ("quality", table_quality)):
        try:
            print(f"\n## {tag}")
            print(fn(load(tag)))
        except FileNotFoundError:
            print("(not run)")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "main"
    {"main": cmd_main, "sweep": cmd_sweep, "null": cmd_null, "gate": cmd_gate, "quality": cmd_quality, "tables": cmd_tables}[cmd]()
