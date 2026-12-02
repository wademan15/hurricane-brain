# Headset RMSSD and peak-test sensitivity (lab, 1 December 2026)

Team review fixes P1-9 (signal architect finding 21) and P1-12 (review sections D1, D2). Everything here ran through the engine's own Rust code: the heart engine (`crates/hb-heart`, called natively) and a copy of `crates/hb-engine` with lab-only parameters added. The copy at default parameters gives byte-identical frames to the engine on 5 cross-check fixtures (`lab/native/check_identical.py`, run on this commit). `crates/` and `docs/spec/` are not changed.

## Decisions

| Item | Decision | The numbers behind it |
|---|---|---|
| P1-9 headset RMSSD error, current detector (systolic peak, parabola) | Meets 5 ms at every true RMSSD (15, 30, 50, 80 ms) **only when the noise in the 0.5 to 5 Hz pulse band is at most about 3% of the pulse height and the head is still**. Above that it fails at low RMSSD, always upward. | Sweep: rms error at true 15 ms is 2.4 ms at 2.9% in-band noise, 4.5 ms at 4.7%, 8.3 ms at 7.0% (notched pulse); 4.8 ms at 3.3%, 9.1 ms at 4.9% (rounded pulse). Planted "still" (2.6%): 1.4 / 0.9 / 1.4 / 2.1 ms rms. "still, noisy" (5.2%): 5.2 ms at 15 ms. Contact-pressure drift in the band: 5.5 ms. Movement: 4.5 to 6.4 ms rms at 15 ms, p95 6 to 15 ms. |
| P1-9 upstroke timing (max slope, intersecting-tangent foot, half height, mean rise time, a matched template) | **Do not adopt.** None is better across conditions. Each wins one condition and loses another, and the foot and rise-time readings are worse than the peak in every noisy condition. | At 4.7% in-band noise, true 15 ms, rms: peak 4.5, half 5.6, slope 7.6, foot 11.4. Slope wins clearly only with in-band drift (3.4 vs 5.5); half wins only on a noisy rounded pulse (4.3 vs 6.6). The template, which uses every sample of the upstroke, times beats no better than the best simple point (5.9 vs 5.7 ms SD). |
| P1-9 channel-quality gate | **Adopt** `ppg_regularity_tol` 0.25 (was 0.15) and `ppg_min_quality` 0.35 (was 0.45). | At true 80 ms, windows reporting an RMSSD go from 57% to 76%, and missed beats from 38 to 14 per 1000, with no change in error (rms 2.2 to 1.9 ms). On 240 recordings with no pulse, 0 of 1920 windows report an RMSSD under any setting. |
| P1-9 hero | **Headset RMSSD does not go on the hero yet.** The engine cannot yet tell whether it is below the 3% noise line, and the Muse's real in-band noise is not known. Decide with the Polar-referenced eyes-closed recording (review section E). | See "What would let the headset number on the hero" below. |
| P1-12 two-composite peak test, as specified (temporal and frontal composites only, α/2 each) | **Do not adopt.** It confirms fewer rhythms than the current 7-site test in every cell, and it loses half of a rhythm present on one channel. | 6 dB, 1 Hz SD, all channels: 24% vs 29%. 10 dB, 0.5 Hz, TP9 only: 44% vs 76%. |
| P1-12 the reason, and the fix that works | A composite's height threshold uses one channel's degrees of freedom (K = 7). A mean of m channels has up to m K. **Measured composite degrees of freedom** (below) raises confirmation in every cell and never lowers it. | 6 dB, 0.5 Hz SD, all channels: 34% to 54%. 6 dB, 1 Hz: 29% to 43%. 8 dB, 1.5 Hz SD, temporal only: 31% to 46%. TP9 only: unchanged or better. |
| P1-12 measured composite degrees of freedom: default now? | **Not yet.** It meets 1% false peaks per window on power laws, white noise, a noise floor and a 90%-shared reference. On a background the quadratic fits badly (knee at 5 Hz, filter edges) it raises false peaks that are already over 1%. **Adopt it in the same change as the filter-edge fix of spec 6.2** and re-run this battery. A margin on the measured correlation buys the false peaks back only by giving the sensitivity back. | Per window, current to measured: knee 5 Hz 1.28% to 2.24%; low-pass 30 Hz 1.75% to 2.37%; high-pass 4 Hz 3.26% to 6.53%, with 12 tracks born in 1.67 h instead of 2. Margin 0.2: 1.41%, 1.80%, 3.74%, and the 6 dB gain falls from +20 to +8 points. |
| P1-12 smoothed peak location (spec 6.4, already in the engine) | **Keep.** Without it, broad rhythms split and drift. It confirms the same share as unsmoothed except for the 1.5 Hz SD alpha, where it confirms fewer. That is a cost, not yet explained. | 1 Hz SD: integrated rms error 0.247 vs 0.355 Hz, two tracks on one rhythm 1.2% vs 10.5%, stray tracks 0.0% vs 2.7%. 1.5 Hz SD: 0.471 vs 0.635 Hz, 3.1% vs 23.4%, 0.8% vs 10.5%. Alpha 10 Hz, 1.5 Hz SD, 10 dB: confirmed in 52% vs 74% of frames. |
| 6 dB pass mark (spec 10.3: 80%) | **Not met by any variant.** | Best, measured composite dof, all channels: 54% (0.5 Hz SD), 43% (1 Hz), 25% (1.5 Hz). |

Widths throughout are the standard deviation of the rhythm's Gaussian spectral shape, as in the spec: 1 Hz SD is 2.4 Hz full width at half height, 1.5 Hz SD is 3.5 Hz. The review's "1 and 1.5 Hz wide" is read as SD.

## Exact changes for the Rust port

### Heart engine (`crates/hb-heart/src/params.rs`; add both rows to spec section 14)

```
ppg_regularity_tol: 0.25,   // was 0.15
ppg_min_quality:    0.35,   // was 0.45
```

No change to `ppg.rs` timing. Keep the parabola-refined systolic peak.

### Peak engine: measured composite degrees of freedom (port only together with the spec 6.2 filter-edge fix)

In `Engine::slow_update` (engine.rs, the composite branch where `SiteSpec::from_members(mbs)` is built), when every member's channel analysis has a fitted flattened spectrum:

1. Bins `lo = ceil(bg_fit_lo_hz / df)` (2 Hz) to `hi = floor(peak_search_hi_hz / df)` (45 Hz).
2. For each member, rank its flattened spectrum over those bins (ties broken by bin index; deterministic).
3. ρ = mean over member pairs of the Spearman rank correlation, plus `composite_rho_margin` (0.0), clamped to [0, 1]. Ranks, not values: a rhythm present in both members raises ρ only a little, and that errs towards fewer degrees of freedom.
4. `spec.k = max(K, floor(K m / (1 + (m - 1) ρ)))`, with K the smallest member K and m the number of members.

The new `k` is used wherever `spec.k` is used now: the height threshold, the background-error term λ of `find_peaks`, and the level of the background fit. The code is `lab/native/patches/peak_test.patch` (`mean_rank_corr` and the block above it). New parameters: `composite_dof` ("min" | "measured"), `composite_rho_margin` (0.0). Expected per-composite K on the battery's backgrounds, from the formula: 30% of the variance shared (ρ about 0.09) gives 12 for a pair and 22 for all four; 90% (ρ about 0.81) gives 7 and 8.

### Not to port

- `peak_test_sites: "composites"` (the two-composite test). Rejected above.
- Any upstroke timing mode (`lab/native/patches/ppg_upstroke.patch`). Rejected above.

## P1-9: headset RMSSD

### Method

Planted heartbeat series (`lab/hb_lab/ppg_sim.py`) with RMSSD set exactly to 15, 30, 50 or 80 ms over 300 s, mean interval 0.78 to 1.08 s, with breathing, 0.1 Hz and slow components. Each beat becomes a pulse at the forehead after a transit time of 200 ms. In the "still" conditions the transit time varies with breathing (±2 ms) and at random (1.5 ms SD). The pulse is three Gaussians (systolic wave, reflected wave, diastolic tail) in two shapes: "notched", with a sharp systolic peak, and "rounded", where the reflected wave merges into one broad top. Beat to beat, the reflected wave varies by 10 to 20% and the rise time by 1 ms. Added on top: baseline wander with breathing; a slow drift with its power below 0.3 Hz; white and 1/f sensor noise; and in the "moving" conditions two small movements a minute under the motion gate, plus one larger movement every two minutes that the gyroscope sees. Sampled at 64 Hz on 3 channels (ambient, infrared, red at 40% of the pulse), with a matching accelerometer and gyroscope stream. All signals run through `hb_heart::HeartEngine` exactly as the app runs it, in packets of 6 samples. The RMSSD read is the frame's `rmssd_ms` over its 60 s window, at 8 times per recording.

The truth is the RMSSD of the planted heartbeat intervals over exactly the beats in the engine's window. This is what a chest strap reports. The transit-time variation is physiology, not detector error, and is included in the error, as it would be against a Polar strap.

"In-band noise" is the sensor noise after the detector's 0.5 to 5 Hz filter, as a fraction of the filtered pulse's height. It is the axis that places a real recording on these tables.

Assumptions, not verified on a Muse: the pulse shapes, the size of the reflected-wave variation, transit-time variability of 1.5 to 2 ms, the spectrum of drift, and above all the sensor noise. The Muse's real in-band noise is unknown, so results are given across it.

Change to the previous worker's simulator, and why. The drift was a random walk at 4 Hz joined linearly. Its 1/f² tail put 14% of the pulse height of noise inside the pulse band (measured), more than any other source, and it set the result by itself. Drift from vasomotion, posture and slow contact change sits below the pulse band, so "smooth" drift (rolled off above 0.3 Hz) is now the default. The random walk is kept as its own condition, `still_rw`, standing for contact pressure that changes continually.

Timing variants are the engine's detector text for text (`lab/native/src/ppg_variant.rs`, generated from `ppg.rs` by `lab/native/patches/make_ppg_variant.py`), differing only in where the pulse time is read on the band-passed signal:

- `peak`: the engine. It reproduced the engine's beats exactly in 640 of 640 recordings.
- `slope`: maximum of the central difference, parabola-refined.
- `foot`: intersecting tangents. The tangent at the steepest point meets the trough level, the trough being the minimum in the 0.35 s before the peak, parabola-refined.
- `half`: crossing of 50% of trough-to-peak, on a Catmull-Rom interpolant.
- `rise`: mean crossing time over all levels from trough to peak.
- `@8`: the same read on a 0.5 to 8 Hz band.

