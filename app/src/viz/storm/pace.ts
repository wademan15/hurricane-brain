/**
 * How fast the storm plays out session time that has already been measured.
 *
 * The engine reports four times a second. Played the moment it arrives, each report's quarter second of
 * storm runs in one or two drawn frames and the picture then stands still until the next: four jerks a
 * second. The pacer spreads it over the time until the next report. It decides only when measured time is
 * shown, never what is shown: the storm takes the same steps with the same inputs in the same order, and
 * with nothing measured left to play it stops.
 */
import { VIZ_STORM } from '../params.ts';

export class Pacer {
  private avg: number = VIZ_STORM.PACE_BUFFER_S;

  reset(): void {
    this.avg = VIZ_STORM.PACE_BUFFER_S;
  }

  /**
   * Session seconds to play in a drawn frame that took `dt` wall seconds, with `pending` seconds measured and
   * not yet played. Speed is 1 when the buffer is as deep as it should be, a little less when it runs thin (so
   * a late report does not leave a gap) and more when it is deep (a fast replay, or after a stall).
   */
  advance(dt: number, pending: number): number {
    const P = VIZ_STORM;
    const w = Math.min(P.PACE_GAP_MAX_S, Math.max(0, dt));
    this.avg += (pending - this.avg) * (1 - Math.exp(-w / P.PACE_TAU_S));
    const e = this.avg - P.PACE_BUFFER_S;
    const speed = 1 + P.PACE_GAIN * e + P.PACE_CATCH_UP * Math.max(0, e - P.PACE_BUFFER_S);
    return w * Math.min(P.PACE_MAX, Math.max(P.PACE_MIN, speed));
  }
}

/**
 * Keeps the picture smooth on a chip that is short of time: when too many frames of a window come late, first
 * draw every second frame on a fast screen, then draw at a lower resolution. After a long even stretch it tries one
 * step finer again; a step that proves too much is not tried twice. The storm itself is untouched.
 */
export class FrameGovernor {
  /** Draw one frame in this many. */
  every = 1;
  scale = 1;
  private gaps: number[] = [];
  private span = 0;
  private lateBefore = false;
  private even = 0;
  /** The finest resolution still worth trying. */
  private top = 1;
  private raised = false;
  /** The screen's own frame time, ms: the shortest typical gap seen. */
  private screen = Infinity;

  /** Give each gap between drawn frames, ms. True when `every` or `scale` changed. */
  push(gap: number): boolean {
    const P = VIZ_STORM;
    if (gap > 1000) return false; // the tab was away
    this.gaps.push(gap);
    this.span += gap;
    if (this.span < P.GOVERN_WINDOW_S * 1000) return false;
    const sorted = [...this.gaps].sort((a, b) => a - b);
    this.screen = Math.min(this.screen, sorted[Math.floor(sorted.length / 2)]!);
    const late = this.gaps.filter((g) => g > P.GOVERN_LATE * this.screen).length / this.gaps.length > P.GOVERN_SHARE;
    this.gaps = [];
    this.span = 0;
    const act = late && this.lateBefore;
    this.lateBefore = late && !act;
    this.even = late ? 0 : this.even + 1;
    if (this.even >= P.GOVERN_EVEN_WINDOWS && this.scale < this.top) {
      this.even = 0;
      this.raised = true;
      this.scale = Math.min(this.top, this.scale / P.GOVERN_SCALE_STEP);
      return true;
    }
    if (!act) return false;
    if (this.every === 1 && this.screen < P.GOVERN_FAST_SCREEN_MS) {
      this.every = 2;
      return true;
    }
    if (this.scale <= P.LAG_SCALE) return false;
    this.scale = Math.max(P.LAG_SCALE, this.scale * P.GOVERN_SCALE_STEP);
    if (this.raised) this.top = this.scale;
    this.raised = false;
    return true;
  }
}
