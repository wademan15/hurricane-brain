# Sound layer (`app/src/audio`)

## State sounds from the sound library (current model)

Each state (alpha, theta, golden ratio, octave, both together) plays the sound the user chose for it
in the mixer for as long as the state is held, and fades out when it ends. With no state held the app
is silent: no bed, no drone, no backdrop unless the user turns one on. The choices are 80 free sounds:
23 real recorded instruments playing slow phrases in E major, 10 pure tones, 17 chimes and bells, and
30 nature recordings. Chimes and bells are allowed because the user chooses them.

- `library/catalog.ts`: the menu, and every number in `LIBRARY_PARAMS` (hold thresholds, fades, chord
  length, levels, room). `library/catalog.gen.ts` is written by `tools/sound-library/export.py`.
- `library/phrases.ts`: the music. Chords I, IV, vi, V on a shared 12 s chord clock so two states
  sounding together stay in harmony; pentatonic melodies; every phrase ends in a rest. Seeded, so the
  same session gives the same notes.
- `library/player.ts`: `LibraryPlayer`, on the main thread. It reads `SynthStatus.states` (presence and
  strength per state, measured) about ten times a second. Music is tuned to the measured alpha root.
- Files are Ogg Opus in `app/public/sounds/`, loaded only for the sounds chosen. Sources and licences:
  `tools/sound-library/SOURCES.md`. Credits are shown in Learn, About.
- Three more states can be given a sound: delta, beta and gamma. Each is that band's power above
  background at the bed site, only while a rhythm is confirmed in that band there (`bindings.ts`,
  `SynthControl.bands`). A delta track the engine marks low confidence does not count. They are silent
  until the person chooses a sound, and only the library player follows them.
- Weather journeys (`category: 'journey'`): three nature recordings behind three gains. Rough weather
  plays while the state is away, a middle layer as it forms, calm at full strength (`journeyMix`).
  Depth is the state's measured strength over `journeyFullAt`; it clears with `journeyTauS` and closes
  in with the slower `journeyBackTauS`. This is the one case where a sound plays with the state away,
  and it is the person's choice. It plays only while the session is measuring (frames fresh, output open).
- Eye of the storm (`eye.ts`, numbers in `EYE_PARAMS`, setting `eye`, off by default): an optional
  spatial scene made only of nature recordings. `eyeInput` reads the measured states (lock = golden
  ratio, octave or both, a held alpha in part; beta closes the eye; delta is the sea floor; a
  confirmed gamma rhythm is birdsong overhead). `eyeMix` turns the smoothed openness into every level
  and filter: the storm wall falls back and darkens, five rainbands on `PannerNode`s move out, and
  each band's rain passes a resonator on the alpha root (golden ratio steps, or whole-number harmony
  when the lock is octave). The bands circle only while alpha is measured (`orbitRate`). The chosen
  state sounds are seated in the same circle. Headphones use HRTF panning, speakers equal-power.
  Measured in the running app (simulator, 412 px, scene alone): storm about -27 dBFS RMS, open eye
  about -24, spectral centroid 530 to 600 Hz in both, energy above 2 kHz at least 16 dB down.
  Losing the lock never mutes the scene: the storm wall comes back in (`closeTauS`).
  Breathing: heart frames carry the measured breath phase and the heart rhythm's swing; `breathSwell`
  moves the circle's radius and air filter in real time, and rests when no breath is measured.
  Head tracking (`HeadYaw`, headphones only, switch "Follow my head"): the gyro's rate along measured
  gravity turns the listener, with a dead band for drift and a slow re-centre. Not yet tried on a
  real headset, so the direction of the turn is unconfirmed.
- Key of the recordings: instruments and chimes play in one key for the whole session, the person's
  calibrated alpha frequency x 16 (`setKeyAlphaHz`), else the root as it stood when the first
  recording sounded. Only pure tones and the Eye scene's rain resonators follow the live root.
- The older synth voices remain as the "Synth" category and through `synthVoices()` for the older
  tests. The sections below describe that synth layer; where they say "no chimes" or describe a bed,
  the model above wins.

The sound of Cohereah. Most sessions are eyes closed, so the sound alone carries the state.
It is designed to calm: a warm mid register (tones roughly 100 to 1,000 Hz, rolled off above 700 Hz),
slow predictable change, no beeps, chimes, clicks or sudden changes, and no penalty sound. Leaving a
state is a gentle thinning. This borrows the design instinct of the Safe and Sound Protocol without
claiming to deliver that protocol.

The synth core makes no binaural, monaural or isochronic beat: both channels carry the same dry signal.
The one place a beat can be made is Reinforce (`library/beat-stage.ts`, timed by `library/beat-cycle.ts`, spec section 16): off by
default, laid into a held state's library sound at that state's own measured rate, and reported to the engine
before it is heard so every frame it touches is tagged. The only
left/right difference is the decorrelated tail of a static room on anchor sends. Nothing is
amplitude-modulated at a brainwave rate except the measured content itself (two measured tracks close
in frequency will beat against each other, because that is what they are).

## Files

| File | What it is |
| --- | --- |
| `synth-core.ts` | Pure DSP core, no dependencies. Renders sample by sample from control values. Runs in the worklet and in tests. |
| `bindings.ts` | `FrameBinder`: frames in, controls out, plus a trace of which field drives each sound (spec 9.1 as code). |
| `settings.ts` | Every tunable number, with defaults and clamping (`DEFAULT_AUDIO_SETTINGS`, `mergeSettings`). |
| `anchors.ts` | `AnchorSynthParams`, seeded generation, candidate sets, distance, neutral control. |
| `worklet.ts` | `AudioWorkletProcessor` hosting the core. |
| `audio-engine.ts` | `AudioEngine`, the main-thread class the app uses. |
| `messages.ts` | Main thread to worklet message types. |
| `feedback-types.ts` | Headset feedback input API: `FeedbackInputs`, `FeedbackEvent`, `SleepFeedback`, and the worklet's `FeedbackControl`. |
| `feedback-binder.ts` | `FeedbackBinder`: inputs in, mapped and de-duplicated control out, plus a trace per feedback layer. |
| `feedback-core.ts` | `FeedbackCore` (inside SynthCore): soundscape, heart layer, drops, harmony, rewards, wake rise, previews, output-mode masks, sleep fade, session fade. |
| `soundscapes.ts` | The eleven procedural soundscapes (`createSoundscape`, `SCAPE_PARAMS`), and `DropVoice`. |
| `recorded.ts` | Real recordings for the heartbeat, drops, rewards, settle, breath guide, breath chord, session cues and coupling chord: which file, its cut, pitch, band and level (`RECORDED_CUTS`, `RECORDED_PARAMS`), and `TakePlayer`, which plays them sample by sample in the worklet. The computed voices below sound only until the recordings have been read. |
| `rewards.ts` | Reward sounds (harp, swell, bowl hum) and the recovery settle (`RewardBank`, `REWARD_PARAMS`). |
| `breath-pacer.ts` | Breath patterns, stages, the lung curve, `pacerAt`, `PacerState` (the API the paced-breath trainer uses). |
| `dsp.ts` | Seeded noise, filters, smooth aperiodic random, ping pool, partial bank, fades. |
| `test/` | Numeric tests (vitest) and helpers (frame builders, offline renderer, FFT). |

## Public API

```ts
const audio = new AudioEngine({ settings?: AudioSettingsPatch });
await audio.start();                 // from a user gesture (autoplay policy). Idempotent.
audio.handleFrame(frame);            // every SlowFrame, FastFrame and HeartFrame, in order
audio.setSettings({ pitchTauS: 0.2, gains: { heart: 0.5 }, breathGuide: { enabled: true, bpm: 6 } });
audio.setBaseline({ alphaAboveBgDbMean: 3.1, alphaAboveBgDbSd: 1.2 });   // or null
audio.reset();                       // new session (start() and stop() also do this)
audio.setSettings({ blooms: { both: { on: true, level: 0.8 } }, bloomChance: 'b' });
audio.playAnchor(anchorFromSeed(seed));  audio.playAnchor(neutralControlFor(anchor));  audio.stopAnchor();
audio.getDebug();                    // AudioDebug: sounding voices, each with frame field + value + smoothing
await audio.stop();                  // master fades over ~1.5 s, then the context closes
```