Beat cleaning and RMSSD are hb_heart's own.

### Results: planted conditions (16 recordings per cell, 60 s windows)

Each cell is bias / rms / p95 / share within 5 ms, against the true heart RMSSD. "Reported" is the share of windows with a value; the rest are null.

(engine == lab detector with peak timing in 640 of 640 recordings)

**ideal** (error = reported - true heart RMSSD, ms; 60 s windows)

| Timing | true 15: bias / rms / p95 / within 5 ms | true 30: bias / rms / p95 / within 5 ms | true 50: bias / rms / p95 / within 5 ms | true 80: bias / rms / p95 / within 5 ms | beat time SD ms: all / robust | missed, extra per 1000 | reported |
|---|---|---|---|---|---|---|---|
| engine | +0.0 / 0.2 / 0.3 / 100% | -0.1 / 0.3 / 0.6 / 100% | -0.1 / 0.4 / 0.8 / 100% | -0.4 / 1.2 / 2.4 / 100% | 0.4 / 0.4 | 10.5, 0.0 | 95% |
| slope | -0.0 / 0.1 / 0.2 / 100% | -0.1 / 0.2 / 0.6 / 100% | -0.1 / 0.4 / 0.9 / 100% | -0.5 / 1.3 / 2.7 / 100% | 0.2 / 0.2 | 9.6, 0.0 | 95% |
| half | -0.1 / 0.1 / 0.3 / 100% | -0.2 / 0.3 / 0.7 / 100% | -0.3 / 0.5 / 1.2 / 100% | -0.8 / 1.4 / 3.0 / 99% | 0.5 / 0.4 | 9.6, 0.0 | 95% |
| foot | -0.1 / 0.2 / 0.4 / 100% | -0.3 / 0.4 / 0.9 / 100% | -0.4 / 0.6 / 1.3 / 100% | -1.1 / 1.6 / 3.3 / 99% | 0.9 / 0.6 | 9.2, 0.0 | 95% |
| rise | -0.1 / 0.2 / 0.3 / 100% | -0.2 / 0.3 / 0.7 / 100% | -0.3 / 0.6 / 1.2 / 100% | -0.9 / 1.5 / 3.2 / 99% | 0.6 / 0.4 | 9.6, 0.0 | 95% |
| half@8 | -0.0 / 0.1 / 0.2 / 100% | -0.1 / 0.3 / 0.6 / 100% | -0.2 / 0.5 / 1.0 / 100% | -0.6 / 1.3 / 2.8 / 99% | 0.4 / 0.3 | 9.6, 0.0 | 95% |
| slope@8 | -0.0 / 0.1 / 0.2 / 100% | -0.0 / 0.2 / 0.5 / 100% | -0.1 / 0.4 / 0.9 / 100% | -0.4 / 1.2 / 2.5 / 100% | 0.2 / 0.2 | 9.6, 0.0 | 95% |

**clean** (error = reported - true heart RMSSD, ms; 60 s windows)

| Timing | true 15: bias / rms / p95 / within 5 ms | true 30: bias / rms / p95 / within 5 ms | true 50: bias / rms / p95 / within 5 ms | true 80: bias / rms / p95 / within 5 ms | beat time SD ms: all / robust | missed, extra per 1000 | reported |
|---|---|---|---|---|---|---|---|
| engine | +0.8 / 0.9 / 1.5 / 100% | +0.7 / 0.9 / 1.7 / 100% | +0.5 / 0.8 / 1.4 / 100% | +0.2 / 1.4 / 2.7 / 98% | 1.7 / 1.5 | 21.0, 0.0 | 88% |
| slope | +0.5 / 0.7 / 1.2 / 100% | +0.2 / 0.7 / 1.2 / 100% | +0.1 / 0.7 / 1.1 / 100% | -0.3 / 1.8 / 3.5 / 99% | 2.1 / 1.8 | 19.7, 0.0 | 89% |
| half | +0.2 / 0.4 / 0.8 / 100% | -0.1 / 0.6 / 1.1 / 100% | -0.2 / 0.7 / 1.4 / 100% | -0.8 / 1.8 / 3.5 / 99% | 1.8 / 1.5 | 19.3, 0.0 | 89% |
| foot | +0.3 / 0.8 / 1.4 / 100% | -0.3 / 0.9 / 1.9 / 100% | -0.6 / 1.0 / 2.1 / 100% | -1.5 / 2.2 / 3.9 / 96% | 2.9 / 2.4 | 17.5, 0.0 | 91% |
| rise | +0.2 / 0.5 / 0.8 / 100% | -0.2 / 0.6 / 1.2 / 100% | -0.4 / 0.8 / 1.7 / 100% | -1.1 / 1.8 / 3.7 / 99% | 2.0 / 1.6 | 19.2, 0.0 | 89% |
| half@8 | +0.3 / 0.5 / 1.0 / 100% | -0.0 / 0.6 / 1.2 / 100% | -0.2 / 0.8 / 1.4 / 100% | -0.7 / 1.8 / 3.5 / 99% | 2.1 / 1.8 | 19.7, 0.0 | 89% |
| slope@8 | +1.5 / 1.7 / 2.9 / 99% | +1.0 / 1.7 / 3.4 / 98% | +0.5 / 1.0 / 1.9 / 100% | -0.1 / 2.0 / 4.4 / 99% | 3.5 / 3.0 | 19.9, 0.0 | 88% |

**still** (error = reported - true heart RMSSD, ms; 60 s windows)

| Timing | true 15: bias / rms / p95 / within 5 ms | true 30: bias / rms / p95 / within 5 ms | true 50: bias / rms / p95 / within 5 ms | true 80: bias / rms / p95 / within 5 ms | beat time SD ms: all / robust | missed, extra per 1000 | reported |
|---|---|---|---|---|---|---|---|
| engine | +1.0 / 1.4 / 2.8 / 100% | -0.4 / 0.9 / 2.0 / 100% | -0.8 / 1.4 / 2.8 / 100% | -1.5 / 2.1 / 4.3 / 98% | 3.4 / 3.3 | 36.5, 0.0 | 86% |
| slope | +1.6 / 2.1 / 3.9 / 98% | -0.4 / 1.4 / 2.8 / 100% | -1.3 / 1.8 / 3.3 / 100% | -2.2 / 2.8 / 4.9 / 95% | 4.3 / 4.0 | 33.8, 0.0 | 86% |
| half | +0.6 / 1.5 / 3.1 / 100% | -1.2 / 1.6 / 3.2 / 100% | -2.0 / 2.3 / 4.0 / 99% | -3.1 / 3.5 / 6.8 / 93% | 3.7 / 3.5 | 33.3, 0.0 | 86% |
| foot | +2.9 / 3.6 / 6.2 / 86% | -0.2 / 1.5 / 2.8 / 100% | -1.9 / 2.6 / 4.9 / 95% | -3.3 / 4.0 / 7.3 / 82% | 5.5 / 5.3 | 31.0, 0.1 | 87% |
| rise | +0.8 / 1.7 / 3.6 / 99% | -1.2 / 1.7 / 3.2 / 100% | -2.1 / 2.5 / 4.5 / 98% | -3.3 / 3.8 / 7.1 / 82% | 3.9 / 3.7 | 33.1, 0.0 | 86% |
| half@8 | +1.1 / 1.9 / 3.6 / 98% | -0.9 / 1.6 / 3.0 / 100% | -1.9 / 2.3 / 3.8 / 98% | -3.1 / 3.6 / 6.7 / 88% | 4.2 / 4.0 | 33.8, 0.1 | 86% |
| slope@8 | +6.9 / 7.4 / 11.2 / 22% | +3.0 / 3.8 / 7.0 / 81% | +0.8 / 2.0 / 3.8 / 99% | -0.5 / 2.7 / 5.1 / 94% | 7.6 / 6.9 | 34.0, 0.0 | 86% |

**still_noisy** (error = reported - true heart RMSSD, ms; 60 s windows)

| Timing | true 15: bias / rms / p95 / within 5 ms | true 30: bias / rms / p95 / within 5 ms | true 50: bias / rms / p95 / within 5 ms | true 80: bias / rms / p95 / within 5 ms | beat time SD ms: all / robust | missed, extra per 1000 | reported |
|---|---|---|---|---|---|---|---|
| engine | +4.9 / 5.2 / 7.8 / 52% | +2.1 / 2.5 / 4.4 / 98% | +0.8 / 1.8 / 3.3 / 99% | -1.2 / 2.3 / 4.3 / 99% | 5.9 / 5.7 | 18.6, 0.1 | 92% |
| slope | +9.1 / 9.4 / 13.4 / 2% | +4.6 / 5.1 / 8.4 / 58% | +1.6 / 3.0 / 6.1 / 91% | -1.4 / 3.0 / 6.1 / 88% | 8.4 / 7.9 | 17.3, 0.0 | 92% |
| half | +5.9 / 6.3 / 9.2 / 36% | +2.0 / 2.8 / 5.1 / 95% | -0.4 / 2.0 / 4.0 / 99% | -2.5 / 3.4 / 6.1 / 86% | 6.8 / 6.5 | 17.3, 0.1 | 93% |
| foot | +12.6 / 13.0 / 17.6 / 0% | +6.3 / 6.9 / 11.1 / 36% | +1.9 / 3.6 / 7.1 / 81% | -1.7 / 4.0 / 7.8 / 81% | 10.4 / 9.8 | 15.9, 0.1 | 93% |
| rise | +6.8 / 7.1 / 10.3 / 24% | +2.4 / 3.3 / 6.1 / 89% | -0.5 / 2.2 / 3.8 / 98% | -2.7 / 3.8 / 7.2 / 81% | 7.5 / 7.1 | 17.3, 0.0 | 93% |
| half@8 | +7.9 / 8.2 / 11.4 / 9% | +3.5 / 4.1 / 6.9 / 73% | +0.3 / 2.3 / 4.6 / 97% | -2.4 / 3.4 / 6.2 / 88% | 7.9 / 7.6 | 17.4, 0.1 | 93% |
| slope@8 | +22.9 / 23.4 / 31.3 / 0% | +16.0 / 16.6 / 23.1 / 1% | +9.6 / 10.9 / 17.7 / 16% | +3.8 / 5.8 / 12.2 / 63% | 15.0 / 13.7 | 17.4, 0.1 | 91% |

**still_rw** (error = reported - true heart RMSSD, ms; 60 s windows)

