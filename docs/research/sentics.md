# Sentics in Cohereah

Full research write-up (evidence grades and sources): https://claude.ai/artifact/FsBKvYuhki2kMhtYHSg9ES

Short version, as of 2026-11-28:

| Claim (Manfred Clynes) | Grade | Basis |
| --- | --- | --- |
| Touch dynamics carry distinguishable feelings | B+ | Heraz and Clynes 2018, JMIR Mental Health 5(3):e10104: 117 people, observers 83.8%, random forest 91.1% (86.4% on unseen people). Gao et al. 2012, ACM TOCHI 19(4): 69 to 77% for 4 states. |
| One shape per feeling across motor channels (equivalence) | B | In-house work, small samples. |
| Shapes innate and identical across cultures | C | Clynes' own cross-cultural reports, not independently replicated. |
| Expressing a form strengthens the feeling | C+ | Consistent with embodied-emotion research; no direct trial. |
| Sentic cycles calm and energise for 3 to 24 h | D | Patent US 3,691,652 and testimony; no controlled trial found. |
| Composer's pulse | C | Repp 1989, Thompson 1989: partial support. |
| EEG/HRV can tell which sentic feeling you are in | Frontier | Learned per person with the existing signature learner and tested on held-out sessions. |

App rule (2026-11-28): none of these labels appear in the immersive app. The science note lives in
`SENTIC_INFO` / `LEARN_SENTICS`, shown only in Learn (`#/learn/sentics`, PR #7).

Code: `app/src/sentics` (see its README) and the screen `app/src/ui/screens/Sentic.tsx` (`#/sentic`).
