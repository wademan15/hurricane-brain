#!/usr/bin/env python3
"""Make the app's spoken lines as mp3 files. See README.md.

  python generate.py design     choose one short reference recording per voice and mood (refs/)
  python generate.py speak      make every line in lines.json that has no file yet
  python generate.py catalogue  write catalogue.csv from the files that exist

Voices are designed from the words in voices.json (Qwen3-TTS VoiceDesign, Apache-2.0) and then kept:
every line is read by the same reference (Qwen3-TTS Base), so a line added later has the same voice.
Every take is transcribed (Whisper, MIT weights) and a take is used only if the words are right.
"""

import argparse
import csv
import gc
import hashlib
import json
import os
import re
import subprocess
from pathlib import Path

import numpy as np
import pyloudnorm
import soundfile as sf
from scipy.signal import butter, resample_poly, sosfiltfilt

HERE = Path(__file__).resolve().parent
OUT = HERE.parent.parent / "app" / "public" / "sounds" / "voice"
REFS = HERE / "refs"
WORK = HERE / "work"  # every sentence as it was read, before finishing; not in git
SR = 24000

# Every number in one place.
DESIGN_TAKES = 10
PITCH_WEIGHT = 0.05  # likeness that one semitone away from the voice's other moods costs
TAKES = 5
ROUNDS = 5
PACE_WEIGHT = 0.3  # likeness that a take e times too fast or too slow costs
REF_SLOWEST = 0.65  # a reference is slowed at most to this speed before the voice reads from it
LINE_SLOWEST = 0.85  # a finished sentence is slowed at most to this speed
MIN_WORDS = 3  # a shorter sentence is read together with the next one
BATCH = 25
GPU_SHARE = 0.8  # of the card; without a limit Windows lets freed memory pile up and spill, ten times slower
LUFS = -20.0  # voice sits a little over the app's sounds, which play at about -24 dBFS RMS
PEAK = 0.7  # about -3 dBFS
MIN_LINE_LUFS_S = 0.5
EDGE_S = 0.06
FADE_IN_S, FADE_OUT_S = 0.03, 0.15
SILENCE_DB = -42.0  # below the loudest 20 ms frame
MIN_PAUSE_S = 0.14
MP3_KBPS = 64

CFG = json.loads((HERE / "voices.json").read_text("utf8"))


# ---- sound finishing ----------------------------------------------------------------------------

def frames_db(x, hop):
    n = max(1, len(x) // hop)
    e = np.sqrt(np.mean(x[: n * hop].reshape(n, hop) ** 2, axis=1) + 1e-12)
    return 20 * np.log10(e / e.max())


def quiet_runs(x):
    """Silences inside the speech, as (start, end) in samples."""
    hop = SR // 50
    q = np.concatenate([[False], frames_db(x, hop) < SILENCE_DB, [False]])
    d = np.flatnonzero(np.diff(q.astype(int)))
    return [(a * hop, b * hop) for a, b in zip(d[::2], d[1::2])]


def trim(x):
    hop = SR // 50
    loud = np.flatnonzero(frames_db(x, hop) >= SILENCE_DB)
    pad = int(EDGE_S * SR)
    return x[max(0, loud[0] * hop - pad) : min(len(x), (loud[-1] + 1) * hop + 2 * pad)]


def sentences(text):
    """A line's sentences, each read on its own so the pauses between them are exact."""
    out = []
    for part in re.split(r"(?<=[.!?])\s+", text.strip()):
        if out and len(out[-1].split()) < MIN_WORDS:
            out[-1] += " " + part
        else:
            out.append(part)
    return out


def pace(x, text):
    """Words a minute while speaking, pauses left out."""
    x = trim(x)
    quiet = sum(b - a for a, b in quiet_runs(x) if b - a >= MIN_PAUSE_S * SR)
    return len(text.split()) / ((len(x) - quiet) / SR) * 60


def slowed(x, speed):
    """The same voice and pitch at a slower speed."""
    if speed > 0.99:
        return x
    raw = subprocess.run([ffmpeg(), "-v", "error", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-", "-af", f"atempo={speed:.3f}", "-f", "f32le", "-"], input=np.asarray(x, "<f4").tobytes(), capture_output=True, check=True)
    return np.frombuffer(raw.stdout, "<f4").astype(np.float64)


def level(x):
    long = x if len(x) > MIN_LINE_LUFS_S * SR else np.pad(x, (0, int(MIN_LINE_LUFS_S * SR)))
    return x * 10 ** ((LUFS - pyloudnorm.Meter(SR).integrated_loudness(long)) / 20)


def edges(x):
    n, k = int(FADE_IN_S * SR), int(FADE_OUT_S * SR)
    x = x.copy()
    x[:n] *= 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, n))
    x[-k:] *= 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, k))
    return x


