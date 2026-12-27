# Storm view: what is measured, what is modelled, what is approximated

The session picture is a hurricane model, not a drawing of one. This page says what the model is, which
brain and heart measurements enter it and as which physical term, and where it is approximate.

Code: `docs/design/vortex-lab/storm/` (model, reference and graphics-chip versions, checks),
`app/src/viz/storm/` (inputs, view), numbers in `VIZ_STORM` (`app/src/viz/params.ts`).

## 1. The model

Three layers of air over a sea, after Ooyama (1969) and DeMaria and Pickle (1988), with rain that lags the
updraught (Emanuel 1993): a boundary layer that takes heat and moisture from the sea and loses momentum to
it, and two layers above. Air converging near the surface rises, rains, warms the column, lowers the
pressure and pulls in more air. The sea under strong wind cools. The surroundings are open.
Warm moist surface air is lighter than cool dry air, so air runs from the dry pools between showers into the
moist lines and rains there. That one term is what draws the rain out into spiral bands.

It runs on a square grid (128 cells of 6 km in the app), third-order time stepping of 12 s, on the graphics chip.
The graphics-chip version is checked against the plain reference to about 0.01% (`gpu-check.cjs`).

One second of measured session time is one storm hour. The storm has no clock of its own: it advances only
across session time the engine has measured, and stops when frames stop.

## 2. What emerges and what does not

Emerges from the equations, with nothing placing or shaping it:

- whether a storm forms at all, and how fast it strengthens or decays
- the eye, the ring of strongest wind and its radius, the pressure fall
- the spiral rain bands: how many, how long and how tightly wound
- where it rains, the outflow above, the lopsidedness under shear, the track under steering
- the cooling of the sea behind the storm

Not emergent, stated plainly:

- **The first swirl is pushed in.** Any confirmed rhythm pushes the wind toward a weak broad swirl (at most
  a few m/s, and only where the wind is weaker than that). Real storms also start from an existing
  disturbance. Without fuel or a cascade this swirl grows only to about 12 m/s in
  240 storm hours.
- **Cloud is a picture of the model's rain and moist air, not part of the physics.** Rain makes cloud
  tracers that the model's own winds carry; warm moist surface air makes thin low cloud. Low cloud rides the
  lower layer's wind. High cloud is kilometres deep and reaches into both layers, so it rides mostly the
  upper wind (0.7 to 0.3), and it thins where the upper air spreads apart. Cloud amounts are limited so heavy rain does not
  pile up without end. They feed nothing back. How long cloud lasts and how much rain makes it are chosen numbers.
- **Weak rain falls from separate cloud clusters.** The model gives how hard it rains in each 6 km cell. Hard rain, as
  in an eyewall, covers the cell; weak rain is assumed to come from clusters some tens of km wide that cover part of
  the sea, more of it the harder it rains (`rFull`). Where the clusters stand is a fixed pattern carried by the model's
  low wind and replaced over about nine storm hours, so a turning storm winds them into arms. The pattern is the same
  every time and is not a measurement; the rain, and the winding, are the model's.
- **No false eye.** The fixed pattern can leave a gap over the middle of a weak storm that looks like an eye. Where
  the model rains much harder than about 50 km around, a second, finer pattern fills the gap with smaller clusters,
  more of them as the rain grows (`kMid`), until the centre has deepened to winds of about 8 to 13 m/s. From there on
  an eye is the model's own.
- **A young storm starts with small, low cloud.** The lightest rain comes from many small clouds, which gather into
  fewer, larger clusters as it grows. Where air rises but rains little it makes low cloud (`kLow`); only harder rain
  reaches the ice and makes high cloud (half of it at `rDeep`). The order is what real storms do; the numbers are chosen.
- **Two chosen numbers behind the bands.** How much lighter moist air is: 0.15 of its excess of heat and moisture
  counts as lightness (`buoy`; the rest is latent and weighs almost nothing). And light wind still draws heat from the
  sea through gusts too small for the grid, as if 4 m/s stronger (`gust`). Bands come out for a wide range of both;
  the values set how fine and how strong they are. Cold air falling out of rain is not modelled.
- **Spiral arms and showers.** Bands narrower than about 30 km are not resolved. Along the model's arms of warmer,
  moister surface air, showers too small for the grid are assumed to rise where that air is over 0.3 K above its
  surroundings (30 to 50 km around) and the surface wind is organised (from 8 m/s, fully at 17): they add low cloud, a third as much high cloud, and stand out of the shield.
  Fair-weather cloud gathers along the arms and clears between them. The arms are the model's; that showers follow
  them, and how much cloud each makes, is a chosen rule. They feed nothing back.
