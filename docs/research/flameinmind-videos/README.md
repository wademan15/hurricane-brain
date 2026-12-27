# FlameInMind videos: the cascade rule, the readings and a chance check

27 December 2026. Every video on Patrick Botte's channel (79), plus the owner's picks and the videos
and slides on flameinmind.com/outervision. Published material only. Children are not named and no
screenshot is kept. Times are H:MM:SS or MM:SS in the YouTube video with that id.

**Use:** these readings check our method. They come from pictures, not recordings, so they must not
set any threshold.

Files: `videos.csv` (every video, what it holds, what could not be read), `display-readings.csv`
(peaks read off the displays), `slide-readings.csv` (peaks from 40 published slides).

## Short answer

- Our starting point matches FlameInMind's: begin at the person's own alpha peak and step by 1.618 or 2.
- FlameInMind does not detect a cascade. It draws the lines and a person judges by eye.
- What Patrick calls "both at once" is usually one gamma peak where the two ladders nearly meet.
- On his 40 published screens, peaks sit on the golden and octave lines about as often as chance.
- No video shows golden and octave together in a way that can be verified.

## The rule as Patrick describes it

| Question | Answer | Where |
| --- | --- | --- |
| Which peaks | Start at the alpha peak, multiply by golden or by two, and look for other peaks landing there | FOstY2Fg3DA 4:08-5:01; W4jQqLGJAG4 25:36-26:40; brz3Nfa81ho 15:32-15:57 (French) |
| What the lines are | Relative to alpha; golden blue, octave pink | HDLDHkPzW1g 14:09-14:33 |
| When | Only once alpha is stable | ZrNxhV9-CfU 10:00 |
| How many peaks | No minimum in any video. The help pages say 3 to 5 in series. In practice one peak has been enough | FOstY2Fg3DA 6:12-7:00 |
| Tolerance | Never stated. By eye he accepts about 1.5 to 2 Hz near 50 Hz (3 to 4 %) and about 0.5 Hz lower down (our estimate) | the displays below |
| Window | Never stated. Peaks sit on a 0.5 Hz grid, so about 2 seconds, and the frame counter advances 4 times a second (our inference) | HDLDHkPzW1g; Z3L3aOiyt5g 0:25-0:42 |
| Shape option | A smoothed outline of the spectrum that picks out the biggest peaks | bZG1bwp8Cnw 27:57-28:28 |
| Chance test | None described | |

The method changed over time. In 2018 it compared any pair of peaks (5AhpVpXKcDQ 1:14:26-1:17:20).
Later versions step from alpha. A separate gamma mode steps from the biggest beta or gamma peak
(outervision slides).

## "Both at once"

Said at FOstY2Fg3DA 6:12, W4jQqLGJAG4 27:51, bZG1bwp8Cnw 27:19 and 30:06, HDLDHkPzW1g 1:06:31, 1:09:34
and 1:14:36, DtcBYzpHQm4 8:51, brz3Nfa81ho 1:00:14, GonBODn_YjI 22:38 and 24:19, and by Dan Winter at
5-LOXDZ0UgU 29:56.

Golden cubed is 4.236 and two octaves is 4, so the third golden line and the second octave line are
only 6 % apart. One peak between them gets counted for both. The outervision slides explain it this
way themselves, and say twice that more recordings are needed.

## Chance check on 40 published slides

Slides 5 to 44 of the outervision deck, four recordings of three children. The drawn traces were
measured from the pixels. The alpha peak marked on the screen was recovered within 0.5 Hz in 36 of 40.
Chance is the same count with alpha replaced by random values from 7 to 13 Hz, 3,000 draws.

| Lines checked, within 0.5 Hz | Peaks found | Expected by chance | p |
| --- | --- | --- | --- |
| Golden, first three | 47 of 120 | 46.5 | 0.51 |
| Octave, first two | 48 of 80 | 45.6 | 0.33 |
| Meeting pair (4 and 4.236 times alpha) | 43 of 80 | 38.8 | 0.18 |

Within 1 Hz: golden 88 of 120 against 79.1 (p 0.046), octave 60 of 80 against 60.6 (p 0.64), meeting
pair 60 of 80 against 57.0 (p 0.25). One result of six near 0.05 is not evidence.

A 2 second spectrum shows about 17 local peaks between 4 and 50 Hz, so some peak is close to almost
any line. All three golden lines had a peak in 1 frame of 40 (slide 15, which also had both octave
lines); chance expects about 2. Both octave lines had one in 15 of 40, about what chance gives.

Limits: 0.5 Hz steps, frames that are not independent, and frames Patrick chose. This shows that the
published screens do not demonstrate a cascade. It does not show that cascades never happen.

## Fixed lines that are probably electronics

- 50.0 Hz stands out in two of the four slide recordings. It is European mains and sits in the region
  the videos highlight.
- Narrow lines near 33.4, 66.6 and 100 Hz recur in different people's averages (HDLDHkPzW1g 1:18:35).
- A room with no brain in it shows an even comb about 6.25 Hz apart, including 18.7, 31.2, 43.7 and
  50 Hz (7bpkMR0CXU8 0:50). Children with alpha at 9 and at 11 both show a narrow peak at 30.5 to
  31 Hz (HDLDHkPzW1g 1:19:50, GonBODn_YjI 22:52), so it does not follow alpha. A shared electrical
  cause is possible but not shown.
- Patrick notes that the 53 Hz peak appears even when the ratios do not fit (HDLDHkPzW1g 1:19:19), and
  finds the same peaks in trees and rooms (lYek5Dv5Rwk 8:00-13:20).
- Jaw and face muscle also raise beta and gamma. The slides discuss this for the mask.

## What it means for our cascade

1. Keep the alpha anchor, confirmed peaks and the chance level. The missing chance test is the main
   difference between the two methods.
2. Ours steps from peak to peak, so an octave at 4 times alpha needs a real peak at 2 times alpha.
   FlameInMind measures every line from alpha. Ours will fire less often.
3. One peak between 4 and 4.236 times alpha must never count as both golden and octave.
4. Reject mains and fixed electronic lines before scoring.
5. Do not loosen thresholds to match these videos.
