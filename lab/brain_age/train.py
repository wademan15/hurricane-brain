"""Train and test the brain age model, and write the app's copy of it.

  python fetch.py dortmund CACHE; python fetch.py toulouse CACHE; python fetch.py heroic CACHE
  python train.py CACHE

Needs numpy, scipy, scikit-learn, pandas. Deterministic: the same recordings give the same model.
Results and what they mean: docs/research/brain-age.md. The app's reader: app/src/brain-age/core.ts.

The reading, step by step (core.ts does exactly this):
  1. 4 s windows every 2 s, straight line removed. A window in which any sensor swings more than
     250 uV is left out.
  2. Hann window, cross-spectrum of the four sensors, averaged over the clean windows.
  3. Its real part averaged in 19 bands from 1 to 40 Hz, without the headset's own electronic lines.
  4. For each band, the matrix logarithm of W C W (W whitens the average training person).
  5. A weighted sum of those numbers (ridge regression).
Training also sees copies of each recording with looser contact added, because a dry headband at home
is noisier than a gelled cap in a lab.
"""
import glob
import io
import json
import os
import sys
import zipfile
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import pandas as pd
from scipy.optimize import linprog
from scipy.signal import detrend
from sklearn.linear_model import Ridge

FS, WINDOW, HOP, LIMIT_UV = 256, 1024, 512, 250.0
EDGES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 18, 21, 25, 30, 35, 40]
HEADSET_LINES, LINE_GUARD_HZ = [21.33, 24, 32, 33.33, 34.67, 40], 0.3
RIDGE, COPIES, MIN_CLEAN = 100.0, 6, 0.5
HANN = np.hanning(WINDOW)
FREQ = np.arange(WINDOW // 2 + 1) * FS / WINDOW
GUARD = np.all([np.abs(FREQ - h) > LINE_GUARD_HZ for h in HEADSET_LINES], axis=0)
BANDS = [(FREQ >= a) & (FREQ < b) & GUARD for a, b in zip(EDGES, EDGES[1:])]
CENTRE = np.array([FREQ[b].mean() for b in BANDS])
IU = np.triu_indices(4)
SCALE = np.where(np.eye(4) > 0, 1, 2**0.5)


def spectra(x):
    """Band cross-spectra (bands, 4, 4) over the clean windows, and the share of windows that were clean."""
    x = np.asarray(x, float)
    total, clean, n = np.zeros((len(BANDS), 4, 4)), 0, 0
    for s in range(0, x.shape[1] - WINDOW + 1, HOP):
        n += 1
        w = detrend(x[:, s : s + WINDOW], axis=1)
        if np.ptp(w, axis=1).max() > LIMIT_UV:
            continue
        f = np.fft.rfft(w * HANN, axis=1)
        clean += 1
        for i, b in enumerate(BANDS):
            total[i] += (f[:, b] @ f[:, b].conj().T).real / b.sum()
    return (total * 2 / (FS * (HANN**2).sum()) / clean, clean / n) if clean else (None, 0.0)


def spectra_file(path):
    return spectra(np.load(path))


def spectra_minute(path):
    x = np.load(path)
    return spectra(x[:, 5 * FS : 65 * FS])


def loosen(C, rng):
    """A copy with each sensor's gain a little off, and contact noise on each sensor and on the shared reference."""
    n = len(C)
    g = np.exp(rng.normal(0, 0.15, (n, 4)))
    C = C * g[:, None, :, None] * g[:, None, None, :]

    def noise(shape):
        flat = np.exp(rng.normal(np.log(0.10), 0.8, shape))[..., None]
        slow = np.exp(rng.normal(np.log(4.0), 1.2, shape))[..., None]
        return flat + slow * (4 / CENTRE) ** 2

    own, shared = noise((n, 4)), noise((n,))
    for i in range(4):
        C[:, :, i, i] += own[:, i]
    return C + shared[:, :, None, None]


class Model:
    def __init__(self, C, age, copies=COPIES):
        rng = np.random.RandomState(1)
        C = np.concatenate([C] + [loosen(C, rng) for _ in range(copies)])
        self.W = []
        for b in range(C.shape[1]):
            v, U = np.linalg.eigh(C[:, b].mean(0))
            self.W.append(U @ np.diag(v**-0.5) @ U.T)
        X = self.features(C)
        mean, sd = X.mean(0), X.std(0)
        r = Ridge(RIDGE * (copies + 1)).fit((X - mean) / sd, np.tile(age, copies + 1))
        self.coef = r.coef_ / sd
        self.intercept = float(r.intercept_ - self.coef @ mean)

    def features(self, C):
        out = []
        for b, W in enumerate(self.W):
            v, U = np.linalg.eigh(W @ C[:, b] @ W)
            L = np.einsum("nij,nj,nkj->nik", U, np.log(np.maximum(v, 1e-9)), U) * SCALE
            out.append(L[:, IU[0], IU[1]])
        return np.concatenate(out, 1)

    def read(self, C):
        return self.features(C) @ self.coef + self.intercept


def heroic(cache):
    """Eyes-closed minutes of real Muse 2 recordings: person, spectra, clean share. `sub005` repeats another person."""
    z = zipfile.ZipFile(f"{cache}/heroic/heroic.zip")
    out = []
    for name in sorted(z.namelist()):
        if not name.endswith(".csv") or "MACOSX" in name or "sub005" in name:
            continue
        d = pd.read_csv(io.BytesIO(z.read(name)))
        mark = d[d.columns[-1]].values
        closed, opened = np.where(mark == 3)[0], np.where(mark == 4)[0]
        if not len(closed):
            continue
        a = closed[0]
        b = next((o for o in opened if o > a), a + 60 * FS)
        x = d[["TP9", "AF7", "AF8", "TP10"]].values[a:b].T
        if x.shape[1] >= 30 * FS and np.isfinite(x).all():
            C, clean = spectra(x)
            if clean >= MIN_CLEAN:
                out.append((name.split("/")[1], C))
    return np.array([o[0] for o in out]), np.array([o[1] for o in out])


def quantile_line(x, y, q):
    """The line a + b x that a share q of y lies under."""
    n = len(x)
    A = np.c_[np.ones(n), -np.ones(n), x, -x, np.eye(n), -np.eye(n)]
    c = np.r_[np.zeros(4), np.full(n, q), np.full(n, 1 - q)]
    s = linprog(c, A_eq=A, b_eq=y, method="highs").x
    return s[0] - s[1], s[2] - s[3]


def score(name, read, age, guess):
    e = np.abs(read - age)
    rng = np.random.RandomState(0)
    i = rng.randint(0, len(age), (4000, len(age)))
    r = [np.corrcoef(read[k], age[k])[0, 1] for k in i]
    gain = (np.abs(guess - age) - e)[i].mean(1)
    print(
        f"{name}: n {len(age)}, typical miss {e.mean():.1f} y, guessing the average {np.abs(guess - age).mean():.1f} y, "
        f"better by {np.mean(np.abs(guess - age) - e):.1f} [{np.percentile(gain, 2.5):.1f}, {np.percentile(gain, 97.5):.1f}], "
        f"r {np.corrcoef(read, age)[0, 1]:.2f} [{np.percentile(r, 2.5):.2f}, {np.percentile(r, 97.5):.2f}], "
        f"R2 {1 - ((read - age) ** 2).sum() / ((age - age.mean()) ** 2).sum():.2f}, lean {np.mean(read - age):+.1f}"
    )


def main(cache, out):
    paths = sorted(glob.glob(f"{cache}/dortmund/*.npy"))
    with ProcessPoolExecutor() as pool:
        full = list(pool.map(spectra_file, paths, chunksize=16))
        minute = list(pool.map(spectra_minute, paths, chunksize=16))
    keep = [i for i in range(len(paths)) if full[i][1] >= MIN_CLEAN and minute[i][1] >= MIN_CLEAN]
    print(f"Dortmund: {len(keep)} of {len(paths)} recordings kept")
    C, M = np.array([full[i][0] for i in keep]), np.array([minute[i][0] for i in keep])
    names = [os.path.basename(paths[i]) for i in keep]
    sub, second = np.array([n[:7] for n in names]), np.array(["ses-2" in n for n in names])
    post = np.array(["post" in n for n in names])
    ages = pd.read_csv(f"{cache}/dortmund/participants.tsv", sep="\t").set_index("participant_id").age
    age = ages[sub].values.astype(float)  # at the first visit
    first, one = ~second, ~second & ~post  # one recording per person for scoring

    people = np.unique(sub)
    fold_of = dict(zip(np.random.RandomState(0).permutation(people), np.arange(len(people)) % 10))
    fold = np.array([fold_of[s] for s in sub])

    def unseen(y, *sets, **kw):
        """Every recording read by a model that never saw that person."""
        got = [np.zeros(len(C)) for _ in sets]
        for k in range(10):
            m = Model(C[first & (fold != k)], y[first & (fold != k)], **kw)
            for g, X in zip(got, sets):
                g[fold == k] = m.read(X[fold == k])
        return got

    noisy = loosen(C, np.random.RandomState(99))
    read, read_min, read_noisy = unseen(age, C, M, noisy)
    mean = age[one].mean()
    score("Same lab, unseen people, 3 min", read[one], age[one], mean)
    score("Same lab, unseen people, 1 min", read_min[one], age[one], mean)
    score("Same lab, unseen people, loose contact added", read_noisy[one], age[one], mean)
    mixed = dict(zip(people, np.random.RandomState(5).permutation(ages[people].values.astype(float))))
    y = np.array([mixed[s] for s in sub])
    score("Check: ages shuffled between people", unseen(y, C)[0][one], y[one], mean)
    for lo, hi in ((20, 30), (30, 40), (40, 50), (50, 60), (60, 71)):
        q = one & (age >= lo) & (age < hi)
        print(f"  aged {lo} to {hi - 1}: {q.sum()} people, true mean {age[q].mean():.0f}, read {read[q].mean():.0f}")

    t = pd.DataFrame(dict(s=sub, v=second, p=post, r=read, m=read_min)).pivot_table(index="s", columns=["v", "p"], values=["r", "m"])
    for k, label in (("r", "3 min"), ("m", "1 min")):
        d = (t[(k, False, True)] - t[(k, False, False)]).dropna()
        print(f"Same person 2 hours apart, {label}: n {len(d)}, one reading varies by {d.std() / 2**0.5:.1f} y (sd)")
    d = (t["r"][True].mean(axis=1) - t["r"][False].mean(axis=1)).dropna()
    print(f"Same person about 5 years later: n {len(d)}, read {d.mean():+.1f} y older (se {d.std() / len(d) ** 0.5:.1f}), {100 * (d > 0).mean():.0f}% went up")

    # The range shown with a reading: true ages of unseen people who got that reading, middle 80%.
    lo, hi = quantile_line(read_noisy[one], age[one], 0.1), quantile_line(read_noisy[one], age[one], 0.9)
    model = Model(C[first], age[first])

    who = pd.read_csv(f"{cache}/toulouse/participants.tsv", sep="\t").set_index("participant_id").age
    for task in ("think1", "med1breath"):
        got = [(s, *spectra_file(f"{cache}/toulouse/{s}_{task}.npy")) for s in who.index if who[s] > 0]
        got = [g for g in got if g[2] >= MIN_CLEAN]
        a, r = who[[g[0] for g in got]].values.astype(float), model.read(np.array([g[1] for g in got]))
        score(f"Another lab, {task}", r, a, mean)
        inside = (a >= lo[0] + lo[1] * r) & (a <= hi[0] + hi[1] * r)
        print(f"  true age inside the range shown: {100 * inside.mean():.0f}%")

    s, H = heroic(cache)
    r = pd.DataFrame(dict(s=s, plain=Model(C[first], age[first], copies=0).read(H), used=model.read(H)))
    r = r[r.groupby("s").used.transform("size") > 1]
    g = r.groupby("s")
    for k in ("plain", "used"):
        w = np.average(g[k].var(), weights=g.size() - 1) ** 0.5
        print(f"Real Muse 2, 1 min, {k} model: {len(r)} readings, {len(g)} people, one reading varies by {w:.1f} y (sd), readings {r[k].min():.0f} to {r[k].max():.0f}")

    rnd = lambda a: [float(f"{v:.6g}") for v in np.ravel(a)]  # noqa: E731
    app = {
        "windowSamples": WINDOW, "hopSamples": HOP, "limitUv": LIMIT_UV, "rateHz": FS,
        "bands": [{"first": int(np.where(b)[0][0]), "last": int(np.where(b)[0][-1])} for b in BANDS],
        "skipBins": [int(i) for i in np.where(~GUARD)[0] if FREQ[i] < EDGES[-1]],
        "whiten": [rnd(W) for W in model.W],
        "weights": rnd(model.coef), "intercept": float(f"{model.intercept:.8g}"),
        "low": rnd(lo), "high": rnd(hi),
    }
    with open(f"{out}/model.json", "w") as f:
        json.dump(app, f, separators=(",", ":"))
        f.write("\n")
    # Made-up signal, for the app's test that it reads exactly what this script reads.
    rng = np.random.RandomState(7)
    x = np.cumsum(rng.normal(0, 1.2, (4, 256 * 20)), 1) * 0.6 + rng.normal(0, 4, (4, 256 * 20)) + 9 * np.sin(2 * np.pi * 10 * np.arange(256 * 20) / 256)
    x[1, 2000:2040] += 600
    x = np.round(x, 1)
    c, clean = spectra(x)
    os.makedirs(f"{out}/test", exist_ok=True)
    with open(f"{out}/test/reference.json", "w") as f:
        json.dump({"samples": [[float(v) for v in ch] for ch in x], "clean": clean, "age": float(model.read(c[None])[0])}, f, separators=(",", ":"))
        f.write("\n")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), "../../app/src/brain-age"))
