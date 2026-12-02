# Merrick, "Interference: A Grand Scientific Musical Theory" (3rd ed.): physics extract for the vortex spec

Extract made 2026-12-02 by the signal architect from the six PDFs in `/mnt/project-files/research/merrick/`.
Purpose: ground `docs/spec/vortex-physics.md` sections 4, 5, 8, 13 and 17 in the book itself.
This file supersedes the pasted summary in `docs/research/vortex-reference-merrick-cohen.md`
sections 2 and 3 wherever they disagree. Section 4 of that file is verified in section 10 below.

Conventions

- "p. N" is the printed page number, which equals the PDF page number across the six files.
- Text in double quotes is the book's wording. Square brackets are my notes.
- "Checked" means I recomputed the number; the script output is summarised in section 7.
- The book is the owner's reference model. It is not graded against mainstream science here beyond
  one line per item, marked "Mainstream:".

Coverage (what was read, and how)

| Pages | Content | How read |
| --- | --- | --- |
| 7 to 52 | Preface, Spiral Stars, Harmonic Geometry, Devil's Trident, Medieval Quadrivium | in full |
| 53 to 86 | Counterpoint Reformation, Romantic Duality, Conventional Wisdom (music history) | keyword scan with context; p. 64 to 67 (Chladni, Rosslyn) in full |
| 87 to 238 | Psychoacoustical Theory and Psychophysiological Principles (all 34 principles) | in full |
| 239 to 300 | Harmonic Models (ring and standing-wave models of scales) | p. 247 to 249, 254 to 264, 278 to 282, 286, 290 to 292 in full; the rest by keyword scan |
| 301 to 362 | Physical Archetypes: Coriolis Effect, Resonant Nodes, Venus Five, Carbon Twelve, Harmonic Lattice, Musical Matrix | in full |
| 362 to 383 | Burning Man, New Mythos, Epilogue | keyword scan with context (p. 367 to 368 in full) |
| 384 to 388 | Glossary | in full |
| 389 to 410 | Principles list, axioms, 81-AET, bibliography, figure list | principles verified against the footnotes in the body; bibliography not read |
| Figures | Pages 115, 116, 123, 126, 134, 151, 157, 280, 309 rendered and read as images | equations and tables that live only in figures |

Not every page was read word for word; the table says which. Figures 35, 36, 39, 41, 42, 45 to 48,
52 to 58, 82, 84, 85, 95, 104, 107 to 131 were not rendered; statements about them come from the
surrounding text only.

---

## 1. The INTERFERENCE function

### 1.1 Where it comes from

- p. 108 to 110, Figure 34: a "Blackman Spectral Analysis of two tones diverging over an octave"
  (made in Adobe Audition) shows vertical gaps at simple ratios. The widest gap is the major sixth
  5:3, "less destructive in its interference pattern than any other combination of tones in an
  octave" (p. 110). Claim: gap width is a measure of resonance.
- p. 111: "This distribution of gaps happens to match the mathematical curve of a first derivative
  Gaussian distribution". Figure 35 overlays the positive half of that curve; its peak coincides
  with the major sixth, and "the octave golden ratio ... sitting right in between the major and minor
  6th ratios of 5:3 (1.66667) and 8:5 (1.6)" lands in "a very orderly diagonal lattice of wave
  interference". Claim: the fit is by eye; no fit statistic is given.
- p. 115, footnote 48 (a figure; read from the rendered page). The "five-step transformation", as printed:

```
(1.1)  y =  d/dx ( (1/sqrt(2 pi)) * e^(-x^2/2) )        "the first derivative of the Gaussian distribution"
(1.2)  y = -d/dx ( (1/sqrt(2 pi)) * e^(-x^2/2) )        "negated to flip it about the x-axis"
(1.3)  y = x / ( exp(|x|) / sqrt(2 pi) )                "taken as a positive fraction over the domain while
                                                         differentiating the exponent power x^2/2 to
                                                         produce a linear power of |x|"
(1.4)  y = x^2 / ( exp(|x|) / sqrt(2 pi) )              "restating this now as resonance over the domain by
                                                         squaring the numerator"
(1.5)  y = x^2 / ( Phi^|x| / sqrt 5 )                   "a ratio of Phi over period sqrt 5 instead of the
                                                         natural exponent over sqrt(2 pi)"
```

  The footnote opens: "The only difference is one of scale."
  [Note on the book's own arithmetic: step 1.2 is `x e^(-x^2/2) / sqrt(2 pi)`. Step 1.3 replaces
  `e^(-x^2/2)` by `e^(-|x|)`, which is a different function, not a rescaling; step 1.4 multiplies by
  `x`; step 1.5 swaps the base and the constant. The result, `sqrt5 * x^2 * Phi^(-|x|)`, has a
  rounded peak and a long exponential tail. It is "inspired by" the first derivative of a Gaussian;
  it is not one. The book also calls it "an alternate form of the standard Gaussian equation"
  (glossary, p. 386) and "a symmetrical variation of a first derivative Gaussian curve" (p. 116).]
- p. 116: "The final equation y = x^2 / ( Phi^|x| / sqrt 5 ) ... We will refer to this ... as the
  INTERFERENCE equation because it represents the interference distribution between the square of
  the first twelve natural integers ... and the first twelve Fibonacci numbers".
- p. 117, Principle 6 (footnote 50): `y = n^2 / (Phi^n / sqrt 5), n = {1..12}`.
- p. 117: it works because "the square root of the golden ratio happens to be the real part of a simple
  periodic continued fraction that uses (complex) Gaussian integers" [Good 1992].
- Mainstream: the denominator is Binet's formula without its second term, so it is the Fibonacci
  number to rounding; nothing connects it to the normal distribution.

### 1.2 The table behind the curve (Figure 37, p. 116; read from the image)

Header formula as printed: `y = n^2 / Fib(n),  Fib(n) = phi^n / sqrt(5),  n = {1..12}`.

| n | Fibonacci number | Fib(n) estimate | n^2 | n^2 / Fib(n) | Interval | Note (Fig. 37) |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | 0.723605 | 1 | 1.38 | Unison | A |
| 2 | 1 | 1.1708146 | 4 | 3.42 | m2 | A# |
| 3 | 2 | 1.8944132 | 9 | 4.75 | M2 | B |
| 4 | 3 | 3.0652174 | 16 | 5.22 | m3 | C |
| 5 | 5 | 4.9596136 | 25 | 5.04 | M3 | C# |
| 6 | 8 | 8.0248037 | 36 | 4.49 | P4 | D |
| 7 | 13 | 12.984373 | 49 | 3.77 | TT | D# |
| 8 | 21 | 21.009105 | 64 | 3.05 | P5 | E |
| 9 | 34 | 33.993362 | 81 | 2.38 | m6 | F |
| 10 | 55 | 55.00228 | 100 | 1.82 | M6 | F# |
| 11 | 89 | 88.995339 | 121 | 1.36 | m7 | G |
| 12 | 144 | 143.99713 | 144 | 1.00 | M7 | G# |

Checked: all twelve values reproduce from the continuous estimate. With the integer Fibonacci numbers
the first six would be 1, 4, 4.5, 5.33, 5, 4.5, so the table uses the continuous form, not the
integers the text describes. The curve is said to describe "two tones diverging downward over an
octave" (p. 116), so the peak at the minor third is the major sixth of the spectral analysis inverted (p. 120).
A grey band between n = 4 and n = 5 is labelled `(pi * 1/phi) - pi = -68.76 degrees`.

### 1.3 Extrema, special points, statistics (p. 119 to 122)

| Quantity | As printed | Page | Checked value | Claim in plain words |
| --- | --- | --- | --- | --- |
| Octave value | `y = 12^2 / (Phi^12 / sqrt 5) = 144/144 = 1` | 120 fn 52 | 1.00002 | Squares and Fibonacci numbers meet at 144; the octave closes at 12 |
| "Minimum resonance" | `n = sqrt 12 = 3.4641`, `y = 12 / 2.36845 = 5.0666` | 120 fn 53 | 5.06654 | Called "the y-axis amplitude for the golden ratio in an octave" and "an anti-harmonic dead zone at n = sqrt 12" |
| "Maximum resonance" | `n = cube root of (144/2) = 4.16`, `y = 17.3 / 3.31 = 5.228` | 120 fn 55 | true maximum is at `n = 2 / ln Phi = 4.1562`, `y = 5.2274`; at 4.1602 `y = 5.22737` | The peak, at the minor third (major sixth inverted) |
| Arithmetic mean | "3.13971 (or 3.142522 from Fibonacci integers)" | 119 | 3.13966 and 3.14252 | "converges toward PI" |
| Standard deviation | "1.72845025" | 119 | 1.4717 (population) or 1.5372 (sample) from the book's own twelve values | Not reproducible from the table by either standard formula |
| Mean of squares | "12.02383 = 12" | 119 | 12.0235 | "the point of balance between foreground and background" |
| Pythagorean comma trick | `(12 / Phi^(sqrt 12)) / sqrt 5 = 1.013317471` | 121 fn 57 | reproduces | Moving one bracket gives the comma (1.0136433) to three places |
| Octave-group means | 3.14, 1.61, 1.07, 0.08, 0.06 with adjacent ratios 1.9445, 1.4999, 1.3333, 1.25 | 122 | not recomputed (procedure not specified well enough) | Octaves form a harmonic series |

Principle 7 (p. 120 fn 54): "The 12-step octave follows the natural distribution of harmonic interference
that reaches an octave harmony at sqrt 144 = 12 and anti-harmonic center at sqrt 12."

Shape facts the book does not state but which follow from the printed formula (checked): the curve is
zero only at n = 0; it has one maximum at `2 / ln Phi`; inflections at `(2 -/+ sqrt 2) / ln Phi =
1.217 and 7.095`; it never crosses zero again. The book's "damping" point (sqrt 12, y = 5.067) sits at
97 percent of the peak height, so on the book's own curve maximum damping and maximum resonance are
neighbours near the top, 0.70 of a step apart.

### 1.4 REFLECTIVE INTERFERENCE and REFLECTIVE INTEGRAL

- p. 123, Figure 38 "Octave as REFLECTIVE INTERFERENCE Container" (read from the image): two copies
  of the curve, one running left to right and one right to left, on a 13-position axis. Left panel
  "Linear Reflective Octave" with grey bands marked `-phi` (between positions 4 and 5) and `+phi`
  (between 9 and 10). Right panel "Polar Reflective Octave (Chladni Plate Model)": the same two curves
  on a 15-spoke polar grid, forming two interlocking cardioid-like lobes. Text: "both halves of a first
  derivative Gaussian curve reflected around mid-octave ... the octave is treated as a kind of organic
  resonance container, much like a vibrating Chladni plate".
- Explicit form recovered from the figure and confirmed by the Principle 8 numbers:

```
positions x = 1..13:   G#  A  A#  B  C  C#  D  D#  E  F  F#  G  G#        (centre x = 7 = D, the "Harmonic Center")
up(x)   = y(x)             defined for x = 1..12
down(x) = y(14 - x)        defined for x = 2..13
they cross at x = 7, where both equal y(7) = 3.774
```

- p. 124: "the wave height or amplitude represents the interference velocity at any point on the curve
  while the slope measures the change in velocity". Footnote 59: the reflective curve "can also be
  approximated by a single Gaussian having a second-degree (square factor) polynomial numerator".
