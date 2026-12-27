# Hurricane Brain

A brainwave and heart biofeedback app for Muse headsets and the Polar H10. Web app in Chrome (Windows and Android) over Web Bluetooth. Signal engine in Rust compiled to WebAssembly. TypeScript and React shell. Python reference lab.

## Read first

- `docs/spec/signal-engine.md`: what the engine measures and outputs. Sections 1, 2 and 9 are required reading for every role.
- `docs/team/README.md`: the roles and what each owns. Briefs are in `.claude/agents/`.

## Rules for all work

1. Measured or null. Nothing on screen or in the headphones moves unless a measured value moved. No idle animation, no decorative randomness, no held or invented values.
2. No peak without confirmation against the background. No tone without a rhythm confirmed against the background: a confirmed peak, or, for theta, alpha and beta, band power that clears the background by the engine's own standard error (`app/src/audio/band-gate.ts`). Delta and gamma need a peak.
3. Golden ratio alignment is always shown beside octave alignment and the chance level, and the chance level is computed by the same procedure.
4. Deterministic. The same recorded session gives the same output every time.
5. Sound is gentle. No beeps or sudden changes. The user chooses the sound of each state (music, pure tone, chime or bell, nature, or silence); it plays while the state holds and fades when it ends. With no state held there is silence, unless a weather journey is playing (a new user starts with one, Storm to calm, and any other sound package or the full mixer is one tap away) or the user switched on the Eye of the storm scene; there, rough weather is the state being away. Chimes and bells play only where the user chose them.
6. Entrainment is optional and off by default. A binaural, monaural or isochronic beat may only reinforce a state that was first confirmed with no beat playing, at that state's own measured rate. Every frame it touches is tagged and kept out of scores, bests and baselines (spec section 16). No beat ever drives brightness or flashing in a visual.
7. No medical claims. The UI label is "golden ratio alignment". Interpretations are offered as readings, not facts.
8. All user data stays on the device unless the user exports it.
9. Provisional numbers live in the parameter table (spec section 14), never scattered through code.

## Model

Opus for everything (the owner's decision, 26 December 2026). Details in `docs/team/README.md`.
