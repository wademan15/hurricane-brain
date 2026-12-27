# The engine on real recordings

27 December 2026. No recording is in this repository, only counts from them. None of it is a personal calibration for the owner.

## Recordings

| Set | Headset | Licence | Used | Assumed |
| --- | --- | --- | --- | --- |
| HEROIC, Zenodo 11493897 | Muse 2 | CC BY 4.0 | 61 recordings, 13 people, about 1 min eyes closed and 1 min eyes open | 12-sample packets start at row 0. `sub005` repeats another person's files and is left out |
| EKM-ED, NEMAR nm001700 | Muse S | CC BY 4.0 | 47 people, one film each; a second film of 46 as holdout | Units are undocumented: 0.403 is taken as one ADC count, 0.488 uV |
| Open Athena captures (`openmuse`, `muse-athena-test`) | Muse Athena | MIT; none stated (local use only) | 10 captures, decoded by the app's own decoder; 1 has good contact (33 min) | |
| Sleep onset, NEMAR nm000287 | Muse, model not named | CC BY-NC-SA 4.0 | 29 people, spectra only, to check the headset lines | |
| OpenNeuro ds001787 | BioSemi, not a Muse | CC0 | 24 people meditating: 12 experts, 12 novices | see below |
| OpenNeuro ds003969 | BioSemi, not a Muse | CC0 | 98 people, meditating and thinking, eyes closed: 67 meditators, 31 controls | see below |

The BioSemi recordings are reduced to a Muse's places: AF7, AF8, the mean of TP7 and P9 for TP9, of TP8 and P10 for TP10, all against Fpz. That is near a Muse, not a Muse.

## Alpha is read truthfully

Muse 2, engine against an independent spectrum: correlation 0.85. Alpha over the background is 3.1 dB with eyes closed and 0.6 dB with eyes open (medians). It rises with eyes closed in 47 of 60 recordings and 11 of 13 people.

## The headset's own lines

All Muse models carry very narrow electronic lines at the same frequencies whoever wears them: multiples of 8/3 Hz (21.33, 24, 32, 34.67, 42.67, 45.33), 33.33 and 40 Hz. 21.33 Hz is in 46 of 61 Muse 2 recordings, 33.33 Hz in 45 of 47 Muse S people, and the sleep set, which was not used to find them, has 21.34, 24, 32, 40 and 42.66. They are at most 0.06 Hz wide. A brain rhythm is many times wider.

The engine confirmed them as beta and gamma rhythms. 21.33 and 42.67 also make a false octave. They now go through notches 0.2 Hz wide (`device_lines_hz`, `device_line_width_hz`).

Share of readings in which the app's gate for the band was open, before and after:

| | alpha | beta | gamma |
| --- | --- | --- | --- |
| Muse 2, 61 recordings | 45.8 to 46.3 % | 13.0 to 8.0 % | 10.3 to 0.1 % |
| Muse S, 47 films | 20.3 to 20.0 % | 9.0 to 10.4 % | 5.9 to 0.3 % |
| Muse S, 46 other films, not used to build the fix (same people) | 19.8 to 19.5 % | 9.8 to 11.4 % | 12.2 to 0.2 % |
| Athena, 1 recording | 20.9 to 21.1 % | 87.5 to 14.9 % | 85.7 to 9.3 % |

## Golden and octave

**The calculation is right, and strict.** Three rhythms 0.6 Hz wide were planted in 12 people's real Muse S recordings, at golden, octave or unrelated ratios. Share of readings with three or more members in series:

| Height of each rhythm over the background | golden found | unrelated ladder called golden | octave found |
| --- | --- | --- | --- |
| 4 dB | 0 % | 0 % | 0 % |
| 7 dB | 0.4 % | 0 % | 0 % |
| 10 dB | 30 % | 0 % | 14 % |
| 13 dB | 70 % | 0 % | 53 % |

As a trial, with a 16 s window instead of 8 s, 7 dB ladders are found 9 % of the time, with 32 s 20 %, and unrelated ones still never. The 47 resting Muse S people still show none at 16 s.

**Without confirmation, golden is everywhere, including in noise.** Taking every local maximum of one 4 s spectrum, with 5 % tolerance, a golden series of three or more is in 97 % of windows of computer-made noise with no rhythm in it, 93 % of Muse 2 windows and 95 % of experienced meditators' windows. Ratios of 1.5 and 1.8 score the same.

