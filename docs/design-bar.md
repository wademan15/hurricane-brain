# Cohereah design bar

Every screen is scored against this list before anyone shows it to the owner. A screen passes only when every item in sections 0 to 15 is a yes. One no is a fail. The gate thread ("Hold every screen to a premium bar") does the scoring at phone size first (412 x 915, Pixel 7), then laptop (1366 x 768).

The engine rules in `CLAUDE.md` still win: measured or null, no idle animation, gentle sound, no medical claims. The immersion rule also holds: no hedges or evidence labels on immersive screens. Explanations live in Info mode.

## What the competition does

Sources are the published store listings, teardown articles and studio case studies linked at the end. The capture tools available to the gate could read these pages but could not download their screenshots, so the notes below come from the written descriptions, not from pixel comparison.

| App | What makes it feel premium | What to take |
|---|---|---|
| Oura | One idea per screen ("One Big Thing"). Three tabs. Three levels of data: a glance (ring, colour), a focused metric, then deep trends. Colour of the screen shifts with the body. | Progressive disclosure. A glance layer with one number and one shape. |
| Endel | Almost no words. One generative visual fills the screen and is the product. Controls are small and get out of the way. | The live visual is the hero. Chrome fades. |
| Calm | First screen is atmosphere and one question. Dark blue gradients, slow pace, one clear primary action. | First run is a mood and one action, not a form. |
| Headspace | One friendly shape language everywhere. No pure black, no pure white, no grey. Slow transitions (400 to 800 ms). | A single shape language. Tinted neutrals. Slow eased motion. |
| Muse | Bottom tabs (Health, Me, Train). Cards with one big score each (81, 9.4 Hz). Personal greeting. | Big tabular numerals with a unit. Three tabs, not eight. |
| Apple Mindfulness / Health | One blooming shape, a time, a single button. System-grade type and spacing. | Restraint. The shape breathes because the measurement does. |
| FlameInMind | Rich maths (phi and octave ratios, brain and heart link). Reviewers call the interface difficult to navigate. | We win here by being the beautiful version of the same depth. |

## The checklist

### 0. Data is the hero (checked first)
- [ ] This is a biofeedback instrument. The beauty of every live screen comes from drawing the measurement itself, never from an ornament beside it.
- [ ] The full data view shows, at once: the spectrum with every confirmed peak marked, the golden ratio pair and the octave pair labelled and lighting up when aligned, live EEG per sensor, band power over time, heart rate and HRV, and signal quality.
- [ ] Golden ratio alignment is drawn as a cascade, exactly as the engine reports it (spec 8.3 to 8.5): every member peak marked, each step linked and labelled (x 1.62 for golden, x 2 for octave), the count of locked steps, the hold time, and a forming step shown differently from a locked one. Never a single pair standing in for the cascade. Golden and octave cascades are drawn separately and can show together.
- [ ] Golden ratio and octave each show their own chance level, drawn as the floor of that bar or number. Never one shared chance figure.
- [ ] The spectrum has a vertical scale in dB with its unit and the fitted background drawn. Waves carry a 1 s and a 50 µV scale mark. Every number on screen comes from an engine frame, never typed in.
- [ ] Each theme is judged first on the two common states: one confirmed peak with no cascade, and no confirmed peak. Then on a locked cascade.
- [ ] The person chooses the density. One control, the same on every screen, runs from a calm view (one visual driven by the data) to the full data view. The default is rich data.
- [ ] The calm view is still data: every movement in it maps to a measured value. Nothing decorative moves.
- [ ] Home and results lead with the person's own data (last session alignment over time, their peaks, their week), not with illustration.

### 0b. Themes and simulator
- [ ] Every look is a real theme in the app, chosen from one theme selector in settings. A look is judged in the running app, never from a mock-up.
- [ ] Simulator mode runs every screen without a headset by feeding a recorded or synthetic session through the real engine. It is clearly a preview, and nothing in it moves except from that fed signal.
- [ ] Each theme passes every section below on its own. A theme that fails is not offered in the selector.

- [ ] Themes are not skins of one layout. Across the set there are at least three structurally different live layouts.
- [ ] No measured-looking data appears before a headset or the simulator is streaming.

