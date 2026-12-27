/**
 * Procedural soundscapes. No sample files: every soundscape is synthesised here from seeded noise,
 * filters and sine partials, in the worklet.
 *
 * Each soundscape has one input, `activity` a in 0..1 (0 = its calm rendering, 1 = its active
 * rendering), and moves between the two continuously: event rates, brightness, wave period and
 * partial balance all interpolate. The activity itself is already smoothed by the feedback core
 * with the declared `activityTauS`; nothing in here changes faster than the texture itself.
 *
 * The texture (where a raindrop falls, when a wave breaks) is a fixed seeded carrier, like the
 * original bed's noise: it is deterministic and carries no information. Its level and its calm or
 * active position move only with a measured value (or with the labelled preview).
 *
 * Design rules kept here:
 *  - Low and warm: most energy under about 1.5 kHz; no partial above about 1.6 kHz.
 *  - No periodic amplitude modulation at brainwave rates (0.5 to 100 Hz). Slow swells (ocean,
 *    wind gusts, drone drift) are aperiodic or below 0.2 Hz; events are Poisson, not a pulse train.
 *  - Exact frequency ratios in the tonal scapes (drone, bowl): nothing beats.
 *  - Bowl: sustained partials only, no strike transient.
 *  - Mono. The feedback core sends a little to the static room, the only left/right difference.
 *
 * Provisional design numbers (README "Soundscape parameters" lists them) live in SCAPE_PARAMS.
 */

import { Brown, DEFAULT_ROOT_HZ, OnePole, Partials, Pings, Pink, Rng, Svf, type Tuning, Wander, lerp } from './dsp.ts';
import { RECORDED_PARAMS, type Take, TakePlayer } from './recorded.ts';
import type { SoundscapeId } from './settings.ts';

export interface Soundscape {
  readonly id: SoundscapeId;
  /** Fraction of the output sent to the static room (0..1). */
  readonly send: number;
  /** Render one sample at activity `a` (0 calm .. 1 active). */
  run(a: number): number;
}

const FIXED: Tuning = { rootHz: DEFAULT_ROOT_HZ };

/** Control-rate interval, samples. */
const CR = 32;

/**
 * Provisional parameters (spec section 14 style): per soundscape, the calm and active values that
 * the rendering interpolates between, and the normalisation that puts every scape near the same
 * loudness (measured: README "Test results").
 */
export const SCAPE_PARAMS = {
  rain: { lpHz: [700, 2400], dropsPerS: [6, 40], dropHz: [400, 1000], norm: 1.467 },
  wind: { centreHz: [220, 620], q: [2.4, 1.1], gustS: [[3, 7], [1.5, 4]], norm: 2.16 },
  ocean: { periodS: [11, 7], cutoffHz: [[180, 700], [260, 1600]], norm: 1.89 },
  stream: { bandHz: [[240, 560], [320, 900]], q: [7, 5], norm: 1.285 },
  campfire: { cracklesPerS: [1.2, 9], rumbleHz: 180, norm: 4.32 },
  /** Night: soft peeps on the third, fourth and fifth harmonics of the tuning root (480, 640 and 800 Hz for a 160 Hz root). */
  crickets: { chirpsPerS: [0.25, 1.5], notes: [3, 4, 5], norm: 1.56 },
  forest: { rustleHz: 700, leafDropsPerS: [0.1, 0.9], gustS: [[2.5, 6], [1, 3]], norm: 4.05 },
  cavern: { dropsPerS: [0.25, 3], root: 1, decayS: [1.6, 0.6], norm: 0.95 },
  drone: { ratios: [0.5, 1, 1.5, 2, 3, 4], calm: [0.2, 1, 0.45, 0.25, 0.05, 0], active: [0.2, 1, 0.6, 0.45, 0.2, 0.1], norm: 0.187 },
  bowl: { ratios: [1, 3, 5, 8], calm: [1, 0.4, 0.1, 0.03], active: [1, 0.55, 0.2, 0.06], norm: 0.213 },
} as const;

/** Water drops fall on notes of the root's just major chord, so they are in tune with everything else. */
const DROP_RATIOS = [1, 5 / 4, 3 / 2, 2, 5 / 2, 3, 4];