- **Light on the cloud is worked out, the heights are inferred.** The model has no cloud-top height. High cloud
  is placed near 10 to 16 km, higher where cover is thick and rain is hard; low cloud at 1 to 7 km. The sun's direction
  is fixed. From those heights come the shading, the shadows (into the eye too) and the darker gaps. How white
  a cloud is follows from its thickness.
- **Fine cloud grain is an approximation.** Detail smaller than a 6 km cell is two fixed patterns, heaped tops
  where it rains and drawn-out ice elsewhere, looked up at the place the model's wind carried the air from, so
  they flow and stretch with the wind. Where the wind has drawn them finer than about one and a half times, they are
  smoothed away, as mixing does to real cloud; without that a strong storm shows threads like scratches. Where cloud is, and how it is drawn out, is the model's; the grain itself
  is not resolved convection.
- **The sea shows the wind by a drawn ruffle.** Where the model's low wind blows, the sea is drawn with a
  faint fixed pattern carried by that wind. Still air draws nothing. It makes a weak swirl visible before any
  cloud forms. The wind is the model's; the pattern is not waves.
- **Its colours are a satellite's, not the look's.** Sea and cloud are the same in every look of the app.
- **The eye clears by a rule about warm air.** The model's eye is calm and rain-free on its own. In the
  picture, cloud evaporates where the model's lower layer is pressed thin (its warm core), fast in the
  centre of a strong storm and hardly at all in a weak one. The warm core is the model's; the evaporation
  rate is a chosen number. A three-layer model has no sinking air in the eye to do this itself.
- **Three layers, not a full atmosphere.** No ice, no separate rainbands microphysics, no land. Bands are
  coarser than in a satellite picture.
- **The mapping from brain to storm is a design choice.** Section 3 is a metaphor made consistent, not a
  claim that the brain is a storm.

## 3. Inputs

Every input is a measured value or null. A null input adds nothing. No input sets the eye, the ring, the
spiral or the wind directly.

