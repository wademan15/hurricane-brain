# Headset features: match the Muse app, then go past it

Owner's ask (2026-11-28): the Polar H10 is set aside for now. Work strictly with the headset (Muse 2, Muse S, Muse S Athena: EEG, the headset's pulse sensor, the movement sensor, Athena's optics). The app must do everything the official Muse app does with the headset, and more, including every audio feedback option.

The Muse app's feature list, read from its App Store page and Muse's own guides on 2026-11-28, is in the appendix. This document says what we build, who builds it, and how the parts connect.

All repo rules in `CLAUDE.md` hold. In particular: measured or null; sound is gentle (no beeps, no chimes, no sudden changes); entrainment only as the optional, gated Reinforce feature (signal engine spec section 16); no medical claims; deterministic; data stays on the device; provisional numbers go in a parameter table, not scattered through code. Every user-preference choice is a setting with a sensible default. The owner said (2026-11-28): don't ask, build everything, refine after; lean forward and frontier. So screens are built too, in the existing theme system, and refined later. Frontier ideas are welcome when labelled "Frontier" in the UI and docs.

Split with the parallel thread "Research competitors and close feature gaps" (branch `claude/project-thread-705g06`): that thread owns vagal measures, resonance assessment and the paced-breath trainer logic, coherence, readiness, trends, streaks, goals, milestones (`app/src/progress`), programs and courses, kid gamification. This work owns everything in the packages below. Its breath pacer calls our breath-guide sound API.

## Packages

Each package lives in its own files. Shared files (`app/src/engine/frames.ts`, `app/src/storage/types.ts`, `app/src/ui/session/controller.ts`) get small, additive edits only; integration is done last by the lead.

### A. Headset heart, breath and body (Rust: `crates/hb-heart`, `crates/hb-wasm`; types appended to `frames.ts`)

1. **Pulse sensor motion rejection.** The headset pulse is ruined by head movement. Feed the movement sensor into the heart engine (`push_motion` already reaches `hb-wasm`; pass it on). Mark PPG stretches with motion above a threshold (accelerometer magnitude change and gyro rate, parameters in the heart parameter table) as unusable: no pulse peaks found there, beats spanning them are not contiguous, and HRV windows count them as missing. Also gate PPG while the EEG engine flags motion.
2. **Pulse quality out.** Add `ppg_quality` (0..1, best channel) and `ppg_channel` to the heart frame, so the fit check can show whether the pulse is readable.
3. **Brain-heart coupling artifact flag.** `set_suspect_artifact` is never called. Decide from data available in the engine whether the pulse is leaking into the EEG (for example, EEG power locked to beat times) and wire it, or document precisely why it stays off.
4. **Body stillness.** From the accelerometer and gyro, a per-second movement level and a stillness score 0..1 relative to the session's calibration minute (relaxed and active zones like the Muse Body mode), plus `still` boolean with hysteresis and dwell, and recoveries (active back to still). New `body` block in the heart frame (or a new `BodyFrame` kind; choose and document).
5. **Breath from movement.** The head rises and falls slightly with breathing. Estimate breathing rate and phase from the accelerometer (band 0.1 to 0.5 Hz, only while still), with a quality value. Fuse with the existing heart-rhythm breath estimate: report both and a combined value with its source. Breath harmony for the guided breath mode: how closely measured breath follows the pacer, 0..1, with Muse-style bands low under 0.5, medium 0.5 to 0.9, high 0.9 and up.
6. **Head position.** Pitch and roll from the gravity vector; a coarse position label for sleep (upright, back, left side, right side, front) with dwell. Valid only when still.
7. Tests on synthetic signals: a planted pulse with motion bursts, a planted breathing sway, still and moving stretches, each position. Deterministic.

### B. Mind feedback, session calibration, sturdier fit (`app/src/training`, `app/src/ui/state/fit.ts`, `app/src/ui/components/FitCoach.tsx`, `app/src/ui/copy.ts`, engine quality params if needed)