class Rain implements Soundscape {
  readonly id = 'rain' as const;
  readonly send = 0.25;
  private rng: Rng;
  private pink = new Pink();
  private lp = new Svf();
  private hp = new OnePole();
  private drops: Pings;
  private nextDrop: number;
  private c = 0;
  private sr: number;
  constructor(sr: number, seed: number) {
    this.sr = sr;
    this.rng = new Rng(seed);
    this.drops = new Pings(10, sr);
    this.nextDrop = this.rng.interval(10, sr);
    this.hp.set(150, sr);
    this.lp.set(1000, 0.6, sr);
  }
  run(a: number): number {
    const P = SCAPE_PARAMS.rain;
    if (this.c++ % CR === 0) this.lp.set(lerp(P.lpHz[0], P.lpHz[1], a), 0.6, this.sr);
    const n = this.pink.run(this.rng.white());
    const bed = this.lp.run(n);
    const hiss = bed - this.hp.run(bed);
    if (--this.nextDrop <= 0) {
      const f = lerp(P.dropHz[0], P.dropHz[1], this.rng.next());
      this.drops.trigger(f, this.rng.range(0.02, 0.06) * lerp(0.6, 1, a), 0.006, this.rng.range(0.015, 0.04), 'exp', 1);
      this.nextDrop = this.rng.interval(lerp(P.dropsPerS[0], P.dropsPerS[1], a), this.sr);
    }
    return P.norm * (lerp(0.7, 1, a) * hiss + this.drops.run());
  }
}

class Wind implements Soundscape {
  readonly id = 'wind' as const;
  readonly send = 0.15;
  private rng: Rng;
  private pink = new Pink();
  private brown = new Brown();
  private bp = new Svf();
  private low = new OnePole();
  private gust: Wander;
  private tone: Wander;
  private c = 0;
  private sr: number;
  constructor(sr: number, seed: number) {
    this.sr = sr;
    this.rng = new Rng(seed);
    this.gust = new Wander(this.rng, 3, 7, sr);
    this.tone = new Wander(this.rng, 4, 9, sr);
    this.low.set(120, sr);
    this.bp.set(300, 2, sr);
  }
  run(a: number): number {
    const P = SCAPE_PARAMS.wind;
    if (this.c++ % CR === 0) {
      this.gust.setSpan(lerp(P.gustS[0][0], P.gustS[1][0], a), lerp(P.gustS[0][1], P.gustS[1][1], a));
      const g = this.gust.run(CR);
      const t = this.tone.run(CR);
      this.bp.set(lerp(P.centreHz[0], P.centreHz[1], a) * (0.7 + 0.5 * t + 0.3 * g), lerp(P.q[0], P.q[1], a), this.sr);
    }
    const w = this.rng.white();
    this.bp.run(this.pink.run(w));
    const g = this.gust.value;
    const gustLevel = 0.35 + lerp(0.25, 0.8, a) * g * g;
    return P.norm * (gustLevel * this.bp.bp + 0.5 * this.low.run(this.brown.run(w)));
  }
}

class Ocean implements Soundscape {
  readonly id = 'ocean' as const;
  readonly send = 0.2;
  private rng: Rng;
  private brown = new Brown();
  private pink = new Pink();
  private lp = new Svf();
  private foamHp = new OnePole();
  private u = 0;
  private du = 0;
  private amp = 1;
  private c = 0;
  private sr: number;
  private env = 0;
  constructor(sr: number, seed: number) {
    this.sr = sr;
    this.rng = new Rng(seed);
    this.foamHp.set(900, sr);
    this.lp.set(300, 0.7, sr);
    this.newWave(0.5);
    this.u = this.rng.next();
  }
  private newWave(a: number): void {
    const P = SCAPE_PARAMS.ocean;
    const period = lerp(P.periodS[0], P.periodS[1], a) * this.rng.range(0.8, 1.25);
    this.du = 1 / (period * this.sr);
    this.amp = this.rng.range(0.65, 1);
  }
  run(a: number): number {
    const P = SCAPE_PARAMS.ocean;
    this.u += this.du;
    if (this.u >= 1) {
      this.u -= 1;
      this.newWave(a);
    }
    if (this.c++ % CR === 0) {
      // Asymmetric swell: rises over 60% of the wave, falls over 40%. Below 0.15 Hz: not a brainwave rate.
      const u = this.u;
      const s = u < 0.6 ? 0.5 - 0.5 * Math.cos((Math.PI * u) / 0.6) : 0.5 + 0.5 * Math.cos((Math.PI * (u - 0.6)) / 0.4);
      this.env = this.amp * s;
      const lo = lerp(P.cutoffHz[0][0], P.cutoffHz[1][0], a);
      const hi = lerp(P.cutoffHz[0][1], P.cutoffHz[1][1], a);
      this.lp.set(lo + (hi - lo) * this.env, 0.7, this.sr);
    }
    const w = this.rng.white();
    const body = this.lp.run(this.brown.run(w) + 0.5 * this.pink.run(w));
    const e = this.env;
    const p = this.pink.b0 + this.pink.b1;
    const foam = (p - this.foamHp.run(p)) * e * e * e * lerp(0.1, 0.35, a);
    return P.norm * ((0.25 + 0.75 * e) * body + foam);
  }
}