| Timing | true 15: bias / rms / p95 / within 5 ms | true 30: bias / rms / p95 / within 5 ms | true 50: bias / rms / p95 / within 5 ms | true 80: bias / rms / p95 / within 5 ms | beat time SD ms: all / robust | missed, extra per 1000 | reported |
|---|---|---|---|---|---|---|---|
| engine | +5.2 / 5.5 / 8.7 / 53% | +2.5 / 3.1 / 4.9 / 95% | +1.0 / 3.6 / 3.5 / 98% | +0.4 / 5.0 / 4.9 / 95% | 6.0 / 5.7 | 119.9, 2.0 | 67% |
| slope | +3.1 / 3.4 / 5.7 / 87% | +1.0 / 1.9 / 3.6 / 99% | -0.7 / 1.5 / 3.0 / 100% | -1.4 / 2.7 / 5.3 / 92% | 5.1 / 4.7 | 113.8, 0.9 | 72% |
| half | +5.7 / 6.1 / 9.3 / 33% | +2.0 / 2.7 / 4.9 / 96% | -0.2 / 2.1 / 4.4 / 97% | -2.0 / 3.1 / 6.3 / 89% | 6.7 / 5.5 | 113.5, 1.2 | 71% |
| foot | +13.7 / 14.2 / 19.5 / 0% | +6.9 / 7.6 / 12.1 / 27% | +2.7 / 4.2 / 8.4 / 76% | -0.6 / 3.3 / 6.8 / 86% | 11.0 / 9.0 | 109.7, 1.1 | 73% |
| rise | +10.7 / 11.4 / 16.5 / 5% | +4.7 / 5.3 / 9.1 / 61% | +1.5 / 3.7 / 7.2 / 84% | -1.2 / 3.5 / 6.4 / 86% | 9.6 / 6.7 | 113.0, 1.3 | 71% |
| half@8 | +5.1 / 5.4 / 8.0 / 42% | +1.6 / 2.4 / 4.7 / 97% | -0.3 / 2.0 / 3.9 / 98% | -1.8 / 2.9 / 4.7 / 95% | 6.5 / 5.5 | 113.9, 1.2 | 71% |
| slope@8 | +7.4 / 7.8 / 12.2 / 15% | +3.8 / 4.5 / 7.9 / 75% | +1.1 / 2.5 / 5.0 / 94% | -0.6 / 3.0 / 5.8 / 87% | 7.6 / 7.1 | 114.4, 0.7 | 72% |

**moving** (error = reported - true heart RMSSD, ms; 60 s windows)

| Timing | true 15: bias / rms / p95 / within 5 ms | true 30: bias / rms / p95 / within 5 ms | true 50: bias / rms / p95 / within 5 ms | true 80: bias / rms / p95 / within 5 ms | beat time SD ms: all / robust | missed, extra per 1000 | reported |
|---|---|---|---|---|---|---|---|
| engine | +2.8 / 4.5 / 6.3 / 91% | +1.8 / 4.7 / 7.6 / 89% | -0.0 / 1.8 / 3.4 / 99% | -1.1 / 2.2 / 4.3 / 98% | 5.0 / 3.3 | 120.8, 5.3 | 66% |
| slope | +4.1 / 8.7 / 14.9 / 89% | +1.9 / 5.0 / 11.7 / 85% | -0.1 / 4.0 / 4.1 / 96% | -2.0 / 3.4 / 5.9 / 88% | 5.8 / 4.1 | 118.6, 4.8 | 73% |
| half | +4.8 / 9.5 / 15.9 / 75% | +1.9 / 6.0 / 14.1 / 76% | +0.5 / 5.6 / 7.4 / 89% | -2.7 / 3.7 / 6.6 / 87% | 7.0 / 3.6 | 117.9, 4.9 | 73% |
| foot | +8.4 / 12.4 / 24.7 / 53% | +2.9 / 6.3 / 15.3 / 72% | +1.2 / 5.6 / 9.8 / 80% | -2.8 / 4.5 / 8.0 / 70% | 8.7 / 5.4 | 115.9, 5.2 | 74% |
| rise | +5.7 / 9.4 / 22.1 / 69% | +2.6 / 6.7 / 14.7 / 69% | +0.7 / 4.3 / 8.8 / 83% | -3.2 / 4.1 / 6.9 / 75% | 8.9 / 3.8 | 116.8, 4.2 | 72% |
| half@8 | +4.7 / 8.3 / 17.3 / 72% | +2.2 / 6.2 / 15.2 / 78% | -0.2 / 3.7 / 5.5 / 94% | -2.7 / 3.7 / 6.7 / 87% | 6.9 / 4.1 | 118.3, 4.9 | 73% |
| slope@8 | +9.3 / 12.2 / 17.7 / 12% | +4.8 / 6.8 / 14.1 / 64% | +1.7 / 5.5 / 5.3 / 92% | -0.5 / 3.8 / 8.4 / 81% | 8.4 / 7.1 | 118.3, 4.3 | 74% |

**clean_rounded** (error = reported - true heart RMSSD, ms; 60 s windows)

| Timing | true 15: bias / rms / p95 / within 5 ms | true 30: bias / rms / p95 / within 5 ms | true 50: bias / rms / p95 / within 5 ms | true 80: bias / rms / p95 / within 5 ms | beat time SD ms: all / robust | missed, extra per 1000 | reported |
|---|---|---|---|---|---|---|---|
| engine | +1.6 / 2.0 / 3.8 / 98% | +0.9 / 1.2 / 2.2 / 100% | +0.6 / 1.1 / 2.2 / 100% | -0.0 / 1.5 / 2.9 / 100% | 3.4 / 3.2 | 4.9, 0.0 | 94% |
| slope | +1.0 / 1.4 / 3.4 / 99% | +0.3 / 0.7 / 1.5 / 100% | +0.2 / 0.8 / 1.4 / 100% | -0.5 / 1.6 / 3.8 / 99% | 2.4 / 1.9 | 3.9, 0.0 | 94% |
| half | +0.4 / 0.7 / 1.5 / 100% | -0.0 / 0.5 / 1.1 / 100% | -0.2 / 0.7 / 1.2 / 100% | -1.0 / 1.7 / 4.1 / 99% | 2.1 / 1.8 | 3.8, 0.0 | 94% |
| foot | +0.5 / 1.2 / 2.8 / 99% | -0.2 / 1.0 / 2.0 / 100% | -0.4 / 1.1 / 2.1 / 100% | -1.3 / 2.1 / 4.5 / 98% | 2.9 / 2.1 | 3.1, 0.0 | 95% |
| rise | +0.4 / 0.7 / 1.6 / 100% | -0.1 / 0.6 / 1.1 / 100% | -0.3 / 0.7 / 1.4 / 100% | -1.2 / 1.8 / 4.1 / 99% | 2.3 / 1.9 | 3.8, 0.0 | 94% |
| half@8 | +0.5 / 0.9 / 1.8 / 100% | +0.0 / 0.6 / 1.4 / 100% | -0.1 / 0.7 / 1.4 / 100% | -0.9 / 1.7 / 4.1 / 99% | 2.2 / 1.7 | 3.9, 0.0 | 94% |
| slope@8 | +2.6 / 3.7 / 8.6 / 82% | +1.2 / 2.0 / 4.5 / 96% | +0.8 / 1.6 / 3.8 / 99% | +0.0 / 1.9 / 4.0 / 99% | 4.0 / 2.8 | 4.1, 0.0 | 94% |

**still_rounded** (error = reported - true heart RMSSD, ms; 60 s windows)

| Timing | true 15: bias / rms / p95 / within 5 ms | true 30: bias / rms / p95 / within 5 ms | true 50: bias / rms / p95 / within 5 ms | true 80: bias / rms / p95 / within 5 ms | beat time SD ms: all / robust | missed, extra per 1000 | reported |
|---|---|---|---|---|---|---|---|
| engine | +2.3 / 2.6 / 4.2 / 98% | +1.0 / 1.8 / 3.4 / 100% | -0.1 / 1.6 / 3.4 / 98% | -0.9 / 2.1 / 3.6 / 98% | 6.6 / 6.6 | 10.3, 0.0 | 93% |
| slope | +0.9 / 1.5 / 3.0 / 100% | -0.6 / 1.3 / 2.7 / 100% | -1.1 / 2.0 / 3.7 / 99% | -1.8 / 2.8 / 4.9 / 95% | 4.7 / 4.2 | 8.8, 0.0 | 93% |
| half | -0.1 / 1.2 / 2.2 / 100% | -1.2 / 1.6 / 3.2 / 99% | -2.0 / 2.5 / 4.6 / 98% | -2.7 / 3.3 / 5.8 / 90% | 4.0 / 3.8 | 8.6, 0.0 | 93% |
| foot | +1.1 / 2.0 / 3.6 / 99% | -1.0 / 1.8 / 3.8 / 98% | -2.2 / 3.0 / 5.4 / 93% | -3.1 / 3.9 / 7.0 / 74% | 5.2 / 4.6 | 7.2, 0.0 | 93% |
| rise | -0.0 / 1.4 / 2.4 / 99% | -1.2 / 1.8 / 3.5 / 99% | -2.3 / 2.8 / 4.9 / 95% | -3.0 / 3.6 / 6.7 / 87% | 4.3 / 4.0 | 8.6, 0.0 | 93% |
| half@8 | +0.1 / 1.3 / 2.4 / 100% | -1.2 / 1.7 / 3.2 / 100% | -2.0 / 2.5 / 4.5 / 97% | -2.6 / 3.2 / 6.1 / 89% | 4.1 / 3.7 | 8.7, 0.0 | 93% |
| slope@8 | +5.6 / 6.0 / 9.3 / 40% | +1.9 / 2.6 / 4.8 / 96% | +1.1 / 3.5 / 5.1 / 95% | -0.1 / 3.6 / 6.8 / 86% | 7.7 / 6.7 | 8.8, 0.0 | 93% |

**still_noisy_rounded** (error = reported - true heart RMSSD, ms; 60 s windows)

