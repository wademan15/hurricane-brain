/**
 * Synthetic head: the signals a Muse 2 would send, as numbers, with no Bluetooth in sight.
 *
 * Used by the in-app simulator (simMuse.ts) and, with its types stripped, by the e2e fake headset
 * (app/e2e/personas/fake-muse.js is generated from this file by app/e2e/personas/build-fake.mjs).
 * So this file must stay self-contained: no imports, no DOM, erasable TypeScript only.
 *
 * Nothing here is a measurement. Every number is a planted property of a synthetic signal, and
 * what the app shows about it is whatever the real engine measures from the bytes.
 *
 * What is modelled:
 *  - Background: 1/f noise with a knee (steeper below about 2 Hz), partly shared between sensors
 *    (all four are measured against one reference), sensor noise, slow electrode drift, a small
 *    mains line.
 *  - Rhythms: narrow-band noise, not sine waves. Each is a random complex envelope on a carrier,
 *    so it has a real width (0.5 to 2 Hz), comes in spindles, slowly waxes and wanes, and its
 *    centre frequency wanders. Part of each rhythm is shared across the head and part is
 *    per-hemisphere.
 *  - Blinks on the forehead sensors (100 to 250 µV), jaw and muscle bursts (broadband, strongest
 *    above 20 Hz).
 *  - Pulse: beat phase integrated from a heart rate that varies with breathing, a slower wave
 *    and drift; a systolic peak and a dicrotic bump; breathing baseline; sensor noise.
 *  - Movement: gravity on a slightly tilted head, small sway, breathing; a gyroscope near zero.
 *
 * Deterministic: the signal is a function of the seed and the sample count only.
 *
 * Unverified against a real headset (no Muse 2 capture exists in this repo yet): the amplitudes,
 * the sign of the pulse wave in the optical channels, the level of the ambient channel, the
 * accelerometer axes. They are plausible values from published Muse recordings, recalled.
 */