class Stream implements Soundscape {
  readonly id = 'stream' as const;
  readonly send = 0.15;
  private rng: Rng;
  private pink = new Pink();
  private base = new Svf();
  private bands: Svf[] = [];
  private centres: Wander[] = [];
  private levels: Wander[] = [];
  private c = 0;
  private sr: number;
  constructor(sr: number, seed: number) {
    this.sr = sr;
    this.rng = new Rng(seed);
    for (let j = 0; j < 3; j++) {
      this.bands.push(new Svf());
      // Babble: the centre frequencies wander quickly and aperiodically (random FM, not AM).
      this.centres.push(new Wander(this.rng, 0.04, 0.12, sr));
      // Levels move slowly (>= 0.4 s segments): no fast amplitude modulation.
      this.levels.push(new Wander(this.rng, 0.4, 1.4, sr));
    }
    this.base.set(500, 0.5, sr);
  }
  run(a: number): number {
    const P = SCAPE_PARAMS.stream;
    if (this.c++ % CR === 0) {
      for (let j = 0; j < 3; j++) {
        const lo = lerp(P.bandHz[0][0], P.bandHz[1][0], a);
        const hi = lerp(P.bandHz[0][1], P.bandHz[1][1], a);
        this.bands[j].set(lo + (hi - lo) * this.centres[j].run(CR), lerp(P.q[0], P.q[1], a), this.sr);
        this.levels[j].run(CR);
      }
      this.base.set(lerp(400, 900, a), 0.5, this.sr);
    }
    const w = this.rng.white();
    let out = 0.35 * this.base.run(this.pink.run(w));
    for (let j = 0; j < 3; j++) {
      this.bands[j].run(w);
      out += this.bands[j].bp * (0.6 + 0.4 * this.levels[j].value) * lerp(0.6, 1, a) * 0.22;
    }
    return P.norm * out;
  }
}

class Campfire implements Soundscape {
  readonly id = 'campfire' as const;
  readonly send = 0.1;
  private rng: Rng;
  private brown = new Brown();
  private pink = new Pink();
  private rumble = new OnePole();
  private crackleBp = new Svf();
  private hiss = new Svf();
  private grainLeft = 0;
  private grainLen = 1;
  private grainAmp = 0;
  private nextCrackle: number;
  private flicker: Wander;
  private c = 0;
  private sr: number;
  constructor(sr: number, seed: number) {
    this.sr = sr;
    this.rng = new Rng(seed);
    this.rumble.set(SCAPE_PARAMS.campfire.rumbleHz, sr);
    this.crackleBp.set(1200, 1.2, sr);
    this.hiss.set(700, 0.7, sr);
    this.flicker = new Wander(this.rng, 0.6, 2.5, sr);
    this.nextCrackle = this.rng.interval(2, sr);
  }
  run(a: number): number {
    const P = SCAPE_PARAMS.campfire;
    if (this.c++ % CR === 0) this.flicker.run(CR);
    const w = this.rng.white();
    const rumble = this.rumble.run(this.brown.run(w)) * (0.7 + 0.3 * this.flicker.value) * 0.2;
    const hiss = this.hiss.run(this.pink.run(w)) * lerp(0.15, 0.3, a);
    if (--this.nextCrackle <= 0) {
      // A soft crackle: a short noise grain (8 to 25 ms, raised-cosine window) through a bandpass.
      this.grainLen = Math.round(this.rng.range(0.008, 0.025) * this.sr);
      this.grainLeft = this.grainLen;
      this.grainAmp = this.rng.range(0.25, 1) * lerp(0.6, 1, a);
      this.crackleBp.set(this.rng.range(800, 1800), 1.4, this.sr);
      this.nextCrackle = this.rng.interval(lerp(P.cracklesPerS[0], P.cracklesPerS[1], a), this.sr);
    }
    let crackle = 0;
    if (this.grainLeft > 0) {
      const u = 1 - this.grainLeft / this.grainLen;
      crackle = w * this.grainAmp * (0.5 - 0.5 * Math.cos(2 * Math.PI * u));
      this.grainLeft--;
    }
    this.crackleBp.run(crackle);
    return P.norm * (rumble + hiss + this.crackleBp.bp * 0.5);
  }
}

