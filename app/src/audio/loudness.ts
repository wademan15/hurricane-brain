/**
 * Loudness measurement, so every sound can be levelled against every other one by what the ear
 * hears instead of by its peak.
 *
 *  - `loudnessLufs`: ITU-R BS.1770 integrated loudness (K-weighting, 400 ms blocks with 75% overlap,
 *    the -70 LUFS absolute gate and the -10 LU relative gate). Mono or stereo.
 *  - `phoneSpeaker`: what is left of a sound on a small phone speaker (a 4th-order high-pass at
 *    `PHONE_SPEAKER_HZ`), so a sound that lives only in the bass can be caught before it ships.
 *  - `levelSwing`: the largest change of the 250 ms RMS between neighbouring windows, as a fraction
 *    of its peak: the test for a level that moves when no measurement did.
 *
 * Offline tools: used by tests, by the sound-character renderer and by the cue library. Pure.
 */

export const PHONE_SPEAKER_HZ = 350;

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };

/** The two K-weighting stages for a sample rate (the BS.1770 analogue prototypes, bilinear-transformed). */
function kWeighting(sr: number): [Biquad, Biquad] {
  // Stage 1: high shelf, +4 dB above about 1.7 kHz.
  const f0 = 1681.974450955533;
  const G = 3.999843853973347;
  const Q = 0.7071752369554196;
  const K = Math.tan((Math.PI * f0) / sr);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  const a0 = 1 + K / Q + K * K;
  const shelf: Biquad = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  // Stage 2: high-pass at about 38 Hz.
  const f1 = 38.13547087602444;
  const Q1 = 0.5003270373238773;
  const K1 = Math.tan((Math.PI * f1) / sr);
  const a01 = 1 + K1 / Q1 + K1 * K1;
  const hp: Biquad = { b0: 1, b1: -2, b2: 1, a1: (2 * (K1 * K1 - 1)) / a01, a2: (1 - K1 / Q1 + K1 * K1) / a01 };
  return [shelf, hp];
}

function runBiquad(x: Float64Array, q: Biquad): Float64Array {
  const y = new Float64Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = q.b0 * x[i] + q.b1 * x1 + q.b2 * x2 - q.a1 * y1 - q.a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

function kWeighted(x: ArrayLike<number>, sr: number): Float64Array {
  const [shelf, hp] = kWeighting(sr);
  return runBiquad(runBiquad(Float64Array.from(x), shelf), hp);
}

/**
 * Integrated loudness in LUFS. Returns -Infinity for silence (or when everything is under the
 * absolute gate). Pass `right` for stereo.
 */
export function loudnessLufs(left: ArrayLike<number>, sr: number, right?: ArrayLike<number> | null): number {
  const l = kWeighted(left, sr);
  const r = right ? kWeighted(right, sr) : null;
  const block = Math.round(0.4 * sr);
  const hop = Math.round(0.1 * sr);
  const powers: number[] = [];
  if (l.length < block) {
    // Shorter than one block: one ungated block over the whole sound.
    let p = 0;
    for (let i = 0; i < l.length; i++) p += l[i] * l[i] + (r ? r[i] * r[i] : 0);
    powers.push(p / Math.max(1, l.length));
  } else {
    for (let a = 0; a + block <= l.length; a += hop) {
      let p = 0;
      for (let i = a; i < a + block; i++) p += l[i] * l[i] + (r ? r[i] * r[i] : 0);
      powers.push(p / block);
    }
  }
  const lufs = (p: number) => -0.691 + 10 * Math.log10(p);
  const abs = powers.filter((p) => p > 0 && lufs(p) > -70);
  if (abs.length === 0) return -Infinity;
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
  const rel = lufs(mean(abs)) - 10;
  const kept = abs.filter((p) => lufs(p) > rel);
  return kept.length ? lufs(mean(kept)) : -Infinity;
}

/** The sound as a small phone speaker gives it: 4th-order Butterworth high-pass at `hz`. */
export function phoneSpeaker(x: ArrayLike<number>, sr: number, hz = PHONE_SPEAKER_HZ): Float64Array {
  let y: Float64Array = Float64Array.from(x);
  for (const q of [0.5411961, 1.3065630]) {
    const w = (2 * Math.PI * hz) / sr;
    const al = Math.sin(w) / (2 * q);
    const c = Math.cos(w);
    const a0 = 1 + al;
    y = runBiquad(y, { b0: (1 + c) / 2 / a0, b1: -(1 + c) / a0, b2: (1 + c) / 2 / a0, a1: (-2 * c) / a0, a2: (1 - al) / a0 });
  }
  return y;
}

/**
 * Largest change of the windowed RMS between neighbouring windows, as a fraction of the peak
 * windowed RMS (0.2 = the level moved by a fifth of its peak within one window).
 */
export function levelSwing(x: ArrayLike<number>, sr: number, windowS = 0.25): { worst: number; atS: number; peakRms: number } {
  const w = Math.round(windowS * sr);
  const env: number[] = [];
  for (let a = 0; a + w <= x.length; a += w) {
    let s2 = 0;
    for (let i = a; i < a + w; i++) s2 += x[i] * x[i];
    env.push(Math.sqrt(s2 / w));
  }
  const peak = env.length ? Math.max(...env) : 0;
  let worst = 0;
  let at = 0;
  for (let i = 1; i < env.length; i++) {
    const d = peak > 0 ? Math.abs(env[i] - env[i - 1]) / peak : 0;
    if (d > worst) {
      worst = d;
      at = i * windowS;
    }
  }
  return { worst, atS: at, peakRms: peak };
}
