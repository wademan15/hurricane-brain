# hb-heart: decisions, open requests, things to verify

Owner: heart and breath engineer. Scope is spec section 13. Output contract: `HeartFrame` in
`app/src/engine/frames.ts`, schema 1. `src/types.rs` serializes to it field for field (checked by the
`json_shape_matches_contract` test).

## Decisions

**Spectral estimator: sine multitaper (3 tapers) on the 4 Hz resampled series. Not Welch, not Lomb-Scargle.**
- Resonance strength is "power within +-0.015 Hz of the peak". That needs about 0.015 Hz resolution,
  which means one segment of about 120 s. Welch with shorter segments cannot resolve it, and Welch with one
  segment is a single periodogram.
- A single periodogram has 2 degrees of freedom per frequency. With a Hann periodogram the breathing
  detector reported a breathing rate on 12.6% of frames of rhythm-free data (30 seeds). Chance peaks are
  common at 2 degrees of freedom.
- Sine tapers (Riedel and Sidorenko) give about 6 degrees of freedom at the same resolution, roughly
  +-(K+1)/(2T) = +-0.017 Hz at K = 3 and T = 120 s. They have a closed form, so no eigen-solver is needed.
  With them, false breathing reports fell to 1.6% of frames, and a 15/min breathing rhythm with a
  wandering rate was still detected on 100% of frames.
- Lomb-Scargle would avoid resampling. But it has the same 2-degree-of-freedom variance, and the breathing
  phase and coupling need an evenly sampled series anyway.
- Resampling uses a natural cubic spline through the clean beats (`resample_cubic`). Linear interpolation
  biased a 0.1 Hz rhythm's power about 5% low. The RSA test now measures LF at 1719 against 1800 expected.

**Beat cleaning.** Each interval is compared with the median of up to 11 preceding intervals from the last
30 s, flagged or not, so a lasting change of rate is accepted after a few beats. An interval more than 20%
from that median is flagged, and so is one outside 300 to 2000 ms. Flagged intervals are kept and shown, are
never values in the resampled series, and are excluded from SDNN. RMSSD uses only pairs of consecutive,
contiguous, clean intervals. Missed beats (about 2x), extra beats (two short intervals) and ectopic
short-long pairs are all caught by this one rule. They are not classified, because the treatment is the
same. The cleaning is causal, so a beat's flag is final when it is emitted.

**Strap clock.** Beat k is placed at `c + S_k`, where S_k is the running sum of intervals. The offset c
follows the smallest `arrival - S_last` seen: it snaps down at once and creeps up at 0.5 ms/s
(`rr_clock_creep`) to allow for drift between the two clocks. A notification that arrives more than
`rr_latency_max_s` plus half an interval later than its intervals can explain means intervals were lost. The
clock then re-anchors, and the next beat is marked non-contiguous: no successive difference and no
unflagged interpolation across it. The constant part of the BLE latency cannot be known, so beat times carry
the minimum notification latency. Measured with 0 to 0.4 s jitter and 3 dropped notifications: maximum
beat-time error 0.45 s or less, both runs of lost notifications detected, no false flags.

**PPG.** Every 16 samples, on a fixed grid of the sample index, so the result does not depend on how the
input was chunked, the last 8 s of each channel is band-passed zero-phase (0.5 to 5 Hz, biquads run
forward and backward, reflection padding). Peaks are searched only in data at least 0.75 s old
(`ppg_margin_s`), so the filter has data on both sides of them. PPG beats therefore arrive about 0.75 to
1 s late, and their `t` is the true pulse time, which is earlier than the frame's `t`.

Channel quality is (peak normalized autocorrelation at pulse lags) x (fraction of regular consecutive
intervals). Autocorrelation alone did not separate noise from pulse when the heart rate changes: on noise
it reached 0.58, and on a clean pulse with +-8 bpm RSA it fell to 0.59. The product puts noise at 0.33 or
below and clean pulse at 0.59 or above (12 seeds). The threshold is 0.45.

Peaks must exceed 40% of the median of recent peak amplitudes and be at least 0.33 s apart, with the
larger peak kept. The time is refined with a parabola. The first pulse after start or a dropout is not
emitted as a `Beat`, because `Beat.ibi_ms` is not nullable. It only starts the interval.

