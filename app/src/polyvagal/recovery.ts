/**
 * Recovery log and glimmers.
 *
 * Episode: a stretch on the 'activated' rung. Its recovery time is from the moment of highest
 * activation to the moment the ladder confirms 'settled' again: the everyday cousin of the lab's
 * vagal brake reapplication. A glimmer is any return to 'settled' from another known rung.
 */
import { LADDER_PARAMS, type LadderParams } from './params';
import type { LadderReading, Rung } from './types';

export interface Episode {
  startT: number;
  peakT: number;
  peakActivation: number;
  /** When the ladder left 'activated' (null while still activated). */
  endT: number | null;
  /** When 'settled' was confirmed afterwards (null if it went elsewhere or not yet). */
  settledT: number | null;
  /** settledT - peakT, seconds, or null. */
  recoveryS: number | null;
}

export interface RecoverySummary {
  episodes: Episode[];
  glimmers: number;
  /** Seconds spent on each rung. */
  timeOn: Record<Rung, number>;
  /** Median recovery time of completed episodes, seconds, or null. */
  medianRecoveryS: number | null;
}

export class RecoveryLog {
  private episodes: Episode[] = [];
  private open: Episode | null = null;
  private prevRung: Rung = 'unknown';
  private prevT: number | null = null;
  private glimmers = 0;
  private timeOn: Record<Rung, number> = { settled: 0, activated: 0, low: 0, unknown: 0 };
  /** Episode that left 'activated' and is waiting to see whether 'settled' follows. */
  private awaitingSettle: Episode | null = null;

  private readonly p: LadderParams;
  constructor(p: LadderParams = LADDER_PARAMS) {
    this.p = p;
  }

  add(r: LadderReading): void {
    if (this.prevT !== null) this.timeOn[this.prevRung] += Math.max(0, r.t - this.prevT);
    const changed = r.rung !== this.prevRung;
    const startedAt = r.t - r.forS;

    if (changed && r.rung === 'activated') {
      this.awaitingSettle = null;
      this.open = { startT: startedAt, peakT: r.t, peakActivation: r.activation ?? -Infinity, endT: null, settledT: null, recoveryS: null };
    }
    if (this.open && r.rung === 'activated' && r.activation !== null && r.activation > this.open.peakActivation) {
      this.open.peakActivation = r.activation;
      this.open.peakT = r.t;
    }
    if (changed && this.prevRung === 'activated' && this.open) {
      this.open.endT = startedAt;
      if (this.open.endT - this.open.startT >= this.p.minEpisodeS) {
        this.episodes.push(this.open);
        this.awaitingSettle = this.open;
      }
      this.open = null;
    }
    if (changed && r.rung === 'settled') {
      if (this.prevRung === 'activated' || this.prevRung === 'low') this.glimmers += 1;
      if (this.awaitingSettle) {
        this.awaitingSettle.settledT = startedAt;
        this.awaitingSettle.recoveryS = startedAt - this.awaitingSettle.peakT;
        this.awaitingSettle = null;
      }
    }
    if (changed && r.rung === 'unknown') this.awaitingSettle = null;
    this.prevRung = r.rung;
    this.prevT = r.t;
  }

  summary(): RecoverySummary {
    const rs = this.episodes.map((e) => e.recoveryS).filter((x): x is number => x !== null).sort((a, b) => a - b);
    const m = rs.length >> 1;
    return {
      episodes: this.episodes.map((e) => ({ ...e })),
      glimmers: this.glimmers,
      timeOn: { ...this.timeOn },
      medianRecoveryS: rs.length === 0 ? null : rs.length % 2 ? rs[m] : (rs[m - 1] + rs[m]) / 2,
    };
  }
}
