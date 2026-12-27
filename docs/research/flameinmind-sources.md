# FlameInMind: sources and how our pipeline follows them

3 December 2026. What Patrick Botte and Dan Winter describe for FlameInMind (iOS, Muse), where we
read it, and how `crates/hb-engine/src/cascade.rs` (the five-stage fast branch) follows it. Where
their own description differs from the five-stage write-up the owner pasted, we follow Patrick.

## Sources read

- flameinmind.com, home page (the richest source on the method): http://www.flameinmind.com/
- IN THE FLOW 4-channel page: http://flameinmind.com/intheflow.html
- Life force / pyramid page (the 7.29 Hz ladder): https://www.flameinmind.com/lifeforce/
- Outer vision page: https://www.flameinmind.com/outervision/
- Lucid brain page: http://www.flameinmind.com/lucidbrain/
- Brain-heart link and brain flow pages: craniosacral-app.com/flameinmind/brain-heart-link.html,
  craniosacral-app.com/flameinmind/brain%20flow.html (linked from the home page)
- itHRVe heart coherence (the exact 2nd-order FFT recipe, for the heart): http://hrv-app.com/coherence.html
- Class listing: https://www.learnitlive.com/Class/FlameinMind.com-new-IN-THE-FLOW-4ch-EEG-w/-Patrick-Botte/12498
- App Store listing (id1257645702)
- Help files hub, http://www.flameinmind.com/help/, and its PDF manuals (read 3 December 2026):
  BRAIN_WAV_DISPLAY_EN.pdf, BRAIN_SETTINGS_EN.pdf, SENSORSEN_MANUAL.pdf, SNDGENEN3_MANUAL.pdf
  (https://www.flameinmind.com/help/...). The Keynote slideshow pages there have no readable text.

Quotes below came through a fetch tool that summarises pages: faithful extracts, not byte-exact.

## Videos

**Update, 27 December 2026:** the transcripts have been read. See `flameinmind-videos/README.md`. Tolerance
and window are still never stated in them. The infrasound video is bZG1bwp8Cnw, not W4jQqLGJAG4.
The rest of this section is the 3 December state.

YouTube refused transcript access from the build machine, and no transcript mirror carries these
videos (searched 3 December 2026), so there are **no timestamps yet**. When the transcripts are pasted
in, add timestamps here and check each "not specified" line below. Most needed, in order:
5AhpVpXKcDQ (IN THE FLOW: electrodes, bands, formula), HDLDHkPzW1g (golden vs octave, tolerance,
window), W4jQqLGJAG4 (brain-heart infrasound: EEG band and coupling statistic).

- 5AhpVpXKcDQ, "Patrick Botte IN THE FLOW 4ch.Brainwave Biofeedback: flameinmind.com w/Dan Winter"
- HDLDHkPzW1g, "Will I Get BLISS? Brainwaves vs Heart- Deep Dive, Flameinmind.com with Patrick Botte & Dan" (listed on the home page as "Patrick Botte: Focus on Brainwaves and In the Flow (front vs rear brain)")
- W4jQqLGJAG4, linked on the home page as "FlameinMind 3 New MEASURING The Heart-Brain Connection Infrasound"
- Also linked, unchecked: lYek5Dv5Rwk ("FLAMEINMIND session Brain waves and FLOW"), S8mLEoBBgGk ("Heart/Brain Biofeedback: Harmonic Keys with Patrick Botte"), D_pb9xD30hE ("Understanding Heart Coherence and Stress Measurement"), Kd7oIHggoeo ("How itHRVe Measures Heart COHERENCE"), Z3L3aOiyt5g ("Recording of a meditating state showing Heart-Brain link").

## From the help manuals (3 December 2026)

Quoted from the manuals (through a fetch tool, so close extracts, not byte-exact):

- Channels: the analysis uses raw data from the "left & right ears sensors" (TP9, TP10)
  (BRAIN_WAV_DISPLAY_EN.pdf). **Our cascade averages all four channels; this differs.** The
  2-channel ear-only spectrum is a candidate setting for the calibration sweep.
- Three analyses (BRAIN_WAV_DISPLAY_EN.pdf): peaks in the frequency domain; "the symmetry in the
  frequency domain of the first spectrum"; "A third analysis searching for Phi & Octave ratios between
  the peaks in the spectrum". BRAIN_SETTINGS_EN.pdf: "The symmetry analysis is done regarding to the
  shape of the second order power spectrum." This matches our `cepstrum_primary` (2nd-order spectrum of
  the first), and confirms golden and octave are both scored between peaks.
