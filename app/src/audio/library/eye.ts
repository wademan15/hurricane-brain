/**
 * Eye of the storm: an optional spatial scene. The listener sits in the eye of a hurricane.
 *
 * Everything heard is a real recording. With no cascade measured the storm wall (thunderstorm and
 * wind) is close and loud and the rain is plain rain. As the golden ratio or octave cascade locks,
 * the wall drops away and darkens, the rainbands move out to a wide circle, and each band's rain is
 * heard through a resonator tuned to the measured alpha note, so the rain itself sings a chord:
 * golden ratio steps for the golden cascade, whole-number harmony for the octave cascade.
 *
 * Nothing here moves on its own. The eye opens only as far as the measured lock; the bands circle
 * only while an alpha rhythm is measured, at a pace set by its frequency; the sea floor follows
 * delta and the birds overhead follow a confirmed gamma rhythm. With no measurement the scene is silent.
 */
import { EYE_PARAMS as E, LIBRARY_PARAMS as L } from './catalog.ts';
import type { LibraryStates } from './player.ts';

const PHI = (1 + Math.sqrt(5)) / 2;
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const lerp = (ab: readonly number[], t: number): number => ab[0] + (ab[1] - ab[0]) * t;
const db = (x: number): number => Math.pow(10, x / 20);
/** Glide between two frequencies on a pitch (log) scale. */
const lerpHz = (ab: readonly number[], t: number): number => ab[0] * Math.pow(ab[1] / ab[0], t);

/** What the scene reads from the measured states, each 0..1. */
export interface EyeInput {
  /** How far the cascade has locked (golden ratio, octave, or both; a held alpha rhythm counts in part). */
  lock: number;
  /** A strong beta rhythm: the wind shear that closes the eye. */
  shear: number;
  /** 0 = the lock is golden ratio, 1 = it is octave. Sets the tuning of the singing rain. */
  octave: number;
  /** Delta rhythm: the sea floor. */
  floor: number;
  /** Confirmed gamma rhythm: the canopy. */
  canopy: number;
  /** Is an alpha rhythm measured (0..1): the bands circle only then. */
  turn: number;
}

export function eyeInput(states: LibraryStates): EyeInput {
  const s = (k: keyof LibraryStates) => clamp01((states[k]?.strength ?? 0) / E.fullAt);
  const phi = Math.max(s('phi'), s('both'));
  const oct = Math.max(s('octave'), s('both'));
  return {
    lock: Math.max(phi, oct, E.alphaShare * s('alpha')),
    shear: s('beta'),
    octave: phi + oct > 0 ? oct / (phi + oct) : 0,
    floor: s('delta'),
    canopy: s('gamma'),
    turn: clamp01(states.alpha?.presence ?? 0),
  };
}

/** How far the eye is open, 0..1, before smoothing. */
export function eyeCalm(i: EyeInput): number {
  return clamp01(i.lock * (1 - E.shearShare * i.shear));
}

/** Every level and filter of the scene at a given openness. Pure, so it can be tested without sound. */
export interface EyeMix {
  wallGain: number;
  wallCutHz: number;
  rainGain: number;
  singGain: number;
  singQ: number;
  radius: number;
  airCutHz: number;
  domeWet: number;
  floorGain: number;
  canopyGain: number;
  makeup: number;
}
/**
 * `lock` is how far the measured lock alone would open it: the rain sings no further than that, so an
 * eye still open on screen after the rhythm has gone carries no note.
 */
