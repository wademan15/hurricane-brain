/**
 * Space & Field Scanner DSP engine + Room Hum Notch filter bank.
 *
 * Consumes raw multichannel EEG samples directly from `controller.subscribeRaw` without human
 * skin-contact gating, and never writes into human training history.
 *
 * Capabilities:
 *  1. Radix-2 1024-point Hann Welch PSD (0.25 Hz resolution at 256 Hz, 0.5..100 Hz).
 *  2. Narrowband EMI hum detector (50/60 Hz mains + switching-supply harmonics 15..98 Hz).
 *  3. 15-second Room Hum Profile capture & stateful high-Q (Q = 35) biquad notch cascade so
 *     stationary room appliance hums can be notched cleanly out of live sessions.
 *  4. Schumann (7.83 Hz) and Planck-phi (7.29 Hz x phi^n, 7.83 Hz x phi^n) landmark proximity.
 *  5. Golden-ratio (1.618) and Octave (2.0) peak-chain closeness paired with deterministic
 *     Monte-Carlo surrogate chance levels through the identical scoring function.
 */

export const PHI = (1 + Math.sqrt(5)) / 2;

export const SCHUMANN_HZ: readonly number[] = [7.83, 14.3, 20.8, 27.3, 33.8, 39.0, 45.0];
export const PLANCK_PHI_HZ: readonly number[] = [
  Number((7.29 / PHI).toFixed(2)),
  7.29,
  Number((7.29 * PHI).toFixed(2)),
  Number((7.29 * PHI * PHI).toFixed(2)),
  Number((7.29 * PHI * PHI * PHI).toFixed(2)),
  Number((7.29 * PHI ** 4).toFixed(2)),
];
export const SCHUMANN_PHI_HZ: readonly number[] = [
  Number((7.83 / PHI).toFixed(2)),
  7.83,
  Number((7.83 * PHI).toFixed(2)),
  Number((7.83 * PHI * PHI).toFixed(2)),
  Number((7.83 * PHI * PHI * PHI).toFixed(2)),
];

/** The headset's own electronic lines, the same on every Muse (docs/research/real-recordings.md; the engine's `device_lines_hz`). */
export const HEADSET_LINES_HZ: readonly number[] = [21.33, 24, 32, 33.33, 34.67, 40, 42.67, 45.33];
/** Is this peak one of them, within one bin of the spectrum? */
export const isHeadsetLine = (hz: number): boolean => HEADSET_LINES_HZ.some((l) => Math.abs(l - hz) <= 0.25);

/** How near a peak must be to a landmark to count as on it, Hz, and the range peaks are looked for in. */
export const LANDMARK_TOL_HZ = 0.5;
const PEAK_RANGE_HZ = [0.75, 46] as const;

/**
 * How many of `peaks` land on one of `lines`, and how many would if they fell anywhere in the range
 * (even on a log scale, as the chain surrogates do). Many lines cover much of the range, so some
 * peaks always land on one.
 */
