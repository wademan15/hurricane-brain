/**
 * TEST ONLY. A realistic Muse 2 optical (PPG) stream: what the headset's pulse sensor looks like
 * to the decoder and the engine. The same model as `crates/hb-heart/tests/ppg_muse2.rs`.
 *
 * - 64 Hz nominal per channel; three channels in characteristic order 0x0f, 0x10, 0x11 =
 *   ambient, infrared, red; unsigned 24-bit counts.
 * - DC: infrared about 450 000, red about 300 000, ambient about 30 000 (not verified against a
 *   real headset; the engine is scale free). Pulse: about 1.2% of DC on infrared, 0.8% on red,
 *   0.02% on ambient (ambient light carries no pulse to speak of, and more noise).
 * - Reflectance polarity: more blood returns less light, so by default the counts dip with each
 *   pulse (`inverted`). Which way a Muse 2 reports it is not verified; the engine reads both.
 * - Pulse shape, fixed in time after each pulse's foot: systolic upstroke to a rounded peak about
 *   130 ms later, dicrotic notch, reflected wave at about 360 ms, slow diastolic decay into the
 *   next pulse. (Stretching one waveform over each beat's phase is not realistic: it puts the
 *   systolic peak at a fixed fraction of the next interval and smooths RMSSD.)
 * - Heart rhythm: intervals with respiratory sinus arrhythmia at the breathing rate (0.25 Hz), a
 *   0.1 Hz component and AR(1) noise, integrated into beat times. Pulse arrival = beat + transit
 *   time (200 ms, 2 ms jitter, 4 ms respiratory swing).
 * - Respiration also modulates pulse amplitude (12%) and DC (0.3%); slow drift (2% over 90 s plus
 *   a bounded random walk); white noise; integer quantisation.
 */

export interface Muse2PpgOptions {
  seed?: number;
  seconds: number;
  meanIbiMs?: number;
  /** Amplitude of the respiratory sinus arrhythmia, ms. */
  rsaMs?: number;
  inverted?: boolean;
}

export interface Muse2Ppg {
  /** Raw counts for (channel 0..2, sample index on the device's optical clock). */
  raw: (ch: number, idx: number) => number;
  /** Heartbeats: time on the device's optical clock (s) and the interval ending there (ms). */
  beats: { t: number; ibiMs: number }[];
  /** Pulse arrival time at the forehead for each beat (s). */
  arrivals: number[];
}

function rng(seed: number) {
  let s = (seed >>> 0) || 1;
  const u = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s + 0.5) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
  return { u, normal };
}

/** Blood volume of one pulse `tau` seconds after its foot. */
function pulseShape(tau: number): number {
  if (tau < -0.2 || tau > 2.5) return 0;
  const g = (m: number, s: number) => Math.exp(-((tau - m) ** 2) / (2 * s * s));
  const step = 1 / (1 + Math.exp(-(tau - 0.1) / 0.02));
  return g(0.13, 0.045) + 0.4 * g(0.36, 0.06) + 0.3 * step * Math.exp(-Math.max(0, tau - 0.1) / 0.45);
}

export function muse2Ppg(o: Muse2PpgOptions): Muse2Ppg {
  const r = rng(o.seed ?? 1);
  const mean = o.meanIbiMs ?? 900;
  const rsa = o.rsaMs ?? 30;
  const breathHz = 0.25;
  const beats: { t: number; ibiMs: number }[] = [];
  let t = 0.3;
  let ar = 0;
  while (t < o.seconds + 3) {
    ar = 0.5 * ar + 6 * r.normal();
    const ibi = mean + ar + rsa * Math.sin(2 * Math.PI * breathHz * t) + 0.25 * rsa * Math.sin(2 * Math.PI * 0.1 * t + 0.7);
    t += ibi / 1000;
    beats.push({ t, ibiMs: ibi });
  }
  const arrivals = beats.map((b) => b.t + 0.2 + 0.002 * r.normal() + 0.004 * Math.sin(2 * Math.PI * breathHz * b.t));
  const n = Math.ceil(o.seconds * 64) + 64;
  const dc = [30_000, 450_000, 300_000];
  const ac = [0.0002, 0.012, 0.008];
  const noise = [0.003, 0.0005, 0.0008];
  const sign = o.inverted === false ? 1 : -1;
  const walk = [0, 0, 0];
  const out = new Float64Array(n * 3);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const ts = i / 64;
    while (k + 1 < arrivals.length && arrivals[k + 1] <= ts) k++;
    const breath = Math.sin(2 * Math.PI * breathHz * ts);
    let vol = 0;
    for (let j = Math.max(0, k - 3); j < Math.min(arrivals.length, k + 2); j++) vol += pulseShape(ts - arrivals[j]);
    vol *= 1 + 0.12 * breath;
    for (let c = 0; c < 3; c++) {
      walk[c] = Math.max(-0.05, Math.min(0.05, walk[c] + 0.0004 * r.normal()));
      const base = dc[c] * (1 + 0.02 * Math.sin((2 * Math.PI * ts) / 90 + c) + 0.003 * breath + walk[c] * 0.1);
      const v = base * (1 + sign * ac[c] * vol) + dc[c] * noise[c] * r.normal();
      out[i * 3 + c] = Math.max(0, Math.min(16_777_215, Math.round(v)));
    }
  }
  return { raw: (ch, idx) => out[idx * 3 + ch], beats, arrivals };
}
