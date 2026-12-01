# Vortex physics specification

Status: draft 1, 1 December 2026. Written by the signal architect for the visualizer and sonification engineers. It replaces the hurricane rows of the binding table in `signal-engine.md` 9.1 once approved (section 16 lists the rows that change). The rules of `signal-engine.md` section 2 and of `CLAUDE.md` bind everything here.

The flagship picture is a fluid simulation. Every force in it is a measured value. Organisation is never switched on by a threshold: rotation, spiral arms, the eye and the calm all follow from the equations in sections 2 to 8 once the measured drive is strong enough.

Contents: 1 domain, 2 equations, 3 mean flow, 4 the eye, 5 arms and rings, 6 stirring, 7 heart and breath, 8 damping, 9 variable table, 10 scales, 11 dimensionless numbers, 12 weather, 13 sound, 14 numerics, 15 parameters, 16 corrections, 17 tests, 18 measured or modelled, 19 evidence notes.

## 1. Domain

Log-polar cylinder. Coordinates `theta` (periodic, 0 toward the nose, increasing counter-clockwise seen from above) and `rho = ln r`.

```
grid          N_THETA x N_RHO = 256 x 768, d_theta = d_rho = h = 2*pi/256 = 0.024544
rho span      768 * h = 18.850
radius law    r(f) = (F_IN / f)^GAMMA          rho(f) = GAMMA * ln(F_IN / f)
              GAMMA = 4, F_IN = 90 Hz  ->  rho = 0 at 90 Hz, rho = 18.84 at 0.81 Hz
```

Radius stands for frequency on one absolute axis. A confirmed track with integrated frequency `f_j` sits on the ring `rho_j = rho(f_j)`. Fast rhythms are inside. The step between two neighbouring members is `L_j = rho_j - rho_(j-1) = GAMMA * x_j`, where `x_j = ln(f_(j-1) / f_j)` is the engine's `log_ratio` of that pair. A golden step is 1.9248 wide, an octave step 2.7726. A zoom is a shift in `rho`.

The four scales are the bands, read from `SlowFrame.band_edges`:

| Level | Skin | Band | rho range at default edges |
| --- | --- | --- | --- |
| 0 | atom | beta and gamma, 13 to 45 Hz | 2.77 to 7.74 |
| 1 | whirlpool | alpha, 8 to 13 Hz | 7.74 to 9.68 |
| 2 | hurricane | theta, 4 to 8 Hz | 9.68 to 12.45 |
| 3 | galaxy | delta, 1 to 4 Hz | 12.45 to 18.00 |

Boundaries: at `rho = 0` and `rho = 18.85` the perturbation streamfunction and vorticity are zero and no tracer enters.

## 2. Equations

### 2.1 Navier-Stokes in conformal coordinates

Physical incompressible 2D Navier-Stokes in vorticity form, with linear drag and a vorticity source:

```
d(omega)/dt + u . grad(omega) = nu * lap(omega) - alpha * omega + F
omega = -lap(psi),   u_r = (1/r) d(psi)/d(theta),   u_theta = -(1/r) d(psi)/d(rho)
```

Scale-free variables (each has the units of a rate, 1/s, with the reference radius set to 1):

```
a = r * u_r        b = r * u_theta        W = r^2 * omega
Delta_c = d2/d(rho)2 + d2/d(theta)2      (flat Laplacian on the grid)
```

Exact identities (checked numerically, section 19):

```
W            = -Delta_c psi = d(b)/d(rho) - d(a)/d(theta)      no conformal factor
div u = 0   <=>  d(a)/d(rho) + d(b)/d(theta) = 0               no conformal factor
r^2 * (u . grad omega) = e^(-2 rho) * ( a W_rho + b W_theta - 2 a W )
r^2 * lap(omega)       = e^(-2 rho) * ( Delta_c W - 4 W_rho + 4 W )
kinetic energy         = 1/2 * integral (a^2 + b^2) d(rho) d(theta)
```

The conformal factor `e^(-2 rho)` multiplies advection and viscosity and nothing else. The Poisson problem and the divergence are flat. The term `-2 a W` says that vorticity carried inward keeps `omega`, so `W = r^2 omega` falls as `r^2`. In a semi-Lagrangian step it is exact: multiply the back-traced value by `exp(2 * (rho - rho_departure))`. The term `-4 nu W_rho` is a drift of `+4 nu` in `rho`; add it to the advecting velocity.

### 2.2 The clock

Each radius runs on its own clock. Solver time `s` is session time in seconds. The solver integrates

```
d(omega)/ds = kappa(rho) * e^(2 rho) * [ Navier-Stokes right-hand side ]
kappa(rho)  = f(rho) / F_REF = (F_IN / F_REF) * e^(-rho / GAMMA),     F_REF = 10 Hz
```

so that in scale-free variables

```
dW/ds = kappa(rho) * { -a W_rho - b W_theta + 2 a W
                       + nu (Delta_c W - 4 W_rho + 4 W)
                       - alpha_hat W + F_hat }
d(theta)/ds = kappa * b          d(rho)/ds = kappa * a        (particle paths)
```

`nu`, `alpha_hat` and `F_hat` are given in clock units, so every level has the same Reynolds number for the same drive. The system is invariant under

```
rho -> rho + c,     s -> s * e^(c / GAMMA)
```

A shift by one cascade step with the clock changed by the measured frequency ratio of that step maps the equations onto themselves. A ring turns on screen at a rate proportional to its rhythm's measured frequency. This is the symmetry the app uses; the Navier-Stokes symmetry `x -> lambda x, t -> lambda^2 t` is the special case `kappa = 1` (correction C1).

The clock changes transients only. Steady states, streamlines, the pitch of every spiral and the divergence-free constraint are those of Navier-Stokes exactly, because `kappa` multiplies the whole right-hand side.

### 2.3 Mean and perturbation

```
a = a_bar(rho, s) + d(psi')/d(theta)
b = b_bar(rho, s) - d(psi')/d(rho)
W = W_bar(rho, s) + W',      W_bar = d(b_bar)/d(rho),      Delta_c psi' = -W'
```

The mean `(a_bar, b_bar)` is the spiral-sink flow of section 3, set by the measured coherent drive. It carries all divergence (the eyewall updraft). The perturbation is divergence-free and is the simulated field:

```
dW'/ds = kappa * { -(a_bar + a' + 4 nu) W'_rho - (b_bar + b') W'_theta + 2 (a_bar + a') W'
                   - a' * G(rho)
                   + nu (Delta_c W' + 4 W') - alpha_hat W' + F_hat }
G(rho) = d2(b_bar)/d(rho)2 - 2 d(b_bar)/d(rho)        ( = r^3 * d(omega_bar)/dr )
```

`-a' G` is the vortex-Rossby-wave term: radial perturbation velocity crossing the mean vorticity gradient. It is one multiply per cell and it is kept, scaled by `vortex.vrw_gain`. It gives the eyewall its edge waves, lets a displaced eye precess, and is the term through which a vorticity skirt damps a discrete mode (section 8). `G` is zero wherever the mean is a pure potential vortex; it lives at rings, in the eye, and in levels with rotation-curve exponent below 1.

The mean is held by the drive. The body force that maintains it against drag and viscosity is not simulated.

### 2.4 Tracers

Three passive scalars, advected in concentration form by the full flow:

```
dM/ds = kappa * { -(a M_rho + b M_theta) + (nu/SC) Delta_c M - lambda(rho) M } + S_M
M_phi  moisture of the golden chain (arms)
M_oct  moisture of the octave chain (rings)
T      heat of unorganised activity (injected by the stirrers)
```