export function eyeMix(calm: number, floor: number, canopy: number, lock: number = calm): EyeMix {
  const c = clamp01(calm);
  // The rain starts to sing only once the eye is partly open: no note without a lock.
  const sing = clamp01((Math.min(c, clamp01(lock)) - 0.15) / 0.85);
  return {
    wallGain: db(lerp(E.wallDb, c)),
    wallCutHz: lerpHz(E.wallCutHz, c),
    rainGain: db(lerp(E.rainDb, c)),
    singGain: sing <= 0 ? 0 : db(lerp(E.singDb, Math.sqrt(sing))),
    singQ: lerpHz(E.singQ, sing),
    radius: lerp(E.radius, c),
    airCutHz: lerpHz(E.airCutHz, c),
    domeWet: lerp(E.domeWet, c),
    floorGain: E.floorLevel * Math.max(clamp01(floor), E.floorCalmShare * c),
    canopyGain: E.canopyLevel * clamp01(canopy) * c,
    makeup: db(lerp(E.makeupDb, c)),
  };
}

/** The note of rainband `i`, Hz: golden ratio steps of the root, gliding to whole-number harmony as the lock turns octave. */
export function bandHz(i: number, rootHz: number, octave: number): number {
  return rootHz * lerpHz([Math.pow(PHI, E.phiSteps[i]), E.justRatios[i]], clamp01(octave));
}

/** Radians per second of the innermost band for a measured alpha frequency. */
export function orbitRate(alphaHz: number, turn: number): number {
  return ((2 * Math.PI) / E.orbitS) * (alphaHz / 10) * clamp01(turn);
}

/**
 * How far the head has turned, from the headset's motion sensor. Only the turn about the vertical
 * is used: the gyro's rate along measured gravity, so it does not matter how the headset sits.
 * The scene slowly re-centres on wherever the person faces, which also absorbs sensor drift.
 * Positive is a turn to the left, radians.
 */
export class HeadYaw {
  yaw = 0;
  /** `acc` in g and `gyro` in degrees per second, as x, y, z triples. */
  push(acc: ArrayLike<number>, gyro: ArrayLike<number>): number {
    const dt = 1 / E.motionRateHz;
    const n = Math.min(acc.length, gyro.length) / 3;
    const max = (E.headMaxDeg * Math.PI) / 180;
    for (let i = 0; i < n; i++) {
      const [gx, gy, gz] = [acc[3 * i], acc[3 * i + 1], acc[3 * i + 2]];
      const g = Math.hypot(gx, gy, gz);
      this.yaw *= Math.exp(-dt / E.headRecentreS);
      // While the head is being jolted the accelerometer is not showing gravity: skip.
      if (!(g > 0.8 && g < 1.2)) continue;
      const rate = (gyro[3 * i] * gx + gyro[3 * i + 1] * gy + gyro[3 * i + 2] * gz) / g;
      if (!Number.isFinite(rate) || Math.abs(rate) < E.headDeadDegS) continue;
      this.yaw = Math.min(max, Math.max(-max, this.yaw + (rate * dt * Math.PI) / 180));
    }
    return this.yaw;
  }
}

/** The breath's push on the circle, -1..1: the measured phase at the measured depth. Null phase gives 0. */
export function breathSwell(phase: number | null, rsaBpm: number | null): number {
  if (phase === null || !Number.isFinite(phase)) return 0;
  const depth = rsaBpm === null ? E.breathPhaseOnlyDepth : clamp01(rsaBpm / E.breathFullBpm);
  return depth * Math.cos(phase);
}

export type EyeOutput = 'headphones' | 'speakers';

interface Loop {
  file: string;
  src: AudioBufferSourceNode | null;
  buf: AudioBuffer | null;
  into: AudioNode;
  offset: number;
}
interface Band {
  rain: GainNode;
  sing: GainNode;
  res: BiquadFilterNode;
  air: BiquadFilterNode;
  pan: PannerNode;
  angle: number;
}
interface Seat {
  input: GainNode;
  pan: PannerNode;
  angle: number;
}

export interface EyeEnv {
  ctx: BaseAudioContext;
  /** Where the scene plays (the library's master). */
  out: AudioNode;
  /** The library's warm room. */
  room: AudioNode;
  load(file: string): Promise<AudioBuffer | null>;
  seed: number;
}

