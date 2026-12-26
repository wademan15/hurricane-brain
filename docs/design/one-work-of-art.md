# One work of art

The shared language of Cohereah. A brain or heart signal has one identity, and it keeps it in the
hurricane, in every other visualizer, in the sound and on every screen. If you learn it once, you know
it everywhere. Anyone building a picture, a sound or a screen starts here.

Builds on `docs/spec/storm-inputs.md` (what drives the storm), `docs/spec/vortex-physics.md` (radius),
`app/src/audio/library/catalog.ts` (sound timing) and the rules in `CLAUDE.md`.

## The idea

**The app is one storm, seen from the side and from above, and you are its climate.** The body is the
sea. The brain is the air over it. The golden ratio and octave cascades are what organise that air.
When they line up over a warm sea, the noise winds itself into a wheel with a still centre. That still
centre is the state you came for. Everything the app shows, plays or says is part of that one sentence.

## Six laws

**1. Frequency is altitude.** Slow rhythms are low, deep, wide and far out. Fast rhythms are high, small
and near the centre. So: delta at the bottom of a chart, on the outer ring, in the lowest register;
gamma at the top, at the inner ring, in the highest register.
*Why:* it is already true three times over. Low notes are long waves. A vortex turns slowly at its rim
and fast at its core. In our storm the slow bands heat the sea and gamma chills the cloud tops. One
direction, so the eye and the ear never disagree.

**2. A ratio is a distance.** Space by the logarithm of frequency. An octave is always the same step and
a golden step is always the same, shorter step (0.69 of an octave), on a ring, on an axis or in pitch.
*Why:* a cascade is a pattern of equal steps. Only on a log scale do equal ratios look and sound equal.
This is what makes a cascade visible at all, and it lets the picture show it without a label.

**3. One signal, one colour.** The table below. Gold belongs to the golden ratio and nothing else.
Violet belongs to the octave and nothing else. A look may change the shade, never the family.
*Why:* gold has to mean something when it appears. If alpha is also gold, the reward is on screen all
session and says nothing.

**4. Absence is absence.** Not measured means no light, no motion and no sound, and a dash for a number.
Measured but weak is dim, not missing.
*Why:* the calm of this app is that it never pretends. Darkness and silence are part of the
composition: they are what the state arrives out of.

**5. One gate, one breath of time.** A state is on at strength 0.12 and off below 0.06. It arrives with a
0.9 s time constant and leaves with 1.4 s. Light, sound, the hold clock and the visualizers all use
those numbers, from `LIBRARY_PARAMS`. Nothing snaps and nothing beeps.
*Why:* when a note, a glow and a word arrive together they are felt as one event, and the person
believes it. A few hundred milliseconds apart they are three widgets. Leaving is slower than arriving
so a wobble does not feel like a punishment.

**6. The body moves everything; the mind shapes it.** Breath is one slow swell shared by picture and
sound, in the same phase, at most 10%. The heartbeat is one small pulse. Cascades and bands change form,
colour and structure. Movement and noise roughen the surface.
*Why:* breath is the one rhythm here a person can steer directly. If sea, light and music all lean the
same way on the in-breath, the person is inside the piece instead of watching it.

## The signals

Colours are the dark-screen values; light screens use darker shades of the same families
(`app/src/ui/signals.css`). Instruments are defaults. The person may choose another sound, so register,
place and timing carry the meaning, never the instrument alone.