| Timing | true 15: bias / rms / p95 / within 5 ms | true 30: bias / rms / p95 / within 5 ms | true 50: bias / rms / p95 / within 5 ms | true 80: bias / rms / p95 / within 5 ms | beat time SD ms: all / robust | missed, extra per 1000 | reported |
|---|---|---|---|---|---|---|---|
| engine | +6.3 / 6.6 / 8.9 / 28% | +3.0 / 3.4 / 5.7 / 91% | +1.1 / 2.3 / 4.6 / 97% | -0.6 / 3.0 / 5.8 / 87% | 8.3 / 7.9 | 10.8, 0.0 | 94% |
| slope | +7.0 / 7.4 / 10.9 / 19% | +3.3 / 4.1 / 7.5 / 77% | +1.1 / 2.5 / 5.0 / 95% | -0.4 / 3.1 / 6.2 / 89% | 8.1 / 7.3 | 9.1, 0.0 | 96% |
| half | +3.9 / 4.3 / 6.8 / 68% | +0.9 / 2.0 / 3.4 / 98% | -0.8 / 2.2 / 4.7 / 98% | -2.4 / 3.6 / 6.5 / 84% | 6.3 / 5.8 | 9.0, 0.0 | 96% |
| foot | +9.0 / 9.5 / 14.5 / 7% | +3.9 / 4.7 / 7.8 / 66% | +0.7 / 2.9 / 6.0 / 91% | -1.7 / 3.7 / 7.4 / 82% | 9.0 / 8.3 | 8.2, 0.0 | 96% |
| rise | +4.4 / 4.9 / 7.9 / 61% | +0.9 / 1.9 / 3.2 / 98% | -1.0 / 2.4 / 4.9 / 95% | -2.6 / 4.0 / 7.2 / 77% | 6.8 / 6.4 | 9.0, 0.0 | 96% |
| half@8 | +4.8 / 5.3 / 8.1 / 55% | +1.5 / 2.5 / 4.7 / 96% | -0.4 / 2.2 / 4.4 / 98% | -2.0 / 3.5 / 6.5 / 84% | 6.8 / 6.3 | 9.1, 0.0 | 96% |
| slope@8 | +19.3 / 19.8 / 26.7 / 0% | +12.9 / 13.6 / 19.0 / 2% | +7.6 / 8.8 / 14.5 / 26% | +3.6 / 5.6 / 11.8 / 69% | 13.9 / 12.6 | 9.3, 0.1 | 94% |

**moving_rounded** (error = reported - true heart RMSSD, ms; 60 s windows)

| Timing | true 15: bias / rms / p95 / within 5 ms | true 30: bias / rms / p95 / within 5 ms | true 50: bias / rms / p95 / within 5 ms | true 80: bias / rms / p95 / within 5 ms | beat time SD ms: all / robust | missed, extra per 1000 | reported |
|---|---|---|---|---|---|---|---|
| engine | +4.9 / 6.4 / 15.1 / 70% | +2.4 / 5.2 / 7.2 / 90% | +1.0 / 3.9 / 9.0 / 90% | -0.7 / 2.9 / 5.2 / 94% | 8.0 / 6.5 | 78.4, 0.4 | 89% |
| slope | +3.9 / 8.3 / 13.2 / 83% | +0.5 / 3.3 / 5.2 / 94% | -0.5 / 3.2 / 4.7 / 95% | -1.9 / 3.3 / 5.8 / 91% | 5.7 / 4.2 | 77.9, 0.9 | 93% |
| half | +3.4 / 6.5 / 17.2 / 78% | +0.1 / 3.5 / 5.8 / 90% | -1.3 / 2.6 / 4.7 / 96% | -3.3 / 4.0 / 6.9 / 79% | 6.1 / 3.7 | 77.3, 0.4 | 93% |
| foot | +6.8 / 11.6 / 28.3 / 67% | +0.9 / 4.6 / 9.9 / 82% | -1.0 / 3.5 / 6.9 / 87% | -3.4 / 4.7 / 8.8 / 70% | 7.5 / 4.6 | 77.2, 0.8 | 93% |
| rise | +4.0 / 6.8 / 16.8 / 70% | +0.3 / 3.8 / 8.8 / 83% | -1.2 / 2.8 / 5.9 / 92% | -3.4 / 4.3 / 7.3 / 74% | 6.5 / 3.9 | 77.3, 0.4 | 94% |
| half@8 | +3.4 / 6.7 / 16.2 / 79% | -0.1 / 3.8 / 5.3 / 93% | -1.1 / 3.8 / 5.5 / 91% | -3.0 / 3.9 / 7.5 / 81% | 5.8 / 3.7 | 77.5, 0.6 | 93% |
| slope@8 | +7.7 / 9.6 / 14.4 / 29% | +2.9 / 4.3 / 7.2 / 89% | +1.3 / 3.4 / 5.1 / 94% | -0.6 / 3.5 / 7.5 / 89% | 7.9 / 6.7 | 77.9, 0.9 | 93% |

Reading it: "ideal", "clean", "still" and "still_rounded" (in-band noise up to 2.6%) meet 5 ms rms with the engine at every level. The failures are all at low RMSSD and all upward. Timing noise of σ per beat adds 6σ² to the mean squared successive difference, so a true 15 ms with σ = 6 ms reads √(15² + 6·36) = 21 ms. At 80 ms the same noise adds 1.3 ms.

### Results: error against in-band noise (10 recordings per cell; no movement, no transit-time variation, so the truth here is the pulse RMSSD)

**engine, notched pulse** (bias / rms of reported - true pulse RMSSD, ms)

| Sensor noise (white SD, % of pulse) | in-band noise, % of pulse height | true 15 | true 30 | true 50 | true 80 | beat time SD ms | reported |
|---|---|---|---|---|---|---|---|
| 0 | 0.0 | +0.6 / 0.6 | +0.6 / 0.7 | +0.4 / 0.6 | -0.3 / 1.4 | 0.80 | 85% |
| 1 | 0.6 | +0.7 / 0.9 | +0.5 / 0.6 | +0.5 / 0.7 | +0.3 / 1.2 | 1.10 | 94% |
| 2 | 1.2 | +0.8 / 1.0 | +0.9 / 1.2 | +0.8 / 1.1 | +0.8 / 1.5 | 1.79 | 93% |
| 3 | 1.8 | +1.5 / 1.9 | +0.8 / 1.1 | +0.7 / 1.1 | +0.1 / 1.5 | 2.35 | 93% |
| 5 | 2.9 | +2.2 / 2.4 | +1.3 / 1.6 | +1.2 / 1.4 | +0.3 / 1.2 | 3.29 | 97% |
| 8 | 4.7 | +4.3 / 4.5 | +2.6 / 3.0 | +1.8 / 2.2 | +0.8 / 1.7 | 4.98 | 88% |
| 12 | 7.0 | +8.0 / 8.3 | +5.4 / 5.6 | +3.2 / 3.7 | +0.7 / 2.0 | 7.29 | 87% |
| 16 | 9.3 | +13.1 / 13.3 | +9.8 / 11.7 | +5.6 / 6.1 | +2.9 / 4.2 | 9.92 | 92% |
| 20 | 11.6 | +19.1 / 19.7 | +12.3 / 12.7 | +9.8 / 10.9 | +4.2 / 4.9 | 12.61 | 71% |

**half, notched pulse** (bias / rms of reported - true pulse RMSSD, ms)

| Sensor noise (white SD, % of pulse) | in-band noise, % of pulse height | true 15 | true 30 | true 50 | true 80 | beat time SD ms | reported |
|---|---|---|---|---|---|---|---|
| 0 | 0.0 | -0.2 / 0.2 | -0.3 / 0.4 | -0.5 / 0.6 | -1.5 / 2.1 | 0.55 | 86% |
| 1 | 0.6 | -0.1 / 0.3 | -0.2 / 0.4 | -0.4 / 0.7 | -0.9 / 1.4 | 1.08 | 95% |
| 2 | 1.2 | +0.2 / 0.5 | +0.1 / 0.5 | -0.2 / 0.8 | -0.9 / 1.5 | 2.01 | 93% |
| 3 | 1.8 | +1.3 / 1.9 | +0.2 / 0.9 | -0.2 / 0.8 | -1.1 / 1.8 | 2.78 | 93% |
| 5 | 2.9 | +2.5 / 2.6 | +1.2 / 1.4 | +0.6 / 1.3 | -0.7 / 1.6 | 3.96 | 97% |
| 8 | 4.7 | +5.4 / 5.6 | +2.5 / 3.0 | +1.7 / 2.3 | +0.9 / 2.8 | 6.15 | 88% |
| 12 | 7.0 | +10.3 / 10.6 | +6.5 / 6.9 | +3.7 / 4.3 | +0.6 / 2.5 | 8.74 | 88% |
| 16 | 9.3 | +16.9 / 17.1 | +11.5 / 12.1 | +6.0 / 6.7 | +3.0 / 4.3 | 11.96 | 91% |
| 20 | 11.6 | +24.7 / 25.1 | +17.0 / 17.8 | +11.2 / 11.8 | +4.3 / 5.9 | 14.92 | 69% |

**slope, notched pulse** (bias / rms of reported - true pulse RMSSD, ms)

| Sensor noise (white SD, % of pulse) | in-band noise, % of pulse height | true 15 | true 30 | true 50 | true 80 | beat time SD ms | reported |
|---|---|---|---|---|---|---|---|
| 0 | 0.0 | +0.0 / 0.1 | -0.0 / 0.2 | -0.2 / 0.4 | -1.1 / 2.0 | 0.29 | 86% |
| 1 | 0.6 | +0.2 / 0.4 | -0.0 / 0.3 | -0.1 / 0.5 | -0.3 / 1.2 | 1.10 | 95% |
| 2 | 1.2 | +0.6 / 0.7 | +0.4 / 0.8 | +0.1 / 0.8 | -0.2 / 1.2 | 2.27 | 93% |
| 3 | 1.8 | +2.0 / 2.8 | +0.7 / 1.1 | +0.2 / 0.9 | -0.7 / 1.7 | 3.19 | 93% |
| 5 | 2.9 | +3.5 / 3.6 | +1.7 / 2.0 | +1.1 / 1.5 | +0.2 / 1.3 | 4.63 | 97% |
| 8 | 4.7 | +7.3 / 7.6 | +4.4 / 4.8 | +3.0 / 3.5 | +1.8 / 3.0 | 7.20 | 89% |
| 12 | 7.0 | +14.4 / 14.8 | +10.0 / 10.6 | +6.5 / 6.9 | +2.9 / 4.0 | 10.78 | 89% |
| 16 | 9.3 | +24.4 / 24.9 | +17.8 / 18.6 | +11.1 / 11.7 | +6.6 / 7.6 | 15.27 | 92% |
| 20 | 11.6 | +36.6 / 37.6 | +26.3 / 27.4 | +17.6 / 18.9 | +12.5 / 13.5 | 19.71 | 70% |

**foot, notched pulse** (bias / rms of reported - true pulse RMSSD, ms)