class Crickets implements Soundscape {
  readonly id = 'crickets' as const;
  readonly send = 0.3;
  private rng: Rng;
  private brown = new Brown();
  private bed = new OnePole();
  private chirps: Pings;
  private next: number[];
  private soft = new OnePole();
  private sr: number;
  private tuning: Tuning;
  constructor(sr: number, seed: number, tuning: Tuning) {
    this.sr = sr;
    this.tuning = tuning;
    this.rng = new Rng(seed);
    this.chirps = new Pings(6, sr);
    this.bed.set(300, sr);
    this.soft.set(2000, sr);
    this.next = SCAPE_PARAMS.crickets.notes.map(() => this.rng.interval(0.6, sr));
  }
  run(a: number): number {
    const P = SCAPE_PARAMS.crickets;
    for (let j = 0; j < this.next.length; j++) {
      if (--this.next[j] <= 0) {
        // One smooth chirp: a raised-cosine window 110 to 200 ms long, no inner pulse train.
        // A still note of the root's own harmonic series: in tune with everything else, never bent.
        const f = P.notes[j] * this.tuning.rootHz;
        this.chirps.trigger(f, this.rng.range(0.12, 0.25) * lerp(0.6, 1, a), 0.15, this.rng.range(0.5, 0.9), 'hann', 1, 0.08);
        this.next[j] = this.rng.interval(lerp(P.chirpsPerS[0], P.chirpsPerS[1], a), this.sr);
      }
    }
    const w = this.rng.white();
    const bed = this.bed.run(this.brown.run(w)) * 0.1;
    return P.norm * (bed + this.soft.run(this.chirps.run()));
  }
}

class Forest implements Soundscape {
  readonly id = 'forest' as const;
  readonly send = 0.3;
  private rng: Rng;
  private pink = new Pink();
  private brown = new Brown();
  private rustle = new Svf();
  private air = new OnePole();
  private distant = new OnePole();
  private gust: Wander;
  private leaves: Pings;
  private nextLeaf: number;
  private c = 0;
  private sr: number;
  constructor(sr: number, seed: number) {
    this.sr = sr;
    this.rng = new Rng(seed);
    this.rustle.set(SCAPE_PARAMS.forest.rustleHz, 0.8, sr);
    this.air.set(180, sr);
    this.distant.set(2500, sr);
    this.gust = new Wander(this.rng, 2.5, 6, sr);
    this.leaves = new Pings(4, sr);
    this.nextLeaf = this.rng.interval(0.3, sr);
  }
  run(a: number): number {
    const P = SCAPE_PARAMS.forest;
    if (this.c++ % CR === 0) {
      this.gust.setSpan(lerp(P.gustS[0][0], P.gustS[1][0], a), lerp(P.gustS[0][1], P.gustS[1][1], a));
      this.gust.run(CR);
    }
    const w = this.rng.white();
    this.rustle.run(this.pink.run(w));
    const g = this.gust.value;
    const rustle = this.rustle.bp * (lerp(0.12, 0.35, a) + lerp(0.35, 0.8, a) * g * g);
    const air = this.air.run(this.brown.run(w)) * 0.15;
    if (--this.nextLeaf <= 0) {
      this.leaves.trigger(this.rng.range(450, 900), this.rng.range(0.04, 0.1), 0.012, this.rng.range(0.03, 0.07), 'exp');
      this.nextLeaf = this.rng.interval(lerp(P.leafDropsPerS[0], P.leafDropsPerS[1], a), this.sr);
    }
    return P.norm * this.distant.run(rustle + air + this.leaves.run());
  }
}

