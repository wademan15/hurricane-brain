/**
 * Real recordings for the sounds the app times itself: the heartbeat note, the body drops, the reward phrases,
 * the recovery settle, the breath guide's air and the breath chord (in the worklet), and the session cues and the
 * coupling chord (on the side bus). The core decides when, how loud and at what pitch, exactly as it
 * did for its computed voices; only the voice is a recording. The main thread cuts and levels the recordings
 * once (`cutTake`), so the same file always gives the same take. Until they arrive, or if a file cannot be
 * read, the core keeps its computed voice: a measured beat is never left without its sound.
 */

import type { AudioSettings } from './settings.ts';

export type RecordedVoice = 'heartNote' | 'heartPulse' | 'drop' | 'harp' | 'strings' | 'bowl' | 'air' | 'stringsHeld' | 'clarinet' | 'recorder';

/** One recorded note, mono, levelled so its loudest stretch is as loud as a sine of amplitude 1. */
export interface Take {
  data: Float32Array;
  sr: number;
  /** The note it sounds, Hz. */
  hz: number;
}

export type Recorded = Partial<Record<RecordedVoice, Take[]>>;

interface Cut {
  file: string;
  hz: number;
  /** Where the note starts in the file, and how much of it is used, seconds. */
  fromS: number;
  lengthS: number;
  /** Held sounds: the end is folded into the start over this long, so the cut loops without a seam, seconds. */
  loopS?: number;
}

const DROP_AT = [2.1, 4.64, 10.585, 15.69, 18.22, 26.735, 31.805, 38.595] as const;

/** Provisional (rule 9; mirrored in spec section 14): the cuts, their measured pitch, and how each is shaped. */
export const RECORDED_PARAMS = {
  /** Loudness is measured over the loudest stretch of this length, seconds. */
  levelWindowS: { heartNote: 0.1, heartPulse: 0.1, drop: 0.05, harp: 0.2, strings: 1, bowl: 1, air: 4, stringsHeld: 2, clarinet: 1, recorder: 1 } satisfies Record<RecordedVoice, number>,
  /** Each cut keeps this band, Hz (two gentle poles a side, 0 = open): no wooden knock on a heartbeat, no rumble under the bowl. */
  bandHz: { heartNote: [0, 900], heartPulse: [0, 350], drop: [300, 2500], harp: [0, 2000], strings: [0, 2000], bowl: [180, 2000], air: [70, 0], stringsHeld: [0, 1200], clarinet: [0, 2000], recorder: [0, 2500] } satisfies Record<RecordedVoice, readonly [number, number]>,
  /** Attack and release of each cut's own edges, seconds: a cut never clicks. */
  edgeS: 0.01,
  /** Heartbeat: a marimba note, about 10 dB under the session's music (it is what a Heart session is for), that keeps its own ring for at most this long, and this share of the beat. */
  heart: { noteLevel: 0.11, attackS: 0.05, maxS: 0.6, ibiFraction: 0.6 },
  /** Drops: real water. Notes are lifted by octaves until the recording is slowed no further than this. */
  drop: { attackS: 0.03, lengthS: 0.55, minRate: 0.4 },
  harp: { attackS: 0.06, ringS: 3, releaseS: 1.5 },
  /** Breath guide: the wind stands in for the computed air, before the same breath filters, at this level. */
  airLevel: 0.22,
  /** Held sounds are evened out over this long, seconds: the player's own swells must not read as a change in the breath. */
  evenS: 0.4,
  /** Settle: the upper note hands over to the lower this long after it starts, seconds. */
  settle: { handS: 1.4, riseS: 1, holdS: 0.4, releaseS: 2.4 },
} as const;

