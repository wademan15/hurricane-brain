"""Fetch the public recordings the brain age model uses, keeping only the Muse's places at 256 Hz.

  python fetch.py dortmund CACHE    OpenNeuro ds005385 (CC0): 608 people, 208 seen again 5 years later. About 39 GB streamed, 2 GB kept.
  python fetch.py toulouse CACHE    OpenNeuro ds003969 (CC0): 98 people, another lab and amplifier. About 9 GB streamed.
  python fetch.py heroic CACHE      Zenodo 11493897 (CC BY 4.0): real Muse 2 recordings, no ages. 86 MB.

Each file kept is channels x samples in microvolts: TP9, AF7, AF8, TP10 against Fpz (as a Muse reads
them). Dortmund has no Fpz sensor, so the mean of Fp1 and Fp2 stands in. Toulouse has no TP9 and TP10,
so the mean of TP7 and P9, and of TP8 and P10, stand in.
"""
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from scipy.signal import resample_poly

S3 = "https://s3.amazonaws.com/openneuro.org"
HEROIC = "https://zenodo.org/api/records/11493897/files/public_software_paper_data.zip/content"


def get(url, first=None, last=None):
    headers = {} if first is None else {"Range": f"bytes={first}-{last}"}
    for i in range(6):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=90).read()
        except Exception:
            if i == 5:
                raise
            time.sleep(2**i)


def read(url, want, seconds=None):
    """The wanted channels of an EDF or BDF file, microvolts, at 256 Hz, each less its median."""
    width = 3 if url.endswith(".bdf") else 2
    head = get(url, 0, 60000)
    n_sig, n_head = int(head[252:256]), int(head[184:192])
    n_rec, dur = int(head[236:244]), float(head[244:252])

    def field(offset, w):
        return [head[256 + n_sig * offset + i * w : 256 + n_sig * offset + (i + 1) * w].decode("latin1").strip() for i in range(n_sig)]

    labels = field(0, 16)
    p_min, p_max, d_min, d_max = (np.array(field(o, 8), float) for o in (104, 112, 120, 128))
    per = np.array(field(216, 8), int)
    at = np.r_[0, np.cumsum(per)]
    rec = at[-1] * width
    if seconds:
        n_rec = min(n_rec, int(seconds / dur))
    raw = np.frombuffer(get(url, n_head, n_head + rec * n_rec - 1), "u1")
    raw = raw[: len(raw) // rec * rec].reshape(-1, at[-1], width).astype("i4")
    out = []
    for name in want:
        i = labels.index(name)
        b = raw[:, at[i] : at[i + 1]].reshape(-1, width)
        v = sum(b[:, k] << (8 * k) for k in range(width))
        v = np.where(v >= 1 << (8 * width - 1), v - (1 << (8 * width)), v)
        uv = (v - d_min[i]) * (p_max[i] - p_min[i]) / (d_max[i] - d_min[i]) + p_min[i]
        fs = int(per[i] / dur)
        g = np.gcd(256, fs)
        out.append(resample_poly(uv - np.median(uv), 256 // g, fs // g))
    return np.array(out)


def dortmund(job):
    key, cache = job
    out = f"{cache}/dortmund/{os.path.basename(key)[:-8]}.npy"
    if not os.path.exists(out):
        x = read(f"{S3}/{key}", ["TP9", "AF7", "AF8", "TP10", "Fp1", "Fp2"])
        np.save(out, (x[:4] - x[4:].mean(0)).astype("f4"))


def toulouse(job):
    sub, task, cache = job
    out = f"{cache}/toulouse/sub-{sub:03d}_{task}.npy"
    if not os.path.exists(out):
        x = read(f"{S3}/ds003969/sub-{sub:03d}/eeg/sub-{sub:03d}_task-{task}_eeg.bdf", ["TP7", "P9", "AF7", "AF8", "TP8", "P10", "Fpz"], 190)
        np.save(out, (np.array([(x[0] + x[1]) / 2, x[2], x[3], (x[4] + x[5]) / 2]) - x[6]).astype("f4"))


def dortmund_keys():
    keys, token = [], None
    while True:
        more = "&continuation-token=" + urllib.parse.quote(token, safe="") if token else ""
        page = get(f"{S3}?list-type=2&prefix=ds005385/sub-{more}").decode()
        keys += re.findall(r"<Key>([^<]*EyesClosed[^<]*\.edf)</Key>", page)
        m = re.search(r"<NextContinuationToken>([^<]+)", page)
        if not m:
            return keys
        token = m[1]


if __name__ == "__main__":
    what, cache = sys.argv[1:3]
    os.makedirs(f"{cache}/{what}", exist_ok=True)
    if what == "heroic":
        open(f"{cache}/heroic/heroic.zip", "wb").write(get(HEROIC))
        sys.exit()
    ds = {"dortmund": "ds005385", "toulouse": "ds003969"}[what]
    open(f"{cache}/{what}/participants.tsv", "wb").write(get(f"{S3}/{ds}/participants.tsv"))
    if what == "dortmund":
        f, jobs = dortmund, [(k, cache) for k in dortmund_keys()]
    else:
        f, jobs = toulouse, [(s, t, cache) for t in ("think1", "med1breath") for s in range(1, 99)]
    with ProcessPoolExecutor(8) as pool:
        list(pool.map(f, jobs))
