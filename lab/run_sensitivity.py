"""Sensitivity and broad rhythms through the native engine (team review 1 Dec 2026, fix P1-12; signal
architect review sections D1, D2 and E "peak test split").

    lab/native/build.sh                               # once
    python3 lab/run_sensitivity.py sens               # confirmation of planted rhythms
    python3 lab/run_sensitivity.py false              # false peaks on background shapes
    python3 lab/run_sensitivity.py tables             # Markdown tables from the saved results

Signals come from the battery's generators (lab/hb_lab/generators.py: 1/f background with a shared
component, rhythms that wax, wane and drift). Every recording is written as a fixture and run through
the engine itself (`eeg-run`, the copy of crates/hb-engine built by lab/native/build.sh), once per
variant. Variants differ only in engine parameters:

  current         the engine as it is: peak test at all 7 sites (alpha_peak / 7 each), peak located
                  on the smoothed excess (peak_smooth_hz 0.4, peak_smooth_rel 0.06)
  no_smooth       peak_smooth_hz 0, peak_smooth_rel 0: the location design before the second fake test
  two_comp        peak_test_sites "composites": test at the temporal and frontal composites only
                  (alpha_peak / 2 each); smoothing as in `current`
  two_comp_no_smooth   both changes
  two_comp_keff   two_comp with composite_dof "measured" (a composite's degrees of freedom from the
                  measured rank correlation of its members' flattened spectra)
  all_keff        the current 7-site test with composite_dof "measured"
  all_keff_m20, all_keff_m40   all_keff with composite_rho_margin 0.2, 0.4
(`peak_test_sites`, `composite_dof` and `composite_rho_margin` exist only in the lab copy:
lab/native/patches/peak_test.patch.)

Commands: sens, sens_extra (the *_keff variants), false N, false_extra N, margin, tables.
LAB_PROCS sets the number of worker processes. Report: lab/results/2026-12-01-headset-rmssd-and-sensitivity.md.

Widths are the standard deviation of the rhythm's Gaussian spectral shape, as everywhere in the spec
(full width at half height = 2.355 x that). SNR is peak density over background density at the centre.
"""
from __future__ import annotations

import gzip
import json
import os
import subprocess
import sys
from multiprocessing import Pool

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from hb_lab import generators as G  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
TARGET = os.environ.get("CARGO_TARGET_DIR", os.path.join(HERE, "native", "target"))
EEG_RUN = os.path.join(TARGET, "release", "eeg-run")
TMP = os.path.join(HERE, "out", "sens_tmp")
DATA = os.path.join(HERE, "results", "data")
SEED_BASE = 9_300_000

VARIANTS = {
    "current": {},
    "no_smooth": {"peak_smooth_hz": 0.0, "peak_smooth_rel": 0.0},
    "two_comp": {"peak_test_sites": "composites"},
    "two_comp_no_smooth": {"peak_test_sites": "composites", "peak_smooth_hz": 0.0, "peak_smooth_rel": 0.0},
    "two_comp_keff": {"peak_test_sites": "composites", "composite_dof": "measured"},
    "all_keff": {"composite_dof": "measured"},
    "all_keff_m20": {"composite_dof": "measured", "composite_rho_margin": 0.2},
    "all_keff_m40": {"composite_dof": "measured", "composite_rho_margin": 0.4},
}
COMMON = {"depth_enabled": False}
NOMINAL = (5.3, 10.0, 19.0)
BANDS = ("theta 5.3", "alpha 10", "beta 19")
TOPOLOGY = {"all": (1, 1, 1, 1), "temporal": (1, 0, 0, 1), "tp9": (1, 0, 0, 0)}
T_FROM = 30.0


def run_engine(base, data, seed, params):
    """data: (4, n) microvolts. Returns the parsed eeg-run summary."""
    data.T.astype("<f4").tofile(base + ".f32")
    with open(base + ".json", "w") as f:
        json.dump({"channels": list(G.CHANNELS), "rate_hz": G.FS, "seed": int(seed), "params": {**COMMON, **params}}, f)
    out = json.loads(subprocess.run([EEG_RUN, base], capture_output=True, check=True).stdout)
    os.remove(base + ".f32")
    os.remove(base + ".json")
    return out