/** Water drops in a cave. Also used, at another register, as the body-feedback drops layer. */
export class DropVoice {
  private rng: Rng;
  private pings: Pings;
  private next: number;
  private sr: number;
  private tuning: Tuning;
  private root: number;
  private decay: readonly [number, number];
  /** Real drops, when they have been read: the same moments, notes and levels, voiced by a recording. */
  takes: readonly Take[] | null = null;
  private water: TakePlayer;
  private nth = 0;
  /** `root`: the drops' lowest note as a multiple of the tuning root. */
  constructor(sr: number, seed: number, root: number, decay: readonly [number, number], tuning: Tuning = FIXED) {
    this.sr = sr;
    this.root = root;
    this.tuning = tuning;
    this.decay = decay;
    this.rng = new Rng(seed);
    this.pings = new Pings(10, sr);
    this.water = new TakePlayer(sr, 10);
    this.next = this.rng.interval(0.5, sr);
  }
  /** One sample. `ratePerS` drops per second, `a` 0..1 shortens decay and brightens slightly. */
  run(ratePerS: number, a: number): number {
    if (--this.next <= 0) {
      if (ratePerS > 0) {
        const r = DROP_RATIOS[Math.floor(this.rng.next() * DROP_RATIOS.length)];
        const f = this.tuning.rootHz * this.root * r;
        const roll = f > 700 ? Math.pow(700 / f, 0.5) : 1;
        const amp = this.rng.range(0.12, 0.27) * roll;
        const ring = lerp(this.decay[0], this.decay[1], a) * this.rng.range(0.7, 1.2);
        if (this.takes) {
          const P = RECORDED_PARAMS.drop;
          const take = this.takes[this.nth++ % this.takes.length];
          let hz = f;
          while (hz < P.minRate * take.hz) hz *= 2;
          this.water.trigger(take, hz, amp, P.attackS, 0, P.lengthS);
        } else this.pings.trigger(f, amp, 0.12, ring, 'exp', 1, 0.06);
      }
      this.next = this.rng.interval(Math.max(0.02, ratePerS), this.sr);
    }
    return this.pings.run() + this.water.run();
  }
}

class Cavern implements Soundscape {
  readonly id = 'cavern' as const;
  readonly send = 0.6;
  private rng: Rng;
  private brown = new Brown();
  private air = new OnePole();
  private drops: DropVoice;
  constructor(sr: number, seed: number, tuning: Tuning) {
    this.rng = new Rng(seed);
    this.air.set(140, sr);
    const P = SCAPE_PARAMS.cavern;
    this.drops = new DropVoice(sr, seed ^ 0x51ed, P.root, P.decayS, tuning);
  }
  run(a: number): number {
    const P = SCAPE_PARAMS.cavern;
    const air = this.air.run(this.brown.run(this.rng.white())) * 0.08;
    return P.norm * (air + this.drops.run(lerp(P.dropsPerS[0], P.dropsPerS[1], a), a));
  }
}

