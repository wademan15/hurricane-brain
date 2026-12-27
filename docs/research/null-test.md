# What the app must not see

27 December 2026. The app is shown things that are not a person holding a state, and everything that lights up is counted. The tool is `app/e2e/null-study.test.ts`: recordings go through the same engine the app uses, then through the same `TargetTracker` that decides when a state is held and its sound plays.

    cargo build --release -p hb-replay
    cd app && NULL_STUDY=1 NULL_REC=<folder of recordings> NULL_OUT=<folder> npx vitest run e2e/null-study.test.ts

Inputs: 8 runs of 1/f noise beside an unrelated simulated pulse; 13 people at rest from a public Muse 2 set (HEROIC, Zenodo 11493897, CC BY 4.0, not kept in this repository); 13 pairs of strangers, the left side of one person joined to the right side of another.

Percent of measured time each state was held:

| State | Noise, before | Noise, after | People at rest, after | Strangers, after |
|---|---|---|---|---|
| Theta | 0.6 | 0.6 | 8.3 | |
| Alpha | 0.7 | 0.7 | 43.7 | |
| Beta | 0 | 0 | 0.9 | |
| Octave, golden ratio, both | 0 | 0 | 0 | 0 |
| Quiet forehead (was In the flow) | 0 | 0 | 0.3 (was 10.8) | 10.6 |
| Left and right (was Hemisphere sync) | 22.6 | never measured | 58.3 | 15.9 |
| Brain-heart link | 42.7 | 1.4 | no pulse in the set | |

The "before" run used 4 of the people and 8 stranger pairs, so only its noise column is compared here.

## What was wrong

**Brain-heart link** lit when it beat the average chance draw. Noise beats its own average about half the time. It now has to beat 95 in 100 of the chance draws on both phase locking and coherence (`link_p_max`). With a real link planted in the signal the index is lit 85 percent of the time, and 2 percent without one (`crates/hb-heart/tests/link.rs`).

**Left and right** compares the rhythm at the two ears. In noise a chance peak was sometimes accepted at both. Its confirmation is now stricter (`cascade_side_peak_ratio` 3, `cascade_side_smooth_s` 4). Over 10 real recordings the time held stayed the same (42.0 to 43.7 percent eyes closed, 30.0 to 30.6 open) and on noise it went from 1.7 percent of all time to none.

**Quiet forehead** asked for the back of the head to read stronger than the forehead. On all 17 real recordings looked at it does, by 3 to 12 dB on average, whatever the person is doing. It now takes the first minute as the person's own reference and lights only when the forehead is quieter than at any moment of it while the back keeps its share (`cascade_quiet_rest_s`). On 50 recordings of people at rest it was held 2.9 % of the time after that minute, in 4 of them. With the forehead made 3 dB quieter in the same recordings a trial of the rule was past its mark 40 % of the time, at 6 dB 75 %.

**Harmony** could call a 1.5 spacing golden. It now measures the spacing the lock sits at (spec 8.7, item 9).

**The word "sync".** All Muse sensors share one reference, so both ears carry some of the same signal whatever the brain does. Plain phase locking between the ears passed its chance test in almost every real recording, and equally in noise sharing one reference. Counting only locking with a time lag, it was present in 17 to 26 percent of windows, against 8 to 9 percent by chance. So the app says the two sides match, and does not say they are in step.

## The rule taken from it

A state must beat the chance draws, not their average.

## Still weak

- Strangers' two halves still match 16 percent of the time, because many people share an alpha speed.
- Harmony's spacing has only been checked on planted signals. The real recordings here are too short: under 2 % of frames had the clean minute it needs, and none locked.
- Quiet forehead depends on the first minute. In 3 of the 13 stranger pairs the forehead signal came down 1.4 to 4 dB after it and the state was then held for 14, 59 and 65 % of the measured time. The signal did get quieter, but a restless first minute makes that easy.
- A quiet forehead over a long session has not been checked: the recordings run about two minutes.
- No recording here is of anyone training with the app.