**High variability state.** stat = ln(measure / baseline median). The measure is RMSSD by default
(`high_hrv_measure` can be sdnn, lf_power, hf_power or resonance_strength). The baseline distribution comes
from per-second values inside `mark_baseline(t0, t1)`, and at least 60 s is required. Entry is at the 0.9
quantile, and at least +0.1, which is +10%. Exit is at the 0.6 quantile, kept below entry. There is a 5 s
dwell before entry. Exit happens on falling below exit, or on the statistic becoming null, because the
state is not claimed when it cannot be measured.

Not done: spec 8.4 asks for dwell and hysteresis to be applied to surrogates as well, to publish a false
alarm rate. No surrogate is run for this state yet. That needs a recorded-baseline null (see requests).

**Coupling.**
- The heart rate series is the 4 Hz instantaneous heart rate from clean beats. Samples bridged across an
  excluded beat or a dropout are unusable.
- Correlation and phase locking are both computed on the series band-passed to 0.04 to 0.26 Hz (FFT,
  circular), ignoring 12.5 s at each end. Correlating detrended but unfiltered series gave 14.5% false
  positives at alpha 0.05 on independent random walks (400 seeds), because a circular shift of a drifting
  series does not reproduce its accidental correlation. After band-passing the rate was 3.5%.
- The chance level is the mean of 200 circularly shifted surrogates, with lag 30 s or more. The surrogates
  run through the identical statistic function, and the observed value is that function at lag 0. The
  band-pass commutes with a circular shift, so the series are filtered once.
- For correlation, `chance` is the mean |r| of the surrogates and `p` is two-sided on |r|. For phase
  locking, `chance` is the mean PLV.
- p = (1 + count(surrogate >= observed)) / (1 + 200). The +1 makes it conservative and never 0. The
  contract text says "fraction of them at least as large"; the difference is at most 1/201.
- The surrogate seed is derived from the session seed, the series name and the window's end index, so it
  does not depend on call history.
- Coupling needs 180 s of jointly valid samples. Before that it is `warming_up` while the session is
  younger than the window, and `insufficient_clean` after. It is recomputed every 5 s (`coupling_update_s`)
  and frames carry the latest computation. This is a declared update interval, as for chance levels in
  spec 8.5.
- `suspect_artifact` is an input (`set_suspect_artifact`). When set, value, chance and p are null with
  reason `artifact` (spec 13: not reported as coupling).

**Breathing phase.** Phase 0 is the heart-rate maximum of the respiratory rhythm, which is the interval
minimum, and pi is its minimum. Heart rate rises during inhalation, but the delay between breath and heart
rhythm is not modelled. The phase is a least-squares sinusoid at the measured breathing frequency over the
last 1.5 cycles, ending at the last clean beat. It is projected to the frame time at that frequency for at
most 2 s (`breath_phase_max_ahead_s`), and is null after that. The projection is declared here because it is
the one forward step in the crate.

**Frames.** A frame is produced whenever beats of the active source arrive, and at least every
`frame_max_interval_s` (1 s) once any input has arrived. Frame `t` never decreases. `beats` holds the active
source's beats detected since the previous frame; beats of an inactive source are not replayed after a
switch. Source: chest strap while its last beat is 3 s old or less, else PPG while its last beat is 4 s old
or less, else `none`.

**Determinism.** All transcendental functions come from the `libm` crate, so native and wasm32 should agree
bit for bit. That is unverified: there is no wasm runtime test yet. Random numbers come only from SplitMix64
seeded by the session seed. There is no HashMap iteration. Byte-identical JSON on repeat runs is tested.

## Requests to the signal architect (frames.ts)

1. **Breath confidence field.** Spec 13 asks for the breathing estimate "with a confidence". `Measured` has
   only `se`. I report `se` from the spread of the instantaneous frequency divided by the square root of the
   number of cycles. If the UI needs a 0..1 confidence, add a field. I would fill it with the peak's share of
   breath-band power.
