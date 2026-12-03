# 1/f background: straight line against the Lorentzian knee

3 December 2026. This covers the cascade branch's stage 2 background (`crates/hb-engine/src/cascade.rs`,
`fit_aperiodic`). Peaks count only where they rise at least 4x above this background, so a background
that sits too low makes peaks look bigger than they are.

## The two models

- **linear** (default): log10 P = a - chi log10 f. A straight line on log-log axes.
- **knee** (option, `cascade_aperiodic = "knee"`): log10 P = a - log10(fk^chi + f^chi). The spectrum
  is flat below the knee frequency fk and falls as 1/f^chi above it. This is the FOOOF "knee" mode,
  with k = fk^chi.
  - It is fitted by a fixed grid over fk (0, then 0.5 to 20 Hz) and chi (0 to 4). The offset is
    solved exactly at each grid point, then a finer grid searches around the best point.
  - fk = 0 is in the grid, so on the same points the knee fit can never be worse than the line.
  - A full grid search runs every 16 frames (once a second). The frames in between refine from the
    previous fit, which keeps the cost low.

Both models use the same weights (1/f, so each octave counts equally). Both make the same four
passes that drop points more than 2.5 robust sigmas above the fit, which removes the peaks.

## Comparison

Test: `stage2_knee_fit_against_the_line` in `crates/hb-engine/tests/cascade.rs`.
- Synthetic spectra from 1 to 45 Hz on the branch's 0.125 Hz grid.
- Planted peaks at 10 Hz (9x the background) and 16.18 Hz (4x).
- Multiplicative noise; 20 seeds per row; the numbers are means over the seeds.

| Background | Fit | Worst error, 2 to 40 Hz | chi found | Knee found | 10 Hz peak ratio (true 9) | False 4x crossings |
| --- | --- | --- | --- | --- | --- | --- |
| Pure 1/f^1.5 | line | 0.2 dB | 1.49 | n/a | 8.8 | 0 |
| Pure 1/f^1.5 | knee | 0.2 dB | 1.52 | 0.2 Hz | 8.7 | 0 |
| Knee 4 Hz, chi 2 | line | 2.7 dB | 1.27 | n/a | 11.5 | 0 |
| Knee 4 Hz, chi 2 | knee | 0.3 dB | 2.03 | 4.2 Hz | 8.7 | 0 |
| Knee 8 Hz, chi 2.5 | line | 4.7 dB | 1.04 | n/a | 14.9 | 0 |
| Knee 8 Hz, chi 2.5 | knee | 0.7 dB | 2.78 | 9.3 Hz | 7.7 | 0 |

What this shows:
- **Pure power law:** both models agree, as expected.
- **Spectrum with a knee:** the straight line bends to cover it.
  - It underestimates the slope and puts the background too low around alpha.
  - The alpha peak then looks 1.3 to 1.7 times bigger than it is. That makes chains easier to form,
    while the chance level, fitted the same way, does not catch it.
  - The knee fit recovers the true slope and knee within the grid's resolution. Its peak ratios stay
    close to the truth.

**Cost**, from `cpu_budget` (60 s of four-channel data, run natively):

| Configuration | Share of real time |
| --- | --- |
| Whole cascade branch, line | 2.7 % |
| Whole cascade branch, knee | 4.2 % |

The knee adds about 1.5 % of real time.

## Which is default

The line stays the default for now. Real Muse spectra between 1 and 45 Hz often look close to a
straight line on log-log axes. The calibration harness (hb-replay) can sweep `cascade_aperiodic` on
the recorder's real sessions, and the default should follow that result.

The frame reports both `aperiodic_knee_hz` (null for the line) and `aperiodic_rms_db`, how far the
background points scatter around the fit. That lets the two models be compared on real data.