**At every threshold in between, golden is at chance.** Peaks from 30 s averages, 3 % tolerance. Chance swaps each peak for another person's peak of the same band. Share of windows with three or more in series, real / chance:

| Peak height at least | golden, meditators meditating | golden, controls thinking | octave, meditators meditating | octave, controls thinking |
| --- | --- | --- | --- | --- |
| 1 dB | 15.4 / 12.8 % | 14.3 / 13.6 % | 22.1 / 11.0 % | 24.6 / 13.1 % |
| 2 dB | 0.8 / 1.6 % | 1.0 / 1.9 % | 4.0 / 1.5 % | 4.6 / 2.1 % |
| 3 dB | 0.2 / 0.3 % | 0.0 / 0.4 % | 0.8 / 0.2 % | 0.8 / 0.3 % |

Counting rungs from the alpha peak instead of from peak to peak (FlameInMind's published description) changes nothing: golden rungs are hit 8.0 % of the time against 8.6 % by chance in meditators.

Octaves are about twice chance, in meditators and controls alike. The likely reason is alpha's own harmonic at twice its frequency, which the engine leaves out of octave cascades by design (`exclude_harmonics`).

**In the engine itself** the 220 meditation recordings (the first 15 minutes of each in ds001787) hold a golden cascade of three or more in one recording, for 0.3 % of it, and an octave cascade of three in none. That one is a control's.

They did show a fault: 13 of the 10-minute recordings held the golden or octave state, for up to 27 % of the recording, on a single pair of rhythms while the cascade on screen was empty. The state plays the golden and octave sounds. It now needs three rhythms in series (`state_min_members`).

So the thresholds are not loosened: a looser one would show golden at the rate of chance.

## The second look for golden

Spec 8.8. The 3 dB level was chosen on half of the planted recordings above. It was then fixed and tried on new ones: 12 other people's backgrounds, rhythms 0.3 to 1 Hz wide, other random numbers. Share of readings with golden strength above zero:

| | with the second look |
| --- | --- |
| golden cascade, 7 dB | 19 % (9 % without) |
| golden cascade, 10 dB | 40 % (23 % without) |
| unrelated ladders, 7 and 10 dB | 0 % |
| near misses at 1.55 and 1.7, 7 and 10 dB | 0.07 %, in 3 of 48 |
| computer-made noise, 3.9 hours | 0 % |

On the design half, 7 dB cascades went from 0.8 to 22 %. The backgrounds include poor contact, which hides part of the time in every row.

On every real recording, first and second look together:

| | hours | golden strength above zero | golden state | octave strength above zero |
| --- | --- | --- | --- | --- |
| Muse 2, 61 recordings | 2.3 | never | never | never |
| Muse S, 93 films | 9.9 | never | never | never |
| Athena, 1 recording | 0.5 | never | never | never |
| Meditation studies, 220 recordings | 38.8 | 13 s, in 8 moments of 2 s or less | never | never |

Six of the eight moments are from two controls, one from a novice and one from an experienced meditator. A moment of 2 s cannot open the storm's eye, which takes sustained golden and a strong wind, so on these recordings the eye would stay closed. That is worked out from the inputs; only one recording was drawn.

## Harmony

Spec 8.7, unchanged, on every recording. 27 December 2026. "Times chance" is the lock over its time-shifted copies; the mark needs 4. One figure per separate two-minute stretch, median.

| Row (meditation studies, lab caps, 220 recordings) | hours measured | locked | times chance | over 1.95 (5 % if unrelated) |
| --- | --- | --- | --- | --- |
| golden, alpha on top | 7.7, in 130 recordings | never | 1.06 | 7 % |
| golden, alpha in the middle | 6.5, in 120 | never | 1.20 | 12 % |
| control 1.5 | 6.8, in 123 | 18 s, in 1 recording | 1.15 | 10 % |
| control 1.8 | 6.5, in 120 | 1,002 s, in 7 | 1.52 | 31 % |
| octave, alpha on top | 7.7, in 130 | 4 s, in 1 | 1.08 | 6 % |
| octave above alpha | 6.5, in 120 | 7,543 s, in 37 | 2.43 | 67 % |

- Golden does not stand out from the controls beside it. The rows rise towards 2, which is what alpha's own overtone and its sidebands would do. The lock on the octave above alpha is most likely that overtone. The harmonic test (6.6) needs a confirmed peak there, and marked only 4 % of those seconds.
- The 1.8 control locks by itself in 7 recordings, so a golden lock needs its controls beside it.
- Muse: not measurable. Of 155 recordings, one held a confirmed alpha for a clean minute. The Muse 2 blocks are one minute long and the films are watched with eyes open.
- **The paper's model** (Kramer 2022, PMC10181851), rebuilt from its equations and run for 200 s: golden locked in 8 of 8. A network spaced at 1.5 also locked the golden rows in 4 of 8, and one at 1.8 marked a golden row at some point in 4 of 8. This is the limit stated in 8.7: Harmony cannot tell the golden ratio from 1.5 or 1.8. (Since then Harmony measures the spacing itself: spec 8.7, item 9. This model has not been run again.)
- **Is it too strict?** The paper warns that a measure that needs a constant phase may be. It is, somewhat: with a phase that drifts over about 8 s, Harmony locked in 3 of 6 made-up recordings. A lock taken in 4, 10 or 30 s windows and averaged found all 6, and none of 6 unrelated ones. On 170 real recordings (27 hours) it put golden no higher than the 1.5 control (p 0.18 to 0.33).
- Joint swells in strength are common in every row (golden 75 %, control 1.5 73 %), so they say nothing about golden.

## Beta and alpha's overtone

Muse 2, eyes closed, one reading a second: the beta gate is open in 13 %. A track marked as alpha's harmonic never opened it. In about 30 % of the openings the rise is no longer clear of the background once 1.5 Hz each side of twice alpha is left out (an estimate: the standard error was kept as it was).

## The background slope as a sound control

The 1/f exponent of the slow frame (the depth frame copies the all-sensor one). Muse 2, 61 recordings (closed and open); Muse S, 93 films (eyes open, median 6 minutes); Athena, one recording. Muscle is raw 65 to 95 Hz power, because `emg_db` is taken against the same fitted background and moves the wrong way with it.

| | ears | forehead | all |
| --- | --- | --- | --- |
| Eyes closed minus open, median | +0.10 | +0.28 | +0.19 |
| Steeper with eyes closed | 8 of 11 people | 11 of 11 | 9 of 11 |
| Wobble in a film, 1 s readings | 0.30 | 0.24 | 0.28 |
| Wobble, 20 s averages | 0.20 | 0.18 | 0.19 |
| Wobble, 60 s averages | 0.14 | 0.14 | 0.13 |
| Change per dB of muscle | -0.05 | -0.09 | -0.06 |
| Share of the wobble that muscle and 1 to 4 Hz power account for | 27 % | 52 % | 30 % |

Not usable for sound as it stands. No averaging time up to a minute brings the wobble under a half of the change from closing the eyes. At the forehead 3 dB of muscle moves the slope as far as closing the eyes does. At the ears muscle matters less, but the wobble is as large as the change. With muscle and slow power taken out afterwards, 60 s averages at the ears wobble by 0.10; that fit used the whole recording, so live it would do worse. Some of the wobble may be real: the films change.

## Theta and gamma in meditators

The engine's theta over the background is higher when the 66 experienced people of ds003969 meditate than when they think (median difference 0.29 dB, up in 46 of 66, p = 0.0007). Controls lean the same way (0.20 dB, 18 of 31, p = 0.09), and the two groups do not differ reliably. Gamma does not differ between meditating and thinking or between groups. A few people hold a gamma peak for 5 to 38 % of the time, controls among them.

## The storm

One Muse 2 recording with clear alpha (HEROIC, eyes closed 16 to 77 s, open 82 to 143 s) was drawn through the storm's own code in software graphics. The storm gathers into a closed spiral with eyes closed (wind 7 m/s at 76 s) and comes apart with eyes open (by 140 s), more slowly than alpha itself. No eye opens, because no golden cascade is there.

## Limits

- Nobody in these sets was trying to make a golden or octave cascade, or trained to. They do not show that nobody can.
- Meditators could not be asked for gamma or theta on command: no open recording of that was found.
- The planted rhythms are independent of each other, and one width was tried.