| Signal | What it is in the storm | Colour, and why | Hurricane | Other visualizers | Sound (default) | Screens |
| --- | --- | --- | --- | --- | --- | --- |
| Delta | Deep warm water | Deep-water blue `#5C8CF0` | Sea heat, warm layer depth | Outermost, slowest, largest | Lowest register, organ | Lowest line or first bar |
| Theta | The lit sea surface | Surface blue `#3FB4E8` | Sea heat, warm layer depth | Second ring | Low register, harp | Above delta |
| Alpha | Moist middle air; also **home**, the reference for everything | Sea-glass teal `#3FD0B4`, the middle of the scale | Moisture; its frequency sets the first swirl's width | Middle ring, the anchor others are spaced from | The tonic: every voice is tuned to this person's own alpha, piano | Middle line, drawn a little heavier |
| Beta | Wind | New-leaf green `#A3D65C`, active, and clear of gold | Wind shear: tilts and tears | Streaks, faster drift | Mid register, short notes, marimba | Above alpha |
| Gamma | Ice at the cloud tops | Ice white `#EAF4FF`, as cold tops look from space | Colder storm top, higher ceiling | Innermost, finest, brightest detail | Highest register kept soft, bowed vibraphone | Top line or last bar |
| Golden ratio cascade | The smoothness that lets an eye form | Gold, reserved | Lower eddy viscosity: tight, clean ring | A spiral: each step turns and shrinks by the same ratio | Vibraphone; voices enter in golden order, still in key | Gold, "Golden ratio alignment", next to octave and chance |
| Octave cascade | The turning of the planet | Violet, reserved | Spin, and heat drawn from the sea | Concentric rings, each half the last | Strings: the same note in stacked octaves | Violet, same size as golden |
| Both (Harmony) | The hurricane with an open eye | Rose light (the look's `--both`), where gold and violet meet | Full storm if the sea is warm | Rings and spiral locked together | Both voices, widest and quietest space | "Harmony" |
| Heart and brain-heart link | The heat of the sea | Coral `#FF7A6B`, the only warm red | The main fuel | Warm light from below or behind | French horn, the chest register | Coral for heart lines, coral for the link light |
| Breath | The swell | No colour of its own: it moves the others | Sea-to-air exchange, up to 10% | Size or brightness of the whole, up to 10% | A slow swell in level, same phase | One breath guide, the same curve |
| In the flow (back over front) | Air streaming aloft | Pale aqua `#8FE6E0` | Not wired | Drift from front to back | Flute | Light and tile |
| Left-right sync | Balance of the wheel | Periwinkle `#A9B8FF` | Coupling between the layers | Mirror symmetry; left ear is left | Singing bowl, centred | Light and tile |
| Blood oxygen (Athena) | Oxygenated depth | Amber-orange `#FF9F5A` | Warm layer depth | Warmth of the ground tone | Clarinet | Light and tile |
| Movement, jaw, noise | Rough ground | Grey, never a signal colour | Surface drag, patchy air | Grain | Never a sound | "Hold still", in plain words |
| Chance level | The horizon | Neutral line | Subtracted before anything counts | The dim threshold a shape must cross | Below it, silence | Always beside golden and octave |

## The arc of a session

1. **Still water.** Dark, silent. Only what is measured shows.
2. **First wind.** A rhythm is confirmed: a faint swirl, its own colour, its own note, together.
3. **The sea warms.** Breath and heart settle; coral warmth and the shared swell grow.
4. **It organises.** Rings (octave) or a spiral (golden). Noise is drawn out into bands.
5. **The eye.** The state holds. Counter-intuitively, everything gets *simpler*: cleaner ring, fewer and
   softer voices, more space, fewer words. The reward for calm is calm, never fireworks.
6. **It lets go.** Slower than it came. The results screen uses the same colours and the same order, so
   the summary is recognisably the storm you just sat in.

## Rules that follow

- A new visualizer must say which of the signals it shows, and obey laws 1 to 6. It may choose its own
  world (water, light, sand, sky) but not its own dictionary.
- Take the colours from the tokens, `signalColour(el, key)` in `app/src/viz/signals.ts`. No literals.
- Take the gate from `targetStrength()` and the strengths in `audio/bio-states.ts`. Do not invent a
  second threshold.
- Colour is never the only carrier: position, shape or a word always says it too.
- Golden is always shown beside octave and chance, at equal size. A picture may be about one of them,
  but may not hide the other.
- Beauty comes from real structure. No idle motion, no decorative randomness.
- Say plainly what emerges and what is drawn (see `storm-inputs.md` section 2). The table is a chosen
  metaphor used consistently, not a claim that a brain is a storm.

## Where the app departed from this (26 December 2026)

| Departure | Owner |
| --- | --- |
| Alpha drawn in gold, delta in violet, theta in the Harmony colour on every band chart; Train used a second set, the state lights a third | Whole app |
| Octave turned green in the Night Garden theme | Whole app |
| Blood flow drawn in gold on the state lights and in the mixer | Whole app |
| The sound of `both` is silent in every sound pack, so the summit of the arc has no sound outside a Harmony training session | Sound |
| The Eye scene's breath swell and the storm's are computed separately; check they share phase | Sound, hurricane |