### 1. Typography
- [ ] At most two type families on a screen (one display, one text), plus tabular numerals for data.
- [ ] One type scale, five sizes or fewer per screen. No size that is not on the scale.
- [ ] The most important thing on the screen is at least 2x the size of body text.
- [ ] Body text is 15 px or larger on phone. Captions, chart labels and axis ticks never below 12 px.
- [ ] Uppercase labels have letter spacing of 0.08 em or more. Nothing else is uppercase.
- [ ] Numbers that change use tabular figures so they do not jitter.
- [ ] No orphaned single words on a line in headings. No text clipped or ellipsised.

### 2. Spacing and grid
- [ ] Every gap is a multiple of 4 px, taken from the spacing tokens.
- [ ] Side gutters are 20 to 24 px on phone and identical on every screen.
- [ ] Space between groups is at least 2x the space inside a group.
- [ ] Everything aligns to one of at most two vertical axes (edge or centre). No near misses.
- [ ] At least 30 percent of the screen is empty at rest.

### 3. Colour and contrast
- [ ] One accent colour per screen, used for at most one or two things. In the default look that accent is the brand gold.
- [ ] Neutrals are tinted toward the palette. No pure #000, #fff or flat mid grey.
- [ ] Text contrast is 4.5:1 or better, large display type 3:1 or better.
- [ ] State is never shown by colour alone (shape, position or a word backs it up).
- [ ] No more than three hues visible at once, apart from the live visual itself.

### 4. Depth, light and materials
- [ ] One light source, used consistently (highlights on top edges, shadows below).
- [ ] At most three depth levels: ground, surface, floating control.
- [ ] Shadows are soft, large and tinted with the background hue. No hard grey drop shadows.
- [ ] Glass or blur is used only over a moving or rich background, never over a flat one.
- [ ] No 1 px grey box borders as the main way of separating things.

### 5. Illustration and graphics
- [ ] The headset is a refined rendering: correct Muse silhouette, band thickness, ear pieces, the four sensors in the right places. Never circles standing in for a device, and never a closed loop: the Muse is an open band.
- [ ] Every icon comes from one set with one stroke weight and one corner style. No emoji as icons.
- [ ] The live visual has real depth: layered gradients, glow or particles. Not flat primitive shapes.
- [ ] Nothing looks like a placeholder. If a graphic is not finished it does not ship.
- [ ] Graphics hold up at 2x and 3x pixel density with no blur or stair-stepping.

### 6. Motion
- [ ] Everything that moves is driven by a measured value or by the person's touch (engine rule 1).
- [ ] Every theme ships a binding table: each visual property that moves, and the measured field that moves it.
- [ ] Transitions between screens take 300 to 600 ms with an ease-out curve. Nothing snaps and nothing bounces more than 2 percent.
- [ ] Live values glide (smoothed over at least 300 ms). No flicker or jumps.
- [ ] Reduced motion is respected.
- [ ] 60 frames per second on a mid-range Android phone during a live session.

### 7. Micro-interactions
- [ ] Every tappable thing has a pressed state that responds within 100 ms.
- [ ] Touch targets are 48 px or larger with 8 px between them.
- [ ] The primary action sits in the bottom third, within thumb reach.
- [ ] Waiting never shows a bare spinner. It shows what is happening (finding the headset, sensors settling).
- [ ] Errors say what to do next in one short line and stay in the same visual language.

### 8. Copy
- [ ] The calm view and first run have 12 words or fewer, not counting numbers and the logo. The full data view may carry up to 30 words of labels.
- [ ] One primary action per screen, named with a verb of one or two words.
- [ ] No paragraphs, disclaimers, evidence labels or hedges outside Info mode.
- [ ] No jargon without Info mode behind it. No exclamation marks.
- [ ] Nothing is watered down. No warnings, safety asides or "consult a professional" lines anywhere in the app flow. The app speaks with confidence about what it measures.
- [ ] Golden ratio alignment always appears with octave alignment and the chance level (engine rule 3).

### 9. Brand
- [ ] The wordmark is the final kit (`/mnt/project-files/brand/cohereah/logo-final/`): Raleway Light capitals, HERE in gold, the gold point in the O. Never retyped in another face, recoloured or squeezed.
- [ ] Clear space around the wordmark is at least the height of the O.
- [ ] Below 120 px wide the icon replaces the wordmark.
- [ ] The app icon, splash, first screen and live screen feel like the same product.

### 10. Info mode
- [ ] One (i) control, in the same place on every screen.
- [ ] With Info mode on, tapping any element explains it in two sentences or fewer, in a sheet that matches the screen.
- [ ] With Info mode off, no explanatory text is visible anywhere.
- [ ] Caveats and evidence notes exist only here and in Learn.