2. **PPG quality in the frame.** Spec 13 says pulse times come "with a quality measure". `HeartFrame` has
   nowhere to put it. I suggest `ppg_quality: number | null` (the active channel's quality) and maybe
   `ppg_channel`. The quality is available now through `HeartEngine::ppg_quality()`.
3. **Heart-rate smoothing declaration.** `hr_bpm` is the mean of clean intervals over `hr_window_s` (5 s).
   It might need a `window_s` or a parameter id on the frame, to meet rule 8.
4. **`corrected_fraction`** describes the RMSSD/SDNN window. The spectral window (120 s) has its own, which is
   not in the frame. It is only reflected in `too_many_corrections` nulls.
5. **Pulse artifact detection** (spec 13: "strongest at the pulse rate itself, on one channel"). That needs
   EEG-side heartbeat-locked analysis or a per-channel spectrum at the pulse rate. hb-engine owns the EEG
   samples. For now hb-heart takes `set_suspect_artifact(name, bool)`. I can supply beat times for
   heartbeat-locked averaging if hb-engine wants to compute it.
6. **Unify `Measured` and `Reason`** with hb-engine's copies. Mine are identical in shape: `se` is always
   serialized, as null when absent.
7. **High-variability false alarm rate.** To publish one, as 8.4 does for alignment, we need a null for the
   statistic. My proposal is circularly shifted baseline-period values run through the same
   dwell/hysteresis. This needs a decision on what "chance" means for a single-series state.

## Unverified (recalled, not checked)

- Polar H10 notification cadence (about 1 per second) and its RR resolution (1/1024 s, converted to ms by
  the device layer). The clock model only assumes notifications follow their beats.
- Typical Muse PPG channel layout (3 channels on Muse S/Athena, 64 Hz). Channel count is taken per push.
- The sine-taper resolution figure (K+1)/(2T) is approximate.

## Optics (optics.rs): fNIRS prefrontal oxygenation and blood oxygen estimate

Owner: heart and breath engineer with the Muse device engineer. Output: `HeartFrame.optics`
(`Optics` in `app/src/engine/frames.ts`). The key is absent when the optical stream names no known
wavelengths (Polar-only sessions, unnamed channels), so older frames and goldens are unchanged.
Nothing here has run on real hardware. Every number is in the parameter table (`heart.optics_*`).

**Routing.** The device pipeline already declares the optical channel names in the stream
description (`ppg.channels`): Athena `LO|LI|RI|RO` x `NIR|IR|RED|AMB` (16-channel mode: all; 8-channel:
NIR and IR at four sites, no ambient; 4-channel: NIR and IR at the inner sites), Classic
`ambient, infrared, red`. `hb-wasm` passed only the count; it now also calls
`HeartEngine::set_optics_channels(names)`, so the engine knows which channel is which. It also
forwards the EEG engine's motion artifact (any channel's `artifacts` containing `motion` in a slow
frame) to `set_optics_motion`. Package A's movement-sensor gate should call
`set_optics_motion(t, moving)` too (accepted input, documented, optional).

**Method.**
1. Ambient subtraction per site when an ambient channel exists (`optics_ambient_subtract`).
2. Block mean into 4 Hz bins on a fixed time grid (`resample_hz`), natural log of intensity.
3. Motion: a log-intensity step above `optics_motion_step` (3%) between bins, a stream gap, or the
   external flag gates the optics for `optics_motion_hold_s` after the last trigger. After a gated
   stretch each series is shifted to continue from its last good value (offset correction), so a
   sensor that settles in a new place is not read as a haemoglobin change.