- Ladder anchor (help hub): "this takes your alpha peak marking and displays where golden raio should
  be in Beta / Theta etc." with alpha "about 7-12 hertz". Confirms anchoring on your own alpha peak
  (our `ladders[0]`). 7.29 Hz does not appear in the app's help.
- Noise: "A correct fit shoud gives a noise lower than 10%" (SENSORSEN_MANUAL.pdf). How noise is
  computed is not given.
- Sounds (BRAIN_SETTINGS_EN.pdf): sounds on blink or jaw clench, on an alpha peak (left and right played
  to each side), on high symmetry "between the two hemispheres", on Phi ratios, on Octave ratios, and on
  the "best relationship between Phi ratios, Octave Ratios & brain symmetry". Blink and jaw clench can
  "cancel the brain analysis" (our blink freeze and muscle gate). No thresholds or volumes are given.
- Heart: optional Polar chest strap; Mayer wave "0.1hz ... THE most important" (SNDGENEN3_MANUAL.pdf).
- Not in the help: tolerance, FFT window, cepstrum by name, coupling statistic, power factor, the
  4-channel electrode map.

## Point by point

| Topic | What the sources say | What we do |
| --- | --- | --- |
| Golden ladder anchor | Home and outer vision: "the golden ratio (vs alpha frequency) harmonics have blue lines, the octave harmonics are pink"; harmonics "cascade from the alpha frequency key signature by BOTH octave and golden ratio"; "optimally the adjacent peaks will be GOLDEN RATIO in frequency". The fixed 7.29 Hz ladder ("pure phase conjugate frequency cascade 7.29 Hz times golden ratio powers", "7.83 / 7.29 Schumann actual vs theoretical") is on the pyramid page, not the app pages. | The ladder anchored on **your own alpha peak** is first (`ladders[0]`, name `iaf`). The golden chain scores the ratio between your own neighbouring peaks. The 7.29 and 7.83 Hz ladders are kept beside it (`a`, `b`). Note: Planck frequency (1/5.391e-44 s) divided by phi^203 is 6.98 Hz, not 7.29 Hz; 7.29 Hz is Dan Winter's own figure. |
| Chain depth | "3 to 5 EEG harmonics accurate lock to golden ratio frequency signature"; "organizes up to 3 to 5 coherent harmonics in series". | Longest chain by dynamic programming; index rises with chain length (lambda 0.65). |
| Tolerance | Not specified. | `cascade_sigma_phi` 0.05 golden steps (about 2.4 % in ratio); a link needs under 2 sigma. Chance by surrogates through the same code. |
| 2nd-order spectrum | Home: "2nd order FFT / cepstrum internal brain COHERENCE"; "amplitude of primary peak of 2nd order spectra = INTERNAL BRAIN COHERENCE". Heart recipe (hrv-app.com): the first FFT's output is the input of a 2nd FFT; "the amplitude of the first major peak of this septrum, between .4 and 1.2 Hz is the new measure of coherence". A caption marks octave (red) and golden (green) lines on that display. | `cepstrum_primary`: the primary peak of the 2nd-order spectrum of the confirmed peaks (the strongest additive spacing, 1 to 20 Hz), with chance. Plus the pasted spec's log-golden cepstrum at q = 1 (golden) and q = 0.694 (octave). |
| "Harmonic inclusiveness" | The phrase does not appear in anything read. | Not used as a label. |
| IN THE FLOW | "FOUR CHANNEL EEG, Front versus Back brain Compare"; "teach the FRONT BRAIN to relax and let the BACK BRAIN drive" (transient hypofrontality); "right left hemisphere comparison of phase lock and relative amplitude". Electrodes, bands and formula not specified. | Back = TP9, TP10; front = AF7, AF8. Left-right lagged sync (wPLI, chance by time shifts; PLV reported beside it) and amplitude balance in theta-alpha; flow = ln(back wPLI x back theta-alpha share / front high-beta share). |
| Noise check | "verify signal noise levels below 10%" after pairing; "Muse S is OK but data tests noisier". Definition not given. | Our noise figure is rho = power 30-100 Hz over 1-100 Hz per channel, with gamma flatness, combined in the soft gate. Thresholds are provisional until the recorder's real sessions. |
| Cascades together | Golden for bliss and peak moments, octave for "telepathic / rational moments"; inner vision when "BOTH octave and golden ratio". No alert for both is described; tone cues are tied to alpha power. | Golden and octave chains are always shown together with chance (rule 3). The combined state stays on the slow path. |
| Phase conjugate, implosion | Theory only. The one measured phase item is left-right phase lock. On the heart side, itHRVe's "Power Factor" is the phase shift "from heart voltage peak to blood pressure flow peak" read with a PPG. | No implosion score is invented. Power factor belongs to the brain-heart link (see below). |
| Brain-heart link | "Displays in real time the coupling between HRV (Heart / Breath) and Brain Infra Waves (lowest frequency part of EEG)"; "0.1 Hz rhythm ... Mayer wave"; "Infra Slow 0.1 Hz rhythms have also been found in some states inside the brain". HRV comes from a chest strap (Polar), finger or ear clip, not stated from the Muse PPG. The coupling statistic and EEG band are not specified. | Built in `hb-heart` (link module): heart series from the strap when present, else headset pulse; infra-slow EEG; phase locking and coherence with chance. Power factor is reported in both senses where data allows. |