- p. 126, Figure 40, formula as printed: `y = n^2 / (phi^n / sqrt 5) + m^2 / (phi^m / sqrt 5),
  n = {1..12}, m = {12..1}`. Glossary p. 386: "REFLECTIVE INTEGRAL equation set - the REFLECTIVE
  INTERFERENCE set added together." Axis label "Increasing Velocity"; the table is titled "Consonance
  Metric as Inverse Percentage of Amplitude (Velocity)".

Principle 8, tension (p. 125 fn 60), percent of the largest reflective amplitude:

| Scale step | C major | Book | Checked |
| --- | --- | --- | --- |
| Leading Tone, Inverse Leading Tone | B, F | 100% | y(4) = 5.220 |
| Tonic, Inverse Tonic | C, E | 97% | y(5)/y(4) = 96.6% |
| Harmonic Center | D | 72% | y(7)/y(4) = 72.3% |
| Dominant, Inverse Dominant | G, A | 66% | y(2)/y(4) = 65.5% |

Principle 9, consonance (p. 126 fn 61), smallest integral amplitude divided by the amplitude:

| Interval | "Inverse Harmonic Center" pair | Book | Checked amplitude | Checked percent |
| --- | --- | --- | --- | --- |
| Octave, unison | G#, G# | 100% | 2.382 | 100 |
| P4, P5 | C#, D# | 54% | 4.416 | 53.9 |
| M3, m6 | C, E | 39% | 6.110 | 39.0 |
| m3, M6 | B, F | 34% | 7.038 | 33.8 |
| M2, m7 | A#, F# | 32% | 7.423 | 32.1 |
| m2, M7 | A, G | 31% | 7.532 | 31.6 |
| Tritone | D, G# | 31% | 7.547 | 31.6 |

The integral reproduces as `S(x) = y(x) + y(14 - x)` for x = 2..7 and `y(1) + y(12)` at the octave end.
The last two rows are 31.6, printed as 31. The integral curve is nearly flat from x = 5 to x = 9.

Principle 10 (p. 127 fn 62): the same interval is read as consonance (static, "integral") or tension
(moving, "differential") by context. Two tritones do the two jobs: {B, F} carries tension, {D, G#} is the
"Harmonic Axis"; "together in phase-quadrature" they make the diminished chord (p. 127).

### 1.5 The 12-step mapping, and where it is inconsistent

- Figure 37 puts n = 1 on A and the peak (n = 4) on C. Figure 38 and Principles 8 and 9 put position 1
  on G# and the peak on B. The two figures are one semitone apart.
- p. 120 says sqrt 12 "occurs precisely at Phi, right in the cracks between the keys of a major 3rd
  and minor 3rd". sqrt 12 = 3.46 lies between n = 3 (M2) and n = 4 (m3). The grey Phi band of
  Figures 37 and 38 lies between n = 4 and n = 5, at `12 * 68.76 / 180 = 4.58`. So the book has two
  different "golden" positions on the 12-step axis: 3.46 (the sqrt 12 argument) and 4.58 (the drawn band).
- p. 327 calls y(3.4643) = 5.0666 "INTERFERENCE maximum damping"; p. 120 calls the same number
  "INTERFERENCE minimum resonance".

---

## 2. Phi-damping and Landau damping

### 2.1 What is damped, and by what

- p. 129: "A standing wave simply cannot be sustained if there is any wave partial that is not a whole
  number multiple of the fundamental ... a standing wave naturally polices itself and annihilates
  enharmonic frequencies". The mechanism is "the proportions located in the background space ... the
  result of Fibonacci proportions as they converge adjacently to the golden ratio".
- p. 132: "standing waves cannot form when reflected at or near the proportion of the golden ratio or
  its inverse". Evidence offered: sealed loudspeaker boxes at 0.62 x 1.0 x 1.62; a square drum pinned at
  Phi and 1/Phi damped better than 1,000 boundary points [Russ and Sapoval 2002].
- p. 132: "As the Fibonacci series diverges from the harmonic series after 13:8 (= 1.625), it begins to
  converge infinitely to Phi (= 1.61803) between harmonic proportions, thereby Phi-damping all
  enharmonic partials in the standing wave." "The golden ratio acts as a 'strange attractor' for the
  Fibonacci 'growth spiral' that then 'wraps around' the harmonic series beginning with the thirteenth
  partial to contain resonance. Wave partials based on Fibonacci ratios from thirteen up die out as
  they get ever nearer to Phi. Within this natural damping field, the first twelve harmonic waves can
  then resonate into geometric shapes."
- Principle 11 (p. 132 fn 63): "The Fibonacci series converging to the golden ratio and its inverse
  ratio acts as natural Phi-damping proportions within the harmonic series to prevent the formation of
  destructive fractional wave partials."
- What is damped: fractional ("enharmonic") partials, and whole-number partials above the 12th or
  13th. What is not: partials 1 to 12. No decay rate, time constant or damping coefficient is given
  anywhere in the book.
- Mainstream: an ideal string supports only whole-number modes because of its boundary conditions; no
  golden-ratio mechanism is involved.

### 2.2 Landau damping as the book states it

- p. 133: Landau "found that damping of longitudinal space-charged waves in plasma prevented
  instability from developing and created a region of stability in their intersection (or near
  intersection). He called this region of stability the parameter space." "Particles having velocities
  slightly less than a specific damping location ... would be accelerated by the wave electric field
  while those particles having velocities slightly greater ... will be decelerated ... losing energy to
  the wave."
- p. 134, Figure 43 (read from the image): a Gaussian f(v) with a narrow grey band on its falling side
  at the phase velocity V_ph (drawn at about +25 degrees on a -90 to +90 axis), "Slower particles" to
  the left of the band, "Faster particles" to the right. "The number of particles with velocities
  slightly less than the wave phase velocity were more than the number ... slightly greater - thus,
  more particles will gain energy from the wave than lose ... ultimately leading to wave damping."
- p. 134: surfer analogy; "a gradual loss of energy occurs during the transfer due to friction and heat
  dissipation around the adiabatic crossing. This eventually brings all waves to rest." Landau-Zener
  (1932): "curve hopping between adiabatic surfaces" across a "small eigenvalue gap"; with fixed gap
  size, "relative velocity becomes the primary determinant for the probability of energy transfer".
- p. 135, restated for a tone: "The 'parameter space' of this damping is then defined as the relatively
  calm, slack area around golden ratio or Phi-damping locations. Any harmonic wave traveling slightly
  slower than another wave crossing near a Phi-damping location, gains vibratory energy and is
  accelerated. Conversely, any harmonic wave traveling slightly faster than the fundamental wave
  velocity near a Phi-damping location loses vibratory energy and is pulled backward ... As this
  process continues, the tone will gradually die out." Energy moves "back and forth across Phi and
  1/Phi proportions, creating an undulating blur of phase shifts".
- Principle 12 (p. 136 fn 64): Landau damping "provides a physical model for energy transfer between
  harmonic wave partials"; consonance and dissonance are "the gain or loss of energy in corresponding
  harmonic partials"; tension is "the directional energy flow".
- Principle 20 (p. 162 fn 83): "Within the calm Landau parameter space between neighboring amplitude
  and frequency Phi-damping locations, wave partials transfer energy as a phase/frequency modulation."
- Glossary p. 386: "Landau damping - a theory about how waves exchange energy as they cross (or nearly
  cross) that results in a net loss of energy in the wave system."
- p. 254: on the ring model the Fibonacci series "absorbs energy in a standing wave to regulate
  oscillation ... symmetrically 'siphoning off' some of its energy"; the wells are "damping whirlpools".
- p. 259: "as a standing wave begins to vibrate, a pressure differential builds up where waves of
  different velocities cross one another, creating a damping well in the surrounding field of wave
  interference to suppress fractional waves."
- So in the book the well both exchanges energy between partials and removes energy (net loss). It is
  nowhere said to be conservative, and nowhere said to return energy to a ring.
- Mainstream: Landau damping is a wave-particle resonance in a collisionless plasma (or its 2D-fluid
  analogue); it involves no golden ratio and is not friction.

### 2.3 Positions within an octave (ratio axis)

| Item | As printed | Page | Checked |
| --- | --- | --- | --- |
| Maximum resonance | "the interval of maximum resonance: the 5:3 ratio of a major 6th" | 138 | 1.666667 |
| "Golden Sixth" | 13:8 = 1.625, "the closest enharmonic Fibonacci ratio" | 138 | |
| 5:3 minus 13:8 | "the Philolaus octave comma (9:8)/27"; `R = (13:8) + (9:8)/27 = 1.6666667` | 138 fn 66 | exact: both are 1/24 = 0.0416667 |
| Width of the damping region | "subtracting Phi from 13:8 to arrive at 0.00696666667, which we will round up to .007 ... the small amount of slack or free space needed in a standing wave"; "all other enharmonic waves intersecting this region are suppressed or silenced in the .007 between Phi and 13:8" | 139 | 13/8 - Phi = 0.0069660 |
| The gap | `(9:8)/27 + .007 = 0.04866667 = 7:122` | 139 fn 67 | sum correct; but 7/122 = 0.0573770. 0.0486667 is 5.94/122 |
| Maximum damping | `D = (5:3) - (7:122) = 1.6180` | 139 fn 68 | 5/3 - 7/122 = 1.60929; 5/3 - 0.0486667 = 1.61800 |
| Principle 13 | "Max Resonance Ratio = Phi + (7/122) = 1.6666 = major 6th = 5:3 ratio. Max Damping Ratio = (5/3) - (7/122) = 1.618 = Phi ratio. The distance between these two extremes is equal to about 7:122, composed of the Philolaus octave comma of (9:8)/27 = 6:122 plus an additional 'free space' of 0.006966 = 0.007 = 1:122 of an octave." | 140 fn 70 | Phi + 7/122 = 1.67541. (9/8)/27 = 5.08/122, not 6/122. 0.006966 = 0.85/122, not 1/122 |
| Bounds of the damping region | "the Octave Golden Ratio bounded on both sides by Fibonacci ratios 21:13 and 13:8 ... Opposite this Landau damping region is the resonant ... gap of a major 6th, opening symmetrically by the distance of the Rosslyn magic ratio" | 146, Fig. 47 | 21/13 = 1.615385, 13/8 = 1.625; width 0.009615 |
| Width of the major-sixth gap | "the proportional width of the major 6th gap is exactly twice the Rosslyn magic ratio" (1/81) | 141 | 2/81 = 0.024691, i.e. 5/3 -/+ 0.012346 |
| Minor sixth to major sixth | "the same proportional damping region between a minor 6th and major 6th" | 153 | 8/5 to 5/3 |
| "40 thousandths" | "a factor of 40 thousandths between the lowest damping ratio of 21:13 and the highest resonance ratio of 68:40.5" | 148, Fig. 48 | 1.679012 - 1.615385 = 0.0636, not 0.040. (5/3 - 13/8 = 0.0417.) |
| Second golden location | "the infinite golden ratio also provides an anti-harmonic proportion in the lower half of an octave" between M3 and m3 | 120 | by reflection about the octave centre |

The usable content is the pair of numbers: damping at the ratio Phi = 1.618034, resonance at 5/3 =
1.666667, difference 0.048633, ratio 1.030057 (ln = 0.029614). "7:122" is the book's label for that
difference and is wrong by 18 percent; both formulas of Principle 13 fail when 7/122 is actually used.

"Calm areas" of the oscillating Fibonacci ratios:

- p. 46: successive Fibonacci ratios alternate around Phi (13:8 and 34:21 above, 21:13 below).
- p. 208: "the Fibonacci series alternates above and below Phi ... it follows the same oscillating motion
  of a standing wave seeking equilibrium".