export function landmarkCount(peaks: readonly number[], lines: readonly number[]): { on: number; chance: number } {
  const [lo, hi] = PEAK_RANGE_HZ;
  const spans = lines.map((l) => [Math.max(lo, l - LANDMARK_TOL_HZ), Math.min(hi, l + LANDMARK_TOL_HZ)]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  let covered = 0;
  let end: number = lo;
  for (const [a, b] of spans) {
    if (b <= end) continue;
    covered += Math.log(b / Math.max(a, end));
    end = b;
  }
  return {
    on: peaks.filter((p) => lines.some((l) => Math.abs(l - p) <= LANDMARK_TOL_HZ)).length,
    chance: (peaks.length * covered) / Math.log(hi / lo),
  };
}

export interface HumLine {
  hz: number;
  prominenceDb: number;
}

export interface SpacePeak {
  hz: number;
  aboveBgDb: number;
}

export interface HarmonicChainResult {
  score: number | null;
  chance: number | null;
  aboveChance: boolean;
  pairs: [number, number][];
}

export interface LandmarkHit {
  family: 'schumann' | 'planck_phi' | 'schumann_phi';
  landmarkHz: number;
  peakHz: number | null;
  missHz: number | null;
}

export interface SpaceSnapshot {
  windowS: number;
  rateHz: number;
  channels: { name: string; rmsUv: number }[];
  meanRmsUv: number;
  /** Decimated recent raw wave traces per channel (microvolts) for live display. */
  waves: { name: string; uv: number[] }[];
  freqsHz: number[];
  psdDb: number[];
  bgDb: number[];
  slope1f: number | null;
  mainsHz: 50 | 60 | null;
  /** Fraction of 1..100 Hz power concentrated at 50/60 Hz mains lines (0..1). */
  mainsRatio: number;
  /** Mean narrowband EMI power above smooth background (dB). */
  electroSmogDb: number;
  humLines: HumLine[];
  peaks: SpacePeak[];
  golden: HarmonicChainResult;
  octave: HarmonicChainResult;
  landmarks: LandmarkHit[];
}

export interface RoomProfile {
  version: 1;
  capturedAt: string;
  durationS: number;
  mainsHz: 50 | 60 | null;
  humLinesHz: number[];
  rmsUv: number;
}

const ROOM_PROFILE_KEY = 'cohereah.roomProfile.v1';
const ROOM_ACTIVE_KEY = 'cohereah.roomFilterActive.v1';
const roomListeners = new Set<() => void>();

export interface RoomStoreSnapshot {
  profile: RoomProfile | null;
  active: boolean;
  humLinesHz: readonly number[];
}

const EMPTY_HUM: readonly number[] = Object.freeze([]);
let cacheLoaded = false;
let cachedSnap: RoomStoreSnapshot = { profile: null, active: false, humLinesHz: EMPTY_HUM };

function readRoomProfileFromStorage(): RoomProfile | null {
  try {
    const raw = localStorage.getItem(ROOM_PROFILE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<RoomProfile>;
    if (!p || !Array.isArray(p.humLinesHz)) return null;
    const humLinesHz = p.humLinesHz
      .filter((x): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 10 && x <= 120)
      .slice(0, 12);
    return {
      version: 1,
      capturedAt: typeof p.capturedAt === 'string' ? p.capturedAt : new Date().toISOString(),
      durationS: typeof p.durationS === 'number' && Number.isFinite(p.durationS) ? p.durationS : 15,
      mainsHz: p.mainsHz === 50 || p.mainsHz === 60 ? p.mainsHz : null,
      humLinesHz,
      rmsUv: typeof p.rmsUv === 'number' && Number.isFinite(p.rmsUv) ? p.rmsUv : 0,
    };
  } catch {
    return null;
  }
}

function readRoomActiveFromStorage(): boolean {
  try {
    return localStorage.getItem(ROOM_ACTIVE_KEY) === '1';
  } catch {
    return false;
  }
}

function hydrateRoomCache(): RoomStoreSnapshot {
  const profile = readRoomProfileFromStorage();
  const active = profile !== null && readRoomActiveFromStorage();
  cachedSnap = {
    profile,
    active,
    humLinesHz: active && profile ? profile.humLinesHz : EMPTY_HUM,
  };
  cacheLoaded = true;
  return cachedSnap;
}

function ensureRoomCache(): RoomStoreSnapshot {
  return cacheLoaded ? cachedSnap : hydrateRoomCache();
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (ev) => {
    if (ev.key === null || ev.key === ROOM_PROFILE_KEY || ev.key === ROOM_ACTIVE_KEY) {
      hydrateRoomCache();
      emitRoomChange();
    }
  });
}

function emitRoomChange(): void {
  for (const fn of [...roomListeners]) fn();
}

export function subscribeRoomProfile(fn: () => void): () => void {
  roomListeners.add(fn);
  return () => {
    roomListeners.delete(fn);
  };
}

/** Referentially stable snapshot for React `useSyncExternalStore` without JSON re-parsing. */
export function roomProfileSnapshot(): RoomStoreSnapshot {
  return ensureRoomCache();
}

/** O(1) hot-path accessor for active room notch frequencies (zero localStorage/JSON work per packet). */
export function activeRoomNotchLines(): readonly number[] {
  return ensureRoomCache().humLinesHz;
}

export function loadRoomProfile(): RoomProfile | null {
  return ensureRoomCache().profile;
}

export function saveRoomProfile(profile: RoomProfile | null): void {
  try {
    if (!profile) localStorage.removeItem(ROOM_PROFILE_KEY);
    else localStorage.setItem(ROOM_PROFILE_KEY, JSON.stringify(profile));
  } catch {
    /* localStorage may be unavailable */
  }
  const active = profile !== null && readRoomActiveFromStorage();
  cachedSnap = {
    profile,
    active,
    humLinesHz: active && profile ? profile.humLinesHz : EMPTY_HUM,
  };
  cacheLoaded = true;
  emitRoomChange();
}

export function roomFilterActive(): boolean {
  return ensureRoomCache().active;
}

export function setRoomFilterActive(on: boolean): void {
  try {
    localStorage.setItem(ROOM_ACTIVE_KEY, on ? '1' : '0');
  } catch {
    /* localStorage may be unavailable */
  }
  const profile = ensureRoomCache().profile;
  const active = on && profile !== null;
  cachedSnap = {
    profile,
    active,
    humLinesHz: active && profile ? profile.humLinesHz : EMPTY_HUM,
  };
  cacheLoaded = true;
  emitRoomChange();
}

// ---- Stateful narrowband biquad notch cascade ---------------------------------------------------

interface BiquadState {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
  z1: number;
  z2: number;
  primed: boolean;
}

function makeNotch(rateHz: number, freqHz: number, q = 35): BiquadState {
  const w0 = (2 * Math.PI * freqHz) / rateHz;
  const cosW = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: 1 / a0,
    b1: (-2 * cosW) / a0,
    b2: 1 / a0,
    a1: (-2 * cosW) / a0,
    a2: (1 - alpha) / a0,
    z1: 0,
    z2: 0,
    primed: false,
  };
}