# ------------------------------------------------------------------ sensitivity


def make_sens(seed, snr, bw, topo, duration=120.0):
    rng, n, chi, sd, data, scale = G._new(seed, duration)
    freqs = [f * float(rng.uniform(0.96, 1.04)) for f in NOMINAL]
    gains = [TOPOLOGY[topo]] * 3
    infos = G._add_rhythms(rng, n, data, chi, scale, freqs, [snr] * 3, widths=[bw] * 3, gains=gains)
    truth = [{"f0": i["f0"], "bw": i["bw"], "mean": float(np.mean(i["traj"]))} for i in infos]
    return data, truth


def sens_job(args):
    seed, snr, bw, topo = args[:4]
    variants = args[4] if len(args) > 4 else tuple(VARIANTS)
    data, truth = make_sens(seed, snr, bw, topo)
    os.makedirs(TMP, exist_ok=True)
    res = {"seed": seed, "snr": snr, "bw": bw, "topo": topo, "variants": {}}
    for vn in variants:
        vp = VARIANTS[vn]
        out = run_engine(os.path.join(TMP, f"s_{seed}_{vn}"), data, seed, vp)
        frames = [f for f in out["frames"] if f["t"] >= T_FROM]
        per = []
        for tr in truth:
            tol = max(0.6, 0.05 * tr["f0"], tr["bw"])
            n_conf = n_dup = 0
            errs, ses, widths, heights, werr, wse = [], [], [], [], [], []
            for f in frames:
                m = [t for t in f["tracks"] if t["state"] != "fading" and t["freq_integrated"]["v"] is not None
                     and abs(t["freq_integrated"]["v"] - tr["f0"]) <= tol]
                if not m:
                    continue
                n_conf += 1
                n_dup += len(m) > 1
                t = min(m, key=lambda t: abs(t["freq_integrated"]["v"] - tr["f0"]))
                errs.append(t["freq_integrated"]["v"] - tr["mean"])
                ses.append(t["freq_integrated"]["se"])
                if t["freq"]["v"] is not None:
                    werr.append(t["freq"]["v"] - tr["mean"])
                    wse.append(t["freq"]["se"])
                if t["width_hz"]["v"] is not None:
                    widths.append(t["width_hz"]["v"])
                if t["height_db"]["v"] is not None:
                    heights.append(t["height_db"]["v"])
            per.append({"f0": tr["f0"], "frames": len(frames), "confirmed": n_conf, "dup": n_dup,
                        "err": [round(e, 4) for e in errs[::4]], "se": [round(e, 4) if e is not None else None for e in ses[::4]],
                        "werr": [round(e, 4) for e in werr[::4]], "wse": [round(e, 4) if e is not None else None for e in wse[::4]],
                        "width_med": float(np.median(widths)) if widths else None,
                        "height_med": float(np.median(heights)) if heights else None})
        # tracks that belong to no planted rhythm
        stray = 0
        for f in frames:
            for t in f["tracks"]:
                v = t["freq_integrated"]["v"]
                if t["state"] != "fading" and v is not None and all(abs(v - tr["f0"]) > max(0.6, 0.05 * tr["f0"], tr["bw"]) + 0.5 for tr in truth):
                    stray += 1
                    break
        badfit = sum(1 for f in frames for w in f["why"] if w == "bad_fit") / max(1, sum(len(f["why"]) for f in frames))
        res["variants"][vn] = {"per": per, "stray_frames": stray, "frames": len(frames), "bad_fit": badfit}
    return res


def sens_jobs(n_seeds=8):
    jobs = []
    k = 0
    for topo in ("all", "temporal", "tp9"):
        for bw in (0.5, 1.0, 1.5):
            for snr in (6, 8, 10):
                for i in range(n_seeds):
                    jobs.append((SEED_BASE + k, snr, bw, topo))
                    k += 1
    return jobs


# ------------------------------------------------------------------ false peaks