| Measured | Physical term | Timescale |
| --- | --- | --- |
| Brain-heart link (the engine's link frame `sst`, spec 13.1; else the strongest brain-heart coupling beyond chance), heart rhythm coherence, delta or theta above background | Heat of the sea (fuel) | 4.5 s |
| Delta, theta, prefrontal oxygenation | Depth of the warm water (how long the fuel lasts under strong wind) | 3 s |
| Octave cascade beyond chance (3 or more confirmed members) | Spin of the Earth under the storm, and how well wind draws heat from the sea | 3 s |
| Golden ratio cascade beyond chance (3 or more confirmed members) | Lower eddy viscosity: less is mixed into the centre, so an eye can open | 3 s |
| Any confirmed rhythm | The first weak swirl | 1.5 s |
| Alpha above background at the back pair (TP9, TP10; the front pair only when neither is usable), full at 9 dB | Moisture of the middle air | 3 s |
| Alpha frequency | Width of the first swirl | 3 s |
| 20 to 30 Hz | Wind shear, and drier middle air | 1.5 s |
| Gamma, only where the muscle band is quiet | Colder storm top | 3 s |
| 12 to 15 Hz at the frontal pair | The storm's travel, and wind over the sea stronger on one side | 1.5 s |
| Frontal alpha asymmetry | Turn of its path | 1.5 s |
| Left-right phase locking beyond chance | Coupling between the layers (upright storm) | 1.5 s |
| Front-back phase locking beyond chance | Faster radiative cooling (ventilation) | 1.5 s |
| Slope of the background spectrum | Eddy mixing (flat is more) | 3 s |
| The heart's 0.1 Hz wave from the link frame (`mayer_cos`, sized by its share of heart power); else breath phase and the breathing wave in the heart rate | A swing of up to 10% in sea-to-air exchange, in real time | live |
| Head movement, artifacts | Surface drag (rough ground); patchy air pauses | 1.5 s |
| Unorganised activity per electrode and band | Small patches of warmer or cooler air round the storm | 1.5 s |

The levers are kept apart: only the first row heats the sea. The sea at rest is already 12 K over the resting
air, so every confirmed rhythm can grow a weak storm. Steady test storms, with alpha present
(`storm-truth.mjs`'s steady signals, full fuel from theta, cascades at 0.9):

| Signals | Wind | Eye number (3c) |
| --- | --- | --- |
| Alpha at 0.3, no fuel, no cascade | 6 m/s at 160 h | 0 |
| Alpha at 0.7, no fuel, no cascade | 11 m/s at 240 h | 0 |
| Alpha at 1, no cascade | 23 m/s at 160 h | 0 at 60 h, 0.8 at 160 h: a small eye |
| Both cascades, no fuel | 23 m/s at 240 h | 0.1 at 100 h, 0.8 at 240 h |
| Fuel alone | 22 m/s at 160 h | 0.2 at 100 h, 0.7 at 160 h: a small eye |
| Fuel and golden cascade | 21 m/s at 160 h | 0.7 at 100 h and at 160 h |
| Fuel and octave cascade | 36 m/s at 100 h, a hurricane | 1.0 |
| Fuel and both cascades | 38 m/s at 100 h, a hurricane | 1.0 |

Steady alpha can open a small eye by itself, because moist air lets the storm gather. The octave cascade gives the
storm its strength. The golden cascade opens the eye earlier and wider: with none, large eddies mix cloud and rain
into the centre. The two numbers that set this, 6 times the model's own mixing with no golden cascade and 2 times
with a full one (`VISC_NO_PHI`, `VISC_PHI`), are chosen. Below about 2 the storm grows ragged and weaker again.

Checked on four Muse 2 recordings of two people (a minute with eyes closed, then a minute with eyes open). Alpha at the
back pair ran 7 to 9 dB with eyes closed and 0 to 4 dB with eyes open, and about 0 to 1 dB at the forehead, which is why the
forehead is left out. With the eyes-closed minute repeated to four minutes, an eye opened in three of the four after
two to three minutes (eye number 0.1 to 0.7). The fourth lost contact for a fifth of the time and stayed closed.
Adding a golden cascade of 0.6 with the moderate theta that comes with one opened it in all four (0.2 to 0.9). With eyes open, or after
the single minute as recorded, no eye opened. No person in them produced a golden cascade; that part is added by hand.

## 3c. The calm eye the sound hears

`eye.ts` reads one number, 0 to 1, from the model's wind and rain: a strong enough ring (average wind 8 to 28 m/s, so a small storm's eye calms less than a hurricane's),
times a calm centre, a dry centre and rain on all sides. A tropical storm can open an eye, not only a hurricane.
When the centre fills with rain the number falls. The limits are chosen numbers, set beside the pictures of one
recorded simulator session and one test hurricane.

Golden ratio alignment is always read beside octave alignment and the chance level; both cascades count
only by their excess over chance from the same procedure.

## 3a. When the storm is shown

The engine reports four times a second. Each report's quarter second is played out evenly until the next one
arrives (`pace.ts`), about a quarter of a second behind the measurement, so the storm moves in every drawn
frame. Pacing decides only when measured time is shown: the steps, their inputs and their order are the same.
Cloud is drawn on between cloud passes by the model's own winds. When reports stop, the storm plays what was
measured and stands still.

When frames come late the picture is drawn less often on a fast screen, then coarser, and finer again once
frames are even. The model's steps are never thinned. `app/src/viz/test/storm-bench.mjs` measures all of this
in a real Chrome window.

## 3b. When the device cannot keep up

The storm must advance one storm hour per session second. If the browser has no graphics chip (it draws in
software), or the storm had to skip more than 30% of the session time in a 6 second window even after the
picture was drawn coarser, the older drawn vortex is shown instead. That fallback is a drawing bound to the
same measurements, not this model, and must be described as such.

## 4. Left out on purpose

Lightning, vorticity confinement, forcing the wind toward a Holland or Rankine profile, and setting spiral
pitch, eye size or eye sinking from a metric. Each would place a feature instead of letting it form.

## 5. Checks

- `app/src/viz/test/storm-truth.mjs`: changes one signal at a time and times how soon the picture answers.
- `app/src/viz/storm/eye.test.ts`: the number the sound calms by is open only for a strong closed ring with a dry still centre.
- `gpu-check.cjs`: graphics chip against reference with every input on.
- `app/src/viz/storm/inputs.test.ts`: null gives rest; each lever acts only on its own term; determinism.
- `app/src/viz/test/storm-check.mjs` (alpha for 240 storm hours): the real view with fixture frames: nothing measured is a still
  picture; alpha alone is never a hurricane; fuel with both cascades forms one; frames stop and the picture
  freezes; no WebGL shows the fallback.