- Principle 27 (p. 181 fn 95): "The oscillating ratios of the Fibonacci series represent increasingly
  calm areas within an octave and semitone where energy may be exchanged between harmonic wave
  partials."
- Principle 26 (p. 181 fn 94): "The Fibonacci Series acts as a vortex-like temporal damping function at
  each level of the auditory hierarchy of 2^(12^n/12). This is the cognitive 'gravity' of music harmony."
- p. 180 to 181 (Figure 58): the Fibonacci lines "diverge away from equal harmonic proportions, diving
  into the silent 'black hole' that pinpoints the golden ratio"; each "'implodes' like a tiny tornado
  toward Phi"; energy is "exchanged across smaller and smaller Fibonacci / Landau regions,
  approximating a golden spiral (or Spira Mirabilis) vortex".
- Checked sequence of ratios: 2, 1.5, 1.66667, 1.6, 1.625, 1.61538, 1.61905, 1.61765, 1.61818. The
  distance to Phi shrinks by a factor Phi^2 = 2.618 per step. The book does not state this factor.

### 2.4 Positions within a single cycle (Figure 49, p. 151 to 153; figure read from the image)

Header of Figure 49 as printed:

```
y = 2 cos(x)  and  y = 2 sin(x)
Phi = 2 sin(3 pi/10) = 2 cos(pi/5)     and     1/Phi = 2 sin(pi/10) = 2 cos(2 pi/5)
(pi * 1/phi) - pi = -68.76 degrees          pi - (pi * 1/phi) = 68.76 degrees
```

- "pi-resonant" points (p. 152): where the sine and cosine components cross (45 degrees, repeating every
  180), "where resonant energy is greatest". A partial is "pi-aligned" if it passes through them and
  "pi-symmetric" if it balances about them.
- Two "frequency Phi-damping proportions at +/-68.76 degrees either side of the center" (p. 152).
  Checked: 180/Phi^2 = 68.754. Footnote 93 (p. 177): "the half-period golden ratios are located at
  pi - (pi x 1/Phi) and (pi x 1/Phi) - pi".
- "Sixteen vertical amplitude Phi-damping locations ... all of the possible variations of the four
  trigonometric identities for Phi and 1/Phi" (p. 152): the points where 2 sin x or 2 cos x equals
  +/-Phi or +/-1/Phi, i.e. x at multiples of 18 degrees that are not multiples of 90 (18, 36, 54, 72,
  108, 126, 144, 162 and their negatives).
- "The 2 frequency and 16 amplitude damping locations identify 18 points where wave energy is most
  stable and thus most likely to be transferred to another wave." Harmonics near them sound "pinched down".
- The well (p. 152 to 153): damping is greatest "where frequency and amplitude damping points are
  closest ... near one-fifth of a cycle (the angle of a pentagram) and encompasses a domain difference
  of 72 - 68.76 = 3.24 degrees". "When we divide 3.24 by 180 ... we find the resulting value 0.0180 to
  be the exact same proportion five orders of magnitude down in the waveform. In other words, since
  1.80 is the square root of 3.24, the region ... represents a miniature recursive half-period or 'half
  twist' embedded deep inside the standing wave of a tone. A standing wave then resonates up and around
  these narrow gaps like a swirling tornado".
- "In other areas of wave physics, this kind of gap is described as an 'eigengap' where a damping 'well'
  or 'envelope' forms naturally to create stability in both time and space. It is here where we expect
  to find the source of our Landau 'parameter area' - the place where waves have the greatest
  probability of 'avoided crossings'" (p. 153). Wide grey bars around the wells are "the same
  proportional damping region between a minor 6th and major 6th in an octave".
- p. 165: "Landau damping proportion = (0.0180 : pi) = (12^-3 x 10) = 0.0057". Checked: 0.0180/pi =
  0.005730; 10/1728 = 0.005787 (1 percent apart).
- Figure 52 (p. 161): partial 6 crossing partial 1 inside the "thin dark vertical region"; "Partial 6 is
  shown here transferring its energy to Partial 1 ... to create a continuous energy flow downward by a
  perfect 5th".

"Five orders of magnitude"

- p. 153 as quoted above, and p. 367: "the half-twisting golden spiral that swirls into the Landau
  damping well, drilling five orders of magnitude down into the heart of a standing wave".
- The printed numbers do not give five decimal orders: 3.24/180 = 0.0180, and 1.80 to 0.0180 is two
  decades. The only "five" the arithmetic supports is the five levels of the hierarchy (section 4.8).
  Read it as "five levels", not as a 10^5 depth or a decay rate. No decay rate is given.

---

## 3. Standing-wave geometry

### 3.1 Partials 1 to 16

- Figure 41 (p. 130): "Standing wave of the first sixteen harmonic partials". The gaps "follow an evenly
  divisible pattern of halves, fourths, sixths and twelfths"; "the last four gaps, numbered 13 through
  16, can be seen to occur at a point inside the pi/12 spaced grid lines ... at about the proportion of
  a small golden ratio between the grid lines"; "beginning with the 13th gap ... each subsequent
  concordant gap becomes increasingly smaller than pi/12 ... creating a dense barrier around each node
  that captures and contains the inner coherence of simple harmonic proportions in the numeric range
  {1..12}". The barrier is "the semi-transparent area either side of the node measuring pi/12 in width".
- Egg (p. 130 to 131, Figure 42): undamped length 10 pi/12 over displacement 2 gives `(5 pi/6) : 2 =
  1.3090`; Rojas egg model `Phi^3 : 2 Phi = 1.3090`; 34 bird species average 1.3097. Checked: 1.308997
  and 1.309017. [p. 211 prints the Rojas proportion as "Phi^3 x 2 Phi", a misprint.]
- Figure 51 "Harmonic Symmetry Table" (p. 157; read from the image). Sine/odd and cosine/even marks per
  partial. Phi-aligned column: partial 1 sine and cosine; 2 No; 3 No; 4 cosine; 5 No; 6 cosine; 7 No;
  8 No; 9 sine and cosine; 10 "No (close)"; 11 cosine; 12 "No (close)"; 13 No; 14 cosine; 15 "No
  (close)"; 16 cosine. Interval names by partial: 1 Tonic, 2 Octave, 3 P5 Dominant, 4 Octave, 5 M3
  Mediant, 6 P5 Dominant, 7 m7 "Augmented 6th", 8 Octave, 9 M2 Super Tonic, 10 M3, 11 P4 Subdominant,
  12 P5, 13 M6 Submediant, 14 m7, 15 M7 Leading Tone, 16 Octave. The Phi-aligned column is bracketed
  as symmetric over partials 1 to 9 (about partial 5) and 10 to 15 (about 12 and 13); the pi columns
  are symmetric about partial 9.

### 3.2 Roles of partials 5, 7, 9 (and 4, 13)

- Partial 9 (p. 153 to 154, Principle 14): "aligns perfectly with all sixteen of the Phi-damped dots and
  both square pi-symmetric locations on the fundamental"; "Harmonic Center in the harmonic series which
  other harmonics orbit like a miniature solar system"; equals the SuperTonic (D in C). 1/9 squared is
  1/81, the "Rosslyn magic ratio".
- Partial 5 (p. 156 to 157): the Phi-aligned column "balance[s] around Partial 5"; "the closer a harmonic
  is to Partial 5 in the table, the more timbral consonance". p. 183, four reasons it is the "coherent
  pathway": "comes closest to intersecting the Phi-damping frequency proportions at the x-axis"; "the
  only harmonic wave that perfectly intersects the fundamental at each equal division of twelve"; it is
  a tritone partial; Phi's irrationality comes from sqrt 5. p. 332: "Partial 5 touches the fundamental
  wave at exactly twelve equally spaced locations" (Figure 115: concurrent on top, countercurrent
  below); "Partial 5 acts as the rational equivalent to the golden ratio by beginning the damping (or
  de-resonating) process in a standing wave. When added to Partial 8 ... Partial 5 triggers the
  Fibonacci convergence to Phi by creating the first enharmonic Partial 13 ... 'unlucky 13' and
  Fibonacci ratio 8:5 responsible for initiating the clamp down". It "keeps matter from over-resonating
  and flying apart" (p. 334).
- Partials 5 and 7, the tritone (p. 167 to 169, Figures 53, 54): tritones in the first four octaves lie
  between partials 5-7, 10-14, 7-10, 11-15. "The cross product of tritone partials is an even function,
  crossing twelve times on the even cosine component - six odd and six even - leaving two
  non-intersecting tangents at each of the nodes"; the odd crossings are "phase offset by 1/24th of a
  cycle (pi/12 radians)". Principle 24: the 12-step octave comes from "the tritone interference
  pattern of Partials 5 and 7 against the fundamental".
- Partial 4 (p. 308, 312): the double octave, which makes the pentagram (section 4.4) and "opens up the
  coherent pathway of Partial 5".
- Partial 13: first damped partial; "harmonics above the thirteenth partial are increasingly damped"
  (Principle 15, p. 157).

### 3.3 The 12:5 proportion; pentagon, pentagram, dodecahedron (Figures 54 to 56, p. 170 to 176)

- Figure 54: the 5-7 crossings form "two proportionally identical groups of five markers ... reflected
  and flipped on either side of the vertical y-axis" (10), plus two fused node markers (12 in all).
- Figure 55, the "crystallization" thought experiment: horizontal "virtual pressure" shifts the nodal
  markers by pi/24; the result is "two groups of five markers balance[d] perfectly around an angular
  dotted axis ... with slope of -5 and slant of -10 degrees from horizontal". This "Harmonic Axis" joins
  D and G# and "pass[es] through two dark shaded Phi-damping locations". Alignment with the Phi
  locations "has the effect of canceling oscillation of the harmonic standing wave, freezing it in
  time". Two pentagrams, one point up and one point down. "A natural warping of the wave by pi/24, or
  0.1309, causing it to crystallize at a 10 degree angle" (p. 173).
- Figure 56: folding the wave "produces a regular pentagon and inverse pentagon ... where the Fibonacci
  damping proportions and convergent golden ratio are pushed out onto the edges and vertices"
  ("Platonic folds"); closing the edges gives "the perfect solid of a 12:5 pentagonal dodecahedron".
- p. 175: Euler count 20 - 30 + 12 = 2: 12 resonant tritone crossings are the faces; "20 anti-harmonic
  points comprising the original sixteen amplitude Phi-damping locations plus the four new
  phase-shifted locations"; 30 "anti-harmonic intervals" are the edges. Edge length 2/Phi = -1 + sqrt 5
  equals "the difference in amplitude between the two dark shaded Phi-damping locations"; dihedral
  angle 2 arctan(Phi) = 116.56 degrees equals the x-value of another Phi-damping location.
- "12:5" throughout means twelve-fold resonance held by five-fold damping: "foreground spatial coherence
  is represented by 12-fold geometry ... background temporal coherence is probably 5-fold" (p. 206);
  "12-fold resonance and 5-fold damping" (p. 326); the spine as 24 vertebrae, "the proportion 12:5 = 2.4"
  (p. 368).
- Principle 25 (p. 176): "The organizing property of the golden ratio is the central cognitive principle
  of music harmony."

### 3.4 Chladni and cymatic patterns

- Figure 19 (p. 65): "Chladni figures vibrated on a round plate"; Chladni's law printed as
  `f = C(m + 2n)^p`. p. 67: "harmonic intervals will take the form of simple geometric shapes like
  pentagons, hexagons and octagons". No ring radii or mode tables are given.
