# Sleep (`app/src/sleep`)

Overnight tracking with the headband: per-30 s epoch features, rule-based sleep staging with a
confidence per epoch, sleep onset and wake detection for smart fade, smart wake-up, night
results with a sleep score, and labelled Frontier readings. Package D of
`docs/spec/headset-features.md`.

**The stages are an estimate from a consumer headset (two forehead and two ear sensors), not a
medical sleep test.** Owner rule (2026-11-28): the immersive screens carry no hedge wording (no
"estimate", "Frontier", "not a medical test"). The caveats live in this README, in the Info
section on the Sleep screen ("How sleep tracking works", `SleepInfo` in `ui/Sleep.tsx`, texts in
`ui/sleep.info.ts`, also shown in the app's Learn section), and in the
header comment of the CSV export. A UI test checks the results screen for hedge words.

Nothing here has run on a real night. Every number in `params.ts` is provisional.

## Files

| File | What it does |
| --- | --- |
| `params.ts` | The sleep parameter table (`SLEEP_PARAMS`, id `sleep-params-1`). Every provisional number lives here |
| `types.ts` | Epoch features, staged epochs, outputs, night results, and the assumed package-A heart-frame fields |
| `features.ts` | `EpochAccumulator` (online, flat memory) and `epochFeatures` (pure) |
| `staging.ts` | Evidence, decision, `OnlineStager` (causal) and `stageNight` (whole night, two-sided smoothing) |
| `control.ts` | `OnsetDetector` (asleep for smart fade), `SmartWake` (wake rise), `sleepSoundCommand` (targets for the sound module) |
| `results.ts` | `nightResults` and `frontierResults` |
| `session.ts` | `SleepSession` (live pipeline), `SleepNight` (stored record), `analyseFrames`, `restageNight`, `wakeWindowEndT` |
| `store.ts` | `SleepStore` ('sleepNights' store), `sleepNightCsv` |
| `adapter.ts` | `SleepAdapter`, the small object the session controller calls (`SleepRunHooks`) |
| `ui/` | The Sleep screen (start, settings, night in progress, past nights) and the night results screen |
| `test/` | Synthetic nights (`synthetic.ts`) and the tests |

## How it connects

The controller runs an ordinary free session (engine, recording, sound) and, for a night, hands
every frame of that session to the adapter. Controller edits (all marked "sleep"): an import, a
`sleepRun` field, `startSleep(hooks)`, one line in `onFrame`, three lines in `finishSession`.

```
SessionController.onFrame ──► SleepAdapter.push ──► SleepSession.push
   EpochAccumulator ─► OnlineStager ─► OnsetDetector (asleep) ─┐
                                    └► SmartWake (wakeRise) ───┴► SleepOutput ─► onOutput (sound)
finishSession ──► SleepAdapter.end ──► stageNight ─► nightResults ─► SleepStore.save
```

The UI makes one adapter per set of services (`ui/hooks.ts`, no edit to the services wiring). The
route is `#/sleep` (start and list) and `#/sleep/<night id>` (results); `App.tsx` gets a nav entry,
a title and a `case`, and `kit.tsx` a moon icon.

**For the lead (sound wiring):** `setSleepSoundSink(fn)` in `ui/hooks.ts` receives every
`SleepOutput` with the night's settings. `sleepSoundCommand(output, settings)` turns it into
`{ soundscape, fadedOut, fadeS, wakeRise }` for package C's sleep behaviour (C.6). `fadedOut` is
null when sleep is not known: hold the level, never jump. `wakeRise` is already smooth
(smootherstep, zero slope at both ends) and changes by under 1/300 of its range per second for a
10 minute rise. The soundscape id is a free string (`settings.sleep.soundscape`); the list offered
in the UI is in `ui/labels.ts` and must be matched to C's ids.

## Inputs, and assumed fields from package A

Read only from engine frames:

- Slow frame: the composite `frontal` and `temporal` spectra (`psd`, `flat`, `f0`, `df`); the
  per-channel quality artifacts (`eye_movement` and `blink` from AF7/AF8 only; `muscle`, `motion`
  from any channel), `emg_db`, `clean_fraction`; `window_s`.
- Fast frame: `artifact` (only counted, so memory stays flat).
- Heart frame: `hr_bpm`, `rmssd_ms`, and the package A blocks below.

Package A adds these to the heart frame; they were not in `frames.ts` when this was written, so the
code reads them defensively (absent is fine, a number may be plain or a `Measured`):

```ts
HeartFrame.body?:     { movement: Measured | number | null; still: boolean | null }
HeartFrame.position?: { label: 'upright' | 'back' | 'left' | 'right' | 'front' | null }
```

If A names them differently, only `readBody` in `features.ts` changes.

### Fields requested from the engine (signal architect)

- **Sigma band (12 to 15 Hz).** The engine's named bands are delta, theta, alpha, beta, gamma, so
  spindle power is integrated here from the measured spectrum (`bandPower`, `bandAboveBg`). Same for
  the slow-wave band 0.5 to 2 Hz. A `bands_sleep` block in the slow frame would move this into the
  engine where it belongs.
- **Transient detectors.** K-complexes (0.5 to 1.5 s) and spindles (0.5 to 2 s) are far shorter
  than the 8 s slow window, so the proxies below are coarse. A per-second frontal slow-transient and
  sigma-burst detector in the engine would be better. Large K-complexes may also be gated by the
  engine's blink detector (both are big frontal slow deflections); unverified.

## Epoch features (`features.ts`)

Epochs are 30 s on a grid fixed by the session start (`tStart + 30 k`). An epoch closes when a frame
at or past its end arrives; epochs skipped by a gap close empty. A partial last epoch is dropped.

Per site (frontal, temporal), medians over the epoch's usable slow frames of: band power in dB
(slow wave 0.5-2, delta 0.5-4, theta 4-8, alpha 8-12, sigma 12-15, beta 16-30, gamma 30-45 Hz),
sigma, theta and gamma above the fitted background (mean of 10 log10 `flat`), the spindle fraction
(frames with sigma above background >= 2 dB), K-complex count (runs of slow-wave power >= 4 dB over
the epoch median that last no longer than the slow window + 2 s), theta bursts (rising crossings of
theta above background over 3 dB). Then the artifact fractions, median muscle level, mean clean
fraction, mean and lowest heart rate, median RMSSD, mean movement, still fraction and the majority
position.

An epoch is **valid** when at least 50% of its slow frames carry a usable spectrum.

## Staging method (`staging.ts`)

AASM-inspired. The AASM manual scores from central, frontal and occipital EEG, eye leads and a chin
EMG. A Muse has none of those exactly, so each rule is a proxy:

| Stage | AASM basis | Proxy here |
| --- | --- | --- |
| Deep (N3) | slow waves >= 75 µV filling >= 20% of the epoch | slow-wave power 5 to 9 dB over the night reference |
| Light (N1, N2) | N2: spindles, K-complexes; N1: theta, alpha fading | slow-wave power 1.5 to 4.5 dB over the reference; spindle fraction; K-complex count; theta over alpha without eye movements |
| REM | low-amplitude mixed EEG, rapid eye movements, lowest chin EMG | eye movements on AF7/AF8, muscle near the night's lowest, low slow waves, no spindles, no alpha dominance (tonic REM: theta, low muscle, no eye movements, weaker) |
| Wake | alpha (eyes closed), high EMG, movement, blinks | alpha over theta, beta and muscle over the reference, motion artifacts, body not still, blinks; vetoed by slow waves |

**References.** Each "rel" feature is dB above a low percentile (15th) of the night's valid
epochs: the slow-wave, beta and muscle levels. Wake and REM fill more than 15% of a typical night,
so the reference sits near the waking level, and the method does not depend on the overall signal
level (tested: +10 dB and -10 dB give identical hypnograms). The online pass uses the epochs so far;
the start of the night is wake, so the reference is a waking level from the first epochs on.

**Evidence and decision.** Each stage gets evidence 0..1 from linear ramps (`params.ts`), combined
with noisy-or and vetoes:

```
move  = max(ramp(motion frac), ramp(1 - still frac), 0.6 ramp(blink frac))
deep  = ramp(swRel, 5..9) · (1 - move)
light = noisyOr(ramp(swRel, 1.5..4.5), ramp(spindle, .05...25), 0.7 ramp(kc, 1..3), 0.6 thetaDom (1 - eye))
        · (1 - deep) · (1 - 0.7 alphaDom) · (1 - move) · (1 - 0.5 emgWake)
rem   = max(eye · lowEmg · lowSw · (1 - spindle) · (1 - 0.7 alphaDom),
            0.45 lowEmg · lowSw · (1 - spindle) · (1 - alphaDom) · thetaDom) · (1 - move)
wake  = noisyOr(0.7 alphaDom, 0.5 ramp(betaRel, 3..8), 0.7 emgWake, 0.9 move, 0.6 blink) · (1 - ramp(swRel, 6..10))
```

The stage is the largest evidence. Confidence = 0.5 · best + 0.5 · (best - second) / best. Below
0.15 best evidence the epoch takes its context (light after sleep, wake otherwise) at confidence
0.1. An invalid epoch is wake from movement alone when movement evidence >= 0.5 (confidence
0.5 · move), otherwise **null** with its reason (`insufficient_clean`, or `no_data` when no slow
frame arrived). An unknown muscle level counts as half-low for REM.

**Smoothing rules**, in order (final pass; the online pass applies 1 and 2 only):

1. REM gate: no REM before 10 minutes of sleep (relabelled light, `rem_gate`).
2. Deep directly after wake with confidence < 0.5 becomes light (no wake-to-N3 jump).
3. REM continuity: a light epoch with confidence < 0.6 and no movement, with REM within 2 epochs on
   both sides, becomes REM (AASM's REM continuation rule, in spirit).
4. Deep continuity: a light epoch between two deep epochs with deep evidence >= 0.3 becomes deep.
5. Islands: a single epoch with confidence < 0.5 between two epochs of one other stage takes their
   stage, except a wake epoch with movement >= 0.5 (an arousal is kept).

A smoothed epoch's confidence is the mean of its neighbours', capped at 0.5.

## Sleep onset, wake, smart fade (`control.ts`)

`asleep` is null until the first staged epoch; false at first; true after 4 consecutive sleep
epochs (2 minutes) of mean confidence >= 0.25; false after 2 consecutive wake epochs, or at once
after 20 s of continuous body movement (A's `still === false`). Unknown epochs hold the decision for
up to 2 epochs (a declared hold), then it becomes null. Decisions change at epoch boundaries (30 s)
except the movement fast path.

## Smart wake-up (`control.ts`)

Settings: wake by `HH:MM` (local time), window minutes, rise minutes. The window end is the first
`HH:MM` after the session start. Inside `[end - window, end]` the rise starts at the first epoch the
online stager calls light (or wake); never from deep sleep or REM. If none comes, it starts at the
window end. `wakeRise = smootherstep((t - start) / rise)`, 0 to 1.

## Night results (`results.ts`)

| Result | Definition |
| --- | --- |
| Time in bed | first epoch start to last epoch end |
| Sleep onset | first epoch of the first run of 3 sleep epochs (persistent sleep) |
| Onset latency | onset minus the first epoch start |
| Time asleep | sleep epochs from onset to the last sleep epoch |
| Stage times, shares | per stage; shares are of time asleep; unstaged time is reported as "no usable signal" |
| WASO, wake count | wake time between onset and the last sleep epoch; wake bouts there of at least 2 epochs (1 minute) |
| Efficiency | time asleep / staged time in bed (stretches without signal do not count against it) |
| Stillness % | still readings / all body readings (null without the body block) |
| Heart rate | average and lowest over sleep epochs, from 30 s epoch means (lowest is a 30 s mean, not one beat); 5 minute trend |
| Below usual % | share of sleep epochs with heart rate below the usual rate: the setting, else the median of the person's earlier nightly averages (at least 3 nights), else this night's pre-sleep wake epochs |
| Positions | runs of the majority position label per epoch, and the share of each label |
| Deep sleep points | one per whole minute of deep sleep |

### Sleep score

Out of 100, null when less than 50% of time in bed was staged ("not enough usable signal") or
there was under 30 minutes of sleep ("no sleep was detected"):

```
duration    40 × min(1, time asleep / sleep goal)               sleep goal: setting, default 8 h
efficiency  20 × clamp((efficiency - 0.65) / (0.95 - 0.65))
deep        15 × min(1, deep share of sleep / 0.20)
rem         15 × min(1, REM share of sleep / 0.22)
continuity  10 × max(0, 1 - wake count / 5)
score = round(sum)
```

The 20% deep and 22% REM targets are adult textbook shares (recalled, not checked against a
source); deep sleep falls with age, so an older adult loses deep points for a normal night. The
weights are a design choice, not a validated index. The parts are shown under the score.

## Frontier readings (shown in the app as "Night signals"; `frontier.label = 'night_signals'` in the data)

- **Lucid-dream windows** (detection only, no sound): late-night REM (>= 3 h after onset) in a
  REM run of >= 2 epochs with eye-movement density >= 20% of frames. Rationale: lucid dreams are
  reported mostly in late, phasic REM. Live flag behind the `lucidCue` setting (default off);
  always computed in the results.
- **Hypnagogic onset**: the first epoch whose alpha falls below theta after a waking epoch with
  alpha over theta, to the first light epoch; theta bursts counted in between.
- **Sleep cycles**: each REM period (periods closer than 15 minutes merge) ends an NREM-REM cycle.
- **Slow-wave activity by hour** and its slope (dB per hour): the homeostatic decline of slow waves
  across the night.
- **Spindle-like activity**: mean spindle fraction over light sleep.

## Storage

- `sleepNights` store (local database version 2; the upgrade only adds missing stores).
  `SleepNight` holds per-epoch features, the online stages, the final hypnogram with evidence,
  results, live events (asleep, awake, wake rise, lucid cue), the settings and the parameter table.
  An 8 hour night is under 3 MB as JSON (tested).
- **Raw**: the controller records the raw stream as it does for every session. With "keep raw" off
  (default), the adapter deletes the recording at the end of the night unless another session still
  refers to it, and clears the session's `recordingId`.
- `restageNight(n)` re-stages a stored night with the current method.
- Export: CSV (one row per epoch) and JSON, from the results screen.

## Settings (`settings.sleep`, `SleepSettings` in `storage/types.ts`)

`smartFade` (on), `fadeMin` (15), `smartWake` (off), `wakeAt` ('07:00'), `wakeWindowMin` (30),
`riseMin` (10), `keepRaw` (off), `soundscape` ('rain'), `targetHours` (8), `usualHrBpm` (null =
automatic), `showFrontier` (on), `lucidCue` (off). Older saved settings get the defaults;
a partial block is filled in. The night's settings are stored with the night.

## Verified, and not

Verified by tests (`pnpm --dir app exec vitest run src/sleep`) on synthetic nights built from
planted stage sequences (`test/synthetic.ts`: spectra with a 1/f background plus stage bumps,
artifact flags, muscle level, heart rate, stillness and position per stage):

- Textbook signatures: final hypnogram >= 97% correct (measured 100%), online >= 93%.
- Level invariance: +10 dB and -10 dB give identical hypnograms.
- Blurred signatures (stage contrast reduced by 60%, epoch drift, more noise): >= 65% (measured
  about 76%); deep is lost first (reads as light), and confidence drops. Honest reading: the method
  is only as good as the stage contrast in the real signal, which is unknown.
- Each rule (REM gate, islands, arousal kept, REM continuity), onset and wake detection, the
  movement fast path, the smart wake-up (light-sleep start, window-end start, smoothness), the
  results against the planted night, the score formula, nulls with reasons (no EEG, no body block,
  no heart, gaps), determinism (same frames, same JSON; restaging gives the same result), storage
  and settings, the adapter (raw kept or dropped) and the controller wiring.

Not verified:

- **No real night.** Whether a Muse shows these contrasts overnight (forehead slow waves, ear-site
  spindles, eye-movement flags in REM, muscle lowest in REM) is untested. A dry headband may also
  slip; the fit notice early in the night (Muse does one) is not built here.
- Agreement with polysomnography: unknown. Published consumer-EEG headbands reach roughly 60-80%
  epoch agreement with PSG (recalled, not checked); expect no better before tuning.
- Frontier readings have no ground truth at all.
- Memory over a full night in a real browser: the adapter holds only epoch features, but the
  controller's raw recorder holds the whole link's raw stream in memory and re-saves it every
  2 minutes (see below).

## Known gaps, for the lead

1. The raw recorder (`LinkRecorder`) keeps the whole connection's raw stream in memory and the
   controller autosaves all of it every 2 minutes. Overnight that is about 100 MB of EEG and slow
   saves. With "keep raw" off the sleep night does not need it: a controller option to not record
   (or to record only notes) for a sleep session would fix both. Also, a later session on the same
   connection saves the recording again, night included.
2. The controller's finished-session context still holds the old `recordingId` after the adapter
   clears it; a journal saved afterwards writes it back (a dangling id; replay then says the
   recording is missing).
3. Sound: smart fade and the wake rise are emitted, not yet played (wire `setSleepSoundSink` to C).
4. Replaying a recorded night through the Sleep screen is not built (`analyseFrames` does it in
   code).
5. Muse S Athena optics (package F) and the brain-heart coupling flag are not used.