## Where we keep our own method instead

- Slow path stays the measured reference: 8 s multitaper, chi-squared peak confirmation, tracks,
  integrated frequency, chance A and B. The cascade branch is the fast 2 s view beside it.
- Scalp synchrony uses wPLI (the shared FPz reference inflates PLV on every Muse); PLV is shown
  but does not drive anything.
- Octave-tier amplitude coupling (dPAC) is reported with its chance level, but the octave drive
  rests on 1:2 phase locking: an envelope at 2f cannot follow f's cycle without a band that
  contains f itself.

## Alignment with the video audit (3 December 2026, evening)

Following `flameinmind-video-audit.md`, which is now the source of truth:

| Audit point | Where in our code | Theirs or ours |
| --- | --- | --- |
| Golden and octave series stepped from the live alpha peak, peak-frequency ratios, 3 to 5 in series | `cascade.rs` `series`, frame `alpha_golden`, `alpha_octave`; drive the Eye and Octave uniforms | Method theirs; tolerance, scoring and chance ours |
| 7.29 and 7.83 Hz as landmarks only | `cascade_landmark_ladders` (off by default) | Theirs |
| EEG second-order spectrum, "% of symmetry in spectrum" | `cascade.rs` `second_order`, `hemispheres.spectrum_symmetry_pct` | Recipe theirs (power spectrum of the power spectrum); symmetry formula ours |
| Symmetry in alpha peaks and dominance | `hemispheres.alpha_sync`, `alpha_dominance` | Theirs; tolerance ours |
| IN THE FLOW: back over front size, alpha, theta, back cascade, summary | `in_the_flow`; the Shear uniform now follows the size ratio | Parts theirs; summary formula ours |
| Contact noise per sensor, under 10 % green | `emg[].noise_pct`, `noise_ok`; shown on the fit screens | Threshold theirs; formula ours |
| Log-phi cepstrum | Still computed, reported only, labelled ours on Depths; no longer drives anything | Ours (not FlameInMind) |
| Heart second-order peak, 1.0 head vs 0.6 heart, and its size | `hb-heart` `ceps.rs`, heart frame `second_order`; Heart lab "Head or heart" | Reading theirs; input signal and axis unit ours (not published) |
| Brain-heart display: HRV infrasound by FFT and inverse FFT, back-brain infra-wave at 180°, dual LF spectra | `link.rs` `display`, `brain_f_lf`; `link_back_only`; drawn on the Depths link card | Theirs; the Muse pulse path, envelope blend and movement gate stay ours |
| Power factor as phase alignment near 0.1 Hz | `power_factor` = PLV cos(phase), `link_phase_opt_rad` 0 (the inverted brain plot means raw in-phase) | Theirs; chance level ours |