Headset feedback (package C, details in "Headset feedback" below):

```ts
audio.setFeedback({ t, mindIndex, mindZone, stillness, movement, heartBpm, heartRelative, heartBeats,
                    breathHarmony, rewards, recoveries, sleep: { asleep, wakeRise } });   // any field null or missing
audio.setSettings(headsetFeedbackToAudioPatch(settings.headsetFeedback));   // the stored user block
audio.setSettings({ feedback: { soundscape: 'ocean', mode: 'combined', outputMode: 'rewards_only' } });
audio.setBreathPattern('box');                     // or 'rate' | 'balanced' | '478' | 'resonance' | 'custom'
audio.getPacer();                                  // PacerState: stage, lung 0..1, phase, cycleS, cycleStartS ...
audio.onPacer((p) => draw(p.lung));                // about 10 updates per second; returns unsubscribe
audio.previewSoundscape('rain', 10);  audio.stopPreview();
await audio.endSession();                          // fade out over feedback.sessionFadeOutS, then stop()
audio.getDebug().feedback;                         // FeedbackTrace per feedback layer
```

`getDebug().sounding` lists every element currently audible or fading, each with `fields` (exact frame
paths and values, for example `fast.tracks[id=3].freq.v: 10.21`), `mapping` ("pitch 326.72 Hz = 10.210 Hz x 32"),
`smoothing` and level. `getDebug().bindings` lists every binding, sounding or not, with the null reason
when it is silent. `getDebug().settings` is the full settings object to record with the session.

For offline renders and replay, use `FrameBinder` and `SynthCore` directly (see `test/helpers.ts`,
`renderSession`): pass the frame time as the core time and the result is bit-for-bit repeatable.

Anchor helpers: `anchorFromSeed(seed)`, `anchorCandidates(seed, count, existing, minDistance)`,
`anchorDistance(a, b)`, `neutralControlFor(anchor)`, `sanitizeAnchor(p)`, `anchorDurationS(p)`.

## Binding table as implemented

Every audible change traces to a frame field with a declared smoothing. Nothing else moves.

| Sound element | Frame field | Mapping | Declared smoothing (setting, default) |
| --- | --- | --- | --- |
| Tracking tone pitch | `FastFrame.tracks[i].freq.v` | x 32 exactly (in the core, on log pitch) | one-pole on log pitch, `pitchTauS` 150 ms |
| Tracking tone loudness | `FastFrame.tracks[i].height_db.v` | linear 0..1 between `heightFloorDb` 0 and `heightFullDb` 15, then roll-off `rolloffDbPerOctave` 6 above `rolloffStartHz` 700 | one-pole `toneLoudnessTauS` 250 ms |
| Tone present or absent | `SlowFrame.tracks[id].state === 'confirmed'`, `FastFrame.tracks[i].locked`, `freq` and `height_db` not null, `FastFrame.artifact` false, frames fresh | on or off | raised-cosine fade `toneFadeS` 1.5 s (min 1 s). Fades at the last measured pitch; when fully faded the slot and its pitch are forgotten, and a returning tone starts at its new measured pitch |
| Warmth of the bed | `SlowFrame.spectra[site=bedSite].bands.alpha.above_bg_db.v` minus baseline mean | `(x - baseline) / warmthRangeDb` (6 dB), clamped 0..1; lowers the bed's cutoff from 1,500 to 380 Hz and raises its level | one-pole `warmthTauS` 2 s |
| Steadiness of the bed ("how long it has held") | the same field | adds a warm low body as the value holds | one-pole `steadyTauS` 8 s |
| Bed present or absent | the band gate, `band-gate.ts`: alpha at `bedSite` is confirmed against the background either by a tracked peak (`confirmed` or `fading`) or by `above_bg_db.v` clearing zero by `BAND_GATE_PARAMS.seK` (2) of its own standard errors. With no usable spectrum at `bedSite` the gate reads site `all`. Theta and beta use the same gate; delta and gamma need a peak. Background-only input stays exact silence | on or off | raised-cosine fade `bedFadeS` 2 s |
| Thinning of the bed | `FastFrame.artifact` | level x `thinLevel` 0.35 | raised-cosine fade `thinFadeS` 1 s |
| Golden ratio bloom | `SlowFrame.states.phi.active`, `SlowFrame.cascades.phi.excess_a.v` (or `excess_b.v` when `bloomChance` is `'b'`), `SlowFrame.cascades.phi.tracks` | each member's own tone gains its soft sub-octave and a doubling, dry and phase-locked, level = excess x the tone's bloom presence x `blooms.phi.level` (muted by `blooms.phi.on: false`). Bloom presence is the tone's gate x loudness followed slowly (`bloomFollowTauS`), so a flicker of lock or loudness never reaches the state sound | amount: one-pole `bloomTauS` 3 s rising, `bloomReleaseTauS` 2 s thinning; presence: one-pole `bloomFollowTauS` 1.5 s. Each follower lands exactly (below a quarter of full scale it moves linearly at 1/(4 tau) per s), never faster than 1/tau of full scale per second. Mute and level ramp over `gainTauS` |
| Octave bloom (sounds different) | `SlowFrame.states.octave.active`, `cascades.octave.excess_a.v` (or `excess_b.v`), `cascades.octave.tracks` | each member's tone gains hollow upper octaves (2x, 4x), dry; `blooms.octave` mute and level | same as above |
| Combined bloom (both at once; sounds different again) | `SlowFrame.states.both.active` only, scaled by min(`cascades.phi.excess`, `cascades.octave.excess`) with the chosen chance level; members are the tracks in either cascade | each member's tone gains its fifth (1.5x) and twelfth (3x) above, the 3rd and 6th harmonics of its own sub-octave, so it is phase-locked to the measured tone and cannot beat; with the other two blooms it spans sub-octave to twelfth, so the two resolve into something fuller and wider. Silent unless `states.both.active` and both excesses are measured; `blooms.both` mute and level | one-pole `combinedBloomTauS` 5 s rising (it gathers), `bloomReleaseTauS` 2 s thinning, presence `bloomFollowTauS` |

No bloom goes through a room. Any reverb turns the measured pitch's natural wander (the fast path
moves a 13 Hz tone by several Hz within a second) into level swings that are not in the data: on
`both_phi_octave_12db` the bloom layer swung 52.7% of its peak within 250 ms with the earlier comb room,
36% with a flat allpass diffuser, 12.9% dry. The blooms are told apart by which partials they add.
| Heartbeat | `HeartFrame.beats[j].t` (and `.flagged`), `HeartFrame.source` | one low rounded pulse (58 Hz falling 20%, 40 ms raised-cosine attack, 420 ms) per beat; flagged beats at `heartFlaggedLevel` 0.5 | fixed latency `heartLatencyS` 300 ms after `Beat.t`; beats later than that by more than `heartLateToleranceS` 100 ms are dropped, never shifted |
| Breath guide (NOT a measurement) | settings `breathGuide.enabled` (default **false**), `breathGuide.bpm` | slow swell of soft air at the pacer rate, louder and brighter on the in-breath | on/off fade `breathFadeS` 2 s |
| Personal anchor | explicit `playAnchor(params)` only | parametric voice | its own attack and release (each >= 1 s) |

## One warm chord: the sound rules and the arrangement (2026-12-02)