function place(p: PannerNode, x: number, y: number, z: number, now: number): void {
  if (p.positionX) {
    p.positionX.setTargetAtTime(x, now, 0.1);
    p.positionY.setTargetAtTime(y, now, 0.1);
    p.positionZ.setTargetAtTime(z, now, 0.1);
  } else p.setPosition(x, y, z);
}

export class EyeScene {
  private env: EyeEnv;
  private bus: GainNode;
  private makeup: GainNode;
  private wall: GainNode;
  private wallCut: BiquadFilterNode;
  private windPan: PannerNode;
  private bands: Band[] = [];
  private bandSum: GainNode;
  private dome: GainNode;
  private floor: GainNode;
  private canopy: GainNode;
  private canopyPan: PannerNode;
  private loops: Loop[] = [];
  private seats = new Map<number, Seat>();
  private output: EyeOutput = 'headphones';
  private calm = 0;
  /** How far the measured lock alone has opened it. */
  private lockCalm = 0;
  private octave = 0;
  private windAngle = Math.PI;
  private last = -1;
  private started = false;
  private running = false;
  private quietSince = -Infinity;
  private breath = 0;
  private breathTarget = 0;
  private breathAt = -Infinity;
  private head = new HeadYaw();
  private headOn = true;
  loaded = false;

  constructor(env: EyeEnv) {
    this.env = env;
    const { ctx } = env;
    this.bus = ctx.createGain();
    this.bus.gain.value = 0;
    this.makeup = ctx.createGain();
    this.makeup.connect(this.bus).connect(env.out);

    // The storm wall: the thunderstorm all around, the wind circling close.
    this.wall = ctx.createGain();
    this.wallCut = ctx.createBiquadFilter();
    this.wallCut.type = 'lowpass';
    this.wallCut.Q.value = 0.5;
    this.wall.connect(this.wallCut).connect(this.makeup);
    this.loop(E.wallFile, this.wall, 0.13);
    const wind = ctx.createGain();
    wind.gain.value = E.windLevel;
    this.windPan = this.panner();
    wind.connect(this.windPan).connect(this.wall);
    this.loop(E.windFile, wind, 0.41);

    // Rainbands.
    this.bandSum = ctx.createGain();
    this.bandSum.connect(this.makeup);
    this.dome = ctx.createGain();
    this.dome.gain.value = 0;
    this.bandSum.connect(this.dome).connect(env.room);
    E.rainFiles.forEach((file, i) => {
      const src = ctx.createGain();
      const rain = ctx.createGain();
      const res = ctx.createBiquadFilter();
      res.type = 'bandpass';
      const sing = ctx.createGain();
      sing.gain.value = 0;
      const air = ctx.createBiquadFilter();
      air.type = 'lowpass';
      air.Q.value = 0.5;
      const pan = this.panner();
      src.connect(rain).connect(air);
      src.connect(res).connect(sing).connect(air);
      air.connect(pan).connect(this.bandSum);
      this.loop(file, src, 0.07 + 0.19 * i);
      // Golden angle apart, so the bands never bunch up.
      this.bands.push({ rain, sing, res, air, pan, angle: i * 2.39996 });
    });

    // Sea floor, all around and below.
    this.floor = ctx.createGain();
    this.floor.gain.value = 0;
    const floorCut = ctx.createBiquadFilter();
    floorCut.type = 'lowpass';
    floorCut.frequency.value = E.floorCutHz;
    this.floor.connect(floorCut).connect(this.makeup);
    this.loop(E.floorFile, this.floor, 0.3);

    // Canopy overhead.
    this.canopy = ctx.createGain();
    this.canopy.gain.value = 0;
    const canopyCut = ctx.createBiquadFilter();
    canopyCut.type = 'lowpass';
    canopyCut.frequency.value = E.canopyCutHz;
    this.canopyPan = this.panner();
    this.canopyPan.setPosition(0, E.canopyHeight, -0.5);
    this.canopy.connect(canopyCut).connect(this.canopyPan).connect(this.makeup);
    this.loop(E.canopyFile, this.canopy, 0.55);

    void Promise.all(this.loops.map(async (l) => (l.buf = await env.load(l.file)))).then((b) => {
      this.loaded = b.every((x) => x !== null);
    });
  }