def finish(parts, texts, mood):
    """One line from its sentences: each at the mood's pace and one loudness, with the mood's pause between."""
    out = []
    for x, text in zip(parts, texts):
        x = trim(sosfiltfilt(butter(2, 60, "highpass", fs=SR, output="sos"), np.asarray(x, np.float64)))
        x = slowed(x, min(1.0, max(LINE_SLOWEST, mood["wpm"] / pace(x, text))))
        out += [edges(level(x)), np.zeros(int(mood["gapS"] * SR))]
    x = level(np.concatenate(out[:-1]))
    # The rare louder syllable is rounded off softly rather than turning the whole line down.
    k = PEAK * 0.7
    over = np.abs(x) > k
    x[over] = np.sign(x[over]) * (k + (PEAK - k) * np.tanh((np.abs(x[over]) - k) / (PEAK - k)))
    return x


def ffmpeg():
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        return "ffmpeg"


def write_mp3(path, x, title, artist):
    path.parent.mkdir(parents=True, exist_ok=True)
    pcm = (np.clip(x, -1, 1) * 32767).astype("<i2").tobytes()
    tmp = path.with_suffix(".part")
    subprocess.run(
        [ffmpeg(), "-v", "error", "-y", "-f", "s16le", "-ar", str(SR), "-ac", "1", "-i", "-", "-c:a", "libmp3lame", "-b:a", f"{MP3_KBPS}k",
         "-metadata", f"title={title}", "-metadata", f"artist={artist}", "-metadata", "album=Cohereah guidance", "-f", "mp3", str(tmp)],
        input=pcm, check=True)
    tmp.replace(path)


# ---- models -------------------------------------------------------------------------------------

def load_tts(kind):
    import torch
    from qwen_tts import Qwen3TTSModel

    cuda = torch.cuda.is_available()
    if cuda:
        torch.cuda.set_per_process_memory_fraction(GPU_SHARE)
    folder = os.environ.get("VOICE_MODELS")
    tts = Qwen3TTSModel.from_pretrained(
        str(Path(folder) / kind) if folder else f"Qwen/Qwen3-TTS-12Hz-1.7B-{kind}", device_map="cuda:0" if cuda else "cpu", dtype=torch.bfloat16 if cuda else torch.float32, attn_implementation="sdpa")
    # Turning codes into sound takes the most memory, so it is done one take at a time.
    decode = tts.model.speech_tokenizer.decode

    def one_by_one(codes):
        done = [decode([c]) for c in codes]
        return [w for wavs, _ in done for w in wavs], done[0][1]

    tts.model.speech_tokenizer.decode = one_by_one
    return tts


