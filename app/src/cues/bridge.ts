/**
 * In-session cues from the session controller's state: each fires on a measured or session event,
 * never on its own.
 *  block        the program moves to its next block (eyes-closed practice needs no screen)
 *  fit          the signal has been gated long enough that the headband should be adjusted
 *  battery      the headset battery drops below the low-battery level during a session
 *  session_end  the session completes
 */

import type { CueEventId } from './settings';

/** The few fields of the controller state the cues watch. */
export interface CueWatchState {
  sessionId: string | null;
  blockIndex: number | null;
  checkFit: boolean;
  battery: number | null;
  completed: boolean;
}

/** Cues for one change of state. Pure, so it is tested without audio. */
export function cueEventsFor(prev: CueWatchState, next: CueWatchState, lowBatteryPct: number): CueEventId[] {
  const out: CueEventId[] = [];
  const same = prev.sessionId !== null && prev.sessionId === next.sessionId;
  if (same && !prev.completed && next.completed) out.push('session_end');
  if (!same || next.completed) return out;
  if (prev.blockIndex !== null && next.blockIndex !== null && next.blockIndex > prev.blockIndex) out.push('block');
  if (!prev.checkFit && next.checkFit) out.push('fit');
  if (prev.battery !== null && next.battery !== null && prev.battery >= lowBatteryPct && next.battery < lowBatteryPct) out.push('battery');
  return out;
}

export interface CueBridgeDeps {
  subscribe: (fn: () => void) => () => void;
  read: () => CueWatchState;
  lowBatteryPct: () => number;
  play: (id: CueEventId) => void;
}

/** Watches the controller and plays cues on the events above. */
export class CueBridge {
  private prev: CueWatchState;
  private off: (() => void) | null = null;
  private readonly deps: CueBridgeDeps;
  constructor(deps: CueBridgeDeps) {
    this.deps = deps;
    this.prev = deps.read();
  }
  start(): void {
    if (this.off) return;
    this.prev = this.deps.read();
    this.off = this.deps.subscribe(() => {
      const next = this.deps.read();
      for (const id of cueEventsFor(this.prev, next, this.deps.lowBatteryPct())) this.deps.play(id);
      this.prev = next;
    });
  }
  stop(): void {
    this.off?.();
    this.off = null;
  }
}