const M = 'music/';
export const RECORDED_CUTS: Record<RecordedVoice, readonly Cut[]> = {
  heartNote: [{ file: `${M}marimba/4.ogg`, hz: 349.2, fromS: 0, lengthS: 1.4 }, { file: `${M}marimba/5.ogg`, hz: 524.6, fromS: 0, lengthS: 1.4 }],
  heartPulse: [{ file: `${M}marimba/0.ogg`, hz: 87.2, fromS: 0, lengthS: 1.4 }],
  drop: DROP_AT.map((fromS) => ({ file: 'nature/droplets.ogg', hz: 1116, fromS, lengthS: 0.6 })),
  harp: [[9, 233], [11, 293.8], [13, 369.2], [15, 466], [17, 585.9]].map(([i, hz]) => ({ file: `${M}harp-folk/${i}.ogg`, hz, fromS: 0, lengthS: 5.4 })),
  strings: [[5, 219.8], [7, 293], [9, 440.3]].map(([i, hz]) => ({ file: `${M}strings/${i}.ogg`, hz, fromS: 0.3, lengthS: 9.6 })),
  // The steadiest air in the library (it varies by under 1 dB), so only the breath curve moves it.
  air: [{ file: 'nature/wind-in-trees.ogg', hz: 1, fromS: 2, lengthS: 21, loopS: 1 }],
  stringsHeld: [[3, 147.1], [5, 219.8], [7, 293], [9, 440.3]].map(([i, hz]) => ({ file: `${M}strings/${i}.ogg`, hz, fromS: 0.8, lengthS: 9.1, loopS: 2 })),
  clarinet: [[2, 233.5], [3, 294.7], [4, 349.2]].map(([i, hz]) => ({ file: `${M}clarinet/${i}.ogg`, hz, fromS: 0.4, lengthS: 9.5 })),
  recorder: [[0, 261.6], [2, 329.6], [4, 415.3]].map(([i, hz]) => ({ file: `${M}recorder/${i}.ogg`, hz, fromS: 0.3, lengthS: 9.5 })),
  bowl: [{ file: 'chime/singing-bowl.ogg', hz: 225.4, fromS: 0, lengthS: 15.5 }],
};

/** Cut one note out of a decoded recording, to mono, levelled and with soft edges. */
export function cutTake(channels: readonly Float32Array[], sr: number, cut: Cut, windowS: number, band: readonly [number, number] = [0, 0]): Take {
  const from = Math.round(cut.fromS * sr);
  const n = Math.max(0, Math.min(Math.round(cut.lengthS * sr), (channels[0]?.length ?? 0) - from));
  let data = new Float32Array(n);
  for (const c of channels) for (let i = 0; i < n; i++) data[i] += c[from + i] / channels.length;
  for (let pole = 0; pole < 2; pole++) {
    for (const [hz, high] of [[band[0], true], [band[1], false]] as const) {
      if (hz <= 0) continue;
      const k = 1 - Math.exp((-2 * Math.PI * hz) / sr);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        lp += k * (data[i] - lp);
        data[i] = high ? data[i] - lp : lp;
      }
    }
  }
  const w = Math.min(n, Math.round(windowS * sr));
  let sum = 0;
  let best = 0;
  for (let i = 0; i < n; i++) {
    sum += data[i] * data[i] - (i >= w ? data[i - w] * data[i - w] : 0);
    if (i >= w - 1 && sum > best) best = sum;
  }
  const g = best > 0 ? Math.SQRT1_2 / Math.sqrt(best / w) : 0;
  if (cut.loopS) {
    // Even out the slow swells: every stretch is brought to the same loudness.
    const h = Math.max(1, Math.round((RECORDED_PARAMS.evenS * sr) / 2));
    const sq = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) sq[i + 1] = sq[i] + data[i] * data[i];
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - h);
      const b = Math.min(n, i + h);
      const loud = Math.sqrt((sq[b] - sq[a]) / (b - a));
      data[i] *= loud > 0 ? Math.SQRT1_2 / loud : 0;
    }
    const x = Math.min(Math.floor(n / 2), Math.round(cut.loopS * sr));
    for (let i = 0; i < x; i++) {
      const u = (Math.PI / 2) * (i / x);
      data[i] = data[i] * Math.sin(u) + data[n - x + i] * Math.cos(u);
    }
    data = data.slice(0, n - x);
    return { data, sr, hz: cut.hz };
  }
  const e = Math.max(1, Math.round(RECORDED_PARAMS.edgeS * sr));
  for (let i = 0; i < n; i++) data[i] *= g * Math.min(1, i / e, (n - 1 - i) / e);
  return { data, sr, hz: cut.hz };
}

/** The recordings a session's own choices can call on. */
export function voicesFor(s: AudioSettings): RecordedVoice[] {
  const f = s.feedback;
  const out: RecordedVoice[] = [];
  // A session with its feedback layers off (sleep) needs none of theirs.
  const on = f.mix.feedback > 0;
  const any = f.mode === 'combined' || f.mode === 'program';
  if (on && (any || f.mode === 'heart')) out.push(f.heartSound === 'pulse' ? 'heartPulse' : 'heartNote');
  if (on && (any || f.mode === 'body')) out.push('drop');
  if (on && (any || f.mode === 'breath')) out.push('stringsHeld');
  if (s.breathGuide.voice !== 'tone' && (s.breathGuide.enabled || any || f.mode === 'breath')) out.push('air');
  if (f.rewardSound === 'harp') out.push('harp');
  if (f.rewardSound === 'bowl') out.push('bowl');
  if (f.rewardSound === 'swell' || f.recoverySound === 'settle') out.push('strings');
  return out;
}