function stepBiquad(s: BiquadState, x: number): number {
  if (!Number.isFinite(x)) {
    s.primed = false;
    s.z1 = 0;
    s.z2 = 0;
    return x;
  }
  if (!s.primed) {
    // Prime state for steady DC input x so the first sample causes no step transient (b0+b1+b2 = 1+a1+a2).
    s.z1 = x * (1 - s.b0);
    s.z2 = x * (s.b2 - s.a2);
    s.primed = true;
  }
  const y = s.b0 * x + s.z1;
  s.z1 = s.b1 * x - s.a1 * y + s.z2;
  s.z2 = s.b2 * x - s.a2 * y;
  return y;
}

/**
 * Per-channel narrowband notch filter bank applying captured room EMI frequencies.
 * Leaves broadband physiological amplitudes and phase outside +-0.85 Hz untouched.
 */
export class RoomNotchBank {
  private key = '';
  private chans: BiquadState[][] = [];

  reset(): void {
    this.key = '';
    this.chans = [];
  }

  /** Filter interleaved multichannel samples into a new Float32Array. */
  process(samples: Float32Array, nChannels: number, rateHz: number, freqsHz: readonly number[]): Float32Array {
    if (nChannels <= 0 || freqsHz.length === 0) return samples;
    const nyq = rateHz * 0.47;
    const valid = freqsHz.filter((f) => Number.isFinite(f) && f >= 8 && f < nyq);
    if (valid.length === 0) return samples;
    const nextKey = `${nChannels}|${rateHz}|${valid.map((f) => f.toFixed(2)).join(',')}`;
    if (nextKey !== this.key) {
      this.key = nextKey;
      this.chans = Array.from({ length: nChannels }, () => valid.map((f) => makeNotch(rateHz, f, 35)));
    }
    const out = new Float32Array(samples.length);
    const nFrames = Math.floor(samples.length / nChannels);
    for (let i = 0; i < nFrames; i++) {
      for (let c = 0; c < nChannels; c++) {
        let v = samples[i * nChannels + c];
        const bank = this.chans[c];
        for (let k = 0; k < bank.length; k++) v = stepBiquad(bank[k], v);
        out[i * nChannels + c] = v;
      }
    }
    return out;
  }
}

// ---- Radix-2 Cooley-Tukey FFT (in-place, deterministic) -----------------------------------------