- p. 216: "when a Chladni plate vibrates, it is pi periodic in both x and y dimensions and thus reflects
  at half cycles (or half octaves) according to ... a Bessel function".
- p. 247: the harmonic division of a circle "begins with a 1:1 line, then 2:1 equilateral triangle, a
  3:1 square, a 4:1 pentagon, a 5:1 hexagon then jumping up seven partials to an 11:1 dodecagon".
- p. 308 fn 128: "The number of points or leaves of a cymatic pattern is determined by adding both
  numbers in the ratio, thus a 4:1 overtone and 3:2 interval both produce pentagonal patterns
  [Ashton 2003]." The pentagonal case is for a "countercurrent" pair.
- p. 210: on Blackburn's harmonograph the arms run "in the same directions (concurrently) or in opposite
  directions (countercurrently)". A near-unison interval "slightly less than an equal tempered
  semitone", concurrent, draws an egg. p. 312: "cardioids are drawn ... from simple intervals set to
  vibrate concurrently"; concurrent is the organic growth form, countercurrent the crystal form (p. 332).
- p. 306: the Lyngby rotating-bucket experiment: with rising spin speed "an ellipse, then a triangle
  followed by a square, a pentagon and a hexagon".
- p. 308, the ring pattern (Waller's classes): "the Chromatic Dual Ring can be defined as a circular or
  spherical container with n = 2 nodes (as dual rings) and m = 12 diametric modes (as harmonic
  partials) ... As standing waves move from the center to the outer edge and back, the inner ring
  becomes a freestanding nodal ring of calm in the interference while the outer ring acts as the
  resonant anti-node."
- p. 281: "This is how energy in a spherical standing wave is reflected - from edge to center like a
  round Chladni plate - forming a calm nodal ring at about an 8:5 proportion to the outer ring. Not
  coincidentally, this same proportion corresponds inversely to a Just tempered Tonic major 3rd {C, E}."
  [A just major third is 5:4; the inverse of 8:5 is 5:8. The remark is loose.]
- Figure 94 (p. 280; read from the image): two concentric rings. "Dominant Outer Cosine Ring (Primary +
  Secondary Colors)" and "Tonic Inner Sine Ring (Tertiary Colors)"; horizontal lines marked -phi and
  +phi through the C-E chord of the inner ring. Left "Chromatic Phi-damping model", right "Diatonic
  Phi-damping model". Text p. 280: "energy flowing alternately inward and outward like vibrations on a
  Chladni plate ... energy is exchanged during the transition between the two rings rather than
  actually on them".
- p. 309 to 310 (Figure 106): "smaller versions will always nest upside down in the center"; "the smaller
  dodecahedron is always sized by the cube root of the larger"; "calm areas in a field of interference
  act as a stabilizing lattice from which higher-order geometric patterns will crystallize".
- Mainstream: nodal circles of a free circular plate or membrane sit at Bessel-function zeros, not at
  5/8 of the radius in general; Lissajous and rose figures from two counter-rotating components with
  frequencies p and q do have p + q lobes.

### 3.5 The octave as "reflective container"

Figure 38 and p. 123 (section 1.4). Also p. 216 to 217, Figure 68: the eardrum is "a REFLECTIVE
INTERFERENCE surface", the polar form of the two reflected curves, a cardioid with the malleus ending
at the Harmonic Center.

---

## 4. Vortices, spirals, tori, hurricanes, galaxies, atoms, planets

### 4.1 Two vortices in the octave

- p. 177 (Figure 57): "the damping wells that twist inside the oscillation of a single tone can be seen
  to ripple upward into an octave as two vortices that power the spring action of the Tritone Function.
  Beginning at the Harmonic Center ..., the two Fibonacci spirals represent two vortices of energy that
  travel across the Landau damping wells. One spirals clockwise in the upper half of the octave while
  the other spirals counterclockwise in the lower half."
- p. 179: "through the swirling action of their Fibonacci vortices ... resonance is maintained".
- p. 204: "the Fibonacci series as it spirals its way through the harmonic series. And at the center of
  this cleansing vortex is the infinite golden ratio".
- p. 254 (Figure 82): on the ring, "Fibonacci proportions can be represented as spirals starting at the
  Harmonic Center and swirling into two counterbalancing Landau damping wells positioned on the ring."
- So the book's wells are two, of opposite hand, placed symmetrically either side of the centre of
  symmetry, at the golden positions. They are not at the centre.

### 4.2 Half twist

- p. 93: Shepard's double helix; "the half twist establishes the tritone interval ... at every cycle of pi".
- Principle 5 (p. 101): "within this hierarchy exists a 'half twist' reflective symmetry".
- p. 153: the 3.24-degree gap is "a miniature recursive half-period or 'half twist'".
- p. 164: the Philolaus comma is "yet another 'half twist' two levels below the octave".
- p. 259: "Landau damping was the underlying cause for the half twist at each level of the Harmonic
  Hierarchy."
- p. 291 to 292 (keyword scan): a diatonic key is "a 180-degree phase shift (or 'half twist')" of the
  Dominant ring against the Tonic ring.
- p. 324: the solar "frost line, represents a 'half twist' reduction in plasma density that occurs just
  inside Jupiter's orbit at the Harmonic Center of the solar system".
- p. 367: "The half twist occurs at 5" (fifth ring of the body model); p. 367 to 368 as in section 2.4.
- Half twist always means a 180-degree phase reversal across a damping well, repeated at every level.

### 4.3 Hurricane, double torus, counter-rotation (the central passages)

p. 259, opening of "Unfolded Dominants":

> "Landau damping was the underlying cause for the half twist at each level of the Harmonic Hierarchy.
> Like two swirling tornados drilling down into the 'cracks between the keys,' musical standing wave
> interference generates the same torsion effect as a hurricane."
>
> "The Fibonacci series represents this increasing torque toward golden sections in the same way as a
> hurricane forms its two golden spirals into the center. This physical twisting action, known as the
> Coriolis Effect, also occurs in the standing wave of a tone. Instead of a hurricane's double torus of
> swirling air and water currents, diatonic music forms a pattern of harmonic sine and cosine waves in
> phase-quadrature and traveling in opposite directions"

p. 259 footnote 120 (repeated in the glossary, p. 384):

> "The spin is accompanied by the formation of a double torus flow (like stacked donuts) where each
> torus rotates in opposing directions while pulling material inward to a common center, forming a disc
> of material spiraling in between."

p. 260: the two rings "must each intersect the center of the other ring to mimic the way in which sine
and cosine waves balance with one another in phase-quadrature"; "the dual rings represent the Coriolis
Effect at work in a hurricane on the surface of the Earth".

p. 261:

> "the intersection area between the dual rings is analogous to a cutaway view of half of a hurricane
> seen from the side with air and water flowing in opposing directions above and below a disk of
> clouds. The dual rings are then simply a slice through a double torus (or interlocking donuts if you
> prefer) that grind against one another to produce torque in the middle and increasing toward the eye.
> The only way for the hurricane to stop is for one of the two rings to stop rotating and collapse back
> to a single ring."

p. 262:

> "they both balance around the Tonic major 3rd {C, E} to form a central axis just like a hurricane's
> eye. The Yellow and Orange Dominant chords act very much like the arms of a musical Coriolis Effect to
> stir up a harmonic hurricane, one rotating left while the other rotates to the right ... Their
> directional opposition then creates torque that is represented geometrically by the intersecting disk
> region between the rings, which then pulls inward to the Tonic eye."

p. 264, table of equivalents: Top Ring / Bottom Ring = In-Phase / Phase-Quadrature = Sine / Cosine =
Folded / Unfolded = Major / Minor = Tonic / Dominant = Resolution / Tension = Tertiary / {Primary,
Secondary} = "Top Torus / Bottom Torus" = "Clockwise / Counterclockwise".

p. 281: "like the physical model of the Chromatic Ring as a horizontal view of Earth's magnetic field
and the Diatonic Dual Rings as a vertical cut-away view of a hurricane, the Chromatic Dual Rings now
give us a top down view of the hurricane." The "Chromatic Torus" (Figure 95) is the dual ring in 3D.

p. 290: "the countercurrent Coriolis rotations of a double torus, or harmonic hurricane".

p. 306, opening of "Coriolis Effect":

> "It is a fact of nature that a hurricane spirals due to the difference in density to temperature in
> our atmosphere. As air currents gather large quantities of water into huge clouds, the atmosphere at
> the center of a hurricane becomes denser than the surrounding air, creating pressure and causing the
> formation of a spinning vortex. The Milky Way galaxy does the same thing ... In each case and at
> every level, it is the density differential and corresponding torque that starts everything moving."
>
> "A central feature of these natural spinning vortices is the formation of giant arms that spiral
> inward. As we saw earlier, this is due to the Coriolis Effect caused by two rotating toruses (or
> donuts) of material spinning in opposite directions, one on top of the other, that generate
> increasing torque toward the central eye. Like the Chromatic Torus model, their outer surface rotates
> over and into the donut hole causing anything on the surface of each torus to spiral continuously
> inward like a vortex. And as pressure builds at the center and velocity increases around the eye,
> harmonic shapes will begin to form inside the spiral container."

What these passages say, in order:

1. Two tori, stacked, rotating in opposite directions (top clockwise, bottom counterclockwise).
2. They stand for the sine (in-phase) and cosine (quadrature) component groups, 90 degrees apart.
3. Both pull material inward to one centre; the cloud disc spirals in between them.
4. The shear between them is a torque that grows toward the eye.
5. Two golden spirals run into the centre.
6. The centre is denser and at higher pressure; velocity rises around the eye; "harmonic shapes" form there.
7. The storm stops only when one ring stops and the pair collapses to one ring.

Mainstream: a tropical cyclone has a low-pressure, warm, less dense core; inflow near the surface and
outflow aloft that turns anticyclonic; the Coriolis force does not create a double torus.

### 4.4 The eye, the calm ring, and the Ivan pentagram

- p. 281: the "calm nodal ring at about an 8:5 proportion to the outer ring" (section 3.4), in the model
  the same page calls the "top down view of the hurricane".
- p. 308: the inner ring is "a freestanding nodal ring of calm"; the outer ring "the resonant anti-node".
- p. 306: "hexagonal and pentagonal formations of clouds were spotted in the eyes of powerful storms,
  such as hurricanes Ivan and Dennis"; Saturn's polar hexagon.
- p. 308:

> "A pentagram will always form between the outer and inner rings of a circular cymatic container as a
> result of harmonic Partial 4 resonating countercurrently to the fundamental frequency of any
> container. From this we know that the winds in Ivan's eye must have been rotating at a 4:1 ratio to
> the winds at its outer edge (equal to a double octave harmonic frequency in a container) in order to
> generate the 4 + 1 = 5 points of a pentagram."
>
> "a double octave harmonic will create a pentagram that aligns with the Tonic major 3rd on the calm
> inner ring. As a coherent pathway and rational substitute for Phi and the Fibonacci series, the
> pentagram geometry with its 5:3 major 3rd alignment represents the first stage of damping in a
> circular or spherical standing wave. In music, this becomes the Tonic major 3rd of the Tritone
> Function, acting like a light caliper brake on resonant vibration. We can bet this was also the
> process occurring in Hurricane Ivan, perhaps right at the peak of the storm."

  ["5:3 major 3rd" is a slip: 5:3 is the major sixth, the major third is 5:4.]