4. Causal second-order Butterworth low-pass at 0.2 Hz (haemodynamic band; removes the pulse).
5. Modified Beer-Lambert law, dOD = ln(I0/I) = ln(10) d DPF (eps_HbO dHbO + eps_HbR dHbR), least squares
   over the wavelengths in use (NIR 730 + IR 850 by default; red 660 optional with
   `optics_use_red_for_hb`, poor penetration). I0 = mean over the baseline window. Extinction
   coefficients: Prahl's compilation (Gratzer and Kollias), cm^-1/M base 10: 660 nm 319.6 / 3226.56,
   730 nm 390 / 1102.2, 850 nm 1058 / 691.32 (HbO / HbR). DPF from the Scholkmann and Wolf (2014)
   general equation at age 30: 6.31 (730), 5.23 (850), 6.45 (660, outside the equation's fitted range).
   Separation assumed 3.0 cm outer, 1.5 cm inner. Output is micromolar under these assumptions: a
   relative change, comparable within one session only. The Classic site is too close to its
   source for fNIRS, so Classic gives only the blood oxygen estimate.
6. Baseline: `mark_baseline(t0, t1)` (the heart baseline call) or `mark_optics_baseline`. With
   neither, the first `optics_auto_baseline_s` (60 s) becomes the baseline (`source: "auto"`); a later
   marked window replaces it. Each site and wavelength needs 60% of the window clean.
7. Focus ("mental strength", Muse-style): m = mean over sides of the side HbO (mean of its sites).
   z = m / SD of m over the baseline window (floor 0.05 uM). level = 100 x clip(0.5 + z / (2 z_full), 0, 1),
   z_full = 3. Focused state: enter at z >= 1.0 held 5 s (a **boost**), leave at z < 0.5. A boost within
   60 s of leaving counts also as a **recovery**. **Score /100** = mean level over valid 4 Hz bins since
   the baseline (only bins in effort when the app calls `set_optics_effort(Some(true/false))`). So a
   session at baseline scores 50 and one held 3 SD above scores 100. A new baseline resets the focus.
8. SpO2 (uncalibrated estimate): per site with red and infrared, over 8 s, both band-passed
   0.5-5 Hz zero-phase; AC ratio = regression slope of red on infrared (robust to noise), R =
   slope x DC_ir / DC_red, SpO2 = 110 - 25 R (textbook linear approximation, not calibrated for this
   sensor). Null when perfusion index (2 sqrt 2 x RMS AC / DC, %) < 0.05, red-infrared correlation < 0.7,
   motion in the window, or the result outside 60-100 % (never clipped). Best site by correlation.
9. Frontier (labelled in frames.ts): hemispheric asymmetry (left minus right HbO); short-separation
   regression per side (outer HbO minus beta x inner HbO, beta fitted over 120 s, refitted every 5 s;
   `optics_focus_use_deep` uses it for focus, off by default because the inner sites' depth is
   unknown); Mayer-wave share (0.07-0.13 Hz power over 0.02-0.4 Hz of raw HbO, 120 s sine multitaper,
   peak frequency only when 3x the background median); neurovascular coupling: HbO against each slow
   brain series lagged 5 s, through the same `coupling::couple` (band-pass, correlation and phase
   locking, time-shifted surrogates) as brain-heart coupling.

**Verified (synthetic only, `tests/optics.rs`, `tests/optics.rs` in hb-wasm):** MBLL forward/inverse
round trip (2 and 3 wavelengths); planted +1.0 / -0.3 uM HbO/HbR recovered within 0.12 / 0.08 uM at
every Athena site under a large drifting ambient light (and wrong by 0.47 uM without ambient
subtraction); boosts, recovery and score; a 15% motion burst settling 6% off is gated and the series
rejoins within 0.2 uM; the external motion flag gates; SpO2 at R = 0.52, 0.6, 0.8 within 0.02 in R and
0.6 points; low perfusion is null; Athena 8 has no estimate; Mayer peak at 0.1 Hz; NVC r < -0.8 with
p < 0.05 for planted coupling; determinism; routing for all four layouts through `hb-wasm`.

**Not verified / open:** the Athena channel names and wavelengths (OpenMuse's, unverified by us;
red and Classic infrared wavelengths assumed), source-detector separations, whether AMB is truly
LEDs-off ambient, the SpO2 calibration (needs a reference oximeter), real motion artifacts, and
frame latency (bins close when the next bin's first sample arrives, so a frame lags the newest
optical sample by up to one chunk). The external motion flag only gates bins closed after it arrives.
`setOpticsEffort` exists on the wasm class but is not yet wired through the worker protocol
(`app/src/engine/protocol.ts`), and the app does not yet call `markHeartBaseline` at the calibration
minute (package B / lead integration).
## Headset heart, breath and body (headset features package A, 2026-11-28)

Spec: `docs/spec/headset-features.md` A. New files: `src/motion.rs`, `src/body.rs`,
`src/accel_breath.rs`, `src/position.rs`, `src/hr_zone.rs`, `src/pulse_artifact.rs`, tests in
`tests/headset.rs`. Every number is in `params.rs` (section "movement sensor" onward) and is
provisional. **Nothing here has run on a real headset.** Everything was checked only on synthetic
signals (tests listed at the end).

**Where the outputs go (decision).** Body, position, breathing from movement, heart rate zones, pulse
quality and the pulse-leak check are appended to `HeartFrame` (fields after `coupling`). The first
movement sample activates the heart engine in `hb-wasm`, so a headset session always gets heart frames
once a second, with `source: "none"` and null heart measures when there is no pulse. Chosen over a
new frame kind so consumers keep one heart-and-body clock and the `Frame` union does not grow. An
EEG-only session that sends no motion is byte-identical to before (`eeg_frames_identical_to_engine`).
In TypeScript the new fields are optional only so frames recorded by older engines type-check.

**Motion gate for the pulse (A.1).** Same rule and same defaults as the EEG engine's gate (gyro above
max(10 deg/s, 3 x resting rate) or accelerometer more than 0.05 g from its 1 s gravity estimate), so
pulse and EEG are gated at the same moments without the heart engine having to read the EEG engine's
internal flags. Each moving sample gates +-0.5 s (`ppg_motion_pad_s`) for the pulse. In gated
stretches no pulse peak is accepted; entering one starts a new pulse segment, so the next beat is not
contiguous (no successive difference, bridged in the resampled series) and the amplitude memory is
cleared. HRV windows therefore treat the stretch as missing: RMSSD skips it, and spectra are null if
it bridges more than `spec_max_bridge_s`. Ordering caveat: PPG peaks are searched 0.75 s behind the
newest PPG sample, so motion samples must arrive within about 0.75 s of the PPG packets of the same
moment; replays reproduce whatever order was recorded (deterministic). `ppg_quality` is the best
channel's quality, null with reason `artifact` while gated. `ppg_motion_gate = 0` turns gating off.

