# polyvagal: the calm ladder

Polyvagal-informed, not a polyvagal measurement. Research and evidence grades: Claude Doc
"Polyvagal theory in Cohereah" (2026-11-28), https://claude.ai/artifact/FZ9qXMrsYZi2KPypKL29gz

## What it does

- `StateLadder`: Settled / Activated ("Revved up") / Low ("Low and slow") / Unknown, from heart
  rate, ln RSA and breathing against the person's own baseline (median of the first 90 s, or a stored one).
  The low rung also needs EEG drowsiness (temporal theta minus alpha risen 3 dB), because heart signals
  cannot tell deep rest from withdrawal. A calm trance with high theta and steady RSA stays Settled.
  A rung changes only after 15 s of agreement, with hysteresis on leaving Activated.
- `RecoveryLog`: activated episodes, time from peak activation to settled again (everyday vagal-brake
  reapplication), and "glimmers" (returns to settled).
- `CoregCoach`: one quiet text prompt at a time for a grown-up sitting with a child, at most once a minute.
- `sharedCalm`: heart-rate correlation between two people with a time-shift chance level. Frontier; for a
  later two-headset mode.
- `toFeedbackState`: `{ ladder: 'ventral' | 'sympathetic' | 'dorsal', confidence } | null` for the audio
  engine's planned `FeedbackInputs.state` (audio is owned by the Muse-parity work).

## Inputs

`ladderInput(now, heart, slow)`. ln RSA comes from `heart.vagal.ln_rsa` when the competitor-gaps work's
vagal readout is present, else ln of HF power. Stale frames give nulls; no input, no rung.

## Evidence in one line

Vagal calming, slow breathing and co-regulation: supported. Fixed three-step evolutionary hierarchy,
dorsal-vagal heart shutdown, RSA as a pure vagal index: contested (Grossman et al. 2026, 39 experts).
So the ladder is a map and the polyvagal names are an opt-in setting. Immersion rule: no hedges or
'theory'/'Frontier' labels in the live app or settings; evidence notes only in Info / Tutorial (`LADDER_INFO`). All numbers in
`params.ts` are provisional until tuned on real recordings.