- Figure 105 (p. 309; read from the image): a pentagram and dashed pentagon with vertices on the outer
  ring; a horizontal chord at the -phi / +phi level through C and E; caption "Double octave pentagram
  aligns with M3 on inner ring" and "Major 3rd {C, E} intersects at golden sections on pentagram".
- p. 312: "pentagonal 4:1 = 5" and "octagonal 7:1 = 8"; "Hurricane Ivan suspended a countercurrent
  pentagram over its calm eye".
- So in the book: the pentagon needs a 4:1 (or 3:2) countercurrent pair and nothing else. The golden
  ratio is not a condition for it; the pentagram is itself the "rational substitute for Phi" and the
  "first stage of damping", a brake at the storm's peak.

### 4.5 Galaxies and the solar system

- p. 18: Phi appears "in the double spirals of a hurricane and spiral galaxy". p. 46: "the same spirals
  appear in galaxies and hurricanes".
- p. 306: the Milky Way "spins into dense plasma gases that collect at the center"; the solar system
  "was itself once a spiraling disc of colliding plasma".
- p. 324:

> "When the Coriolis Effect is perfectly balanced and most coherent, two golden spirals (or Spira
> Mirabilis) begin to form. The golden spirals ... are logarithmic spirals that get wider from the
> origin by a constant factor of the golden ratio for every quarter-turn ... the heliospheric current
> sheet. It is along these damping spirals at approximate quarter turns that the planets settled into
> their stable orbits, resonating elliptically just outside of a series of concentric Phi-spaced rings."

- p. 331: "our solar system swirled into existence as a dual ring plasma standing wave"; "the planets
  had no alternative but to space along a golden spiral".
- Planetary spacing: p. 40 (Figure 14): mean ratio of adjacent semi-major axes "1.61813, or within a
  0.006% variance of the golden ratio" (with Ceres and Eris). p. 319: "the average orbital spacing is
  equal to the golden ratio, suggesting the calm damping rings on a vibrated Chladni plate"; orbits are
  "balanced symmetrically either side of Jupiter" (Figure 109): Eris/Jupiter = 10123.01/778.57 =
  13.002, Jupiter/Mercury = 778.57/59.91 = 13.444 [the same page uses 57.91 for Mercury elsewhere;
  778.57/57.91 = 13.444, so 59.91 is a misprint].
- p. 321 to 322 (Figure 110): the whole system from Mercury outward by one constant, the "enlightened
  sixth" `(43267 x 1/81)^(1/12) = 1.687741698` (checked), "the ratio of Pluto:Neptune"; "a 'solar
  semitone' of about 534.35^(1/12)"; residuals follow "a predictable sinusoidal waveform within a
  Bessel envelope". [Inconsistent with p. 40 and p. 319: the model's spacing constant is 1.6877, not
  1.618. Both are asserted.]
- p. 318: "musical gravitational constant" `k = 7:5 x 1/81 = 0.017283951` against Gauss's 0.01720209895;
  `2 pi / k + 100 k = 365.25` (checked: 365.2555).
- p. 321: Mercury's orbit "is very close to the Landau damping proportion (12^-3 x 10) ... the 'half
  twist' needed for any standing wave to form"; the Sun is the Harmonic Center.
- p. 324 (Figure 112): planet size as "velocity in a Gaussian distribution of plasma wave interference";
  each planet "formed as a node near its Phi-damping ring".
- p. 327: `Sun's radius x k = 695,000 km x k = 12012.345`.
- p. 329 to 331: Venus and Earth, 13:8; `pi x (13:8 - .007) - sqrt(.007) -> 5`;
  `Earth orbit / Venus orbit = 149.6/108.21 = 1 / (Phi / sqrt 5)` to 0.038%; "Between Earth and Venus
  lies a Phi-damping region just like that in a musical octave".
- Saturn (p. 40 to 41, Figure 15): "the Phi-proportion found in Saturn's Cassini Division ... which is
  mirrored in the inner C and D rings where the orbital material is very thin and dark ... a clear dual
  golden ratio". No radii are printed in the text. This is the only statement on Saturn's rings.
- Mainstream: planetary spacing is not golden to that precision without choosing which bodies to count;
  the Cassini Division is a 2:1 resonance with Mimas.

### 4.6 Atoms and shells

- p. 199: Bohr's "spherical standing waves of electron particles, each in its own orbit and spaced
  according to whole number proportions"; Heisenberg's half-cycle uncertainty "might just as well have
  been called the Tritone Paradox". p. 200: "musical tones acting like 'electron shells' around the
  'nucleus' of a Harmonic Center". Persistent currents in "mesoscopic Fibonacci rings" fall as the
  quasi-periodic potential strengthens [Jin et al. 1997].
- p. 338 to 339 (Figure 118): carbon-12 as the Chromatic Dual Ring: nucleus = Harmonic Center D; inner
  shell (2 electrons) = Tonic major third {C, E}, "the inner sine ring, known as the 'calm' ground
  state"; outer shell (4 electrons) = {B, A, G, F}, "the outer cosine ring, known as the 'excited'
  state". Outward transition absorbs, inward emits.
- p. 340 to 341: Haramein-Rauscher model: "a golden spiral ... swirling into the dense center of an
  atomic nucleus"; "the electromagnetic Coriolis Effect and double torus rotation in opposing directions
  like a miniature hurricane". Hydrogen radius from "a golden ellipse" [Heyrovska 2004].
- p. 345: lattice cells "spiral to form swirling vortices according to the Coriolis Effect. These
  vortices form golden spirals ... that damp or contain overly exuberant atomic resonance."
- Mainstream: stationary atomic states have no inflow or spiral; the Haramein-Rauscher model is not
  accepted physics.

### 4.7 The egg and nested Phi rings

- Rojas egg: section 3.1. p. 211: the egg is "the compressed region in a standing wave that forms around
  nodes", the damping container for 12-fold resonance; "an egg and yolk system" (p. 228).
- p. 355 (Figure 125), the RECURSIVE INTERFERENCE MATRIX: "twelve concentric rings such that each ring
  scales larger than the previous by a proportion of Phi ... the same concentric ring system used
  earlier to describe the spacing of planets ... forming nodes at quarter turns along a golden spiral".
  Printed dimensions: y-axis period 4 pi; x-axis "amplitude period of 12"; "z-axis = Phi recursion with
  ring radius dimension of R^(1/(Phi^n)), n = {1..12} and wave frequency following the harmonic series
  sin(n x x)". Waves scale by whole numbers (1x to 12x), rings by Phi. "From maximum resonance at
  center to maximum damping at the outer ring."
- p. 359: R = 2 pi; sum of the twelve ring areas "about 200.674"; divided by Phi it equals the outer
  circle's area 124.0248. Checked: with radii `R / Phi^n`, n = 0..11, the sum is 200.675 and the ratio
  1.61802. [So the rings are `R / Phi^n`; the printed `R^(1/Phi^n)` is a notation slip.]
  `pi : Phi^2 = 1.19998 = 6:5`.
- p. 367: in the twelve-ring body, "the half twist occurs at 5"; inside ring 5 "pi and cyclic harmonic
  proportions [are] in control to resonate and cause growth", from ring 5 outward "Phi becomes dominant
  to reflect or dampen the inner resonance".

### 4.8 The harmonic hierarchy (five levels)

p. 163, Principle 21 (fn 84), as printed:

```
TwelfthTone   = 2^(2/3456) = 2^(12^-3) = 2^((12^-2)/12)  = 1.000401207
Tone          = (TwelfthTone)^12       = 2^((12^-1)/12)  = 1.004825126
Semitone      = (Tone)^12              = 2^((12^0)/12)   = 1.059463094
Octave        = (Semitone)^12          = 2^((12^1)/12)   = 2
TwelfthOctave = (Octave)^12            = 2^((12^2)/12)   = 4096
f(n) = 2^(12^n / 12),  n = {-2..2}
```

"These five layers act as a harmonic projection screen ... Any property found at one level of this
hierarchy will apply at all levels." Checked: 2^(2/3456) = 1.000401207. [`2/3456 = 1/1728 = 12^-3`, as
printed; the level names "one-twelfth of a tone, one tone" on p. 163 are the book's own; 1.0048 is a
twelfth of a semitone.] p. 164: the Philolaus comma divided by the seed "is exactly 72". Checked:
(9/8)/27 divided by 12^-3 is 72 exactly; divided by 1.000401 it is 0.0416. The claim holds only against
the exponent, not the ratio. Principle 23 (p. 166): the same proportions hold "across the hierarchy of
a semitone, octave and 12-octave frequency spectrum". p. 165: Phi-damping "propagates upward through
the INTERFERENCE hierarchy ... to twist linear harmonics like a miniature tornado".

### 4.9 What is in the book and what is not

| Claim | In the book? | Evidence |
| --- | --- | --- |
| A hurricane eye at 5/8 of the outer radius | Not stated. Inferable only. | p. 281 gives a "calm nodal ring at about an 8:5 proportion to the outer ring" for a round Chladni plate and for the chromatic dual ring, and the same page calls that model the "top down view of the hurricane". p. 308 and p. 312 tie the calm inner ring to Ivan's "calm eye". Nowhere is an eye or eyewall radius given, and "eyewall" does not occur in the book. |
| A counter-rotating double torus as the storm | Yes | p. 259 fn 120, 261, 264, 290, 306, 384 |
| The two tori as sine and cosine groups in phase quadrature | Yes | p. 259, 260, 264 |
| Two golden (quarter-turn, factor Phi) spirals into the centre | Yes | p. 18, 259, 324 |
| Collapse when one ring stops | Yes | p. 261, one sentence |
| Collapse when Phi is lost; the eye filling | No | Nothing links the golden ratio to the storm's survival, and nothing describes an eye filling. |
| The Landau well is the eye | No | The wells are two, off-centre, at the golden positions (p. 177, 254). The eye is the "central axis" on the Tonic major third (p. 262) and the calm inner ring (p. 308). |
| Energy taken by the well is returned to a ring outside it | No | The book has exchange between partials and a net loss (p. 134 to 135, 254, 386). |
| 2:1 producing rings | No | 2:1 gives a triangle (p. 247) by the rule "add both numbers" (p. 308 fn 128). The two rings are the container's own n = 2 nodes (p. 308). "2:1" otherwise means the diatonic scale's doubled sampling of the wholetone rings (p. 290 to 292, 348). |
| 4:1 with Phi producing a five-fold eyewall | Half. 4:1 countercurrent gives the pentagram (p. 308); Phi is not a condition. | The pentagram lies "between the outer and inner rings", aligned to the inner ring's major third; it is a "rational substitute for Phi" and a brake. 3:2 gives five as well (fn 128). |
| Fibonacci ratio 5/8 used as a radius | Only the 8:5 nodal ring above | Other radii: Phi-spaced rings (p. 324, 355); cube-root nesting of pentagons (p. 310). |
| Dense, high-pressure centre | Yes (opposite to a real storm) | p. 306 |
| Number of arms | Two | "two golden spirals", "double spirals" (p. 18, 259, 324); "giant arms" unnumbered on p. 306 |
| Decay rates, time constants, viscosity, any fluid equation | No | The book has no equation of motion of any kind. |

---

## 5. Brain, EEG, heart, coherence

- No EEG band, brain-rhythm frequency or frequency ratio is named anywhere in the book. A search for
  EEG, alpha, theta, gamma (as rhythms), Hz values for the brain, heart rate and HRV finds nothing in
  the body text. One bibliography entry mentions heart rate.