| Sensor noise (white SD, % of pulse) | in-band noise, % of pulse height | true 15 | true 30 | true 50 | true 80 | beat time SD ms | reported |
|---|---|---|---|---|---|---|---|
| 0 | 0.0 | -0.6 / 0.7 | -0.8 / 1.0 | -1.1 / 1.2 | -2.1 / 2.5 | 1.07 | 87% |
| 1 | 0.6 | -0.3 / 0.6 | -0.5 / 0.7 | -1.0 / 1.2 | -1.8 / 2.2 | 1.79 | 96% |
| 2 | 1.2 | +0.3 / 0.8 | -0.1 / 0.9 | -0.5 / 1.2 | -1.6 / 2.2 | 3.15 | 94% |
| 3 | 1.8 | +2.4 / 3.4 | +0.4 / 1.6 | -0.3 / 1.2 | -1.2 / 2.2 | 4.29 | 93% |
| 5 | 2.9 | +5.0 / 5.2 | +2.6 / 2.9 | +1.1 / 2.2 | -0.6 / 2.3 | 6.12 | 97% |
| 8 | 4.7 | +11.0 / 11.4 | +5.8 / 6.4 | +3.6 / 4.4 | +1.9 / 4.2 | 9.42 | 88% |
| 12 | 7.0 | +19.3 / 19.7 | +13.8 / 14.4 | +8.1 / 9.0 | +3.5 / 5.0 | 13.22 | 89% |
| 16 | 9.3 | +29.9 / 30.4 | +22.0 / 22.7 | +12.8 / 13.8 | +7.7 / 9.2 | 17.81 | 85% |
| 20 | 11.6 | +40.4 / 41.1 | +31.2 / 32.4 | +22.1 / 23.4 | +13.7 / 14.8 | 21.83 | 52% |

**engine, rounded pulse** (bias / rms of reported - true pulse RMSSD, ms)

| Sensor noise (white SD, % of pulse) | in-band noise, % of pulse height | true 15 | true 30 | true 50 | true 80 | beat time SD ms | reported |
|---|---|---|---|---|---|---|---|
| 0 | 0.0 | +1.0 / 1.1 | +0.6 / 0.8 | +0.3 / 0.7 | -0.1 / 1.3 | 2.84 | 96% |
| 1 | 0.4 | +1.0 / 1.1 | +0.7 / 1.0 | +0.4 / 0.7 | +0.4 / 1.6 | 2.89 | 91% |
| 2 | 0.8 | +1.5 / 1.9 | +1.1 / 1.3 | +0.5 / 1.0 | -0.1 / 1.5 | 3.30 | 94% |
| 3 | 1.2 | +1.5 / 1.6 | +1.7 / 2.2 | +1.0 / 1.6 | -0.3 / 1.4 | 3.82 | 92% |
| 5 | 2.0 | +4.3 / 5.6 | +2.4 / 3.3 | +1.4 / 2.1 | +0.9 / 2.2 | 5.28 | 92% |
| 8 | 3.3 | +4.6 / 4.8 | +3.2 / 3.9 | +1.9 / 2.4 | +2.0 / 3.0 | 6.35 | 92% |
| 12 | 4.9 | +8.8 / 9.1 | +5.3 / 5.8 | +3.8 / 4.6 | +2.3 / 4.4 | 8.27 | 93% |
| 16 | 6.5 | +14.8 / 15.2 | +8.5 / 9.0 | +6.4 / 7.0 | +3.5 / 5.4 | 10.68 | 90% |
| 20 | 8.2 | +20.0 / 20.6 | +15.1 / 15.6 | +9.2 / 9.8 | +4.5 / 6.9 | 13.62 | 86% |

**half, rounded pulse** (bias / rms of reported - true pulse RMSSD, ms)

| Sensor noise (white SD, % of pulse) | in-band noise, % of pulse height | true 15 | true 30 | true 50 | true 80 | beat time SD ms | reported |
|---|---|---|---|---|---|---|---|
| 0 | 0.0 | -0.0 / 0.2 | -0.2 / 0.5 | -0.3 / 0.6 | -0.9 / 1.4 | 1.20 | 97% |
| 1 | 0.4 | -0.0 / 0.3 | -0.2 / 0.5 | -0.5 / 0.7 | -0.8 / 1.6 | 1.40 | 93% |
| 2 | 0.8 | +0.4 / 0.9 | +0.2 / 0.5 | -0.3 / 0.8 | -0.8 / 1.7 | 2.12 | 95% |
| 3 | 1.2 | +0.5 / 0.7 | +0.4 / 0.9 | -0.0 / 0.9 | -0.7 / 1.5 | 2.79 | 92% |
| 5 | 2.0 | +3.2 / 4.5 | +1.3 / 2.2 | +0.3 / 1.2 | -0.3 / 1.8 | 4.44 | 92% |
| 8 | 3.3 | +3.6 / 3.8 | +2.0 / 2.7 | +1.2 / 1.9 | +0.7 / 2.2 | 5.55 | 93% |
| 12 | 4.9 | +7.3 / 7.7 | +4.2 / 4.8 | +2.7 / 3.5 | +1.4 / 2.8 | 7.65 | 93% |
| 16 | 6.5 | +12.8 / 13.2 | +7.3 / 7.8 | +4.0 / 4.7 | +2.2 / 4.4 | 9.90 | 92% |
| 20 | 8.2 | +17.8 / 18.2 | +11.1 / 11.6 | +6.9 / 7.4 | +2.7 / 4.6 | 12.32 | 87% |

**slope, rounded pulse** (bias / rms of reported - true pulse RMSSD, ms)

| Sensor noise (white SD, % of pulse) | in-band noise, % of pulse height | true 15 | true 30 | true 50 | true 80 | beat time SD ms | reported |
|---|---|---|---|---|---|---|---|
| 0 | 0.0 | +0.0 / 0.2 | -0.0 / 0.3 | -0.1 / 0.5 | -0.5 / 1.3 | 0.97 | 97% |
| 1 | 0.4 | +0.2 / 0.3 | +0.1 / 0.3 | -0.2 / 0.6 | -0.4 / 1.5 | 1.34 | 93% |
| 2 | 0.8 | +1.0 / 1.5 | +0.4 / 0.8 | -0.0 / 0.8 | -0.1 / 1.6 | 2.45 | 95% |
| 3 | 1.2 | +0.9 / 1.1 | +1.0 / 1.6 | +0.7 / 1.3 | -0.1 / 1.6 | 3.40 | 93% |
| 5 | 2.0 | +5.2 / 7.3 | +2.4 / 3.8 | +1.0 / 1.8 | +0.5 / 2.1 | 5.63 | 92% |
| 8 | 3.3 | +5.7 / 6.0 | +3.9 / 5.1 | +2.4 / 3.1 | +2.2 / 3.7 | 7.08 | 93% |
| 12 | 4.9 | +11.4 / 11.8 | +7.6 / 8.2 | +5.4 / 6.0 | +3.8 / 5.1 | 10.26 | 92% |
| 16 | 6.5 | +20.7 / 21.2 | +13.5 / 14.1 | +8.9 / 9.5 | +5.0 / 7.2 | 13.42 | 92% |
| 20 | 8.2 | +27.7 / 28.4 | +20.6 / 21.2 | +12.8 / 13.4 | +6.1 / 8.1 | 16.95 | 86% |

**foot, rounded pulse** (bias / rms of reported - true pulse RMSSD, ms)

| Sensor noise (white SD, % of pulse) | in-band noise, % of pulse height | true 15 | true 30 | true 50 | true 80 | beat time SD ms | reported |
|---|---|---|---|---|---|---|---|
| 0 | 0.0 | -0.4 / 0.5 | -0.7 / 1.0 | -0.8 / 1.0 | -1.4 / 1.9 | 0.96 | 97% |
| 1 | 0.4 | -0.4 / 0.5 | -0.7 / 0.9 | -1.0 / 1.2 | -1.5 / 2.1 | 1.51 | 93% |
| 2 | 0.8 | +0.7 / 1.6 | +0.1 / 0.8 | -0.5 / 1.1 | -1.0 / 1.8 | 2.83 | 95% |
| 3 | 1.2 | +1.0 / 1.2 | +0.7 / 1.5 | -0.1 / 1.5 | -0.8 / 1.7 | 4.04 | 94% |
| 5 | 2.0 | +5.8 / 7.8 | +2.9 / 4.8 | +0.9 / 2.5 | +0.1 / 2.3 | 6.62 | 92% |
| 8 | 3.3 | +7.9 / 8.2 | +4.3 / 5.7 | +2.9 / 3.7 | +1.6 / 3.4 | 8.32 | 94% |
| 12 | 4.9 | +15.0 / 15.5 | +9.0 / 9.7 | +5.8 / 6.6 | +3.9 / 5.3 | 11.49 | 94% |
| 16 | 6.5 | +22.6 / 23.1 | +15.5 / 16.2 | +8.8 / 9.7 | +5.1 / 6.6 | 14.66 | 92% |
| 20 | 8.2 | +31.9 / 32.5 | +20.6 / 21.3 | +14.8 / 15.5 | +6.7 / 8.0 | 18.22 | 86% |

### Results: channel-quality gate (5 conditions: clean, still, still_noisy, moving, still_rounded; 10 recordings each per level)

| Gate setting | Timing | true 15: reported / rms / p95 | true 30: reported / rms / p95 | true 50: reported / rms / p95 | true 80: reported / rms / p95 | missed beats per 1000 | planted intervals the cleaning rule flags |
|---|---|---|---|---|---|---|---|
| default | engine | 95% / 3.7 / 6.6 | 93% / 1.9 / 3.8 | 94% / 1.5 / 2.8 | 57% / 2.2 / 4.3 | 38.4 | 2.9% at true 80 |
| default | half | 96% / 4.5 / 8.4 | 94% / 2.5 / 5.0 | 95% / 2.1 / 4.0 | 60% / 3.3 / 6.5 | 36.3 | 2.9% at true 80 |
| regtol25 | engine | 95% / 3.7 / 6.6 | 94% / 2.2 / 4.0 | 94% / 1.5 / 2.8 | 75% / 2.0 / 4.1 | 18.2 | 2.9% at true 80 |
| regtol25 | half | 96% / 4.5 / 8.5 | 95% / 2.9 / 5.2 | 95% / 2.1 / 4.0 | 77% / 3.2 / 6.0 | 17.7 | 2.9% at true 80 |
| minq35 | engine | 96% / 3.7 / 6.6 | 94% / 1.9 / 3.8 | 94% / 1.5 / 2.8 | 70% / 1.9 / 4.1 | 21.0 | 2.9% at true 80 |
| minq35 | half | 97% / 4.5 / 8.5 | 96% / 2.7 / 5.0 | 95% / 2.2 / 4.1 | 72% / 3.1 / 5.9 | 19.8 | 2.9% at true 80 |
| regtol25_minq35 | engine | 96% / 3.7 / 6.6 | 95% / 2.1 / 3.9 | 95% / 1.8 / 2.8 | 76% / 1.9 / 3.9 | 14.2 | 2.9% at true 80 |
| regtol25_minq35 | half | 97% / 4.5 / 8.5 | 97% / 2.8 / 5.1 | 96% / 2.2 / 4.1 | 77% / 3.1 / 5.9 | 13.9 | 2.9% at true 80 |

