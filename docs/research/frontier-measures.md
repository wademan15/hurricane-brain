# Frontier measures from Muse data

28 November 2026. Full research write-up with every equation: [Cohereah: a time traveler's field notes on Muse data](https://claude.ai/artifact/87XgspAHE194BjRc9FHWXA). This file is the repository summary: what was built, where, and how solid each reading is. Evidence grades live here and in the Learn section (`app/src/depth/info.ts`) only; the live app speaks without them (immersion rule).

Grades: A replicated widely and works on low-density EEG; B solid in research EEG, plausible on four dry channels; C real but fragile or shaky on four channels; D mainly theory, the number is exact but its meaning speculative; E metaphor only.

## Built (engine `crates/hb-engine/src/depth.rs`, frame `DepthFrame`, app `app/src/depth`, screen `#/depths`)

| Reading (app name) | Measure | Equation in one line | Grade |
| --- | --- | --- | --- |
| Richness | Lempel-Ziv complexity | c(n) log2(n) / n of the median-binarised 4 s signal | B sleep and anaesthesia, C waking states |
| Layering | Multiscale entropy | sum over scales 1 to 5 of SampEn(m 2, r 0.15 SD) of coarse-grained series | B |
| Texture | Higuchi fractal dimension | slope of log mean L(k) against log(1/k), k 1 to 10 | C |
| Tide | Aperiodic exponent | P(f) = 10^b / f^chi (the engine's background fit) | B measure, C excitation-inhibition reading |
| Edge | Alpha long-range temporal correlations | DFA: F(n) proportional to n^alpha of the alpha envelope, boxes 5 to 30 s | B measure, C criticality reading |
| Nesting | Phase-amplitude coupling | Tort MI = (ln N - H(P)) / ln N, z against circular-shift surrogates | C on dry scalp |
| Bridges | Weighted phase lag index | abs(E[Im S_xy]) / E[abs(Im S_xy)], alpha band | B |
| Chorus | Kuramoto order parameter | time mean of abs(mean of e^(i phi_k)) | B measure; inflated by the shared reference |

Each reading is compared with the person's own first minute (median and 1.4826 MAD), smoothed with one declared 5 s time constant, and is "not measured" with the engine's reason whenever the signal is not clean. Provisional numbers: `depth_*` in `crates/hb-engine/src/params.rs` (spec section 14) and `app/src/depth/params.ts`.

## Checked

- Unit tests on known signals (`depth.rs`): LZ76 phrase count of a textbook sequence; noise near 1 and a sine near 0 for LZC; Higuchi 2 for noise, 1 for a smooth wave; DFA 0.5 for white noise, 1.5 for its running sum; planted theta-beta coupling z above 5 and none below 3; wPLI above 0.8 for a lagged copy and below 0.5 at zero lag; Kuramoto 1 for locked phases.
- Whole engine (`crates/hb-engine/tests/depth.rs`): one frame a second, null with "warming up" first; identical output on replay and for any chunking; a steeper 1/f background reads lower Richness and Texture and a higher Tide; Edge null until two clean minutes, then near 0.5 for a stationary synthetic rhythm; without planted coupling fewer than 10% of seconds read nested; switched off by `depth_enabled`.
- The slow update stays inside its 50 ms budget natively with the depth work spread over four updates.
- A trap found while testing: a perfectly periodic synthetic rhythm defeats time-shift surrogates (every shift of a periodic envelope is equally coupled), so coupling tests must use band-limited noise, as real EEG is.

## Not checked

- No real Muse recording has been through any of this. Thresholds (Edge bands 0.55 and 0.65, coupling z 3, the start comparison at 1 scale unit) are guesses.
- Muscle above 25 Hz on dry temporal electrodes can fake theta-gamma coupling; the muscle gate is the only defence.

## Roadmap (not built)

| Idea | What it needs | Grade |
| --- | --- | --- |
| Recurrence quantification (determinism, laminarity) | O(N squared) per window; budget | C |
| Heartbeat-evoked potential | ECG R-peaks; forehead PPG lags 150 to 300 ms with jitter | B with ECG, D with Muse PPG |
| Travelling alpha (front-back lag sign) | Front-back phase lag from the existing pairs | C |
| Gaussian integrated-information proxy | 4 by 4 lagged covariance | D |
| Prediction-error (free-energy) index | AR model fitted in the calibration minute | D |
| Coupling at golden ratio steps | Pair the coupling z with the ratio scorer, both against chance | D |
| Quantum-probability order effects | Before and after check-ins asked in both orders (QQ equality) | C |
| Athena fNIRS neurovascular coupling | Modified Beer-Lambert HbO and HbR, lagged alpha correlation | C |
| Neuronal avalanches | Dozens of sensors | not meaningful on four |