Concentration form is correct with a mass sink: fluid leaving through the eyewall updraft takes its tracer with it and nothing piles up.

## 3. Mean flow

The mean flow is two 1D profiles on `rho`, rebuilt on the CPU in double precision at every slow frame and uploaded as a 768-entry texture with `G`, `kappa`, `lambda` and `E`.

### 3.1 Member strength

For every confirmed track `j` (state `confirmed`, `harmonic_of == null`, `freq_integrated` and `height_db` not null):

```
s_j = h_j / (h_j + H_HALF)                 h_j = tracks[j].height_db.v (dB), H_HALF = 6 dB
D_j = s_j * (1 + K_EXC * E_c)              E_c = excess of the chain(s) the track belongs to, else 0
```

`E_c` is `cascades.phi.excess_a` or `excess_b` (setting, `signal-engine.md` 15), and the same for the octave chain. A track in both chains takes the larger.

### 3.2 Circulation

```
b_bar(rho) = B0 * D(rho) * x(rho)^(1 - beta(rho))
B0         = 2 * pi * F_REF / ROT_CYCLES = 0.3142 rad/s
```

`D(rho)` is linear in `rho` between consecutive members of a chain, and falls off as `D_j * exp(-((rho - rho_j)/RING_W)^2)` beyond the ends of a chain and around a track in no chain; where several apply, the largest. `x = r / r_rim = exp(rho - rho_rim)`, where `rho_rim` is the nearest member ring at or outside `rho`. `beta` is the rotation-curve exponent of the band containing `rho` (section 10). The on-screen angular rate is

```
Omega_hat(rho) = kappa * b_bar = (2 pi f(rho) / ROT_CYCLES) * D(rho) * x^(1 - beta)
```

One turn of a ring at full strength takes `ROT_CYCLES` cycles of its rhythm: 20 s at 10 Hz, 8 s at 25 Hz, 50 s at 4 Hz.

### 3.3 Inflow and the pitch law

Inside the annulus between two neighbouring members `j-1` (inner) and `j` (outer) of a chain:

```
tan p_j   = ln(R_j) / (pi/2) = 2 x_j / pi        x_j = that pair's pairs[].log_ratio.v
chi       = 1 - (1 - E_c)^EXC_POW                EXC_POW = 4
a_bar     = -b_bar * tan p_j * chi * E(rho) * breath(s)
```

Outside every chain `a_bar = 0`: a rhythm with no aligned partner turns in closed circles. Inside the innermost member of a chain the annulus is closed with the chain's mean measured step. Where a golden annulus and an octave annulus overlap, `tan p` is the mean of the two weighted by `D * chi` of each chain.

Streamlines of the mean are `d(rho)/d(theta) = a_bar / b_bar`, independent of the clock. Outside the eyewall (`E = 1`) and with `chi = 1` they are logarithmic spirals that grow by the measured ratio `R_j` every quarter turn:

```
R = phi  ->  p = 17.03 deg (golden spiral)        R = 2  ->  p = 23.81 deg (doubling spiral)
predicted pitch in general:  p* = atan( chi * 2 x_j / pi )
```

`chi` is 0 when the chain is at chance and 1 when all of its closeness is beyond chance, so a pair that random peaks would produce turns in circles and never draws a spiral. `p*` is shown in the readout and is the number test T3 checks.

With `GAMMA = 4` every annulus is exactly one turn of its own spiral, whatever the ratio: `L_j / tan p_j = GAMMA * pi / 2 = 2 pi`.

## 4. The eye

The eye is not placed. Inflow is resisted by rotation, and the eyewall is where resistance wins.

```
E(rho)   = 1 / (1 + (Omega_phys / Omega_c)^2)
Omega_phys / Omega_c = b_bar(rho_rim) * x^(-2) / (B_C0 * H)
x_e      = sqrt( b_bar(rho_rim) / (B_C0 * H) )          eyewall radius as a fraction of the rim radius
rho_e    = rho_rim + ln(x_e)
```

`H` is the heat factor of section 7 (1 when the heart is not measured). `E` is the balanced-vortex response: for a given forcing, radial flow is inversely proportional to inertial stability, which for a vortex is proportional to the square of its angular velocity (`I^2 = 2 (1 - beta) Omega^2` outside the core, `4 Omega^2` in solid-body rotation).

What follows from it, with no threshold anywhere:

- A weak vortex has `x_e` inside the next ring. Inflow runs to the centre of the level and on into the next: no eye, tracer gathers in a dense central blob.
- As member strength grows, `x_e` moves outward smoothly as the square root of the circulation. At full strength with `H = 1`, `x_e = sqrt(B0 / B_C0) = 0.38`, the middle of a golden level.
- More heat lets the inflow push further in: the eye contracts as `H^(-1/2)` and the wind at the eyewall, `b_bar / x_e = sqrt(b_bar * B_C0 * H)`, rises as the square root of the heat. This is the potential-intensity relation in low order: peak wind squared proportional to the heat supply, eye radius equal to angular momentum over peak wind in trend.
- The eyewall updraft is the convergence of the mean: `updraft(rho) = -d(kappa * a_bar)/d(rho)`, positive where inflow stops. Its product with the tracer is the luminous eyewall.
- Inside the eyewall air sinks and dries: `lambda(rho) = LAMBDA_0 * lam_mem + LAMBDA_SUB * (1 - E)`. The eye clears at the rate `kappa * LAMBDA_SUB`, so clarity grows with the time the vortex has stayed strong. `cascades.*.held_s` drives nothing; hold time acts through this decay.
- Inside the eyewall of the innermost member the mean rotation is solid-body: `b_bar = b_bar(rho_e) * e^(2 (rho - rho_e))`, joined over `EYE_BLEND`. On-screen rotation dies inward. That is the calm.
- Inside the eyewall of an outer member sits the next member's ring, with its own inflow starting at its own rim, fed by the subsidence above it. The eye of each vortex holds the next level.

`E` resets at each ring. When the outer vortex is weak, `E` is near 1 on both sides of the ring and the inflow is continuous through it; that is when one spiral threads the levels.

## 5. Arms and rings

### 5.1 Golden arms

Each member of the golden cascade is a moisture source on its ring. With `N` members, every ring carries `N` sources, fixed in the lab frame, on the reference golden spiral:

```
theta*_(j,n) = THETA_0 - rho_j / tan(p_phi) + 2 pi n / N,     n = 0..N-1,   tan(p_phi) = 2 ln(phi) / pi
S_Mphi       = SRC_GAIN * kappa(rho_j) * h_j * chi * sum_n gauss(theta - theta*_(j,n); SRC_W) * gauss(rho - rho_j; SRC_W)
```

Source strength is the member's height above background in dB. Arms are the streaklines of these sources. In a steady flow a streakline from a fixed source is a streamline, so the arms have the pitch `p*` of section 3.3. Sources that rotate would change the pitch, so they do not rotate; the motion seen is fluid moving along the arms.

Growth: one confirmed pair beyond chance lights two rings and two arms; each further locked rung adds a ring, an annulus of inflow and one more arm on every ring.

Phase break. The arm leaving ring `j` follows the measured spiral and reaches ring `j-1` at `theta*_(j,n) + 2 pi / chi`. The sources of ring `j-1` sit on the reference spiral. The angle between them is

```
break_j = 2 pi * ( 1/chi - x_j / ln(phi) )      (mod 2 pi / N)
        = -2 pi * miss_j / ln(phi)   when chi = 1,     miss_j = pairs[].targets.phi.miss.v
```

