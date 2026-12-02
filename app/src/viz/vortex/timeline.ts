/**
 * The vortex's clock. It has none of its own: session time comes only from slow-frame times, and
 * the fluid is stepped only across time that frames have covered (docs/spec/vortex-physics.md
 * section 14).
 *
 *   step n covers session time [n ds, (n + 1) ds), ds = 1 / STEP_HZ
 *   each step uses the latest slow frame with frame.t at or before the step, ramped as declared
 *
 * So the picture runs one slow frame behind the newest (interpolation between frames, never
 * extrapolation past the latest), and when frames stop, `next()` returns null and nothing moves.
 * No wall clock is read here: the sequence of steps depends only on the frames pushed.
 */
import type { CouplingReading } from '../../coupling/state.ts';
import type { DepthFrame, FastFrame, Frame, HeartFrame, SlowFrame } from '../../engine/frames.ts';
import { VIZ_VORTEX, type ChanceDriver } from '../params.ts';
import { advanceStir, driveFromFrame, emptyDrive, EMPTY_STIR, rampDrive, type StirState } from './drive.ts';
import { Vortex, type VortexDrive } from './solver.js';

/** Bound on the queued beat times and fast-frame flags while no step consumes them (a structural limit, not a tuning). */
const QUEUE_MAX = 512;

interface Segment {
  t0: number;
  t1: number;
  /** Drive of the frame at t0: the target while the step time is inside this segment. */
  to: VortexDrive;
  /** Blended drive when the segment began (set when it becomes current). */
  from: VortexDrive | null;
}

export interface TimelineStep {
  drive: VortexDrive;
  /** Session seconds this step covers. */
  ds: number;
  /** Session time at the end of the step. */
  t: number;
}

export interface TimelineOptions {
  chance?: ChanceDriver;
  stepHz?: number;
  rampS?: number;
  gapResetS?: number;
}

export class VortexTimeline {
  chance: ChanceDriver;
  /** Goes up by one each time the fluid must start again from rest (new session clock, or a gap). */
  epoch = 0;
  /** Steps left out because the picture fell too far behind (see `dropBacklog`). */
  dropped = 0;

  private readonly h: number;
  private readonly rampS: number;
  private readonly gapResetS: number;
  private heart: HeartFrame | null = null;
  private depth: DepthFrame | null = null;
  private coupling: CouplingReading | null = null;
  private stir: StirState = EMPTY_STIR;
  private lastSlow: SlowFrame | null = null;
  private lastDrive: VortexDrive = emptyDrive();
  private queue: Segment[] = [];
  private cur: VortexDrive = emptyDrive();
  /** Session time of the first frame of this epoch, and steps taken since. simT = base + n * h. */
  private base = 0;
  private n = 0;
  /** Unflagged beat times, and artifact flags of fast frames, still ahead of or near the step time. */
  private beats: number[] = [];
  private fast: { t: number; artifact: boolean }[] = [];
  private artifact = false;
  private interval: number | null = null;

  constructor(o: TimelineOptions = {}) {
    this.chance = o.chance ?? 'a';
    this.h = 1 / (o.stepHz ?? Vortex.SIM.STEP_HZ);
    this.rampS = o.rampS ?? VIZ_VORTEX.RAMP_S;
    this.gapResetS = o.gapResetS ?? VIZ_VORTEX.GAP_RESET_S;
  }

  /** Any engine frame, in stream order. */
  push(f: Frame): void {
    if (f.kind === 'slow') this.pushSlow(f);
    else if (f.kind === 'heart') this.pushHeart(f);
    else this.pushFast(f);
  }

  pushDepth(f: DepthFrame): void {
    this.depth = f;
  }

  setCoupling(r: CouplingReading | null): void {
    this.coupling = r;
  }

  private pushHeart(f: HeartFrame): void {
    this.heart = f;
    for (const b of f.beats) if (!b.flagged) this.beats.push(b.t);
    if (this.beats.length > QUEUE_MAX) this.beats.splice(0, this.beats.length - QUEUE_MAX);
  }

  private pushFast(f: FastFrame): void {
    this.fast.push({ t: f.t, artifact: f.artifact });
    if (this.fast.length > QUEUE_MAX) this.fast.splice(0, this.fast.length - QUEUE_MAX);
  }