/** The planted properties of the synthetic signals. Not engine parameters. */
export const SIM = {
  eegRateHz: 256,
  ppgRateHz: 64,
  imuRateHz: 52,
  /** Background, µV rms: 1/f part, the slower part under the knee, sensor noise, drift. */
  pinkUv: 5.2,
  kneeUv: 4.0,
  kneeHz: 1.6,
  sensorNoiseUv: 0.9,
  driftUv: 6,
  driftTauS: 4,
  /** Share of the 1/f background common to all sensors (shared reference). */
  backgroundShared: 0.35,
  mainsHz: 50,
  mainsUv: 1.2,
  /** Rhythms. rmsUv is at a sensor with weight 1; widths are full width at half height. */
  alpha: { hz: 10.0, widthHz: 0.8, rmsUv: 6.0, wanderHz: 0.1, weights: [1, 0.45, 0.45, 1] },
  theta: { hz: 6.6, widthHz: 0.7, rmsUv: 2.8, wanderHz: 0.06, weights: [0.8, 1, 1, 0.8] },
  /** Beta sits at 1.8 x alpha, clear of the golden ratio (1.618) and the octave (2) even as both
   *  wander. At 17.2 Hz (1.72 x alpha) it wandered to 16.7 Hz in one seed and the engine, rightly,
   *  measured a golden ratio pair: a persona meant to be non-golden must not be near-golden. */
  beta: { hz: 18.0, widthHz: 1.8, rmsUv: 1.6, wanderHz: 0.25, weights: [1, 0.9, 0.9, 1] },
  /** The golden persona's theta, planted at alpha / 1.618: a little stronger, so it is there most of the time. */
  goldenThetaUv: 4.0,
  /** The golden persona's beta, planted at alpha x 1.618 in place of the 18 Hz beta, so the cascade
   *  has two steps (three peaks), which is what the live screen calls a cascade. */
  goldenBetaUv: 3.2,
  /** Share of each rhythm common to both hemispheres. */
  rhythmShared: 0.6,
  /** Slow waxing and waning of each rhythm: spread of the log gain, and its time constant. */
  waxSpread: 0.4,
  waxTauS: 14,
  wanderTauS: 25,
  /** Blinks, forehead sensors: amplitude range µV, shortest gap and mean extra gap, seconds. */
  blinkUv: [110, 250],
  blinkMinGapS: 2.2,
  blinkMeanGapS: 3.6,
  blinkLeakToEars: -0.04,
  /** Jaw and muscle bursts: µV rms at the ear sensors, length range, mean gap, seconds. */
  muscleUv: 38,
  muscleLenS: [0.5, 1.3],
  muscleMeanGapS: 75,
  /** Pulse. */
  heartBpm: 62,
  breathHz: 0.24,
  breathSway: 0.04,
  slowWaveHz: 0.095,
  slowWaveSway: 0.025,
  heartDrift: 0.02,
  ppgDc: [12000, 260000, 180000],
  ppgPulse: [0, 2600, 800],
  ppgNoise: [40, 140, 140],
  /** Movement: gravity direction, sway and noise in g; gyroscope bias, sway and noise in deg/s. */
  gravity: [0.06, -0.03, 1],
  swayG: 0.002,
  accNoiseG: 0.001,
  gyroBiasDps: [0.15, -0.1, 0.05],
  gyroSwayDps: 0.25,
  gyroNoiseDps: 0.06,
  /** The harmony scene: a golden cascade (10, 16.18, 26.18 Hz) and an octave cascade (5, 10, 20 Hz)
   *  at once, which is what the Harmony state asks for. The rhythm at alpha x 1.618 is not a rhythm
   *  of its own: it is made from alpha and a faint one at alpha / 1.618, sample by sample. Its phase
   *  is the sum of their two phases and its strength follows the product of theirs, which is what a
   *  three-wave interaction would leave, and what the harmony indicator looks for. The faint one is
   *  kept low so that it does not crowd the 5 Hz octave partner. */
  harmony: { lowUv: 5, thetaUv: 2.5, midUv: 3.6 },
  /** The delta and gamma scenes: one rhythm in that band beside a weaker alpha. */
  delta: { hz: 2.6, widthHz: 0.8, rmsUv: 14, wanderHz: 0.08, weights: [1, 0.9, 0.9, 1] },
  gamma: { hz: 38, widthHz: 1.6, rmsUv: 2.4, wanderHz: 0.3, weights: [1, 0.7, 0.7, 1] },
  /** The octave scene's partners, planted at alpha / 2 and alpha x 2. Each is its own rhythm with
   *  its own envelope, so they are octave partners that wax and wane independently, not harmonics
   *  of alpha (the engine's co-movement test tells the two apart). */
  octave: { lowUv: 6.5, highUv: 3.2, highWidthHz: 1.2 },
  /** The simulator's tour, seconds. One cycle shows every state the app can show. */
  tour: {
    cycleS: 300,
    /** Alpha present between these times; before and after there is no rhythm at all. */
    alpha: [20, 285],
    /** The octave partners (alpha / 2 and alpha x 2) are present in these stretches. */
    octave: [[70, 130], [190, 270]],
    /** The golden ratio partners (alpha x 1.618 and x 2.618) are present in this stretch. */
    golden: [[130, 270]],
    edgeS: 6,
    partnerBetaUv: 3.2,
    partnerBetaWidthHz: 1.2,
    /** Each stretch is a two-step cascade (three peaks), which is what the live screen calls a
     *  cascade: octave 5, 10, 20 Hz; golden ratio 10, 16.18, 26.18 Hz (upwards, so that with both
     *  on, the golden ratio partners do not crowd the 5 Hz octave partner). */
    partnerLowUv: 6.5,
    partnerGoldenHiUv: 3.4,
    partnerGoldenTopUv: 2.6,
  },
} as const;

export type Persona = 'resting' | 'alpha' | 'golden' | 'harmony' | 'octave' | 'delta' | 'gamma' | 'tour';
export type Contact = 'good' | 'bad-ear' | 'left-ear-off' | 'noisy' | 'flat' | 'railed' | 'blinks' | 'jaw' | 'off-head';