A step that misses by the tolerance (0.03) breaks the arm by 22 degrees. An octave step breaks it by 158 degrees. The arms join into `N` unbroken golden spirals through every level only when every step is golden and the chain is beyond chance. The golden ratio is a property of the whole chain; one pair makes one annulus.

### 5.2 Octave rings

Each member of the octave cascade is an axisymmetric (`m = 0`) source on its ring, pulsed once per quarter turn of that ring:

```
phase_j(s) = integral of 2 pi f_j / ROT_CYCLES ds       (f_j = freq_integrated; stops when null)
pulse when phase_j crosses a multiple of pi/2, raised-cosine in time, length PULSE_FRAC of the quarter turn
S_Moct     = SRC_GAIN * kappa(rho_j) * h_j * chi_oct * pulse_j(s) * gauss(rho - rho_j; SRC_W)
```

The inflow carries each pulse inward as a ring. At its source the spacing of rings is the inflow per quarter turn, `(pi/2) tan p = ln R_j`: exactly `ln 2` when the step is an octave. Further in, the clock runs faster and the spacing stretches, reaching `R_j ln R_j` at the next ring. The next member pulses `R_j` times as often. When the step is exactly 2, every second pulse of the inner member lands on an arriving ring and the two reinforce; when it is not, they drift through each other.

### 5.3 Both chains

Nothing is switched by `states.both`. Where golden moisture and octave moisture overlap they react:

```
bead = K_BEAD * M_phi * M_oct          (a diagnostic field, drawn; it consumes nothing)
```

Arms are stationary and rings travel inward, so the crossings are `N` bright beads per ring, moving down the arms. Both moistures feed the same eyewall updraft, which is brightest then. In the overlap the pitch is the weighted mean of section 3.3, and the readout says so. `states.both.active` selects the caption only.

## 6. Stirring: unorganised activity

Each usable electrode is a paddle in each band. Positions around the cylinder (10-10 system, degrees from the nose, counter-clockwise positive): AF7 +36, AF8 -36, TP9 +108, TP10 -108. In `rho` the paddle sits at the log-centre of the band, `rho_k = rho(sqrt(lo_k * hi_k))` from `band_edges`.

Input per electrode `e` and band `k`, from the slow frame, 4 per second:

```
P      = spectra[site == e].bands[k].power.v                (uV^2)
u      = min(1, 10^(-spectra[site == e].bands[k].above_bg_db.v / 10))
         the share of that band power the fitted background accounts for
A      = sqrt(P * u)                                         (uV, unorganised amplitude)
A_mean = running mean of A, exponential, time constant STIR_MEAN_TAU = 30 s,
         started at the first measured value
xi     = A - A_mean                                          (uV, signed, slow)
g_e    = quality[e].usable ? quality[e].clean_fraction : 0
F_hat  = STIR_GAIN * g_e * xi * gauss(theta - theta_e; STIR_W_THETA) * gauss(rho - rho_k; STIR_W_RHO_k)
```

`above_bg_db` is `10 log10(band power / background power in the band)` in the engine, so `P * u` is the background's share of the band power exactly; confirmed peaks are not counted as stirring. The paddle turns one way while the unorganised amplitude is above its own running mean and the other way while below. The 8 s slow window makes `xi` vary over several seconds, slow enough to shed eddies. A louder background has larger fluctuations in microvolts, so more unorganised power stirs harder with no normalisation. `xi` has zero long-run mean, so stirring injects no net circulation.

Heat tracer: `S_T = HEAT_SRC * kappa * g_e * A * (same Gaussians)`.

Null handling: if `power` or `above_bg_db` is null, or the channel is not usable, `F_hat = 0` and `S_T = 0` for that paddle at once, and its running mean is frozen, not advanced. `STIR_W_RHO_k` is a quarter of the band's width in `rho`.

Hemisphere asymmetry is one more measured forcing. For each track `j` present in `hemispheres`:

```
F_hat += ASYM_GAIN * b_bar(rho_j) * (1 - match_j) * tanh(balance_j / BAL_W) * sin(theta) * gauss(rho - rho_j; RING_W)
```

`sin(theta)` is positive on the left. It is an `m = 1` vorticity source on that ring: it pushes the vortex core sideways, and with the vortex-Rossby term the displaced eye precesses. A matched pair of sides adds nothing.

## 7. Heart and breath

The heart is the ocean under the storm and the pulse through it.

```
heat          c_h = score / (score + SCORE_HALF)        score = heart.coherence.score.v
              H   = 1 + HEAT_GAIN * c_h                 null -> H = 1 (reference ocean), readout says not measured
steadiness    v   = heart.vagal.vagal_index.v / 100
              alpha_hat = ALPHA_0 * (1 + ALPHA_V * v)   null -> ALPHA_0
breath        phi_b = heart.respiration.phase.v, else heart.breath_phase.v
              r_n   = rsa / (rsa + RSA_HALF)            rsa = heart.rsa_bpm.v
              breath(s) = 1 + BREATH_Q * r_n * cos(phi_b)          multiplies a_bar (inflow)
coupling      c_bh  = max over heart.coupling[] with suspect_artifact == false of
                      max(0, (value - chance) / (1 - chance)) * (1 - p)^2
              swell(s) = 1 + BREATH_ALL * c_bh * cos(phi_b)        multiplies b_bar, a_bar and H together
beat          for each heart.beats[] with flagged == false:
              a_pulse(s) = PULSE_A * B0 * k((s - beat.t) / PULSE_LEN), added to a_bar outside the innermost eyewall
              k(z) = sin(2 pi z) for 0 <= z <= 1, else 0     (out, then back; zero net displacement)
```

- Heat sets how far the inflow penetrates and the peak wind (section 4). Heart coherence does not turn the storm; the brain's rhythms supply the angular momentum.
- Vagal tone sets the drag on asymmetries: a steadier pressure field relaxes faster to the symmetric state.
- The measured breathing wave swells the inflow. Phase 0 is the crest of the wave in heart rate (late inhalation), so convergence is strongest there. The depth is the size of the wave in the heart, so shallow breathing barely moves the storm.
- Brain-heart coupling beyond its surrogate widens the swell to the whole pressure field: rotation, inflow and heat rise and fall together with the breath, and the pitch is unchanged by this part.
- A beat is a uniform radial pulse, the incompressible response to a pressure pulse at the eyewall. It displaces every arm outward and back.

## 8. Damping of asymmetries, and why the golden ratio matters

A perturbation of azimuthal number `m` at a ring with on-screen shear `S_hat = d(kappa * b_bar)/d(rho)` is damped by four processes, all in the solver, none added by hand:

```
drag             rate  kappa * alpha_hat
inflow           rate  2 * kappa * |a_bar|          (vorticity carried inward loses weight as r^2)
shear tilting    psi'_m(s) = psi'_m(0) / (1 + (S_hat s)^2)                 inviscid, algebraic
shear diffusion  W'_m(s)   = W'_m(0) * exp(-kappa nu m^2 (s + S_hat^2 s^3 / 3))
                 time      T_sd = (3 / (kappa nu m^2 S_hat^2))^(1/3)
resonant damping of a discrete mode (vortex Rossby or eyewall wave) with critical radius r_c,
                 where m * Omega(r_c) equals the wave frequency:
                 gamma_m = K_m * d(omega_bar)/dr at r_c / |d(Omega)/dr at r_c|,   damped when the gradient is negative
```

