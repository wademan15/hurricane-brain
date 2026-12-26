# The team

Sixteen specialist roles. Each is a standing agent with its own brief in [`.claude/agents/`](../../.claude/agents), so the same expert picks up its area every time. The plan listed nine, all engineering and science. The training methods researcher was added at the owner's request. On 1 December 2026 the six product roles were added (product, UX, visual and motion, sound, brand and marketing, QA), because nobody owned how the app looks, feels, sounds and sells.

## Product, design and market
| Role | Owns |
| --- | --- |
| [Product designer](../../.claude/agents/product-designer.md) | What the product and each screen is for, the first minute and first week, feature ranking, the competitive read |
| [UX designer](../../.claude/agents/ux-designer.md) | Flows, navigation, hierarchy, control wording, every state, Info mode, the density control, accessibility |
| [Visual and motion designer](../../.claude/agents/visual-motion-designer.md) | Type, colour, spacing, depth, data rendering, motion bound to measurements, scoring against the design bar |
| [Sound designer](../../.claude/agents/sound-designer.md) | How it sounds as music: palette, tuning, timbre, space, loudness, the twelve sound characters |
| [Brand and marketing lead](../../.claude/agents/brand-marketing-lead.md) | Positioning, voice, store listing, landing page, launch plan, pricing |
| [QA lead](../../.claude/agents/qa-lead.md) | End-to-end walks on phone and laptop, failure walks, layout and consistency defects, the release checklist |

## Engineering and science

| Role | Owns |
| --- | --- |
| [Signal architect](../../.claude/agents/signal-architect.md) | Engine design, the hard signal maths, the method bake-off, review of engine code |
| [Muse device engineer](../../.claude/agents/muse-device-engineer.md) | Bluetooth link, Classic and Athena decoding, timing, recording and replay |
| [Training methods researcher](../../.claude/agents/training-methods-researcher.md) | Evidence on inducing each state, the technique library, user profiling, emotional states and sound anchors |
| [Neurofeedback protocol designer](../../.claude/agents/neurofeedback-protocol-designer.md) | Runnable training programs, baselines, thresholds, session flow |
| [Sonification engineer](../../.claude/agents/sonification-engineer.md) | The gliding tone, the slow chord bloom, heartbeat sound, anchors |
| [Visualizer engineer](../../.claude/agents/visualizer-engineer.md) | The hurricane and its binding to measurements |
| [Heart and breath engineer](../../.claude/agents/heart-breath-engineer.md) | Polar H10, pulse, heart rate variability, breath, brain and heart coupling |
| [Skeptic](../../.claude/agents/skeptic.md) | The test battery, chance baselines, the fake test, audits of every claim |
| [App engineer](../../.claude/agents/app-engineer.md) | Screens, settings, storage, replay, export, onboarding |
| [Librarian](../../.claude/agents/librarian.md) | Lookups, docs, changelogs, fixtures, tidy-up |

## Model

Every role runs on Opus. The owner decided this on 26 December 2026; it replaces the earlier split between models.

Rules of thumb:

- Anything touching golden ratio statistics, chance levels or thresholds gets a review by the signal architect, whoever wrote it.
- Write the specification before the code. A precise spec beats guessing.
- Work from recorded sessions, so no task needs a person wearing the headset.

## Team reviews

Nothing is shown to the owner until the product roles have looked at it. A team review runs every role that has a stake over the same captures of the running app, and each writes a verdict and a ranked fix list with an owner per fix. Reviews are kept in the project files under `team/reviews/`, with the roster in `team/roster.md`. The first full team review ran on 1 December 2026.

How to run one:

1. Build the app and capture every screen on phone (412 x 915) and laptop (1366 x 768) with the fake headset (`app/e2e/personas/fake-muse.js`).
2. Give every reviewer the same brief: what is being reviewed, where the captures are, the owner's standing rules, who owns which area, and the output format.
3. Each role writes one review: verdict, findings with evidence, fixes with priority and owner.
4. Merge the fixes into one list per owner and hand each list to the work that owns it.

## Milestone reviews

Each roadmap phase ends in a gate. At each gate the signal architect reviews the layer for correctness and the skeptic tries to break it. The gate passes when the skeptic's tests pass and the review has no open findings.

## How to hand a task to a role

Give the role the goal, the files and spec sections that matter, what is already ruled out, and what "done" means. Keep it narrow. The brief supplies the standing knowledge, so the task does not need to repeat it.