def _shape(name):
    if name == "knee5":
        return lambda f: 1.0 / (1.0 + (np.maximum(f, 0.5) / 5.0) ** 3)
    if name == "knee15":
        return lambda f: 1.0 / (1.0 + (np.maximum(f, 0.5) / 15.0) ** 3)
    if name == "floor":
        return lambda f: np.maximum(f, 0.5) ** -2.0 + 0.005
    if name == "lowpass30":
        return lambda f: np.maximum(f, 0.5) ** -1.5 / (1.0 + (f / 30.0) ** 4)
    if name == "highpass4":
        return lambda f: np.maximum(f, 0.5) ** -1.5 * ((np.maximum(f, 1e-6) / 4.0) ** 4 / (1.0 + (np.maximum(f, 1e-6) / 4.0) ** 4))
    raise ValueError(name)


FALSE_SHAPES = ("powerlaw", "powerlaw_shared90", "white", "knee5", "knee15", "floor", "lowpass30", "highpass4")
FALSE_VARIANTS = ("current", "two_comp")


def make_background(seed, shape, duration):
    """Background only. `powerlaw` is the battery's own (1/f^chi, chi 1 to 2, 30% shared between
    channels); `powerlaw_shared90` the same with 90% shared (a reference-dominated headset);
    the others are the shapes of crates/hb-engine/tests/common/mod.rs `bg_shape`, 30% shared."""
    rng = np.random.default_rng(seed)
    n = int(duration * G.FS)
    sd = rng.uniform(10, 20)
    if shape in ("powerlaw", "powerlaw_shared90"):
        data, _ = G.background(rng, n, rng.uniform(1.0, 2.0), sd, common=0.9 if shape.endswith("90") else 0.3)
        return data
    if shape == "white":
        return G.white(rng, n, sd)
    fn = _shape(shape)
    shared = G._shaped_noise(rng, n, fn)
    data = np.empty((4, n))
    for c in range(4):
        data[c] = np.sqrt(0.7) * G._shaped_noise(rng, n, fn) + np.sqrt(0.3) * shared
    return data * (sd / data.std(axis=1, keepdims=True))


def false_job(args):
    seed, shape, duration = args[:3]
    variants = args[3] if len(args) > 3 else FALSE_VARIANTS
    data = make_background(seed, shape, duration)
    os.makedirs(TMP, exist_ok=True)
    res = {"seed": seed, "shape": shape, "duration": duration, "variants": {}}
    for vn in variants:
        out = run_engine(os.path.join(TMP, f"f_{shape}_{seed}_{vn}"), data, seed, VARIANTS[vn])
        d = out["diag"]
        frames = out["frames"]
        with_track = sum(1 for f in frames if any(t["state"] != "fading" for t in f["tracks"]))
        ids = {t["id"] for f in frames for t in f["tracks"]}
        null_sites = sum(1 for f in frames for w in f["why"] if w != "ok") / max(1, sum(len(f["why"]) for f in frames))
        states = sum(1 for f in frames if any(isinstance(v, dict) and v.get("active") for v in f["states"].values()))
        res["variants"][vn] = {"windows": d["windows_analysed"], "windows_pass": d["windows_with_passing_peak"],
                               "site_windows": d["site_windows"], "site_pass": d["site_windows_with_passing_peak"],
                               "frames": len(frames), "frames_with_track": with_track, "tracks": len(ids),
                               "null_sites": null_sites, "state_frames": states}
    return res


def false_jobs(n_rec=10, duration=600.0, variants=None):
    """Seeds depend on the shape and the recording number only, so runs of different lengths
    and variant sets share their first recordings."""
    jobs = []
    for s_i, shape in enumerate(FALSE_SHAPES):
        for i in range(n_rec):
            j = (SEED_BASE + 500_000 + 1000 * s_i + i, shape, duration)
            jobs.append(j if variants is None else j + (variants,))
    return jobs


EXTRA = ("two_comp_keff", "all_keff")
MARGIN = ("all_keff_m20", "all_keff_m40")
MARGIN_SHAPES = ("powerlaw", "knee5", "lowpass30", "highpass4")