The remaining nulls at true 80 ms are not the detector's. The beat-cleaning rule (an interval more than 20% from the median of the previous 11) flags 2.9% of the true intervals at RMSSD 80 ms. Two or three missed beats then push the corrected share past the 5% limit (spec 13). The chest strap shares this rule, so it is reported to the heart engine owner here and not changed. This is how high variability goes null, so a population of reported values is biased low at the top. Lowering the rule's sensitivity is a heart-engine decision with its own tests.

### "Nothing there": no pulse, same noise, wander and movement (20 recordings of 5 minutes per row)

| Gate setting | Signal | Timing | recordings | 60 s windows | windows with an RMSSD reported | beats emitted per minute |
|---|---|---|---|---|---|---|
| default | no_pulse | engine | 20 | 160 | 0 | 0.00 |
| default | no_pulse | half | 20 | 160 | 0 | 0.00 |
| default | no_pulse_still | engine | 20 | 160 | 0 | 0.00 |
| default | no_pulse_still | half | 20 | 160 | 0 | 0.01 |
| default | no_pulse_noisy | engine | 20 | 160 | 0 | 0.00 |
| default | no_pulse_noisy | half | 20 | 160 | 0 | 0.00 |
| regtol25 | no_pulse | engine | 20 | 160 | 0 | 0.00 |
| regtol25 | no_pulse | half | 20 | 160 | 0 | 0.00 |
| regtol25 | no_pulse_still | engine | 20 | 160 | 0 | 0.00 |
| regtol25 | no_pulse_still | half | 20 | 160 | 0 | 0.01 |
| regtol25 | no_pulse_noisy | engine | 20 | 160 | 0 | 0.00 |
| regtol25 | no_pulse_noisy | half | 20 | 160 | 0 | 0.00 |
| minq35 | no_pulse | engine | 20 | 160 | 0 | 0.00 |
| minq35 | no_pulse | half | 20 | 160 | 0 | 0.01 |
| minq35 | no_pulse_still | engine | 20 | 160 | 0 | 0.02 |
| minq35 | no_pulse_still | half | 20 | 160 | 0 | 0.06 |
| minq35 | no_pulse_noisy | engine | 20 | 160 | 0 | 0.02 |
| minq35 | no_pulse_noisy | half | 20 | 160 | 0 | 0.02 |
| regtol25_minq35 | no_pulse | engine | 20 | 160 | 0 | 0.01 |
| regtol25_minq35 | no_pulse | half | 20 | 160 | 0 | 0.02 |
| regtol25_minq35 | no_pulse_still | engine | 20 | 160 | 0 | 0.05 |
| regtol25_minq35 | no_pulse_still | half | 20 | 160 | 0 | 0.12 |
| regtol25_minq35 | no_pulse_noisy | engine | 20 | 160 | 0 | 0.03 |
| regtol25_minq35 | no_pulse_noisy | half | 20 | 160 | 0 | 0.03 |

### Side study: timing estimators with the beats located by an oracle (`lab/ppg_timing_oracle.py`, 3 recordings each, true 15 ms)

This includes a matched template: the mean upstroke of all beats (−0.15 to +0.10 s around the steepest point), each beat timed by the shift (±30 ms, 1 ms grid) that best fits it with free scale, offset and linear trend, re-aligned 3 times.

| Condition | in-band noise, % of pulse height | true heart / pulse RMSSD | peak: time SD ms / RMSSD | slope: time SD ms / RMSSD | half: time SD ms / RMSSD | template: time SD ms / RMSSD |
|---|---|---|---|---|---|---|
| clean | 1.2 | 15.0 / 15.0 | 1.3 / 15.7 | 1.7 / 15.7 | 1.5 / 15.3 | 1.3 / 15.3 |
| still | 2.6 | 15.0 / 13.5 | 3.2 / 15.9 | 4.0 / 16.9 | 3.4 / 15.8 | 3.1 / 15.5 |
| still_noisy | 5.3 | 15.0 / 13.5 | 5.7 / 19.5 | 8.1 / 24.4 | 6.7 / 21.2 | 5.9 / 20.0 |
| still_rw | 2.6 | 15.0 / 13.5 | 6.1 / 20.5 | 5.1 / 18.8 | 6.6 / 21.0 | 5.4 / 19.2 |
| clean_rounded | 0.8 | 15.0 / 15.0 | 3.1 / 16.2 | 1.8 / 15.6 | 1.6 / 15.3 | 1.7 / 15.4 |
| still_rounded | 1.8 | 15.0 / 13.5 | 6.5 / 17.7 | 4.1 / 16.5 | 3.6 / 15.5 | 3.8 / 15.6 |
| still_noisy_rounded | 3.7 | 15.0 / 13.5 | 8.1 / 21.2 | 7.3 / 22.3 | 5.9 / 19.3 | 5.8 / 19.1 |

The template is never meaningfully better than the best simple point for that pulse shape. At 64 Hz with the noise inside the pulse band, about 3 ms per 2.5% of in-band noise is close to the limit. Reading more of the waveform does not beat it.

### What would let the headset number on the hero

The engine needs a measured field that says whether this pulse is below the line. One candidate was tried, the residual ratio. It is the band-passed signal around each pulse minus the mean of the previous 16 pulses (free scale and offset), as an SD over that mean pulse's height (`lab/ppg_timing_oracle.py noise`). On the notched pulse it tracks the timing error: 3.9% at 3.2 ms, 4.8% at 4.8 ms, 6.3% at 7.1 ms. But it has a floor of about 3% from beat-to-beat shape change, and on the rounded pulse it reads 3.0% while the peak timing error is 6.3 ms. It cannot gate RMSSD alone.

| Shape | white noise % | in-band noise % (planted) | residual ratio % (measured) | peak time SD ms |
|---|---|---|---|---|
| notched | 0 | 0.0 | 3.0 | 1.7 |
| notched | 2 | 1.1 | 3.2 | 1.9 |
| notched | 5 | 2.9 | 3.9 | 3.2 |
| notched | 8 | 4.6 | 4.8 | 4.8 |
| notched | 12 | 6.9 | 6.3 | 7.1 |
| notched | 16 | 9.1 | 8.0 | 9.6 |
| rounded | 0 | 0.0 | 2.5 | 5.7 |
| rounded | 2 | 0.8 | 2.7 | 5.7 |
| rounded | 5 | 2.0 | 3.0 | 6.3 |
| rounded | 8 | 3.2 | 3.7 | 7.3 |
| rounded | 12 | 4.8 | 4.8 | 9.1 |
| rounded | 16 | 6.4 | 5.9 | 11.3 |

So the decision rests on a real recording. The eyes-closed session with the Polar H10 worn as the reference (review section E) gives headset RMSSD against strap RMSSD over many 60 s windows, and the in-band noise of the Muse's pulse can be measured from the same file. If the error there is within 5 ms at the person's own RMSSD, the hero can show it. If not, the hero shows RMSSD only from the strap. Field request for the heart engine, for that decision and for the hero rule: `ppg_noise` (the residual ratio above) per frame, so the threshold can be set on real data instead of here.

## P1-12: peak-test sensitivity and broad rhythms

### Method

Battery generators (`lab/hb_lab/generators.py`): a 1/f^χ background (χ from 1 to 2, 30% shared between channels), plus three rhythms near 5.3, 10 and 19 Hz (each ±4%). The rhythms wax, wane and drift, with Gaussian spectral shape of SD 0.5, 1 or 1.5 Hz, at 6, 8 or 10 dB. They are present on all four channels, on TP9 and TP10 only, or on TP9 only. Each recording is 120 s, scored after 30 s, 8 recordings per cell, run through the engine copy (`eeg-run`). A rhythm counts as confirmed in a frame when a non-fading track's integrated frequency is within max(0.6 Hz, 5%, the width) of it.

False peaks: 10 recordings of 10 minutes per background shape (1.67 h each, 23,690 windows), with no rhythm. "Windows with a passing peak" is the stated α_peak quantity: any tested site has a peak passing height and width in that window, before persistence.

Variants (all differ only in parameters):

- `current`: the engine, 7 sites at α/7, smoothed location.
- `no_smooth`: location without the smoothing of spec 6.4.
- `two_comp`: the temporal and frontal composites only, at α/2.
- `two_comp_keff` and `all_keff`: the same with measured composite degrees of freedom.
- `all_keff_m20` and `all_keff_m40`: with a margin of 0.2 or 0.4 added to ρ.

### Confirmation (share of frames with a live track on the planted rhythm: theta / alpha / beta; mean in bold)

**Rhythm on: all.** Share of frames (after 30 s) with a live track on the planted rhythm: theta 5.3 / alpha 10 / beta 19 Hz, then the mean.