export interface SignalOptions {
  seed?: number;
  /** resting: alpha, a theta rhythm at 6.6 Hz, a weak beta. Nothing is planted at the golden ratio.
   *  alpha: alpha alone, no other rhythm.
   *  golden: alpha with theta planted at alpha / 1.618 and beta at alpha x 1.618.
   *  harmony: a golden and an octave cascade together, the rhythm at alpha x 1.618 phase-locked to alpha plus a faint one at alpha / 1.618 (SIM.harmony).
   *  delta, gamma: a slow or a fast rhythm beside a weaker alpha (SIM.delta, SIM.gamma).
   *  octave: alpha with partners planted at alpha / 2 and alpha x 2, and no other rhythm.
   *  tour: the simulator's scripted cycle (SIM.tour). */
  persona?: Persona;
  /** Natural blinks on the forehead sensors. */
  blinks?: boolean;
  /** Occasional jaw or muscle bursts. */
  muscle?: boolean;
}

export interface Signal {
  /** The next EEG sample, µV, for TP9, AF7, AF8, TP10. Advances the head by 1/256 s. */
  eeg(out: number[]): void;
  /** The next optical sample (ambient, infrared, red), raw counts. Advances the heart by 1/64 s. */
  ppg(out: number[]): void;
  /** The next movement sample: accelerometer in g, gyroscope in deg/s. Advances by 1/52 s. */
  motion(acc: number[], gyro: number[]): void;
  persona: Persona;
  contact: Contact;
  /** Seconds of EEG at which the tour's cycle starts (a scene switched on mid-stream starts at its beginning). */
  tourFrom: number;
  /** Scale of the alpha rhythm (eyes closed above 1, eyes open below 1). Not used by the tour. */
  alphaGain: number;
  blinks: boolean;
  muscle: boolean;
  /** Seconds of EEG generated so far. */
  readonly t: number;
}

const GOLDEN = (1 + Math.sqrt(5)) / 2;

function rng(seed: number) {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  let spare: number | null = null;
  const gauss = () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let u = 0;
    while (u < 1e-12) u = uniform();
    const r = Math.sqrt(-2 * Math.log(u)), th = 2 * Math.PI * uniform();
    spare = r * Math.sin(th);
    return r * Math.cos(th);
  };
  return { uniform, gauss };
}

/** Smooth 0..1 step between a and b. */
const ramp = (t: number, a: number, b: number) => (t <= a ? 0 : t >= b ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * (t - a)) / (b - a)));
function inWindows(t: number, wins: readonly (readonly number[])[], e: number): number {
  let g = 0;
  for (const w of wins) g = Math.max(g, ramp(t, w[0], w[0] + e) * (1 - ramp(t, w[1] - e, w[1])));
  return g;
}

/** A slow random walk that stays near zero with unit spread (Ornstein-Uhlenbeck). */
function slow(tauS: number, rate: number, gauss: () => number) {
  const a = Math.exp(-1 / (tauS * rate)), b = Math.sqrt(1 - a * a);
  let x = gauss();
  return () => (x = a * x + b * gauss());
}

/** 1/f noise, unit variance (Paul Kellet's filter, rescaled). */
function pink(gauss: () => number) {
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  return () => {
    const w = gauss();
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    const y = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
    return y * 0.2644;
  };
}

/**
 * A narrow-band random envelope: complex white noise through two equal one-pole low-passes,
 * unit variance per component. On a carrier it is a rhythm whose full width at half height is
 * widthHz and which comes and goes by itself.
 */
function envelope(widthHz: number, rate: number, gauss: () => number) {
  const tau = Math.sqrt(Math.SQRT2 - 1) / (Math.PI * widthHz);
  const a = Math.exp(-1 / (tau * rate));
  const norm = 1 / Math.sqrt(((1 - a) * (1 + a * a)) / ((1 + a) * (1 + a) * (1 + a)));
  let r1 = 0, i1 = 0, r2 = 0, i2 = 0;
  const z = { re: 0, im: 0 };
  // settle
  const step = () => {
    r1 = a * r1 + (1 - a) * gauss();
    i1 = a * i1 + (1 - a) * gauss();
    r2 = a * r2 + (1 - a) * r1;
    i2 = a * i2 + (1 - a) * i1;
    z.re = r2 * norm;
    z.im = i2 * norm;
    return z;
  };
  for (let k = 0; k < Math.ceil(8 * tau * rate); k++) step();
  return step;
}