1. **Calibration minute at the start of every session** (Muse does one minute, mind wandering). Default 60 s, setting 30 to 120 s, can be turned off per session type. It records the session's own baseline of the measures each feedback mode uses (alpha and theta above background, the mind index below, heart rate, movement level, breath) and compares it with the stored profile baseline from Discovery. If today's baseline differs a lot from the profile (setting for how much), say so in plain words and use today's.
2. **Mind index: calm, neutral, active.** A per-second index relative to the calibration minute, from measured band powers above background (alpha up and beta/muscle down is calm; choose and document the formula, keep it in the parameter table) with hysteresis into three zones, time in each zone, recoveries (active back to calm), and reward events for sustained calm (Muse gives birds after 5 s; our default and range are settings). Null when the EEG is not usable. This is beside the existing rhythm tracking, not a replacement.
3. **Fit check, sturdier.** Muscle level (the `emg_db` the engine already computes) becomes part of "good" with its own limit. Show the pulse sensor's quality when a pulse stream exists. Add a setting to require the fit check (default: required for adults off, i.e. skippable as today, but required option exists; child preset suggests it). Re-check contact during a session: if a sensor drops for more than a set time, give a gentle spoken-style text notice and, if sound is on, a soft dip of the soundscape, never a beep. Low battery notice before long sessions (battery is decoded already).
4. Tests for all of it.

### C. Sound feedback options (`app/src/audio`)

Everything procedural (synthesised in the worklet, no sample files), gentle, low register, slow changes, and a setting for each choice.