**Pulse leaking into the EEG (A.3).** `set_suspect_artifact` was never called. Now the session glue
passes raw EEG to the heart engine (`set_eeg_layout`, `push_eeg`; no frames, no clock advance). Every
coupling update, EEG is averaged time-locked to the current source's beats over 120 s (epoch -0.2 to
+0.6 s, per-epoch mean removed, epochs over 150 uV peak-to-peak skipped). Its RMS is compared with 40
surrogates where all beat times are circularly shifted by one common seeded offset. Suspect when
p <= 0.05 and ratio >= 1.5 with >= 60 epochs. A coupling series is flagged when a channel it is
computed from is suspect (`@temporal` -> TP9/TP10, `@frontal` -> AF7/AF8, anything else -> any
channel), OR'd with the manual flag. Synthetic: 5 uV pulse-locked wave in 10 uV noise on TP9 is
flagged (ratio 1.76, p = 1/41), the other channels not; 0 false alarms in 24 channel checks without a
leak. 3 uV was not flagged (ratio 1.44): sensitivity is limited by 120 s of beats. Limitation: the
heartbeat-evoked potential is real brain activity too; "suspect" means "time-locked to the pulse",
which is exactly what must not be read as coupling. Surrogate shifts near a multiple of the beat
interval partly realign beats, which makes the test conservative.

**Body stillness (A.4).** Per second: level = acc_mg + 1.0 x gyro_dps (acc_mg = RMS deviation from the
1 s gravity estimate). Two notions, deliberately separate:
- `still` is absolute (enter at level <= 6 for 3 s, leave at > 10 for 1 s). Same meaning in every
  session (sleep stillness %), works from the first second, gates breath and position.
- `stillness` 0..1, `zone` relaxed/neutral/active, recoveries and rewards are relative to the
  calibration window (Muse Body mode): stillness = 1 - ln(level / calibration median) / ln(4),
  zones with hysteresis (relaxed >= 0.75 / exit < 0.65, active <= 0.25 / exit > 0.35). Recovery =
  entering relaxed when the last non-neutral zone was active. Reward = every 10 s of continuous relaxed.
Calibration window: `mark_calibration(t0, t1)`; if never called, `mark_baseline` doubles as it. Needs
20 s of seconds with a level. Totals for results: `measured_s`, `still_s`, `relaxed_s`, `neutral_s`,
`active_s`, `recoveries`, `rewards`.