def merged(tag, extras=("_keff", "_margin")):
    """Results of `tag` with the variants of `tag`_keff and `tag`_margin (same recordings, extra
    variants) merged in. Recordings missing from `tag`_keff are dropped; `tag`_margin covers a
    subset and is merged where present."""
    res = load(tag)
    for ext in extras:
        try:
            extra = {r["seed"]: r for r in load(tag + ext)}
        except FileNotFoundError:
            continue
        out = []
        for r in res:
            if r["seed"] in extra:
                r = {**r, "variants": {**r["variants"], **extra[r["seed"]]["variants"]}}
                out.append(r)
            elif ext != "_keff" and ext == "_margin":
                out.append(r)
        res = out
    return res


# ------------------------------------------------------------------ running and tables


def run(tag, fn, jobs, procs=int(os.environ.get("LAB_PROCS", "3"))):
    with Pool(procs) as pool:
        res = pool.map(fn, jobs, chunksize=1)
    os.makedirs(DATA, exist_ok=True)
    path = os.path.join(DATA, f"sensitivity_{tag}.json")
    with gzip.open(path + ".gz", "wt") as f:
        json.dump(res, f)
    print("wrote", path, len(res), "recordings")
    return res


def load(tag):
    """Saved results: lab/results/data/sensitivity_<tag>.json.gz (or an uncompressed .json)."""
    path = os.path.join(DATA, f"sensitivity_{tag}.json")
    if os.path.exists(path + ".gz"):
        with gzip.open(path + ".gz", "rt") as f:
            return json.load(f)
    with open(path) as f:
        return json.load(f)


def table_sens(res, topo, variants=tuple(VARIANTS)):
    lines = [f"\n**Rhythm on: {topo}.** Share of frames (after {T_FROM:.0f} s) with a live track on the planted rhythm: theta 5.3 / alpha 10 / beta 19 Hz, then the mean.\n",
             "| Width (SD) | SNR | " + " | ".join(variants) + " |", "|---|---|" + "---|" * len(variants)]
    for bw in (0.5, 1.0, 1.5):
        for snr in (6, 8, 10):
            rows = [r for r in res if r["topo"] == topo and r["bw"] == bw and r["snr"] == snr]
            cells = []
            for v in variants:
                fr = [sum(r["variants"][v]["per"][k]["confirmed"] for r in rows) / max(1, sum(r["variants"][v]["per"][k]["frames"] for r in rows)) for k in range(3)]
                cells.append(" / ".join(f"{100 * x:.0f}" for x in fr) + f" ; **{100 * np.mean(fr):.0f}%**")
            lines.append(f"| {bw:g} Hz | {snr} dB | " + " | ".join(cells) + " |")
    return "\n".join(lines)


def table_location(res, variants=tuple(VARIANTS), topo="all"):
    lines = ["\n**Location of confirmed rhythms** (rhythm on all channels; pooled over 6, 8, 10 dB and the three rhythms). "
             "Integrated frequency: rms error against the planted mean frequency, median reported standard error, rms of error / reported error (1 is calibrated); "
             "the same for the window frequency; median reported width over the true full width at half height; share of confirmed frames with two tracks on one rhythm; "
             "share of frames with a track that is on no planted rhythm.\n",
             "| Width (SD) | Variant | integrated: rms err Hz / reported / z rms | window: rms err Hz / reported / z rms | width read / true | two tracks | stray track |",
             "|---|---|---|---|---|---|---|"]
    for bw in (0.5, 1.0, 1.5):
        for v in variants:
            rows = [r for r in res if r["topo"] == topo and r["bw"] == bw]
            e, s, we, ws, wr, dup, conf, stray, frames = [], [], [], [], [], 0, 0, 0, 0
            for r in rows:
                vv = r["variants"][v]
                stray += vv["stray_frames"]
                frames += vv["frames"]
                for p in vv["per"]:
                    for a, b in zip(p["err"], p["se"]):
                        if b:
                            e.append(a)
                            s.append(b)
                    for a, b in zip(p["werr"], p["wse"]):
                        if b:
                            we.append(a)
                            ws.append(b)
                    if p["width_med"] is not None:
                        wr.append(p["width_med"] / (2.3548 * bw))
                    dup += p["dup"]
                    conf += p["confirmed"]
            e, s, we, ws = map(np.array, (e, s, we, ws))
            if e.size < 5:
                lines.append(f"| {bw:g} Hz | {v} | too few | | | | |")
                continue
            lines.append(f"| {bw:g} Hz | {v} | {np.sqrt(np.mean(e * e)):.3f} / {np.median(s):.3f} / {np.sqrt(np.mean((e / s) ** 2)):.2f} | "
                         f"{np.sqrt(np.mean(we * we)):.3f} / {np.median(ws):.3f} / {np.sqrt(np.mean((we / ws) ** 2)):.2f} | "
                         f"{np.median(wr):.2f} | {100 * dup / max(conf, 1):.1f}% | {100 * stray / max(frames, 1):.1f}% |")
    return "\n".join(lines)