| Width (SD) | SNR | current | no_smooth | two_comp | two_comp_keff | all_keff | all_keff_m20 | all_keff_m40 |
|---|---|---|---|---|---|---|---|---|
| 0.5 Hz | 6 dB | 25 / 37 / 40 ; **34%** | 26 / 37 / 40 ; **34%** | 22 / 28 / 32 ; **27%** | 40 / 56 / 53 ; **50%** | 45 / 61 / 58 ; **54%** | 32 / 46 / 46 ; **42%** | 27 / 39 / 41 ; **36%** |
| 0.5 Hz | 8 dB | 59 / 70 / 72 ; **67%** | 59 / 69 / 72 ; **67%** | 51 / 63 / 67 ; **61%** | 68 / 79 / 79 ; **75%** | 74 / 80 / 80 ; **78%** | 65 / 74 / 76 ; **72%** | 60 / 70 / 73 ; **68%** |
| 0.5 Hz | 10 dB | 92 / 94 / 94 ; **94%** | 92 / 94 / 95 ; **94%** | 90 / 92 / 91 ; **91%** | 94 / 95 / 96 ; **95%** | 95 / 96 / 97 ; **96%** | 94 / 95 / 95 ; **95%** | 93 / 94 / 95 ; **94%** |
| 1 Hz | 6 dB | 22 / 18 / 48 ; **29%** | 22 / 18 / 47 ; **29%** | 18 / 15 / 41 ; **24%** | 34 / 28 / 57 ; **40%** | 38 / 31 / 60 ; **43%** | 27 / 21 / 51 ; **33%** | 23 / 18 / 48 ; **30%** |
| 1 Hz | 8 dB | 55 / 68 / 83 ; **68%** | 54 / 66 / 82 ; **67%** | 48 / 61 / 73 ; **60%** | 63 / 72 / 86 ; **74%** | 65 / 75 / 88 ; **76%** | 58 / 70 / 84 ; **71%** | 55 / 68 / 83 ; **68%** |
| 1 Hz | 10 dB | 87 / 88 / 98 ; **91%** | 87 / 88 / 98 ; **91%** | 85 / 83 / 97 ; **88%** | 88 / 86 / 97 ; **91%** | 91 / 89 / 99 ; **93%** | 88 / 88 / 98 ; **92%** | 87 / 88 / 98 ; **91%** |
| 1.5 Hz | 6 dB | 10 / 9 / 31 ; **16%** | 9 / 11 / 30 ; **17%** | 6 / 6 / 21 ; **11%** | 18 / 14 / 37 ; **23%** | 20 / 16 / 40 ; **25%** | 11 / 10 / 32 ; **18%** | 10 / 9 / 31 ; **16%** |
| 1.5 Hz | 8 dB | 38 / 27 / 71 ; **45%** | 36 / 40 / 71 ; **49%** | 30 / 20 / 60 ; **37%** | 44 / 27 / 72 ; **48%** | 48 / 33 / 76 ; **52%** | 38 / 28 / 71 ; **46%** | 38 / 27 / 71 ; **45%** |
| 1.5 Hz | 10 dB | 67 / 52 / 93 ; **71%** | 70 / 74 / 94 ; **79%** | 58 / 41 / 86 ; **62%** | 67 / 45 / 90 ; **67%** | 73 / 55 / 94 ; **74%** | 67 / 52 / 93 ; **71%** | 67 / 52 / 93 ; **71%** |

**Rhythm on: temporal.** Share of frames (after 30 s) with a live track on the planted rhythm: theta 5.3 / alpha 10 / beta 19 Hz, then the mean.

| Width (SD) | SNR | current | no_smooth | two_comp | two_comp_keff | all_keff | all_keff_m20 | all_keff_m40 |
|---|---|---|---|---|---|---|---|---|
| 0.5 Hz | 6 dB | 24 / 22 / 25 ; **24%** | 24 / 22 / 25 ; **24%** | 20 / 16 / 20 ; **19%** | 34 / 36 / 37 ; **36%** | 33 / 34 / 33 ; **33%** | 29 / 26 / 28 ; **28%** | 25 / 23 / 26 ; **25%** |
| 0.5 Hz | 8 dB | 58 / 62 / 71 ; **63%** | 58 / 62 / 71 ; **63%** | 53 / 57 / 62 ; **57%** | 69 / 71 / 75 ; **72%** | 69 / 71 / 77 ; **72%** | 63 / 66 / 73 ; **67%** | 58 / 63 / 71 ; **64%** |
| 0.5 Hz | 10 dB | 81 / 84 / 90 ; **85%** | 81 / 84 / 90 ; **85%** | 79 / 82 / 86 ; **82%** | 85 / 86 / 89 ; **87%** | 85 / 87 / 91 ; **88%** | 83 / 85 / 90 ; **86%** | 81 / 84 / 90 ; **85%** |
| 1 Hz | 6 dB | 17 / 21 / 33 ; **24%** | 17 / 21 / 32 ; **23%** | 12 / 17 / 27 ; **19%** | 25 / 31 / 40 ; **32%** | 26 / 31 / 41 ; **33%** | 19 / 23 / 35 ; **26%** | 17 / 21 / 33 ; **24%** |
| 1 Hz | 8 dB | 54 / 53 / 74 ; **60%** | 54 / 55 / 74 ; **61%** | 49 / 46 / 68 ; **54%** | 61 / 58 / 76 ; **65%** | 67 / 63 / 78 ; **69%** | 56 / 54 / 74 ; **62%** | 54 / 53 / 74 ; **60%** |
| 1 Hz | 10 dB | 79 / 79 / 95 ; **85%** | 79 / 80 / 94 ; **84%** | 74 / 75 / 91 ; **80%** | 79 / 80 / 95 ; **85%** | 84 / 85 / 97 ; **89%** | 80 / 81 / 95 ; **85%** | 79 / 79 / 95 ; **85%** |
| 1.5 Hz | 6 dB | 6 / 7 / 26 ; **13%** | 5 / 7 / 24 ; **12%** | 5 / 5 / 16 ; **9%** | 10 / 9 / 30 ; **16%** | 14 / 15 / 36 ; **22%** | 7 / 8 / 27 ; **14%** | 6 / 7 / 26 ; **13%** |
| 1.5 Hz | 8 dB | 19 / 16 / 60 ; **31%** | 18 / 22 / 61 ; **34%** | 15 / 12 / 52 ; **26%** | 24 / 19 / 61 ; **35%** | 40 / 29 / 69 ; **46%** | 22 / 18 / 61 ; **34%** | 19 / 16 / 60 ; **31%** |
| 1.5 Hz | 10 dB | 48 / 37 / 85 ; **57%** | 49 / 56 / 85 ; **63%** | 41 / 31 / 78 ; **50%** | 47 / 37 / 83 ; **56%** | 64 / 50 / 89 ; **68%** | 53 / 42 / 86 ; **60%** | 48 / 37 / 85 ; **57%** |

**Rhythm on: tp9.** Share of frames (after 30 s) with a live track on the planted rhythm: theta 5.3 / alpha 10 / beta 19 Hz, then the mean.

| Width (SD) | SNR | current | no_smooth | two_comp | two_comp_keff | all_keff | all_keff_m20 | all_keff_m40 |
|---|---|---|---|---|---|---|---|---|
| 0.5 Hz | 6 dB | 13 / 11 / 21 ; **15%** | 13 / 11 / 21 ; **15%** | 0 / 1 / 0 ; **1%** | 9 / 6 / 13 ; **9%** | 14 / 11 / 22 ; **15%** | 13 / 11 / 21 ; **15%** | 13 / 11 / 21 ; **15%** |
| 0.5 Hz | 8 dB | 44 / 45 / 57 ; **49%** | 44 / 44 / 57 ; **49%** | 12 / 11 / 16 ; **13%** | 39 / 36 / 46 ; **40%** | 46 / 46 / 59 ; **50%** | 45 / 45 / 58 ; **49%** | 44 / 45 / 58 ; **49%** |
| 0.5 Hz | 10 dB | 70 / 75 / 83 ; **76%** | 70 / 75 / 84 ; **76%** | 38 / 39 / 54 ; **44%** | 65 / 67 / 78 ; **70%** | 72 / 77 / 85 ; **78%** | 70 / 76 / 84 ; **77%** | 70 / 76 / 84 ; **76%** |
| 1 Hz | 6 dB | 8 / 15 / 24 ; **15%** | 8 / 15 / 22 ; **15%** | 1 / 0 / 5 ; **2%** | 6 / 13 / 18 ; **12%** | 8 / 16 / 25 ; **16%** | 8 / 15 / 24 ; **16%** | 8 / 15 / 24 ; **15%** |
| 1 Hz | 8 dB | 31 / 39 / 62 ; **44%** | 30 / 39 / 61 ; **44%** | 5 / 9 / 27 ; **13%** | 33 / 38 / 59 ; **44%** | 35 / 43 / 64 ; **47%** | 32 / 40 / 63 ; **45%** | 31 / 39 / 62 ; **44%** |
| 1 Hz | 10 dB | 58 / 60 / 82 ; **67%** | 60 / 61 / 82 ; **68%** | 23 / 29 / 52 ; **35%** | 60 / 61 / 78 ; **66%** | 63 / 64 / 84 ; **70%** | 59 / 61 / 83 ; **68%** | 59 / 60 / 83 ; **67%** |
| 1.5 Hz | 6 dB | 2 / 5 / 11 ; **6%** | 3 / 8 / 12 ; **7%** | 0 / 0 / 0 ; **0%** | 5 / 5 / 9 ; **6%** | 5 / 6 / 12 ; **7%** | 3 / 5 / 11 ; **6%** | 3 / 5 / 11 ; **6%** |
| 1.5 Hz | 8 dB | 10 / 10 / 40 ; **20%** | 9 / 14 / 40 ; **21%** | 1 / 1 / 9 ; **4%** | 16 / 17 / 41 ; **25%** | 17 / 18 / 43 ; **26%** | 12 / 13 / 41 ; **22%** | 10 / 11 / 40 ; **21%** |
| 1.5 Hz | 10 dB | 34 / 29 / 73 ; **45%** | 34 / 43 / 74 ; **50%** | 12 / 6 / 27 ; **15%** | 51 / 37 / 73 ; **54%** | 54 / 42 / 77 ; **58%** | 41 / 34 / 74 ; **50%** | 37 / 30 / 74 ; **47%** |

### Location of confirmed rhythms

**Location of confirmed rhythms** (rhythm on all channels; pooled over 6, 8, 10 dB and the three rhythms). Integrated frequency: rms error against the planted mean frequency, median reported standard error, rms of error / reported error (1 is calibrated); the same for the window frequency; median reported width over the true full width at half height; share of confirmed frames with two tracks on one rhythm; share of frames with a track that is on no planted rhythm.

