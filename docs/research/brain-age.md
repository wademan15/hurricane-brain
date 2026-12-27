# Can a Muse read brain age?

27 December 2026. Yes, loosely: well enough for a range and a trend, not for a precise age. No recording is in this repository, only the model and these numbers. To repeat it: `lab/brain_age/`.

## What was asked

From only the places a Muse touches (TP9, AF7, AF8, TP10 against Fpz), how well can three minutes of eyes-closed rest give the age of a person the model has never seen?

## Recordings

| Set | Licence | Used | Not quite a Muse because |
| --- | --- | --- | --- |
| Dortmund Vital Study, OpenNeuro ds005385 | CC0 | 608 healthy people aged 20 to 70, 3 min eyes closed before and after two hours of tasks; 208 again about 5 years later | gelled lab cap; no Fpz, so the mean of Fp1 and Fp2 stands in |
| Meditation vs thinking, OpenNeuro ds003969 | CC0 | 98 people aged 22 to 74 (one without an age), another lab, country and amplifier | no TP9 or TP10: the means of TP7 and P9, and of TP8 and P10, stand in |
| HEROIC, Zenodo 11493897 | CC BY 4.0 | real Muse 2, 13 people, several one-minute recordings each | it is one, but no ages are given |

The model learned only from the first visits of the Dortmund set. The other two sets were used to test it, never to fit it.

## Results

Typical miss is the mean absolute error, with no correction. Brackets are 95% bootstrap intervals.

| Test | People | Typical miss | Guessing the average age | Better by | r |
| --- | --- | --- | --- | --- | --- |
| Same lab, unseen people | 592 | 9.4 y | 12.7 y | 3.3 y [2.7, 3.9] | 0.61 |
| Same, from one minute | 592 | 9.6 y | 12.7 y | 3.1 y [2.4, 3.7] | 0.58 |
| Same, loose contact added by computer | 592 | 10.4 y | 12.7 y | 2.3 y [1.9, 2.8] | 0.52 |
| Another lab, thinking | 94 | 10.1 y | 11.9 y | 1.8 y [0.3, 3.5] | 0.46 |
| Another lab, meditating | 89 | 9.8 y | 12.1 y | 2.4 y [0.8, 4.0] | 0.58 |
| Check: ages shuffled between people | 592 | 12.9 y | 12.8 y | none | 0.04 |

All of one person's recordings were always on the same side of the split.

**It leans to the middle.** People in their twenties (mean 25) read 36, people in their sixties (mean 65) read 52. So the app never says "older" or "younger than you": the lean alone would tell every young person they are old.

**Steadiness** (standard deviation of one reading about the person's own average): 4.3 years two hours apart in the lab, 5.3 from one minute. On real Muse 2 headsets, from one minute, 6.6 years (36 readings of 11 people). About 5 years later the same people read 1.9 years older (standard error 0.3); 66% went up.

**The range shown** is where the middle 80% of unseen people with that reading fell, with loose contact added. In the other lab it held 81% and 83% of true ages. At a reading of 45 it is 28 to 61.

## What changed along the way

A first model, trained on the clean lab recordings alone, scored better in the lab (8.8 to 9.0 y) and was the wrong choice: on real Muse 2 recordings one person read from 14 to 43 across sessions (8.5 to 9.8 y standard deviation). Training also on copies with looser contact cost about half a year in the lab and brought the Muse down to 6.6 y. That choice was made on steadiness, before the second lab was opened. Leaving out all of the headset's electronic lines came after.

## Against published work

- [Muse S meditation recordings](https://pmc.ncbi.nlm.nih.gov/articles/PMC12272215/), 4,191 people, by a team including the headset's maker: 9.3 y, against 12.1 y for guessing, and 3.5 to 6 years of wobble between recordings. Those recordings are not public. It is the best sign that a real Muse carries this signal, and that about 9 years is close to what it can give.
- [EPOC X, 14 sensors](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC11077564/): 11.1 y raw. The 3.7 y often quoted follows a correction that is given the person's real age, so it is not a measure of accuracy. We do not use one.

## Not shown

- **Accuracy on a Muse.** No public Muse recording with ages was found. Steadiness on a real Muse 2 is measured; the size of the miss is not. Muse S and Athena were not tested at all.
- Anyone under 20 or over about 74, or with a condition the Dortmund study excluded.
- That a high or low reading means anything for a person's health.

What would settle it: about 100 people of known age wearing a Muse for three minutes. The maker's own data would do.