  private pushSlow(f: SlowFrame): void {
    const prev = this.lastSlow;
    if (prev === null || f.t <= prev.t || f.t - prev.t > this.gapResetS) {
      if (prev !== null) this.epoch++;
      this.queue = [];
      this.cur = emptyDrive();
      this.stir = EMPTY_STIR;
      this.base = f.t;
      this.n = 0;
      this.artifact = false;
      this.fast = this.fast.filter((x) => x.t >= f.t);
      this.beats = this.beats.filter((t) => t >= f.t - Vortex.PRM.PULSE_LEN!);
    } else {
      this.queue.push({ t0: prev.t, t1: f.t, to: this.lastDrive, from: null });
      this.interval = f.t - prev.t;
    }
    this.stir = advanceStir(this.stir, f);
    this.lastDrive = driveFromFrame(f, this.heart, this.coupling, { depth: this.depth, stir: this.stir, chance: this.chance });
    this.lastSlow = f;
  }

  /** The drive built from the latest slow frame (what the fluid is ramping toward next). */
  target(): VortexDrive {
    return this.lastDrive;
  }

  /** Latest slow frame pushed (for readouts). */
  latest(): SlowFrame | null {
    return this.lastSlow;
  }

  /** The drive of the last step taken (what the fluid is drawn with). */
  current(): VortexDrive {
    return this.cur;
  }

  /** Session time the fluid has reached. */
  simT(): number {
    return this.base + this.n * this.h;
  }

  /** Session seconds one step covers. */
  stepS(): number {
    return this.h;
  }

  /** Session seconds between the two newest slow frames, or null before the second. */
  frameIntervalS(): number | null {
    return this.interval;
  }

  /** Steps owed: measured session time not yet simulated, in fixed steps. */
  pendingSteps(): number {
    return Math.max(0, Math.floor(this.pendingS() / this.h + 1e-6));
  }

  /** Session seconds of measured time not yet simulated. */
  pendingS(): number {
    return this.lastSlow ? Math.max(0, this.lastSlow.t - this.simT()) : 0;
  }

  /** The next fixed step, or null when the fluid has reached the newest frame. */
  next(): TimelineStep | null {
    for (;;) {
      const seg = this.queue[0];
      if (!seg) return null;
      const s = this.base + (this.n + 1) * this.h;
      if (s > seg.t1 + 1e-9) {
        this.queue.shift();
        continue;
      }
      if (seg.from === null) seg.from = this.cur;
      const start = s - this.h;
      const blended = rampDrive(seg.from, seg.to, (start - seg.t0) / this.rampS);
      // Fast-frame artifact flag in force at the start of this step: paddles pause while it is on.
      while (this.fast.length && this.fast[0]!.t <= start) this.artifact = this.fast.shift()!.artifact;
      // Latest unflagged beat at or before the step.
      while (this.beats.length > 1 && this.beats[1]! <= start) this.beats.shift();
      const beat = this.beats.length && this.beats[0]! <= start ? this.beats[0]! : null;
      const age = beat === null ? null : start - beat;
      const beatAge = age !== null && age <= Vortex.PRM.PULSE_LEN! ? age : null;
      const zero = this.artifact ? blended.xi.map(() => 0) : null;
      const drive: VortexDrive = {
        ...blended,
        xi: zero ?? blended.xi,
        heat: zero ?? blended.heat,
        profile: { ...blended.profile, beatAge },
      };
      this.cur = drive;
      this.n++;
      return { drive, ds: this.h, t: s };
    }
  }

  /**
   * Overload valve. When the picture is more than `maxS` behind the newest frame, jump to `maxS`
   * behind it and count the steps left out. Returns the number dropped.
   */
  dropBacklog(maxS: number = VIZ_VORTEX.BACKLOG_MAX_S): number {
    const behind = this.pendingS();
    if (behind <= maxS) return 0;
    const skip = Math.floor((behind - maxS) / this.h);
    this.n += skip;
    this.dropped += skip;
    const s = this.simT();
    while (this.queue.length && this.queue[0]!.t1 <= s) this.queue.shift();
    return skip;
  }
}