For a pure spiral sink `S_hat = -kappa * b_bar / GAMMA`: the shear is proportional to the circulation, so each locked rung, by raising `D`, raises the shear and the inflow and shortens every one of these times. Turbulence falls as organisation rises because the mean flow tears asymmetries into thin spirals and viscosity removes them. This is the fluid form of Landau damping: 2D Euler flow and a magnetised pure-electron plasma obey the same equations (vorticity for density, streamfunction for potential), and the decay of an asymmetry on a vortex by phase mixing at its critical radius is the decay of a plasma wave on resonant particles. The single-number rate exported for sound and for the readout is

```
gamma_j = kappa_j * ( alpha_hat + 2 |a_bar_j| + (nu * m^2 * S_hat_j^2 / 3)^(1/3) ),    m = 2
```

The golden ratio enters through the rotation rates. Neighbouring rings turn at rates whose ratio is the measured frequency ratio `R_j`. An `m`-fold asymmetry on one ring is a periodic disturbance to tracer orbits near the next. Where the two rotation rates are in a simple ratio (2 to 1, 3 to 2) the orbits resonate, chains of islands form, and tracer crosses between levels through them. Where the ratio is far from every simple fraction the orbits stay on closed curves that block transport. The golden mean is the ratio furthest from all simple fractions, and the closed curve with golden winding number is the last to break as the disturbance grows. So in this fluid:

- An octave chain is resonant: rings lock, beads and islands form, levels exchange tracer.
- A golden chain is the least resonant: levels stay cleanly separated and the flow between them stays smooth under the most stirring.

Laminar flow at the golden ratio is the absence of resonance. The app shows this; it takes no side on what it means for the brain.

## 9. Variable table

Smoothing: every input is ramped toward its latest measured value with the one declared constant `VIZ_RAMP_S` (linear, ending on the value) unless a row says otherwise. Null: the target is the stated null value, reached by the same ramp; nothing is held.

| Engine field | Drives | Formula | Units, range | On null |
| --- | --- | --- | --- | --- |
| `slow.tracks[j].freq_integrated.v` | Ring position `rho_j`; on-screen rate; pulse phase | `rho_j = 4 ln(90 / f)`; `Omega_hat = 2 pi f D / ROT_CYCLES` | rho 2.8 to 18 | Track leaves the mean flow |
| `slow.tracks[j].height_db.v` | Member strength; source strength | `s_j = h/(h + 6)`; `S_M` proportional to `h` | dB; s 0 to 1 | `s_j = 0` |
| `slow.tracks[j].state`, `.harmonic_of` | Membership of the mean flow | confirmed and not a harmonic | | excluded |
| `slow.tracks[j].band` | Level skin, `beta` of that level | section 10 | | |
| `slow.tracks[j].freq`, `.width_hz`, `.age_s`, `.site`, `.id` | Nothing (readout) | | | |
| `slow.dominant` | Nothing. Every ring turns at its own rate | | | |
| `slow.pairs[].log_ratio.v` (neighbouring members) | Annulus width `L_j`; pitch `p_j` | `L = 4x`; `tan p = 2x/pi` | x 0.3 to 1.2 | Annulus has no inflow |
| `slow.pairs[].targets.phi.miss.v` | Phase break (through `x_j`) | `break = -2 pi miss / ln phi` | rad | no arm continuity |
| `slow.pairs[].targets.*.closeness`, `.log_evidence`, `.aligned`; octave, 3:1 and control targets | Nothing in the fluid (readout, always shown together, rule 3) | | | |
| `slow.cascades.phi.tracks`, `.steps` | Which rings and annuli carry inflow; arm count `N` | sections 3.3, 5.1 | N 0 to 5 | no inflow, no arms |
| `slow.cascades.phi.excess_a` or `excess_b` (setting) | `E_c`: strength boost and inflow weight | `D = s (1 + K_EXC E)`; `chi = 1 - (1 - E)^4` | 0 to 1 | `E_c = 0`, reason shown |
| `slow.cascades.octave.*` | The same for rings (5.2) | | | |
| `slow.cascades.*.closeness`, `.skipped`, `.chance.a/b.closeness`, `.p`, `.p_steps` | Nothing in the fluid; shown beside the storm | | | |
| `slow.cascades.*.held_s` | Nothing. Clarity of the eye comes from subsidence over time (section 4) | | | |
| `slow.states.phi`, `.octave` (`active`, `for_s`, `stat`, `enter_at`, `exit_at`) | Nothing in the fluid (caption, readout) | | | |
| `slow.states.both` | Caption only (5.3) | | | |
| `slow.hemispheres[].match.v`, `.balance.v` | `m = 1` forcing on that ring | section 6 | match 0 to 1, balance -1 to 1 | no asymmetric forcing |
| `slow.hemispheres[].freq_diff`, `.locking_excess` | Nothing (inside `match`; locking is not synchrony on a shared reference) | | | |
| `slow.front_back[]` | Nothing in version 1 | | | |
| `slow.spectra[e].bands[k].power.v` | Stirring amplitude `A`; heat source | section 6 | uV^2 | paddle off |
| `slow.spectra[e].bands[k].above_bg_db.v` | Unorganised share `u` | `u = min(1, 10^(-dB/10))` | 0 to 1 | paddle off |
| `slow.spectra[].bands_fixed`, `.psd`, `.flat`, `.k`, composite sites | Nothing | | | |
| `slow.spectra[].bg_exponent`, `.bg_offset`; `depth.aperiodic` | Nothing. Check only: the slope of mean paddle power across bands must reproduce it (T10) | | | |
| `slow.band_edges`, `slow.iaf_hz` | Level boundaries; paddle `rho_k` | section 1, 6 | Hz | fixed edges |
| `slow.quality[e].usable`, `.clean_fraction` | Paddle gate `g_e`; fog `1 - g_e` in that electrode's sector | section 6 | 0 to 1 | fog 1 |
| `slow.quality[e].why`, `.artifacts`, `.mains_uv`, `.sd_uv`, `.railed`, `.emg_db` | Fog caption only | | | |
| `slow.mains_hz`, `slow.window_s`, `slow.t` | Nothing; `t` orders the frames | | | |
| `fast.tracks[]` (`freq`, `amp_uv`, `height_db`, `phase`, `locked`) | Nothing in the fluid. The oscillation averages to zero as a force; the sound uses it | | | |
| `fast.artifact` | Paddles and sources paused while true | gate | | |
| `heart.beats[]` (`t`, `flagged`) | Radial pulse | section 7 | | no pulse |
| `heart.coherence.score.v` | Heat `H` | `H = 1 + 1.0 * score/(score + 1)` | 1 to 2 | `H = 1` |
| `heart.coherence.ratio`, `.level`, `.peak_hz`; `resonance_hz`, `resonance_strength` | Nothing (readout) | | | |
| `heart.vagal.vagal_index.v` | Drag `alpha_hat` | `ALPHA_0 (1 + 2v)` | 0.02 to 0.06 /s | `ALPHA_0` |
| `heart.rmssd_ms`, `sdnn_ms`, `lf_power`, `hf_power`, `vagal.ln_rmssd`, `.ln_rsa`, `.rsa_amp_ms`, `high_hrv` | Nothing (the vagal index carries them) | | | |
| `heart.respiration.phase.v`, else `heart.breath_phase.v` | Breath phase `phi_b` | section 7 | rad | no swell |
| `heart.rsa_bpm.v` | Depth of the inflow swell | `0.15 * rsa/(rsa + 5)` | 0 to 0.15 | no swell |
| `heart.coupling[]` (`value`, `chance`, `p`, `suspect_artifact`) | Whole-field swell `c_bh` | section 7 | 0 to 1 | 0 |
| `heart.hr_bpm`, `breath_bpm`, `pacer_adherence`, `respiration.harmony`, `.pacer`, `corrected_fraction`, `source`, `ppg_quality`, `hr_zone`, `pulse_leak`, `body`, `position`, `motion`, `optics` | Nothing in the fluid. `motion.gated` and `ppg_quality` null gate the heart inputs through their own nulls | | | |
| `depth.lrtc.v` | Memory of the moisture: decay `lam_mem` | `lam_mem = 1 - 0.5 * clamp((lrtc - 0.5)/0.4, 0, 1)` | 0.5 to 1 | 1 |
| `depth.channels[]`, `depth.lzc`, `.mse_ci`, `.hfd`, `.coupling[]`, `.sync[]`, `.kuramoto` | Nothing in version 1 (reserved; no invented binding) | | | |

