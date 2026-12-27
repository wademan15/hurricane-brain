# Signal engine specification

Status: draft 1, 20 November 2026, amended by the milestone review of the Rust engine on the same date (sections 6.2, 6.4, 7, 8.4, 8.5, 9 and 14; each amendment is marked "Review"), and then by the decisions taken on the bake-off report and the whole-app fake test (sections 3, 5, 6.5, 6.6, 8, 9, 10, 11, 14 and 15; marked "Decision"), and then by the team review of 1 December 2026 (sections 6.6, 7, 8.1, 8.5, 9, 10.3, 13 and 14; marked "Team review"), and then by the harmony indicator of 3 December 2026 (sections 1, 8.7, 9, 9.1 and 14). Awaiting the owner's approval (roadmap gate 1).
Owner of this document: the signal architect. Changes go through a pull request reviewed at the Fable tier.

This document says what the signal engine must measure, what it must output, which methods are candidates for each stage, and how we will choose between them by testing. It is written so that an implementer can build the engine without redesigning it.

Words used in a fixed sense:

- **Must** is a requirement. A build that breaks it does not ship.
- **Provisional** marks a starting value that the bake-off in section 10 is expected to change. Every provisional number lives in the table in section 14 and nowhere else in code.
- **Null** means "not measured". It is a distinct value in every output. It is never replaced by zero, by the last good value, or by a guess.

## 1. Purpose and scope

The engine turns raw headset samples into one stream of measurements. The sound, the hurricane, the training logic and the session record all read that stream and nothing else. The engine is written in Rust, compiled to WebAssembly for Chrome, and checked against a Python reference lab.

In scope: signal conditioning, artifact gating, spectra, confirmed peaks, peak tracking, golden ratio and octave alignment with chance levels, cascades, harmony (the phase lock of three bands, 8.7), hemisphere and front-back comparisons, band summaries, and the per-block statistics that training programs and user profiling need.

Out of scope here: the Bluetooth link and packet decoding (device engineer), sound synthesis (sonification engineer), the shader (visualizer engineer), protocol content (training roles). Heart and breath measurements are in section 13. Brainwaves are built first and heart follows in the same build.

Owner's decision, 3 December 2026 (replaces the earlier exclusion): binaural, monaural and isochronic entrainment are allowed as one optional feature, "Reinforce", off by default. It never leads: a beat may only be added to the sound of a state the engine has already confirmed in silence, at the rate the engine measured. The app stays biofeedback first. Section 16 sets out what the engine must do so that it never measures its own beat.

## 2. Rules that cannot be broken

These come from the owner's requirement that everything seen and heard is authentic.

1. **Measured or null.** Every output field is either computed from samples that passed gating, or null. No field is ever synthesized, extrapolated past its stated hold time, or animated.
2. **Every number carries its evidence.** Each measured value comes with an uncertainty, the time span of the data behind it, and a validity reason when it is null.
3. **No peak without confirmation.** The largest bump in a band is not a peak. A peak exists only after it passes the confirmation test in section 6.3.
4. **Chance is always alongside.** Golden ratio alignment is never reported without octave alignment and the chance level computed by the identical procedure.
5. **The null goes through the same pipeline.** Any surrogate or chance calculation uses the same code path, the same search and the same thresholds as the real measurement, so that every "best of several" choice is paid for.
6. **Deterministic.** The same recorded session produces the same output, bit for bit, every time, live or replayed. Random numbers are used only for surrogates and come from a seed stored in the session.
7. **Raw is kept.** Every session stores the raw samples and the engine version and parameter set, so any moment can be re-analysed later with a better method.
8. **Smoothing is declared.** Any smoothing or fade between a measurement and what the user perceives has one named time constant, visible in settings and recorded in the session.

## 3. Inputs

The engine receives decoded, timestamped samples from the device layer. It does not know which headset model produced them beyond the stream description.

| Stream | Rate | Channels | Notes |
| --- | --- | --- | --- |
| EEG | 256 Hz nominal | 4 (TP9, AF7, AF8, TP10) on Classic headsets. 4 or 8 on Athena. | Microvolts, as floats. Reference near the centre of the forehead. |
| Motion | about 52 Hz | 3 accelerometer, 3 gyroscope | Used only for artifact gating. |
| Optical pulse (PPG) | 64 Hz | up to 3 | Section 13. |
| Chest strap | per beat | beat-to-beat intervals | Section 13. Polar H10 first. |

Requirements on the device layer, restated here because the engine depends on them:

- **One clock.** Sample times are reconstructed from the sample count and the packet sequence numbers, anchored to the first packet. Arrival times are used only to detect drift. This is required for Athena, whose EEG packets carry no usable timestamps, and we use it for all models so they behave the same.
- **Gaps are reported, not hidden.** A lost packet arrives at the engine as an explicit gap with its length in samples.
- **Stream description.** Each stream declares its channel names, units, nominal rate and bit depth. The engine works from channel names, so 4 and 8 channel headsets use the same code.

Gap handling in the engine (provisional): a gap of at most 12 samples (one Classic packet, about 47 ms) is filled by linear interpolation and marked "repaired". A longer gap is marked invalid. A window with more than 2% repaired samples or any invalid sample is not analysed.

Decision: two changes. A lost sample is a lost sample however it reaches the engine: a jump in the sample index, or a row in which no channel holds a number (the lab's fixtures mark lost packets that way). Both are the same gap and get the same repair. Before, rows without numbers were voided one at a time and never repaired, and 1% packet loss in a fixture left 67% of windows without a spectrum. And the repaired limit is 4%, not 2%: at 1% loss an 8 s window holds 1.7 lost packets on average and 4 or more (over 2%) in 9% of windows, so the 2% limit could not meet the 1% mark in 10.3 G; at 4% (7 packets) it is 0.2% of windows. Two packets lost in a row (24 samples) are still not repaired, and the windows that hold that hole give no spectrum: about 8 s once in 8 minutes at 1% loss.

A clock error between headset and host scales every frequency by the same factor. Ratios are unaffected. An error of 0.1% moves a 10 Hz reading by 0.01 Hz, which is well inside our precision.

## 4. Pipeline overview

```
raw samples
   │
   ▼
[5] conditioning ──► signal quality per channel
   │
   ▼
[5] artifact gating ──► validity mask (which samples may be used)
   │
   ├──────────────► [6] SLOW PATH, 4 updates a second
   │                    spectrum ─► background fit ─► confirmed peaks ─► peak tracks
   │                                                                        │
   │                                                                        ▼
   │                                              [8] ratios, cascades, chance levels
   │                                                                        │
   └──────────────► [7] FAST PATH, 32 updates a second                      │
                        follows each confirmed peak: frequency, strength    │
                                        │                                   │
                                        ▼                                   ▼
                              [9] measurement frames ──► sound, hurricane, training, recorder
```

Two speeds are needed because precision and speed pull against each other. Telling a golden ratio step from a nearby ratio needs long windows. Driving a tone that feels connected to the brain needs a delay of a fraction of a second. The slow path decides what is real. The fast path is only allowed to follow what the slow path has confirmed.

## 5. Conditioning and artifact gating

### 5.1 Conditioning

Per EEG channel, in this order:

1. Gap repair and marking (section 3).
2. High-pass at 0.5 Hz to remove drift (provisional; delta training needs content down to 1 Hz).
3. Mains notch at 50 or 60 Hz. The engine detects which is present from the spectrum in the first seconds and the user can override. The mains line and its neighbourhood (±2 Hz) are excluded from peak search and from the background fit.
4. Notches 0.2 Hz wide on the headset's own electronic lines (`device_lines_hz`). Real Muse 2, Muse S and Athena recordings all carry them, at the same frequencies whoever wears the headset, and before December 2026 they were confirmed as beta and gamma rhythms. Evidence and before and after: `docs/research/real-recordings.md`. A real rhythm there is at least several times wider than the notch and is still found.

Filters must be causal, with a documented delay that is compensated in the timestamps. The slow path may use the unfiltered signal with detrending if the bake-off shows it is cleaner.

### 5.2 Signal quality

Per channel, updated once a second, each with a measured value and a pass or fail:

- Contact: mains line amplitude and broadband variance. A loose dry electrode shows large mains pickup and slow drift.
- Range: fraction of samples at or near the converter's limits. Flat or railed signal fails.
- Plausibility: amplitude over the last second within the range of scalp EEG (provisional: standard deviation between 1 and 100 µV after conditioning).

A channel that fails is excluded from everything until it has passed for 3 seconds in a row (provisional).

### 5.3 Artifact gating

Gating produces a validity mask per channel and a reason code. Candidate detectors, all to be tuned on recorded artifacts in the bake-off:

| Artifact | Where it shows | Detector (provisional) |
| --- | --- | --- |
| Blink, eye movement | AF7 and AF8, large slow deflection, delta and theta range | Amplitude step above a threshold scaled to the channel's own running median, frontal pair moving together |
| Jaw, forehead, neck muscle | All channels, broadband above 20 Hz | Power between 65 and 95 Hz against the channel's own resting level (6 dB over its median). Decision: the first build used 30 to 45 Hz and gated genuine beta and gamma rhythms as muscle (bake-off, set E). Muscle is broadband and a rhythm is not, so the band above the tracked range tells them apart. Unverified on a real headset: this needs the headset to pass 65 to 95 Hz |
| Head movement | Any | Accelerometer and gyroscope energy above the resting level. Decision: the resting level is the 25th percentile of the first minute, not its median, so movement that starts early is not taken as rest |
| Electrode pop or shift | One channel | Single-channel step with no partner |

Rules:

- A flagged stretch is padded on both sides (provisional: 250 ms) and removed from analysis.
- The slow path computes its spectrum only from clean stretches inside its window, and needs a minimum clean fraction (provisional: 60%) and a minimum longest clean stretch (provisional: 2 s). Otherwise its output is null with the reason.
- Thresholds scale to the person's own resting signal, measured in the baseline minute, and never loosen during a session to "find" signal.
- Delta (1 to 4 Hz) results are flagged as low confidence whenever the frontal channels show eye activity in the window. On a Muse, waking delta is mostly eyes.

### 5.4 Children

The owner measures children as well as adults. What differs, and what the engine does about each (all of it unverified against recordings of children, which we do not have yet):

- **A slower alpha rhythm.** A young child's posterior rhythm sits near 6 to 8 Hz and reaches the adult 10 Hz around the age of ten (textbook values, recalled, not checked against a source in this review). With the fixed band labels such a rhythm is called theta. Nothing in peak confirmation, tracking, ratios or cascades uses band names, so the measurements are unaffected. Three things do use the bands: the labels on screen, the band summaries, and the placement of chance A surrogates. All three follow the individual alpha frequency when one is set (the bands become delta up to 0.4 of it, theta 0.4 to 0.8, alpha 0.8 to 1.2). So for a child the individual alpha frequency must be set, from the baseline minute, before band-based training or the chance level is read. Band summaries over the fixed edges are output as well (`bands_fixed`), so sessions can still be compared.
- **Larger amplitudes.** Children's EEG is larger than adults'. The gating thresholds for blinks, steps, muscle and movement are all multiples of the person's own reference levels, so they scale by themselves. The one adult-only constant is the plausibility limit in 5.2 (standard deviation over 100 µV fails the channel). The "child" preset raises it to 200 µV (provisional).
- **More movement.** Movement is gated against the person's own resting level, taken as the 25th percentile of the first minute so that a child who is moving from the start does not set a high reference. The cost is honest: more of the session is gated, and the display says so. The blink and muscle references are still medians of the first minute, and a first minute full of artifacts raises them (see 5.3); for a restless child the baseline minute should be repeated until it is calm.
- **Shorter sessions.** The "quicker" response setting (section 15) suits short attention, with its stated cost in precision.

No threshold is loosened for a child to make structure appear. A child's session with too little clean signal reads as null, with the reason.

## 6. Slow path: spectrum and confirmed peaks

Runs every 250 ms on the most recent window of each usable channel.

### 6.1 Spectrum

- Window length: 8 s (provisional), with 4 s offered as a faster, less precise setting.
- Estimator candidates (section 10): multitaper, Welch averaging, and irregular resampling.
- Analysed range: 1 to 45 Hz for peak finding. The displayed spectrum may extend higher, but nothing above 45 Hz is scored, because on dry forehead electrodes that range is dominated by muscle.
- Outputs per channel, plus three composites: temporal pair (TP9, TP10), frontal pair (AF7, AF8), and all clean channels. A composite is the mean of its clean members' spectra and is null if no member is clean.

Know the statistics of the estimator. If a spectrum value is an average of K independent estimates (K tapers or K non-overlapping segments), then estimate ÷ truth follows a chi-squared distribution with 2K degrees of freedom, divided by 2K. This is what makes a confirmation test possible. For an 8 s window with a half-bandwidth of 0.5 Hz, a multitaper estimate has K = 7. For 4 s it has K = 3.

### 6.2 Background

EEG power falls with frequency roughly as 1/f^χ, with no rhythm needed. The engine fits this background in log power against log frequency over 2 to 45 Hz, using a robust fit that ignores the bins sitting above the line (iterate: fit, drop bins above the fit by more than a threshold, refit). It reports the exponent χ, the offset, and the fit error. If the fit error is above a limit, the spectrum is unusable and everything downstream is null.

The "flattened spectrum" is the spectrum divided by the fitted background. A flat line at 1 means no rhythm.

**Review: the background is a curve, not a straight line.** A real spectrum is rarely one power law from 2 to 45 Hz. It has a knee, an amplifier noise floor, and filter edges. The height test in 6.3 is steep: where the fitted background is 10% too low, false peaks are about four times as frequent. Measured on background-only noise with a straight-line fit, against a stated 1% per window:

| Background | False peaks per window, straight line | Quadratic (adopted) | Cubic |
| --- | --- | --- | --- |
| 1/f, exponent 1 to 2, or white | 0.25 to 0.35% | 0.3 to 0.4% | 0.10 to 0.15% |
| Knee at 5, 10 or 15 Hz | 1.5%, 3.8%, 29% | 0.35 to 0.45% | 0.15 to 0.25% |
| 1/f^1.5 or 1/f² over a noise floor | 4.3%, 12% | 0.35% | 0.15 to 0.20% |
| Low-pass edge at 30 Hz | 11% | 1.6% | 0.50% |
| High-pass edge at 4 Hz | 5% | 1.9% | 0.30% |

Through the whole engine the straight line confirmed tracks in 14% of frames on 1/f² over a noise floor (112 tracks in 40 minutes of pure noise), most of them below 3 Hz, where the line was extrapolated below its fitted range. Persistence does not protect against this, because a misfit sits at the same frequency in every window. With either curve the engine confirmed no track in 40 minutes of noise of each shape.

So the fit has two stages:

1. The robust power law, as above. Its exponent and offset are the ones reported in the frame: they describe the best single power law.
2. A robust polynomial in log power against log frequency (provisional: a quadratic, 3 coefficients), fitted the same way, starting from the bins the power law kept. Outside the fitted range the curve continues as a straight line along its tangent. Nothing is extrapolated as a polynomial. The spectrum is flattened by this curve, and the fast path and the muscle measure read the background from it.

Both stages model the estimator's own smoothing and the high-pass filter, and set their level so that the median of the flattened spectrum over the bins the robust fit kept is the median the chi-squared law in 6.1 has once cut off at the drop limit.

Decision (second fake test): the level is set from the kept bins, not from all fit bins. The median of all fit bins is robust to a few peak bins only. Five or six rhythms at 12 dB lift a third of the bins between 2 and 45 Hz; the level then came out 15 to 25% high, every valley between the rhythms read as under the background, and the lack-of-fit test below refused the fit. On six planted rhythms (three seeds, 120 s) 74% of site spectra were null with reason "bad fit"; on one lab recording with a golden ratio chain and an octave chain, 141 of 210. After the change: 0.5%, and 1 of 210. On background alone little moves: false peaks per window 0.40 to 0.48% for power laws, a knee at 5 or 10 Hz and noise floors (0.36 to 0.41% before), 0.69% for a knee at 15 Hz (0.80%), against a stated 1%; with a filter edge inside the fitted range 1.6% (low-pass at 30 Hz, 1.2% before) and 2.9% (high-pass at 4 Hz, 2.3% before), the known shortfall of the quadratic, a little larger. No track was confirmed in 40 minutes of any of these shapes, as before.

What this costs, measured, and still open: the old level was also what kept a broad muscle hump out. A hump from 25 to 45 Hz lifted the level, the lack-of-fit test refused about half the windows, and in the others its ripples stayed under the height threshold. With the level set from the kept bins those windows are fitted, and the ripples on the hump are confirmed as peaks near 33 Hz: on synthetic humps (Gaussian at 35 Hz, 6 Hz standard deviation, band-limited, on top of a 10 Hz rhythm) a track that is no rhythm is present in 3 to 17% of frames at a 3 µV hump and 40 to 50% at 6 µV, against 0 to 4% before. No golden ratio or octave state came on in any of them. Real muscle activity is broadband and also raises 65 to 95 Hz, where the gate of 5.3 catches it; the lab's jaw clench recording got better, not worse (stray-track frames 135 before, 21 now). But a hump that stays under the gate is now a possible false track, and the width test of 6.3 does not catch it, because a ripple on a hump is as narrow as a rhythm. A test of the level beside the peak was tried and rejected: it cannot tell a hump from several real rhythms 2 Hz apart, and removed them (the both-cascades recording fell from 164 frames in the combined state to 0). This needs a rule of its own and is the first open item of this section.

The fit error has two parts, and either one makes the site null with reason "bad fit":

- The residual of the kept bins (provisional limit: 3 times the expected spread).
- **Lack of fit.** The first part cannot see a background the model does not follow, because the robust fit has already dropped what sits above it. So the flattened spectrum is averaged over blocks 2 Hz wide (the median within each block), and the spread of the block values is compared with what estimator noise alone gives. Provisional limit: 1.25, which pure background exceeds in under 0.1% of windows.

Why a quadratic and not a cubic: a curve can bend into a broad rhythm, most easily near the bottom of the fitted range, and the more freely it bends the more rhythms it swallows. Measured with three planted rhythms (5.3, 10 and 19 Hz) through the whole engine, as the fraction of frames in which each has a confirmed track:

| Rhythms | Straight line | Quadratic | Cubic |
| --- | --- | --- | --- |
| 10 dB, 0.5 Hz wide | 100% | 100% | 100% |
| 10 dB, 1 Hz wide | 100% | 100% | 17%, 95%, 100% |
| 6 dB, 0.5 Hz wide | 36%, 61%, 77% | 40%, 43%, 68% | 10%, 32%, 70% |
| 6 dB, 1 Hz wide | 18%, 54%, 88% | 19%, 20%, 66% | 0%, 4%, 83% |

The cubic fails test A outright (a 10 dB theta rhythm 1 Hz wide is confirmed 17% of the time). The quadratic keeps every 10 dB rhythm and holds the false-peak rate under the stated 1% for power laws, knees and noise floors. It does not fully absorb a filter edge inside the fitted range (1.6 to 1.9% per window, against 5 to 11% for the straight line). If a headset turns out to have such an edge, the edge belongs in the conditioning model beside the engine's own high-pass, where it costs nothing. The number of coefficients is in section 14. Note also that none of these variants reaches the 6 dB pass mark of 10.3 (80% of planted peaks confirmed); that was already so before the review, and it follows from splitting α_peak across seven sites and one try per 1/T of search range.

### 6.3 Peak confirmation

A candidate peak is a local maximum of the flattened spectrum. It becomes a **confirmed peak** only if all of the following hold:

1. **Height.** Its flattened height exceeds the threshold at which pure background would produce such a maximum anywhere in the search range with probability below α_peak (provisional: 1% per window). The threshold comes from the chi-squared law in 6.1 with a correction for the number of independent frequency bins searched, and is then verified by simulation on background-only noise.
2. **Width.** Its width at half height is between the estimator's own resolution and 6 Hz (provisional). Narrower is a line artifact, such as mains leakage or a device tone. Wider is a shelf, not a rhythm.
3. **Persistence.** It is present in at least 2 of the last 3 non-overlapping windows (provisional), at a frequency consistent within its uncertainty.
4. **Not an artifact band.** It does not coincide with a stretch that gating marked, and is not within the excluded mains zone.

A peak that stops passing is dropped after a hold of 2 s (provisional). During the hold it is marked "fading" and its fast-path output is still measured, never frozen.

### 6.4 Frequency precision

For each confirmed peak the engine reports a centre frequency and a standard error.

- Centre frequency: centroid, above half height, of the peak's power above the background, smoothed as described under "Decision (second fake test)" below.
- Standard error: jackknife over the tapers or segments, plus the rhythm's own wander within the window (same decision).

**An important correction to the plan.** The plan assumed 4 to 8 s windows give about 0.1 Hz precision. A quick simulation (`lab/precision_and_chance_sketch.py`) says that is too optimistic for realistic brain rhythms, which are 0.5 to 2 Hz wide and wander. With a simple centroid estimator and a strong rhythm, 10 dB above background:

| Window | Rhythm 0.25 Hz wide | 0.5 Hz wide | 1 Hz wide |
| --- | --- | --- | --- |
| 4 s | 0.41 Hz | 0.33 Hz | 0.57 Hz |
| 8 s | 0.12 Hz | 0.19 Hz | 0.40 Hz |
| 30 s | 0.06 Hz | 0.10 Hz | 0.19 Hz |

Widths are the standard deviation of the rhythm's spectral shape. Weaker rhythms are worse, and below about 6 dB the estimate sometimes jumps to a noise bump altogether, which is why confirmation in 6.3 comes first. A better estimator will improve these somewhat, but the limit is physical: a rhythm that is 1 Hz wide does not have a centre defined to 0.1 Hz in 8 seconds.

Consequences, which shape the rest of this document:

- A single 8 s window can tell a golden ratio step from an octave. Those differ by 21%.
- A single window usually cannot tell 1.618 from 1.55 or 1.70. That needs about 30 s of steady signal.
- So each peak carries an **integrated frequency**: the running mean of its window estimates over an integration time (provisional: 30 s), with its own standard error. Ratio scoring uses the integrated frequency. Alignment is therefore a slowly changing quantity, on the scale of tens of seconds. This suits the owner's requirement for sound that warms slowly, and it must not be hidden by making the display twitchier than the measurement.

**Review: how the integrated standard error is formed, and how well it is calibrated.** Measured against planted rhythms at 10 dB in 8 s windows:

- The jackknife error of one window is not calibrated. For rhythms 0.25 Hz wide it is about 1.7 times too large (actual error 0.08 Hz, reported 0.14 Hz). For rhythms 1 Hz wide it is 1.6 to 1.8 times too small (actual 0.38 Hz, reported 0.24 Hz), because the centroid follows the tallest lump of a lumpy peak and the tapers are not independent draws of which lump is tallest. At 4 s it is up to 2.4 times too small. The window error is still reported, and is used only where a floor of 1 Hz applies beside it (track joining).
- Slow windows that overlap are not independent. Estimates taken every 250 ms from 8 s windows over 30 s are worth (30 + 8) / 8 = 4.75 independent ones, not 121.
- A mean weighted by 1 / error² is worse than a plain mean here, because the weights come from noisy seven-taper errors and favour windows whose error happens to come out small. With the weights the actual error was 20 to 30% larger.

The integrated frequency is therefore the plain mean, and its variance pools two estimates: v1 = mean(window error²) / n_eff from the windows' own errors, and v2 = mean((f − mean)²) / (n_eff − 1) from the scatter of the estimates, where n_eff is the number of non-overlapping windows spanned. The result is (ν v1 + (n_eff − 1) v2) / (ν + n_eff − 1) with ν = 0.5 (provisional). While the estimates span less than two windows there is no scatter, and the window error is doubled (provisional), which covers its worst measured shortfall.

| Rhythm width | Actual error ÷ reported, before | After |
| --- | --- | --- |
| 0.25 Hz | 0.9 to 1.1 | 0.6 to 0.9 |
| 0.5 Hz | 1.1 to 1.4 | 0.65 to 1.0 |
| 1 Hz, 10 dB and above | 1.2 to 1.6 | 0.8 to 1.25 |
| 1 Hz, 6 dB | 1.4 to 2.7 | 0.8 to 1.3 |

**Decision (second fake test): where a peak is, and where its centre is.** One 8 s spectrum of a rhythm 1 Hz wide is jagged: seven tapers leave each bin 38% uncertain. "The bins above half the tallest bin" was then one lump of the rhythm, not the rhythm. A 20 Hz rhythm 1 Hz wide became two tracks near 19.2 and 20.5 Hz, neither at its centre, and the octave step from 10 Hz was lost; on four synthetic recordings there was exactly one track at 20 Hz in 39% of frames. Now:

1. The height test of 6.3 is made on the unsmoothed spectrum, as before. Its false-peak rate is unchanged.
2. A peak that passes is located on the power above background smoothed with a triangle whose half-width is the larger of 0.4 Hz and 6% of the frequency (provisional). Region, half height, centroid and the jackknife all use the smoothed peak. Rhythms are wider at higher frequency, so the smoothing is too.
3. Smoothing must not join what the spectrum shows apart. If the unsmoothed spectrum inside the smoothed region has a valley deeper than estimator ripple makes between two bins of one rhythm (the ratio of two chi-squared values, level 1%), the candidate is located without smoothing. Measured, this rule changes little (cascade steps on the both-cascades recording in 300 frames with it and 279 without); what keeps neighbours apart is mostly the size of the smoothing. With a half-width of 1 Hz, rhythms at 8.09 and 10 Hz were read as one peak near 8.5 Hz.
4. The narrow width limit of 6.3 is judged on the unsmoothed peak. The reported width is the larger of the unsmoothed width and the smoothed width with the smoothing taken out.
5. The window's standard error. The taper jackknife measures the estimator's noise. It cannot see the rhythm's wander inside the window, because all tapers look at the same 8 s. A rhythm of spectral standard deviation σ seen for T seconds has about 1 + 2√π σT independent stretches, so its realised centre is off by σ ÷ √(that), and this is added in quadrature (σ from the measured width, without removing the estimator's broadening, which errs wide for a narrow rhythm). Without it the smoothed centroid's error read 2 to 3 times too small against planted truth. The old, unsmoothed jackknife was inflated by its own jitter and happened to cover the wander.