### 11. Phone-first fit
- [ ] The whole screen works at 360 x 740 with no scrolling needed to reach the primary action.
- [ ] Nothing sits under the status bar, the gesture bar or a notch.
- [ ] It works one-handed. No important control in the top corners.
- [ ] Landscape and laptop are designed layouts, not a stretched phone.
- [ ] Text stays readable at arm's length in a dim room and in daylight.

### 12. Intuitive
- [ ] A new person goes from opening the app to live feedback in under one minute, with no reading.
- [ ] Every screen answers "what do I do now" with one obvious control.
- [ ] Nothing needs a tutorial. If a control needs explaining, it is redesigned.
- [ ] Back, stop and home are always reachable in one tap and always in the same place. Controls do not move between calm and full data.
- [ ] Chooser cancelled, bad fit, headset lost and an empty Home each have a designed state in every theme.

### 13. Informative biofeedback
- [ ] Within three seconds of looking, the person can tell if they are moving toward or away from the target.
- [ ] The visual and the sound say the same thing at the same moment.
- [ ] One primary signal per screen. Secondary numbers are small and stay out of the way.
- [ ] A change in the measured value is visible within one second, smoothed, never jumpy.
- [ ] Poor signal looks different from a poor score, so nobody trains on noise.

### 14. Fun
- [ ] The first thirty seconds contain a moment of delight caused by the person's own brain or touch.
- [ ] Reaching a state is rewarded with something that feels earned: the visual blooms, the sound warms.
- [ ] Progress is visible across sessions (streak, a personal best, something that grows).
- [ ] It is an instrument made engaging, not a game. No points popping up, no cartoon rewards, nothing that feels dangerous.

### 15. Sound
- [ ] Every sound is musical: tuned intervals, soft attack (50 ms or more), long release, a warm timbre with gentle harmonics. No raw sine, square or saw tone on its own.
- [ ] Everything sounding at one moment belongs to one harmonic series or one just chord on a shared root. Measured on short windows (2 s): spectral peaks within 10 cents of whole-number ratios, and Plomp-Levelt roughness under 0.1. No two sounds in the app sit on unrelated pitches.
- [ ] The root moves rarely and by musical intervals, never as a slow sag or climb.
- [ ] Characters are measurably different from each other, and level within 2 dB of each other.
- [ ] There is space in the sound (reverb or a soft pad bed), so it never feels dry or clinical.
- [ ] State changes are slow changes in a continuous sound (engine rule 5). No beeps, chimes, clicks or sudden level changes.
- [ ] No binaural, monaural or isochronic beating (engine rule 6).
- [ ] Alpha training, the golden ratio chord, the octave chord, the breath guide and the heartbeat each sound good alone and together, on phone speakers and on headphones.
- [ ] Loudness is level across all sounds, with no clipping and no pumping. Twenty minutes of listening is pleasant, not tiring.
- [ ] Silence when there is no confirmed peak (engine rule 2) fades out gently, never cuts.

### 16. The squint test (final judgement)
- [ ] Shrunk to a thumbnail beside Oura, Endel and Calm, it does not look like the cheap one.
- [ ] A stranger can say what the screen is for in three seconds.
- [ ] There is one thing on the screen someone would want to screenshot.

## Scoring

Score each section 0 (fails), 1 (passes with flaws) or 2 (clean). A screen ships at 29 of 32 or better with no zeros. Sound is scored by listening to a rendered session, not by reading the code. Results are logged per screen in `/mnt/project-files/design-bar/`.

## Sources

- Oura: https://instrument.com/work/oura-app and https://9to5google.com/2025/10/20/oura-app-redesign/
- Endel: https://screensdesign.com/showcase/endel-focus-sleep-sounds and https://ixd.prattsi.org/2026/02/design-critique-endel-ios-app/
- Calm: https://screensdesign.com/articles/calm-onboarding-design/
- Headspace: https://blakecrosley.com/guides/design/headspace and https://www.figma.com/blog/building-a-design-system-that-breathes-with-headspace/
- Muse: https://choosemuse.com/blogs/news/whats-new-in-the-muse-app-smarter-dashboard-for-brain-health-and-mental-fitness and https://apps.apple.com/us/app/muse-brain-health-sleep/id849841170
- Apple Mindfulness: https://apps.apple.com/us/app/mindfulness/id1560383515
- FlameInMind: https://apps.apple.com/us/app/flameinmind/id1257645702