interface RhythmSpec { hz: number; widthHz: number; rmsUv: number; wanderHz: number; weights: readonly number[] }

function rhythm(spec: RhythmSpec, seed: number) {
  const { gauss, uniform } = rng(seed);
  const R = SIM.eegRateHz;
  const shared = envelope(spec.widthHz, R, gauss), left = envelope(spec.widthHz, R, gauss), right = envelope(spec.widthHz, R, gauss);
  const wax = slow(SIM.waxTauS, R, gauss), wander = slow(SIM.wanderTauS, R, gauss);
  const cs = Math.sqrt(SIM.rhythmShared), ch = Math.sqrt(1 - SIM.rhythmShared);
  // Forehead sensors see a rhythm at a different phase from the ears.
  const offs = [0, 2.2 + 0.4 * uniform(), 2.2 + 0.4 * uniform(), 0.3 * uniform()];
  const cosO = offs.map(Math.cos), sinO = offs.map(Math.sin);
  let phase = 2 * Math.PI * uniform();
  let hzNow = spec.hz;
  // The rhythm as a complex (analytic) signal at each sensor, before its strength in µV: what
  // `add` last put out is gain x rmsUv x weight x the real part. Zero while the gain is zero.
  const zr = [0, 0, 0, 0], zi = [0, 0, 0, 0];
  return {
    get hz() { return hzNow; },
    zr,
    zi,
    /** Add one sample of this rhythm to out. `centre` overrides the centre frequency (a planted partner follows its leader). */
    add(out: number[], gain: number, centre: number | null, rmsUv: number) {
      const s = shared(), l = left(), r = right();
      const g = Math.exp(SIM.waxSpread * wax() - 0.5 * SIM.waxSpread * SIM.waxSpread);
      const w = wander();
      hzNow = centre === null ? spec.hz + spec.wanderHz * w : centre + 0.2 * spec.wanderHz * w;
      phase += (2 * Math.PI * hzNow) / R;
      if (phase > 2 * Math.PI) phase -= 2 * Math.PI;
      if (gain <= 0) { zr.fill(0); zi.fill(0); return; }
      const c = Math.cos(phase), sn = Math.sin(phase);
      const k = gain * g * rmsUv;
      for (let chn = 0; chn < 4; chn++) {
        const side = chn < 2 ? l : r;
        const re = cs * s.re + ch * side.re, im = cs * s.im + ch * side.im;
        // Re[(re + i im) e^{i (phase + off)}]
        const cc = c * cosO[chn] - sn * sinO[chn], ss = sn * cosO[chn] + c * sinO[chn];
        out[chn] += k * spec.weights[chn] * (re * cc - im * ss);
        zr[chn] = g * (re * cc - im * ss);
        zi[chn] = g * (re * ss + im * cc);
      }
    },
  };
}