- p. 215: Russian "brain music therapy" [Levin 1996] converted brain waves to music and played them
  back. "The only way this can possibly work, of course, is if brain waves are composed of the same
  harmonics preserved in musical form. The conclusion is simple: our brain thinks in harmonics."
- Principle 28 (p. 181): "suggests the human brain is itself organized like a standing wave".
- p. 209: silent Fibonacci gaps "must also appear as calm patterns in our inner ear and indeed as quiet
  neural regions in our brain".
- p. 217 to 218: the auditory cortex ("Brodmann Area") as "three concentric rings identified as primary,
  secondary and tertiary"; neuron firing rates fit "a Cartesian two-dimensional Gaussian model"
  [Platt and Glimcher 1998]; "the Gaussian rings of the cortex (probably a simplified Chladni pattern)".
  Principle 32: the Brodmann Area "may also be organized as a REFLECTIVE INTERFERENCE neural network".
- p. 222 to 229, Holonomic Harmonics: Pribram and Bohm's holonomic brain theory, "all cognition as the
  product of standing wave interference patterns in the brain"; two sources (two ears, two eyes) give
  "a double standing wave hologram"; music is heard as "phase shifts between a persistent,
  time-coherent reference scale (e.g., a coherent reference beam) and incoming melodies". Principle 33
  (p. 228). Prediction (p. 229): "the brain is a 5-fold 12th-power hologram that follows the same
  symmetrical Gaussian REFLECTIVE INTERFERENCE resonance model". Footnote 106: holonomic theory "need
  not be taken as validation".
- Coherence defined (p. 196): "The degree of coherence is equal to the interference visibility, or how
  stable a given interference pattern is. Standing waves exhibit the greatest stability and coherence".
  Spatial coherence is 12-fold, temporal coherence 5-fold (p. 206).
- Heart: anatomical only. "Your slightly slanted heart" sits at "the Harmonic Center of a REFLECTIVE
  INTERFERENCE distribution" (p. 204); heart and lungs as a "double cardioid" (p. 202); in the body
  model "the Phi-damping location was located precisely at the heart of the bio-harmonic Tritone
  Function at {E, F}" (p. 358). Nothing on heart rhythm or heart-brain coupling.
- p. 361: the brain forms "according to a Gaussian Random Field"; p. 343: lithium as "the Cyan Tonic
  fundamental of the atomic octave" calms.
- For this app: the book gives no brain-rhythm physics to implement. Every mapping from EEG ratios to
  its model is ours.

---

## 6. Audio and timbre statements useful to a sound engine

- Odd and even (p. 105 to 106): sine components are "odd", cosine "even", 90 degrees apart
  ("phase-quadrature"). Odd weighting (flute) is "'pure' or calming"; clarinet "hollow or nasal"; even
  weighting (brass) "bright, brash or perhaps tense"; mixed (saxophone, tenor voice) "more complex and
  balanced". [The book assigns sawtooth to both odd and even in different sentences.]
- Inharmonicity (p. 107): stretch "no more than about 1.2 cents" is fused by the ear.
- Widest gap (p. 110): the major sixth 5:3 between two pure tones is the least destructive interval;
  fn 45: `5:3 x 3:2 = 2.5 = 2:1 x 5:4`. The tritone 7:5 gap is wider than the minor sixth's or the fourth's.
- Which partials resonate (p. 130, 132, 179): 1 to 12 resonate; 13 and above are damped, "die out as
  they get ever nearer to Phi". Principle 15 (p. 157): "harmonics above the thirteenth partial are
  increasingly damped". Principle 17 (p. 158): they are also "increasingly non-aligned, making them
  seem harmonically unresolved".
- Phi-damped partials (Figure 51, section 3.1): cosine-aligned to Phi locations: 4, 6, 11, 14, 16; sine
  and cosine: 1, 9; close: 10, 12, 15; not aligned: 2, 3, 5, 7, 8, 13. "The greater the wave symmetry
  in Phi-damping, particularly when weighted toward the out-of-phase cosine component, the greater is
  the perceived timbral dissonance" (Principle 15).