Derived simulation quantities and their sources:

| Quantity | Source |
| --- | --- |
| Circulation `Gamma_j = 2 pi b_bar(rho_j)` | heights, excess (3.1, 3.2) |
| Inflow `Q_j = 2 pi abs(a_bar)` | circulation, measured ratio, excess, breath (3.3) |
| Viscosity `nu` | constant `NU_0` (the fluid) |
| Drag `alpha_hat` | vagal index (7) |
| Stirring per electrode and level | background share of band power, its slow fluctuation (6) |
| Eyewall radius and sharpness | circulation and heat (4); no hold time, no threshold |
| Pressure pulse | beats (7) |
| Moisture, heat | member heights; unorganised amplitude (5, 6) |
| Rossby number analogue | measured ratio and perturbation strength (11) |
| Pressure gradient | not a separate input: fixed by `b_bar` through cyclostrophic balance, `d(p)/d(rho) = b_bar^2 e^(-2 rho)` |

## 10. Scale table

| | Atom (level 0) | Whirlpool (1) | Hurricane (2) | Galaxy (3) |
| --- | --- | --- | --- | --- |
| Governing physics | Madelung form of the Schrodinger equation: an inviscid, irrotational fluid with a quantum pressure term | Viscous spiral-sink (bathtub) vortex | Rotating vortex on an f-plane with frictional inflow and eyewall updraft | Density wave in a differentially rotating self-gravitating disc |
| Rotation curve | `v = hbar m / (m_e r)`, exponent 1 exactly | exponent 1 outside a viscous core | exponent about 0.5 outside the radius of maximum wind | flat, exponent about 0 |
| Gamma | Quantised: `n h / m_e` | Circulation of the tank | `2 pi r v` at the rim | `2 pi r v`, grows with r |
| Q | None in a stationary state | Drain flux | Boundary-layer inflow, about 20 degrees | None; arms are a wave pattern |
| Eye | The node of the wavefunction on the axis | The air core | The eye, bounded by the eyewall | The bulge and bar |
| Arms | Phase fronts of `e^(i m theta)` | Dye streaks, logarithmic | Rainbands, vortex Rossby waves | Density-wave arms, pitch 10 to 30 degrees |
| Solver setting | `beta = 1.0` | `beta = 1.0` | `beta = 0.9` | `beta = 0.8` |

One solver draws all four with the same equations and one parameter per level, `beta`. `beta = 1` is the pure spiral sink with no mean vorticity outside rings and eye. `beta < 1` gives the level a vorticity skirt, `omega_bar` proportional to `(1 - beta) r^(-1 - beta)`, falling outward, which is what vortex Rossby waves and their resonant damping need. `beta` is kept above `1 - 1/GAMMA = 0.75`, because below that the level clocks reverse the on-screen sense of the shear. The hurricane's and the galaxy's real exponents are outside that limit; the solver gives them their skirt, not their full curve. What is common to all four and exact in the solver is the kinematics: circulation, inflow, logarithmic streamlines of pitch `atan(Q / Gamma)`, and a core where the inflow stops.

## 11. Dimensionless numbers

```
Reynolds, mean            Re_j   = b_bar(rho_j) / nu                       0 to 630
Reynolds, eddies          Re_e   = rms(W') * STIR_W_THETA^2 / nu           measured from the field
Forcing (Grashof)         Gr     = STIR_GAIN * rms(xi) * STIR_W_THETA^4 / nu^2
Swirl ratio (inverse)     tan p* = Q / Gamma = chi * 2 x_j / pi            0 to 0.44
Rossby, eddies            Ro_e   = rms(W') / (2 b_bar)                     below 1: rotation rules
Rossby, nested            Ro_n   = Omega_hat(inner ring) / Omega_hat(outer ring) = R_j at equal strength
Shear number              Sh     = |S_hat| / (kappa * rms(W'))             above 1: eddies are torn into spirals
Eye number                x_e    = sqrt(b_bar / (B_C0 * H))                above e^(-L): an eye exists in the level
Damkohler                 Da     = lambda * L_j / |a_bar|                  arm brightness falls by e^(-Da) per level
Schmidt                   SC     = nu / tracer diffusivity = 1
Shear-diffusion time      T_sd   = (3 / (kappa nu m^2 S_hat^2))^(1/3)
```

The outer vortex is the rotating frame of the one inside it: `Ro_n` is the measured frequency ratio. Laminar flow is `Ro_e` well below 1 and `Sh` above 1; turbulence is `Gr` large with `b_bar` small.

## 12. Weather table

| State | What is seen | Why |
| --- | --- | --- |
| No confirmed peak, no residual drive | Calm flat water | No force. `W'` decays at `kappa * alpha_hat`, tracers at `kappa * LAMBDA_0` |
| Chaotic mind: strong background, no peaks | Slow irregular eddies around the four electrode positions in each band, warm haze, no rotation, no centre | `Gr` large, `b_bar = 0`, `Ro_e` infinite, `Sh = 0` |
| One confirmed peak | One ring of closed circular flow at that rhythm's radius, turning at its rate; eddies near it are drawn out into streaks | `Re_j > 0`, `Q = 0`, `Sh` rises near the ring |
| Aligned pair at chance | Two rings turning in circles, no spiral | `chi = 0`, so `Q = 0` |
| 2-member golden cascade beyond chance | One annulus of inflow, two arms at `p*`, a dense centre | `tan p*` up to 0.306; `x_e` inside the inner ring |
| 3 members | Three arms, two levels; arms join across the middle ring if both steps are golden; a small eye opens as strength grows | `x_e` passes `e^(-L)`; break angle from each miss |
| 4 and more | Golden spirals through every level, eye within eye, quiet between the arms | `Sh > 1` and inflow flushing at every level; `Ro_e` small |
| Octave chain | Concentric rings marching inward, spaced `ln 2` at their source, reinforcing at each inner ring; resonant islands between levels | `tan p = 0.441`; rotation ratio 2 to 1 is resonant |
| Both chains | Beads where arms cross rings, travelling down the arms; brightest shared eyewall | product of the two moistures; both feed one updraft |
| High heart coherence | Smaller, sharper eye, brighter eyewall, deeper inflow | `H` up, `x_e` down as `H^(-1/2)` |
| High vagal tone | Asymmetries relax faster; a rounder storm | `alpha_hat` up |
| High heart-brain coupling | The whole storm swells and settles with each breath | `swell(s)` on `b_bar`, `a_bar`, `H` |
| Hemisphere mismatch | The eye sits off centre and circles | `m = 1` forcing; precession through `-a' G` |
| Poor signal on a channel | A flat grey veil over that electrode's sector; that paddle stops | `g_e = 0`; fog is drawn, not simulated, and has no motion |
| All signal lost | The storm spins down to calm under full fog, with the reason in words | every drive null |

