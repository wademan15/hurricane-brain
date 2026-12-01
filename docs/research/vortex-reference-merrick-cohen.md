# Reference from the owner: Merrick and Cohen material for the vortex simulation

Pasted by the owner on 2026-12-01 as reference for the simulation. The paste lost its displayed
equations (they were images); the surviving text is kept here as sent. A Drive file was also linked
(https://drive.google.com/file/d/1mB1c9KVUWHn_Ckb_7T3A1Y_glyHc-Lk6/view) and could not be opened
from the build machine.

## 1. Pablo Cohen: Principia Fractalis / Fractal Resonance Ontology

- Fractal resonance function built on D_3(n), the base-3 digital sum of the integer n.
- Peak coherence constants: alpha = sqrt(2) (critical coupling value); alpha = phi = 1.6180339887
  (optimal balance, maximally irrational, avoids resonance catastrophes).
- EEG probe frequencies: 1.618 Hz, 3.14 Hz, 40 Hz (gamma peak; predicted heightened-state coherence >= 0.95).

### EEG second Chern character (ch2)

Formulation A, band-weighted ternary phase coherence:
- Band-pass M electrodes into five bands (4th-order Butterworth) with weights
  delta 0.5-4 Hz 0.08, theta 4-8 Hz 0.12, alpha 8-13 Hz 0.18, beta 13-30 Hz 0.27, gamma 30-100 Hz 0.35.
- Band power S_{b,j} per band b and electrode j; n_{b,j} = floor(1000 * S_{b,j}); D_3(n_{b,j}).
- Complex phase factor exp(i * pi * sqrt(2) * D_3(n_{b,j})), aggregated across channels, weighted by band.
- Time-averaged form: ch2 = (1/T) * integral over 0..T of | (1/(5M)) * sum_b sum_j exp(i*pi*sqrt(2)*D_3(n_{b,j}(t))) * phi_{b,j}(t) |^2 dt.

Formulation B, connectivity matrix curvature:
- M x M symmetric phase-coherence matrix W, its real eigenvalues, a curvature matrix F built from them,
  normalised ch2 in [0, 1].

Regimes and caveats stated in the source:
- ch2 < 0.50 mechanical; 0.50-0.95 proto-conscious; >= 0.95 crystallised. Reported ranges: waking rest
  0.973 +/- 0.018, REM 0.947 +/- 0.041, experienced meditation 0.989 +/- 0.008.
- On 12 real EEG epochs the author's implementation measured 0.7984 +/- 0.0305, none above 0.95.
- Gamma carries 35% of formulation A, so muscle noise inflates it unless removed first.

### Multi-scale vortex interaction (Ch. 22)

Nested vortices across discrete scales n, m carry alternating circulations, with a scale-to-scale
interaction energy modulated by the resonance function R_f. It governs preferred configurations and
energy coupling between nested vortices.

## 2. Richard Merrick: Harmonic Interference Theory and hurricane vortex physics

- Harmonic interference function: squares of the first 12 partials {1, 4, 9, ..., 144} divided by the
  first 12 Fibonacci numbers {1, 1, 2, 3, ..., 144}. Continuous form y(r) = r^2 / (phi^|r| / sqrt(5)).
  The balance between closed standing-wave resonance (pi^2) and open Fibonacci spiral damping (phi).
- Fibonacci ratios are the nominal solution of the second-order harmonic damping equation, phi the attractor.
- Principle 13, Landau phi-damping carves the eye. Maximum resonance and maximum damping inside an
  octave are offset by 7/122. Near a phi-damping node energy moves as in plasma Landau damping: a
  crossing wave slightly slower than the reference gains energy, one slightly faster loses it. Chaotic
  fractional partials are suppressed, opening a calm low-pressure well: the eye.
- Counter-rotating double torus: two stacked rings spinning in opposite directions above and below the
  cloud disc (odd sine and even cosine groups in phase quadrature). The countercurrent shear makes a
  torque that pulls material inward along two logarithmic Fibonacci spirals.
- Waves reflected inward from the outer boundary (anti-node) set a calm inner nodal ring at an 8:5
  radius ratio to the outer ring: the eyewall.
- Collapse: the storm lasts only while both rings stay active and in quadrature. If either is lost the
  double torus falls back to one ring and the eye fills.
- Hurricane Ivan pentagram eyewall: a circular container with n = 2 radial nodes and m = 12 diametric
  modes. Inner eyewall winds at 4:1 (double octave) to the outer fundamental, counter-rotating, give
  4 + 1 = 5 vertices. The pentagram sits on the 5:3 proportion of the inner ring, a rational stand-in
  for phi, acting as a brake that steadies the peak energy round the eye.

## 3. Simulation blueprint in the paste

State fields:
- Lower cyclonic inflow layer (u_low, p_low): 2D incompressible Navier-Stokes (advection, vorticity
  confinement, pressure projection).
- Upper anticyclonic outflow layer (u_high): counter-rotating, coupled by vertical mass flux
  w proportional to -div(u_low).
- Cloud density rho and a cymatic standing-wave field psi(r, theta, t): advected moisture coupled to
  a 2D circular damped wave field.

Forcing:
- No alignment: no coherent torque, viscous decay only; broadband energy injects isotropic curl noise
  (broken eddies, no eye).
- Dual-band phase quadrature: drives counter-rotating angular momentum between the layers, giving
  inward shear and logarithmic spiral rain bands.
- Phi alignment: switches on the Landau phi-damping well shaped by y(r), inner nodal radius
  r_eye = (5/8) R_outer. Inside it turbulent velocities are damped and their energy is moved outward
  into the eyewall shear ring, clearing the eye and sharpening the arms.
- 2:1 alignment: excites n = 2 radial standing-wave rings in psi that stabilise the outer boundary and the eyewall.
- 4:1 with phi alignment: countercurrent azimuthal forcing at mode m = 5 along r_eye, with mesovortex
  coupling weighted by Cohen's interaction energy, locking a rotating pentagonal eyewall.
- Loss of phi or of the counter-rotation lock: the well decays, the layers decouple, shear
  instabilities spill inward and the eye fills.
