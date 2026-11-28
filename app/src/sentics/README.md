# Sentics (`app/src/sentics`)

Manfred Clynes' sentics as a Cohereah mode: feelings expressed by the shape of a finger press,
answered by sound and light, and (with the headset) woven into personal brain and heart signatures.
Research and evidence grades: `docs/research/sentics.md`.

| File | What it does |
| --- | --- |
| `params.ts` | Every provisional number (rule 9). |
| `forms.ts` | The essentic forms as parametric shapes (vertical pressure, horizontal away/toward), the feelings, their sound colours, and the three cycles: full (Clynes' order), gentle (no anger, hate, desire) and kid ("Weather of feelings"). |
| `capture.ts` | The touchscreen sentograph: pointer samples to an acton. Press depth from real force when the screen has it, else fingertip contact area (most Android phones), else slide-down distance (mouse, touchpad). Auto-detected, can be forced in settings. |
| `shape.ts` | Resampling, fidelity (Clynes' "formal fidelity", 0..1), free-touch recognition, personal forms that blend in after 8 good presses. |
| `cycle.ts` | `SenticCycle`: deterministic phases and seeded irregular cues; scores presses; collects brain and heart windows per phase; `signatureBlocks()` turns them into labelled blocks for `training/signatures.ts` under states `sentic_<feeling>` (stillness is the contrast). |
| `profile.ts` | Settings (`AppSettings.sentic`), `SenticProfile` on `UserProfile.sentic`, `applyCycle` (forms, summaries with before/after check-ins, signature learning). |
| `sound.ts` | `SenticVoice`: a warm just-intonation chord whose level follows measured press depth live, and a soft form-shaped swell as the press invitation. Under 700 Hz, lowpassed, 60 ms minimum edges, both ears identical, no beeps, no entrainment. |
| `info.ts` | `SENTIC_INFO` and `LEARN_SENTICS` (a Learn topic for `#/learn/sentics`): the only place the science and caveats are written (immersion rule). The Sentic screen only links there. |

Rules kept: every visual and sound change follows a measured press or a labelled guide cue
(rule 1); seeded and deterministic (rule 4); gentle sound (rule 5); no entrainment (rule 6);
readings, not diagnoses (rule 7); everything stays on the device (rule 8).

Tests: `npx vitest run src/sentics`.
