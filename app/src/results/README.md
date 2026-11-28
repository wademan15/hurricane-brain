# Session results (`app/src/results`)

Headset features package E. One `SessionResults` record per saved live session, in the IndexedDB
store `results` (database version 2), keyed by session id. Read it with `Storage.listResults(profileId)`
or `Storage.getResults(sessionId)`. Deleting a session deletes its results.

## For the progress module (streaks, goals, milestones)

Read `results.totals` (`ProgressTotals`), and `startedAt`, `profileId`, `sessionType`, `completed`:

| Field | Meaning |
| --- | --- |
| `minutes` | session length (session clock), minutes |
| `recoveries` | mind recoveries (active back to calm) plus body recoveries (moving back to still) |
| `rewards` | reward events for sustained calm |
| `pctCalm` | % of measured mind seconds in calm, or null when not measured |
| `pctStill` | % of measured seconds still, or null |
| `harmony` | mean breath harmony 0..1, or null (pacer off or not measured) |
| `pctHarmonyHigh` | % of measured harmony seconds at 0.9 and above, or null |

Contract: changes are additive; a breaking change bumps `RESULTS_SCHEMA` and `normalizeResults`
migrates older records. Null always means "not measured", never zero.

## Additive fields (headset integration)

`heart.zones` (seconds low, neutral, high against the calibration level, new lows, low-rate rewards,
recoveries), `body.zones` (relaxed, neutral, active seconds and stillness rewards), `focus` (Athena:
the engine's session score, mean and peak level, boosts, recoveries), `spo2` (min, max, mean of the
per-second blood oxygen) and `totals.focusScore`. All per measured second of this session, counted
from the session's own heart frames; null when not measured. The results screen leads with the
section of the session's mode.

## How each part is computed

- Per-second samples, by frame time from the session start (`ResultsCollector`, heart frames):
  heart rate (latest measured value in the second), `still` and `breath_harmony` from package A's
  heart-frame fields (assumed shapes in `app/src/mind/heartExtras.ts`).
- Mind: from `MindSession.summary()` (`app/src/mind`). Percentages are of the measured tracking
  seconds; calibration seconds and unmeasured seconds are reported separately. `timeline` has one
  character per second (k calibrating, c calm, n neutral, a active, - not measured).
- Heart: average, high and low of the per-second heart rate; `history` is the person's highest and
  lowest from their earlier saved results (added at save time by `withHistory`), with `newHigh` and
  `newLow`.
- Body: % still of the seconds in which `still` was measured; recoveries are false-to-true changes.
- Breath harmony bands: low < 0.5, medium 0.5 to 0.9, high >= 0.9 (Muse's published bands).
- Alignment: time in the golden ratio, octave and combined states, from the session's cascade events.
- Reflection: "how refreshed" slider 0 (stressed) .. 50 (neutral) .. 100 (calm), label by thirds,
  saved with `Storage.saveReflection`. It is what the person said, not a measurement.

## Screens

The results show under "Session finished" (`ui/screens/Session.tsx`, `ui/components/ResultsView.tsx`)
and at `#/results/<sessionId>` (linked from the History detail). Built with the existing kit and tokens.

## Verified and not

Unit tests (`results.test.ts`) on synthetic frames and through `MemoryBackend` storage, plus the
controller test in `ui/test/mindwire.test.tsx`. Nothing has run on real hardware; the body and
breath parts depend on package A and are untested against its real output.