The person rejected the sound twice. First: "horror movie sound effects" (unrelated pitches, slides, a
bed of wind, six different roots). Then, after everything had been put on one root: "piercing, shrill",
"follow polyvagal theory", "all the sounds are supposed to blend". The second build passed every test
it had, because the tests measured only clashing notes. Pure tones at 800 to 1,300 Hz and energy at
2 kHz within a decibel of the strongest partial passed. So the rules below are now tests
(`test/warm-rules.ts`, `test/warm.test.ts`), and every sound in the app is held to them.

Research and sources (polyvagal safety cues, timbre and emotion, alarm design, what Muse, Endel and
others do): https://claude.ai/artifact/HfLJUaiGn9fGhSZ8XXGN7m

### Sound rules

| # | Rule | Where it is enforced |
| --- | --- | --- |
| 1 | One key: the major sixth chord on root = alpha peak x 16 (160 Hz for 10 Hz). The root is the median of the alpha readings in the first 30 s of alpha, then held. In silence it jumps to its value. While anything sounds the chord holds the key it started in until the root has settled; then an error under 6 cents is left alone, one under 50 cents is closed by a drift of at most 1.5 cents a second (too slow to hear as a slide), and a larger one by a single retune: everything fades out over 2.5 s, the root jumps in silence, everything fades back | `STACK.tones`, `rootSettleS`, `STACK.rootDriftCentsPerS`, `rootDeadbandCents`, `rootRetuneCents`, `rootRetuneFadeS`, `dsp.ts` `Tuning` |
| 2 | Fundamentals 110 to 660 Hz; nothing sustained below 100 Hz (energy below 100 Hz at least 15 dB under the whole; 10 dB for nature sounds) | `STACK`, `CUE_LIMITS.minRootHz`, `minPartialHz`, `SCAPE_WARMTH.lowCutHz` |
| 3 | Nothing bright: the strongest component above 2 kHz is at least 30 dB under the strongest partial, above 4 kHz at least 50 dB; spectral centroid 180 to 700 Hz | `WARM.capHz` 1,400 Hz (24 dB per octave above), `brightnessCap` |
| 4 | Sharpness under 1.0 acum (after DIN 45692) | measured in `warmScore` |
| 5 | Voice-like notes: harmonics 1 to 5, falling at least 9 dB per octave, a soft vowel formant (250 to 900 Hz, at most 6 dB). A character can be darker, never brighter | `WARM`, `harmonicLevel`, `partialGain` |
| 6 | Roughness under 0.1; no two notes that can sound together below 400 Hz are closer than half the root (80 Hz at 160): a third voiced low (200 against 160 or 240 Hz) beats at 40 Hz and is heard as a buzz. The level of any sound may not be modulated more than 5% between 15 and 45 Hz, and a held sound not from 0.5 Hz up | `roughness.ts`, `STACK.tones`, `KIND_RATIO`, `KIND_CHORD`, cue `LADDER`, `flutter` in `test/warm-rules.ts` |
| 7 | Sustained voices rise over 1.5 s or more; a change of note is a crossfade at equal power (never a drop to silence); rewards rise over 150 ms or more (no strike). A fall to silence is exponential, even to the ear: while within 35 dB of its loudest no sound falls faster than 3 dB per 100 ms (6 for rewards and cues) | `toneFadeS`, `bedFadeS`, `noteFadeS`, `FADE` in `dsp.ts`, `REWARD_PARAMS`, `fastestDrop` in `test/warm-rules.ts` |
| 8 | No slides | notes are held; `stackNote` |
| 9 | No noise inside a pitched voice. Nature sounds only as a chosen sound, and heard warm (rumble under 150 Hz and hiss above 1.5 kHz taken out; energy above 2 kHz at most 1%, above 4 kHz at most 0.03%) | `turbulence.amount` 0, `SCAPE_WARMTH`, `Warmed` |
| 10 | Reward only: a sound arrives or grows when a state forms. Nothing sounds as a penalty | bindings |

The centroid floor was first written as 250 Hz. A closed hum on 160 Hz sits near 220 Hz by nature, and
the thing to avoid low down is rumble under 100 Hz, which rule 2 measures directly; so the floor is 180 Hz.

### The arrangement (`settings.tuning = 'stack'`, the default)

One master phase runs at root / 24. Every tone and every state voice reads its phase from it, so all
of them are locked together and nothing beats. The chord's notes are harmonics of root / 24:
24 (root, 160 Hz), 36 (fifth, 240), 48 (octave, 320 = alpha x 32), 60 (third, 400), 72 (fifth, 480),
80 (sixth, 533), 96 (top octave, 640). Each state is a voice in that chord:

| State | Voice | Why this sound for this state |
| --- | --- | --- |
| Theta | a deep closed hum ("mm") on the root, 160 Hz | theta is the slowest, most inward rhythm the app trains; a low hum is the sound of a person at rest, and it is the floor the chord stands on |
| Alpha | a soft round choir ("oo") on the alpha tone itself (alpha peak x 32 = 320 Hz) with the fifth beneath; the fifth fills in as alpha rises | the alpha note is the person's own alpha peak, five octaves up; a fifth is the most stable interval after the octave, so calm sounds settled |
| Golden ratio | warm strings ("ah") on the third and the sixth, 400 and 533 Hz | their ratios to the alpha note are 5:4 and 5:3, neighbours in the Fibonacci series that closes on the golden ratio; the golden ratio itself (833 cents) is rough when played as a pitch, these are its sweet neighbours, and the third is what makes the chord major |
| Octave | a soft flute on the top octave, 640 Hz, over the octaves beneath | octave alignment sounded as octaves: hollow, clear, nothing added but doublings |
| Both | the upper fifth, 480 Hz, the one note still missing, and the whole chord lifts 1 dB | the chord is only complete when both alignments hold |
| Any other rhythm | its tone stands on the chord note nearest its frequency x 32 (brought down by octaves into the chord) | every measured rhythm is heard, and none can leave the key |

Tones that share a note add as powers, and tones above the alpha note are softer (6 dB per octave), so
the chord is always heaviest at the bottom. Each note has a fixed phase offset (`NOTE_PHASE`) so the
chord's waveform does not pile into one peak: 3 dB more headroom, and the leveller stays idle.
With all five states and six rhythms sounding: roughness 0.06 to 0.08, centroid 400 to 470 Hz,
strongest component above 2 kHz at -38 dB, sharpness 0.6 acum.

Other declared numbers: `bedPitchTauS` 4 s, `rootSettleS` 30 s, `STACK.hysteresisOct` 0.06,
`noteFadeS` 0.7 s, `STACK.levels`, `STACK.toneLevel`, `STACK.toneTilt`, `STACK.bothLiftDb`.
The heartbeat is a soft pulse of the root itself (`STACK.heart`: harmonics 1 to 3, 150 ms rise, no fall in
pitch); a low thump reads as threat. The breath tone is the root with its fifth; the breath air is low-passed
at 1,300 Hz (`breathAirCutHz`).
Rewards, drops, drone, bowl, the night notes and the heart layer are notes of the same chord
(`KIND_RATIO`, `KIND_CHORD`, `KIND_PHRASE`, `DROP_RATIOS`, `SCAPE_PARAMS`, `FEEDBACK_PARAMS`).
Cues (`src/cues`) are notes of the open ladder root, fifth, octave, third above (160, 240, 320, 400 Hz), held
still (`CUE_ROOT_HZ`, `LADDER`, `chordNote`).

The twelve sound characters differ in register and colour, never in brightness: `sub` and `oct` double part of
each tone on the chord note an octave below or above it (deep or tall), the harmonic balance and vowel of the
character colour the state voices too (`stateTint`; the default character leaves them as designed), and each
has its own room.
Air is off by default (`turbulence.amount` 0).