## 13. Shared damping model for sound

The sound thread reads the same numbers as the picture, from the same function. The vortex binding exports, per chain member `j`, at every slow frame:

```
gamma_j   (1/s)   the damping rate of section 8
sigma_j   (uV)    rms of xi over the paddles of the member's band, weighted by g_e
break_j   (rad)   the phase break of the step below the member
```

Each member already has a partial (the tracking tone, pitch from the fast frame). Give each partial a roughness `n_j`, the audio counterpart of the perturbation at that ring:

```
d(n_j)/dt = -gamma_j * n_j + ROUGH_GAIN * sigma_j         n_j >= 0
steady state  n_j = ROUGH_GAIN * sigma_j / gamma_j
```

`gamma_j` contains the measured ratio and the excess: inflow `2 |a_bar_j| = 2 b_bar_j * chi(E_c) * 2 x_j / pi`, and shear proportional to `b_bar_j`, which carries `1 + K_EXC * E_c`. So a partial clears faster the further the chain is beyond chance, and clears as the picture clears. The ratio error enters as a second quantity, the blend of the step:

```
blend_j = cos^2(break_j / 2),    break_j = -2 pi * miss_j / ln(target),   target phi or 2
```

`blend_j` is 1 on an exact step and falls to 0.86 at the tolerance; it is the same angle by which the arm breaks.

Rendering rules for the sonification engineer:

- `n_j` sets the bandwidth of the partial: a narrow pure tone when laminar, the same tone with a soft band of filtered noise around it when turbulent. `width_j = W_MIN + W_ROUGH * n_j`.
- `blend_j` sets how much the two partials of a step share one spectral envelope (the bloom). It scales level and brightness only.
- No periodic amplitude modulation at any rate, no detuned pairs left to beat, no pulses: `CLAUDE.md` rules 5 and 6. Roughness is noise bandwidth. All changes pass a slew limit of `SOUND_SLEW_S`.
- With no member, there is no partial and no roughness. With `sigma_j` null, `n_j` decays at `gamma_j` to silence.

## 14. Numerics

```
step            ds = 1 / STEP_HZ = 1/64 s of session time; step n covers [n ds, (n+1) ds)
inputs          each step uses the latest frame with frame.t <= n ds, ramped as declared
order per step  1 rebuild profile textures if a slow frame arrived (CPU, float64)
                2 semi-Lagrangian advection of W' and tracers by kappa * (a_bar + a' + 4 nu, b_bar + b'),
                  BFECC or MacCormack with a min-max limiter; multiply W' by exp(2 (rho - rho_dep))
                3 add kappa * ds * ( -a' G + F_hat ) and tracer sources
                4 viscosity and drag implicitly: JACOBI_VISC iterations of (1 + kappa ds (alpha_hat - 4 nu) - kappa ds nu Delta_c) W' = W*
                5 Poisson: JACOBI_PSI iterations of Delta_c psi' = -W', warm-started from the previous step
                6 a' = d(psi')/d(theta), b' = -d(psi')/d(rho), centred differences
```

- State textures are 32-bit float. `W'`, `psi'`, tracers: 256 x 768.
- Iteration counts are fixed constants. Nothing adapts to frame rate or to wall-clock time. If the display falls behind, steps are run in order until caught up, or the session time is shown as late; steps are never skipped or merged.
- Plain bilinear back-tracing has numerical viscosity `h^2 c (1 - c) / (2 ds)` with `c` the fractional cell displacement, about 0.003 /s at default speeds, six times `NU_0`. The limiter-corrected scheme is required so that the Reynolds number is the declared one.
- Largest displacement per step: `kappa b_bar ds / h` is 0.9 cells at 45 Hz and full strength. Semi-Lagrangian advection is stable beyond 1.
- No noise texture, hash or random number is read by the solver. All irregularity comes from the measured stirring and from the fluid's own instability.
- Rendering reads the fields and draws them. Luminance change from a beat pulse is below 5 percent of full scale; no region above 10 percent of the screen changes luminance by more than 10 percent more than three times a second. Reduced-motion setting: the fields are drawn from a time average over `REDUCED_AVG_S`.
- Reference implementation: the same step in double precision on the CPU (Python lab), which is the authority for the determinism and physics tests.

## 15. Parameters

Provisional. All live in one parameter file with the engine's (`signal-engine.md` 14), are recorded with the session, and are expected to move.

| Parameter | Start value | Section |
| --- | --- | --- |
| `vortex.n_theta`, `vortex.n_rho` | 256, 768 | 1 |
| `vortex.gamma` (GAMMA) | 4 | 1 |
| `vortex.f_in` (F_IN), `vortex.f_ref` (F_REF) | 90 Hz, 10 Hz | 1, 2.2 |
| `vortex.rot_cycles` (ROT_CYCLES) | 200 rhythm cycles per turn (B0 = 0.3142 rad/s) | 3.2 |
| `vortex.h_half` (H_HALF) | 6 dB | 3.1 |
| `vortex.k_exc` (K_EXC) | 1 | 3.1 |
| `vortex.exc_pow` (EXC_POW) | 4 | 3.3 |
| `vortex.ring_w` (RING_W) | 0.35 in rho | 3.2 |
| `vortex.beta` by band | gamma 1.0, beta 1.0, alpha 1.0, theta 0.9, delta 0.8 | 10 |
| `vortex.b_c0` (B_C0) | 2.2 rad/s (7 x B0) | 4 |
| `vortex.eye_blend` (EYE_BLEND) | 0.15 in rho | 4 |
| `vortex.nu0` (NU_0) | 0.0005 /s | 2 |
| `vortex.alpha0` (ALPHA_0), `vortex.alpha_v` (ALPHA_V) | 0.02 /s, 2 | 7 |
| `vortex.vrw_gain` | 1 | 2.3 |
| `vortex.sc` (SC) | 1 | 2.4 |
| `vortex.lambda0` (LAMBDA_0), `vortex.lambda_sub` (LAMBDA_SUB) | 0.03 /s, 0.25 /s | 4 |
| `vortex.theta0` (THETA_0) | 0 rad | 5.1 |
| `vortex.src_gain` (SRC_GAIN), `vortex.src_w` (SRC_W) | 0.05 per dB per s, 0.10 | 5 |
| `vortex.pulse_frac` (PULSE_FRAC) | 0.35 | 5.2 |
| `vortex.k_bead` (K_BEAD) | 4 | 5.3 |
| `vortex.electrode_deg` | AF7 +36, AF8 -36, TP9 +108, TP10 -108 | 6 |
| `vortex.stir_gain` (STIR_GAIN) | 0.1 /s^2 per uV | 6 |
| `vortex.stir_mean_tau` (STIR_MEAN_TAU) | 30 s | 6 |
| `vortex.stir_w_theta` (STIR_W_THETA) | 0.35 rad | 6 |
| `vortex.heat_src` (HEAT_SRC) | 0.02 per uV per s | 6 |
| `vortex.asym_gain` (ASYM_GAIN), `vortex.bal_w` (BAL_W) | 0.5, 0.2 | 6 |
| `vortex.heat_gain` (HEAT_GAIN), `vortex.score_half` (SCORE_HALF) | 1.0, 1.0 | 7 |
| `vortex.breath_q` (BREATH_Q), `vortex.rsa_half` (RSA_HALF) | 0.15, 5 bpm | 7 |
| `vortex.breath_all` (BREATH_ALL) | 0.10 | 7 |
| `vortex.pulse_a` (PULSE_A), `vortex.pulse_len` (PULSE_LEN) | 0.05, 0.35 s | 7 |
| `vortex.step_hz` (STEP_HZ) | 64 | 14 |
| `vortex.jacobi_psi`, `vortex.jacobi_visc` | 40, 4 | 14 |
| `vortex.reduced_avg_s` (REDUCED_AVG_S) | 4 s | 14 |
| `viz.ramp_s` (VIZ_RAMP_S) | as in `app/src/viz/params.ts` | 9 |
| `sound.rough_gain` (ROUGH_GAIN), `sound.w_min`, `sound.w_rough` | 0.05 per uV per s, 0.5 Hz, 20 Hz | 13 |
| `sound.slew_s` (SOUND_SLEW_S) | 2 s | 13 |

