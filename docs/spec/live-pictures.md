# The live pictures beside the storm

Brain, Spiral, Water and Aurora stand on one stage (`app/src/viz/live`) and draw one measured state
(`measures.ts`). They obey `docs/design/one-work-of-art.md`: same colours, same gate and time constants as
the sound, height is frequency on a log scale, no light without a measurement, no motion without new frames.
Presentation numbers are in `VIZ_LIVE` (`app/src/viz/params.ts`).

## What each shows

| Signal | Brain | Spiral | Water | Aurora |
| --- | --- | --- | --- | --- |
| Band power at each sensor | Light on the cortex under it | Whole spectrum as the stair's width | Tint at the pool's edge | Curtain brightness, left ear to right ear |
| Confirmed rhythm | Waves on the cortex; field lines for any band through the gate | Bright ring with waves | Ripples from each sensor | Moving folds |
| Golden chain | Gold spiral | Gold star | Gold spiral | Gold arches |
| Octave chain | Violet rings | Violet column | Violet rings | Violet arches |
| Heart, brain-heart link | Coral light from below | Coral rings at the foot | Coral ring a beat | Coral light on the sea |
| Breath | Size of the whole, 3% | Size, 3% | Size, 3% | Height of the horizon |
| In the flow, sync, blood oxygen | Lines over the top, ear to ear, forehead | Not shown | Tints | Tints |
| Head tilt | The brain tilts | Not shown | Not shown | Not shown |

Golden and octave are drawn only while the engine's own state holds, which already includes the chance
comparison. The numbers beside chance are in the readouts at Full data and on the other pages.

## What is measured and what is drawn

- **Four sensors.** The Muse measures at TP9, AF7, AF8 and TP10 only. Light between and away from them is an
  estimate that fades with distance (wider for slow bands). It is not source localisation.
- **The field.** One radial current dipole is placed under each sensor for each band, as strong as the rhythm
  measured there. The lines are traced through the sum of the four in free space, with no skull or skin. Their
  shape follows the field law; that the sources are there, and only there, is assumed.
- **The waves.** Frequency and strength are measured. They are drawn 16 times slower, so that even
  45 Hz passes a point under 3 times a second. All four sensors start a wave together: the phase
  between sensors is not measured here, so where waves meet is geometry, not brain connectivity. The
  lengths of the waves are chosen: slow is long, fast is short.
- **One gate with the sound** (`audio/band-gate.ts`), read at each sensor. A band that passes on power alone, without a
  confirmed peak, is fully lit and has its field, but no waves: it has no measured frequency. Power the gate does not
  let through glows at 30%.
- **The brain's form** is made from formulas. It is a likeness, not a scan of the person.
- **Water's head outline** is a drawing, shown only while a sensor measures, so the pool reads as a head seen from above.
- **Upright screens:** Brain and Spiral come closer, and the stair is drawn 1.45 times taller, so both fill a phone.
- **Aurora:** the width, folds and rays of a curtain are a drawing. Brightness, place, height and speed are measured.

## Explaining themselves

Words stay off the picture. The Picture sheet gives each one two lines (what you are looking at, what changes when
you relax or focus) and one colour key for all. The name under the phone picture wears its signal's colour while the
state holds. "Relax" means more alpha and "focus" more beta: the usual direction, and only what is measured is drawn.