`settings.tuning = 'exact'` keeps the earlier behaviour (each tone at its measured frequency x 32, per-tone
blooms, the bed of air); it has no control in the app and the older mechanics tests run in it. The warm
voicing applies in both.

State sounds (`settings.stateSounds`): each of alpha, theta, golden ratio, octave and both has `sound`
(`default` = the voice above, `none`, or any soundscape), `level` and `invert`. A chosen soundscape is as
loud as the state is strong (or, inverted, loud while the state is weak and quiet as it forms), smoothed
with `stateSoundTauS` 3 s, silent without a measurement, and swapped only while silent.

The measures can only say a sound is not rough, not bright and not sharp. Only the person's ears say
it is beautiful.

## Sound characters, space and turbulence (2026-12-01)

Every pitched sound reads one recipe, the sound character (`settings.character`, `timbre.ts`). There are
twelve: velvet (default), glass, cedar, halo, amber, tide, silk, bronze, aurora, ember, moss, zenith.
A recipe is the levels of eight harmonics, a fixed formant, the chord of the bed, the size of the space
and the body of the heartbeat. No sound is a bare tone.

| Element | What changed | Declared numbers |
| --- | --- | --- |
| Tracking tone | eight harmonics of the measured pitch x 32, all from one phase (nothing in a voice beats); levelled per character | `pitchTauS` 0.8 s (was 0.15: the fast estimate wanders by hundreds of cents a second), `toneLoudnessTauS` 1 s |
| Characters apart | Each character has its own bed register and resonance, brightness (`tiltDb`), air (`air`), room and width (`space.width`). Tone and bed are levelled per character (`trimDb`, `bedDb`, measured: session renders equal within 0.1 LU). Measured on the session renders: closest pair 2.6 dB apart across third-octave bands, side to mid under -10 dB | `CHARACTERS` |
| Blooms | Partials of the half-frequency phase, each weighted by the harmonic interference function (harmonic squared over its Fibonacci number, 12 harmonics; Merrick, Interference Theory, principle 6). Golden ratio: m 1, 3, 5, 10 (m 3 and 5 are a 5 to 3 major sixth, the greatest resonance beside the golden ratio's damping); octave: m 4, 8; both: m 6, 9, 12 around partial 9, the harmonic centre. No shared partial | `BLOOM_SETS`, `interference` |
| Bed | a chord of resonant air tuned to `SlowFrame.tracks[band=alpha].freq.v` x 32 / 2 (`BedControl.freqHz`); fuller and deeper as alpha rises | `bedPitchTauS` 4 s, `CHARACTERS[id].bed` |
| Heartbeat | harmonics 1, 2, 3, 4, 6, 8, 10, 12 of the pulse pitch, upper ones dying first, 60 ms raised-cosine attack | `heartPitchHz` 76, `VOICE_PARAMS` |
| Breath guide | air through a soft band that opens with the lungs; the tone voice is the character at 110 Hz with its fifth | `VOICE_PARAMS` |
| Space (`space.ts`) | one static late tail for every layer: predelay >= 80 ms, three allpass diffusers, eight delay lines 47 to 137 ms in a Householder loop, low-passed, decorrelated left and right. Decays to exact zero | `SPACE_PARAMS`, `SPACE_SENDS`, `settings.space.amount` |
| Turbulence | each tone carries a band of air around its pitch and its character's rough harmonics; its golden ratio bloom amount (or `VoiceControl.rough` from the vortex damping model, docs/spec/vortex-physics.md section 13) damps the air and moves the harmonics to the Fibonacci-damped series (harmonic n divided by the nth Fibonacci number, which tends to a step of one over phi) | `VOICE_PARAMS.airQ`, `airLevel`, `settings.turbulence.amount` |

Why the tone and bloom sends are low: the tail of a tone is at the same frequencies as the tone, so the
two add in or out of phase as the measured pitch wanders, and that is a level change that is not in the
data. Measured on `both_phi_octave_12db`, bloom layer, worst change of the 250 ms RMS: 13.4% dry, 20 to
24% with a send of 0.5, under 20% for all twelve characters at 0.15 (the test limit). The bed is noise,
so it cannot interfere with its own tail, and carries most of the sense of space.

Loudness (`loudness.ts`: BS.1770 LUFS, a phone-speaker high-pass at 350 Hz, `levelSwing`). For every
character, tone, bed, both blooms, heartbeat and breath guide sit within 6 LU of each other; on a phone
speaker the tone keeps its level within 6 LU, the bed within 12, the breath guide within 3.

Listening: `npx vitest run e2e/render-sound-characters.test.ts` writes the twelve characters from one
recorded session to `e2e/out/sound-characters/` with a measured report. In the app: Settings, Sound
character (a tap chooses and plays a short demonstration).

Known and open: partials of different tones can still land near each other (an octave cascade is by
definition 1 : 2 : 4) and interfere slowly. Nothing in the engine does this on purpose, and the slower
pitch follower makes it slower, but ducking near-coincident partials across voices is not built yet.

Safety rules in the code:

- No layer sounds without a measurement behind it, except the labelled breath guide and an anchor
  explicitly played. Tested: all-null frames from the start give exact digital silence.
- Freshness: fast frames older than `staleFastS` (250 ms) and slow frames older than `staleSlowS` (1 s)
  are not used. A watchdog in the worklet fades every measured layer if no control update arrives for
  `watchdogS` (500 ms), so a stalled engine or a lost device never leaves a tone hanging.
- Every fade is a raised cosine or one-pole ramp of at least 1 s (the heartbeat pulse and the pitch
  glide excepted, both declared). Gains and master changes ramp with `gainTauS` (250 ms).
- Master: per-layer gains (0..2), `masterDb` (-60..+6), a peak leveller (2 ms attack, 400 ms release,
  threshold at 0.8 x ceiling) and a tanh soft clipper. No output sample can exceed `ceilingDb`
  (default -6 dBFS, max -1 dBFS).

## Sessions

A session's frame clock restarts at 0. The binder judges staleness against the latest frame time it
has seen, so a new session must start clean. Three ways it does:

- `AudioEngine.start()` begins a new session every time it is called (the context is still created once).
- `AudioEngine.stop()` and `AudioEngine.reset()` reset too.
- Automatic: a frame whose time is earlier than the latest seen by more than `sessionJumpS` (2 s) is
  taken as a new session (`BinderOutput.reset`), for callers that reuse the engine without calling either.

A reset forgets the previous session's frames, clock mapping and beat history, and the worklet retires
every measured voice (`SynthCore.newSession()`): old tones and the bed fade over their declared fades,
the new session's track ids never pick up an old voice or its pitch, pending beats are dropped. No click.
Anchors and the breath guide carry on (they are not measurements). Settings and the baseline are kept.

## Settings and defaults

All in `settings.ts` (`DEFAULT_AUDIO_SETTINGS`), clamped by `mergeSettings`:

| Setting | Default | Range |
| --- | --- | --- |
| `pitchTauS` | 0.15 s | 0.02..1 |
| `toneFadeS` | 1.5 s | 1..10 |
| `toneLoudnessTauS` | 0.25 s | 0.05..2 |
| `heightFloorDb`, `heightFullDb` | 0, 15 dB | |
| `rolloffStartHz`, `rolloffDbPerOctave` | 700 Hz, 6 dB/oct | |
| `maxVoices` | 6 | 1..8 |
| `bedSite` | `'temporal'` | any Site |
| `warmthRangeDb` | 6 dB | 1..30 |
| `warmthTauS`, `steadyTauS` | 2 s, 8 s | >= 1 |
| `bedFadeS`, `thinLevel`, `thinFadeS` | 2 s, 0.35, 1 s | fades >= 1 |
| `bloomTauS`, `bloomReleaseTauS` | 3 s, 2 s | >= 1 |
| `combinedBloomTauS` | 5 s | 1..15 |
| `bloomFollowTauS` | 1.5 s | 1..10 |
| `blooms` | `{ phi, octave, both }`, each `{ on: true, level: 1 }` | level 0..2 |
| `bloomChance` | `'a'` (reads `excess_a`; `'b'` reads `excess_b`) | `'a'` or `'b'` |
| `sessionJumpS` | 2 s | 0.5..60 |
| `heartLatencyS`, `heartLateToleranceS` | 1.6 s, 0.1 s | |
| `heartPitchHz`, `heartPulseS`, `heartFlaggedLevel` | 58 Hz, 0.42 s, 0.5 | |
| `breathGuide` | `{ enabled: false, bpm: 6, pattern: 'rate', custom: 4-0-6-0, voice: 'air' }` | bpm 2..20; see "Breath guide patterns" |
| `breathFadeS` | 2 s | >= 1 |
| `gains` | all 1 (tones, bed, bloom, heart, breath, anchor) | 0..2 |
| `gainTauS` | 0.25 s | |
| `masterDb`, `ceilingDb` | 0 dB, -6 dBFS | -60..+6, -40..-1 |
| `staleFastS`, `staleSlowS`, `watchdogS` | 0.25, 1.0, 0.5 s | |
| `seed` | 1 (the bed's fixed noise carrier) | |

## Latency budget

| Stage | Typical |
| --- | --- |
| Engine fast path (scalp to frame), reported per track as `delay_s` | <= 300 ms (spec 7, provisional) |
| Frame to worklet (postMessage) | < 5 ms |
| Worklet render quantum + context base latency | ~3 to 10 ms (`getDebug().outputLatencyS` reports what Chrome knows) |
| Output device: wired | ~5 to 20 ms |
| Output device: Bluetooth | 100 to 300 ms, often not reported to the browser |
| Pitch smoothing | `pitchTauS` 150 ms time constant (perceived lag ~1 tau) |

Target scalp to ear under about 350 ms. **Recommend wired headphones**: Bluetooth alone can use the whole
budget. Small speakers cannot reproduce delta tones (32 to 128 Hz after x32) or the 58 Hz heartbeat;
the UI should say so. Every tone has eight harmonics and the heartbeat has harmonics up to 12 x its pitch, which keeps them present there (measured per character in `test/space.test.ts`).

The heartbeat is scheduled, not immediate: `Beat.t` is mapped to the audio clock using the smallest
observed (audio time minus frame time) over the last ~10 s of frames, then `heartLatencyS` is added.
Beats from a slow source (for example the headset's optical pulse) that arrive later than the latency
allows are dropped and counted (`getDebug().droppedLateBeats`), never shifted. If many are dropped,
raise `heartLatencyS`. The default, 1.6 s, clears the 1.0 to 1.5 s the engine takes to be sure of a headset
pulse: the beats are heard at their measured spacing, that much after they happened.

## Worklet loading (Vite)

`audio-engine.ts` imports the worklet as `import workletUrl from './worklet.ts?worker&url'`. Vite then
bundles `worklet.ts` with the core it imports into one self-contained script (an IIFE, which is valid
module code for `audioWorklet.addModule`), in dev and in production builds.

Caveat: the plain `new URL('./worklet.ts', import.meta.url)` pattern works in `vite dev` but in a
production build Vite copies the `.ts` file as a static asset, untranspiled and with its imports
unresolved, so `addModule` fails. Use the `?worker&url` import. Verified: `vite build` (v8.3.8) emits
`assets/worklet-*.js` (17.7 kB) and that file, loaded in headless Chromium through
`OfflineAudioContext.audioWorklet.addModule`, rendered a 10 Hz track at 320.00 Hz with peak 0.164
(ceiling 0.501) and posted status messages.

`audioWorklet` exists only in a secure context (https or localhost).

## Test results

`npx vitest run src/audio` (58 tests at the time, all passing; see "Headset feedback test results" for the current count; the 4 in `test/recording.test.ts` need the wasm
package and `e2e/out/recordings/both_phi_octave_12db.hbraw`, and skip with a warning without them). Numbers from the run:

- Pitch after 7 x `pitchTauS`: |error| <= 0.073 cents across steps 10 to 10.37, 4.3 to 6.1, 16.18 to 12.5,
  2.2 to 2.6 and 23.5 to 28.9 Hz (limit 1 cent). Steady state: 0.0000 cents.
- Glide 8 to 12 Hz: max sample-to-sample change 5.312e-3, below the steady 384 Hz tone's own 5.348e-3.
- Roll-off: 896 Hz vs 640 Hz measured -2.14 dB, expected -2.14 dB.
- Null input: still sounding 0.9 s after null (fade >= 1 s), pitch unchanged while fading (< 1 cent),
  exact zero from 1.55 s after null onwards, slot released.
- All-null frames from the start (and no frames at all): every sample exactly 0.
- Frames stop with a bloom playing: last non-zero sample 4.77 s later (bound: watchdog 0.5 s + 2.4 x
  `bloomFollowTauS` + 4 s).
- Worst case (8 voices at 60 dB height, all three blooms at excess 1, bed at +40 dB, beats every 125 ms,
  breath guide, anchor, all gains x2, master +6 dB): peak 0.48761 under a 0.50119 ceiling (-6 dBFS),
  0.86711 under 0.89125 (-1 dBFS), 0.09973 under 0.10000 (-20 dBFS).
- Attacks: first non-zero sample <= 1.5e-7 for every layer; within the first 50 ms the tone, bed, breath and
  anchor stay under 0.06% of their peak, the blooms under 1.3%; the heartbeat under 2.75% within 5 ms.
- Blooms: golden ratio centroid 230 Hz, octave 823 Hz, spectral cosine similarity 0.000. The golden
  ratio bloom contains the measured 320 and 517.8 Hz and their sub-octaves, nothing between. It reaches
  16.6% of its settled level 0.5 to 1 s after entry, and scales with excess_a (0.5 gives half).
- Bed: centroid 423 Hz at baseline, 157 Hz at +6 dB over baseline.
- Noise only: background-only frames (alpha above background 0.2 to 0.6 dB, measured, no tracks) render
  exact zeros for 12 s; a theta-only peak, an unconfirmed alpha peak, or an alpha peak at the wrong site
  also leave the bed silent.
- Two consecutive sessions (clock restarts at 0, same track id, 10 then 12 Hz, beats in both): session B
  plays 384.000 Hz (0 cents), all 14 beats sound (5 + 9), changeover max sample step 8.266e-3, equal to
  the steady-state maximum (no click). Same with the automatic detection and the explicit reset.
- Three blooms: centroids golden ratio 230 Hz, octave 823 Hz, combined 653 Hz; pairwise spectral cosine
  similarity 0.000 / 0.000 / 0.000. The combined bloom is exactly zero when `states.both` is inactive
  (even with both states active), when an excess is missing, and for non-member tracks; it reaches 10.5%
  of its settled level 0.5 to 1 s after entry; it scales with min(excess) (0.9 and 0.5 give 0.5), with
  its level setting, and mutes to exact zero. `bloomChance: 'b'` scales by `excess_b`.
- Recording `both_phi_octave_12db` (real engine frames): the octave bloom target jumps by up to 0.99
  between consecutive slow frames (50 to 64 s); the sounding bloom levels (presence x amount, summed
  over voices) change at most 0.389 / 0.395 / 0.304 of full scale per second (golden ratio / octave /
  combined; per-voice bound 1.167); the bloom layer's 250 ms RMS changes at most 12.9% of its peak per
  window (limit 20%; 52.7% before this fix). During the combined state (48.5 to 78.5 s) the three blooms
  have centroids 166 / 1351 / 910 Hz and pairwise spectral cosine similarity 0.000 / 0.006 / 0.038.
- Heartbeat: centroid 59.9 Hz; energy above 300 Hz -91 dB, above 1 kHz -122 dB. A beat at t = 1.000 s
  sounds at 1.3000 s.
- Anchors: 24 seeded candidates with minimum pairwise distance 0.87; neutral control within 0.03 dB of
  its anchor's loudness; anchors end in exact silence.
- Determinism: the same session (tones, nulls, bed, bloom, beats, breath, anchor) renders bit-identical.

CPU: 10 s of the worst case renders in about 0.8 s in Node (V8), about 8% of one core. Expect more on
low-end Android.

## Headset feedback (package C)

Everything procedural: synthesised in the worklet from seeded noise, filters and sine partials.
No sample files. One input type, `FeedbackInputs` (`feedback-types.ts`), produced by the mind,
body, heart, breath and sleep measures (packages A, B, D) and handed to `AudioEngine.setFeedback`.

### Inputs (measured or null)

| Field | Range | Used by |
| --- | --- | --- |
| `t` | session seconds | staleness of reward and recovery events (`eventMaxAgeS`, 5 s) |
| `mindIndex` | 0..1, 1 = calm | soundscape in mind and combined modes (position = 1 - index) |
| `mindZone` | calm, neutral, active | the same when `mindIndex` is null (0.15, 0.5, 0.85) |
| `movement` / `stillness` | 0..1 | body mode soundscape and drops (`movement`, else 1 - `stillness`) |
| `heartRelative` | bpm minus calibration | heart mode soundscape: position = 0.5 + rel / (2 x `heartRangeBpm` 10) |
| `heartBpm` | bpm | length of beat-locked chirps; trace |
| `heartBeats` | boolean | true while measured beats arrive in HeartFrames; the heart layer plays on exactly those beats (Beat.t + `heartLatencyS`) |
| `breathHarmony` | 0..1 | breath mode soundscape (1 - harmony) and the harmony layer |
| `rewards`, `recoveries` | `{ kind, t }[]` | one sound per new (kind, t); lists may be cumulative |
| `sleep.asleep` | boolean | smart fade; null leaves the fade where it is |
| `sleep.wakeRise` | 0..1 | wake-up rise |

A null (or missing) input fades its layer out over `layerFadeS` (3 s). If `setFeedback` is not
called for `watchdogS` (3 s), every measured feedback layer fades. With no input there is exact
digital silence (tested in every mode; breath mode's labelled pacer is the one exception).

### Feedback modes

| Mode | Soundscape follows | Own layers | Original heartbeat |
| --- | --- | --- | --- |
| mind | 1 - mind index (active = fuller and louder); `mindInvert`: calm = fuller | | yes if `mixRhythm` |
| heart | heart rate relative to calibration (slower, darker and softer below it) | beat-locked soft note on the top octave (`heartSound: 'crickets'`) or warm 72 Hz pulse (`'pulse'`) | replaced by the heart layer |
| body | movement | water drops, 0.15 + 4.5 x movement^1.3 per second | yes if `mixRhythm` |
| breath | 1 - breath harmony | pacer (always runs in this mode) and harmony chord (1, 3/2, 2, 3 over 131 Hz), fuller and warmer with harmony | yes if `mixRhythm` |
| combined | mind | heart layer + drops (+ pacer and harmony if `combinedBreath`) | replaced |
| rhythm | none | the original tones, bed and blooms only | yes |

`mixRhythm` (default on) mixes the original rhythm tones, bed and blooms into any mode. The
soundscape level is `calmLevel + (1 - calmLevel) x position` (`calmLevel` 0.4), so it is quieter
when calm, as in the Muse app. The position is smoothed with the one declared `activityTauS` (4 s,
finite-time landing like the blooms).

### Soundscapes

Each has a calm and an active rendering and moves between them continuously (all values
interpolate with the position). Provisional numbers in `SCAPE_PARAMS`.

| Soundscape | Calm | Active |
| --- | --- | --- |
| rain | soft hiss, lowpass 700 Hz, 6 drops/s | brighter (2.4 kHz), 40 drops/s |
| wind | narrow band around 220 Hz, slow gusts (3 to 7 s) | wider band around 620 Hz, gustier (1.5 to 4 s) |
| ocean | waves every ~11 s (jittered), dark | waves every ~7 s, brighter wash and foam |
| stream | babbling bands 260 to 700 Hz | 380 to 1300 Hz, fuller |
| campfire | low rumble, 1.2 soft crackles/s (8 to 25 ms windowed grains) | 9 crackles/s |
| night (`crickets`) | 0.25 soft notes/s on each of three chord notes (480, 640, 800 Hz for a 160 Hz root) | 1.5 notes/s (each one smooth 160 to 280 ms window, never bent, no pulse train) |
| forest | still air, faint leaf rustle | breezier rustle, more leaf drops (no birds: birds are the reward) |
| crystal cavern | 0.25 water drops/s, long decay, in the room | 3 drops/s, shorter decay |
| warm drone | 49/98/147/196 Hz partials, dark | upper partials (up to 392 Hz) and a soft breath |
| singing bowl | 174 Hz bowl partials (1, 2.76, 5.4, 8.93), mostly fundamental | upper partials up; sustained, no strike |
| silence | nothing | nothing |

The texture (where a drop falls, when a wave breaks) is a fixed seeded carrier, like the original
bed's noise: deterministic, and carrying no information. Its level and position move only with a
measured value. No periodic amplitude modulation at brainwave rates: swells are aperiodic or slower
than 0.2 Hz, events are Poisson, the tonal scapes use exact ratios (nothing beats) and drift only
over 4 to 12 s segments. Mono, with a little sent to the static room (the only left/right difference).

### Rewards and recovery

Fired only by reward and recovery events. At most one reward per `rewardGapS` (4 s); extras are
counted (`status().feedback.rewards.suppressed`). Not played while asleep.

| Sound | What it is |
| --- | --- |
| harp (default) | three soft plucked notes rising through the chord (calm: 320, 400, 533 Hz for a 160 Hz root), each rising over 150 ms and ringing out slowly; a rising phrase reads as "yes" |
| swell | warm chord of the root in the sound character, rise 2.5 s, hold 0.8 s, release 5 s |
| bowl | one low note of the chord (at most 330 Hz) with its own soft harmonics, rise 1.5 s, smooth 12 s decay, no strike |
| none | nothing |
| recovery settle | two still chord notes, the upper handing over to the lower (a crossfade, not a slide); rise 1 s, release 3 s (`recoverySound: 'none'` turns it off) |

The event kind shifts the pitch a little (calm 1, still 8/9, heart 5/6, breath 9/8, focus 6/5).

### Output modes

| Mode | Plays |
| --- | --- |
| full | everything the feedback mode plays |
| rewards_only ("just birds") | rewards and recoveries (and the wake rise, and an explicitly played anchor) |
| tracking_only | nothing at all (exact silence; tested with every layer driven) |
| rhythm_only | rhythm tones, bed, blooms, the breath guide when enabled, anchors |

Mode and output-mode changes fade over `layerFadeS`.

### Breath guide patterns (API for the paced-breath trainer)

`settings.breathGuide` keeps `enabled` and `bpm` exactly as before (`pattern: 'rate'`, the default,
is the original even in/out at `bpm`). New: `pattern` (`'rate' | 'box' | 'balanced' | '478' |
'resonance' | 'custom'`), `custom: { inS, holdInS, outS, holdOutS }` (in/out 1..20 s, holds 0..20 s)
and `voice` (`'air'` original, `'tone'` a warm 110 Hz tone with its fifth and octave, `'both'`).

| Pattern | In | Hold | Out | Hold | Per minute |
| --- | --- | --- | --- | --- | --- |
| rate | 30/bpm | 0 | 30/bpm | 0 | bpm |
| box | 4 | 4 | 4 | 4 | 3.75 |
| balanced | 4 | 0 | 4 | 0 | 7.5 |
| 478 | 4 | 7 | 8 | 0 | 3.16 |
| resonance | 5 | 0 | 5 | 0 | 6 |

The guide follows the lung curve: a raised cosine up over the in-breath, 1 while holding in, a
raised cosine down over the out-breath, 0 (exact silence for the air voice) while holding out.
A new pattern or rate takes effect at the next cycle start, never mid-breath (at once while silent).

How the trainer drives it:

```ts
audio.setSettings({ breathGuide: { enabled: true, pattern: 'custom', custom: { inS: 5.5, holdInS: 0, outS: 5.5, holdOutS: 0 } } });
EngineApi.setPacer(60 / 11);                // keep the engine's pacer in step (breaths per minute)
const p = audio.getPacer();                  // PacerState
// p.stage 'in' | 'holdIn' | 'out' | 'holdOut', p.stageProgress 0..1, p.stageRemainingS,
// p.lung 0..1 (draw this), p.phase 0..1, p.cycleS, p.bpm, p.cycleStartS (core clock), p.gate, p.enabled
audio.onPacer((p) => ...);                   // pushes every status message (~10 per second)
pacerAt(breathTiming(settings.breathGuide), phase);   // the same numbers, pure, no engine needed
```

`getPacer()` extrapolates from the last worklet status (100 ms old at most) using the context
clock; the worklet clock is the reference. The guide starts at phase 0 (start of the in-breath,
the quiet point) when it is switched on from silence. Breath feedback mode runs the pacer even
when `breathGuide.enabled` is false.

### Sleep

Smart fade (`sleep.smartFade`, default on): on `asleep: true` everything but the wake rise fades
out over `sleep.fadeOutS` (600 s); on `asleep: false` after sleeping it comes back over
`sleep.returnS` (60 s) to `sleep.returnLevel` (0.6). `asleep: null` changes nothing. Wake-up rise:
`wakeRise` 0..1 (from the sleep module's window) drives `sleep.wakeSoundscape` (forest), level
`wakeRise^1.5 x wakeLevel` (0.8), position 0.15 to 0.75, smoothed with `wakeTauS` (10 s); it is not
under the sleep fade. A new session returns the sleep fade to awake over `returnS`.

### Session fade, mix, previews

- `AudioEngine.start()` fades the session in over `sessionFadeInS` (8 s) from silence (only from
  silence: a running sound is never cut). `endSession()` fades out over `sessionFadeOutS` (10 s).
  `stop()` alone still fades over about 1.5 s.
- Per-layer volumes (`feedback.volumes`, 0..2): soundscape, feedback layers, rewards, rhythm
  (multiplies tones, bed, blooms), heartbeat, breath guide. They multiply the older `gains`; the
  master and the ceiling apply to everything.
- `previewSoundscape(id, seconds)` plays one soundscape sweeping calm to active and back, with
  1.5 s raised-cosine fades, outside any session (Settings screen). Not a measurement, not under
  the session fade or output masks; still under the master and ceiling.

### Feedback settings (`settings.feedback`, clamped by `mergeFeedbackSettings`)

| Setting | Default | Range |
| --- | --- | --- |
| `soundscape` | `'rain'` | the eleven ids |
| `mode` | `'mind'` | mind, heart, body, breath, combined, rhythm |
| `mixRhythm`, `combinedBreath`, `mindInvert` | true, false, false | |
| `heartSound` | `'crickets'` | crickets, pulse |
| `rewardSound`, `recoverySound` | `'harp'`, `'settle'` | a saved `'birds'` is read as `'harp'` |
| `outputMode` | `'full'` | full, rewards_only, tracking_only, rhythm_only |
| `volumes.*` | 1 | 0..2 |
| `sessionFadeInS`, `sessionFadeOutS` | 8, 10 s | 1..120 |
| `activityTauS` | 4 s | 1..30 |
| `layerFadeS` | 3 s | 1..20 |
| `crossfadeS` (soundscape change) | 4 s | 1..20 |
| `calmLevel` | 0.4 (1 in sleep sessions) | 0..1 |
| `mix` | recordings 1, feedback 1, bed 0; `SLEEP_MIX` in sleep sessions | 0..4 |
| `heartRangeBpm` | 10 | 2..40 |
| `rewardGapS` | 4 s | 1..60 |
| `eventMaxAgeS` | 5 s | 0.5..60 |
| `watchdogS` | 3 s | 0.5..30 |
| `sleep` | smartFade true, fadeOutS 600, returnS 60, returnLevel 0.6, wakeSoundscape forest, wakeLevel 0.8, wakeTauS 10 | 30..3600, 5..600, 0..1, ids, 0..1, 1..120 |

The stored user block is `AppSettings.headsetFeedback` (`HeadsetFeedbackSettings` = these plus
`breath: { pattern, custom, voice }`), default `DEFAULT_HEADSET_FEEDBACK`. Read it through
`mergeHeadsetFeedback` (fills missing or old fields) and apply it with
`headsetFeedbackToAudioPatch`. The session controller does this at session start and when settings
change. The Settings screen shows it in "Soundscapes and feedback", with a Preview button per
soundscape.

### Headset feedback test results

`npx vitest run src/audio` (96 tests: 92 pass, 4 recording tests skip without the wasm package).
`test/feedback.test.ts` (38 tests), numbers from the run:

- Silence: no inputs, and all-null inputs in every mode: every sample exactly 0 (breath mode: only
  the labelled pacer sounds; with its volume at 0, exact zero). A null input: still sounding at
  mid-fade (0.0111 vs 0.0288 before), exact zero 14.0 s (fade 3 s + room tail). Watchdog: all layers
  silent after 3 s + fade + tail.
- Each soundscape renders (mind mode, index 1 vs 0, 250 ms after a 6 s settle): calm / active RMS
  rain 0.0109 / 0.0528, wind 0.0237 / 0.0601, ocean 0.0132 / 0.0410, stream 0.0125 / 0.0514,
  campfire 0.0181 / 0.0543, crickets 0.0075 / 0.0418, forest 0.0170 / 0.0528, cavern 0.0059 / 0.0552,
  drone 0.0186 / 0.0547, bowl 0.0175 / 0.0504; active centroids 63 to 1,200 Hz. Silence: exact zero.
- Smoothness: calm to active step, largest 250 ms RMS change rain 5.8%, drone 4.5%, bowl 3.5% of
  peak (each within 8 points of its own settled texture variation). First 100 ms of a layer onset
  under 2% of settled level. Soundscape crossfade: largest sample step no bigger than either
  soundscape's own. Output-mode change: under the raised-cosine bound of the 3 s fade.
- No AM at brainwave rates (tonal scapes): strongest envelope component 0.5 to 20 Hz drone 1.27%,
  bowl 0.33% of the mean. Left/right: side/mid rain 8.1%, drone 6.2%, cavern 23.6% (all room tail).
- Rewards: birds peak 0.0103, swell 0.0440, bowl 0.0441; first 50 ms after the event at most 1e-4.
  Each event plays once from a cumulative list; the gap suppresses extras; stale events skip.
- Output modes: tracking only = exact zero with every layer, anchor and guide driven; rewards only =
  exact zero until the reward; rhythm only = bit-identical to the rhythm sounds alone.
- Breath: box breathing loud while holding in, exact zero while holding out, stage readback in, holdIn,
  out, holdOut at 18, 22, 26, 30 s; a pattern change starts at the next cycle with no click.
- Sleep: smart fade passes mid-level at 15 s of 30, exact zero once faded, stays faded on null,
  returns to 0.35..0.65 of awake (setting 0.5). Wake rise grows monotonically with smooth steps.
- Ceiling: worst case (8 tones, three blooms, bed, beats every 125 ms, guide both voices, combined
  mode with breath, rewards every second, wake rise, preview, all gains and volumes x2, master +6 dB):
  peak 0.49155 under 0.50119 (-6 dBFS), 0.87411 under 0.89125 (-1), 0.09915 under 0.10000 (-20).
- Determinism: a combined session with rewards, recoveries, beats, wake rise and a soundscape
  change renders bit-identical twice; each soundscape is bit-identical for the same seed.
- CPU (Node, vitest, per 128-sample block; budget 2,667 us at 48 kHz): core with one soundscape
  51 to 104 us (2 to 4% of one core), silence 39 us, busy combined mode with crossfade and rewards
  199 us (7.5%), worst case above about 500 us (19%). With no feedback layer active the core costs
  within a few percent of what it did before this package (127 to 145 us vs 132 to 148 us for 4
  tones, blooms and bed in a microbenchmark). Expect more on low-end Android.

### What is verified and what is not

Verified: the numbers above, offline, in Node. Not verified: nothing here has run on real hardware or
been listened to by a person; the soundscape timbres, levels and the reward sounds are first drafts
to refine by ear. The inputs come from packages A, B and D, which this package has not seen running.
Not built here: external audio layering (playing the person's own music under the feedback); spoken
guidance.

## Requests to other roles

- Signal architect: the sound settings above that are declared smoothing (`pitchTauS`, `toneFadeS`,
  `toneLoudnessTauS`, `warmthTauS`, `steadyTauS`, `bedFadeS`, `thinFadeS`, `bloomTauS`, `bloomReleaseTauS`,
  `heartLatencyS`) belong in the spec section 14 table and in the session record.
- Signal architect: spec 9.1 says the bed's steadiness follows "how long [alpha] has held". There is no
  frame field for alpha hold time, so the sound uses a declared slow smoothing (`steadyTauS`) of the same
  measured field instead of computing a private hold timer. If a hold-time field is added, the bed will
  bind to it.
- App engineer: the session controller no longer needs to swap `excess_a`/`excess_b` before handing
  frames over; set `bloomChance` instead. Add the three bloom mutes and levels (`blooms.phi`,
  `blooms.octave`, `blooms.both`) to the Settings screen.
- Protocol designer / app engineer: pass the baseline block's alpha mean (at `bedSite`) through
  `setBaseline`. Without it the bed warms relative to the background (0 dB) and the trace says so.
- Protocol designer: when the pacer starts, call `EngineApi.setPacer(bpm)` and
  `audio.setSettings({ breathGuide: { enabled: true, bpm } })` together. The guide starts at the quiet
  point of its cycle; its phase is in `getDebug().status.breath.phase` for the visuals.
- App engineer: UI copy should say small speakers cannot play delta tones or the heartbeat, and
  recommend wired headphones.
- Lead / app engineer (package C integration): call `audio.setFeedback(inputs)` from the session
  controller with what packages A, B and D produce, about once per second, with `t` = session time.
  Set `heartBeats: true` while the headset pulse stream is giving beats. Call `audio.endSession()`
  before `stop()` for the long fade-out. The controller already applies `settings.headsetFeedback`.
- Paced-breath trainer (other thread): use `breathGuide.pattern`/`custom`, `getPacer()` and
  `onPacer()` as in "Breath guide patterns"; keep `EngineApi.setPacer` in step with the cycle rate.
- Signal architect: the feedback settings above (`activityTauS`, `layerFadeS`, fades) are declared
  smoothing and belong in the spec section 14 table and the session record.

## The band gate (2026-12-26)

Every brain-rhythm state (sound, state lights, hold clock) passes `band-gate.ts`. A band is
confirmed against the fitted background by a tracked peak, or, for theta, alpha and beta, by band
power more than `seK` standard errors above the background. The second path exists because a real
dry-electrode rhythm wanders and bursts and often cannot hold a narrow peak track; with the peak
gate alone a real session could stay silent. Study (`e2e/gate-study.test.ts`, synthetic signals
through the wasm engine, 150 s each, share of slow frames with the state on):

| Signal | Peak gate only | Band gate |
| --- | --- | --- |
| Background noise, three seeds | 0 | 0 |
| Noise with blinks, drift, mains or muscle | 0 | 0 to 0.01 |
| Wandering, bursty alpha 1.5 uV | 0.12 | 0.68 |
| Wandering, bursty alpha 4 uV | 0.90 | 1.00 |
| The same with one ear sensor off | 0.65 | 0.89 |
| The same with both ear sensors off | 0 | 0.97 |

These are synthetic signals, not a recording from a head. The numbers `seK`, the bands that may
rise and the fallback site are provisional (spec section 14) until real sessions are replayed.

## Presets (2026-12-26)

`presets.ts` has two choices that combine: what to listen for (Settle, Everything, The sea, The
air, The order) and the sound world (Orchestra, Weather, Pure tones, Bells). Each world carries a
written reason per state, tied to what the storm shows for it (`docs/design/one-work-of-art.md`).
Harmony has a voice in every world, and while it sounds every other voice falls to
`LIBRARY_PARAMS.harmonyThin` of its level.

## The session's own voice (2026-12-26)

Mind, Heart, Body, Breath, Focus and program sessions are about a measure no state sound follows,
and the soundscape that used to carry it ships as silence. So those sessions were heard only when
alpha or theta happened to be up. `session-goal.ts` turns the session's own measure into 0..1 and the
library player plays one recorded voice for it (`AudioSettings.sessionSound`, mixer row "Session
goal"), with the same gate and timing as the state sounds. Null or stale (`feedback.watchdogS`):
silent. Free play, state training, Timer and Sleep have no goal voice.

## The first minute (2026-12-26)

Goal sessions learn the person's own start before their sound can answer: about a minute for Heart
and Mind, about three for a program. That silence is correct and looked broken. Now
`ui/session/opening.ts` puts it in words on screen (what is being learned, seconds until sound can
start, then how close the goal is), and two session cues (`src/cues`) say the same to closed eyes:
`listening`, once, when the session's signal is first measured, and `ready`, once, when its own sound
can start. They are ordinary cues: same limits, same settings screen, each with its own switch,
silent with the sound off. They play on a measured event, never on a timer.

## The calm eye (2026-12-26)

The sound reads one number from the storm on screen: `StormNow.eye`, 0 to 1, how open the model's own
eye is. As it opens, one voice leads (Harmony, else the session's goal, else the strongest state), the
others step back, everything is a little softer and the room is wider. In the Eye of the storm scene
the wall falls back by the same number. The eye starts no sound: silence stays silence, and the rain
sings no further than the measured lock. With no storm in view the scene opens by the lock alone, as
before. Because it follows what was drawn, it can differ slightly between devices; scores never read it.

## The night's recordings (2026-12-27)

In a sleep session the soundscape and the wake-up rise are real recordings (`library/beds.ts`). The core
still works out how much of each there should be (the gate, smart fade, the wake rise) and `SLEEP_MIX.bed`
sets their level; its computer-made versions, and the drops, stay silent.

## Sound packages (`packages.ts`)

The first choice about sound is one named package. A new user gets Storm to calm; anyone who had
already picked a sound, the Eye scene or a beat is on My own mix and hears what they chose. A package
is laid over the stored mix when a session sounds (`packageAudio`), so the mix is never overwritten.

- Journeys (storm, sea, falls, fireside) use one voice of their own in `LibraryPlayer`. It follows the
  trained state, the session's own goal, or in free play the strongest settling state
  (`journeyFollow`), and the storm's open eye completes it (`journeyDepth`). Sleep and Timer have none.
  Alpha is read over 10 dB (`journeyAlphaDb`), wider than its sound gate: on four real Muse 2 rest recordings
  the gate's own range was full for the whole eyes-closed minute, so the weather stopped moving.
- Add music (`packageMusic`) lets the orchestra's voice of a held state join a journey.
- Orchestra and Bells are the existing sound worlds with every state voiced.
- The heartbeat, drops, rewards and cues are the same in every package.