## 16. Corrections to the core model

These change what the solver must do.

**C1. A clock of `t` proportional to `r^2` removes all shear.** With the Navier-Stokes clock, the spiral sink has uniform conformal rates (`U_theta = Gamma`, `U_rho = -Gamma tan p`, the same at every `rho`). That is a rigid translation of the whole cylinder. Nothing winds up, the mean flow cannot tear an eddy apart, every level turns at the same on-screen rate, and neighbouring levels always turn 1 to 1, so no frequency ratio is present in the fluid at all. Use the clock of section 2.2, `kappa = f(rho)/F_REF`. Then each ring turns at its rhythm's rate, shear between levels is the measured ratio, and both the damping of section 8 and the resonance argument exist in the simulation. The radius exponent of the clock is `2 - 1/GAMMA = 1.75`, not 2.

**C2. Solve vorticity and streamfunction, not velocity and pressure.** With a clock that depends on radius, the curl of the velocity equation is no longer the vorticity equation (the gradient of the clock adds a torque wherever the flow is unsteady). The vorticity form keeps `omega` materially conserved along particle paths. Use `W = r^2 omega` as the stored variable; `omega` itself spans a factor of `10^16` over the grid. The cost is the same: the Jacobi solve that was the pressure projection becomes the solve for `psi'`. All divergence (eyewall updraft, heartbeat pulse) lives in the prescribed mean; the simulated part is divergence-free by construction, so no projection is needed.

**C3. 256 x 320 holds four golden levels and nothing else.** Its span is 7.854; four golden steps need 7.70, four octave steps 11.09, and 1 to 45 Hz needs 15.2 plus an eye. Use 256 x 768 on the absolute frequency axis of section 1. Levels are bands; members sit at their measured frequencies; a chain may have two members in one band.

**C4. Pitch per step, sources fixed, break from source placement.** Using the mean ratio of the chain for the pitch lets one step's error cancel another's. Each annulus takes the pitch of its own step. Sources must be fixed in the lab frame, or the streaklines are not streamlines and the pitch is wrong. With `GAMMA = 4` an arm always turns exactly once per level whatever the ratio, so no break can come from the flow alone; it comes from placing sources on the reference golden spiral (5.1).

**C5. Inflow weight, not pitch, carries the chance level.** Section 9.1 of the engine spec bound "how tightly the arms wind" to excess alignment. Here the pitch is the measured ratio and excess enters as `chi`, which is 0 at chance. A pair at chance turns in circles.

**C6. The eye closure.** The form `E = 1 / (1 + (Gamma x^-2 / Gamma_c)^2)` stays, with three conditions. The rotation in it is the physical one, `b_bar x^-2`, not the conformal rate. `Gamma_c = B_C0 * H` carries the heat, so heart coherence contracts and sharpens the eye. And the claim attached to it is the right one: in a real storm the eye contracts as the storm intensifies at fixed angular momentum; here the eye widens with circulation (more angular momentum, larger eye) and contracts with heat (more intensity, smaller eye), which is the same relation. `E` is evaluated per level from that level's rim. Tracer decay `(1 - E)` inside is subsidence and stays.

**C7. What is damped by what.** Exponential (Landau) damping of a discrete mode needs a mean vorticity gradient at the critical radius. A pure potential vortex has none outside its core. What acts everywhere is shear tilting, shear diffusion and inflow (section 8); resonant damping acts at rings, in the eye and in levels with `beta < 1`. The term `-a' G` must be in the solver for any of the resonant part.

**C8. Hold time drives nothing.** Eye radius and sharpness come from circulation and heat; clarity comes from subsidence acting over time. `held_s` is not read.

**C9. No noise in the solver.** Seeded textures are removed, not just fixed. Stirring is the slow signed fluctuation of each channel's unorganised band amplitude, as a monopole torque (section 6). The raw oscillation is not used as a force.

**C10. Bilinear advection sets its own viscosity,** six times the declared one. Use the limiter-corrected scheme of section 14.

**C11. Determinism across devices.** The solver is deterministic on one device and browser. Different GPUs round differently, and a turbulent flow amplifies that, so eddy positions differ between devices after some seconds. Every bound quantity (ring positions, pitch, eye radius, damping rates) and every laminar state agree across devices to tolerance. The CPU reference is bit-exact everywhere.

**C12. Binding table.** `signal-engine.md` 9.1 changes: rotation speed is per ring, from each track's integrated frequency; winding is from the measured ratio; clarity of the eye and left-right symmetry read as in sections 4 and 6; ring structure is 5.2. I will amend 9.1 when this document is approved.

## 17. Tests

Run on the CPU reference and on the WebGL solver. A test passes with its numbers shown.