Measured after the change, 10 dB, 8 s windows, 120 windows per case: actual error ÷ reported window error 0.7 to 0.8 for rhythms 0.25 Hz wide, 1.0 to 1.15 at 0.5 Hz, 1.4 to 1.7 at 1 Hz (so still too small for broad rhythms, as before the change); integrated error 0.8 to 1.0 at every width, with 1 to 6% of errors beyond two standard errors. One track at 20 Hz in 93% of frames (39% before), its integrated error 0.10 Hz rms.

Still open, found in this round and not fixed: on three recordings a rhythm planted at 7.89 Hz reads 0.11 to 0.12 Hz low in the integrated frequency for the whole recording, with a reported error of 0.05 to 0.08 Hz. It was so before this change too (0.106 Hz). The planted truth here is the carrier's frequency path, and other planted frequencies do not show it (8.09 Hz reads within 0.02 Hz), so I do not know the cause. A 1.4% bias is enough to move a ratio of 1.54 towards the golden ratio, and it must be found before the near-miss numbers of 8.4 are relied on for more than these recordings.

Still open from the review: for rhythms 1 Hz wide and wider the centre itself is biased, by about +0.1 Hz at 5 Hz in the integrated value and by up to −5% in single windows for rhythms 1.5 Hz wide. The reported error does not cover a bias. The centre estimator (the first candidate list in 10.1) has to be settled in the bake-off with this as a test. The reported peak width has the same cause and reads about 1.2 Hz for a rhythm whose true width at half height is 2.4 Hz.

### 6.5 Peak tracks

Peaks are linked across windows into tracks so that "the alpha peak" has a stable identity. A new window's peak joins the track whose integrated frequency is nearest, if within the joining distance: 3 standard errors or 1 Hz, whichever is larger, and never more than the larger of 1 Hz and 8% of the frequency (provisional). Each track has an id, a birth time, its history of frequency, height and width, and its integrated frequency. Two tracks are merged, and the event recorded, only when the tracks themselves have converged: their integrated frequencies are within the joining distance of each other, and one peak serves both. A track that splits, such as a double alpha peak, becomes two tracks.

Decision: a track that ends resumes. Real rhythms wax and wane. A rhythm that fades fails persistence, and its track ends after the hold time; when it returned it used to be a new track with a new id, starting again from one window's uncertainty. On the lab's 120 s cascade recordings each planted rhythm went through 3 to 6 ids, pairs were unresolved most of the time, and the three-member cascade was in the aligned state in 14 of 480 frames. Now a peak confirmed within the joining distance of a track that ended less than 30 s ago (provisional, equal to the integration time) continues that track: same id, its window estimates of the last integration time (the pause simply contributes none) and its history. While the rhythm is away the track is not output: no confirmed peak, no track. With this change (and the state rule of 8.4) the same recording is in the state in 75 of 480 frames and the five-member one in 294.

Decision (second fake test): the joining distance has an upper limit, and a merge needs the tracks to have converged. Three standard errors with no limit reached 1.5 to 2 Hz for a broad or newly born track. With rhythms at 4.85, 6.2 and 7.85 Hz a track hopped from one rhythm to the next (one read 3.1, then 4.9, then 6.7 Hz), and an older track with no peak of its own in a window took a neighbour's peak and the neighbour's track was merged away. The golden ratio chain in that recording had a step in 8 of 480 frames. A peak was also matched against the track's last window, which wanders more than the track does; it is now matched against the integrated frequency. After the change every track in that recording stays within 0.5 Hz of its own rhythm, and on the synthetic test (four rhythms, three seeds) no track moves more than 0.9 Hz in its life.

Tracks are named by frequency only. Band names (delta 1 to 4, theta 4 to 8, alpha 8 to 13, beta 13 to 30, gamma 30 to 45 Hz) are labels for display and training targets. They are never used to force one peak per band.

### 6.6 The harmonic trap

A rhythm that is not a pure sine has harmonics. A 10 Hz alpha rhythm with a slightly pointed shape produces a real spectral bump at exactly 20 Hz. That is one rhythm, not two rhythms an octave apart, and counting it would make octave alignment partly fake.