export function fftRadix2(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenR = Math.cos(ang);
    const wlenI = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let wR = 1;
      let wI = 0;
      for (let k = 0; k < half; k++) {
        const uR = re[i + k];
        const uI = im[i + k];
        const vR = re[i + k + half] * wR - im[i + k + half] * wI;
        const vI = re[i + k + half] * wI + im[i + k + half] * wR;
        re[i + k] = uR + vR;
        im[i + k] = uI + vI;
        re[i + k + half] = uR - vR;
        im[i + k + half] = uI - vI;
        const nextWR = wR * wlenR - wI * wlenI;
        wI = wR * wlenI + wI * wlenR;
        wR = nextWR;
      }
    }
  }
}

function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function medianOf(arr: readonly number[]): number {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

/** Score best pairwise ratio closeness among frequencies against target ratio (phi or 2), with surrogate chance. */
export function scoreHarmonicChain(
  peakHz: readonly number[],
  targetRatio: number,
  seed = 20261204,
): HarmonicChainResult {
  if (peakHz.length < 2) {
    return { score: null, chance: null, aboveChance: false, pairs: [] };
  }
  const lnTarget = Math.log(targetRatio);
  const sigma = 0.045; // ~4.5% ratio tolerance

  const evalSet = (fs: readonly number[]): { score: number; pairs: [number, number][] } => {
    const sorted = [...fs].sort((a, b) => a - b);
    const pairs: [number, number][] = [];
    const scores: number[] = [];
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const miss = Math.log(sorted[j] / sorted[i]) - lnTarget;
        const c = Math.exp(-0.5 * (miss / sigma) ** 2);
        if (c >= 0.5) pairs.push([sorted[i], sorted[j]]);
        scores.push(c);
      }
    }
    scores.sort((a, b) => b - a);
    const topK = Math.min(2, scores.length);
    const meanTop = topK > 0 ? scores.slice(0, topK).reduce((a, b) => a + b, 0) / topK : 0;
    return { score: meanTop, pairs };
  };

  const obs = evalSet(peakHz);
  const rand = seededRng(seed ^ Math.round(targetRatio * 1000));
  const loLog = Math.log(1.0);
  const hiLog = Math.log(46.0);
  const nSurr = 120;
  let surrSum = 0;
  let geCount = 0;
  for (let s = 0; s < nSurr; s++) {
    const fake: number[] = [];
    for (let k = 0; k < peakHz.length; k++) {
      fake.push(Math.exp(loLog + rand() * (hiLog - loLog)));
    }
    const r = evalSet(fake).score;
    surrSum += r;
    if (r >= obs.score) geCount++;
  }
  const chance = surrSum / nSurr;
  const p = geCount / nSurr;
  return {
    score: obs.score,
    chance,
    aboveChance: obs.score > chance && p < 0.05 && obs.pairs.length > 0,
    pairs: obs.pairs,
  };
}

// ---- Streaming Space & Field Analyzer -----------------------------------------------------------

export class SpaceAnalyzer {
  private readonly nfft = 1024;
  private readonly hop = 512;
  private rateHz = 256;
  private chanNames: string[] = ['TP9', 'AF7', 'AF8', 'TP10'];
  private rings: number[][] = [[], [], [], []];
  private totalSamples = 0;
  private sinceHop = 0;
  private welchFrames: Float64Array[] = [];
  private latest: SpaceSnapshot | null = null;
  private readonly hann: Float64Array;
  private readonly hannPower: number;
  private notch = new RoomNotchBank();
  private notchFreqs: number[] = [];

