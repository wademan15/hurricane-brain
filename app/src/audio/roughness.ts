/**
 * Sensory roughness of a set of partials sounding together (Plomp and Levelt's consonance curve in
 * Sethares' parameterisation). Two partials closer than about a quarter of a critical band beat
 * against each other and are heard as rough; partials that coincide or stand well apart are smooth.
 *
 * Used by the tests to hold every pitched sound in the app to a consonance bar: the measurement
 * can only tell a sound is not rough. It cannot tell that a sound is beautiful.
 */

export interface SpectralPartial {
  hz: number;
  /** Linear amplitude. */
  amp: number;
}

/** Sethares 1993: dissonance of two partials. */
export function pairRoughness(f1: number, a1: number, f2: number, a2: number): number {
  const lo = Math.min(f1, f2);
  const d = Math.abs(f2 - f1);
  const s = 0.24 / (0.0207 * lo + 18.96);
  return Math.min(a1, a2) * (Math.exp(-3.51 * s * d) - Math.exp(-5.75 * s * d));
}

/**
 * Roughness of the whole set, relative to its loudness: the summed pair roughness divided by the
 * summed squared amplitude. 0 is perfectly smooth. A just major chord of rich notes scores about
 * 0.1; a semitone of two rich notes scores above 0.5.
 */
export function roughness(partials: readonly SpectralPartial[]): number {
  let r = 0;
  let e = 0;
  for (let i = 0; i < partials.length; i++) {
    const p = partials[i];
    if (!(p.amp > 0)) continue;
    e += p.amp * p.amp;
    for (let j = i + 1; j < partials.length; j++) {
      const q = partials[j];
      if (!(q.amp > 0)) continue;
      r += pairRoughness(p.hz, p.amp, q.hz, q.amp);
    }
  }
  return e > 0 ? r / e : 0;
}

/** The partials of notes that each carry the same harmonic recipe (`levels[k]` is harmonic k + 1). */
export function notesToPartials(notesHz: readonly number[], levels: readonly number[], noteAmps?: readonly number[]): SpectralPartial[] {
  const out: SpectralPartial[] = [];
  notesHz.forEach((f, i) => levels.forEach((a, k) => out.push({ hz: f * (k + 1), amp: a * (noteAmps ? noteAmps[i] : 1) })));
  return out;
}