class Ears:
    """Whisper, to check that a take says the right words."""

    def __init__(self):
        import torch
        from transformers import pipeline

        cuda = torch.cuda.is_available()
        self.asr = pipeline("automatic-speech-recognition", "openai/whisper-large-v3-turbo", device=0 if cuda else -1, dtype=torch.float16 if cuda else torch.float32)

    def norm(self, s):
        # en dash, em dash and hyphen all read as a space
        return self.asr.tokenizer.normalize(re.sub(r"[\u2013\u2014-]", " ", s)).split()

    def errors(self, wavs, texts):
        """Word errors per take."""
        # A little silence around a short sentence keeps the checker from inventing words.
        wavs = [np.pad(np.asarray(w, np.float32), SR // 2) for w in wavs]
        heard = self.asr([{"raw": resample_poly(np.asarray(w, np.float32), 2, 3).astype(np.float32), "sampling_rate": 16000} for w in wavs], batch_size=8, generate_kwargs={"language": "en"}, return_timestamps=True)
        return [edits(self.norm(t), self.norm(h["text"])) for t, h in zip(texts, heard)], [h["text"].strip() for h in heard]


def edits(a, b):
    d = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        prev, d[0] = d[0], i
        for j, y in enumerate(b, 1):
            prev, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prev + (x != y))
    return d[-1]


def drop(*_):
    import torch

    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def embed(tts, wav):
    e = tts.create_voice_clone_prompt(ref_audio=(np.asarray(wav, np.float32), SR), x_vector_only_mode=True)[0].ref_spk_embedding.float().cpu().numpy().ravel()
    return e / np.linalg.norm(e)


def limit_tokens(texts):
    """12.5 tokens a second; a take that runs far past a very slow reading has gone wrong."""
    return int(12.5 * (6 + max(len(t) for t in texts) / 7))


# ---- commands -----------------------------------------------------------------------------------

def pitch(x):
    """Median pitch in semitones, from the loud frames."""
    n, hop, out = 1200, 480, []
    frames = [x[i : i + n] for i in range(0, len(x) - n, hop)]
    loud = 0.05 * max(np.sum(w**2) for w in frames)
    lo, hi = SR // 350, SR // 60
    for w in frames:
        if np.sum(w**2) < loud:
            continue
        r = np.fft.irfft(np.abs(np.fft.rfft((w - w.mean()) * np.hanning(n), 4096)) ** 2)[:n]
        r = r / r[0] / np.maximum(1 - np.arange(n) / n, 0.3)
        k = lo + int(r[lo:hi].argmax())
        if r[k] > 0.5:
            out.append(12 * np.log2(SR / k))
    return float(np.median(out)) if out else 0.0


def choose(embeds, pitches):
    """One take per voice and mood, chosen together: alike within a voice, unlike every other voice.

    Raw likeness is above 0.9 between any two voices, so what all voices share is taken away first.
    """
    voices, moods = list(CFG["voices"]), list(CFG["moods"])
    middle = np.mean([np.concatenate([embeds[v, m] for m in moods]).mean(0) for v in voices], 0)
    own = {k: (e - middle) / np.linalg.norm(e - middle, axis=1, keepdims=True) for k, e in embeds.items()}

    def score(c, v, m, i):
        y, rest = own[v, m][i], [n for n in moods if n != m]
        within = np.mean([y @ own[v, n][c[v, n]] for n in rest])
        nearest = max(np.mean([y @ own[u, n][c[u, n]] for n in moods]) for u in voices if u != v)
        off = abs(pitches[v, m][i] - np.median([pitches[v, n][c[v, n]] for n in rest]))
        return within - nearest - PITCH_WEIGHT * off

    rng, best = np.random.default_rng(1), (-np.inf, None)
    for _ in range(12):
        c = {k: int(rng.integers(len(e))) for k, e in own.items()}
        for _ in range(8):
            before = dict(c)
            for v, m in own:
                c[v, m] = max(range(len(own[v, m])), key=lambda i: score(c, v, m, i))
            if c == before:
                break
        total = sum(score(c, v, m, c[v, m]) for v, m in own)
        if total > best[0]:
            best = (total, c)
    c = best[1]
    for v in voices:
        pairs = [(float(own[v, a][c[v, a]] @ own[v, b][c[v, b]]), a, b) for i, a in enumerate(moods) for b in moods[i + 1 :]]
        others = {u: float(np.mean([own[v, a][c[v, a]] @ own[u, b][c[u, b]] for a in moods for b in moods])) for u in voices if u != v}
        print("reference", v, f"within {np.mean([p[0] for p in pairs]):.2f}, lowest {min(pairs)[0]:.2f} {min(pairs)[1]}/{min(pairs)[2]}; to", ", ".join(f"{u} {x:.2f}" for u, x in others.items()), flush=True)
        print("reference", v, "to calm:", ", ".join(f"{m} {float(own[v, 'calm'][c[v, 'calm']] @ own[v, m][c[v, m]]):.2f}" for m in moods[1:]), "| pitch Hz", ", ".join(f"{m} {2 ** (pitches[v, m][c[v, m]] / 12):.0f}" for m in moods), flush=True)
    return c


def design(args):
    import torch

    REFS.mkdir(exist_ok=True)
    every = [(v, m) for v in CFG["voices"] for m in CFG["moods"]]
    todo = [(v, m) for v, m in every if (args.again and v in (args.voice or CFG["voices"])) or not (REFS / f"{v}-{m}.wav").exists()]
    if not todo:
        return print("every reference exists")
    torch.manual_seed(20261227)
    tts, takes = load_tts("VoiceDesign"), {}
    for v, m in todo:
        mood = CFG["moods"][m]
        wavs, sr = tts.generate_voice_design(text=[mood["ref"]] * DESIGN_TAKES, instruct=[f"{CFG['voices'][v]} {mood['instruct']}"] * DESIGN_TAKES, language="English", max_new_tokens=limit_tokens([mood["ref"]]))
        assert sr == SR
        takes[v, m] = wavs
        print("designed", v, m, [round(len(w) / SR, 1) for w in wavs], flush=True)
    del tts
    drop()
    ears = Ears()
    for (v, m), wavs in takes.items():
        errs, _ = ears.errors(wavs, [CFG["moods"][m]["ref"]] * len(wavs))
        takes[v, m] = [w for w, e in zip(wavs, errs) if e == min(errs)]
        print("right words", v, m, f"{len(takes[v, m])} of {len(wavs)}, fewest errors {min(errs)}", flush=True)
    del ears
    drop()
    tts = load_tts("Base")
    # References that are kept take part too, so a new voice is chosen to differ from them.
    every = {k: takes.get(k) or [sf.read(REFS / f"{k[0]}-{k[1]}.wav")[0]] for k in every}
    picked = choose({k: np.stack([embed(tts, w) for w in ws]) for k, ws in every.items()}, {k: [pitch(np.asarray(w)) for w in ws] for k, ws in every.items()})
    for v, m in todo:
        sf.write(REFS / f"{v}-{m}.wav", takes[v, m][picked[v, m]], SR, subtype="PCM_16")


def raw_path(voice, mood, sentence):
    return WORK / voice / mood / f"{hashlib.sha1(sentence.encode()).hexdigest()[:16]}.wav"


def record(jobs):
    """Reads every sentence that has no recording yet, and keeps the take that is right, alike and unhurried."""
    import torch

    tts, ears = load_tts("Base"), Ears()
    prompts, masters = {}, {}
    for v, m in {(j["voice"], j["mood"]) for j in jobs}:
        mood = CFG["moods"][m]
        wav = sf.read(REFS / f"{v}-{m}.wav", dtype="float32")[0]
        masters[v, m] = embed(tts, wav)
        # The voice keeps the rhythm of what it hears first, so an unhurried reference gives unhurried lines.
        slow = slowed(wav, min(1.0, max(REF_SLOWEST, mood["wpm"] / pace(wav, mood["ref"])))).astype(np.float32)
        prompts[v, m] = tts.create_voice_clone_prompt(ref_audio=(slow, SR), ref_text=mood["ref"])[0]
    left, done = sorted(jobs, key=lambda j: len(j["say"])), 0
    size = max(1, BATCH // TAKES)
    for rnd in range(ROUNDS):
        again = []
        for i in range(0, len(left), size):
            batch = left[i : i + size]
            wide = [j for j in batch for _ in range(TAKES)]
            says = [j["say"] for j in wide]
            torch.manual_seed(100000 * rnd + i)
            wavs, _ = tts.generate_voice_clone(text=says, language="English", voice_clone_prompt=[prompts[j["voice"], j["mood"]] for j in wide], max_new_tokens=limit_tokens(says))
            drop()
            errs, heard = ears.errors(wavs, says)
            for k, j in enumerate(batch):
                right = [t for t in range(k * TAKES, (k + 1) * TAKES) if errs[t] == 0 and len(wavs[t]) > SR // 3]
                if not right:
                    j.setdefault("heard", []).append(heard[k * TAKES])
                    again.append(j)
                    continue
                want = CFG["moods"][j["mood"]]["wpm"]

                def score(t):
                    like = float(embed(tts, wavs[t]) @ masters[j["voice"], j["mood"]])
                    return like - PACE_WEIGHT * abs(np.log(pace(np.asarray(wavs[t]), j["say"]) / want))

                f = raw_path(j["voice"], j["mood"], j["say"])
                f.parent.mkdir(parents=True, exist_ok=True)
                part = f.with_suffix(".part")  # a run that is stopped here leaves no half file behind
                sf.write(part, wavs[max(right, key=score)], SR, subtype="PCM_16", format="WAV")
                part.replace(f)
                done += 1
            print(f"round {rnd + 1}: {done} of {len(jobs)} sentences, {len(again)} to retry", flush=True)
        left = again
        if not left:
            break
    for j in left:
        print("NOT MADE", j["voice"], j["mood"], "|", j["say"], "| heard:", j["heard"])


def speak(args):
    lines = json.loads((HERE / "lines.json").read_text("utf8"))
    keep = {OUT / v / l["mood"] / f"{l['key']}.mp3" for v in CFG["voices"] for l in lines}
    for f in OUT.rglob("*.mp3"):
        if f not in keep:
            f.unlink()
            print("removed unused", f.relative_to(OUT))
    jobs = []
    for v in args.voice or CFG["voices"]:
        todo = [l for l in lines if args.again or not (OUT / v / l["mood"] / f"{l['key']}.mp3").exists()]
        if args.trial:
            todo = [max((l for l in lines if l["mood"] == m and len(l["text"]) < 150), key=lambda l: len(l["text"])) for m in CFG["moods"]]
        jobs += [dict(l, voice=v, parts=sentences(l.get("say", l["text"]))) for l in todo]
    want = {(j["voice"], j["mood"], s) for j in jobs for s in j["parts"]}
    missing = [{"voice": v, "mood": m, "say": s} for v, m, s in sorted(want) if not raw_path(v, m, s).exists()]
    print(len(jobs), "lines to make,", len(missing), "sentences to record", flush=True)
    if missing:
        record(missing)
    made = 0
    for j in jobs:
        files = [raw_path(j["voice"], j["mood"], s) for s in j["parts"]]
        if all(f.exists() for f in files):
            x = finish([sf.read(f)[0] for f in files], j["parts"], CFG["moods"][j["mood"]])
            write_mp3(OUT / j["voice"] / j["mood"] / f"{j['key']}.mp3", x, j["text"], j["voice"].title())
            made += 1
    print(made, "of", len(jobs), "lines written")
    catalogue(args)


def catalogue(_):
    rows = []
    for l in json.loads((HERE / "lines.json").read_text("utf8")):
        for v in CFG["voices"]:
            f = OUT / v / l["mood"] / f"{l['key']}.mp3"
            if f.exists():
                rows.append([v, l["mood"], round(f.stat().st_size * 8 / (MP3_KBPS * 1000), 1), f.relative_to(OUT).as_posix(), l["text"]])
    with open(HERE / "catalogue.csv", "w", newline="", encoding="utf8") as fh:
        csv.writer(fh, lineterminator="\n").writerows([["voice", "mood", "seconds", "file", "text"], *sorted(rows)])
    print(len(rows), "files in catalogue.csv,", round(sum(r[2] for r in rows) / 60), "minutes")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("command", choices=["design", "speak", "catalogue"])
    p.add_argument("--again", action="store_true", help="design: replace the references that exist; speak: finish every line again (recorded sentences are kept)")
    p.add_argument("--voice", action="append", choices=list(CFG["voices"]), help="only this voice (design: together with --again)")
    p.add_argument("--trial", action="store_true", help="speak: only one longer line per mood")
    a = p.parse_args()
    {"design": design, "speak": speak, "catalogue": catalogue}[a.command](a)
