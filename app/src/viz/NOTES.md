# Visualizer notes and handovers

Things the visualizer needs from other roles. The visualizer does not edit these areas.

## For the signal architect

1. **Parameter table (spec section 14).** CLAUDE.md rule 9 says provisional numbers live there. The
   visualizer's constants are all in `app/src/viz/params.ts`. Please add these rows, or say they are
   presentation constants that can stay in `params.ts`:
   - `VIZ_SMOOTHING.RAMP_S` 0.5 s: the declared smoothing between a measurement and the picture (rule 2.8).
   - `VIZ_SMOOTHING.SLOW_STALE_S` 1.0 s and `HEART_STALE_S` 2.5 s: when the picture treats frames as no data.
   - `VIZ_SMOOTHING.PULSE_S` 0.6 s and `PULSE_MIN_INTERVAL_S` 0.34 s: the heartbeat pulse.
   - `VIZ_SMOOTHING.BEAT_EXPIRY_PAD_S` 2.0 s: the eye wall's beat interval reads "not measured" once no beat has arrived for this long plus the last interval (or the heart frame is stale).
   - `VIZ_MAPPING.*`: rotation rate per Hz and its cap, dB for full brightness, pitch range, eye and
     combined-state hold time constants, symmetry offset, swell amplitude, pulse gain.
   - `VIZ_PHOTOSAFE.*` (3 Hz flicker limit, texture feature sizes) and `VIZ_REDUCED_MOTION.*`.
2. **Open decision D1.** `HurricaneView` now takes `chance: 'a' | 'b'` (default `'a'`) and reads
   `excess_a` or `excess_b` itself for winding, rings and the combined-state strength.
3. **Hemisphere symmetry needs one field.** `hemispheres[]` has one entry per track and the binding
   table says "hemisphere match" without saying which. The visualizer uses the entry for the dominant
   track (`hemispheres[track=dominant].match`). If a summary across tracks is wanted, the engine should
   provide it as a field. The visualizer will not average it privately.
4. **Rotation reads `tracks[].freq` (latest window), not `freq_integrated`.** The table says "frequency of
   the strongest confirmed track". Say so if you meant the integrated frequency.
5. **Left and right match.** The binding still reads `hemispheres[].match`, which includes
   `locking_excess`, and the review in spec 9 shows that this is inflated by the shared reference. The
   readout now says so ("frequency and balance; locking is inflated by the shared reference").
   When the engine adds locking that excludes zero lag, or a `match` without the zero-lag locking,
   tell the visualizer and the binding will move to it.
6. Arms are drawn only for cascade members whose state is `confirmed`. `fading` tracks are not drawn.

## For the app engineer

- **Remove the chance-B swap** in `ui/session/hub.ts` (`swapToChanceB`) for the visualizer: pass
  `chance={settings.chanceDriver}` to `HurricaneView` and hand it the unmodified frames. The readout
  needs the original `excess_a` and `excess_b` to show both. (Audio still reads `excess_a`; ask the
  sonification engineer before dropping the swap for audio too.)
- **Reduced motion**: `HurricaneView` takes `motion: 'auto' | 'full' | 'reduced'` (default `auto`,
  which follows `prefers-reduced-motion`). If the settings screen has its own reduced-motion switch,
  pass `motion={settings.reducedMotion ? 'reduced' : 'auto'}`.
- **Readout placement (review M5)**: set `--hb-readout-top: calc(var(--tap) + 16px)` (or whatever
  clears `.live-top`) on the live screen, or pass `readoutClassName`. The readout's z-index is
  `--hb-readout-z` (default 5).
- **Announcements**: `HurricaneView` announces state changes politely, after they have held for 2 s.
  If the app already has its own guidance live region, consider `announce={false}`, or let
  eyes-closed mode keep it on.
- **Technical names (review m12)**: hidden by default, with a toggle in the readout. Use
  `showFieldNames` to tie it to a setting.
- **Restyling**: every colour, font and size is a CSS custom property (README, "Theme tokens"). Set
  them on `:root` or a wrapper; no code change in viz needed.