| Test | Procedure | Pass |
| --- | --- | --- |
| T1 Zero input | Start from a stirred state. Feed frames with every field null. | Kinetic energy and every tracer fall monotonically; energy below 1e-6 of start within `15 / (kappa_min * ALPHA_0)`; final frame is flat. From rest with null input, every texture stays exactly zero for 10 minutes |
| T2 Determinism | Replay one recorded session twice on the same device; and on the CPU reference twice. | Reference: bit-identical state at every step. Device: bit-identical state textures at 1, 5 and 20 minutes |
| T3 Planted pitch | Lab recording with a planted 3-member chain of ratio R (1.5, 1.618, 1.8, 2.0), no stirring, breath off. Fit `theta` against `rho` along the ridge of the tracer in each annulus outside the eyewall. | Measured pitch within 0.5 degrees of `atan(chi * 2 ln R / pi)` from the frame's own values; 17.03 and 23.81 degrees at `chi = 1` |
| T4 Phase break | Same, with the middle member moved by 1, 2 and 3 percent. | Arm offset at the middle ring within 3 degrees of `2 pi (1/chi - x/ln phi)` |
| T5 Stability | 30 minutes at the largest drive every input allows (all heights 30 dB, excess 1, `xi` of 20 uV square wave, heart at maximum). | No NaN or infinity; `max abs(W')` bounded; energy bounded; residual of the `psi'` solve below 2 percent of `rms(W')` at every step |
| T6 Conservation | (a) No forcing, `nu = alpha_hat = 0`, `a_bar = 0`, random smooth `W'`: track `C = sum(W' / kappa)` and `Z = sum(W'^2 e^(-2 rho) / kappa)`. (b) With stirring and drag: budget `dC/ds = sum(F_hat) - alpha_hat * sum(W')`. (c) Tracer with a source of known rate and no decay. | (a) `C` constant to 0.5 percent over 100 turns, `Z` never increases; `max abs(omega)` never increases. (b) Budget closes to 2 percent. (c) Total tracer equals injected minus updraft outflow to 2 percent |
| T7 Laminar to turbulent | No mean flow. Sweep `STIR_GAIN * rms(xi)` over two decades with a fixed recorded `xi`. Then repeat each run with one cell of `W'` changed by 1e-6. | At low drive energy is proportional to drive squared within 5 percent and the twin runs stay within 1e-5 (laminar). Above a critical `Gr`, reported, energy departs from the square law, power appears at wavenumbers above the forcing scale, and the twins separate exponentially (turbulent). Both regimes must be reached inside the range the real `xi` spans |
| T8 Order from drive | Fixed recorded stirring. Sweep the number of locked rungs 0 to 4 and member height. | `Ro_e` and the non-axisymmetric share of enstrophy fall monotonically with each rung; decay of a planted `m = 2` patch matches the shear-diffusion law of section 8 within 20 percent |
| T9 Eye from signal only | Sweep `b_bar` and `H` on a steady chain. Then replay a real session with member tracks time-shifted against each other (no cascade). Then run with wall-clock time scaled by 0.5 and 2. | Radius where `a_bar` falls to half equals `sqrt(b_bar / (B_C0 H))` of the rim within one cell; tracer minimum inside it only after `1 / (kappa LAMBDA_SUB)`; no eye in the shifted replay; identical states at equal session time for every wall-clock speed |
| T10 Stirring is the data | Replace each channel's spectra with its background fit alone; then with a constant. Compare paddle power across bands with `bg_exponent`. | Constant input gives zero forcing after the first frame; slope of mean `A^2` across bands within 0.1 of the measured exponent |
| T11 Nothing unmeasured | Instrument the solver: log every nonzero forcing term per step with the frame field and `t` it came from. | Every nonzero term has a non-null source field no older than the stale limit. Search of the solver source finds no time function, random function or noise texture |
| T12 Resonance scan (exploratory) | Two rings, fixed stirring, ratio swept 1.4 to 2.2 in steps of 0.02. Measure tracer flux across the mid-radius. | Reported whatever it shows. App text about golden-ratio transport barriers is allowed only if the flux has a minimum within 0.03 of 1.618 and a maximum within 0.03 of 2 |
| T13 Flicker | Worst-case beat train at 180 bpm with every state on. | Limits of section 14 met in the rendered frames |

## 18. Measured or modelling choice

| Measured (moves only when the measurement moves) | Modelling choice (fixed, declared, in the parameter table) |
| --- | --- |
| Ring radius: integrated frequency of each track | Radius law `r = (F_IN/f)^4` |
| Ring rotation rate: that frequency | One turn per 200 cycles |
| Circulation: height above background, excess alignment | The saturating form `h/(h + 6)` and the gain `K_EXC` |
| Pitch and level width: measured log ratio of each step | The quarter-turn convention that makes `R = phi` a golden spiral |
| Inflow weight: excess beyond chance | The curve `1 - (1 - E)^4` |
| Arm count and which annuli flow: cascade membership | Equal spacing of sources; reference angle `THETA_0` |
| Phase break: measured miss of each step | Sources placed on the reference golden spiral |
| Stirring: background share of each channel's band power and its slow fluctuation | Paddle positions from the 10-10 layout; monopole torque; 30 s running mean |
| Heat, drag, swell, pulse: coherence score, vagal index, breath phase and RSA, coupling, beats | Which heart measure plays which role; all gains |
| Eye radius, sharpness, clarity | Nothing placed: they follow from `E`, `B_C0`, `LAMBDA_SUB` |
| Fog: channel quality | Fog is drawn, not simulated |
| | The level clock `kappa`; `beta` per level; viscosity; the four skins |

## 19. Evidence notes

Status of each claim. "Recalled" means cited from memory and not re-read for this document.

- **Transformed equations.** Derived here. The two identities of 2.1 (advection and viscosity in `W`) were checked numerically against finite differences of a test function: agreement to 8 significant figures. Pitch values 17.032 and 23.810 degrees computed. The symmetry of 2.2 follows by substitution. Not yet verified: any run of the solver. No number in sections 11, 12 or 15 has been tuned against a running simulation; the parameter values are estimates from scaling.
- **The level clock is not Navier-Stokes time.** It is Navier-Stokes with the right-hand side multiplied by a function of radius. Steady states and streamlines are exact. Transients between levels are not those of a real fluid at one clock. Energy is not an invariant of the clocked inviscid system; the weighted sums in T6 are.
- **Inviscid damping and the plasma analogy.** The equivalence of 2D Euler flow and a magnetised electron column, and damping of asymmetries by resonance at the critical radius: Briggs, Daugherty and Levy 1970; Schecter et al. 2000. Spiral wind-up and algebraic decay: Bassom and Gilbert 1998. Vortex Rossby waves and spiral bands: Montgomery and Kallenbach 1997. Shear-diffusion `exp(-s^3)` law: Rhines and Young 1983; Lundgren 1982; Bernoff and Lingevitch 1994. All recalled. The factor `K_m` in the resonant rate depends on the mode shape and is not reproduced here; the solver does not use it. Landau damping in plasma has no connection to the golden ratio; the connection made here is only that both are phase mixing.
- **Golden ratio and transport barriers.** Invariant curves with golden-mean winding number are the last to break in the standard map and similar twist maps (Greene 1979; KAM theory), recalled. Whether this survives in a viscous, forced, sink-driven flow at this resolution is not known; T12 decides it. It agrees in direction with the EEG literature this app starts from (Pletzer, Kerschbaum and Klimesch 2010): the golden ratio is the spacing at which rhythms couple least. It does not support "the golden ratio creates coherence". Nothing here is evidence about brains.
- **Eye closure.** The inverse dependence of radial flow on inertial stability is the balanced-vortex (Sawyer-Eliassen) result (Eliassen 1951; Schubert and Hack 1982), recalled. Using `Omega^2` for the stability is exact up to a constant for `beta < 1` and in the core; for `beta = 1` the true inertial stability is zero and the closure is a centrifugal-barrier estimate. Potential intensity (Emanuel 1986) is represented only by the scaling "peak wind squared proportional to heat"; there is no thermodynamics, no surface flux feedback (WISHE) and no boundary layer in the solver. Eyewall contraction with intensification: Shapiro and Willoughby 1982, recalled. Observed hurricane inflow angle near 20 degrees: recalled, unverified. A real eye forms through three-dimensional processes this 2D model stands in for with one sink profile.
- **Scale table.** The Madelung form and quantised circulation are standard. A hydrogen atom in a stationary state has no inflow and no arms; the atom skin borrows its kinematics only. Galactic arms are density waves, not material streaklines, and a flat rotation curve is outside what the level clock can show (section 10).
- **Heart as heat.** A mapping chosen by the owner. No physiological claim is made that heart coherence fuels brain rhythms.
- **"Golden ratio damping" in audio.** Not an established acoustic phenomenon as far as I know. Section 13 is a shared control law, so that sound and picture clear together; it is not a physical claim about sound.
- **Stirring from the slow frame.** The 8 s window means `xi` lags the signal by several seconds and overlapping windows are strongly correlated. The exact residual (band amplitude with confirmed-peak bins replaced by the background, on a 1 s window) is a field the engine does not yet output; I will add it to the schema as `bands[k].residual_uv` and section 6 will then read it directly.
- **Electrode angles.** From the 10-10 layout, recalled; TP9 and TP10 sit below the ring that the angle refers to.
- **Hemisphere match** contains phase locking, which a shared reference inflates (`signal-engine.md` 9, Review). The on-screen wobble is a reading of amplitude balance and frequency match, not of synchrony between hemispheres.
