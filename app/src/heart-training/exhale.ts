/**
 * Exhale-weighted vagal reading (Grade C). During an out-breath the vagus slows the heart, so beat
 * intervals lengthen; during an in-breath they shorten. From the clean beat series this reports
 * how fast intervals lengthen (exhale slowing, ms per beat) and shorten (inhale speeding), and
 * their balance. Uses only beat intervals; no breath sensor needed.
 */
export interface ExhaleReading {
  beats: number;
  slowingMs: number | null;
  speedingMs: number | null;
  /** slowing / (slowing + speeding), 0..1; 0.5 is symmetric. */
  balance: number | null;
}

export function exhaleReading(beats: readonly { ibi: number; flagged: boolean }[]): ExhaleReading {
  const ups: number[] = [];
  const downs: number[] = [];
  for (let i = 1; i < beats.length; i++) {
    if (beats[i].flagged || beats[i - 1].flagged) continue;
    const d = beats[i].ibi - beats[i - 1].ibi;
    if (d > 0) ups.push(d);
    else if (d < 0) downs.push(-d);
  }
  const m = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const slowingMs = m(ups);
  const speedingMs = m(downs);
  const balance = slowingMs !== null && speedingMs !== null && slowingMs + speedingMs > 0 ? slowingMs / (slowingMs + speedingMs) : null;
  return { beats: beats.length, slowingMs, speedingMs, balance };
}