**Breathing from movement, fusion, harmony (A.5).** Accelerometer averaged to 10 Hz bins; over 60 s
(every bin present, no gated motion, `still`), axes band-passed 0.02-1 Hz zero-phase, reduced to the
principal axis, single sine-taper spectrum, peak in 0.04-0.5 Hz. Deviation from the spec's 0.1 Hz
lower edge: paced patterns go down to 3/min (4-7-8 is 19 s per breath, box 4-4-4-4 is 16 s), and a
peak exactly at a band edge cannot be found (6/min = 0.1 Hz was missed at 0.1). Also deviation: one
taper, not two: sine tapers of order 2 split a line into two lobes at +-1/T, and with a 40 s window
the summed spectrum's flat top biased the rate by up to 0.7 breaths/min (12 read as 11.3, 6 as 6.7);
with one taper and 60 s it reads 12.00 and 5.99. Quality = peak share / pure sinusoid's share;
reported when >= 0.35 and amplitude >= 0.2 mg (both unverified on hardware: the real sway amplitude
of a seated or lying head is not known to us). Synthetic: 3 mg sway at 12/min, 0.4 mg noise: rate
within 0.01, mean phase error 0.03 rad, 0/414 false detections without sway.
Fusion: both reported; within 1.5/min -> inverse-variance mean (`fused`), else the smaller se wins;
phase from the accelerometer when present (shorter delay), else the heart rhythm's (`phase_source`).
Harmony (pacer on): per second relative phase (measured - pacer cycle phase); over 30 s, harmony =
exp(-0.5 (rate diff / 1.0)^2) x phase-locking value; needs 80% of seconds. Bands low < 0.5 <= medium
< 0.9 <= high. Synthetic: sway at the pacer rate 0.998 (high); sway at 9/min against a 6/min pacer
0.002 (low). The phase origin of the movement estimate is not tied to in- or out-breath; harmony uses
phase locking, which ignores a constant offset, so it does not matter there.
Pacer: `set_pacer_pattern([in, hold, out, hold])`; `set_pacer(bpm)` still works and is the even
pattern [30/bpm, 0, 30/bpm, 0]. `respiration.pacer` carries the guide's cycle, segment and progress
for the breath-guide sound. Pacer adherence (heart rhythm, unchanged) uses the pattern's rate.

**Head position (A.6).** Gravity estimate (2 s low-pass) mapped to head axes by
`position_up_axis`/`forward`/`left` (defaults +z up, +x forward, +y left: **unverified for every Muse
model**; check on the owner's Muse 2 first: sit upright, then lie on the back, read `pitch_deg`).
Upright when tilt <= 45 deg, else back/front/left/right by the larger of the forward and left
components. Only while `still`; a new label needs 5 still seconds; totals per label for sleep results.

**Heart rate zones and rewards (Muse Heart mode).** Calibration median of per-second HR; zones low
(<= -1 bpm, exit > -0.5), high (>= +3, exit < +2). Events: `reward` every 10 s of continuous low,
`new_low` when HR drops 0.5 bpm below the lowest seen (calibration included; at most every 10 s),
`recovery` high -> low. Session low/high/mean of per-second HR. Works with headset pulse or strap.

**Exploratory measures.** `rsa_bpm`: peak-to-trough heart rate swing at the combined breathing rate,
least-squares sinusoid over the last 60 s of the 4 Hz HR series (synthetic: 6.65 for 6.6 expected).
`body.tremor_mg`: accelerometer magnitude RMS in 4-12 Hz (causal biquads at the nominal 52 Hz),
while still only. No validation of either against physiology; they are numbers to explore.

**Not done / open.**
- Ballistocardiogram (heartbeat from the head's movement) was considered and not built.
- The heart-rate zones use the smoothed 5 s HR; with the headset pulse, motion makes HR null and the
  zone null, so zone time is not counted while moving.
- No real-hardware numbers: thresholds for `still` (6/10), sway amplitude floor, axis mapping and the
  pulse-leak sensitivity all need a real Muse recording.

Tests (`cargo test -p hb-heart --test headset`): pulse with two motion bursts (no beat inside, every
beat within 30 ms of a true pulse, quality null while gated), body zones/recovery/rewards/totals,
baseline doubling as calibration, movement breathing rate/phase/false rate/artifact null, harmony high
and low, pacer patterns and the bpm call, fusion rules, five head positions with dwell and movement,
heart rate zones/rewards/new low/recovery, pulse leak detection and false alarms, determinism and the
null contract, motion-only frames, RSA amplitude. `hb-wasm/tests/core.rs`
`motion_activates_heart_frames_with_body_blocks` covers the glue.