def table_false(res, variants=FALSE_VARIANTS):
    lines = ["| Background | Variant | hours | windows with a passing peak (any tested site) | per tested site | frames with a track | tracks born | sites null |",
             "|---|---|---|---|---|---|---|---|"]
    for shape in FALSE_SHAPES:
        rows = [r for r in res if r["shape"] == shape]
        if not rows:
            continue
        for v in variants:
            if not all(v in r["variants"] for r in rows):
                continue
            w = sum(r["variants"][v]["windows"] for r in rows)
            wp = sum(r["variants"][v]["windows_pass"] for r in rows)
            sw = sum(r["variants"][v]["site_windows"] for r in rows)
            sp = sum(r["variants"][v]["site_pass"] for r in rows)
            fr = sum(r["variants"][v]["frames"] for r in rows)
            ft = sum(r["variants"][v]["frames_with_track"] for r in rows)
            tk = sum(r["variants"][v]["tracks"] for r in rows)
            nul = np.mean([r["variants"][v]["null_sites"] for r in rows])
            n_tested = 2 if v.startswith("two_comp") else 7
            hours = sum(r["duration"] for r in rows) / 3600.0
            lines.append(f"| {shape} | {v} | {hours:.2f} | {wp}/{w} = {100 * wp / max(w, 1):.2f}% | {100 * sp / max(sw * n_tested / 7, 1):.2f}% | {ft}/{fr} = {100 * ft / max(fr, 1):.2f}% | {tk} | {100 * nul:.1f}% |")
    return "\n".join(lines)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "tables"
    if cmd == "sens_extra":
        run("sens_keff", sens_job, [j + (EXTRA,) for j in sens_jobs()])
        sys.exit(0)
    if cmd == "false_extra":
        run("false_keff", false_job, false_jobs(int(sys.argv[2]) if len(sys.argv) > 2 else 10, variants=EXTRA))
        sys.exit(0)
    if cmd == "margin":
        run("sens_margin", sens_job, [j + (MARGIN,) for j in sens_jobs()])
        run("false_margin", false_job, [j for j in false_jobs(10, variants=MARGIN) if j[1] in MARGIN_SHAPES])
        sys.exit(0)
    if cmd == "sens":
        r = run("sens", sens_job, sens_jobs())
    elif cmd == "false":
        n_rec = int(sys.argv[2]) if len(sys.argv) > 2 else 10
        r = run("false", false_job, false_jobs(n_rec))
    if cmd in ("sens", "tables"):
        r = merged("sens")
        for topo in TOPOLOGY:
            print(table_sens(r, topo, tuple(v for v in VARIANTS if v in r[0]["variants"])))
        print(table_location(r, tuple(v for v in VARIANTS if v in r[0]["variants"])))
    if cmd in ("false", "tables"):
        try:
            fr = merged("false")
            print(f"({len(fr)} recordings with every variant)")
            print(table_false(fr, FALSE_VARIANTS + EXTRA))
        except FileNotFoundError:
            print("(false not run)")
