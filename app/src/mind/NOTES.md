# Mind index and calibration minute (`app/src/mind`)

Headset features package B (`docs/spec/headset-features.md`). Pure functions (`core.ts`) and one
stateful, deterministic tracker (`MindSession`, `session.ts`) fed the engine's frames in order.
Nothing here reads a clock or a random source; the same frames always give the same output.

## Calibration minute

- At the start of a session, for `settings.calibration.lengthS` seconds (default 60, 30 to 120),
  when the session type's switch is on (`settings.calibration.byType`; default on for free, mind,
  heart, body and breath sessions, off for programs, timer and sleep). Programs keep their own
  baseline blocks; with calibration on for programs it runs during the program's first minute.
- It records the per-second median and robust scale (1.4826 x MAD) of: the mind index's raw value,
  alpha, theta and beta above background (temporal pair), the muscle level, heart rate, breathing
  rate and movement (the last three from heart frames; movement from package A's `body` block).
- Validity: at least `calMinValidFraction` (0.5) of the planned seconds must carry a value. If not,
  it runs on one second at a time up to `calMaxExtendS` (60 s) more, then gives up (`failed`).
- Comparison with Discovery: each measure is compared with the person's stored profile baseline
  (`UserProfile.baselines['<field>|<eyes>']`, eyes from `settings.calibration.eyes`, falling back
  to `any` then the other condition): `diffSd = (today median - profile mean) / profile SD`. A
  difference of at least `settings.calibration.differenceSd` (default 1.5) is said in plain words.
  Today's level is always the one used.
- The baseline the index uses: today's (`done`), else the profile's (approximation below), else none
  (the index stays null with reason `not_available`). Calibration off: the profile's, else none.

## Mind index (calm, neutral, active)

Per slow frame, temporal pair, band power above the fitted background (dB):

    x = alpha - 0.5 * beta - 0.5 * max(0, muscle)

Null unless the temporal spectrum is valid, both bands are measured, a temporal channel is usable
and the temporal clean fraction is at least 0.6. Per second: the mean of the valid frames (at least
2 of the 4), else null with the commonest reason. Smoothed with one declared time constant
(`indexTauS`, 3 s; a null resets it). Index `z = (smoothed - baseline median) / baseline scale`;
positive is calmer. `calm01 = clamp(0.5 + z / 4)` is the 0..1 form for the sound.

Zones: calm when `z >= calmThresholdZ` (setting, default 0.5), active when `z <= -calmThresholdZ`,
neutral between. Hysteresis: stay calm while `z >= max(0, threshold - 0.3)` (mirror for active).
A changed zone must hold 2 s (`zoneDwellS`). Null seconds have no zone and count as unmeasured.

- **Recovery**: entering calm within 60 s (`recoveryWindowS`) of the last active second. One per
  active episode. A null stretch over 5 s (`gapResetS`) forgets the last active second.
- **Reward**: after `rewardAfterS` (setting, default 5, 2 to 30) whole seconds of calm, then every
  `rewardRepeatS` (setting, default 10; 0 = once per calm stretch). Events come out of
  `drainEvents()` and `SessionController.subscribeMind` for the sound layer (package C).

All provisional numbers are in `params.ts` (`MIND_PARAMS`) and copied into every `MindConfig`.

## Profile fallback (approximation)

`median = mean(alpha) - 0.5 mean(beta) - 0.5 max(0, mean(muscle))`,
`scale = sqrt(sd_a^2 + 0.25 sd_b^2 + 0.25 sd_m^2)`, ignoring covariance. The profile SDs are of
4-per-second frame values, not of smoothed per-second values, so the scale is likely too wide and
zones harder to reach than with today's calibration. Needs real data.

## Wiring

- `SessionController.beginSession` builds the `MindConfig` once (settings + profile baselines) and
  stores it in `SessionSpec.mind`; the spec is written into the recording, so a replay uses the
  same config whatever the settings are then. Old recordings without it replay with the defaults.
- The live screen shows the countdown and then the zone (`ui/components/MindStatus.tsx`).
- Contact loss notice: `ui/state/fit.ts` `stepContactWatch` (a sensor unusable for
  `settings.fitCheck.contactLossS`, default 10 s). The soft dip of the soundscape comes from
  package C: a null mind index fades its layer out, which is what happens while contact is lost.

- The engine is told the calibration window: when calibration finishes (done or failed, not off) the
  controller calls `markCalibration(t0, t1)` (body stillness and heart rate zones) and
  `markHeartBaseline(t0, t1)` (heart measures and the optics baseline). Both calls are written into
  the recording as `{ type: 'engine', call }` notes, so a replay makes them at the same place.
- Sound: `ui/session/feedback.ts` turns `calm01` and the zone (plus body, heart, breath, focus and
  sleep) into `FeedbackInputs` about once a second; mind rewards and recoveries play as calm events.

## Verified and not

- Verified: unit tests on synthetic slow and heart frames (`mind.test.ts`): calibration length and
  extension, fallback, comparison flags, hysteresis, dwell, rewards, recoveries, null handling,
  determinism; controller wiring (`ui/test/mindwire.test.tsx`), including that the config travels
  in the recording and replays identically.
- Not verified: nothing has run on a real headset. The weights (0.5, 0.5), thresholds, dwell,
  smoothing and the fit-check muscle limit (8 dB) are guesses to be tuned on real Muse sessions.
  Whether alpha minus beta tracks what people call "calm" on a four-electrode band is itself an
  open question (evidence grade: low; Muse does not publish its formula).

## Assumed fields from package A

`heartExtras.ts` documents the shapes read before A merges: `ppg_quality`, `body.{movement,
stillness, still, recoveries}`, `breath_harmony`, `breath_bpm_fused`. The lead aligns them there.