  constructor() {
    this.hann = new Float64Array(this.nfft);
    let p = 0;
    for (let i = 0; i < this.nfft; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (this.nfft - 1));
      this.hann[i] = w;
      p += w * w;
    }
    this.hannPower = p;
  }

  reset(): void {
    this.rings = this.chanNames.map(() => []);
    this.totalSamples = 0;
    this.sinceHop = 0;
    this.welchFrames = [];
    this.latest = null;
    this.notch.reset();
  }

  setNotchLines(freqsHz: readonly number[]): void {
    const key = freqsHz.map((f) => f.toFixed(2)).join(',');
    if (key === this.notchFreqs.map((f) => f.toFixed(2)).join(',')) return;
    this.notchFreqs = [...freqsHz];
    this.welchFrames = [];
    this.notch.reset();
  }

  push(samples: Float32Array, nChannels: number, rateHz: number, names?: readonly string[]): SpaceSnapshot | null {
    if (nChannels <= 0 || samples.length < nChannels) return this.latest;
    if (rateHz > 0 && Math.abs(rateHz - this.rateHz) > 1) {
      this.rateHz = rateHz;
      this.reset();
    }
    if (names && names.length === nChannels) {
      this.chanNames = [...names];
    }
    if (this.rings.length !== nChannels) {
      this.rings = Array.from({ length: nChannels }, (_, i) => this.rings[i] ?? []);
    }

    const src = this.notchFreqs.length > 0 ? this.notch.process(samples, nChannels, this.rateHz, this.notchFreqs) : samples;
    const nFrames = Math.floor(src.length / nChannels);
    const keepMax = this.nfft * 2;
    for (let i = 0; i < nFrames; i++) {
      for (let c = 0; c < nChannels; c++) {
        const v = src[i * nChannels + c];
        this.rings[c].push(Number.isFinite(v) ? v : 0);
      }
      this.totalSamples++;
      this.sinceHop++;
      if (this.rings[0].length >= this.nfft && this.sinceHop >= this.hop) {
        this.sinceHop = 0;
        this.computeWindow();
      }
    }
    for (let c = 0; c < nChannels; c++) {
      if (this.rings[c].length > keepMax) {
        this.rings[c].splice(0, this.rings[c].length - keepMax);
      }
    }
    return this.latest;
  }

  snapshot(): SpaceSnapshot | null {
    return this.latest;
  }

  private computeWindow(): void {
    const nCh = this.rings.length;
    const nBins = (this.nfft >> 1) + 1;
    const psd = new Float64Array(nBins);
    const re = new Float64Array(this.nfft);
    const im = new Float64Array(this.nfft);
    const scale = 2 / (this.rateHz * this.hannPower);

    const chanStats: { name: string; rmsUv: number }[] = [];
    const waves: { name: string; uv: number[] }[] = [];

    for (let c = 0; c < nCh; c++) {
      const buf = this.rings[c];
      const seg = buf.slice(buf.length - this.nfft);
      let mean = 0;
      for (let i = 0; i < this.nfft; i++) mean += seg[i];
      mean /= this.nfft;
      let sumSq = 0;
      for (let i = 0; i < this.nfft; i++) {
        const d = seg[i] - mean;
        sumSq += d * d;
        re[i] = d * this.hann[i];
        im[i] = 0;
      }
      const rmsUv = Math.sqrt(sumSq / this.nfft);
      const name = this.chanNames[c] ?? `CH${c + 1}`;
      chanStats.push({ name, rmsUv });

      // Last 2 s decimated by 4 -> 128 points
      const tailLen = Math.min(seg.length, Math.round(this.rateHz * 2));
      const tailStart = seg.length - tailLen;
      const trace: number[] = [];
      for (let i = tailStart; i < seg.length; i += 4) trace.push(seg[i] - mean);
      waves.push({ name, uv: trace });

      fftRadix2(re, im);
      for (let k = 0; k < nBins; k++) {
        psd[k] += ((re[k] * re[k] + im[k] * im[k]) * scale) / nCh;
      }
    }

    this.welchFrames.push(psd);
    if (this.welchFrames.length > 6) this.welchFrames.shift();

    const avgPsd = new Float64Array(nBins);
    for (const f of this.welchFrames) {
      for (let k = 0; k < nBins; k++) avgPsd[k] += f[k] / this.welchFrames.length;
    }

    const df = this.rateHz / this.nfft;
    const minBin = Math.max(1, Math.round(0.5 / df));
    const maxBin = Math.min(nBins - 1, Math.round(100 / df));
    const freqsHz: number[] = [];
    const psdDb: number[] = [];
    let totalPower = 0;
    let p50 = 0;
    let p60 = 0;

    for (let k = minBin; k <= maxBin; k++) {
      const f = k * df;
      const p = Math.max(1e-12, avgPsd[k]);
      freqsHz.push(f);
      psdDb.push(10 * Math.log10(p));
      if (f >= 1 && f <= 100) totalPower += p * df;
      if (Math.abs(f - 50) <= 1.0) p50 += p * df;
      if (Math.abs(f - 60) <= 1.0) p60 += p * df;
    }

    // Local median background (+-12 bins = +-3 Hz) to separate narrowband EMI spikes from smooth 1/f
    const localMedDb = psdDb.map((_, i) => {
      const lo = Math.max(0, i - 12);
      const hi = Math.min(psdDb.length - 1, i + 12);
      const win: number[] = [];
      for (let j = lo; j <= hi; j++) {
        if (Math.abs(j - i) > 2) win.push(psdDb[j]);
      }
      return medianOf(win);
    });

    // Detect narrowband EMI hum lines (15..98 Hz, local peak >= 8 dB above surrounding median)
    const humLines: HumLine[] = [];
    let smogExcessSum = 0;
    let smogBins = 0;
    for (let i = 2; i < freqsHz.length - 2; i++) {
      const f = freqsHz[i];
      if (f < 15 || f > 98) continue;
      const prom = psdDb[i] - localMedDb[i];
      if (prom > 0) {
        smogExcessSum += prom;
        smogBins++;
      }
      if (prom >= 8.0 && psdDb[i] >= psdDb[i - 1] && psdDb[i] >= psdDb[i + 1]) {
        // Parabolic peak interpolation
        const a = psdDb[i - 1];
        const b = psdDb[i];
        const c = psdDb[i + 1];
        const den = a - 2 * b + c;
        const off = den < -1e-6 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
        const exactHz = Number((f + off * df).toFixed(2));
        if (!humLines.some((h) => Math.abs(h.hz - exactHz) < 1.0)) {
          humLines.push({ hz: exactHz, prominenceDb: Number(prom.toFixed(1)) });
        }
      }
    }
    humLines.sort((a, b) => b.prominenceDb - a.prominenceDb);

    const has50 = humLines.some((h) => Math.abs(h.hz - 50) <= 1.2);
    const has60 = humLines.some((h) => Math.abs(h.hz - 60) <= 1.2);
    const mainsHz: 50 | 60 | null = has50 && has60 ? (p60 >= p50 ? 60 : 50) : has60 ? 60 : has50 ? 50 : null;
    const mainsRatio = totalPower > 0 ? Math.min(1, Math.max(p50, p60) / totalPower) : 0;

    // Fit 1/f log-log background across 1..40 Hz (excluding narrowband spikes > 4 dB above local median)
    let sx = 0, sy = 0, sxx = 0, sxy = 0, nFit = 0;
    for (let i = 0; i < freqsHz.length; i++) {
      const f = freqsHz[i];
      if (f < 1 || f > 40) continue;
      if (psdDb[i] - localMedDb[i] > 4.0) continue;
      const lx = Math.log10(f);
      const ly = psdDb[i] / 10; // log10(psd)
      sx += lx;
      sy += ly;
      sxx += lx * lx;
      sxy += lx * ly;
      nFit++;
    }
    let slope1f: number | null = null;
    let intercept = 0;
    if (nFit >= 10) {
      const denom = nFit * sxx - sx * sx;
      if (Math.abs(denom) > 1e-9) {
        const b = (nFit * sxy - sx * sy) / denom;
        intercept = (sy - b * sx) / nFit;
        slope1f = Number((-b).toFixed(2)); // P(f) ~ 1 / f^slope1f
      }
    }
    const bgDb = freqsHz.map((f, i) =>
      slope1f !== null ? 10 * (intercept - slope1f * Math.log10(Math.max(0.5, f))) : localMedDb[i],
    );

    // Confirm field / biological peaks in 0.75..46 Hz (excluding mains 50/60 Hz)
    const peaks: SpacePeak[] = [];
    for (let i = 2; i < freqsHz.length - 2; i++) {
      const f = freqsHz[i];
      if (f < PEAK_RANGE_HZ[0] || f > PEAK_RANGE_HZ[1]) continue;
      if (Math.abs(f - 50) < 1.5 || Math.abs(f - 60) < 1.5) continue;
      const above = psdDb[i] - Math.max(bgDb[i], localMedDb[i]);
      if (above >= 4.2 && psdDb[i] > psdDb[i - 1] && psdDb[i] >= psdDb[i + 1]) {
        const a = psdDb[i - 1], b = psdDb[i], c = psdDb[i + 1];
        const den = a - 2 * b + c;
        const off = den < -1e-6 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
        const hz = Number((f + off * df).toFixed(2));
        if (!peaks.some((p) => Math.abs(p.hz - hz) < 0.75)) {
          peaks.push({ hz, aboveBgDb: Number(above.toFixed(1)) });
        }
      }
    }
    peaks.sort((a, b) => b.aboveBgDb - a.aboveBgDb);
    const topPeakHz = peaks.slice(0, 8).map((p) => p.hz);

    const golden = scoreHarmonicChain(topPeakHz, PHI, 20261204);
    const octave = scoreHarmonicChain(topPeakHz, 2.0, 20261205);

    const matchLandmark = (family: LandmarkHit['family'], list: readonly number[]): LandmarkHit[] =>
      list.map((lm) => {
        let best: SpacePeak | null = null;
        for (const p of peaks) {
          if (Math.abs(p.hz - lm) <= LANDMARK_TOL_HZ && (!best || Math.abs(p.hz - lm) < Math.abs(best.hz - lm))) {
            best = p;
          }
        }
        return {
          family,
          landmarkHz: lm,
          peakHz: best ? best.hz : null,
          missHz: best ? Number((best.hz - lm).toFixed(2)) : null,
        };
      });

    const landmarks: LandmarkHit[] = [
      ...matchLandmark('schumann', SCHUMANN_HZ),
      ...matchLandmark('planck_phi', PLANCK_PHI_HZ),
      ...matchLandmark('schumann_phi', SCHUMANN_PHI_HZ),
    ];

    const meanRmsUv = chanStats.length ? chanStats.reduce((a, b) => a + b.rmsUv, 0) / chanStats.length : 0;
    const windowS = Math.min(10, Number(((this.nfft + (this.welchFrames.length - 1) * this.hop) / this.rateHz).toFixed(1)));

    this.latest = {
      windowS,
      rateHz: this.rateHz,
      channels: chanStats,
      meanRmsUv,
      waves,
      freqsHz,
      psdDb,
      bgDb,
      slope1f,
      mainsHz,
      mainsRatio,
      electroSmogDb: smogBins > 0 ? Number((smogExcessSum / smogBins).toFixed(2)) : 0,
      humLines: humLines.slice(0, 10),
      peaks: peaks.slice(0, 10),
      golden,
      octave,
      landmarks,
    };
  }
}