- `VIZ_SMOOTHING` should be shown in settings (read-only is fine) and written into the session record (rule 2.8).
- `HurricaneView` and `SpectrumView` take a `FrameSource` (`subscribe(listener) => unsubscribe`). The
  engine worker wrapper should implement it. Both views fill their parent, so give the parent a height.
- The picture is never needed to understand the state (many users have their eyes closed). The
  component's `aria-label` carries the calm message. Training text and sound must carry the state on their own.

## For the skeptic

- The fake test at the visual layer: with confirmed tracks and no cascade the picture is bands only, with
  no spiral and no ring (unit-tested). Whether a spiral ever forms from shuffled or synthetic noise is
  decided by the engine's cascade output, so the end-to-end fake test has to run engine plus bindings
  on recorded noise. `computeVisualState` is pure and can be driven from a recorded frame stream for
  that purpose.

## Not verified

- Frame time on real GPUs. Only SwiftShader (CPU) was available here; see README "Performance".
- WebGL1 fallback path: the shader is GLSL ES 1.00 and runs under WebGL2 here, but a real WebGL1-only
  device was not tested.
- Context loss and restore: exercised in Playwright with WEBGL_lose_context (passes), not on a real device.
- The combined state's `for_s` is assumed to reset to 0 when `both.active` turns false (frames.ts says
  "seconds in the current combined condition"). The visual only reads it while active.

## Vortex view: what it needs from the solver (2 December 2026)

For whoever owns `docs/design/vortex-lab/vortex.js`. The view works with the API as it is; each of
these would remove a workaround or let a spec row be bound.

1. **A presence input to `draw`.** `u_pres` is fixed at 1 and `draw` takes no state, so the view
   cannot fade the picture to calm on a declared ramp. Today: members ramp to zero height, then the
   rings and skins disappear in one frame; frames stopping is shown with a CSS veil over the canvas.
2. **`reset()`.** Done in the solver; the view calls it for a new session clock, an unmeasured gap
   and a return from a hidden tab.
3. **`destroy()` loses the context, so the canvas cannot be reused.** The view builds a new canvas
   each time. A `dispose()` that deletes its GL objects without `loseContext` would allow reuse.
4. **Stable member identity.** Done in the solver: wave phases are keyed by `members[].id`.
5. **Inputs the spec's variable table has and the drive does not** (so not bound today): hemisphere
   `match` and `balance` per member (the `m = 1` forcing), `depth.lrtc` (moisture memory), the band
   edges in force (`slow.band_edges`; the solver's are fixed at 1, 4, 8, 13, 45 Hz), a per-electrode
   fog `1 - g_e`, and a gate that pauses the arm sources while `fast.artifact` is true (paddles are
   paused by zeroing `xi` and `heat`; sources cannot be paused without stopping the mean flow).
6. **More than 8 members.** The output shader takes 8 rings and 8 sources; further members still
   act on the flow but are not drawn as rings.
7. **Reduced motion.** The spec asks for the fields drawn from a time average
   (`vortex.reduced_avg_s`). The solver has none, so the view does what the gallery does and
   advances the fluid by 0.35 of each step's session time.
8. **Cost.** One step is 42 full passes of 256 x 768. Stepping a rested fluid under an empty drive
   is skipped by the view; a cheap early-out in the solver would be better.
9. **`sampleDrive` has two `heat` keys** in its returned object (lint: duplicate key). Harmless.

## Vortex view: for QA and the skeptic

`app/e2e/fake-test.mjs`, `fake-dwell.mjs` and `ui-verify.cjs` find the live picture by
`.hb-hurricane`, its calm text by `.hb-calm-message` and tap readouts by `.hb-readout`. The vortex
view keeps the first two class names so screenshots and the calm reason still work. It has no
`.hb-readout` panel: a tap selects the nearest confirmed ring, labels it on the picture and names it
in `[data-testid="vortex-selected"]`; the same tap again clears it; a tap on no ring names nothing.
`inspect()` in `fake-test.mjs` and `fake-dwell.mjs` reads that (and `.hb-readout` when the fallback
is showing). `ui-verify.cjs` still taps the picture and checks `.hb-readout` against the Eyes closed
button; with the vortex there is no such panel, so that check passes on null and proves nothing. On a machine that
draws with software graphics the app switches to the fallback hurricane within a few seconds, and
there the old selectors all still apply.