- Timbral consonance, Principle 16 (p. 158), most to least consonant: 1 major 6th / minor 3rd ("Not
  Phi-damped"); 2 minor 6th / major 3rd ("Not Phi-damped"); 3 perfect 5th / 4th ("Even Phi-damped");
  4 minor 7th ("Odd Phi-damped"); 5 major 2nd ("Odd/Even Phi-damped"); 6 major 7th; 7 minor 2nd ("Near
  Odd/Even Phi-damped and Odd Phi-symmetric").
- Timbral tension, Principle 18 (p. 158), most tense to most resolved: Leading Tone (even pi-aligned),
  Dominant, Subdominant (odd pi-aligned), minor 7th, Mediant (odd pi-symmetric), Submediant,
  SuperTonic, Tonic (fully symmetric).
- Interval consonance and tension tables: Principles 9 and 8, section 1.4.
- What damping sounds like (p. 152, 157): partials near damping points "exhibit less free resonance,
  sounding more 'pinched down'"; "something like striking a cymbal while pinching its edge - the
  damping and energy loss is greatest closest to the edge". Damping is silence and shortened ring, not
  added noise: "crystalline silence" (p. 383), "the silent 'black hole' that pinpoints the golden
  ratio" (p. 180).
- Dissonance redefined (p. 160): Helmholtz roughness peaks near 35 beats per second (Zwicker and Fastl:
  70); the book rejects beating as the definition and puts "proximity of harmonic wave partials to
  Phi-damping locations" in its place.
- Direction of energy flow (p. 161 to 162): partial 6 gives energy to partial 1; "a continuous energy
  flow downward by a perfect 5th"; heard as "temporal movement in the direction of energy flow"
  (Principle 20). Below the Harmonic Center tones tend up, above it down (Principle 29, p. 183 to 186):
  Diatonic Phase 1 = tritone {B, F} = {up, down}; Phase 2 = major third {C, E} = {down, up}.
- Partial 5 as the audible pathway (p. 183); partial 9 as centre (p. 154): ninth chords give "the
  pleasing and calm sensation".
- Timbre equals harmony (Principle 19, p. 159): "the wave components of a flute might be shown to be a
  cognitive equivalent to the un-damped resonance of a major 6th interval".
- Tuning (Principle 22, p. 164): 12-tone equal temperament is "the one true natural tuning"; the
  five-level hierarchy of section 4.8.
- Major is weighted above the Harmonic Center ("happy-bright"), minor below ("sad-dark") (p. 186, 292).
- Colour (p. 232, Principle 34 p. 238): visible light as one octave, 375 to 750 THz; twelve colours from
  370 THz upward by 2^(1/12), Indigo on the Harmonic Center. In C: A Yellow (primary), A# Light Green,
  B Green (secondary), C Light Blue/Cyan, C# Blue (primary), D Indigo, D# Violet (secondary), E Dark
  Red/Magenta, F Red (primary), F# Red Orange, G Dark Orange (secondary), G# Orange. Green-Red is the
  tritone B-F; Cyan-Magenta the resolved third C-E; Cyan + Magenta mix to Indigo; Green + Red light
  give Yellow (A). "Purple" closes the colour octave at the golden ratio, between the minor and major
  sixth above the tonic (p. 237). Aquamarine marks "where Phi-damping is in full effect" (p. 349).
  Outer ring = primary and secondary colours, inner ring = tertiary (Figure 94).

---

## 7. Where the book's own arithmetic does not hold

All checked with a short Python script on 2026-12-02 (output kept in the session; values quoted above).

1. `7:122`. 5/3 - Phi = 0.048633 = 5.93/122. 7/122 = 0.057377. Principle 13's formulas give 1.67541 and
   1.60929 when 7/122 is used. The parts "6:122" and "1:122" are really 5.08/122 and 0.85/122.
2. The Gaussian derivation (p. 115) is not a derivation; step 1.3 changes the function.
3. Standard deviation 1.72845025 (p. 119) is not the standard deviation of the printed table
   (1.47 or 1.54). The later identities built on it (`5/3 + 0.1/Phi`, the "rational standard
   deviation" 1.728395, k x 100) inherit this.
4. "Minimum resonance" at sqrt 12 has y = 5.067, which is 97 percent of the maximum.
5. sqrt 12 = 3.46 is not "between a major 3rd and minor 3rd" (4 to 5); the drawn Phi band is at 4.58.
6. Figures 37 and 38 label the same curve one semitone apart.
7. "Five orders of magnitude" (p. 153, 367): the numbers shown span two decades.
8. "40 thousandths" (p. 148): the stated endpoints are 0.0636 apart.
9. Fibonacci table vs text: the table uses `Phi^n / sqrt 5`, the text says Fibonacci numbers; they
   differ by up to 38 percent at n = 1 and 14 percent at n = 2.
10. Planet spacing is given as Phi (p. 40, 319) and as 1.6877 (p. 322).
11. "5:3 major 3rd" (p. 308); "8:5 ... corresponds inversely to a Just tempered Tonic major 3rd" (p. 281).
12. Mercury 59.91 vs 57.91 Mkm (p. 319 to 320); Rojas `Phi^3 x 2 Phi` (p. 211) vs `Phi^3 : 2 Phi` (p. 130).
13. Ring radius `R^(1/Phi^n)` (p. 355) vs the area sum on p. 359, which needs `R / Phi^n`.
14. "Philolaus comma / seed = exactly 72" holds for the exponent 12^-3, not for the ratio 1.000401.
15. The hurricane's centre is said to be denser and at higher pressure (p. 306).

None of these changes what the owner wants built. They decide which of the book's numbers can be used
as numbers: use Phi, 5/3, 13/8, 21/13, 1/81, 68.754 degrees, 72 degrees, 8:5, 4 + 1 = 5, Phi per
quarter turn, 2^(12^n/12). Do not use 7/122, 1.72845, "five orders" or "40 thousandths" as quantities.

---

## 8. Comparison with `docs/spec/vortex-physics.md`

Verdicts: MATCHES (page), DIFFERS (book X, spec Y), NOT IN BOOK (the spec's own construction).

### Section 4, the eye

| Spec element | Verdict |
| --- | --- |
| Reference eye at `x_e = 1/phi = 0.618`, "the 8 to 5 proportion of the reference model's inner nodal ring" | DIFFERS slightly. Book: "about an 8:5 proportion", i.e. 0.625 (p. 281), for the calm nodal ring of the dual-ring / Chladni model; it is never called the eye radius. Spec: 0.618. Edit E1. |
| Eye not placed; radius follows circulation and heat; eye clears by subsidence | NOT IN BOOK. The book has no dynamics. In the book the calm ring is a nodal ring of a standing wave in a reflecting container (p. 281, 308). |
| Dense tracer blob at centre when weak; clear eye when strong | DIFFERS in sign from the book's words: the book's centre is "denser ... creating pressure" (p. 306) and yet "calm" (p. 308, 312). The spec follows real storms. Keep; note it (E9). |
| Each eye holds the next level | MATCHES in kind: "smaller versions will always nest ... in the center" (p. 309), "any property found at one level ... will apply at all levels" (p. 163). The book's nesting scale is Phi per ring (p. 324, 355) or cube root (p. 310); the spec's is measured. |

### Section 5, arms and rings

| Spec element | Verdict |
| --- | --- |
| Golden spiral pitch `tan p = 2 ln(phi) / pi` (factor Phi per quarter turn) | MATCHES (p. 324: "wider ... by a constant factor of the golden ratio for every quarter-turn"). |
| `N` arms, one per cascade member | DIFFERS. Book: two golden spirals (p. 18, 259, 324). Spec: N. Edit E2. |
| Rings where members sit; golden spacing between levels | MATCHES in kind: "concentric Phi-spaced rings", bodies "at approximate quarter turns" along the spirals (p. 324, 355). |
| Phase break of an arm when a step misses Phi | NOT IN BOOK. |
| 5.2 octave rings as antinodes of `eta` | DIFFERS. Book: 2:1 makes a triangle (p. 247); rings are the container's n = 2 nodes (p. 308). See 17.4. |
| 5.3 beads where golden and octave moisture overlap | NOT IN BOOK. |

### Section 8, damping and the golden ratio

| Spec element | Verdict |
| --- | --- |
| "Laminar flow at the golden ratio is the absence of resonance" | MATCHES the book's claim: Phi is "anti-harmonic", "standing waves cannot form when reflected at or near" it (p. 132); maximum damping at Phi (p. 139 to 140). |
| Simple ratios (2:1, 3:2) resonate | MATCHES (p. 108 to 110). The book's strongest resonance is 5:3, not 2:1 or 3:2 (p. 110, 138). |
| Damping as shear, phase mixing and critical-layer resonance; "the fluid form of Landau damping" | NOT IN BOOK as mechanism. The book's Landau damping is exchange between crossing partials near Phi locations with a net loss (p. 133 to 136). The direction rule agrees: slower gains, faster loses (p. 135). |
| "It takes no side on what it means for the brain" | Consistent with the book having nothing on brain rhythms (section 5). |

### Section 13, sound

| Spec element | Verdict |
| --- | --- |
| Roughness `n_j` as noise bandwidth, cleared at rate `gamma_j` | NOT IN BOOK. Book: damping "pinches" a partial and takes its energy (p. 152, 157); dissonance is nearness to Phi locations (p. 160). Compatible in direction: more damping, less roughness. Edit E8. |
| No beating, no detuned pairs | Compatible: the book rejects beating as the definition of dissonance (p. 160). |
| `blend_j`, the shared envelope of a step | NOT IN BOOK. |
| `pent` adds "the fifth partial of the outer member at very low level" | DIFFERS in detail. Book: the pentagram is made by partial 4 (the double octave) running countercurrent (p. 308); partial 5 is the "coherent pathway" that partial 4 "opens up" (p. 312, 183). Edit E7. |
| `ring_j` sets the octave bloom | NOT IN BOOK. |
| `q` exported | Book gives it a timbre meaning: sine/odd/in-phase is calm and resolved, cosine/even/quadrature bright and tense (p. 106, 264; Principles 15, 17). Edit E8. |
| Section 21 note: "'Golden ratio damping' in audio. Not an established acoustic phenomenon" | Stands. The book asserts it (p. 132) on the loudspeaker-box and pinned-drum examples. |

### Section 17.1, two layers

| Spec element | Verdict |
| --- | --- |
| Two stacked counter-rotating layers | MATCHES (p. 259 fn 120, 261, 264, 306, 384). |
| The simulated sheet is the disc between them | MATCHES ("forming a disc of material spiraling in between", fn 120; "above and below a disk of clouds", p. 261). |
| Lower layer inflow, upper layer outflow (`a_up = -a_bar`) | DIFFERS. Book: "each torus ... pulling material inward to a common center" (fn 120); "anything on the surface of each torus [spirals] continuously inward" (p. 306). Both faces next to the disc flow inward. Spec: outflow aloft, from meteorology. Edit E3. |
| Counter-rotation only outside `x = 0.80`, only as `q` rises; one shared core | DIFFERS. Book: the tori counter-rotate as wholes, top clockwise and bottom counterclockwise (p. 264), and the torque between them grows "toward the eye" (p. 261, 306). Spec: co-rotating core, counter-rotation at the rim. Edit E3. |
| Lock `q` as the reference model's quadrature | MATCHES the idea (two rings = sine and cosine groups "in phase-quadrature and traveling in opposite directions", p. 259 to 260). NOT IN BOOK: any measure of it; wPLI is ours. |
| Exchange of vorticity and moisture between layers | NOT IN BOOK. The book has the rings "grind against one another to produce torque in the middle" (p. 261). |

### Section 17.2, the phi-damping well

| Spec element | Verdict |
| --- | --- |
| `y(u) = u^2 / (phi^|u| / sqrt 5)` | MATCHES (p. 116, 117). |
| `u* = 2 / ln(phi) = 4.156` is where y is greatest | MATCHES the formula. Book prints 4.16 = cube root of 72, y = 5.228 (p. 120). |
| Well profile `Lambda = 1 - y(u)/y(u*)`, deepest at the centre, zero at the eyewall | NOT IN BOOK. In the book y is resonance amplitude along the twelve steps of an octave; y = 0 is the unison end, the most consonant point, not the most damped. The book's damping point on the curve is n = sqrt 12 = 3.464 (p. 120), 0.70 of a step below the peak, and its drawn Phi band is at 4.58. Edit E4. |
| One well, centred, inside the eye | DIFFERS. Book: two wells of opposite hand, off-centre at the two golden positions, 180 degrees of a half-period apart in mirror image (p. 152, 177, 254). The centre is the "Harmonic Center", a point of symmetry and of calm, the "damping axis" (p. 254), and the eye is the "central axis" (p. 262). Edit E4. |
| Damping node at ratio Phi, resonance at ratio 5/3; return ring at `(5/3)/phi = 1.0301` outside the node | MATCHES the two numbers (p. 138 to 140). Reading them as radii is the spec's own. The spec's remark that 7/122 fails is right; details in section 2.3. |
| The well is conservative; energy is returned as swirl in a ring | NOT IN BOOK, and DIFFERS in emphasis: the book has exchange plus "a net loss of energy in the wave system" (p. 386), "eventually brings all waves to rest" (p. 134), "siphoning off" (p. 254). Edit E5. |
| Exchange direction at the eyewall ring (faster fluid gives to the wave, slower takes) | MATCHES (p. 133 to 135). |
| Well strength `chi_phi * q * g_ch2` | NOT IN BOOK. In the book the wells are always present in any standing wave; they are not switched by anything. |
| Available from the book and unused: widths | Damping region 21/13 to 13/8 around Phi (p. 146): in ln-ratio, -0.00164 and +0.00430. Resonant gap 5/3 -/+ 1/81 (p. 141): ln half-width 0.0074. Edit E4. |

### Section 17.3, collapse

| Spec element | Verdict |
| --- | --- |
| No collapse rule; structures fade as their measured drivers fade | Compatible. |
| Loss of the lock ends the counter-rotation and the storm decays | MATCHES ("The only way for the hurricane to stop is for one of the two rings to stop rotating and collapse back to a single ring", p. 261). |
| Loss of golden alignment removes the well, the eyewall ring breaks up, the eye fills | NOT IN BOOK. Nothing ties Phi to the storm's survival; no eye-filling is described. The pasted summary's "collapse when phi is lost" has no source in the book. Edit E6. |

### Section 17.4, the cymatic field

| Spec element | Verdict |
| --- | --- |
| A standing-wave field on the disc with nodal rings | MATCHES (p. 280 to 281, 308). |
| A node at the eyewall | MATCHES ("the inner ring becomes a freestanding nodal ring of calm", p. 308). |
| A node at the rim (`pin` = 1 on member rings) | DIFFERS. Book: "the outer ring acts as the resonant anti-node" (p. 308), "a boundary reflecting energy back inward" (p. 281). Spec: pinned to zero. Edit E7a. |
| Inner ring at `1/phi` of the outer | DIFFERS slightly: "about 8:5", 0.625 (p. 281). Edit E1. |
| 2:1 step produces the standing rings | DIFFERS. Book: rings are "n = 2 nodes" of the container whatever is played (p. 308); 2:1 gives a three-fold figure (p. 247, 308 fn 128); the container also has "m = 12 diametric modes". Edit E7b. |
| Drive at four cycles per turn | NOT IN BOOK. The only "4" is partial 4 for the pentagram. |
| Energy moves in and out between the rings | MATCHES ("energy flowing alternately inward and outward ... exchanged during the transition between the two rings rather than actually on them", p. 280). |

### Section 17.5, the pentagonal eyewall

| Spec element | Verdict |
| --- | --- |
| Inner winds four turns to the outer's one, opposite sense, 4 + 1 = 5 | MATCHES (p. 308). |
| Forcing `cos(5 theta - (phase_a - phase_c))` | NOT IN BOOK as a formula; it is the correct statement of the book's "add both numbers" rule for a countercurrent pair. |
| Source is an octave-chain pair a double octave apart | MATCHES ("double octave harmonic", p. 308). The book's pair is the eye winds against the outer-edge winds. |
| Gated by `chi_phi` (needs a golden eyewall) | DIFFERS. Book: 4:1 countercurrent alone; the pentagram is the "rational substitute for Phi" (p. 308). Edit E7c. |
| Located on the eyewall ring only | DIFFERS. Book: "between the outer and inner rings", vertices on the outer ring, aligned to the inner ring's major third at golden sections (p. 308, Figure 105), and "suspended ... over its calm eye" (p. 312). Edit E7c. |
| Only 4:1 gives five | DIFFERS. Book: 3:2 countercurrent also gives five (fn 128); and by the same rule 2:1 gives 3, 3:1 gives 4, 5:1 gives 6, 7:1 gives 8 (p. 247, 312). Edit E7b. |
| Pentagon as a five-mesovortex instability of the vorticity ring | NOT IN BOOK. Book: "the first stage of damping", "a light caliper brake on resonant vibration", "perhaps right at the peak of the storm" (p. 308). |
| Cohen weight | Not Merrick; out of scope here. |

### Section 17.6

Cohen's ch2 is not in Merrick's book. Out of scope.

### Section 20 and 21 rows that cite the book

- "The well's shape y(r), its return ring and the 5/3 against phi offset" (section 20): correct to call
  these modelling choices. Add that the centred single well and the energy return are also choices.
- Section 21 "The well": "Mapping its peak onto the eyewall, and placing the return ring at the 5/3
  resonance outside the phi damping node, are my readings." Correct. Add the page references and the
  two-well fact.
- Section 21 "5/8": correct that it is a calibration. Add that the book's figure is "about 8:5" for a
  nodal ring (p. 281), not an eye.
- Section 21, last sentence of "What section 17 takes from real meteorology": "'4 + 1 = 5' is Merrick's
  reading": correct (p. 308).

---

## 9. Proposed spec edits

Each is a text or parameter change for `docs/spec/vortex-physics.md`. None has been applied.
"Faithful" options change behaviour and need the owner's choice; "label" edits only correct attribution.

**E1. 8:5, not 1/phi (sections 4, 17.4, 21).** Label, plus one parameter.
Old gist: reference chain "settles at `x_e = 1/phi = 0.618`, the 8 to 5 proportion of the reference
model's inner nodal ring".
New: "settles at `x_e = X_REF`. The reference model gives 'a calm nodal ring at about an 8:5 proportion
to the outer ring' (Merrick p. 281), which is 0.625; 1/phi = 0.618 is 1.1 percent smaller. `X_REF` is a
parameter, default 0.625, with `B_C0 = B0 * D_REF / X_REF^2`. The book does not call this ring the eye;
it is the nodal ring of its round-plate model, which it calls the top-down view of the hurricane."
Follow-on: T9 "0.618" becomes `X_REF`; 17.1 "beyond x = 0.80 (at x_e = 0.618)" recomputed.

**E2. Two arms (section 5.1).** Faithful option.
Old gist: "With N members, every ring carries N sources"; "each further locked rung adds ... one more arm".
New: "The reference model has two golden spirals into the centre (Merrick p. 18, 259, 324). Arm count is
`ARMS`, default 2, placed half a turn apart on the reference spiral. Each further locked rung adds a
ring and an annulus of inflow; it does not add an arm. (`ARMS = N` reproduces draft behaviour.)" The
phase-break modulus `2 pi / N` becomes `2 pi / ARMS`.

**E3. Double torus (section 17.1).** Label, plus a faithful option.
Old gist: "The lower layer is the cyclonic inflow layer ... The upper layer is the outflow layer ...
This is the secondary circulation of a tropical cyclone."
New, added paragraph: "The reference model differs from this. It has two tori, one above and one below
the cloud disc, turning in opposite directions as wholes (top clockwise, bottom counterclockwise), each
'pulling material inward to a common center', with the shear between them a torque that grows toward
the eye (Merrick p. 259 fn 120, 261, 264, 306). The simulated sheet is the disc between them. The
outflow layer and the co-rotating core used here are from meteorology, not from the book." Faithful
option, parameter `TORUS_MODE`: in `book` mode `b_up = -q * b_bar` at every radius and
`a_up = +a_bar` (both faces converge; the return flow on the far side of each torus is not simulated
and T14's closure is replaced by a declared sink at the axis), and the inter-layer shear
`(1 + q) * b_bar` feeds the inflow weight so that torque rises toward the eye. Default stays `met`.

**E4. The well (section 17.2).** Label, plus a faithful option and two widths.
Old gist: "The eyewall sits at the maximum of y, the point of greatest resonance ... Damping deepens
toward the centre."
New, added: "This profile is this document's construction. In the book y is resonance along the twelve
steps of an octave; its damping point on that axis is n = sqrt 12 = 3.464 (p. 120) and its drawn golden
band is at 4.58 of 12 (68.754 degrees of 180; p. 116, 151). The book has two wells of opposite hand, one
each side of the centre of symmetry at the golden positions (p. 152, 177, 254), not one well at the
centre; the centre is its 'Harmonic Center' and 'damping axis'." Faithful option, `WELL_MODE = pair`:
two wells on the eyewall ring's inner side at azimuths `theta_w` and `theta_w + pi`, each a Gaussian of
angular half-width 3.246 degrees scaled by the level (72 - 68.754, p. 153), of opposite swirl sign,
radial centre at `x_e * 3.464 / 4.156 = 0.8335 x_e`; default stays `centre`.
Widths from the book, to replace `EYE_BLEND` in `b_jet` and the node: damping node `ln`-width
`[-0.00164, +0.00430]` about the node (21/13 and 13/8 against Phi, p. 146); return ring `ln` half-width
`0.0074` (5/3 -/+ 1/81, p. 141). Both go in the parameter table as `WELL_NODE_W` and `WELL_RING_W`.
They are smaller than one grid cell at 256 x 768 in places; if so the solver uses one cell and says so.

**E5. Conservation (section 17.2, C15, T15).** Label, plus one parameter.
Old gist: "The well is conservative. The energy it takes from the perturbation is returned as swirl".
New: "The energy the well takes is returned as swirl in the fraction `WELL_RETURN`, default 1. The
return is this document's construction. The book describes exchange between partials at the well with
'a net loss of energy in the wave system' (Merrick p. 386; also p. 134, 254); `WELL_RETURN < 1` is the
reading closer to it. It gives no number." `d(e_J)/ds = WELL_RETURN * P_w(k) - ...`; T15 closes on that.

**E6. Collapse (section 17.3).** Label.
Old gist: "When the lock or the golden alignment goes: ... The eye fills."
New, added: "Of these, only the first has a source in the book: 'The only way for the hurricane to stop
is for one of the two rings to stop rotating and collapse back to a single ring' (Merrick p. 261). The
dependence of the well on golden alignment, and the filling of the eye, are consequences of this
document's equations, not statements of the reference model." T16's two cases are labelled the same way.

**E7. Cymatic field and polygons (sections 5.2, 17.4, 17.5, 13).**

- E7a, faithful: the rim is an antinode. Old: `pin(rho)` includes "sum over octave members of gauss(rho
  - rho_j)" and the cavity's "two nodes on the rim and the eyewall". New: pin only inside the eyewall
  (`pin = 1 - E`) and outside the outermost annulus; zero radial gradient at the member rim. "The inner
  ring is a nodal ring of calm, the outer ring the resonant anti-node (Merrick p. 308)." The cavity
  fundamental becomes a quarter wave: `omega_1` is halved, and `C_WAVE` is retuned against `X_REF`. T17
  becomes "node at the eyewall, antinode at the rim, within one cell".
- E7b, faithful: one polygon rule in place of rings-from-2:1 and pentagon-from-4:1. Old: 17.4 "for an
  exact 2 to 1 step ... the second mode adds a nodal ring"; 17.5 only the 4:1 case. New: "The
  reference model's rule (Merrick p. 247, 308 fn 128): two rhythms in the ratio p:q turning against each
  other make a figure with p + q points. So for every pair of octave-chain or locked members whose
  measured ratio is within tolerance of p:q with p + q <= 12:
  `F_hat += POLY_GAIN * w_pq * b_e^2 * cos((p + q) theta - (q * phase_hi_turns - p * phase_lo_turns)) * window(rho)`.
  2:1 gives 3, 3:1 gives 4, 4:1 and 3:2 give 5, 5:1 gives 6, 7:1 gives 8, 11:1 gives 12. The golden
  ratio is no p:q and gives no figure." The rings stay as the container's two nodal rings and are
  driven by any member, not by the octave in particular. The exact phase expression needs a short
  derivation before code; the 4:1 case must reduce to the present 17.5 formula.
- E7c, faithful: pentagon gate and place. Old: `PENT_GAIN * chi_phi * chi_oct * ... * gauss(rho -
  rho_e; EYE_BLEND)`. New: drop `chi_phi`; `window(rho)` spans the annulus from the eyewall to the rim
  with its weight toward the rim (vertices on the outer ring), "between the outer and inner rings"
  (p. 308). Add: "The book calls the pentagram the first stage of damping, 'a light caliper brake'
  (p. 308)": optional term `alpha_tot += PENT_BRAKE * pent` on the eyewall ring, default 0.
- E7d, label, section 13: "`pent` adds the fifth partial" becomes "`pent` adds the fourth partial (the
  double octave that makes the figure, Merrick p. 308) and the fifth (the pathway it opens, p. 312),
  both at very low level".

**E8. Sound (section 13).** Additions, all optional and all driven by fields already exported.

- Roll-off: "No partial above the twelfth is rendered for any member; partials 10 to 12 are attenuated
  (`PARTIAL_TOP = 12`). The reference model damps everything from the thirteenth up (Merrick p. 132, 157)."
- `q` to timbre: "`q` sets the share of even (cosine, quadrature) partials 2 and 4 against odd ones; the
  book reads odd as calm and resolved, even as bright and tense (p. 106, 264)." Declared as a mapping.
- Damping is silence: "The well shortens and narrows a partial (lower `width_j`, lower level); it never
  adds noise. The book's image is a cymbal pinched at the edge (p. 157)."
- Colour, if the vortex or sound thread wants one: Principle 34 table (section 6), with Indigo at the
  centre of symmetry and aquamarine for the damping zone.
- No change to the no-beating rule; the book supports it (p. 160).

**E9. Evidence notes (section 21).** Label. Replace "read from the book itself on 2026-12-01 ...
Principle 13" by a pointer to this file, and add three sentences: the book contains no equation of
motion, no decay rate and no brain-rhythm ratio; its hurricane has a dense high-pressure centre
(p. 306), which the spec does not follow; "eye at 5/8", "2:1 makes rings", "phi-loss collapse" and
"energy returned to the eyewall" came from the pasted summary and are not in the book.

**E10. For the signal engine, not the vortex spec (noted for `signal-engine.md`; no edit proposed here).**
The engine's golden tolerance of 0.03 in ln-ratio reaches from Phi to 1.667. `ln(5/3) - ln(phi) =
0.0296`. In the owner's reference model 5/3 is the point of greatest resonance and Phi the point of
greatest damping, so a pair at 1.66 that the engine counts as "golden" is, by the book, the opposite
pole. Separating them needs a ratio uncertainty below about 0.010 in ln-ratio (a third of the gap),
which at 8 s windows the engine does not have (spec 6.4); it needs roughly 30 s. The vortex binding
should not read a golden step as "damped" unless the pair's reported ratio interval excludes 5/3, and
the alignment display should show 5/3 beside Phi and the octave with the same chance procedure
(CLAUDE.md rule 3). I will raise this as a field request in the engine spec.

---

## 10. Check of `vortex-reference-merrick-cohen.md` section 4 against the book

| Row | Status |
| --- | --- |
| Interference function, Principle 6, "alternate form of the standard Gaussian equation" | Verified (p. 117 fn 50; p. 386). Derivation now in 1.1. |
| Reflective and integral sets | Verified (p. 123 to 126, 386). Explicit forms now in 1.4. |
| Octave closure, Principle 7 | Verified (p. 120). |
| Principle 13, 5/3, Phi, 7/122 | Verified (p. 138 to 140). The note that 7/122 does not match is right; the full breakdown is in 2.3. |
| Fibonacci damping, Principles 11, 13, 26, 27 | Verified (p. 132, 140, 181). |
| Landau damping, Principles 12, 20, glossary | Verified (p. 136, 162, 386). Add: net loss; "tone will gradually die out" (p. 135). |
| High partials, Principle 15 | Verified (p. 157). |
| Five-level hierarchy, Principles 21, 23 | Verified (p. 163, 166). |
| Double torus (glossary, Coriolis) | Verified (p. 384; also p. 259 fn 120). The fuller passages are p. 261 and 306 (section 4.3). |
| Half twist at partial 5, p. 367 to 368 | Verified. The "five orders" wording first occurs on p. 153; see 2.4 for why it is not a number. |
| Consonance and tension percentages | Verified and recomputed (1.4). |

Corrections to sections 2 and 3 of that file (the pasted summary), now that the book is read:

- "Principle 13, Landau phi-damping carves the eye": not in the book. Principle 13 is about octave ratios.
- "y(r) ... the balance between closed standing-wave resonance (pi^2) and open Fibonacci spiral
  damping (phi)": the book has pi as the mean of the curve (p. 119), not pi^2.
- "a calm inner nodal ring at an 8:5 radius ratio to the outer ring: the eyewall": the ring is in the
  book (p. 281); "the eyewall" is not.
- "Collapse ... the eye fills": only "collapse back to a single ring" is in the book (p. 261).
- "n = 2 radial nodes and m = 12 diametric modes": in the book (p. 308).
- "Inner eyewall winds at 4:1 ... 4 + 1 = 5": in the book (p. 308), as eye winds against outer-edge winds.
- "The pentagram sits on the 5:3 proportion of the inner ring ... a brake": the book says "5:3 major
  3rd" (a slip for the major third) and "a light caliper brake" (p. 308).
- Section 3, "Simulation blueprint": none of it is in the book. `r_eye = (5/8) R_outer`, the energy moved
  "outward into the eyewall shear ring", "2:1 alignment excites n = 2 radial standing-wave rings", and
  "loss of phi ... the eye fills" are the summary's own constructions.
