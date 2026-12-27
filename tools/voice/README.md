# Guidance voices

Every spoken line in the app is an mp3 made here, in five voices. The app never uses the device's own speech.

## Add or change a spoken line

1. Change the words where they live (a program, a train state, a story).
2. In `app`: `pnpm voice:lines` (rewrites `lines.json`).
3. Here: `python generate.py speak` (makes only the missing files, removes unused ones, updates `catalogue.csv`).
4. Commit the words, `lines.json`, the mp3 files and `catalogue.csv` together.

`voice-lines.test.ts` fails until every line has a file in every voice. A new program family needs a mood in
`app/src/cues/voices.ts`; the type checker asks for it.

## Setup

Python 3.12 and a graphics card with 12 GB (a processor alone works, slowly). Models download from Hugging Face.

    uv venv --python 3.12
    uv pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu128
    uv pip install -r requirements.txt

If the two Qwen3-TTS models are already on the computer, set `VOICE_MODELS` to the folder that holds them as
`VoiceDesign` and `Base`. They are read from there and not downloaded.

## How a voice is made

`voices.json` describes each character and each mood in words. `generate.py design` makes one short reference
recording per voice and mood in `refs/`. Those references are the voices: keep them, and a line made next year
sounds like the same person. The characters are original, designed from the description only. To replace a voice
with another source (recordings, another service), put files at the paths in `catalogue.csv`.

The references are chosen together: takes that sound alike within a voice and unlike the other voices.

Each sentence is read on its own, three times, from a reference slowed to the mood's pace (`wpm`). A take is used
only if every word is right when transcribed; among those, the one most like the voice and closest to the pace is
kept in `work/` (not in git). Then: rumble below 60 Hz removed, slowed a little more if still quick, -20 LUFS, soft
edges, and exactly the mood's pause (`gapS`) between sentences. 64 kbps mono mp3.

Changing `wpm` a little or `gapS` needs no new recordings: `python generate.py speak --again`.

## Licences

Qwen3-TTS (VoiceDesign, Base): Apache-2.0. Whisper large-v3-turbo, used only to check words: MIT.