  private panner(): PannerNode {
    const p = this.env.ctx.createPanner();
    p.panningModel = this.output === 'headphones' ? 'HRTF' : 'equalpower';
    // Distance is drawn by our own level and air filter, so the panner only gives direction.
    p.rolloffFactor = 0;
    return p;
  }

  private loop(file: string, into: AudioNode, offset: number): void {
    this.loops.push({ file, src: null, buf: null, into, offset });
  }

  /** Headphones: sound placed all around the head. Speakers: plain left to right placement. */
  setOutput(o: EyeOutput): void {
    if (o === this.output) return;
    this.output = o;
    const model = o === 'headphones' ? 'HRTF' : 'equalpower';
    for (const p of [this.windPan, this.canopyPan, ...this.bands.map((b) => b.pan), ...[...this.seats.values()].map((s) => s.pan)]) p.panningModel = model;
  }

  /** A measured breath: phase in radians and the heart rhythm's swing in bpm (null when only the phase is measured), or its depth as a 0..1 share. */
  setBreath(phase: number | null, rsaBpm: number | null, share: number | null = null): void {
    this.breathTarget = share !== null && phase !== null ? clamp01(share) * Math.cos(phase) : breathSwell(phase, rsaBpm);
    this.breathAt = this.env.ctx.currentTime;
  }

  setHeadTracking(on: boolean): void {
    this.headOn = on;
  }
  /** Motion samples from the headset. The scene turns against the head, so the storm stays put in the room. */
  headMotion(acc: ArrayLike<number>, gyro: ArrayLike<number>): void {
    const yaw = this.head.push(acc, gyro);
    if (!this.running) return;
    const a = this.headOn && this.output === 'headphones' ? yaw : 0;
    const l = this.env.ctx.listener;
    const now = this.env.ctx.currentTime;
    if (l.forwardX) {
      l.forwardX.setTargetAtTime(-Math.sin(a), now, 0.05);
      l.forwardZ.setTargetAtTime(-Math.cos(a), now, 0.05);
    } else l.setOrientation(-Math.sin(a), 0, -Math.cos(a), 0, 1, 0);
  }

  /** A place in the circle for one of the chosen state sounds. Connect the sound to the returned node. */
  seat(index: number): GainNode {
    let s = this.seats.get(index);
    if (!s) {
      const input = this.env.ctx.createGain();
      const pan = this.panner();
      input.connect(pan).connect(this.env.out);
      s = { input, pan, angle: 0.6 + index * 2.39996 };
      this.seats.set(index, s);
    }
    return s.input;
  }