/** Read and cut the recordings of these voices. A voice with a file that cannot be read is left out whole. */
export async function loadRecorded(voices: readonly RecordedVoice[], load: (file: string) => Promise<AudioBuffer | null>): Promise<Recorded> {
  // Several cuts can share one recording: it is read once, and let go when the cuts are made.
  const files = new Map<string, Promise<AudioBuffer | null>>();
  const read = (f: string) => files.get(f) ?? files.set(f, load(f)).get(f)!;
  const out: Recorded = {};
  await Promise.all(
    voices.map(async (v) => {
      const takes = await Promise.all(
        RECORDED_CUTS[v].map(async (c) => {
          const b = await read(c.file);
          return b && cutTake(Array.from({ length: b.numberOfChannels }, (_, k) => b.getChannelData(k)), b.sampleRate, c, RECORDED_PARAMS.levelWindowS[v], RECORDED_PARAMS.bandHz[v]);
        }),
      );
      if (takes.every((t) => t !== null)) out[v] = takes as Take[];
    }),
  );
  return out;
}

/** Load recordings for a sound outside the worklet, decoded by its own context. */
export function fetchRecorded(ctx: BaseAudioContext, voices: readonly RecordedVoice[]): Promise<Recorded> {
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  return loadRecorded(voices, async (f) => {
    try {
      return await ctx.decodeAudioData(await (await fetch(`${base}sounds/${f}`)).arrayBuffer());
    } catch {
      return null;
    }
  });
}

/** Reads a looped take one sample at a time, at any pitch. */
export class LoopReader {
  private pos = 0;
  run(take: Take, step: number): number {
    const d = take.data;
    const i = Math.floor(this.pos);
    const f = this.pos - i;
    const y = d[i] * (1 - f) + d[i + 1 < d.length ? i + 1 : 0] * f;
    this.pos = (this.pos + step) % d.length;
    return y;
  }
}

/** The take nearest a pitch, so a recording is bent as little as possible. */
export function nearestTake(takes: readonly Take[], hz: number): Take {
  return takes.reduce((a, b) => (Math.abs(Math.log(b.hz / hz)) < Math.abs(Math.log(a.hz / hz)) ? b : a));
}

interface Playing {
  take: Take;
  pos: number;
  step: number;
  amp: number;
  t: number;
  rise: number;
  hold: number;
  release: number;
}

/** Plays recorded notes one sample at a time. Raised-cosine rise and release, exact 0 at both ends. */
export class TakePlayer {
  private live: Playing[] = [];
  private readonly sr: number;
  private readonly max: number;
  constructor(sr: number, max: number) {
    this.sr = sr;
    this.max = max;
  }
  get active(): number {
    return this.live.length;
  }
  trigger(take: Take, hz: number, amp: number, riseS: number, holdS: number, releaseS: number): boolean {
    if (this.live.length >= this.max) return false;
    const step = ((hz / take.hz) * take.sr) / this.sr;
    // The release always finishes inside the recording.
    const total = Math.min((riseS + holdS + releaseS) * this.sr, (take.data.length - 2) / step);
    const rise = Math.max(1, Math.min(riseS * this.sr, total * 0.4));
    const release = Math.max(1, Math.min(releaseS * this.sr, total - rise));
    this.live.push({ take, pos: 0, step, amp, t: 0, rise, hold: total - rise - release, release });
    return true;
  }
  run(): number {
    let y = 0;
    for (let k = this.live.length - 1; k >= 0; k--) {
      const p = this.live[k];
      const u = p.t < p.rise ? p.t / p.rise : 1 - (p.t - p.rise - p.hold) / p.release;
      const i = Math.floor(p.pos);
      if (u <= 0 && p.t > 0) {
        this.live.splice(k, 1);
        continue;
      }
      const d = p.take.data;
      const f = p.pos - i;
      const x = (d[i] ?? 0) * (1 - f) + (d[i + 1] ?? 0) * f;
      y += x * p.amp * (u >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * u));
      p.t++;
      p.pos += p.step;
    }
    return y;
  }
}