export function createSignal(opts: SignalOptions = {}): Signal {
  const seed = opts.seed ?? 20261201;
  const R = SIM.eegRateHz;
  const bg = rng(seed + 1), art = rng(seed + 2), heart = rng(seed + 3), move = rng(seed + 4), harsh = rng(seed + 5);

  // ---- background ----
  const pinkShared = pink(bg.gauss);
  const pinkOwn = [0, 1, 2, 3].map(() => pink(bg.gauss));
  const kneeA = Math.exp((-2 * Math.PI * SIM.kneeHz) / R), kneeB = Math.sqrt(1 - kneeA * kneeA);
  const knee = [0, 0, 0, 0];
  const drift = [0, 1, 2, 3].map(() => slow(SIM.driftTauS, R, bg.gauss));
  const mainsWax = slow(20, R, bg.gauss);
  const bs = Math.sqrt(SIM.backgroundShared), bo = Math.sqrt(1 - SIM.backgroundShared);

  // ---- rhythms ----
  const alpha = rhythm(SIM.alpha, seed + 11);
  const theta = rhythm(SIM.theta, seed + 12);
  const beta = rhythm(SIM.beta, seed + 13);
  const tourBeta = rhythm({ ...SIM.beta, widthHz: SIM.tour.partnerBetaWidthHz, wanderHz: 0.1 }, seed + 14);
  const octLow = rhythm({ ...SIM.theta, hz: SIM.alpha.hz / 2 }, seed + 15);
  const octHigh = rhythm({ ...SIM.beta, widthHz: SIM.octave.highWidthHz, wanderHz: 0.1 }, seed + 16);
  const goldTop = rhythm({ ...SIM.beta, hz: SIM.alpha.hz * GOLDEN * GOLDEN, widthHz: SIM.octave.highWidthHz, wanderHz: 0.1 }, seed + 17);

  const slowWave = rhythm(SIM.delta, seed + 18);
  const fastWave = rhythm(SIM.gamma, seed + 19);

  // ---- artifacts ----
  let n = 0;
  let nextBlink = 1.5 + SIM.blinkMinGapS * art.uniform(), blinkAt = -10, blinkUv = 0, blinkSkew = 1;
  let nextBurst = 20 + SIM.muscleMeanGapS * art.uniform(), burstAt = -10, burstLen = 1;
  const hp1 = [0, 0, 0, 0];
  const blinkShape = (dt: number) => (dt < 0 || dt > 1 ? 0 : 3.142 * (Math.exp(-dt / 0.11) - Math.exp(-dt / 0.045)) - 0.12 * ramp(dt, 0.2, 0.45) * (1 - ramp(dt, 0.45, 1)));

  // ---- pulse ----
  const P = SIM.ppgRateHz;
  let np = 0, beat = heart.uniform(), breath = 2 * Math.PI * heart.uniform();
  const hrDrift = slow(30, P, heart.gauss), breathDrift = slow(20, P, heart.gauss), ppgBase = slow(15, P, heart.gauss);
  const pulseShape = (th: number) => {
    const a = (th - 0.2) / 0.075, b = (th - 0.5) / 0.13, c = (th - 1.2) / 0.075;
    return Math.exp(-0.5 * a * a) + 0.32 * Math.exp(-0.5 * b * b) + Math.exp(-0.5 * c * c);
  };

  // ---- movement ----
  const M = SIM.imuRateHz;
  let nm = 0;
  const gNorm = Math.hypot(SIM.gravity[0], SIM.gravity[1], SIM.gravity[2]);
  const sway = [0, 1, 2].map(() => slow(1.5, M, move.gauss));
  const turn = [0, 1, 2].map(() => slow(0.5, M, move.gauss));

  const tourGains = (tt: number) => {
    const T = SIM.tour, s = (((tt - self.tourFrom) % T.cycleS) + T.cycleS) % T.cycleS;
    return {
      alpha: inWindows(s, [T.alpha], T.edgeS),
      theta: inWindows(s, T.golden, T.edgeS),
      beta: inWindows(s, T.octave, T.edgeS),
    };
  };

  const self: Signal = {
    persona: opts.persona ?? 'resting',
    contact: 'good',
    tourFrom: 0,
    alphaGain: 1,
    blinks: opts.blinks ?? false,
    muscle: opts.muscle ?? false,
    get t() { return n / R; },

    eeg(out) {
      const t = n / R;
      n++;
      // Everything random advances every sample, whatever the contact, so the head underneath is
      // the same head when the contact comes back.
      const ps = pinkShared();
      const mainsAmp = SIM.mainsUv * Math.exp(0.25 * mainsWax());
      const mains = Math.sin(2 * Math.PI * SIM.mainsHz * t);
      for (let ch = 0; ch < 4; ch++) {
        knee[ch] = kneeA * knee[ch] + kneeB * bg.gauss();
        out[ch] = SIM.pinkUv * (bs * ps + bo * pinkOwn[ch]()) + SIM.kneeUv * knee[ch] + SIM.sensorNoiseUv * bg.gauss()
          + SIM.driftUv * drift[ch]() + mainsAmp * (0.7 + 0.2 * ch) * mains;
      }
      const p = self.persona;
      if (p === 'tour') {
        const g = tourGains(t);
        alpha.add(out, g.alpha, null, SIM.alpha.rmsUv);
        theta.add(out, 0, null, 0);
        tourBeta.add(out, g.beta, alpha.hz * 2, SIM.tour.partnerBetaUv);
        beta.add(out, 0, null, 0);
        octLow.add(out, g.beta, alpha.hz / 2, SIM.tour.partnerLowUv);
        octHigh.add(out, g.theta, alpha.hz * GOLDEN, SIM.tour.partnerGoldenHiUv);
        goldTop.add(out, g.theta, alpha.hz * GOLDEN * GOLDEN, SIM.tour.partnerGoldenTopUv);
      } else if (p === 'octave') {
        alpha.add(out, self.alphaGain, null, SIM.alpha.rmsUv);
        octLow.add(out, 1, alpha.hz / 2, SIM.octave.lowUv);
        octHigh.add(out, 1, alpha.hz * 2, SIM.octave.highUv);
        goldTop.add(out, 0, null, 0);
        theta.add(out, 0, null, 0);
        beta.add(out, 0, null, 0);
        tourBeta.add(out, 0, null, 0);
      } else if (p === 'harmony') {
        alpha.add(out, self.alphaGain, null, SIM.alpha.rmsUv);
        octLow.add(out, 1, alpha.hz / 2, SIM.harmony.lowUv);
        tourBeta.add(out, 1, alpha.hz * 2, SIM.tour.partnerBetaUv);
        goldTop.add(out, 1, alpha.hz * GOLDEN * GOLDEN, SIM.tour.partnerGoldenTopUv);
        theta.add(out, 1, alpha.hz / GOLDEN, SIM.harmony.thetaUv);
        beta.add(out, 0, null, 0);
        octHigh.add(out, 0, null, 0);
        // The product of the theta and alpha rhythms: its phase is the sum of theirs and its
        // frequency the sum of theirs, at each sensor. The real part of a product of two unit
        // complex rhythms has variance 2, hence the root.
        for (let ch = 0; ch < 4; ch++) {
          out[ch] += SIM.harmony.midUv * SIM.beta.weights[ch] * Math.SQRT1_2 * (theta.zr[ch] * alpha.zr[ch] - theta.zi[ch] * alpha.zi[ch]);
        }
      } else if (p === 'delta' || p === 'gamma') {
        alpha.add(out, 0.5 * self.alphaGain, null, SIM.alpha.rmsUv);
        for (const r of [theta, beta, tourBeta, octLow, octHigh, goldTop]) r.add(out, 0, null, 0);
        if (p === 'delta') slowWave.add(out, 1, null, SIM.delta.rmsUv);
        else fastWave.add(out, 1, null, SIM.gamma.rmsUv);
      } else {
        const others = p === 'alpha' ? 0 : 1, golden = p === 'golden';
        alpha.add(out, self.alphaGain, null, SIM.alpha.rmsUv);
        theta.add(out, others, golden ? alpha.hz / GOLDEN : null, golden ? SIM.goldenThetaUv : SIM.theta.rmsUv);
        beta.add(out, golden ? 0 : others, null, SIM.beta.rmsUv);
        tourBeta.add(out, 0, null, 0);
        octLow.add(out, 0, null, 0);
        octHigh.add(out, golden ? 1 : 0, golden ? alpha.hz * GOLDEN : null, SIM.goldenBetaUv);
        goldTop.add(out, 0, null, 0);
      }

      // Blinks: forehead sensors move together, the ears see a trace of the opposite sign.
      const c = self.contact;
      const hardBlinks = c === 'blinks';
      if (t >= nextBlink) {
        blinkAt = nextBlink;
        blinkUv = SIM.blinkUv[0] + (SIM.blinkUv[1] - SIM.blinkUv[0]) * art.uniform();
        blinkSkew = 0.87 + 0.26 * art.uniform();
        nextBlink += SIM.blinkMinGapS + (hardBlinks ? 0.3 : -SIM.blinkMeanGapS * Math.log(1 - art.uniform()));
      }
      if (self.blinks || hardBlinks || (p === 'tour' && tourGains(t).alpha < 0.5)) {
        const b = (hardBlinks ? 300 : blinkUv) * blinkShape(t - blinkAt);
        if (b !== 0) {
          out[1] += b * blinkSkew;
          out[2] += b / blinkSkew;
          out[0] += SIM.blinkLeakToEars * b;
          out[3] += SIM.blinkLeakToEars * b;
        }
      }

      // Jaw and muscle: white noise tilted towards high frequencies, in bursts.
      if (t >= nextBurst) {
        burstAt = nextBurst;
        burstLen = SIM.muscleLenS[0] + (SIM.muscleLenS[1] - SIM.muscleLenS[0]) * art.uniform();
        nextBurst += burstLen + (c === 'jaw' ? 0.6 * art.uniform() : -SIM.muscleMeanGapS * Math.log(1 - art.uniform()) + 15);
      }
      for (let ch = 0; ch < 4; ch++) {
        const w = art.gauss();
        const d1 = w - hp1[ch];
        hp1[ch] = w;
        if (self.muscle || c === 'jaw') {
          const dt = t - burstAt;
          if (dt >= 0 && dt < burstLen) {
            const env = ramp(dt, 0, 0.08) * (1 - ramp(dt, burstLen - 0.15, burstLen));
            out[ch] += (c === 'jaw' ? 2.2 : 1) * SIM.muscleUv * (ch === 0 || ch === 3 ? 1 : 0.6) * env * d1 * Math.SQRT1_2;
          }
        }
      }

      // Contact faults (the test personas). These replace or bury the head's own signal.
      if (c === 'flat') out[0] = out[1] = out[2] = out[3] = 0;
      else if (c === 'railed') out[0] = out[1] = out[2] = out[3] = 999;
      else if (c === 'off-head') for (let ch = 0; ch < 4; ch++) out[ch] = 900 * mains + 300 * harsh.gauss();
      else if (c === 'bad-ear') { out[0] = 700 * mains + 250 * harsh.gauss(); out[3] = 700 * mains + 250 * harsh.gauss(); }
      else if (c === 'left-ear-off') out[0] = 700 * mains + 250 * harsh.gauss();
      else if (c === 'noisy') for (let ch = 0; ch < 4; ch++) out[ch] += 90 * harsh.gauss();
    },

    ppg(out) {
      np++;
      const bHz = SIM.breathHz * (1 + 0.08 * breathDrift());
      breath += (2 * Math.PI * bHz) / P;
      const tp = np / P;
      const hz = (SIM.heartBpm / 60) * (1 + SIM.breathSway * Math.sin(breath) + SIM.slowWaveSway * Math.sin(2 * Math.PI * SIM.slowWaveHz * tp) + SIM.heartDrift * hrDrift());
      // Integrated phase: the beat advances by the rate now, so a changing rate never jumps the wave.
      beat += hz / P;
      if (beat >= 1) beat -= 1;
      const base = ppgBase();
      const on = self.contact === 'off-head' ? 0 : 1;
      const pulse = on * (pulseShape(beat) - 0.35);
      const resp = on * 0.004 * Math.sin(breath + 1);
      for (let k = 0; k < 3; k++) {
        out[k] = SIM.ppgDc[k] * (1 + resp + 0.002 * base) + SIM.ppgPulse[k] * pulse + SIM.ppgNoise[k] * heart.gauss();
      }
    },

    motion(acc, gyro) {
      nm++;
      const tm = nm / M;
      const br = Math.sin(2 * Math.PI * SIM.breathHz * tm);
      const big = self.contact === 'noisy';
      for (let a = 0; a < 3; a++) {
        acc[a] = SIM.gravity[a] / gNorm + SIM.swayG * sway[a]() + SIM.accNoiseG * move.gauss() + (a === 0 ? 0.0015 * br : 0) + (big ? 0.18 * move.gauss() : 0);
        gyro[a] = SIM.gyroBiasDps[a] + SIM.gyroSwayDps * turn[a]() + SIM.gyroNoiseDps * move.gauss() + (big ? 25 * move.gauss() : 0);
      }
    },
  };
  return self;
}
