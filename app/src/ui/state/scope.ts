/**
 * The last few seconds of raw EEG per sensor, for the live trace on the Full data view.
 * Filled from the device's own samples (a copy, taken before the engine may take the buffer).
 * Nothing is filtered, smoothed or invented: a gap in the data is a gap in the trace.
 */
export const SCOPE_SECONDS = 4;

export class EegScope {
  channels: string[] = [];
  rate = 256;
  /** Per channel, a ring of the last SCOPE_SECONDS seconds, µV; NaN where nothing arrived. */
  rings: Float32Array[] = [];
  /** Absolute sample index one past the newest written sample. */
  head = 0;
  version = 0;
  private listeners = new Set<() => void>();

  configure(channels: string[], rate: number): void {
    if (rate === this.rate && channels.length === this.channels.length && channels.every((c, i) => c === this.channels[i])) return;
    this.channels = channels.slice();
    this.rate = rate;
    const n = Math.max(1, Math.round(rate * SCOPE_SECONDS));
    this.rings = channels.map(() => new Float32Array(n).fill(NaN));
    this.head = 0;
  }

  /** samples interleaved by channel, starting at absolute sample index firstIndex. */
  push(firstIndex: number, nSamples: number, samples: Float32Array): void {
    const nc = this.channels.length;
    if (!nc || samples.length < nSamples * nc) return;
    const n = this.rings[0].length;
    // Mark skipped samples (a gap) as missing.
    if (firstIndex > this.head && this.head > 0) {
      const gap = Math.min(n, firstIndex - this.head);
      for (let i = 0; i < gap; i++) for (let c = 0; c < nc; c++) this.rings[c][(this.head + i) % n] = NaN;
    }
    for (let i = 0; i < nSamples; i++) {
      const at = (firstIndex + i) % n;
      for (let c = 0; c < nc; c++) this.rings[c][at] = samples[i * nc + c];
    }
    this.head = Math.max(this.head, firstIndex + nSamples);
    this.version++;
    for (const l of this.listeners) l();
  }

  clear(): void {
    for (const r of this.rings) r.fill(NaN);
    this.head = 0;
    this.version++;
    for (const l of this.listeners) l();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
}