/** Shared by drone and bowl: exact-ratio partials, calm and active balances, slow aperiodic drift. */
class Tonal implements Soundscape {
  readonly send: number;
  private partials: Partials;
  private drift: Wander[] = [];
  private rng: Rng;
  private c = 0;
  private breath = new Svf();
  private pink = new Pink();
  readonly id: 'drone' | 'bowl';
  private tuning: Tuning;
  private sr: number;
  constructor(id: 'drone' | 'bowl', sr: number, seed: number, tuning: Tuning) {
    this.id = id;
    this.tuning = tuning;
    this.sr = sr;
    const P = SCAPE_PARAMS[id];
    this.send = id === 'bowl' ? 0.35 : 0.2;
    this.rng = new Rng(seed);
    this.partials = new Partials(
      P.ratios.map((r) => tuning.rootHz * r),
      sr,
      0.08,
    );
    // Timbre drift: each partial's level wanders +-20% over 4 to 12 s segments (below 0.25 Hz).
    for (let j = 0; j < P.ratios.length; j++) this.drift.push(new Wander(this.rng, id === 'bowl' ? 5 : 4, id === 'bowl' ? 12 : 9, sr));
    this.breath.set(300, 0.7, sr);
  }
  run(a: number): number {
    const P = SCAPE_PARAMS[this.id];
    if (this.c++ % CR === 0) {
      for (let j = 0; j < P.ratios.length; j++) {
        const f = this.tuning.rootHz * P.ratios[j];
        this.partials.setFreq(j, f, this.sr);
        const roll = f > 700 ? Math.pow(700 / f, 1) : 1;
        this.partials.amps[j] = lerp(P.calm[j], P.active[j], a) * roll * (0.8 + 0.4 * this.drift[j].run(CR));
      }
    }
    let out = this.partials.run();
    if (this.id === 'drone') out += 0.6 * a * this.breath.run(this.pink.run(this.rng.white()));
    return P.norm * out;
  }
}

class Silence implements Soundscape {
  readonly id = 'silence' as const;
  readonly send = 0;
  run(): number {
    return 0;
  }
}

/** Seed offsets so each soundscape (and the preview and wake instances) has its own stream. */
const SCAPE_SEED: Record<SoundscapeId, number> = {
  rain: 101, wind: 202, ocean: 303, stream: 404, campfire: 505, crickets: 606, forest: 707, cavern: 808, drone: 909, bowl: 1010, silence: 0,
};

/**
 * Every soundscape is heard warm (sound rules 2 to 4): the rumble under `lowCutHz` is eased out
 * (12 dB per octave), and the hiss above `highCutHz` is taken away (18 dB per octave), as if the rain
 * or the sea were heard from a sheltered place. Level made up by `gain`.
 */
export const SCAPE_WARMTH = { lowCutHz: 150, highCutHz: 1500, q: 0.6, gain: 1.25 } as const;

class Warmed implements Soundscape {
  readonly id: SoundscapeId;
  readonly send: number;
  private inner: Soundscape;
  private lo = new OnePole();
  private lo2 = new OnePole();
  private lp = new Svf();
  private top = new OnePole();
  constructor(inner: Soundscape, sr: number) {
    this.inner = inner;
    this.id = inner.id;
    // Twice the room of the dry scene (up to 0.4): the scenes are mono, and the room is what gives them width.
    this.send = Math.max(inner.send, Math.min(0.4, inner.send * 2));
    this.lo.set(SCAPE_WARMTH.lowCutHz, sr);
    this.lo2.set(SCAPE_WARMTH.lowCutHz, sr);
    this.lp.set(SCAPE_WARMTH.highCutHz, SCAPE_WARMTH.q, sr);
    this.top.set(SCAPE_WARMTH.highCutHz * 1.5, sr);
  }
  run(a: number): number {
    const x = this.inner.run(a);
    const h = x - this.lo.run(x);
    this.lp.run(h - this.lo2.run(h));
    return SCAPE_WARMTH.gain * this.top.run(this.lp.lp);
  }
}

/** Create a soundscape renderer. Same id, sample rate and seed: same samples. */
export function createSoundscape(id: SoundscapeId, sr: number, seed: number, tuning: Tuning = FIXED): Soundscape {
  const raw = rawSoundscape(id, sr, seed, tuning);
  return raw.id === 'silence' ? raw : new Warmed(raw, sr);
}

function rawSoundscape(id: SoundscapeId, sr: number, seed: number, tuning: Tuning): Soundscape {
  const s = (seed * 2654435761 + SCAPE_SEED[id]) >>> 0;
  switch (id) {
    case 'rain':
      return new Rain(sr, s);
    case 'wind':
      return new Wind(sr, s);
    case 'ocean':
      return new Ocean(sr, s);
    case 'stream':
      return new Stream(sr, s);
    case 'campfire':
      return new Campfire(sr, s);
    case 'crickets':
      return new Crickets(sr, s, tuning);
    case 'forest':
      return new Forest(sr, s);
    case 'cavern':
      return new Cavern(sr, s, tuning);
    case 'drone':
    case 'bowl':
      return new Tonal(id, sr, s, tuning);
    default:
      return new Silence();
  }
}