/** Aggregate narrowband EMI hum frequencies seen in at least half the frames of a 15s room capture. */
export function buildRoomProfile(snapshots: readonly SpaceSnapshot[], durationS = 15, nowIso = new Date().toISOString()): RoomProfile {
  if (snapshots.length === 0) {
    return { version: 1, capturedAt: nowIso, durationS, mainsHz: null, humLinesHz: [], rmsUv: 0 };
  }
  const bins = new Map<number, { sumHz: number; count: number; maxProm: number }>();
  let count50 = 0;
  let count60 = 0;
  let rmsSum = 0;

  for (const s of snapshots) {
    rmsSum += s.meanRmsUv;
    if (s.mainsHz === 50) count50++;
    else if (s.mainsHz === 60) count60++;
    for (const h of s.humLines) {
      // Group within 0.5 Hz buckets
      const key = Math.round(h.hz * 2) / 2;
      const prev = bins.get(key) ?? { sumHz: 0, count: 0, maxProm: 0 };
      prev.sumHz += h.hz;
      prev.count++;
      prev.maxProm = Math.max(prev.maxProm, h.prominenceDb);
      bins.set(key, prev);
    }
  }

  const minCount = Math.max(1, Math.ceil(snapshots.length * 0.4));
  const humLinesHz = [...bins.values()]
    .filter((b) => b.count >= minCount)
    .sort((a, b) => b.maxProm - a.maxProm)
    .slice(0, 8)
    .map((b) => Number((b.sumHz / b.count).toFixed(2)))
    .sort((a, b) => a - b);

  const mainsHz: 50 | 60 | null = count60 > 0 || count50 > 0 ? (count60 >= count50 ? 60 : 50) : null;
  if (mainsHz && !humLinesHz.some((f) => Math.abs(f - mainsHz) <= 1.0)) {
    humLinesHz.push(mainsHz);
    humLinesHz.sort((a, b) => a - b);
  }

  return {
    version: 1,
    capturedAt: nowIso,
    durationS,
    mainsHz,
    humLinesHz,
    rmsUv: Number((rmsSum / snapshots.length).toFixed(2)),
  };
}