  /**
   * Call about ten times a second. `input` is null when nothing is measured (the scene falls silent);
   * `level` is the person's level for the scene, 0 when the scene is switched off.
   */
  update(now: number, input: EyeInput | null, rootHz: number, level: number, shown: number | null = null): void {
    const dt = this.last < 0 ? 0.1 : Math.min(0.5, Math.max(0, now - this.last));
    this.last = now;
    const on = input !== null && level > 0;
    if (on && this.loaded && !this.started) this.start(now);
    this.bus.gain.setTargetAtTime(on && this.started ? level * E.level : 0, now, on ? 1.2 : 0.6);
    if (on) this.quietSince = Infinity;
    else if (this.quietSince === Infinity) this.quietSince = now;
    if (!on && this.started && now - this.quietSince > 5) this.stop();
    this.running = on;
    if (!input) return;

    const own = eyeCalm(input);
    this.lockCalm += (own - this.lockCalm) * (1 - Math.exp(-dt / (own >= this.lockCalm ? E.openTauS : E.closeTauS)));
    // With the storm in view, the eye heard is the eye seen.
    const target = shown !== null ? clamp01(shown) : own;
    const tau = shown !== null ? L.eyeTauS : target >= this.calm ? E.openTauS : E.closeTauS;
    this.calm += (target - this.calm) * (1 - Math.exp(-dt / tau));
    if (input.lock > 0.02) this.octave += (input.octave - this.octave) * (1 - Math.exp(-dt / E.openTauS));
    const m = eyeMix(this.calm, input.floor, input.canopy, this.lockCalm);
    // Breathing: the circle swells and the air opens with the measured breath, and rests when none is measured.
    const bt = now - this.breathAt < E.breathStaleS ? this.breathTarget : 0;
    this.breath += (bt - this.breath) * (1 - Math.exp(-dt / E.breathTauS));
    m.radius *= 1 + E.breathRadius * this.breath;
    m.airCutHz *= Math.pow(2, E.breathCutOct * this.breath);
    const g = E.glideTauS;
    const set = (p: AudioParam, v: number) => p.setTargetAtTime(v, now, g);
    set(this.wall.gain, m.wallGain);
    set(this.wallCut.frequency, m.wallCutHz);
    set(this.dome.gain, m.domeWet);
    set(this.floor.gain, m.floorGain);
    set(this.canopy.gain, m.canopyGain);
    set(this.makeup.gain, m.makeup);

    // The circle turns only while an alpha rhythm is measured, at a pace set by its frequency.
    const w = orbitRate(rootHz / 16, input.turn) * dt;
    this.windAngle += w * 1.3;
    place(this.windPan, Math.sin(this.windAngle) * m.radius, 0.2, -Math.cos(this.windAngle) * m.radius, now);
    this.bands.forEach((b, i) => {
      b.angle += w * E.bandSpeed[i];
      const r = m.radius * (1 + 0.12 * i);
      place(b.pan, Math.sin(b.angle) * r, E.bandHeight[i], -Math.cos(b.angle) * r, now);
      set(b.rain.gain, m.rainGain);
      set(b.sing.gain, m.singGain);
      set(b.res.Q, m.singQ);
      set(b.res.frequency, bandHz(i, rootHz, this.octave));
      set(b.air.frequency, m.airCutHz);
    });
    const sr = lerp(E.seatRadius, this.calm);
    const sw = w * (E.orbitS / E.seatOrbitS);
    for (const s of this.seats.values()) {
      s.angle += sw;
      place(s.pan, Math.sin(s.angle) * sr, 0, -Math.cos(s.angle) * sr, now);
    }
  }

  private start(now: number): void {
    for (const l of this.loops) {
      if (!l.buf) continue;
      const src = this.env.ctx.createBufferSource();
      src.buffer = l.buf;
      src.loop = true;
      src.connect(l.into);
      // Each recording starts at its own fixed place, the same every session.
      src.start(now, (l.offset + (this.env.seed % 7) * 0.01) * l.buf.duration);
      l.src = src;
    }
    this.started = true;
  }

  private stop(): void {
    for (const l of this.loops) {
      try {
        l.src?.stop();
        l.src?.disconnect();
      } catch {
        // already stopped
      }
      l.src = null;
    }
    this.started = false;
    this.calm = 0;
    this.lockCalm = 0;
  }

  debug(): { running: boolean; loaded: boolean; calm: number; octave: number; breath: number; headYaw: number } {
    return { running: this.running && this.started, loaded: this.loaded, calm: this.calm, octave: this.octave, breath: this.breath, headYaw: this.head.yaw };
  }

  dispose(): void {
    this.stop();
    try {
      this.bus.disconnect();
      for (const s of this.seats.values()) s.pan.disconnect();
    } catch {
      // already gone with its context
    }
  }
}
