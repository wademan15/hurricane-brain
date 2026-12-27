# FlameInMind: what the videos and manuals show (video audit)

3 December 2026. Research supplied by the owner (done through Google from Patrick Botte's and Dan
Winter's videos, the flameinmind.com help and hrv-app.com/coherence.html). Timestamps are H:MM:SS in
the source video. Quotes are short UI labels or key phrases. Everything else here is a paraphrase.
This file is the source of truth for "what FlameInMind does". `flameinmind-sources.md` maps each
point to our code.

## Sources

| # | Title | Date |
| --- | --- | --- |
| V1 | Patrick Botte IN THE FLOW 4ch. Brainwave Biofeedback (YouTube 5AhpVpXKcDQ) | 2 Oct 2018 |
| V2 | FlameinMind 3: Measuring the Heart-Brain Connection, Infrasound (YouTube bZG1bwp8Cnw) | 25 Aug 2022 |
| V3 | Will I Get BLISS? Brainwaves vs Heart Deep Dive (YouTube HDLDHkPzW1g) | 19 Mar 2023 |
| V4 | FlameInMind TUTO: FIRST USE (iOS screen recording) | 3 Jan 2022 |
| V5 | FlameInMind TUTO: PlayBack 2 Channels Recording | 3 Jan 2022 |
| V6 | Biofeedback Frequencies: Implosions Cascade (conference) | uploaded 25 Aug 2026 |
| V7 | Power Factor: Zero Point Key and Stress/Kundalini Measure | 31 Dec 2016 |

Written sources:
- FlameInMind help, https://flameinmind.com/help/, and its PDF manuals.
- Dan Winter's cepstrum note, https://hrv-app.com/coherence.html.

## 1. Golden ratio cascade

- **What is measured:** local peaks in the first-order power spectrum, left and right hemispheres.
  Pairs of peaks are checked for golden ratio (blue) and octave ratio (pink).
  - V1 1:14:50 and 1:15:33.
  - Dan, V1 1:15:33: the ratios are of **frequency, not amplitude**.
- **"Shape" option:** V2 0:27:58 shows a smoothed envelope over the whole spectrum, drawn in yellow,
  up to 120 Hz in v2.2 and later. It picks out "the most bigger peaks" before the ratios are judged.
- **Anchor: the user's own live alpha peak.**
  - V4 0:01:52: the buttons are "Show Alpha Phi Ratios" and "Show Alpha Octave Ratios".
  - V2 0:25:06 and 0:26:28: a green line marks the alpha peak. Dan uses it "as a baseline" and draws
    phi (blue) and octave (pink) markers up toward gamma.
  - V3 0:14:10 and 0:14:32: the ratios are "with respect to the frequency of the alpha".
  - Help, step 6, says the same.
- **7.29 and 7.83 Hz are landmarks, not detector anchors.**
  - They are generator lattices in FlameInSound and reading landmarks: V2 0:28:33; V6 0:07:53,
    0:27:13, 0:29:12, 0:32:07.
  - Planck-phi (7.29 Hz) climbs by phi^4 to about 50 Hz.
  - Schumann (7.83 Hz) climbs by phi through about 13, 21, 33 and 53 Hz. Gamma peaks near 22, 32 to
    33 and 53 Hz are reported in meditators, blindfolded children, trees and pyramids: V3 1:16:20,
    1:19:15.
  - Grounding pulls scattered alpha peaks onto the Schumann frequency: V3 1:12:05.
- **Chain length:** help step 7 says "up to 3 to 5 coherent harmonics in series", running up into
  beta and gamma or down into theta. The videos give no count. V6 0:52:01 uses 9 golden frequencies,
  but only for Chladni audio.
- **Tolerance and chain maths:** never stated. Any kernel, tolerance or longest-chain algorithm is
  **ours**.
- **27 December 2026:** the whole channel has now been read. The rule with times, the peak readings and
  a chance check are in `flameinmind-videos/README.md`. V2's id above was wrong and is corrected.

## 2. Octave cascade

- Same method as golden: peak-frequency ratios at 2:1 from the alpha peak, drawn pink.
  - V1 1:15:01, 1:16:28; V2 0:25:15, 0:26:36; V3 0:14:13, 1:06:58; V5 0:02:15.
- Golden peaks go with bliss or implosion; octave peaks with telepathic or focused states: V1 1:15:20,
  1:15:54.
- "Christmas tree" gamma spectra, where the octave and phi ladders meet near 32 to 33 and 50 to 53 Hz:
  V2 0:27:35, 0:30:12; V3 0:25:10, 1:06:26.
- **Not FlameInMind:** PAC, Tort MI, wavelets and 1:2 phase locking. These are our additions.

## 3. Second-order analysis ("cepstrum")

**Heart (EKG spectrum, Emotional Balance or Heart Tuner).**
- V1 0:56:16 and 0:57:05: a "second analysis of the spectrum", which Patrick calls the cepstrum.
- The size of the cepstrum peak is internal coherence.
- Its position near **1.0** reads "in your head". Moving toward **0.6** (1/phi) reads "in the heart".
- In two-person empathy mode both peaks meet near 0.6: V1 0:58:51; V6 0:01:03.

**Dan's recipe (hrv-app.com).**
- The power output of the first FFT, on a linear Hz axis, is the input of a second FFT. This is a
  power spectrum of a power spectrum, **not an inverse FFT**.
- It is displayed from 0 to 2 Hz. The primary peak is read between 0.4 and 1.2.

**EEG.**
- V4 0:01:31 and V5 0:01:50: the mirrored plot at upper right is titled "Second Order Power
  Spectrum".
- V5 0:01:51 labels it "Second Order Analysis for symmetry".
- V1 1:13:23: it is used "to display the symmetry between the left and right hemisphere". It drives
  the yellow "% of symmetry in spectrum": V5 0:02:15.

**Not FlameInMind:** a base-phi log axis cepstrum (quefrency 1 golden, 0.694 octave). That was
invented in the pasted spec.

## 4. Contact noise below 10 %

- V4 0:00:31 to 0:00:55: the Muse Devices screen shows four waveforms and four percentages: left
  ear, left front, right ear, right front.
  - Below 10 % shows green (0 to 6 % on screen).
  - Above 10 % shows red (16 % at 0:00:42, 18 % at 0:00:48).
- Popup at 0:00:31: "a correct fitting of the Headset should give a noise lower than 10%".
  - It advises wetting the ear sensors and unplugging chargers nearby (help step 1).
- In a live session the bottom bar shows noise per side, e.g. "Noise 0.4 % | 0.9 %": V4 0:01:31.
- These are **separate controls and detectors**: noise %, the 50/60 Hz notch choice, the electro
  smog spectrum, BLINK and JAW Cl. V4 0:01:13, 0:01:39, 0:01:52.
- V6 0:53:25: mains hum is the main thing that ruins recordings.
- **Formula:** never disclosed. Ours is our own.

## 5. IN THE FLOW (front vs back) and left/right

**Channels.** 4-channel mode ("Live 4 CH.", V4 0:01:18).
- Front = AF7, AF8, drawn black.
- Back = TP9, TP10, drawn white.
- V3 0:54:48; V6 0:05:48; V1 1:24:48.

**What flow is.** A large back-brain spectrum with strong alpha and theta peaks and cascades, and a
flat, low front spectrum (transient hypofrontality).
- V1 1:24:10, 1:25:10, 1:30:24, 1:33:29; V3 0:46:05.

**Dashboard.** V1 1:26:20 and 1:27:44 walk through it:
1. Alpha peak.
2. Theta peak.
3. Black bar: the ratio of back spectrum size to front spectrum size.
4. Back-brain phi/octave cascade bar.
5. White summary bar, with an eye icon that opens wider, and a larger white centre, as flow grows.

**Left/right.** Two measures: V1 1:13:31, 1:17:20; V5 0:01:44, 0:01:51, 0:02:15; help steps 4 and 5.
- *Symmetry in alpha peaks* (synchrony, green vertical lines): the left-ear and right-ear dominant
  alpha peaks fall on the same frequency.
- *% of symmetry in spectrum* (yellow) from the second-order spectra, and *dominance* from the
  left/right alpha amplitude balance.
- V1 1:06:17: Dan's hypothesis of 180° phase opposition between the hemispheres, used in their
  binaural generator.

**Not FlameInMind:** a front side limited to high beta, and scalp PLV or wPLI. wPLI stays as ours.

## 6. Brain-heart infrasound and power factor

**Hardware.** No Muse PPG. Patrick pairs the Muse with a Polar chest strap (recommended) or a
Bluetooth pulse clip at the same time.
- V2 0:01:48, 0:16:05; V3 0:55:20; V4 0:00:45.

**Recording mode.** Two channels only (back: TP9, TP10). It is viewed in playback or exported to CSV,
not in live 4-channel mode, because of the computing load.
- V2 0:14:25, 0:16:20, 0:17:20, 0:18:10.

**Why short windows miss it.** Short EEG windows lose everything under 3 to 4 Hz. The rhythms of
interest sit near 0.1 Hz: 6 cycles a minute, slowing to 4.5 or 2 to 2.5 ("yogi breath"), and about
1.1 a minute for the brain ventricles.
- V2 0:03:50, 0:05:38, 0:21:43 to 0:24:10, 0:32:20.

**The traces.** V2 0:11:43, 0:12:26, 0:12:53, 0:13:35.
- Red: HRV.
- Pink or purple: the low-frequency infrasound part of HRV, from an FFT then an **inverse FFT**
  (0:12:53).
- White: the brain infra-wave from the two back channels, **drawn 180° opposite**, so white troughs
  lock onto the HRV peaks (0:12:10, 0:12:26, 0:17:50).
- Two low-frequency spectra laid over each other (below 10 cycles a minute), with the HRV peak in red
  and the brain peak in white. They lock onto the same frequency and move together with the breath.
  - V2 0:13:35, 0:22:55; V3 1:00:40 to 1:02:55.

**Power factor.**
- In itHRVe it is the phase alignment near 0.1 Hz between the heart's electrical HRV LF wave
  ("voltage") and the PPG pulse envelope ("flow").
  - V1 0:33:10 to 0:35:50; V2 0:08:40 to 0:09:58; V7 0:00:30 to 0:05:35.
- It is extended to HRV against the brain infra-wave: V2 0:09:15, 0:09:55; V6 0:03:20.

**Not stated:** how the sub-0.5 Hz EEG is extracted (V2 0:05:38, "sampling algorithm"). The Muse PPG
path, the envelope blend, the movement gate, the calibrated phase and the phi^9 bridge are **ours**,
so the app runs on one Muse with no strap.