For every pair of tracks whose ratio is within tolerance of an integer, the engine tests whether the upper one is a harmonic of the lower: the two frequencies move together over time at exactly that integer ratio, and their phases are locked (bicoherence, or phase locking of the upper track to the lower track's phase multiplied by the integer). A pair that passes is marked "harmonic". It is shown, it is excluded from octave alignment and from cascades by default, and the exclusion is a visible setting.

Decision (bake-off and fake test), replacing the first build's rule. The first build marked a pair when one window's locking was at least 0.7 and at least 0.3 above the locking of time-shifted copies, and dropped the mark 2 s after the last such window. It failed in three ways, each measured:

- A strictly periodic waveform is its own shifted copy, so its locking is as high after the shift as before and the excess is nil. A 4 Hz train of small pulses on the forehead was credited as an octave pair (4 and 8 Hz) in 513 of 720 frames.
- A real harmonic of a broad rhythm locks at 0.4 to 0.6 in one window, under the 0.7 limit, while the shifted copies sit at 0.2. On the lab's harmonic recording the mark was present in 111 of 360 frames, an octave step was credited in 173, and the octave state was on in 44.
- The candidate test used the alignment tolerance on one window's frequencies, which for a broad rhythm are off by more than 3%, so many windows were never tested at all.

The rule now:

1. **Candidate.** The upper track is a candidate harmonic of the lower when it sits inside the band where the harmonic would be (n times as wide as the lower rhythm) or within the error of the two centres, and never further than twice the tolerance from the integer ratio. The phase test is made at exactly n times the lower frequency.
2. **Evidence adds over time.** Each window gives a locking vector: its length is the locking and its angle is the phase at which the upper rhythm sits against n times the lower one's phase. A waveform's harmonic keeps that angle from window to window. Two rhythms that are not locked do not. The engine averages the vectors over the last integration time and marks the pair when unlocked rhythms would reach that length with probability at most 1% (judged against the shifted copies' level); the mark comes off when that probability rises above 20%. One decisive window (the old rule, or locking that survives the shifts) also sets the mark at once.
3. **Pending.** A pair at an integer ratio is kept out of octave alignment and cascades until 12 tests have been made (3 s). Until it has been tested it has not been shown not to be a harmonic. Decision (second fake test): only a pair that has been inside a harmonic's band can be pending. A window with the upper track outside the band counts against a pair that is already a candidate; it does not make one. In the build before, it did: every pair whose ratio rounds to 2 or more, which is every pair from 1.5 upward and so every golden ratio pair, was entered as "tested once", held out of the cascades as pending for 3 s, forgotten after 30 s and entered again. A steady golden ratio pair lost its step for 3 s in every 33, the state fell each time and waited out its dwell again: on a clean synthetic pair the state was on in 134 of 440 frames. Now 440 of 440, and the pair is never marked.
4. **Family.** Two harmonics of one fundamental (2f and 3f) are one waveform. Their pair is kept out of scoring too, so it cannot count as a 1.5 control pair or as anything else.

Measured after the change: the lab's harmonic recording is marked in 297 of 297 frames in which the harmonic is tracked, with no octave step and no octave state; the pulse train is marked in 656 of 657; synthetic harmonics of a wandering rhythm are marked in 100% of frames at moderate wander and 95% at strong wander (27% before). The cost: two independent rhythms an octave apart are marked in 0.6 to 0.8% of frames (4 of 16 files at some moment), and keep their octave step in 99%. Still open: "the two frequencies move together" is used only through the candidate band, not as a test of its own; and two rhythms that really are phase-locked at 2:1 are, by this rule, one waveform. The engine cannot tell those apart and says "harmonic".

Team review, December 2026: **the co-movement test replaces the marking rule above.** Octave chains are first class in this product, and the rule above failed them. On the simulator's octave chain (5, 10 and 20 Hz sinusoids, each wandering 0.4% on its own) all three peaks were confirmed and the screen read octave 0.00: within one 8 s window a slowly wandering sinusoid is its own shifted copy, so every window was "decisive" and both pairs were marked. Locking within a window, and the shifted copies of that window, cannot tell a harmonic from two steady rhythms. What tells them apart is movement: a harmonic does whatever its fundamental does, at exactly n times; an independent rhythm wanders on its own.

The test now belongs to a lower track and a multiple n (not to whichever upper track is confirmed in that band, so a harmonic that fades and returns as a new track keeps the test's data). Candidates are found as in rule 1. Each slow update adds four 1/16 s slots from the middle of the slow window (so successive updates tile time with no overlap), on one channel kept for the test's life: for the lower rhythm A = Σ|a_lo|e^{inφ_lo} and for the upper B = Σa_hi, both demodulated by one fixed clock at n times the lower frequency. Over the slots of the last integration time:

- **lock** = |Σ B Ā| / Σ|B||A|: how steadily the upper phase sits against n times the lower one over the whole span, amplitude weighted (the time-domain form of the bicoherence at (f, f) → 2f).
- **lock shifted**: the largest of the same with the upper slots shifted against the lower ones by 2 s or more, in 1 s steps (circularly). A shift keeps each rhythm's own steadiness and wander and breaks only their relation in time.
- **co-movement** = lock − lock shifted. For a harmonic only the true pairing follows the fundamental's movements; for independent rhythms the shifted pairings are as locked as the true one.
- **clock**: how steadily the lower rhythm keeps time over the span, the best |Σ A e^{−i2πnδt}| / Σ|A| over clock offsets δ within ±0.3 Hz.

Rules: a test is pending, and its pair kept out of scoring, until 12 s of clean slots are behind it. It marks the pair when co-movement reaches 0.3; the mark comes off below 0.2. Below 0.3 at 12 s or more it is decided "not a harmonic" and the pair is scored, unless the lower rhythm keeps time like a clock: then nothing moves, co-movement cannot be seen (a strictly periodic waveform is its own shifted copy), and the test waits for the full integration time. Over the full time, clock at least 0.95 with lock at least 0.85 marks the pair as one periodic waveform (held while clock ≥ 0.92 and lock ≥ 0.75). Two harmonics, or two pending candidates, of one fundamental are a family pair and kept out (rule 4). A test with no upper track in its band for one slow window marks nothing; one idle for the integration time is dropped. Every pair near an integer ratio carries the test in the frame (`pairs[].harmonic_test`: state pending, marked, not harmonic or family; n; span; lock; lock shifted; clock), and harmonic pairs stay in `pairs[]` with their scores and `harmonic: true`, so a screen can draw them in a harmonic style.

Why these numbers (in-engine, `tests/harmonic.rs` `collect_statistics`, 8 recordings of 150 s per case, every frame): for independent rhythms (the simulator's chain, 5/10/20 Hz with independent 2% jitter and waxing and waning, the broad 10 and 20 Hz pair) co-movement never exceeded 0.20 at spans of 12.5 s or more (0.29 at 10 to 12.5 s, 0.88 under 6 s, which is why the test waits); for true harmonics (arch-shaped alpha with and without waxing, the lab's harmonic recording) it was never below 0.31 at 12.5 s or more and its median was 0.70. The simulator's chain reached clock 0.95 and lock 0.81 at most; the pulse train sat at clock 0.96 to 0.99 and lock 0.88 to 0.95.

Measured after the change: see the results table in NOTES ("Harmonic co-movement"), reproduced by `tests/harmonic.rs` and the harmonic tests of `tests/review.rs` and `tests/engine.rs`. Limits that stay: two rhythms that keep exact clock time at exactly n:1 for 30 s are one periodic waveform as far as anything measurable can tell, and are marked; and a true harmonic is pending for its first 12 s (and an independent pair whose lower rhythm keeps clock time, for 27 s).

## 7. Fast path: tracking

Runs for each confirmed track on the channel or composite where that track is strongest. Emits 32 times a second (every 8 samples).

Per track it outputs:

- Instantaneous frequency in Hz.
- Instantaneous strength: amplitude in microvolts, and height above the background in decibels.
- Phase.
- A lock flag and a confidence.

  Team review: the confidence is defined, and is a measurement. It is 1 − exp(−(a ÷ r)²), where a is the instantaneous amplitude and r the background's RMS amplitude in the tracker's band: one minus the probability that the background alone gives an envelope this large (the same Rayleigh law as the amplitude floor below, so a reading exactly at the floor has confidence 0.95). It is reported whenever the amplitude is, locked or not, and is null with the reading's reason while the tracker is gated or settling. Checked on background alone: the confidence is at or above 0.95 in 5% of frames and at or above 0.5 in half of them, within sampling error (`fast.rs`, test `confidence_is_calibrated_on_background`).

Requirements:

- **Bounded by the slow path.** The tracker searches only within the confirmed peak's own width around its slow-path centre. If its reading leaves that range or disagrees with the slow path by more than 3 standard errors for longer than 1 s (provisional), the output is null and the reason is "lost lock". The slow path wins every disagreement.
- **Null when weak.** Instantaneous frequency is meaningless when amplitude is near zero, because phase jumps. Below an amplitude floor set from the background, frequency is null while strength is still reported. Review: the floor is stated as a false-pass probability. Background alone in the tracker's band has a Rayleigh envelope and exceeds k times its RMS amplitude with probability exp(−k²). The floor is k = 1.73 (provisional), which background alone passes 5% of the time. At k = 1 a tracker with no rhythm in its band reported a frequency in 31% of frames. A reading near the floor is also pulled toward the slow-path centre (by about 40% of the offset at an amplitude 2.5 times the background's), because it is the centre of everything in the band, rhythm and background together.
- **Null while settling.** After gated samples the tracker's filter still holds them. Output stays null until under 2% of that is left (four filter delays, about 1.2 s at the 300 ms delay limit).
- **Delay.** Total delay from scalp to output frame at or under 300 ms for alpha and above (provisional), and reported per track. A narrower filter is more precise and slower. The delay actually achieved is a measured output, not a constant in the documentation.
- **No invention.** When the track is dropped, output stops. There is no glide to a default pitch. Fading the tone out is the sound layer's job, with its declared time constant.

The tone's pitch is the fast-path frequency multiplied by exactly 32, five octaves up. That multiplication preserves ratios, so two tracks at golden ratio spacing sound as that interval.

Candidate trackers are listed in section 10.

## 8. Ratio alignment, cascades and chance

### 8.1 Working in log ratios

For two tracks with integrated frequencies f₁ < f₂ and standard errors s₁, s₂:

- x = ln(f₂ / f₁)
- s_x = √((s₁/f₁)² + (s₂/f₂)²)

Targets: golden ratio, ln φ = 0.4812 (φ = 1.6180). Octave, ln 2 = 0.6931. They are 0.212 apart in log units. The point equally far from both is a ratio of 1.799.

Control targets are scored the same way and reported with them: 1.5 and 1.8 (provisional). A method that lights up for the golden ratio and equally for 1.5 has found nothing special about the golden ratio.

Decision: a fifth target, 3:1 (ln 3 = 1.0986), is scored and logged for every pair exactly like the controls, and like them never forms a cascade or a state. The reason is the published work this app's question comes from: the studies of alpha against theta frequency tested 2:1 and 3:1 relationships, not the golden ratio (recalled from the literature, not re-read in this review). Logging the distance of every pair to all three lets the app's own recordings test the golden ratio hypothesis against the two ratios the literature did test, with the same procedure and the same chance levels.

Team review: **where ratios may be scored.** Only tracks whose integrated frequency is at or under 30 Hz (`ratio_search_hi_hz`, provisional) are paired. A track above it is still confirmed, tracked, drawn and sounded; it forms no pair, no cascade and no chance surrogate, and the unrelated-peaks density of 8.4 and the placement ranges of chance A end at the same frequency. The reason: jaw or brow tension under the muscle gate leaves a hump near 33 Hz that is confirmed as a rhythm in 3 to 50% of frames (6.2), and 33.0 is 1.618 times 20.4, so an alpha harmonic and a muscle hump would draw a golden ratio pair. The limit stays until the muscle band (65 to 95 Hz, 5.3) has been checked on a real headset. It costs the top member of a five-member golden ratio chain that starts at 3.8 Hz (26.2 Hz is inside, 42.4 Hz is not).

Useful identity: φ² = φ + 1. In a golden ratio cascade each frequency is the sum of the two below it, for example 3.8, 6.2, 10.0, 16.2, 26.2 Hz. An octave cascade from the same start runs 3.8, 7.6, 15.2, 30.4 Hz.

### 8.2 Pair alignment

For each pair of tracks and each target t the engine reports:

- **Resolved or not.** If s_x is above a limit (provisional: 0.03) the pair is "unresolved" and its alignment is null. Uncertainty must never make alignment easier to reach.
- **Miss:** x − t, in log units and as a percentage.
- **Ratio** (Team review): f₂ ÷ f₁ in plain units with its standard error, ratio × s_x. This is the number every screen prints on a pair, so the digits come from one place. A second decimal is earned only when that standard error is at or under 0.006 (`ratio_label_fine_se`, provisional): a pair at the resolved limit is known to ±3%, about ±0.05 on a ratio of 1.6.
- **Closeness:** c = exp(−½ ((x − t)/ε)²), from 0 to 1, where ε is the tolerance (provisional: 0.03, about 3%, visible setting).
- **Evidence:** how much more likely the measured x is if the true ratio is the target than if the ratio is just a draw from this person's own usual spread for that pair. Defined in 8.4.

### 8.3 Cascades

A cascade is a chain of tracks in which each step is aligned to the same target. The engine finds the longest chain, breaking ties by total evidence. A chain may skip over an unrelated track that sits between two of its members, and reports that it did. Harmonic pairs do not count as steps.

Reported: the member tracks, the number of steps, the target, per-step miss and closeness, how long the cascade has held without a break, and its chance level.

Golden ratio and octave cascades are found separately and may exist at once.

### 8.4 The aligned state and the adaptive threshold

The app needs a yes or no ("in golden ratio alignment") as well as a continuous value. The owner asked for a smart, adaptive threshold. Four candidates go into the bake-off:

| | Rule | Strength | Weakness |
| --- | --- | --- | --- |
| T1 | Fixed tolerance: aligned if the miss is under ε | Simple to explain | Ignores how well the peaks are known. Same chance level for everyone |
| T2 | Scaled tolerance: aligned if the miss is under k·s_x, capped at ε, and the pair is resolved | Uses measurement precision | Without the cap and the resolved rule, sloppy peaks align more easily |
| T3 | Evidence ratio: Λ = N(x; t, s_x² + τ²) ÷ q(x), where q is the person's own baseline density of x and τ is a small intrinsic tolerance. Aligned if ln Λ is above a threshold. Review: q must not depend on the current s_x, and Λ is taken as the smaller of its values at s_x and at s_x = 0, which makes it non-increasing in s_x for every pair. The baseline density is a Gaussian at the baseline mean whose variance is the baseline's own, floored at τ², mixed with the density of unrelated peaks | A vague measurement gives Λ near 1, so no claim. A ratio the person sits at all the time earns little | Needs a baseline. Harder to explain |
| T4 | Constant false alarm rate: whichever statistic is used, its threshold is set from the person's own chance distribution so that false entries happen at a fixed, stated rate (provisional: at most one false entry per 10 minutes) | The threshold adapts to the person and the day. The false alarm rate is a number we can publish | Needs enough data to estimate the chance distribution |

My expectation, to be tested and not assumed, is that T3 with a T4 threshold wins.

**Decision (bake-off, fake test and review): the rule the engine uses.** The expectation above was wrong in the form it was first built, and the bake-off was right to say so. This is what was found, and what the rule is now.

What went wrong with the constant false alarm threshold on its own:

- The threshold was a high percentile of the chance statistic. When chance can hardly reach the target at all (a theta track and a beta track three times apart, as far from the golden ratio as from anything), that percentile is hundreds of units below zero. A pair that was merely less far off than most random placements then crossed it. This is why the state came on at near-miss ratios of 1.7 and 1.8, on artifacts, and labelled octave files golden (the bake-off measured all three and did not find the cause). "Closer than chance" is not "aligned".
- The statistic was the best single pair's evidence. One pair's evidence cannot exceed about 4.5 however good the match, and among seven tracks some unrelated pair reaches nearly that by chance. So a five-member cascade among seven tracks scored 3.66 against a threshold of 3.90 and never entered the state, while a weaker three-member cascade (threshold 1.9) did.

The rule now, in plain words: **the state is entered when the evidence is at least 2, and also more than random peaks would give 19 times out of 20.**

1. **Statistic.** For each pair, ln Λ as in T3 (amended). For a chain of tracks of rising frequency, the evidence of its steps is added, because independent steps multiply likelihood ratios. The statistic is the largest total over all chains. For two tracks it is that pair's ln Λ. A cascade of k good steps scores about k times one pair, so a longer cascade is easier to recognise than a shorter one, as it should be.
2. **Fixed floor.** Entry needs the statistic to be at least 2 (provisional; the bake-off's value for T3). Whatever chance says, the state needs evidence for the target.
3. **Adaptive part.** Entry also needs the statistic to be above the chance threshold of T4, computed from the surrogates by the same chain statistic. This is where the threshold adapts to the person and the moment: it rises with the number of confirmed peaks (more peaks, more accidental pairs), and it uses the person's own bands and, when a baseline exists, their own usual ratios through q. It can only raise the bar above the fixed floor, never lower it. The frame reports the threshold in force (`enter_at`), so the UI can show "evidence 7.3, needed 3.9".
4. **Exit** one unit below entry, after an exit dwell of 5 s; **dwell** before entry 5 s; the null as below.

With five tracks and a single aligned pair this means no state: one pair among ten is what chance produces, and the rule says so (the percentile shown beside it says the same). A second step changes that at once.

Decision (27 December 2026, real recordings): **the state needs three rhythms in series, present now** (`state_min_members`, 3). The statistic of two tracks is one pair's, so a single well-matched pair could hold the state. In 193 real 10-minute recordings it did in 13 (10 octave, 3 golden), for up to 27% of a recording, while the cascade shown on screen was empty. The owner's definition is that golden and octave are cascades of several peaks, never one pair. With fewer than three the state cannot start, and one that is on starts its exit dwell.

Measured on the lab fixtures (frames in the golden ratio state, of 480 or 360): three-member cascade at 10 dB 75 of 480 (the fake test's build 161 of 320; the build with the review's more honest uncertainties but without this rule and without resuming tracks, 0 to 14; the bake-off's lab rule 71% of the time); five-member cascade at 15 dB 294 of 480 (0 of 320, and 3 of 480); phase-randomized copy 191; near misses at 1.5, 1.55, 1.7 and 1.8: 0 (first build entered on 1.7 and 1.8); background only 0; unrelated peaks in bands 0. On 48 synthetic files of unrelated theta, alpha and beta peaks: 8 entries in 7,200 s, 0.67 per 10 minutes, all in files whose planted peaks truly sat within 3% of the golden ratio. Tuning curve over 16 files per ratio: state on in 100% of frames at 1.618, in no file at 1.5, 1.55, 1.7, 1.8 or 2.0; octave state on in 98.5% at 2.0 and in no file elsewhere.

What I did not adopt from the bake-off: the fixed threshold alone. Its own table shows 2.2 false entries per 10 minutes on recordings with one unrelated peak per band, which is the ordinary human case; the 0.98 it quotes is diluted by files with no peaks. With the chance threshold on top the rate cannot be higher than the fixed rule's on the same tracks.

**The combined state.** `states.both` is active only while the golden ratio state and the octave state are both active. It has no statistic of its own. Octave cascades are first-class beside golden ratio cascades, and both at once is a state of its own with its own sound and picture (9.1).

Whatever rule wins, state changes use:

- **Dwell.** The statistic must stay above the entry threshold for a minimum time (provisional: 5 s) before the state is entered.
- **Hysteresis.** The exit threshold is lower than the entry threshold, so the state does not flicker.
- **Exit dwell.** Decision (second fake test): the state ends when the statistic has been under the exit threshold, or not measurable, for 5 s without a break (provisional, equal to the entry dwell). Before, it ended at the first update under the threshold. A member rhythm that failed persistence for one second ended the state, which then needed 5 s over the entry threshold to return: the entry was slow and the exit instant, so a steady cascade was reported as on about a third of the time. While the state is held this way the frame's statistic is still the measured one (or null), so the hold is visible in the data. When no rhythm is confirmed at all the state ends at once. The cost is stated too: the state outlasts a cascade that really ended by up to 5 s more.
- **The same rule in the null.** Entry dwell and hysteresis are applied to the surrogates too, so the published false alarm rate includes them. The exit dwell is not applied to the surrogates: it can only join two entries into one, so the count of false entries with it is never higher than the count the threshold was set by.

**Measured after the second fake test** (frames in the state; before → after; all changes of 6.2, 6.4, 6.5, 6.6 and the exit dwell together):

| Recording | Before | After |
| --- | --- | --- |
| Both cascades, shared root at 5 Hz, 12 dB (480 frames) | golden 92, octave 55, both 14 | golden 163, octave 305, both 163 |
| Three-member golden cascade, 10 dB (480) | 75, in four spans (first on at 70 s in the app) | 279, in two spans, first on at 45 s |
| The same with 1% packet loss | 90, in four spans | 300, in one span |
| Its phase-randomized copy | 191, in six spans | 352, in one span |
| Form and dissolve, cascade present 25 to 70 s (480) | 85; on 47.5 to 66 s and again 76.5 to 78.75 s | 146; one span, 47.5 to 83.75 s |
| Five-member golden cascade, 15 dB (480) | 294, in three spans | 397, in one span from 21 s |
| Three-member octave cascade, 10 dB (480) | 88 | 300 |
| Unrelated peaks in bands; near misses at 1.5, 1.55, 1.7, 1.8; background; white noise | 0 | 0 |
| Harmonic recording: octave step, octave state | 0, 0 (marked in 297) | 0, 0 (marked in 297) |

On other seeds of the same designs (120 s each, made with the lab's generator): the combined state was reached in 8 of 8 recordings with the two chains sharing a root and rhythm widths of 3.5% of the frequency, in 8 of 8 with separate roots and six rhythms, and in 4 of 8 with a shared root and the generator's random widths, where the 8.09 and 10 Hz rhythms are each up to 1.5 Hz wide at half height, overlap, and are not two peaks in an 8 s spectrum. Eight three-member golden cascades at 10 dB: state on in 177 to 358 of 480 frames (25 to 109 before, on the four of them I ran on the old build).

False entries, same builds. 48 synthetic files of unrelated theta, alpha and beta peaks: 7 entries in 7,200 s (8 before), one per 17 minutes against the stated one per 10. Tuning curve, 16 files per ratio: no file at 1.5, 1.55, 1.7, 1.8 or 2.0, all 16 at 1.618, as before. Twenty-nine near-miss and random-band recordings (eight more seeds of the 1.55 chain, eight of a 7.89 and 12.16 Hz pair, four of a 1.7 chain, four of five unrelated rhythms, and the lab's five): one enters the state, a 1.55 chain, for 93 frames; the same recording entered before the change too, for 51. In that stretch the engine read 6.87 ± 0.05 and 11.12 ± 0.15 Hz where 7.01 and 10.82 Hz were planted, two errors of two to three standard errors at once. That is one entry in about 48 minutes of near misses, inside the stated rate; and the longer stay is the exit dwell.

**The entry delay on the steady preset is not a fault.** In the form-and-dissolve recording the cascade starts at 25 s and the state starts at 47.5 s. A rhythm needs a full 8 s window, then a second window 8 s later for persistence (2 of 3), and then the statistic has to stay over the threshold for the 5 s dwell: 21 s at the least. The exit, 13.75 s after the cascade stopped at 70 s, is the 8 s window emptying, the peak's hold, and the 5 s exit dwell. The "quicker" preset shortens the integration time, not these.

**Review: what the false alarm rate means under each chance level.** Under chance B the null is a time series, dwell and hysteresis are applied to it, and "at most one false entry per 10 minutes" is a rate in time. Under chance A the null is a set of fixed peak placements with no time in it. The engine sets the threshold at the level that a fraction integration time ÷ 10 minutes = 5% of unrelated placements exceed (with a confidence margin; measured 3.3%). Peaks that are unrelated but steady do not come and go: such a pair is either over the threshold for as long as it lasts or never. So under chance A the honest statement is "about 1 in 30 pairs of unrelated steady peaks reads as aligned for the whole time", not "one false entry per 10 minutes", and the UI text must say it that way.

### 8.5 Chance levels

Unrelated peaks land near the golden ratio often. From `lab/precision_and_chance_sketch.py`:

| Situation | Tolerance 1% | 2% | 3% | 5% |
| --- | --- | --- | --- | --- |
| One theta peak and one alpha peak, placed at random in their bands, land on the golden ratio | 3.2% | 6.3% | 9.4% | 15.5% |
| The same, landing on the octave | 2.6% | 5.2% | 7.8% | 12.9% |
| Three peaks in theta, alpha and beta, both steps on the golden ratio | 0.07% | 0.26% | 0.57% | 1.54% |
| Any two of five unrelated peaks between 2 and 45 Hz on the golden ratio | 10.4% | 19.6% | 28.0% | 42.2% |

Read the last row carefully. With five peaks and a 3% tolerance, more than a quarter of random spectra contain a "golden ratio pair". A single aligned pair is weak evidence. A three-step cascade is strong evidence. The chance level has to be computed for the search actually performed.

The engine computes two chance levels, live, by rule 5:

- **Chance A, unrelated peaks.** "Would this many peaks, placed at random, score this well?" Surrogate peak sets have the same number of tracks with the same measured uncertainties, each placed at random in log frequency inside the band that holds the real track (delta, theta, alpha, beta or gamma, with the edges in force), and go through the same pairing, cascade search and thresholds. Available from the first confirmed peak.

  Review: the first build placed surrogates across the whole search range, 1 to 45 Hz. That is the wrong null for the commonest case. A theta peak and an alpha peak can only form ratios between 1 and 3.25, and land within 3% of the golden ratio 9.4% of the time (first row of the table above). Peaks spread over 1 to 45 Hz land there under 3% of the time. Measured on unrelated theta and alpha peaks, the chance A percentile was at or under 5% for 16% of pairs and the aligned-state threshold was exceeded by 10% of pairs. With placement by band those numbers are 5.4% and 3.3%.
- **Chance B, your own wandering.** "Are these rhythms moving into alignment together, or is this just where each one usually sits?" Each track's frequency history is shifted in time by a random lag of at least 10 s, wrapping around, with every two tracks' lags differing by at least the correlation time of an integrated frequency (the integration time plus one slow window, 38 s), and scored the same way. This keeps each rhythm's own behaviour and removes only their relationship in time. Needs track history of at least three correlation times (provisional; 114 s at the default speed, 69 s at the quicker one, 204 s at the slower one), counted from each track's first integrated frequency, and enough for the lags to fit: 153 s for four tracks, 191 s for five at the default speed. Until then it is null and the display says it is still measuring. Decision (fake test): the requirement was a fixed 120 s and chance B never appeared inside a two-minute recording. Tied to the integration time, it appears at about 130 s for up to three tracks (measured: 131 s) and so inside any session of three minutes. Still open: every scored track must have that history, so one stray track that appears for a few seconds sends chance B back to null until the set of tracks settles; and a track that paused and resumed counts its history without the pause.

  Review: two more rules for chance B. First, a surrogate takes only its frequencies from the shifted moments; its uncertainties are the tracks' present ones, as in chance A, so a surrogate is resolved exactly when the observed set is. With the uncertainties of the shifted moments, surrogates from a track's first seconds were unresolved, could never score, and were counted as "chance did worse": for unrelated rhythms the percentile was at or under 5% in 17% of files. Second, shifted copies of one history are not independent draws. A history of length H holds about H ÷ 38 s independent values of each track, so about that number squared independent pairings, however many surrogates are drawn. The chance B percentile is therefore never reported below 1 ÷ (1 + (H ÷ 38 s)²): 9% with 120 s of history, 1.6% with 300 s, 0.4% with 600 s. Measured on independent wandering tracks without the floor, a percentile at or under 1% occurred in 4 to 9% of cases with 120 s of history and in 1% with 300 s or more.

  Review: what matters is the difference between two tracks' lags, not each lag. With independent lags that difference was under 38 s in about 60% of surrogates at the minimum history, and under 10 s in 19%. Those surrogates kept the relationship they were meant to remove. The error was on the safe side (it made chance B's level too high), but it made chance B nearly blind.

For each, the engine reports the expected closeness under chance, and where the observed value falls in the chance distribution (a percentile). At least 200 surrogates (provisional), from the session's seed, refreshed every 5 s.

Team review: **chance A keeps its random placements while the set of scored tracks is the same.** With 200 fresh placements at every refresh the chance level of a stationary signal read 0.10, 0.11, 0.12, 0.13, 0.09, 0.12 on successive refreshes (its standard error is 0.017 to 0.019) and the percentile flipped between two values: a number on screen moving with nothing measured behind it, which rule 1 forbids. The generator for chance A is now seeded from the session seed and the update at which the set of scored track ids last changed, so every refresh re-scores the same 200 placements with the tracks' present uncertainties, bands and harmonic marks. The chance level, its percentile, the reference below and the state threshold then change only when one of those measured things changes, and are redrawn when a track joins or leaves. Still deterministic (rule 6). What it costs: the Monte Carlo error of one draw no longer averages out over a minute; it stays for as long as the set does. The state threshold already carries a 90% confidence margin against that error (8.4), which is why this is acceptable. Chance B is unchanged: its surrogates are redrawn at each refresh because the histories they are cut from have moved.

Team review: **the chance line.** The number to stand beside a closeness is not the surrogates' mean closeness but the closeness that only 5% of them reach or beat, for a cascade of the observed number of steps: the reference that excess alignment is measured from (below). It is output as `ref_closeness` in each chance level, per target. The mean stays in the frame for the record. For chance B it is null ("warming up") while the history cannot support a 5% percentile.

**Excess alignment.** Decision (fake test): the first definition, (observed closeness − mean chance closeness) ÷ (1 − mean chance closeness), was wrong for its purpose. Among five tracks the mean chance closeness is about 0.15, while a quarter of random spectra hold a pair within tolerance. One aligned pair then read "0.96 over chance" beside a percentile of 0.4, and rings were drawn for it.

Excess alignment is now measured from the closeness that only 5% of the surrogates reach or beat (provisional level; a surrogate with a longer cascade counts as closeness 1, one with a shorter cascade as 0, which is the order the percentile uses). Excess = (observed − that reference) ÷ (1 − reference), and 0 at or below the reference. So excess is above zero only when the percentile is at or under 5%, and it cannot be large beside an unremarkable percentile. A cascade longer than chance produces 5% of the time has the whole of its closeness as excess. The mean chance closeness is still reported as "the chance level"; it is no longer what excess is measured from. Both excess values, against chance A and against chance B, are always output; the one against chance B is null with the reason "warming up" while chance B is missing or its history cannot support a 5% percentile (see the floor above: about 166 s of history at the default speed). This is the quantity the hurricane's winding is bound to.

Open decision D1, for the owner, in section 15: which chance level the hurricane uses. They answer different questions. A person whose alpha and theta sit steadily at a golden ratio for a whole session scores high against chance A and near zero against chance B.

The reference lab also runs heavier surrogates on recorded sessions, which are too slow to run live: phase-randomized copies of the raw signal that keep each channel's spectrum, block-shuffled recordings, and channel time shifts. The live chance levels must agree with these within a stated margin, or the live method is wrong.

### 8.6 What the app always shows together

Golden ratio alignment, octave alignment, the controls, and the chance level, side by side, each with its uncertainty. This is rule 4. The UI label is "golden ratio alignment". Interpretations, including Dan Winter's, are offered in the app's text as readings of the measurement. The engine takes no position.

### 8.7 Harmony: phase lock of three bands

Added 3 December 2026, on the owner's decision to build it the way the addendum of the research report recommends ("Golden triplet phase coupling in EEG", project files, `research/triplet-lock/reports/`).

The owner's framing: the cascade score is **rhythm**. It says where the confirmed peaks sit. **Harmony** is a separate indicator. It says whether the phases of three bands move as one. Nothing in 8.1 to 8.6 changes: cascade scoring, the golden ratio, octave and combined states, and the confirmed-peak rule for cascades are as they were. Harmony never feeds them and they never feed it.

**What is measured.** Take three bands whose frequencies sum, f₁ + f₂ = f₃. Their biphase is ψ = φ₃ − φ₁ − φ₂. If the top band is an independent rhythm, ψ wanders. If the top band's phase follows the sum of the two below, ψ holds still. Harmony measures how still ψ holds. A golden ratio series has this sum built in: φ² = φ + 1, so f, 1.618 f and 2.618 f satisfy f₁ + f₂ = f₃ (8.1). An octave series does not: f + 2f = 3f, which is not a member.

The idea that golden triplets lock is theory and simulation (Kramer 2022, Grade C). Nobody has measured it in human EEG, on any equipment. Pletzer's argument (golden ratio pairs synchronize least) and this one do not conflict: pairs segregate, triplets can integrate. The engine measures and takes no side.

**1. The triplets, anchored on alpha.** Alpha is the rhythm a Muse finds in most people. Theta peaks are rare. So harmony does not wait for three confirmed peaks. It takes the person's own confirmed alpha track, α (integrated frequency), and reads three bands set from it. The other two members need not be confirmed peaks. Each member reports the confirmed track that sits in its band, or null.

| Row | Clocks | At α = 10 Hz | What it is |
| --- | --- | --- | --- |
| `lower` | α/φ², α/φ, α | 3.82, 6.18, 10 | Golden triplet, alpha on top |
| `middle` | α/φ, α, αφ | 6.18, 10, 16.18 | Golden triplet, alpha in the middle |
| `octave.lower` | α/2, α/2, α | 5, 5, 10 | Octave counterpart of `lower` |
| `octave.middle` | α, α, 2α | 10, 10, 20 | Octave counterpart of `middle` |
| `controls[0]` | 0.5 α, α, 1.5 α | 5, 10, 15 | Control at 1.5 |
| `controls[1]` | 0.8 α, α, 1.8 α | 8, 10, 18 | Control at 1.8 |

In every row the third clock is the sum of the first two in the arithmetic, not within a tolerance. The alpha track is a track confirmed in this update, in the alpha band in force, not marked a harmonic of another track. With several, the one nearest where the clocks were last set; otherwise the tallest. With none, every row is null with the reason "not confirmed".

**Where the maths changed the brief.** The addendum and the first brief named the octave counterpart as (α/2, α, 2α) and the controls as (α/r, α, αr), scored by the same procedure. That cannot be done as written, and this is why.

- A geometric triplet (α/r, α, αr) satisfies the sum rule only when 1/r + 1 = r, which is r = φ. At r = 2 the two lower clocks sum to 1.5 α, not 2α. At 1.5 and 1.8 they miss by 1.7 and 2.4 Hz.
- When the clocks do not sum, the biphase turns at the mismatch (5 Hz for the octave triplet). No signal can hold it still: not a real coupling, not a transient, not a fault in the method. Only three clocks that never move, and those are "steady" (below). A control that cannot light is not a control.
- So each comparison is the sum triplet, on the same anchor, that contains the comparison ratio. For controls: alpha and r times alpha are the upper two members and the sum rule fixes the lowest, α(r − 1). At r = φ this is exactly the golden middle triplet, and at r = 2 it is the octave middle row. The four rows are one family, (α(r − 1), α, αr), and differ only in r.
- For the octave: the sum relation that stays inside an octave series is a rhythm with itself, f + f = 2f. The two octave rows are that relation at each octave step of (α/2, α, 2α). It is the same quantity the harmonic test of 6.6 measures.

What the controls can do: a transient reaches every band at once and locks every sum triplet. So does a combination tone made by a nonlinearity anywhere in the signal path. Either lights the controls as strongly as the golden rows.

What they do only by comparison: their lower bands are 1.2 and 1.8 Hz from the golden middle's. That is more than a band is wide, but a rhythm is 0.5 to 2 Hz wide itself, and a coupling that holds across a rhythm's width reaches the neighbouring control whenever the rhythm passes through its band. Measured with a truly coupled golden middle triplet: the 1.5 control read a lock of 0.21 to 0.26 beside a golden lock of 0.83 to 0.92 (lowest rhythm wandering by 0.5 Hz), and 0.22 to 0.34 beside 0.71 to 0.74 (the simulator's harmony scene, rhythms 0.8 Hz wide), and was itself over the mark in a good share of frames. So a control is read against the golden row, not alone (the broadband rule, item 5).

What the controls cannot do: with alpha on top, the sum triplets at 1.5 and 1.8 are (3.33, 6.67, 10) and (4.44, 5.56, 10). They sit 0.5 and 0.6 Hz from the golden lower triplet's bands, and the bands are about 1 Hz wide, so their lock would read the same signal. They are not scored. Until 27 December 2026 this meant that Harmony could call a 1.5 spacing golden. Item 9 closes that.

**9. Which spacing the lock sits at** (added 27 December 2026). The phase lock of one triplet is flat across its band, so it cannot place the rhythms inside it. The strength of the locked part is not flat: it falls off on both sides of where they are. With alpha as one member the triplet is fixed by one number, ρ, the free lower rhythm as a share of alpha: (α(1 − ρ), αρ, α) for the lower row, (αρ, α, α(1 + ρ)) for the middle one. For every slot the product C₃ conj(C₁) conj(C₂) is taken at 21 values of ρ around golden (`harmony_place_half`, `harmony_place_step`), and the slot is divided by its largest value, so a loud moment counts no more than a quiet one. Over the clean slots the products are summed; what is not locked cancels. The ρ with the largest sum, squared per channel and added over the channels, is where the lock is, with a parabola through the logarithms of the top three points. The frame gives it as `spacing`, the ratio of the two upper rhythms.

A lock becomes golden within `harmony_place_enter` of 1.618 and stops being golden beyond `harmony_place_exit`. Otherwise the row reads `other_spacing`, `locked` is false, and the spacing is still given. This only takes golden locks away: every earlier condition stands as it was.

Measured on planted triplets (4 recordings of 200 s each, frames after 110 s; `spacing_table` in `tests/harmony.rs`): alpha on top, planted at 1.500, 1.618 and 1.680, fully coupled, half coupled, and with the two lower rhythms at 0.4 of their usual strength. Read as 1.499 to 1.500, 1.618 and 1.679 to 1.680, with a standard deviation of 0.002 to 0.004. Called golden in 0 %, 100 % and 0 % of frames. Alpha in the middle: a 1.5 triplet does not lock the golden row at all, 1.618 is read as 1.616 and always golden, 1.680 as 1.678 and never. These rhythms are narrower than a real one may be. The network model of Kramer 2022 was not run again.

**2. The estimator.** It is the co-movement machinery of 6.6 with two different parents in place of one parent taken twice.

- **Slots.** One slot per slow update (0.25 s) on each of TP9 and TP10, centred in the middle of the slow window, where the artifact flags are final. For each band, one Gabor coefficient at the slot's centre: C = Σ w(j) x(c + j) e^{−i2πfj/rate}, w a Gaussian. The parent bands have a spectral standard deviation of 0.4 Hz (0.94 Hz wide at half height). The top band is √2 times wider, because the sum of two rhythms that wander on their own wanders that much more; in the octave rows it is twice as wide, as in 6.6. The window is cut at 2.5 standard deviations: 1.0 s each side.
- **Triplet phasor, phase only.** T = C₃ · conj(C₁) · conj(C₂), and the slot contributes T/|T|. Because the clocks sum exactly, their own phases cancel in T whatever the clocks are: the angle of T is the biphase. So the clocks can follow alpha at every update and slots taken with slightly different clocks are still comparable. A fixed clock would smear a drifting lock (Jamšek 2007). Phase only, because amplitude weighting lets the loud moments decide, raises the chance level when amplitudes wax and wane, and lets one leaked transient outweigh a minute of data.
- **Reclock.** When alpha has moved more than 0.5 Hz from where the clocks were set, the bands are different bands. The slots are dropped and it starts again.
- **Lock** = |Σ T/|T|| ÷ n over the clean slots of the last 120 s, per channel.
- **Shifted locks.** The same with the top band's slots shifted against the parents' by 2 s or more, in 1 s steps. A shift keeps each band's own steadiness and wander and breaks only their relation in time (Bartz 2020; Aru 2015).
- **Lock shifted** is the largest shifted lock. **Chance** is their mean: the chance level, by the same procedure (rule 5). **Excess** = lock − lock shifted (the co-movement of 6.6). **Times chance** = lock ÷ chance. **Percentile** = the share of shifted copies, the real pairing counted in, that lock at least as well as the real pairing; never under 1 ÷ (1 + shifts), about 0.01 with two minutes behind it.

The numbers are recomputed once a second from every clean slot in the span, and the frames between carry the last computation. That is a measured value up to 0.75 s old, with its span, and is declared here; nothing is extrapolated. Cost: six rows, each three Gabor coefficients on two channels per update, and once a second about 120 shifted sums over at most 480 slots.

The shift is exact in time. The first build shifted by slot index, as 6.6 does. Harmony's slots have gaps wherever a second was gated, and across a gap an index shift is a different time shift for every pair. That scrambles a steady rhythm in the shifted copies and leaves it whole in the real pairing. Measured on three sinusoids that never move, at exactly the middle clocks: locked in 521 of 541 measured frames. Now the top slot is paired with the parents' slot exactly s seconds earlier, circularly over the stretch of time the slots cover, and a pair exists only where both slots do. The two sides of the wrap are summed apart, because a steady rhythm sits at a different constant phase on each. A shifted lock over fewer pairs than the real pairing is scaled by the square root of the share it has (the lock of unrelated phases falls as the square root of their number), and a shift with under a quarter of the pairs is not used. The same kind of recording now reads steady in every frame (item 7).

**3. Pooling TP9 and TP10.** Statistics are pooled, never phasors. The biphase a channel sits at is its own, and two channels locked at opposite biphase would cancel if their phasors were added (unit test). Pooled lock = √(Σ nᶜ lockᶜ² ÷ Σ nᶜ), n the channel's slot count. The shifted locks are pooled the same way with the same shift on both channels, so whatever the two channels share is in the chance level too. A channel with under half the other's slots is left out, and `channels` says which were used. What pooling buys over one channel has not been measured.

**4. Gating.** Gated seconds contribute no slots.

- A slot needs the channel clean (5.3) for the whole of its window, 1.0 s each side.
- **AF7 and AF8 are watchdogs.** They are never read for harmony. A slot is taken only if both are clean over the same window: no blink, eye movement, muscle, movement, pop or bad contact. A blink is a transient, and a transient locks every sum triplet. If a frontal channel is not usable the watchdog cannot see, no slot is taken, and the reason is "bad contact".
- **Rows whose top clock is above 13 Hz are gated harder** (the golden middle, the octave middle and both controls; not the two rows with alpha on top). Muscle starts near 20 Hz and clench bursts are rhythmic. These rows take a slot only when the muscle band of 5.3 (65 to 95 Hz, against the channel's own resting level), averaged over the slot's window, is within 2 dB of rest on the channel read and on both frontal channels. The flag of 5.3 fires at 6 dB on one reading.

Two things were tried first and dropped. Judging single muscle readings at 3 dB threw away 45% of clean slots: one reading is one short periodogram and scatters by a quarter of its value. And `emg_db` (30 to 100 Hz against the fitted background) is an absolute level that a real headset's noise floor will raise at rest; the resting-referenced measure does not have that fault. Like 5.3, the muscle band is unverified on a real headset.

**5. The level, the states and the marked state.**

| State | Meaning |
| --- | --- |
| `null` | Not measurable. The reason: "not confirmed" (no confirmed alpha), "bad contact" (no usable temporal channel, or a frontal channel that cannot watch), "not available" (no such channels, or switched off) |
| `building` | Measured, with under 60 s of clean slots behind it. Lock and chance are given with their span. No level |
| `not_locked` | Measured over 60 s or more. The level may be above 0 |
| `steady` | The shifted copies are locked too. Never a lock, and no level |
| `locked` | The marked state is on |
| `broadband` | A golden row that would be locked while a control is locked about as well |

- **Level** = (lock − lock shifted) ÷ (1 − lock shifted), and 0 at or below every shifted copy. It runs from 0 to 1. It is how far the lock stands above every time-shifted copy of itself, as a share of the room there is.
- **No level under 60 s of clean slots.** The brief asked for about 30 s. Measured on unrelated rhythms at the three clocks (96 recordings): with 30 to 60 s behind it the level reached 0.44, and was over 0.2 in up to 1% of frames. With 60 s or more it never passed 0.16 and was over 0.1 in under 0.5% of frames. A graded display that can show 0.44 for nothing is not graded. So the level and the mark wait for the same 60 s; lock, chance and span are in the frame from the first slot.
- **No level for a steady row** (null, "unresolved"). Its lock can stand above its shifted copies by an accident of constant phases (the formula gave 0.25 to 0.77 on steady clocks), and that is not a relation.
- **It builds.** The numbers cover the clean slots of the last 120 s. Chance falls as the span grows (measured on unrelated bands: 0.12 at 30 to 45 s, 0.07 at 120 s), so a real lock of fixed size earns a higher level as clean seconds accumulate, and a lock that is only noise does not last.
- **Marked state** (`locked`, for sound and picture). It needs the same 60 s of clean slots, the lock above every shifted copy, and times chance at 4 or more for a 5 s dwell. It ends when times chance has been under 3, or not measurable, for 5 s. It ends at once on a reclock.
- **Why times chance and not a margin.** The first rule was the one in 6.6: excess at or over a fixed margin (0.15). Excess has a scale. For unrelated narrow rhythms it reached 0.31 with 30 to 45 s behind it and 0.09 with 120 s, and one recording in 48 was falsely locked. Times chance has no scale: it means the same at 60 s as at 120 s, and for narrow rhythms as for broad ones. The lock of unrelated phases is Rayleigh distributed (the report's advice, from Bartz 2020, is to fit that and not a Gaussian), so unrelated bands reach z times their chance level with probability exp(−πz²/4): 0.0009 at 3, 0.000003 at 4. Measured: unrelated rhythms reached 3.3 at most with 60 s or more behind them (3.7 under 60 s, which is why the mark waits for 60); fully coupled triplets were never under 4.7 with 90 s or more.
- **Steady.** When the shifted copies' own lock (each side of the wrap on its own, averaged over the shifts) is 0.5 or more, nothing is moving. Three independent rhythms that keep clock time at frequencies that happen to sum lock as well as coupled ones, and so does every shifted copy of them. The same trap as 6.6, the same answer: it is reported as what it is.
- **Broadband.** A golden row is not marked while a locked control's lock is at least 0.75 of its own; once that is so, until it falls under 0.6 or no control is locked. The numbers stay in the frame. What locks every spacing alike is not golden. The first rule was "never while any control is locked". It vetoed true golden locks: the tail of a broad coupled rhythm marks the 1.5 control at a third of the golden lock (above), and one simulator recording in three ended "broadband". Measured after the change: golden middle and the 1.5 control both truly coupled read broadband in every frame (locks 0.94 and 0.96, a share near 1); the broad golden lock was never broadband in 4 of 4 recordings, with the control marked beside it in 253 to 480 of 480 frames (a share of 0.23 to 0.31). Between a share of 0.34 and 0.94 nothing has been measured, and the two thresholds are a guess inside that gap.

**6. The octave rows and the harmonic test.** They overlap, and the frame says so plainly. `octave.middle` is (α, α → 2α): the phase of the band at twice alpha against twice alpha's phase. That is the quantity 6.6 tests on the pair of tracks, here phase only, over 120 s and pooled. When 6.6 has marked the member tracks as one waveform, the row carries `one_waveform: true`. A lock on an octave row is, by 6.6, one waveform until something shows otherwise: the engine cannot tell a pointed alpha from two rhythms locked at 2:1, and says "harmonic". This asymmetry is real and is not hidden: a golden triplet cannot be made by one waveform's integer harmonics, an octave row usually is.

Harmony excludes nothing on account of the harmonic test and changes nothing in it. A golden member whose track is marked a harmonic of some other track is still read; the member shows the track.

Three more things a lock can be, none of which the engine can rule out:

- **A slow rhythm that modulates alpha's strength.** Amplitude modulation at f puts a sideband at α − f whose phase is alpha's minus the modulator's. If the modulator is also in the signal, the lower triplet locks. Phase-amplitude coupling is a smoothed form of the same quantity (Kovach 2018). It is a real three-band relation, and it is not three rhythms. The members' tracks say whether there are peaks.
- **A combination tone.** Any quadratic nonlinearity acting on two rhythms makes a component at their sum, locked to them. It may be in the brain, the skin, the electrode or the amplifier. No test on the scalp separates these. A phantom test on the headset is needed (below).
- **A waveform's sidebands.** A non-sinusoidal alpha that wanders has sidebands under its fundamental and under its harmonic that are locked to each other. Measured: it raises the 1.8 control's lock to 0.11 against a chance of 0.07, far under the mark.

**7. Measured** (`crates/hb-engine/tests/harmony.rs`; synthetic rhythms on a 1/f background, each wandering by 2% of its frequency and waxing and waning on its own; the many-seed figures are from the two ignored tests there).

| Case | Result |
| --- | --- |
| Truly coupled triplet (top phase = sum of the two parents' phases, each parent wandering on its own), lower and middle, 12 recordings of 300 s each | Locked in 12 of 12 and 12 of 12, first at 81 to 82 s. After 120 s: locked in 8,640 of 8,640 frames (lower) and 8,435 of 8,640 (middle). The missing 205 frames are one recording in which alpha moved more than 0.5 Hz from where the clocks were set: the slots were dropped and the mark was dark for 51 s. Lock at the end 0.94 to 0.98. Level at the end 0.88 to 0.98. No other row locked |
| Half of the top rhythm coupled, half its own rhythm, 12 recordings each | Locked in 12 of 12 and 12 of 12, first at 81 to 119 s; 8,640 and 8,437 of 8,640 frames after 120 s (the same reclock). Lock at the end 0.50 to 0.72. Level at the end 0.34 to 0.64 |
| A quarter coupled, lower, 12 recordings | Never locked. Lock at the end 0.04 to 0.28 against a chance near 0.07. Level at the end 0 to 0.08; 0.16 at most at any time |
| Independent rhythms at exactly the three clocks, lower and middle, 48 recordings of 300 s each | Golden rows locked in 0 of 48 and 0 of 48 recordings, 0 of 85,956 and 0 of 85,480 frames with a level (both golden rows counted). No row locked. Largest golden level 0.16 and 0.14; above 0 at some moment in 30 and 28 of the 48, in about 4% of frames. Target: at most 1 recording in 20 and 1% of frames |
| Alpha alone on the background, 48 recordings of 300 s | Every row measured. None locked, in 0 of 48 and 0 of 84,540 frames with a level. Largest golden level 0.06; above 0 in about 2% of frames |
| Three steady clocks at exactly the three frequencies, lower and middle, 12 recordings each | "Steady" in 8,640 of 8,640 frames after 120 s each, never locked, no level. The lock itself reads 0.96 to 0.99 |
| Alpha alone with a blink every 2.5 to 5.5 s reaching the temporal channels at 10% | Nothing locked. 30 to 44 s of slots in 120, so the mark is out of reach: eyes open, harmony is mostly not measurable. With the watchdog off (a test switch): the full 120 s, and still nothing locked |
| Coupled middle triplet with a 1 s jaw clench every 20 s | The clenched seconds give no slots (65 s of span at 100 s, 84 s without the clenches). Locked from the clean seconds at 105 s. No control locked |
| Golden middle and the 1.5 control both truly coupled | The control is locked. The golden row reads "broadband" in every frame and is never marked |
| Golden middle truly coupled, its lowest rhythm broad (wandering by 0.5 Hz), 4 recordings of 240 s | Golden locked in 480 of 480 frames after 120 s in 4 of 4, lock 0.83 to 0.92, never broadband. The 1.5 control: lock 0.21 to 0.26, marked in 253 to 480 frames |
| The simulator's harmony scene and its other scenes through the WebAssembly build, 3 recordings of 240 s each, no blinks | Harmony scene: golden middle locked from 81 to 82 s in 3 of 3, lock 0.71 to 0.74, level up to 0.69; the 1.5 control 0.22 to 0.34 and marked in 1 of 3 (from 219 s), golden still marked. Golden scene (same peaks, independent phases): cascade state on in 836 to 856 of 960 frames, harmony dark, largest level 0.02. Resting, alpha and octave scenes: nothing locked, largest level 0.05 |
| The harmony scene since 26 December 2026 (golden 10, 16.18, 26.18 Hz and octave 5, 10, 20 Hz together, the 16.18 Hz rhythm made from alpha and a faint 6.18 Hz one), 3 recordings of 180 s | Golden and octave states held together for 102 to 145 s in 3 of 3, golden middle locked in 393 to 397 of 720 frames |
| Non-sinusoidal alpha with its true 20 Hz harmonic | `octave.middle` locked in 8 of 8, from 81 to 87 s, with `one_waveform`. Golden rows dark |
| Three independent rhythms at 5, 10 and 20 Hz | Nothing locked |
| The same samples twice, and in packets of 12 and of 97 samples | Identical output |

The false-lock figures say "none in 96 recordings", which bounds the rate under about 3% of five-minute recordings with 95% confidence. They do not say it is zero.

**8. What is open.** Everything above is on synthetic signals. Before harmony is trusted on a person:

- Real blinks, eye movements, jaw clenches, chewing, talking and brow raises: does anything light, and do the controls light with it? The synthetic blink did not lock anything even ungated. A real one is larger and sharper.
- A phantom: two sine currents into a resistor or saline through the headset. If the sum frequency locks, the hardware makes combination tones and harmony must say so.
- The base rate in real eyes-closed sessions, by row, with the controls. The honest expectation is that golden harmony is dark in most sessions.
- Same person, two days. Harmony against the heights of its three bands, so that a change in power is not read as harmony (the level is phase only, but a band with no rhythm in it has a noisier phase).
- The reference lab's heavier surrogates (block swap, phase randomization) against the live chance level.
- Whether the watchdog's one second on each side of a blink is more than is needed. It costs most of the data with the eyes open.
- An amplitude gate on slots (the report's suggestion: drop a slot when a band is under half its usual strength) is not built. It would remove noisy phases and also remove data; untested.
- A reclock costs over a minute of darkness (seen in 1 of 12 recordings above: the clocks were set on a young track's first estimate, 9.65 Hz, and the rhythm was later read at 10.17). Because the clocks sum, slots taken at different clocks are comparable, so the slots could be kept through a slow drift and dropped only on a jump to another rhythm. Not built; untested.
- Presets: the span (120 s), the minimum span (60 s) and the thresholds do not follow the response-speed setting of section 15.

### 8.8 The second look for a golden cascade

Decision (27 December 2026, real recordings): one 8 s window sees a golden cascade only when each rhythm stands about 10 dB over the background. So when the first look holds no golden cascade, the engine looks once more, every second, at the mean of the last four windows laid end to end (32 s; one may be missing).

**The rule: three or more rhythms in golden series, each at least 3 dB over the background in that mean, and closer to the series than chance.**

The background fit, the resolved limit, the tolerance, the scoring and chance A are the ones above. Chance is computed from every rhythm the second look sees, not only the ones in the series. The state follows from the same cascade by 8.4. Members that only the second look sees are output as tracks for as long as their cascade is.

It does nothing else. It never opens a band and never replaces a cascade of the first look. It does not look for octaves: a weak rhythm at twice alpha is most often alpha's own overtone, and only a tracked rhythm can be shown not to be (6.6). It is off while its 32 s may hold a reinforcement beat (section 16). It is slower: a cascade shows after about half a minute and fades over a similar time. Chance B is null for it.

How often it is right and wrong: `docs/research/real-recordings.md`.

## 9. Outputs: the measurement frame

The engine emits two kinds of frames, plus a once-a-second depth frame and a display trace eight times a second (the wave frame; both at the end of this section). Every field is a value, an uncertainty where it applies, and a validity (ok, or null with a reason). Field names here are indicative. The signal architect fixes the exact schema, versioned, before implementation starts.

**Slow frame, 4 per second**

- Time, engine version, parameter set id. Team review: both are now in every slow frame (`engine_version`, `param_id`). The id is a 64-bit hash of every EEG parameter name and value, as 16 hex digits; two sessions with the same id ran the same numbers. The heart parameters are recorded with the session (`info().params`) and are not part of the id.
- Per channel: signal quality measures, artifact reason, clean fraction.
- Per channel and composite: spectrum, background exponent and offset, flattened spectrum.
- Band summaries per channel and composite: power above background, and total power, for each named band, twice: over the band edges in force (scaled to the individual alpha frequency when one is set) and over the fixed edges (`bands_fixed`). Power above background is the one training uses, so that a change in overall signal level is not mistaken for a change in a rhythm.
- Tracks: id, centre frequency and standard error, integrated frequency and standard error, height above background, width, age, state (new, confirmed, fading), harmonic-of. Team review: also the track's height at every site (`heights`, one entry per site in site order: the height of the passing peak matched to the track there; null with "not confirmed" where no peak passes at that site, and with the site's own reason where the site has no spectrum), so a marker can be placed on the curve of whichever site is shown; and `low_confidence`, true for a track below 2 Hz (`low_confidence_below_hz`), where the estimator's smoothing and the high-pass shape the background and a Muse mostly sees eyes. The eye-activity half of the delta flag in 5.3 is not built.
- Pairs: for every pair of tracks at or under 30 Hz (8.1) and each of the five targets (golden ratio, octave, 3:1, and the controls 1.5 and 1.8), resolved, miss, closeness, evidence; and the pair's ratio in plain units with its standard error (8.2). A pair's `harmonic` flag is true when the pair is kept out of scoring: marked harmonic, not yet decided (pending), or two harmonics of one fundamental (6.6); `harmonic_test` gives the state and the test's numbers (lock, lock shifted, clock, span) for every pair near an integer ratio, null for others. Harmonic pairs stay in the list with their scores.
- Cascades: golden ratio and octave, as in 8.3.
- Chance: A and B, expected closeness and percentile, for pairs and cascades, and the reference closeness that 5% of surrogates reach (the chance line, 8.5).
- States: aligned state per target, with time in state, the statistic and the entry and exit thresholds in force; and the combined state, active only while both are (8.4).
- Harmony (8.7), `harmony`: `alpha` and `alpha_track` (the anchor), then `lower`, `middle`, `octave.lower`, `octave.middle` and `controls[]` (1.5 and 1.8). Every row has the same fields: `kind`, `ratio`, `clocks` (three, in Hz; null when there is no alpha), `members` (three: the clock and the confirmed track in its band, or null), `state` (null, building, not_locked, steady, locked, broadband) with `why` when null, `locked` and `locked_since` (the marked state), `level` (0 to 1; null under 60 s and for a steady row), `lock`, `lock_shifted`, `excess`, `chance`, `times_chance`, `percentile`, `span_s` (seconds of clean slots behind the numbers), `channels` (the temporal channels used) and `one_waveform`. Each number is measured or null with a reason. The golden rows are never shown without the octave rows, the controls and `chance` (rule 4).
- Hemispheres: for each track present on both sides, the frequency difference between TP9 and TP10, the amplitude balance, and phase locking between the sides. Caveat to carry into the UI text: all channels share one reference electrode, which inflates measured locking between them. The engine reports locking in excess of a time-shifted surrogate, not the raw value.

  Review: the time shift does not remove the shared reference. It removes only the locking that two narrow-band signals show by accident. Activity at the reference electrode appears in both channels at the same instant, and a time shift destroys it in the surrogate while leaving it in the measurement, so it is counted as excess. Measured with two independent sources: excess 0.09 with a silent reference (it should be 0; the floor at zero biases it upward), 0.12 when the reference carries the rhythm at half the sources' amplitude, 0.27 at equal amplitude. A truly shared source gives 0.65. On a Muse the number therefore cannot be read as synchrony between hemispheres, and "left and right symmetry" in 9.1 must not be bound to it as it stands. The field to add (schema change, not yet made) is locking that excludes zero lag, such as the imaginary part of coherency, reported beside this one, with the UI saying that zero-lag locking cannot be told from the reference.

  Team review: **locking and match are retired; lagged locking replaces them.** A second fault was found in the same field. The surrogate was a circular time shift, and a steady rhythm shifted in time is still locked to its partner: with one sinusoid on all four channels (complete locking) the excess read 0.16 for a 20 dB rhythm and 0.89 for a 12 dB one, and the "match" built on it read 0, 0.37, 0.61, 0.54, 0.46 within five seconds of a stationary input. So the measure read low for steady rhythms and high for reference activity. `locking_excess` and `match` stay in the frame for compatibility and are always null with the reason "not available". In their place each comparison carries:

  - `wpli`: the weighted phase lag index between the two sides in a band around the track's frequency (±1 Hz or half the track's width, whichever is larger), from Hann-windowed 1 s epochs overlapping by half over the longest stretch of the slow window that is clean on both sides (at least 6 epochs, 3.5 s; otherwise null, "insufficient clean"). A cross-spectrum at zero lag contributes nothing to it, so activity at the shared reference does not raise it.
  - `wpli_chance`: the same index, through the same code, with side B's epochs shifted against side A's by whole epochs of at least 1 s, wrapping, averaged over every such shift. The shift keeps both spectra, the number of epochs and the estimator's bias, and removes the relationship in time.

  Measured on 8 s windows (15 epochs), `compare.rs` tests: two independent rhythms read 0.344 against a chance level of 0.342; the same with a shared reference rhythm of equal amplitude 0.343 against 0.334 (the old measure: 0.27 excess); a common source arriving 23 ms later at the second site 1.00 against 0.37. Two limits belong in any text that shows the number. A common source at zero lag is invisible to it (0.25 against 0.31), so a low value does not mean the sides are unrelated. And a rhythm that stays coherent for longer than the shifts is locked to any copy of itself: for two pure sinusoids both the index and its chance level read 1, and then the locking cannot be told from steadiness. With 15 epochs the chance level is about 0.34, not 0: the index is only ever read against it.

  No summary replaces `match`. A "left and right match" number needs frequency agreement, amplitude balance and lagged locking combined by a rule validated on a real headset, and none has been.
- Front and back: the same comparison between the frontal pair and the temporal pair.

**Fast frame, 32 per second**

- Time.
- Per track: instantaneous frequency, amplitude, height above background, phase, lock, confidence (defined in section 7), delay.
- Artifact flag for the current moment, so the sound can thin immediately when the signal is bad.

### 9.1 Bindings

These tables are a contract. A sound or visual element may read only the field listed, plus its declared smoothing.

Sound:

| Sound element | Field |
| --- | --- |
| Tracking tone pitch | Fast frame instantaneous frequency × 32, brought down by octaves and sounded on the nearest note of the major sixth chord (root to two octaves above it) whose root is the alpha track's frequency × 16 as measured over the first 30 s of alpha in the session (stack tuning, the default), or exactly (exact tuning, tests only). Every pitched sound keeps the warm voicing and the sound rules in `app/src/audio/README.md` |
| Tracking tone loudness | Fast frame height above background, with a loudness ceiling |
| Tone present or absent | Track state and lock |
| Warmth and steadiness of the alpha tone | Alpha power above background relative to the person's baseline, and how long it has held |
| Bloom into a soft chord | Golden ratio aligned state and excess alignment. The chord is built from the measured tracks' own tones |
| The different bloom for octaves | Octave aligned state and excess alignment |
| A third, distinct bloom when both hold at once | Combined state (`states.both`), and both excess alignments. It must be recognisably neither of the other two |
| Thinning of the sound | Artifact flag, lost lock, or null |

Vortex, the live picture (2 December 2026). The picture is the fluid simulation of `vortex-physics.md`. Its full variable table is section 9 of that document; this is the part the app binds today, as implemented in `app/src/viz/vortex/drive.ts` (`driveFromFrame`) and stepped by `app/src/viz/vortex/timeline.ts`. One engine field per input. Every input moves to its new measured value on the declared ramp (`viz.ramp_s`); the fluid is stepped only across session time that slow frames have covered, each step using the latest slow frame at or before it, so with no frames nothing moves.

| What you see | Field | On null |
| --- | --- | --- |
| A ring for each rhythm, and where it sits | `slow.tracks[j].freq_integrated`, for tracks that are `confirmed`, not a harmonic, with a height | No ring |
| How strongly a ring turns, and how bright its moisture source is | `slow.tracks[j].height_db` | Not a member |
| Which rings are joined by inflow (spiral arms), and how many arms | `slow.cascades.phi.tracks`. A cascade track that is not a member breaks the chain at that point | No inflow, no arms |
| Strength of the arms and of the inflow | `slow.cascades.phi.excess_a` or `excess_b` (the chance setting, section 15) | No chain. At or below chance (excess 0) there is no chain either |
| The pitch of each annulus | The measured ratio of its two members' integrated frequencies (the same quantity as `slow.pairs[].log_ratio`) | No inflow |
| Octave rings and the standing wave between them | `slow.cascades.octave.tracks` and `excess_a` or `excess_b` | No chain |
| Arms and rings together | Nothing of its own: both chains present in the same fluid. `states.both` selects only the words of the text alternative | |
| Stirring of each electrode's sector at each level | `slow.spectra[e].bands[k].power` and `.above_bg_db` (the background's share of the band power), minus its own running mean (`vortex.stir_mean_tau`), for AF7, AF8, TP9, TP10. Beta and gamma share the innermost level | Paddle off at once, mean frozen |
| Heat of unorganised activity | The same amplitude, not mean-removed | Off |
| How hard a paddle acts | `slow.quality[e].usable` and `.clean_fraction` | Zero |
| Paddles paused | `fast.artifact` | |
| Heat under the storm (how far the inflow reaches) | `heart.coherence.score` | Reference ocean |
| Drag on asymmetries | `heart.vagal.vagal_index` | Base drag |
| Slow swell of the inflow | `heart.respiration.phase`, else `heart.breath_phase`; depth from `heart.rsa_bpm` | No swell |
| Swell of the whole field | `heart.coupling[]` (`value`, `chance`, `p`, not `suspect_artifact`); and the coupling service's cardiac-phase locking of alpha (`CouplingReading.relations.cardiac`), by the same formula | Zero |
| Pulse through the inflow | `heart.beats[]` not flagged: time since the latest beat | No pulse |
| Lock between the two layers; the well | `depth.sync[].wpli`, mean over measured pairs | Zero |
| Calm water, with the reason shown | No member; reason from channel quality, then spectra, then "no confirmed peak". Frames stopped: the picture stays as it was, veiled, with "No data" | |

Shown beside the picture in Data, never driving it: `slow.cascades.phi.closeness` as golden ratio alignment, `slow.cascades.octave.closeness` as octave alignment, and each one's `chance.a.closeness` or `chance.b.closeness` as its chance level (rule 4); a ring and label at each member's integrated frequency.

In `vortex-physics.md` section 9 and not bound yet, because the solver has no input for them: hemisphere match and balance (the `m = 1` forcing), `depth.lrtc` (memory of the moisture), `band_edges` and `iaf_hz` (the solver's level edges are fixed), fog from channel quality, and pausing the arm sources on `fast.artifact`. `ch2` is not an engine output.

Harmony (8.7) is in the frame and bound to nothing yet. When it is bound, this is the contract. An event (a sound that starts, a change in the picture's form) reads `harmony.lower.locked` or `harmony.middle.locked` and nothing else: never `level`, `lock` or `times_chance` against a threshold of the binder's own. A graded element reads `level`, which is null under 60 s and for a steady row, and 0 at or below every shifted copy. For a golden row it reads `level` only while the row is not `broadband`. A `steady` or `broadband` row is shown as that word and sounds nothing. Wherever a golden row is shown, the octave rows, the two controls and `chance` are shown with it. Harmony is a separate indicator: it does not strengthen, replace or gate anything bound to the cascades above, and the arms and rings stay on the cascade fields.

Hurricane, from the plan's table. This is the earlier procedural visualizer (`app/src/viz/hurricane.ts`), now shown only on a device that cannot run the fluid:

| What you see | Field |
| --- | --- |
| Rotation speed | Frequency of the strongest confirmed track |
| Number of spiral arms | Number of tracks in the golden ratio cascade |
| How tightly the arms wind | Golden ratio excess alignment |
| Ring structure | Octave excess alignment |
| Arms and rings together, in a form of their own | Combined state (`states.both`). Distinct from arms alone and from rings alone, so that "both at once" can be seen without reading the numbers |
| Brightness of each arm | That track's height above background |
| Clarity of the eye | Time the cascade has held |
| Left and right symmetry | Not bound. `match` is null ("not available") until a validated summary exists (section 9, hemispheres); the halves are drawn aligned and the readout says "not measured" |
| Pulse through the eye wall | Detected heartbeat (section 13) |
| Slow swell | Measured breathing rhythm (section 13) |
| Scattered cloud, no structure | Null, with the reason shown |

**Depth frame, 1 per second** (added 28 November 2026; research and evidence in `docs/research/frontier-measures.md`)

- Per channel, on its latest 4 s clean stretch: Lempel-Ziv complexity (median-binarised, normalised), multiscale sample entropy at 5 scales and their sum, Higuchi fractal dimension. Medians over measured channels.
- The all-channel aperiodic exponent, copied from the slow frame.
- Long-range temporal correlations: DFA exponent of the temporal alpha amplitude (one value per clean second, last 300 s), null until 120 clean seconds exist.
- Phase-amplitude coupling on the temporal signal, theta phase to beta and to gamma amplitude: Tort modulation index, the mean of 50 circular-shift surrogates through the same code (seeded from the session seed and update count), z, and coupled at z of 3 or more.
- Weighted phase lag index in the alpha band for TP9-TP10, AF7-AF8, AF7-TP9 and AF8-TP10, and the Kuramoto order parameter of all usable channels' alpha phases.
- Every value measured or null with a reason. The app receives depth frames on their own channel (`EngineClient.subscribeDepth`), so every consumer of slow, fast and heart frames is unchanged. `depth_enabled` switches them off.

**Wave frame, 8 per second** (Team review, 1 December 2026)

The display trace: what a screen may draw as "the live signal" of each sensor. Before it existed no frame carried a trace, and drawing the raw samples the app holds would have been a private filter (the rule in every role's brief: nothing computes its own version of a measurement).

- `t`: session time of the last sample in the frame. `rate_hz`: 128. `delay_s`: seconds between `t` and the moment the frame was produced (0.76 with the values below).
- Per EEG channel, in stream order: `name`; `uv`, 16 samples in microvolts; `why`; `gated`.
  - The signal is the conditioned one of 5.1 (high-pass, mains notch once the mains is known), then a linear-phase low-pass (Hamming-windowed sinc, half amplitude at 45 Hz, ±0.125 s long, under 0.1% left above 52 Hz) and every second sample. The low-pass is symmetric, so it adds no shift in time: `t` is exact for it. The high-pass and the notch are causal and their delay (a few milliseconds above 3 Hz) is not removed.
  - `uv` is empty, with the reason in `why`, when the channel is not usable (the channel's quality reason: "bad contact", "gap", or "warming up" during the 3 s recovery), when the frame holds samples flagged as failing quality, and while the gating detectors have no reference level yet ("warming up"). Never zeros, never a held trace.
  - `gated`: the gated stretches inside the frame as ranges of sample index, `from` inclusive to `to` exclusive, each with its artifact kind (blink, eye movement, muscle, motion, pop, gap). Ranges of different kinds may overlap; a sample is gated if any of the 256 Hz samples it stands for is. The samples themselves are still given, so a blink is drawn, dimmed, not hidden. This is the per-sample artifact mask in run-length form.
  - **Why the frame is 0.75 s behind.** Artifact flags are set after the fact: a step is seen 0.2 s late and padded 0.25 s backwards; the muscle detector looks at half a second and pads the same. A frame sent at once would show the start of every blink as clean signal. Frames are held back by `wave_hold_s` (0.75 s, the longest reach of those flags) so that the mask is right when the samples are drawn. Two things can still arrive later than that and are then missing from the mask: movement reported by the motion sensor more than 0.5 s late, and a channel failing quality, which is judged once a second (its trace then stops at the next frame).
- `pulse`: the pulse channel in use, through a causal 0.5 to 5 Hz band-pass, at the pulse stream's rate (64 Hz, 8 samples a frame), covering the same stretch of time, in the sensor's own units (arbitrary). Empty when there is no pulse stream, when no channel passes the pulse quality, when the pulse stream has not yet reached `t`, or on a dropout. The session glue fills it from the heart engine.
- Its own channel, like depth frames (`EngineClient.subscribeWave`). `wave_enabled` switches it off. No wave frames are produced for a stream whose rate is not a whole multiple of 128 Hz and of 8 per second.

### 9.2 Cascade frame: the five-stage fast branch (December 2026)

Beside the slow and fast paths, `crates/hb-engine/src/cascade.rs` runs a 2 s branch and emits a
cascade frame 16 times a second (`kind: "cascade"`). It answers the review of 3 December: the
8 s window is too slow for sub-second feedback, so drag, shear and quick sound swells come from
this branch while the slow path keeps confirmation, cascade depth and the aligned states. Sources
and the points where we follow Patrick Botte rather than the pasted write-up:
`docs/research/flameinmind-sources.md`.

1. Conditioning and gating. Its own 4th-order Butterworth band-pass (0.5 to 100 Hz), mains
   notch at Q 35 with the second harmonic. Blink gate on AF7 and AF8: a sample over 100 uV, or a
   swing over 150 uV within 0.25 s, freezes every accumulator from 0.1 s before to 0.3 s after
   (the frame is null with reason `artifact`; nothing is held). Soft muscle gate per channel over
   the last 1 s: rho = power 30 to 100 Hz over 1 to 100 Hz, gamma flatness over 35 to 100 Hz,
   g = 1 - s(25 (rho - 0.15)) s(10 (sfm - 0.65)), s the logistic. Muscle is declared only when
   both say so, so a narrow gamma peak keeps the gate open. The frame's gate is the lowest
   usable channel's. Under 0.2 the upper tier (peaks over 30 Hz, the top octave pair, high beta)
   is frozen.
2. Spectrum. Hann 2 s window zero-padded to 0.125 Hz, divided by the conditioning response,
   averaged over usable channels; weighted (1/f) robust linear fit of log power on log frequency
   over 1 to 45 Hz; local maxima at least 4 times the fit, refined by a parabola through log
   power, merged within 1 Hz, and confirmed only if the spectrum 1 s earlier had the same peak
   within 0.5 Hz.
3. Golden and octave chains: longest chain of peaks each phi (or 2) above the last within
   2 sigma (sigma 0.05 golden steps), index (1 - exp(-0.65 (L - 1))) times the amplitude-weighted
   link closeness. Ladders f0 phi^n anchored on the live alpha peak (first), 7.29 Hz and 7.83 Hz.
   Log-golden cepstrum of the peaks' excess over the fit at q = 1 and q = log2(phi), and the
   2nd-order spectrum's primary peak (additive spacings 1 to 20 Hz). Chance: 200 surrogate peak
   sets placed at random on the log axis (the live ladder keeps its anchor peak), through the
   same functions, redrawn every 8 frames or when the peak count changes; each score reports
   its mean, its p and its excess (score - chance) / (1 - chance).
4. Hemispheres and flow: theta-alpha analytic signals (4 to 13 Hz), PLV and wPLI for AF7-AF8
   and TP9-TP10 with time-shift chance; balance 1 - |L - R| / (L + R); flow
   ln(wPLI back x theta-alpha share back / high-beta share front).
5. Octave tiers alpha/4 to 4 alpha from complex resonators (6 cycles for phase, 1.5 for
   amplitude), dPAC and 1:2 phase locking per neighbouring pair over 2 s with time-shift chance.
   The multi-octave index is the geometric mean of the pairs' 1:2 locking above chance, times
   the muscle gate.

The five values (raw and one-pole smoothed): eye coherence = golden chain excess x golden
cepstrum excess (tau 1.2 s); octave intensity = multi-octave index x octave cepstrum excess
(1.5 s); wind shear = s(-flow) x min(1, front high-beta share / 0.15) (0.8 s); surface drag =
1 - gate (0.25 s); thermal floor = delta share of 1 to 45 Hz power (10 s). The smoothing starts
again after 2 s without a measured input. Hemispheric sync is its own output, not a factor of
the eye. The thermal floor carries only delta here: heart rate variability and Athena optics
come from the brain-heart link in the heart engine.

Native cost, 4 channels at 256 Hz: about 2 % of real time (tests/cascade.rs `cpu_budget`).

## 10. Choosing the methods: the bake-off

No method is adopted because it is standard or because this document's author expects it to win. Each stage has candidates. All are implemented in the Python reference lab first, run on the same test battery, and the winner is implemented in Rust.

### 10.1 Candidates

| Stage | Candidates |
| --- | --- |
| Spectrum | S1 multitaper. S2 Welch averaging with overlap. S3 irregular resampling, which separates rhythms from background by construction |
| Background and confirmation | P1 robust background fit plus the chi-squared height test (6.2, 6.3). P2 simple prominence over the median of neighbouring bins. P3 multitaper harmonic F-test. P4 fitted Gaussians over a fitted background, in the style of specparam |
| Peak frequency | Centroid above half height. Gaussian fit. Parabolic interpolation |
| Fast tracking | F1 narrow band-pass and analytic signal, instantaneous frequency weighted by amplitude. F2 phase-locked or frequency-locked loop. F3 short overlapping spectra with interpolation. F4 Kalman filter with an oscillator model. F5 cycle-by-cycle period measurement |
| Aligned state | T1 to T4 in section 8.4 |
| Chance level | Chance A, chance B, and the lab's heavier surrogates as the yardstick |

Note on P3: the F-test is built for pure sine lines. Brain rhythms are a little broad, so I expect it to miss real rhythms at 8 s. It stays in as a check on that expectation.

### 10.2 Test battery

The skeptic builds and owns the battery. The implementer of a candidate never sees the hidden answers.

**A. Planted cascades.** Synthetic recordings: background noise with a realistic slope (χ from 1 to 2), plus rhythms planted at known frequencies. Rhythms are realistic: 0.25 to 1.5 Hz wide, waxing and waning in bursts, drifting slowly. Planted as golden ratio cascades of 2, 3, 4 and 5 members, at 3, 6, 10 and 15 dB above background, at several starting frequencies.

**B. Planted octaves and near misses.** The same with octave cascades, and with steps of 1.5, 1.55, 1.7 and 1.8. This gives the tuning curve: detection rate as a function of the true ratio. A good method has a narrow curve centred on 1.618 and a separate one on 2.0.

**C. Nothing there.** Background noise only. Random peaks at unrelated frequencies. Real recordings with the samples shuffled, or shuffled in blocks shorter than one cycle of the slowest rhythm of interest (under 0.2 s). White noise, and a recording of a headset sitting on a table.

**C2. Spectrum-preserving surrogates (not "nothing there").** Decision (bake-off and fake test): recordings shuffled in blocks much longer than a cycle, phase-randomized, or with channels shifted against each other keep each channel's spectrum. A 2 s block holds 9 to 24 cycles of the rhythms in question; only the phase continuity across block edges is broken, and a spectrum does not see phase. So a correct engine **must still find** the source's peaks, ratios and cascades in them, and the pass rule is "same as the source", not "nothing". A whole-app test that found a golden ratio cascade surviving a 2 s block shuffle saw correct behaviour, and the same file shuffled sample by sample was calm, also correctly. These surrogates say nothing about whether spectral peaks are real. What they test is timing: chance B, and any measure that claims rhythms move together. The first version of this battery listed them under C; that was my error.

**D. Harmonic trap.** Non-sinusoidal rhythms that produce true harmonics at 2 and 3 times the base.

**E. Artifacts.** Recorded and synthetic blinks, eye movements, jaw clenches, frowning, swallowing, head turns, walking, a loose electrode, an electrode pop, mains at 50 and 60 Hz, a railed channel.

**F. Hard cases.** A peak drifting across a band edge. Two peaks close together. A peak splitting. Two tracks crossing. A cascade that forms and dissolves on a known schedule, to measure detection delay. Rhythms that come in short bursts.

**G. Link faults.** Dropped packets at 0.1%, 1% and 5%. A clock running 0.5% fast. Classic and Athena streams, 4 and 8 channels.

**H. Repeatability.** The same file twice (must be identical). The same recording analysed starting at different offsets. The same person on different days, for the report only.

**I. Blind files.** A set with hidden ground truth and seeds that no implementer has seen, used once, for the final choice.

### 10.3 Pass marks (provisional)

| Test | Requirement |
| --- | --- |
| A at 10 dB and above | Every planted peak confirmed in at least 95% of files. Integrated frequency within 2 reported standard errors of truth for 95% of tracks, with a median signed error under 0.3% (decision: "within 1%" is out of reach for rhythms 0.8 Hz wide or more in 30 s whatever the estimator; the mark is now that the reported error is honest and the bias small). Correct cascade length in at least 90% |
| A at 6 dB | At least 80% of planted peaks confirmed: kept as the goal. No candidate that holds α_peak reaches it (best in the bake-off 73%; the engine as reviewed is well below, see the notes). No false cascade members |
| A at 3 dB | Reported for information. Silence is acceptable. A wrong answer is not |
| B | Octave cascades labelled golden ratio in under 1% of files, and the reverse, shown on at least 300 files per arm (0 errors in 20 files only bounds the rate under 16%). Aligned-state rate for a 1.5 or 1.8 step under 10% of the rate at 1.618 |
| C | Confirmed peaks in background-only noise at or under the stated α_peak. Aligned state entered at or under the stated false alarm rate, given with a confidence interval and measured on at least 10 hours of nothing-there data. Cascades of 3 or more steps: no more often than chance A's own rate for the same number of tracks (unrelated peaks do form them at a known small rate, 8.5). Hurricane structure: none on files with no peaks |
| C2 | Same peaks, ratios and cascades as the source recording |
| D | At least 95% of harmonics marked as harmonic. No octave alignment credited |
| E | No confirmed peak, no aligned state and no cascade attributable to an artifact. Recovery within 3 s of the first slow window that no longer holds the artifact (decision: "within 3 s of the artifact ending" contradicts persistence over 8 s windows; with a track that resumes, 6.5, the returning rhythm also keeps its identity) |
| F | Detection delay and identity errors reported per candidate. The cascade schedule recovered with a median delay under 20 s |
| G | Up to 1% loss: results within the uncertainty of the clean run. At 5% loss: null, with the reason, and never a wrong value |
| H | Bit-identical on repeat. Offset changes results by no more than the reported uncertainty |
| Calibration | Reported standard errors match the actual spread of errors on test A, within a factor of 1.5 |
| Roadmap gate 2 | A synthetic 10 Hz signal reads 10.0 Hz within 0.1 |
| First real recordings (Team review) | Eyes closed, 5 minutes: an alpha track confirmed in at least 80% of frames. Headset on a desk, 2 minutes or more: no confirmed track. Eyes open, reading, 5 minutes: no aligned state. Headset pulse against a chest strap worn as a test instrument: RMSSD within 5 ms |

### 10.4 Decision rule

0. Decision (bake-off): a candidate must first confirm at least 95% of planted peaks at 10 dB and above. Without this step a detector that never fires wins step 1.
1. Among those, candidates are ranked by their failure rates in C, D and E, with confidence limits; a candidate clearly worse than another there is out. Staying quiet when nothing is there matters more than sensitivity. (The first wording, "fails any requirement", ruled out every candidate.)
2. Among the rest, prefer the best detection at 6 dB on test A, then the narrowest tuning curve on test B, then the lowest delay, then the lowest cost.
3. If two candidates are within noise of each other, pick the one that is simpler to explain to a user.
4. The signal architect writes the result up with the numbers, the skeptic signs it off against the blind files, and this specification is updated before any Rust is written for that stage.

## 11. Performance, determinism and the reference lab

- **Speed.** A slow-path update must finish in under 50 ms on a mid-range Android phone in Chrome (provisional). The fast path must run faster than real time with a wide margin. The engine runs off the main thread.
- **Memory.** Bounded. No growth over a two-hour session beyond the stored track histories, which are capped.
- **Determinism.** Rule 6. Floating point operations are ordered so that the browser build and the native test build agree. Replay of a recorded session reproduces the live frames exactly, and a test asserts it.
- **Reference lab.** Python, using established libraries, implements every stage independently. On the recorded test set, Rust and Python must agree: peak frequencies within 0.05 Hz, heights within 0.5 dB, the same confirmed tracks, the same aligned-state intervals within one slow frame. Disagreement blocks a release until explained.

  Decision (bake-off section 13): measured on the 21 fixtures, the two agreed on window peak frequencies to a median of 0.031 Hz, with 64% of matched peaks within 0.05 Hz, and on the confirmed set in 54% of windows. The sine and the empty files agreed fully. The rest of the difference is method, not error: the lab scores one composite of the channels with smoothed spectra, a power-law background and a tuned threshold; the engine scores each site with plain multitaper spectra, a curved background (6.2) and the analytic threshold split across sites. A centroid moves by a few hundredths of a hertz between those, which is a fraction of its own standard error (0.05 to 0.3 Hz). Until one method is implemented on both sides, the requirement that can be met and is worth holding is: frequencies of matched peaks agree within 1 reported standard error in 90% of cases; neither side confirms a peak in the empty files; the sine reads the same within 0.01 Hz; and every difference in the aligned state is explained by a named difference in method. The 0.05 Hz mark returns when the lab implements the adopted engine methods of this document (per-site spectra, curved background, the state rule of 8.4, the harmonic rule of 6.6), which is the next lab task.
- **Versioning.** The output schema, the parameter set and the engine each carry a version, stored in every session.

## 12. Support for personalized training

The owner wants many training programs, with enough variables that each person can find an approach that suits them, and a way to test which approaches work for a given person. The engine does not contain training programs. It gives the training roles what they need to build and compare them.

- **Any measurement can be a target.** A training program names a field from the frames: a band's power above background, a track's frequency or strength, a hemisphere match, an aligned state, a cascade length, time in state. The engine has no hard-wired "alpha mode".
- **Programs are data.** A program is a description, not code: the target field, the direction, how the threshold is set and adapts, the timing of blocks, and which sound and visual bindings are active. The protocol designer fixes the format. The engine guarantees the fields it reads are stable across versions.
- **Baselines.** The engine computes a resting baseline for every field, over a block the program marks as baseline, with mean, spread and the amount of clean data behind it. Targets are expressed relative to the person's own baseline.
- **Markers.** The app writes markers into the session: block start and end, the technique in use (for example breath focus, visualization, attention between the eyes, open monitoring, eyes open or closed), instructions given, and anything the user reports. Markers are stored with the raw data.
- **Block statistics.** For any marked block and any field, the engine reports the change from baseline as an effect size with a confidence interval, the time taken to first reach the target, the fraction of the block spent in the target state, and how stable it was. It also reports the clean-data fraction, because a technique that makes someone frown or move will show as lost signal.
- **Profiling.** A profile is the set of block statistics across techniques for one person, across sessions. The engine supplies comparable numbers and their uncertainty. It also reports when a difference between two techniques is within noise, so the app does not tell someone they are "a visualizer" on the strength of one noisy block. How techniques are chosen, ordered and interpreted belongs to the training methods researcher and the protocol designer.
- **Order and fatigue.** Block statistics carry the time since session start and the block's position, so the training roles can correct for people simply settling down as a session goes on.

### 12.1 Personal state signatures and sound anchors

The owner wants people to connect with emotional states, see them reflected in their own rhythms, and later learn to return to a state on hearing a sound that is unique to them. The engine's part is measuring whether a state is real and repeatable for that person. It makes no claim about what any emotion looks like in general. On four dry electrodes the evidence for reading specific emotions from EEG is weak, so a signature is always personal and always tested.

- **A signature is learned from marked blocks.** The user marks blocks in which they produced a state, and resting or contrast blocks. The engine builds a signature: the small set of fields, brain and heart, that differ most reliably between the state blocks and the contrast blocks for this person, with the range each takes in the state.
- **A signature must earn its name.** It is reported as "reliable" only when it separates state from contrast on blocks that were not used to build it, across at least 3 sessions on different days (provisional), better than a signature built from the same blocks with their labels shuffled. Until then it is "still learning", and the app says so.
- **Detection uses the same rules as alignment.** Entering a signature state uses a threshold set from the person's own chance distribution, with dwell and hysteresis (section 8.4), and a stated false alarm rate.
- **Anchors are gated by measurement.** A sound anchor may be paired with a state only while the signature is detected. The engine reports, per pairing, whether the state was actually present. Later, when the anchor is played as a cue, the engine reports how quickly and how often the signature followed, compared with blocks where no cue or a neutral sound was played. That comparison is how the app finds out, honestly, whether the anchor works for this person.
- **The profile holds it.** A user profile stores the baselines, the block statistics per technique, the signatures with their reliability history, and the anchors with their pairing and test history. Profiles stay on the user's device.

## 13. Heart and breath

Built after the brainwave path and in the same build. Every rule in section 2 applies.

Sources, in order of preference when both are present:

1. **Chest strap.** Beat-to-beat intervals over the standard Bluetooth heart rate profile. The Polar H10 is the first target. This is the source for variability measures.
2. **Headset optical sensor.** Pulse times with a quality measure. The pulse reaches the forehead a fraction of a second after the heartbeat, with a delay that varies a little, so it is adequate for a heartbeat sound and weaker for precise variability. Measures derived from it are labelled with their source.

Processing:

- **Beat cleaning.** Missed and extra beats and ectopic beats are detected from the interval series (an interval far from the local median) and marked. They are excluded from variability measures and never interpolated silently. The corrected fraction is reported, and above a limit (provisional: 5% in the window) the variability outputs are null.
- **Heart rate** per beat and smoothed, with the smoothing declared.
- **Variability.** RMSSD and SDNN over a moving window (provisional: 60 s, with a 30 s fast option marked as less reliable). Team review: the frame also says how full that window is, `hrv_clean_s`, the seconds of clean intervals inside it (0 to 60), so the first minute is drawn as a window filling and not as a blank. RMSSD's standard error now allows for neighbouring successive differences sharing an interval (the variance of the mean square is the squares' variance plus twice their lag-1 covariance, over their number). Against planted independent intervals the reported error is 1.0 times the actual spread of RMSSD (0.83 before; `tests/heart.rs`, `rmssd_se_is_calibrated`). From the headset's pulse sensor the value itself is still unvalidated: 64 Hz sampling alone adds a floor of about 11 ms in quadrature if pulse times were only as good as one sample, and the lab test against planted beats (15, 30, 50 and 80 ms) has not been run. Power in the low band around 0.1 Hz and the high band, from the evenly resampled interval series. A resonance measure: how much of the heart rhythm's power sits in one narrow peak between 0.04 and 0.26 Hz, with that peak's frequency. Each needs a minimum window of clean beats or it is null.
- **Breathing.** Rate estimated from the heart rhythm, marked as an estimate with a confidence, null when the rhythm has no clear peak. When the breath pacer is running, the engine reports how closely the measured rhythm follows it.
- **High variability state.** Defined relative to the person's own baseline, entered and left by the same threshold, dwell and hysteresis rules as section 8.4. It can be a training target and part of a signature (12.1).

Brain and heart coupling:

- Candidate measures: correlation between the heart rhythm and the slow changes in a band's power or a track's strength; phase locking between the heart's 0.1 Hz rhythm and those slow changes; changes in EEG time-locked to heartbeats.
- Every coupling value is reported with a time-shifted surrogate alongside (rule 4), and needs several minutes of clean data from both sources. Two slow signals drift together by accident very easily, so this is where the skeptic looks hardest.
- **Pulse artifact.** The heartbeat can leak into EEG directly, electrically or through skin movement under an electrode. A coupling that is strongest at the pulse rate itself, on one channel, is flagged as likely artifact and not reported as coupling.

Frame fields: beat times, intervals with flags, heart rate, the variability measures, resonance frequency and strength, breathing estimate, pacer adherence, high variability state, coupling measures with their chance levels, and the source of each.

The breath pacer is a guide and is labelled as the one element that is not a measurement.

### 13.1 Brain-heart link (link frame)

FlameInMind's brain-heart display: the heart rhythm around the 0.1 Hz Mayer wave against the brain's
infra-slow waves (`crates/hb-heart/src/link.rs`; sources in `docs/research/flameinmind-sources.md`).
A `link` frame comes four times a second while raw EEG arrives and a heart sensor is on.

- **Heart.** The current source's intervals (chest strap when fresh, else headset pulse) resampled to
  4 Hz by the same spline as the variability measures, over `link_window_s` (64 s).
- **Brain, two streams from the mean of the channels.** (A) the direct infra-slow potential, low-passed
  at `link_direct_lp_hz` and sampled at 4 Hz; (B) the theta-alpha amplitude envelope (4 to 12 Hz, RMS,
  sampled at 4 Hz). Each is band-passed to 0.04 to 0.4 Hz and scaled by its RMS, then blended with the
  direct weight w = 0.5 g, where g is the movement gate from the gyroscope and accelerometer
  (1 still, 0 moving; null without a movement sensor, so w = 0). Moving the head puts all weight on the
  envelope, which electrode drift and sway do not reach.
- **Mayer wave.** The heart spectrum's peak in 0.07 to 0.13 Hz, and its concentration: power within
  ±0.015 Hz of it over 0.04 to 0.4 Hz.
- **Golden alignment of the heart.** Closeness of f_HF / f_LF to phi or phi^2, beside the chance level
  from random peak positions in the two bands.
- **Coupling around the Mayer peak.** Phase locking (PLV), mean phase, power factor = PLV cos(phase),
  and magnitude-squared coherence, each beside its chance level and p from the brain series with
  randomised Fourier phases (`link_phase_surrogates`). Circular shifts were tried and rejected: two
  unrelated rhythms both near 0.1 Hz stay in step over a minute by themselves, and a shift kept that
  in step, so its chance level was far too low (synthetic test: unrelated rhythms passed 4 of 4).
  With phase randomisation the chance PLV for such rhythms is 0.6 to 0.9; a high PLV alone means
  little, which is why the chance level is always shown.
- **phi^9 bridge.** Distance of log_phi(alpha peak / f_LF) from 9 golden steps (carrier from the cascade
  frame's alpha peak), with chance from a uniform f_LF in the LF band.
- **Index and sea surface heat.** Geometric mean of PLV above chance, coherence above chance and Mayer
  concentration, and zero unless both beat all but `link_p_max` (5 %) of the chance draws (beating only
  the average draw lit the link 43 % of the time on noise beside an unrelated pulse); sea surface heat is that index smoothed with 15 s. Smoothed outputs for the storm and
  the sound: `sst` (15 s), `power_factor_smooth` (4 s), `bridge_smooth` (6 s), `imu_gate_smooth`
  (0.5 s), and `mayer_cos`, the heart's Mayer phase now (causal resonator). Null means fade, never hold.

Honest limits: the heart series ends at the last delivered beat, so the newest second or so of brain
signal waits for its beats; the Mayer phase "now" is at that last beat. Motion and contact gates are
provisional until the recorder's real sessions. FlameInMind does not publish its coupling statistic or
EEG band, so these are ours.

## 14. Provisional parameters

Every number here is a starting value. Each lives in one parameter file, is recorded in every session, and is expected to move in the bake-off.

| Parameter | Start value | Section |
| --- | --- | --- |
| Repairable gap | 12 samples | 3 |
| Repaired samples allowed in a window | 4% | 3 |
| High-pass corner | 0.5 Hz | 5.1 |
| Mains exclusion | ±2 Hz | 5.1 |
| Headset lines, `device_lines_hz`, `device_line_width_hz` | 21.33, 24, 32, 33.33, 34.67, 40, 42.67, 45.33 Hz; 0.2 Hz wide | 5.1 |
| Channel recovery time | 3 s | 5.2 |
| Artifact padding | 250 ms | 5.3 |
| Minimum clean fraction | 60% | 5.3 |
| Minimum clean stretch | 2 s | 5.3 |
| Slow window | 8 s (4 s option) | 6.1 |
| Slow update | 250 ms | 6 |
| Peak search range | 1 to 45 Hz | 6.1 |
| Background fit range | 2 to 45 Hz | 6.2 |
| Background curve coefficients | 3 (a quadratic in log-log; 2 is a plain power law, 4 a cubic) | 6.2 |
| Background residual limit | 3 times the expected spread | 6.2 |
| Background lack-of-fit limit | 1.25, over blocks 2 Hz wide | 6.2 |
| α_peak, false peaks per window | 1% | 6.3 |
| Peak width limits | estimator resolution to 6 Hz | 6.3 |
| Persistence | 2 of the last 3 windows | 6.3 |
| Peak hold after last pass | 2 s | 6.3 |
| Integration time for ratio scoring | 30 s | 6.4 |
| Weight of window errors in the integrated error | 0.5 degrees of freedom | 6.4 |
| Window error factor before two windows of history | 2 | 6.4 |
| Track joining distance | 3 standard errors or 1 Hz, whichever is larger; never more than the larger of 1 Hz and 8% of the frequency | 6.5 |
| Peak location: smoothing half-width | the larger of 0.4 Hz and 6% of the frequency | 6.4 |
| Peak location: two peaks, not one, when the valley is deeper than ripple at | 1% | 6.4 |
| A track resumes if its rhythm returns within | 30 s (the integration time) | 6.5 |
| Harmonic test (December 2026): pending until, `harmonic_min_span_s` | 12 s of clean data | 6.6 |
| Harmonic test: co-movement mark at, release below, `harmonic_comove_mark`, `harmonic_comove_release` | 0.3, 0.2 | 6.6 |
| Harmonic test: smallest shift, shift step, `harmonic_shift_min_s`, `harmonic_shift_step_s` | 2 s, 1 s | 6.6 |
| Harmonic test, periodic waveform: clock and lock to mark, to hold, `harmonic_clock_min`, `harmonic_periodic_lock`, `harmonic_clock_release`, `harmonic_periodic_release` | 0.95 and 0.85; 0.92 and 0.75 (over the full integration time) | 6.6 |
| Harmonic test: clock offsets searched, clock reset after the lower rhythm moves, `harmonic_clock_half_hz`, `harmonic_reclock_hz` | ±0.3 Hz, 2 Hz | 6.6 |
| Muscle band | 65 to 95 Hz, 6 dB over the resting median | 5.3 |
| Motion resting level | 25th percentile of the first minute | 5.3 |
| Plausible amplitude (standard deviation) | 1 to 100 µV; 200 µV in the child preset | 5.2, 5.4 |
| Fast update | 32 per second | 7 |
| Fast path delay limit | 300 ms | 7 |
| Lost lock time | 1 s | 7 |
| Fast amplitude floor | 1.73 background RMS amplitudes (background alone passes 5%) | 7 |
| Fast settling after gated samples | 4 filter delays | 7 |
| Resolved limit on s_x | 0.03 | 8.2 |
| Tolerance ε | 0.03 | 8.2 |
| Intrinsic tolerance τ | 0.01 | 8.4 |
| Control ratios | 1.5 and 1.8; 3:1 is logged as a fifth target | 8.1 |
| Dwell before entering a state | 5 s | 8.4 |
| Dwell before leaving a state | 5 s (at once when no rhythm is confirmed) | 8.4 |
| Lowest entry threshold of a state (evidence) | 2; exit 1 below entry | 8.4 |
| Fewest rhythms in series for a state, `state_min_members` | 3 | 8.4 |
| Second look: windows, lowest peak, interval | 4 of 8 s; 3 dB; 1 s | 8.8 |
| Excess alignment level | 5% of surrogates | 8.5 |
| False entries allowed | 1 per 10 minutes | 8.4 |
| Surrogates per chance estimate | 200 | 8.5 |
| Minimum lag for chance B | 10 s | 8.5 |
| Minimum difference between two tracks' lags, chance B | integration time + slow window (38 s) | 8.5 |
| Chance A placement | within the track's own band | 8.5 |
| History needed for chance B | 3 correlation times (114 s at 30 s integration) | 8.5 |
| Response speed presets | steady 30 s, quicker 15 s, slower 60 s integration | 15 |
| Slow update time budget | 50 ms | 11 |
| Depth frame interval | 1 s (work spread over the 4 slow updates) | 9 |
| Depth complexity window | 4 s clean, per channel | 9 |
| Sample entropy m, r; scales; decimation | 2, 0.15 SD; 5; 2 (128 Hz) | 9 |
| Higuchi largest k | 10 | 9 |
| Alpha envelope DFA span, minimum, boxes | 300 s, 120 s clean, 5 to 30 s | 9 |
| Coupling: shortest clean stretch, bins, surrogates, edge, smallest shift, threshold | 6 s, 18, 50, 0.5 s, 1 s, z 3 | 9 |
| Lagged synchrony segment, minimum segments | 1 s, 4 | 9 |
| Spectrum view: closeness at which an unaligned pair touching a cascade is drawn as the step forming (display only) | 0.3 | 8.3 |
| Vortex view: declared ramp of every drive input (`viz.ramp_s`) | 0.5 s of session time | 9.1 |
| Vortex view: running mean of each paddle's unorganised amplitude (`vortex.stir_mean_tau`) | 30 s | 9.1 |
| Vortex view: a heart frame, a depth frame, a coupling reading is not used when older than | 2.5 s, 2.5 s, 10 s against the slow frame | 9.1 |
| Vortex view: frames stopped (picture veiled, "No data") after; opacity of the veiled picture | 1 s of wall time; 0.35 | 9.1 |
| Vortex view: a jump in slow-frame time that restarts the fluid from rest | 2 s (or time running backwards) | 9.1 |
| Vortex view: steps per drawn frame at most (the steps owed are spread evenly over one slow-frame interval); wall time on stepping per drawn frame | 5; 10 ms | 9.1 |
| Vortex view: how far the picture may run behind the newest frame before steps are dropped | 2 s of session time | 9.1 |
| Vortex view: too slow for the device (fallback visualizer) when stepped frames stay further apart than | 100 ms for 5 s | 9.1 |
| Vortex view: reduced motion, share of session time each step advances the fluid | 0.35 | 9.1 |
| Vortex view: device pixel ratio cap, narrow (below 700 px) and wide | 1.5, 1.25, and the quality setting's own cap | 9.1 |
| Vortex view: zoom limits and start (rho at the edge of the circle); wheel, key step | 5.5 to 14, start 11; 0.003 per px, 0.25 | 9.1 |
| Vortex view: automatic framing until the person zooms: margin of the outermost confirmed ring inside the circle; fastest the view moves | 0.12 in rho; 1 rho per second of session time stepped | 9.1 |
| Vortex view: the scale control names the level whose ring is first at or outside the view edge less | 0.6 in rho | 9.1 |
| Vortex view: a tap selects the ring within; smallest ring labelled | 0.4 in rho; 14 px | 9.1 |
| Vortex view: a changed state is announced after holding | 2 s | 9.1 |
| Training target (Train tiles): spectrum site read; dB above background that counts as full strength; held from / released below (the state sounds' own levels); a gap between slow frames longer than this is not held time | temporal; 6 dB; 0.12 / 0.06; 2 s | 9 |
| Muse stream settle: EEG samples before the stream description is fixed; optical or motion starting later are off for that connection (`MUSE_SETTLE_SAMPLES`, device layer) | 1024 samples (4 s) | 3 |
| Recorder derived contact: SD of the last 1 s of raw µV per channel; good up to, fair up to, flat at or below, railed at (`RECORDER_HSI`, app/src/device/jsonl/encoder.ts; diagnostic only, never an engine input; docs/spec/muse-jsonl.md) | 50 µV, 100 µV, 1 µV, ±980 µV | 3 |
| Recorder stillness before a calibration recording: RMS head rotation over 1 s, and the settle length (`RECORDER_STILL_MAX_DPS`, `SETTLE_S`, app/src/device/jsonl/run.ts) | 5 °/s, 30 s | 3 |
| First connect retries after a NetworkError or GATT failure, and their spacing (device layer) | 2, 1 s apart | 3 |
| Spectrogram: frames shown, and dB above background at full brightness (display only, VIZ_GRAM) | 480 frames, 14 dB | 8.3 |
| Cascade dial: dB above background at the rim, and the dial's sweep (display only, VIZ_DIAL) | 14 dB, 300° | 8.3 |
| Session portrait: dB above background that fills a band's space, move of the strongest peak that breaks its line, most columns drawn, and the stretch compared in its sentences (display only, PORTRAIT) | 15 dB, 0.25 octave, 240, 60 s | 8.3 |
| Storm picture, medium quality: highest device pixel ratio drawn (display only, VIZ_QUALITY) | 2 | 8.3 |
| Conditioning low-pass, `lowpass_hz` (4th-order Butterworth; review of 3 December) | 100 Hz | 5.1 |
| Complexity measures on, `depth_complexity` (lab switch; measured 0.3 % of real time natively) | on | 9 |
| Cascade branch: frames per second, window, padding, `cascade_rate_hz`, `cascade_stft_s`, `cascade_stft_pad` | 16, 2 s, 4 | 9.2 |
| Cascade band-pass and notch, `cascade_bp_lo_hz`, `cascade_bp_hi_hz`, `cascade_notch_q` | 0.5 Hz, 100 Hz (4th order each), Q 35 with the 2nd harmonic | 9.2 |
| Cascade blink gate, `cascade_blink_abs_uv`, `cascade_blink_p2p_uv`, `cascade_blink_p2p_s`, `cascade_blink_pre_s`, `cascade_blink_hold_s` | 100 uV, 150 uV in 0.25 s, from 0.1 s before to 0.3 s after | 9.2 |
| Cascade muscle gate, `cascade_theta_rho`, `cascade_theta_sfm`, `cascade_kappa_rho`, `cascade_kappa_sfm`, `cascade_emg_freeze` | 0.15, 0.65, 25, 10; freeze under 0.2 (provisional until the recorder's sessions) | 9.2 |
| Cascade peaks: ratio over the fit, persistence, merge, `cascade_peak_ratio`, `cascade_persist_s`, `cascade_persist_hz`, `cascade_peak_merge_hz` | 4, 1 s within 0.5 Hz, 1 Hz | 9.2 |
| Cascade chains: tolerance, depth weight, `cascade_sigma_phi`, `cascade_lambda` | 0.05 golden steps (link under 2 sigma), 0.65 | 9.2 |
| Cascade ladders, `cascade_ladder_a_hz`, `cascade_ladder_b_hz` | live alpha first; 7.29 Hz, 7.83 Hz | 9.2 |
| Cascade chance: surrogates, redraw interval, `cascade_surrogates`, `cascade_chance_every` | 200; every 8 frames or when the peak count changes | 9.2 |
| Cascade octave tiers: cycles for phase and amplitude, window, surrogates, `cascade_pac_cycles`, `cascade_pac_amp_cycles`, `cascade_pac_window_s`, `cascade_pac_surrogates` | 6, 1.5, 2 s, 40 | 9.2 |
| Cascade 2nd-order spectrum chance placements, `cascade_ceps_lin_surrogates` | 64 (of `cascade_surrogates`) | 9.2 |
| Cascade spectrum channels, `cascade_spectrum` | "all" (option "ears": TP9 and TP10 only, as FlameInMind's help describes) | 9.2 |
| Cascade 1/f background model, `cascade_aperiodic`; knee full regrid every `cascade_knee_regrid` frames | "linear" (option "knee": Lorentzian, log10 P = a - log10(fk^chi + f^chi)); 16 | 9.2 |
| FlameInMind alpha-anchored series (your alpha peak first); fixed 7.29 / 7.83 Hz ladders, `cascade_landmark_ladders` | always on; off (landmarks optional) | 9.2 |
| Left/right alpha peak: per-side smoothing `cascade_side_smooth_s`, peak ratio `cascade_side_peak_ratio`, same-frequency tolerance `cascade_sync_tol_hz` | 4 s, 3.0, 0.25 Hz (at 1 s and 2.0, noise with no alpha in it matched itself) | 9.2 |
| Quiet forehead: the wearer's own reference from the session's start `cascade_quiet_rest_s`, averaging `cascade_quiet_smooth_s`; dB past it that counts as full `QUIET_FULL_DB` (`app/src/audio/bio-states.ts`) | 60 s, 8 s; 4 dB | 9.2 |
| IN THE FLOW: theta peak band `cascade_theta_lo_hz`..`cascade_theta_hi_hz`; back-over-front bar scale `cascade_flow_size_scale_db` | 4-8 Hz; 3 dB | 9.2 |
| Contact noise %: band from `cascade_noise_lo_hz` (mains excluded); good below `cascade_noise_ok_pct` | 55 Hz; 10 % (FlameInMind's figure; formula ours) | 9.2 |
| Cascade uniforms' time constants, `cascade_tau_eye_s`, `cascade_tau_octave_s`, `cascade_tau_shear_s`, `cascade_tau_drag_s`, `cascade_tau_thermal_s`; restart after, `cascade_ema_reset_s` | 1.2, 1.5, 0.8, 0.25, 10 s; 2 s | 9.2 |
| Brain-heart link window, `heart.link_window_s`; bands `link_lo_hz`..`link_hi_hz`, LF `link_lf_lo_hz`..`link_lf_hi_hz`, HF from `link_hf_lo_hz` | 64 s; 0.04 to 0.40, 0.07 to 0.13, 0.15 Hz | 13.1 |
| Link brain streams: direct low-pass `link_direct_lp_hz`, envelope band `link_env_lo_hz`..`link_env_hi_hz`, settle after a gap `link_settle_s` | 1 Hz; 4 to 12 Hz; 2 s | 13.1 |
| Link movement gate: `link_imu_acc_weight`, `link_imu_window_s`, `link_imu_kappa`, `link_imu_theta` | 50 deg/s per g, 4 s, 2, 2 deg/s | 13.1 |
| Link widths: Mayer `link_mayer_half_hz`, coupling band `link_band_half_hz`, golden `link_sigma_phi`, bridge `link_sigma_bridge` | 0.015 Hz, 0.02 Hz, 0.1 and 0.25 golden steps | 13.1 |
| Link chance: `link_surrogates`, `link_phase_surrogates`; most draws that may do as well `link_p_max`; edge trim `link_edge_s`; brain cover `link_min_brain_cover` | 200, 50; 0.05; 8 s; 0.8 | 13.1 |
| Link smoothing: `link_tau_sst_s`, `link_tau_pf_s`, `link_tau_bridge_s`, `link_tau_imu_s`; restart `link_ema_reset_s` | 15, 4, 6, 0.5 s; 2 s | 13.1 |
| Link brain stream from the back channels only, `link_back_only` | 1 (TP9, TP10 when present) | 13.1 |
| FlameInMind display: band `link_display_lo_hz`..`link_display_hi_hz`, sent every `link_display_every` frames | 0.02-0.167 Hz; 4 (once a second) | 13.1 |
| Heart second-order spectrum (ours): window `ceps_window_s`, beat train `ceps_fs_hz`, first band `ceps_spec_lo_hz`..`ceps_spec_hi_hz`, pad `ceps_pad`, peak range `ceps_peak_lo`..`ceps_peak_hi`, at least `ceps_min_beats` beats and `ceps_min_clean` clean | 16 s, 64 Hz, 0.4-10 Hz, 8, 0.4-1.2, 10, 0.8 | 13 |
| Alpha across sessions (Progress, `progress/alphaTrend.ts`): measured alpha a session needs; sessions in "where you started" and in "now"; least difference called a change | 60 s; 3 and 3; 1 dB, or the sessions' own scatter when larger | 14 |
| Flow's glow (`ui/session/glow.ts`): resting brightness; brightness and breath smoothing; breath size; oldest breath reading used | 0.14 of full; 2 s and 1 s; 12%; 3 s | 14 |

Team review, 1 December 2026: decided before the first Muse 2 recording is opened, so that the recordings test settled values instead of setting them by eye. "Engine" in the last column means the number is an engine parameter of that name; "display" means the engine carries and records it but does not use it; "decision" means a rule that is written here and not yet a parameter.

| Parameter | Value | Section | Kind |
| --- | --- | --- | --- |
| Highest frequency paired and scored, `ratio_search_hi_hz` | 30 Hz, until the 65 to 95 Hz muscle band is checked on a real headset | 8.1 | engine |
| Tolerance ε and resolved limit on s_x | both stay 0.03 | 8.2 | engine |
| A ratio label earns a second decimal at a standard error of, `ratio_label_fine_se` | 0.006 or less | 8.2 | display |
| Which chance level sets the state threshold, `state_chance` | stays "a" | 8.4 | engine |
| Surrogates per chance estimate | stays 200 | 8.5 | engine |
| Chance A placements | kept while the scored track ids are unchanged; redrawn when they change | 8.5 | engine |
| The chance line beside a closeness | the 5% reference (`ref_closeness`), not the mean | 8.5 | engine |
| Track flagged low confidence below, `low_confidence_below_hz` | 2 Hz | 9 | engine |
| Wave frame: rate, frames, low-pass, `wave_rate_hz`, `wave_frames_per_s`, `wave_lowpass_hz` | 128 Hz, 8 per second, 45 Hz | 9 | engine |
| Wave frame: low-pass half-length, hold, `wave_fir_half_s`, `wave_hold_s` | 0.125 s, 0.75 s | 9 | engine |
| Pulse display trace kept, `heart.ppg_trace_keep_s` | 4 s | 9 | engine |
| Lagged locking between sites: epoch, fewest epochs, band half-width, smallest shift, `compare_wpli_seg_s`, `compare_wpli_min_epochs`, `compare_wpli_half_band_hz`, `compare_min_shift_s` | 1 s overlapping by half, 6, 1 Hz, 1 s | 9 | engine |
| Harmony on or off, `harmony_enabled` | on | 8.7 | engine |
| Harmony span and smallest spans for a level and for the mark, `harmony_span_s`, `harmony_min_span_s`, `harmony_lock_min_span_s` | the clean slots of the last 120 s; 60 s; 60 s | 8.7 | engine |
| Harmony bands: spectral standard deviation of a parent band and where the window is cut, `harmony_band_sd_hz`, `harmony_window_sds` | 0.4 Hz (top band wider by root 2, or by 2 in the octave rows); 2.5 standard deviations, 1.0 s each side | 8.7 | engine |
| Harmony shifts: smallest and step, `harmony_shift_min_s`, `harmony_shift_step_s`; how often the numbers are recomputed, `harmony_refresh_s` | 2 s, 1 s; every 1 s | 8.7 | engine |
| Harmony marked state: enter and exit in times chance, dwells, `harmony_enter`, `harmony_exit`, `harmony_dwell_s`, `harmony_exit_dwell_s` | 4.0, 3.0, 5 s, 5 s | 8.7 | engine |
| Harmony "steady": lock of the shifted copies at or above which nothing is moving, `harmony_steady` | 0.5 | 8.7 | engine |
| Harmony reclock: how far alpha may move from where the clocks were set, `harmony_reclock_hz` | 0.5 Hz | 8.7 | engine |
| Harmony muscle gate: top clock above which it applies, and the most the muscle band may stand over rest, `harmony_muscle_above_hz`, `harmony_muscle_db` | 13 Hz, 2 dB | 8.7 | engine |
| Harmony spacing: how far each side of golden and how finely it is looked for, as a share of alpha, `harmony_place_half`, `harmony_place_step`; distance from 1.618 to become and to stay golden, `harmony_place_enter`, `harmony_place_exit` | 0.15, 0.015; 0.03, 0.045 | 8.7 | engine |
| Harmony broadband: share of a golden row's lock that a locked control must reach, to enter and to leave, `harmony_broadband_enter`, `harmony_broadband_exit` | 0.75, 0.6 | 8.7 | engine |
| Harmony frontal watchdog, `harmony_watchdog` | on (off is a test switch) | 8.7 | engine |
| Hero spectrum site, `display_site` | temporal | 9.1 | display |
| Spectrum frequency axis, `display_f_lo_hz`, `display_f_hi_hz` | 1 to 45 Hz, logarithmic | 9.1 | display |
| Flattened spectrum vertical axis, fixed, `display_flat_lo_db`, `display_flat_hi_db` | −3 to +20 dB above background; until the first recording | 9.1 | display |
| Spectral density vertical axis, fixed, `display_psd_lo_db`, `display_psd_hi_db` | −20 to +30 dB re 1 µV²/Hz; until the first recording | 9.1 | display |
| Band power chart | the fixed edges (`bands_fixed`: 1 to 4, 4 to 8, 8 to 13, 13 to 30, 30 to 45 Hz); individual-alpha edges for training; gamma stays 30 to 45 Hz | 9 | decision |
| Sites the peak test runs on | all seven, as now. Candidate: the temporal and frontal composites only (2 tests instead of 7), per-channel spectra kept for display. Adopt only if the battery shows at most 1% false peaks per window on every background shape | 6.3 | decision |
| Blink and muscle reference levels | to become the 25th percentile of the first minute, as motion already is, with the thresholds rescaled on the battery. Not yet in the engine, which still uses the median | 5.3 | decision |
| Harmonics count toward octave alignment | no, by default. The co-movement thresholds (`harmonic_comove_mark` 0.3) stay until a real alpha with its true second harmonic is on file | 6.6 | engine |
| RMSSD window, `heart.hrv_window_s` | 60 s | 13 | engine |
| Largest acceptable error of headset RMSSD | 5 ms, against planted beats and against a chest strap | 13 | decision |
| Lowest pulse quality at which headset RMSSD is reported | the detection limit, `heart.ppg_min_quality` 0.35 and `heart.ppg_regularity_tol` 0.25 (planted-beat lab test, lab/results/2026-12-01-headset-rmssd-and-sensitivity.md: more windows reported, no added error, 0 of 1920 no-pulse windows reported) | 13 | decision |
| Pass marks on the first real recordings | eyes closed 5 min: alpha confirmed in at least 80% of frames; headset on a desk: no confirmed track; eyes open reading 5 min: no aligned state | 10.3 | decision |
| True sampling rate of the Muse 2 | to be measured. Ratios are immune to a clock error; every Hz label is not | 15 | decision |
| Recordings to ask for | 5 min eyes closed; 5 min eyes open; 1 min deliberate blinks; 1 min jaw clench and brow raise; 2 min headset on a desk; one eyes-closed session with a chest strap worn as the reference for headset RMSSD (a test instrument, not a product feature) | 10 | decision |

Reinforce (section 16), owner's go-ahead 3 December 2026. Starting values, to move with the echo measurements in 16.5.

| Parameter | Start value | Section | Kind |
| --- | --- | --- | --- |
| State must hold in silence before a beat may start, `reinforce_dwell_s` | 20 s | 16.2 | engine |
| Beat on, `reinforce_on_s` | 40 s | 16.2 | engine |
| Silent check, `reinforce_rest_s` | 20 s | 16.2 | engine |
| Beat depth fade in and out, `reinforce_fade_s` | 8 s | 16.2 | engine |
| Slow frames still tagged after the beat stops, `reinforce_tail_s` | the slow window plus `reinforce_echo_decay_s` (1 s): 9 s | 16.3 | engine |
| Fast frames still tagged after the beat stops, `reinforce_fast_tail_s` | 2 s | 16.3 | engine |
| No aligned state may start within this long of a beat, `reinforce_entry_block_s` | the integration time plus the slow tail: 39 s | 16.3 | engine |
| A track this close to the beat rate, or twice it, is `at_stimulus`, `reinforce_at_stimulus_hz` | 0.5 Hz | 16.3 | engine |
| Highest beat rate played, `reinforce_max_rate_hz` | 20 Hz | 16.1 | engine |
| Rate change that restarts the silent check, `reinforce_rate_step_hz` | 0.3 Hz | 16.2 | engine |
| Largest loudness swing of the monaural and isochronic methods, `reinforce_am_max_db` | 3 dB, sine shape only | 16.1 | audio |
| Binaural: share of the sound's own energy that is moved, by strength (light, medium, full). The stage listens to the sound and puts the cutoff where that share lies under it, between 150 and 700 Hz, fixed when the beat starts | 35 %, 65 %, everything under 700 Hz | 16.1 | audio (`BEAT_PARAMS`) |
| The same cutoff for a sound not yet heard | 250, 450, 700 Hz | 16.1 | audio (`BEAT_PARAMS`) |
| Monaural: the band under this swells, to a depth of 0.35, 0.65 or 1 by strength | 700 Hz | 16.1 | audio (`BEAT_PARAMS`) |
| A silent check counts only with this much untagged holding in it | 3 s | 16.2 | app (`DEFAULT_REINFORCE_PARAMS`) |
| The off record is written this far past the newest frame (wireless delay both ways) | 1.5 s | 16.3 | app (`DEFAULT_REINFORCE_PARAMS`) |
| Default | off. When switched on: binaural, light. Style and strength are the person's choice in the mixer | 16.1 | decision |
| States that carry a beat | alpha, theta, beta and delta. The state being trained goes first, then that order | 16.1 | decision |
| A beat faster than this is always light | 13 Hz | 16.1 | app (`DEFAULT_REINFORCE_PARAMS.gentleAboveHz`) |
| Gamma | no beat: its rhythm is above `reinforce_max_rate_hz`, in the roughness range | 16.1 | decision |
| Golden ratio and octave beats | built, switched off (`DEFAULT_REINFORCE_PARAMS.cascades`) until 16.5 passes on a real headset. The beat takes the rate of the cascade's strongest member at or under 20 Hz | 16.1 | decision |

### Band gate (app, `app/src/audio/band-gate.ts`)

| Parameter | Value | Meaning |
| --- | --- | --- |
| `seK` | 2 | Standard errors by which a band's power above background must clear zero to count without a tracked peak |
| `riseBands` | theta, alpha, beta | Bands that may be confirmed by band power alone. Delta and gamma need a peak (eyes and muscle on a Muse) |
| `fallbackSite` | all | Site read when the bound site has no usable spectrum |
| `SLEEP_MIX` | recordings 0.28, feedback 0, bed 0.6, calmLevel 1 | Balance of a sleep session: the chosen soundscape and the wake-up rise are real recordings at the level Night sounds starts with (near -25 dBFS RMS), state recordings sit under it, computer-made drops are off |
| `BED_PARAMS` | tauS 1.5, idleS 12 | How a night's recording follows its level, and when it stops once silent |
| `heartLatencyS`, `heartLateToleranceS` | 1.6 s, 0.1 s | Fixed delay from a measured beat to its sound. Longer than the 1.0 to 1.5 s the engine takes to confirm a headset pulse (simulator) and the 1.3 s a strap notification may wait, so beats keep their measured spacing and are not dropped as late |
| `RECORDED_PARAMS` | levelWindowS 0.05 to 1 by voice; bandHz: heart note up to 900, heart pulse up to 350, drops 300 to 2,500, harp and strings up to 2,000, bowl 180 to 2,000; edgeS 0.01; heart note level 0.11, attack 0.05 s, at most 0.6 s and 0.6 of the beat; drop attack 0.03 s, length 0.55 s, slowed to 0.4 at most; harp attack 0.06 s, ring 3 s, release 1.5 s; settle hands over after 1.4 s, rise 1, hold 0.4, release 2.4 s; breath air level 0.22; held sounds evened over 0.4 s | Real recordings for the short sounds the core times (`audio/recorded.ts`): marimba for the heartbeat, water drops for movement, folk harp, strings and singing bowl for rewards, strings for the settle and the breath chord, wind in trees for the breath guide (through the same breath filters), and clarinet, strings and singing bowl for the session cues. Timing, pitch and level are those of the computed voices, which sound only until a recording has been read |
| `eyeOthers`, `eyeLead`, `eyeRoom`, `eyeTauS` | 0.35, 0.8, 1.6, 1.5 s | At a fully open eye in the storm on screen: level of the other voices and of the leading one, room return, smoothing (`LIBRARY_PARAMS`) |
| `harmonyThin` | 0.55 | Share of its level every other state voice falls to while Harmony sounds (`LIBRARY_PARAMS`) |
| `journeyAlphaDb` | 10 dB | Sound package journeys: alpha this far above background is full calm. Real Muse 2 rest (four recordings, two people) reads 0 to 3 dB with eyes open and 5 to 11 dB closed, so the weather keeps moving with eyes closed (`LIBRARY_PARAMS`) |
| `journeyStrongest` | alpha, theta, golden ratio, octave, both | States a journey listens to in free play; the strongest one leads (`LIBRARY_PARAMS`) |

### Session goal voice (app, `app/src/audio/session-goal.ts`)

| Parameter | Value | Meaning |
| --- | --- | --- |
| `halfAt` | 0.5 | Stillness, breath harmony and focus count from here; strength grows from 0 there to 1 at the top |
| `heartFullBpm` | 6 | Heart rate this far below the calibration minute is full strength, bpm |

### Session average (app, `app/src/results/average.ts`)

After a session the results show one spectrum for the whole of it: the ear-sensor spectrum over its
fitted background, averaged over clear slow windows taken one full window apart. Frames touched by a
Reinforce beat are left out (section 16.3). It is app code and changes nothing in the engine.

| Parameter | Value | Meaning |
| --- | --- | --- |
| `minWindows` | 8 | clear windows before an average is shown (about a minute) |
| `peakZ` | 4 | standard errors, from the spread between windows, a peak must stand above the background and above the dip on each side |
| `peakMinDb` | 0.7 dB | and at least this high above both |
| `lineTol` | 0.048 | distance in ln ratio from a golden or octave step of the alpha peak (2 x `cascade_sigma_phi`) |
| `electricalHz` | 0.75 Hz | a peak this close to a line the room check found is shown as electrical and not counted |
| `headsetHz`, `headsetTolHz` | 8 lines, 0.4 Hz | the Muse's own electronic lines; no peak is named there |
| `chanceDraws` | 2000 | random placements behind the chance level, fixed seed |

Golden and octave are always shown together, each beside chance: the mean count when the same number
of peaks is placed at random, evenly in log frequency from 1 to 45 Hz, and counted by the same code.
A peak counts for the nearer of the two only, because three golden steps (4.24) and two octaves (4)
nearly meet.

Checked on 27 December 2026: no peak named in 12 simulated sessions of background alone; planted
rhythms at 10, 16.2 and 20 Hz all found, one golden and one octave. In 42 people's public Muse
recordings listening to music (doi 10.5281/zenodo.24517674, CC BY 4.0), each split in two, both
halves had an alpha peak in 17, a median of 0.42 Hz apart. Before the headset's lines were left out,
the 21.33 Hz one passed for an octave of alpha. With them out, eight halves had an alpha peak and
another rhythm: golden 1 hit against 1.6 by chance, octave 3 against 1.1, none beyond chance.

### Brain age (app, `app/src/brain-age/params.ts`)

An age read from three minutes of eyes-closed rest, from the raw samples of the four sensors. It is
app code and changes nothing in the engine. The model's own numbers (`model.json`) are written by
`lab/brain_age/train.py`; the study is `docs/research/brain-age.md`.

| Parameter | Value | Meaning |
| --- | --- | --- |
| `durationS` | 180 s | length of a reading, that of the recordings the model learned from |
| `minCleanWindows` | 45 | clean 4 s windows needed, of 89; otherwise "not measured" |
| `youngest` | 20 y | youngest age it learned from; the range shown never starts below it |
| `averageOf` | 5 | the number shown is the average of up to this many latest readings |

It is always shown with its range, never compared with the person's real age (the model leans to the
middle), and readings from the simulator are not kept.

## 15. User settings and things to verify

The owner's standing rule: where a design choice is a matter of the user's preference, the user gets the setting, with a sensible default. These three were first written as open decisions and are now settings. Each is saved with the session, and none of them can switch off the rules in section 2.

- **Which chance level the hurricane uses.** Default: chance A, "more aligned than random peaks would be", so a steady, lasting alignment still forms a storm. Option: chance B, "moving into alignment together, beyond where each rhythm usually sits". Both are always shown in the readout whichever drives the storm.
- **Response speed of alignment.** Default: steady, 30 s integration (section 6.4). Options: quicker (shorter integration) and slower. The setting is labelled with what it costs: a quicker reading has a wider uncertainty, more pairs come back "unresolved", and the chance level is recomputed for the chosen speed, so a quicker setting cannot manufacture alignment.

  Decision: the presets, by name, as the engine provides them (`Params::preset`), each a per-session parameter set recorded with the session:

  | Preset | Integration time | Track resumes within | Chance B needs | What it costs or buys |
  | --- | --- | --- | --- | --- |
  | steady (default) | 30 s | 30 s | 114 s of history | The reference behaviour |
  | quicker | 15 s | 15 s | 69 s | Follows a change in about half the time. The integrated frequency's error is about 1.4 times larger, so more pairs are unresolved and a ratio must hold more exactly to count |
  | slower | 60 s | 60 s | 204 s | Error about 0.7 times. Slow to form and slow to dissolve |

  What follows the integration time without further settings, checked in the code: the standard error of every integrated frequency (so the resolved rule), the chance A threshold's allowed fraction (integration time ÷ 10 minutes), the correlation time and the percentile floor of chance B, the history chance B needs, and the memory of the harmonic test. The resolved limit itself (0.03) and the tolerance do not change with speed: a quicker setting does not get an easier target.
- **Child.** A preset that combines with any speed: plausibility limit 200 µV (section 5.4). The individual alpha frequency is set separately, from the baseline.
- **Whether harmonics count toward octave alignment.** Default: no (section 6.6). Option: yes, in which case harmonic pairs are still marked as harmonic on screen.

To verify before or during implementation:

- Exact packet formats, scale factors and sequence counters for Classic and Athena, against muse-rs. Nothing in this document depends on a number recalled from memory.
- Whether the Muse 2's real sampling rate matches 256 Hz closely enough to ignore. Measure it with a signal generator.
- Whether 8-channel Athena data changes which composites are worth computing.
- All pass marks in 10.3, once the first real recordings exist.

## 16. Reinforce: optional beats that never mislead the engine

Reinforce adds a slow beat to the sound of a state the user is already in. The beat makes the hearing parts of the brain answer at the beat rate (a steady-state response), and that answer appears in the EEG as a narrow line at exactly that rate. The temporal sensors sit beside those parts. Left alone, the engine would confirm a peak that the app itself put there. This section exists to make that impossible. Rules 1, 4 and 6 of section 2 hold throughout.

### 16.1 What may be played

- A beat exists only for a state the engine currently reports, and its rate is a measured value from that state: the integrated frequency of the alpha track for alpha, of the theta track for theta, and of each member track for a cascade. No rate is ever taken from a preset, a target or a table.
- The rate is fixed when the beat starts and held. It does not glide after the track.
- No rate above `reinforce_max_rate_hz`. Rates from 30 to 150 Hz are the roughness range and are never played.
- Three methods, as built in `app/src/audio/library/beat-stage.ts`.
  - Binaural: in the left ear the band under a cutoff is moved up by the rate (single sideband); the right ear is untouched, so the ears differ by exactly the rate. One ear is moved by the whole rate, not each ear by half: a note that sits on the cutoff is part moved and part plain, and with a half-rate move it would beat at half the rate inside each ear, which is not the measured rate. Strength is how much of the low band is moved. The beat fades by sweeping the cutoff up from 20 Hz and back; moved and plain sound are never blended.
  - Monaural: the same sound in both ears, the band under 700 Hz swelling at the rate. Binaural falls back to this whenever the person has said they listen on speakers, or the Eye of the storm scene is on (its placed seats mix the ears).
  - Isochronic: the whole sound swelling at the rate, sine-shaped and limited to `reinforce_am_max_db`. Nature sounds and weather journeys always use this one.
- Nothing above 700 Hz is ever moved, so the sound keeps its own colour (measured: level within 0.3 dB, brightness within 2 percent, no step larger than the plain sound's own).
- The beat is a movement inside the state's own sound. It is never a separate tone and it never drives any visual.

### 16.2 The cycle

0. **Never during a reference.** No beat starts, and a playing one fades out, while the session takes its calibration minute or a baseline block. A session in which any beat played is stored with `reinforced: true`.
1. **Confirm in silence.** The state must be reported for `reinforce_dwell_s` with no beat playing and no tagged frame (16.3) in that stretch.
2. **Beat on.** Depth rises over `reinforce_fade_s`, holds, and falls over the same time, `reinforce_on_s` in all.
3. **Silent check.** For `reinforce_rest_s` the sound continues with zero beat depth.
4. **Decide.** If the state is reported from untagged frames alone during the silent check, go to step 2. If not, the beat stays off until step 1 passes again.

As built (`app/src/audio/library/beat-cycle.ts`): every beat takes its rate afresh from untagged frames when it starts, one beat plays at a time (alpha before theta), and a state that leaves fades its beat out at once. The cycle runs on the audio clock while the session is live; its records are written into the recording, so a replay reproduces the engine's output exactly without replaying the sound.

### 16.3 What the engine does while a beat plays

Built in the engine (`Engine::push_stimulus`, `tests/reinforce.rs`):

- The sound layer reports every change of a beat as a stimulus record: time on the session clock, method, rate, depth from 0 to 1, and the state whose sound carries it. Depth 0 means off; a fade is a run of records. Records arrive in time order, before the samples of their time. A rate above `reinforce_max_rate_hz`, a depth outside 0 to 1 or a record out of order is refused. The accepted records are kept (`stimulus_log`) and stored in the session beside the raw samples.
- Every slow and fast frame carries `stimulus` while it is tagged, and no such field otherwise, so a session with no beat serializes exactly as before. The tag holds the method, the rate, the depth in force and `tail`. A slow frame is tagged while the beat plays and for `reinforce_tail_s` after (by default the slow window plus `reinforce_echo_decay_s`, 9 s), which is when its spectrum first holds no beat-on sample. A fast frame is tagged for `reinforce_fast_tail_s` after.
- A tag never changes a measurement. Tracks, spectra and pairs are identical with and without it.
- In a tagged slow frame, a track within `reinforce_at_stimulus_hz` of the beat rate or of twice it is marked `at_stimulus`. It cannot be the evidence that keeps its own beat alive: only the silent check can.
- Aligned states (8.4): in a tagged frame the state machines are not updated, so a state neither starts nor ends on beat-on data. The hold is bounded by the beat length plus the tail. After the tag ends, the integrated statistic still holds beat-on data for an integration time; until `reinforce_entry_block_s` has passed (by default the integration time plus the slow tail, 39 s) a state may continue or end but may not start. Data touched by a beat can end a state and can never start one.

Consequence to weigh: with the default cycle (40 s on, 20 s rest) a beat is never more than 39 s in the past, so while Reinforce cycles no aligned state can newly start. A golden ratio or octave state that is already on continues and can end. This is the conservative rule until the echo is measured (16.5). If the echo at a strong track's own frequency proves negligible, the block can be limited to cascades whose member at the beat rate is weaker than a measured ceiling.

For the app layer, from the tag (built: `forScoring` in `app/src/ui/session/controller.ts`): everything that scores, trains or keeps a baseline (the cascade log, the mind index, training programs, the sleep run, the per-second rows) is given a tagged slow frame as a gap and a tagged fast frame as an artifact. The picture and the sound still get every frame. Not covered yet: depth frames, which the engine makes on their own channel without a tag. Still to build in the engine: chance levels with the stimulus condition applied, so a beat cannot raise a score above its own chance line.

### 16.4 Subtracting the echo (only if 16.5 calls for it)

The rate and timing of each beat are known exactly, so the part of the signal locked to it can be fitted and removed: per analysis window, a least-squares sinusoid at the stimulus rate and its second harmonic, phase referenced to the stimulus record, removed when its phase is stable across windows. This cannot tell an echo from a rhythm that has truly locked to the beat, so it supplements the silent check and never replaces it. Not built until the measurements say the echo matters.

### 16.5 Tests that must pass before Reinforce is trusted

| Test | Method | Pass |
| --- | --- | --- |
| Dummy head | Headset on a conductive dummy, earbuds playing each method at each depth | No confirmed track at the beat rate. Any line found is pickup, and its size sets the depth limit |
| Echo size | A person, eyes closed, gating off, beat on and off in blocks, each method | The size of the line at the beat rate is on file per method and per site, relative to that person's own alpha |
| Shifted beat | Beat placed 0.3 Hz away from the measured peak | Untagged frames never report the peak at the shifted rate |
| Sham | Same sound with zero depth, blind, alternating blocks | Any claimed effect of Reinforce is the difference between real and sham, from untagged frames only |
| Replay | A recorded Reinforce session replayed | Identical frames, tags and cycle times |
| Weak members | The echo size against the smallest cascade member the engine confirms | Cascade presets stay off until the echo is below that member's confirmation threshold, or 16.4 is built and shown to remove it |