| Width (SD) | Variant | integrated: rms err Hz / reported / z rms | window: rms err Hz / reported / z rms | width read / true | two tracks | stray track |
|---|---|---|---|---|---|---|
| 0.5 Hz | current | 0.116 / 0.102 / 1.13 | 0.220 / 0.150 / 1.47 | 1.03 | 0.0% | 0.0% |
| 0.5 Hz | no_smooth | 0.132 / 0.121 / 1.08 | 0.249 / 0.201 / 1.96 | 0.85 | 0.4% | 0.0% |
| 0.5 Hz | two_comp | 0.113 / 0.095 / 1.18 | 0.203 / 0.150 / 1.36 | 1.03 | 0.0% | 0.0% |
| 0.5 Hz | two_comp_no_smooth | 0.129 / 0.115 / 1.10 | 0.232 / 0.196 / 2.19 | 0.87 | 0.2% | 0.0% |
| 0.5 Hz | two_comp_keff | 0.113 / 0.093 / 1.19 | 0.207 / 0.151 / 1.38 | 1.05 | 0.0% | 0.0% |
| 0.5 Hz | all_keff | 0.115 / 0.100 / 1.17 | 0.221 / 0.150 / 1.47 | 1.02 | 0.0% | 0.0% |
| 1 Hz | current | 0.247 / 0.184 / 1.26 | 0.398 / 0.194 / 2.14 | 0.71 | 1.2% | 0.0% |
| 1 Hz | no_smooth | 0.355 / 0.215 / 1.75 | 0.475 / 0.237 / 3.41 | 0.47 | 10.5% | 2.7% |
| 1 Hz | two_comp | 0.241 / 0.173 / 1.31 | 0.382 / 0.196 / 2.07 | 0.73 | 0.2% | 0.0% |
| 1 Hz | two_comp_no_smooth | 0.336 / 0.223 / 1.59 | 0.460 / 0.238 / 3.47 | 0.49 | 5.9% | 1.0% |
| 1 Hz | two_comp_keff | 0.245 / 0.173 / 1.34 | 0.386 / 0.196 / 2.10 | 0.72 | 0.4% | 0.1% |
| 1 Hz | all_keff | 0.252 / 0.182 / 1.31 | 0.400 / 0.194 / 2.15 | 0.71 | 1.3% | 0.1% |
| 1.5 Hz | current | 0.471 / 0.264 / 1.69 | 0.585 / 0.233 / 2.86 | 0.53 | 3.1% | 0.8% |
| 1.5 Hz | no_smooth | 0.635 / 0.270 / 2.48 | 0.698 / 0.251 / 4.44 | 0.32 | 23.4% | 10.5% |
| 1.5 Hz | two_comp | 0.452 / 0.264 / 1.63 | 0.561 / 0.234 / 2.76 | 0.54 | 1.3% | 0.4% |
| 1.5 Hz | two_comp_no_smooth | 0.613 / 0.278 / 2.40 | 0.688 / 0.251 / 5.03 | 0.33 | 17.4% | 6.7% |
| 1.5 Hz | two_comp_keff | 0.470 / 0.259 / 1.66 | 0.578 / 0.233 / 2.84 | 0.53 | 1.6% | 0.4% |
| 1.5 Hz | all_keff | 0.475 / 0.262 / 1.72 | 0.585 / 0.232 / 2.87 | 0.53 | 3.0% | 1.0% |

### False peaks on background alone

"Per tested site" is passing windows over site-windows at the tested sites. It is comparable with the single-site figures in spec 6.2, which is why those read lower (0.40 to 0.48% there for a knee at 5 Hz, 0.18% per site here, 1.28% per window over 7 sites).

| Background | Variant | hours | windows with a passing peak (any tested site) | per tested site | frames with a track | tracks born | sites null |
|---|---|---|---|---|---|---|---|
| powerlaw | current | 1.67 | 93/23690 = 0.39% | 0.06% | 0/24000 = 0.00% | 0 | 1.3% |
| powerlaw | two_comp | 1.67 | 0/23690 = 0.00% | 0.00% | 0/24000 = 0.00% | 0 | 1.3% |
| powerlaw | two_comp_keff | 1.67 | 147/23690 = 0.62% | 0.31% | 0/24000 = 0.00% | 0 | 1.3% |
| powerlaw | all_keff | 1.67 | 153/23690 = 0.65% | 0.11% | 0/24000 = 0.00% | 0 | 1.3% |
| powerlaw | all_keff_m20 | 1.67 | 97/23690 = 0.41% | 0.06% | 0/24000 = 0.00% | 0 | 1.3% |
| powerlaw | all_keff_m40 | 1.67 | 93/23690 = 0.39% | 0.06% | 0/24000 = 0.00% | 0 | 1.3% |
| powerlaw_shared90 | current | 1.67 | 38/23690 = 0.16% | 0.03% | 0/24000 = 0.00% | 0 | 1.3% |
| powerlaw_shared90 | two_comp | 1.67 | 35/23690 = 0.15% | 0.08% | 0/24000 = 0.00% | 0 | 1.3% |
| powerlaw_shared90 | two_comp_keff | 1.67 | 38/23690 = 0.16% | 0.09% | 0/24000 = 0.00% | 0 | 1.3% |
| powerlaw_shared90 | all_keff | 1.67 | 38/23690 = 0.16% | 0.03% | 0/24000 = 0.00% | 0 | 1.3% |
| white | current | 1.67 | 43/23690 = 0.18% | 0.03% | 0/24000 = 0.00% | 0 | 1.3% |
| white | two_comp | 1.67 | 0/23690 = 0.00% | 0.00% | 0/24000 = 0.00% | 0 | 1.3% |
| white | two_comp_keff | 1.67 | 37/23690 = 0.16% | 0.08% | 0/24000 = 0.00% | 0 | 1.3% |
| white | all_keff | 1.67 | 58/23690 = 0.24% | 0.04% | 0/24000 = 0.00% | 0 | 1.3% |
| knee5 | current | 1.67 | 304/23690 = 1.28% | 0.18% | 0/24000 = 0.00% | 0 | 1.3% |
| knee5 | two_comp | 1.67 | 0/23690 = 0.00% | 0.00% | 0/24000 = 0.00% | 0 | 1.3% |
| knee5 | two_comp_keff | 1.67 | 478/23690 = 2.02% | 1.03% | 0/24000 = 0.00% | 0 | 1.3% |
| knee5 | all_keff | 1.67 | 531/23690 = 2.24% | 0.41% | 5/24000 = 0.02% | 1 | 1.3% |
| knee5 | all_keff_m20 | 1.67 | 335/23690 = 1.41% | 0.22% | 0/24000 = 0.00% | 0 | 1.3% |
| knee5 | all_keff_m40 | 1.67 | 307/23690 = 1.30% | 0.19% | 0/24000 = 0.00% | 0 | 1.3% |
| knee15 | current | 1.67 | 150/23690 = 0.63% | 0.09% | 0/24000 = 0.00% | 0 | 1.3% |
| knee15 | two_comp | 1.67 | 33/23690 = 0.14% | 0.07% | 0/24000 = 0.00% | 0 | 1.3% |
| knee15 | two_comp_keff | 1.67 | 235/23690 = 0.99% | 0.50% | 1/24000 = 0.00% | 1 | 1.3% |
| knee15 | all_keff | 1.67 | 327/23690 = 1.38% | 0.21% | 0/24000 = 0.00% | 0 | 1.3% |
| floor | current | 1.67 | 74/23690 = 0.31% | 0.04% | 0/24000 = 0.00% | 0 | 1.3% |
| floor | two_comp | 1.67 | 0/23690 = 0.00% | 0.00% | 0/24000 = 0.00% | 0 | 1.3% |
| floor | two_comp_keff | 1.67 | 69/23690 = 0.29% | 0.15% | 0/24000 = 0.00% | 0 | 1.3% |
| floor | all_keff | 1.67 | 121/23690 = 0.51% | 0.09% | 0/24000 = 0.00% | 0 | 1.3% |
| lowpass30 | current | 1.67 | 415/23690 = 1.75% | 0.25% | 0/24000 = 0.00% | 0 | 1.3% |
| lowpass30 | two_comp | 1.67 | 2/23690 = 0.01% | 0.00% | 0/24000 = 0.00% | 0 | 1.3% |
| lowpass30 | two_comp_keff | 1.67 | 411/23690 = 1.73% | 0.88% | 1/24000 = 0.00% | 1 | 1.3% |
| lowpass30 | all_keff | 1.67 | 561/23690 = 2.37% | 0.41% | 0/24000 = 0.00% | 0 | 1.3% |
| lowpass30 | all_keff_m20 | 1.67 | 427/23690 = 1.80% | 0.27% | 0/24000 = 0.00% | 0 | 1.3% |
| lowpass30 | all_keff_m40 | 1.67 | 417/23690 = 1.76% | 0.26% | 0/24000 = 0.00% | 0 | 1.3% |
| highpass4 | current | 1.67 | 772/23690 = 3.26% | 0.49% | 4/24000 = 0.02% | 2 | 1.3% |
| highpass4 | two_comp | 1.67 | 43/23690 = 0.18% | 0.09% | 0/24000 = 0.00% | 0 | 1.3% |
| highpass4 | two_comp_keff | 1.67 | 1205/23690 = 5.09% | 2.61% | 36/24000 = 0.15% | 12 | 1.3% |
| highpass4 | all_keff | 1.67 | 1548/23690 = 6.53% | 1.33% | 32/24000 = 0.13% | 12 | 1.3% |
| highpass4 | all_keff_m20 | 1.67 | 885/23690 = 3.74% | 0.63% | 5/24000 = 0.02% | 3 | 1.3% |
| highpass4 | all_keff_m40 | 1.67 | 795/23690 = 3.36% | 0.52% | 4/24000 = 0.02% | 2 | 1.3% |

The current design is itself over 1% per window on a knee at 5 Hz, a low-pass edge at 30 Hz and a high-pass edge at 4 Hz in this battery. Spec 6.2 reports those per site. The first priority for D1 is the background model at filter edges and knees, and only then the lower threshold.

## Reproduce

```
lab/native/build.sh                                  # engine copy + heart harness (set CARGO_TARGET_DIR)
python3 lab/native/check_identical.py                # needs hb-run built from crates/hb-engine
python3 lab/run_headset_rmssd.py main|sweep|gate|null
python3 lab/ppg_timing_oracle.py ; python3 lab/ppg_timing_oracle.py noise
python3 lab/run_sensitivity.py sens ; python3 lab/run_sensitivity.py sens_extra
python3 lab/run_sensitivity.py false 10 ; python3 lab/run_sensitivity.py false_extra 10
python3 lab/run_sensitivity.py margin
python3 lab/report_2026_12_01.py                     # the tables above
```

Results are in `lab/results/data/*.json.gz`. Seeds are fixed, and each run is deterministic.

## Not verified

- Everything about the Muse's pulse: shape, noise, transit-time variability. These are assumptions from the literature, recalled, not checked against a Muse recording.
- Whether the Muse's red channel carries independent noise. If it does, timing the same pulse on infrared and red would measure the timing noise directly. Untested.
- Why the smoothed location confirms less of a 1.5 Hz SD alpha than the unsmoothed one.
- The measured-K design on real headset data, where channel correlation is not 30% or 90% by construction.