1. **Soundscapes:** rain, wind, ocean waves, stream, campfire, night crickets, forest (soft, distant), crystal cavern (water drops), warm drone, singing-bowl-like sustained tone (no strike transients), and silence. Each has a calm and an active rendering that it moves between continuously.
2. **Feedback modes**, each driving the chosen soundscape:
   - Mind: the soundscape gets fuller and louder as the mind index goes active, softer and quieter as it goes calm (Muse's approach). Option to invert (reward by richness instead).
   - Heart: crickets or a soft pulse follow measured beats; the soundscape slows and softens as heart rate drops below the calibration level.
   - Body: water drops thicken with movement and thin out with stillness.
   - Breath: guided pacer (box 4-4-4-4, balanced 4-4, 4-7-8, resonance about 6 per minute, custom) with a soft swell, plus a harmony layer that warms as measured breath follows the pacer.
   - Combined: mind plus body plus heart at once, each on its own layer.
   - Existing rhythm sonification (tones, blooms) stays and can be mixed with any of the above.
3. **Rewards:** birds (soft, distant, low-level, slow onset; never a sharp chirp), or a warm swell, or a soft bowl hum, or none. Fired only by reward events from B and A. Recovery sound option (a gentle settle) on recoveries.
4. **Output modes:** full feedback, rewards only ("just birds"), tracking only (silent recording), rhythm tones only.
5. **Mix:** per-layer volumes (soundscape, feedback, rewards, rhythm tones, heartbeat, breath guide), master volume, fade-in and fade-out length at session start and end.
6. **Sleep sound behaviour** (used by D): smart fade (soundscape fades out over minutes when sleep onset is detected, comes back softly if the person wakes), and a gentle wake-up rise over a window.
7. Input API: the engine exposes `setFeedback(inputs)` taking the mind index, zone, body stillness, heart rate relative to calibration, breath harmony, pacer phase and reward events, each nullable. A null input means that layer fades out. Tests with the offline renderer: no sample above the ceiling, every change smoother than the declared fade, silence on null, determinism.

### D. Sleep (`app/src/sleep`, new module)

1. **Sleep session**: overnight recording with low storage use (keep per-30 s epoch features plus the raw stream only if the user turns that on).
2. **Sleep staging per 30 s epoch**: wake, light, deep, REM, from forehead and ear EEG band powers (delta, theta, alpha, sigma for spindles, beta), eye-movement artifacts (REM), muscle level, movement and heart rate. A documented, rule-based method first, with confidence per epoch; labelled as an estimate, not a medical sleep test.
3. **Sleep onset and wake detection** for smart fade, and a **smart wake-up**: within a window the person sets, start the gentle wake rise when light sleep is detected, or at the end of the window.
4. **Results data**: time asleep, time in each stage, sleep onset latency, wake count, stillness %, heart rate trend (average, lowest, below-usual %), head position over the night, deep sleep points, and a sleep score out of 100 with its formula written down.
5. Tests on synthetic nights.

### E. Session results (`app/src/results`, new module; storage records)

1. Post-session results for each mode: % calm, neutral, active; recoveries; rewards; heart rate high, low, average and the person's historical high and low; % still; breath harmony bands; alignment results already produced.
2. Reflection after each session: how refreshed (calm, neutral, stressed slider) beside the existing journal and mood.
3. Expose per-session totals (minutes, recoveries, rewards, % calm, % still, harmony) in a stable record so the other thread's progress module (streaks, goals, milestones) can read them. Do not build streaks or goals here.
4. Results screen after each session for the new modes, built in the existing theme system.
5. Tests.

### F. Athena optics (`crates/hb-heart` new module or `app/src/device` processing)

1. **Prefrontal oxygenation (fNIRS)**: relative oxygenated and deoxygenated haemoglobin change from the Athena near-infrared and red channels (modified Beer-Lambert law, relative units, baseline = calibration minute), per side, motion-gated. A "mental strength" focus mode like Muse's: score from rising oxygenation during effort, with recoveries.
2. **Blood oxygen estimate** from red and infrared where the hardware gives both (Muse 2 has infrared and red; Athena has more): ratio-of-ratios estimate, labelled as an uncalibrated estimate.
3. Tests on synthetic optical signals.

## Beyond the Muse app (already built or in this round)

Personal alpha frequency, octave and golden-ratio cascades with chance levels, rhythm tones and blooms, brain-heart coupling, Discovery profiling, programs, anchors, kid mode, raw export and live streaming, all data on device, every threshold a setting.

## Appendix: the Muse app's headset features (read 2026-11-28)

Sources: App Store listing (version 56.2), choosemuse.com "New biofeedback soundscapes", "Muse 2 starter guide", "Muse S starter guide".

- Sensor signal check before every session; fit tips; wipe sensors when the signal is poor.
- One-minute calibration before every session (mind wandering); Body mode uses it for relaxed and active zones.
- Mind (EEG): soundscape louder when active, quieter when calm; birds after 5 s of calm; recoveries; time in calm, neutral, active.
- Heart (pulse sensor): Night Crickets follow heart rate; birds for new or sustained low rate; recoveries; high, low, average and historical high and low.
- Body (movement): Crystal Cavern drops intensify with movement; birds for sustained stillness; % still.
- Breath: box and balanced breathing with musical tones; harmony bands under 50%, 50 to 90%, 90% and up.
- Timer mode with no feedback; reflection slider and journal after sessions.
- Soundscapes include Campfire, Night Crickets, Fresh Air, Crystal Cavern, Rainforest; birds and recovery stars are rewards; volume balance; "Tracking only" and "Just birds" modes; external audio layering.
- Sleep (Muse S): sleep assist smart fade, digital sleeping pills, sleep journeys, sleep soundscapes, tracking only; results with sleep stages, heart rate trend, position, sleep score out of 100, deep sleep points, stillness %, below-usual heart rate %, time asleep; fit notice early in the night; smart wake-up.
- Stats: Calm Score %, Stillness %, Breath harmony %, total minutes, recoveries, birds, points, weekly goals, streaks, milestones, awards, practice plan.
- Health: alpha peak and brain recharge scores with trends; brain age estimate.
- Athena: fNIRS prefrontal oxygenation "strength sessions" with a score out of 100, boosts and recoveries.
