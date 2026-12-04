/**
 * When the Reinforce beat may play (spec section 16.2). Pure: no audio and no clock of its own.
 *
 * A beat is only ever added to a state that was first held with no beat playing, at that state's
 * own measured rate. It plays for a while, then rests so the state can be measured again in
 * silence, and goes on only if the state was still there. One beat at a time: the engine tags every
 * frame a beat touches, and a tag names one beat.
 *
 * `step` is called about ten times a second with what was measured; it answers with the beat to
 * play now and any record the engine and the recording must be given.
 */
import type { StimulusMethod, StimulusRecord } from '../../engine/frames.ts';
import { BEAT_PARAMS, type BeatStrength } from './beat-stage.ts';

/**
 * The states that can carry a beat, in order of preference (the state being trained goes first).
 * Gamma is absent on purpose: its rhythm is above `maxRateHz`, in the range the ear hears as roughness.
 * The two cascades are built and stay switched off (`ReinforceParams.cascades`) until the echo of a
 * beat has been measured on a real headset (spec 16.5).
 */
export const REINFORCE_STATES = ['alpha', 'theta', 'beta', 'delta', 'phi', 'octave'] as const;
export type ReinforceState = (typeof REINFORCE_STATES)[number];
const CASCADES: readonly ReinforceState[] = ['phi', 'octave'];
export const isReinforceState = (k: string | null | undefined): k is ReinforceState => (REINFORCE_STATES as readonly string[]).includes(k ?? '');
/** One value per state. */
export function perState<T>(f: (s: ReinforceState) => T): Record<ReinforceState, T> {
  return Object.fromEntries(REINFORCE_STATES.map((s) => [s, f(s)])) as Record<ReinforceState, T>;
}

export interface ReinforceSettings {
  /** Off by default (rule 6). */
  enabled: boolean;
  method: StimulusMethod;
  strength: BeatStrength;
}
export const DEFAULT_REINFORCE: ReinforceSettings = { enabled: false, method: 'binaural', strength: 'light' };
export const REINFORCE_METHODS: readonly StimulusMethod[] = ['binaural', 'monaural', 'isochronic'];
export const REINFORCE_STRENGTHS: readonly BeatStrength[] = ['light', 'medium', 'full'];

/** Spec section 14, "Reinforce". The engine's own values replace these when it reports them. */
export interface ReinforceParams {
  dwellS: number;
  onS: number;
  restS: number;
  fadeS: number;
  maxRateHz: number;
  /** A rest counts only with at least this much beat-free measurement in it, seconds. */
  minCleanS: number;
  /**
   * The off record is written this far past the newest frame, seconds: frames run a little behind
   * the headphones (wireless delay both ways), and the last of the beat must stay inside the tag.
   */
  offGuardS: number;
  /** A beat faster than this is always played at light strength, whatever was chosen: fast swells turn rough. */
  gentleAboveHz: number;
  /** Golden ratio and octave beats. Off until spec 16.5 passes on a real headset. */
  cascades: boolean;
}
export const DEFAULT_REINFORCE_PARAMS: ReinforceParams = { dwellS: 20, onS: 40, restS: 20, fadeS: 8, maxRateHz: 20, minCleanS: 3, offGuardS: 1.5, gentleAboveHz: 13, cascades: false };

/** Read the cycle's numbers out of the engine's parameter table. */
export function reinforceParams(engine: Record<string, unknown> | null | undefined): ReinforceParams {
  const d = DEFAULT_REINFORCE_PARAMS;
  const n = (k: string, f: number) => (typeof engine?.[k] === 'number' && Number.isFinite(engine[k] as number) && (engine[k] as number) > 0 ? (engine[k] as number) : f);
  return { ...d, dwellS: n('reinforce_dwell_s', d.dwellS), onS: n('reinforce_on_s', d.onS), restS: n('reinforce_rest_s', d.restS), fadeS: n('reinforce_fade_s', d.fadeS), maxRateHz: n('reinforce_max_rate_hz', d.maxRateHz) };
}

export interface StateInput {
  /** The state is measured as held and its sound is playing. */
  held: boolean;
  /** The state's own rhythm, from frames no beat touched, Hz. */
  rateHz: number | null;
  /** This sound can only swell (nature, weather). */
  swellOnly: boolean;
}

export interface CycleInput {
  /** Seconds on the audio clock. */
  now: number;
  /** Time of the newest slow frame on the session clock, or null before the first. */
  frameT: number | null;
  /** The newest slow frame carries the engine's beat tag. */
  tagged: boolean;
  /** Sound is open and frames are fresh. */
  live: boolean;
  settings: ReinforceSettings;
  states: Record<ReinforceState, StateInput>;
  /** The state this session trains, if any: it gets the beat before the others. */
  prefer?: ReinforceState | null;
  /** When true, smoothly retune an active beat to follow live peak shifts (tagging changes in the engine). */
  trackLive?: boolean;
}

export interface CycleBeat {
  state: ReinforceState;
  method: StimulusMethod;
  rateHz: number;
  strength: BeatStrength;
  /** 0..1 along the fade. */
  env: number;
}

export interface CycleOutput {
  beat: CycleBeat | null;
  /** Records to hand to the engine and the recording, in order. */
  records: StimulusRecord[];
  phase: 'idle' | 'on' | 'rest';
}

export class ReinforceCycle {
  private p: ReinforceParams;
  private phase: 'idle' | 'on' | 'rest' = 'idle';
  private last: number | null = null;
  /** Seconds each state has been held with no beat in the measurement. */
  private clean: Record<ReinforceState, number> = perState(() => 0);
  private cur: Omit<CycleBeat, 'env'> | null = null;
  private onAt = 0;
  /** Seconds into the beat at which it must be silent again. */
  private endAt = 0;
  private restAt = 0;
  private kept = true;
  private lastT = 0;
  private lastTaggedRateHz = 0;

  constructor(params: ReinforceParams = DEFAULT_REINFORCE_PARAMS) {
    this.p = params;
  }

  setParams(params: ReinforceParams): void {
    this.p = params;
  }

  get maxRateHz(): number {
    return this.p.maxRateHz;
  }

  step(i: CycleInput): CycleOutput {
    const p = this.p;
    const dt = this.last === null ? 0 : Math.min(1, Math.max(0, i.now - this.last));
    this.last = i.now;
    if (i.frameT !== null) this.lastT = Math.max(this.lastT, i.frameT);
    const records: StimulusRecord[] = [];
    const usable = (s: ReinforceState) => i.live && i.states[s].held && (p.cascades || !CASCADES.includes(s));
    for (const s of REINFORCE_STATES) {
      if (!usable(s)) this.clean[s] = 0;
      else if (!i.tagged && this.phase !== 'on') this.clean[s] += dt;
    }

    if (this.phase === 'on' && this.cur) {
      const e = i.now - this.onAt;
      const env = (at: number) => Math.max(0, Math.min(1, at / p.fadeS, (this.endAt - at) / p.fadeS));
      // The state left, or Reinforce was switched off: fade out from where the beat is now.
      if (!i.settings.enabled || !usable(this.cur.state)) {
        this.kept = false;
        this.endAt = Math.min(this.endAt, i.live ? e + p.fadeS * env(e) : e);
      } else if (i.trackLive) {
        const liveRate = i.states[this.cur.state].rateHz;
        if (liveRate !== null && liveRate > 0 && liveRate <= p.maxRateHz) {
          const nextRate = Math.round(liveRate * 100) / 100;
          const nextStrength = nextRate > p.gentleAboveHz ? 'light' : i.settings.strength;
          const nextMethod: StimulusMethod = i.states[this.cur.state].swellOnly ? 'isochronic' : i.settings.method;
          if (nextRate !== this.cur.rateHz || nextStrength !== this.cur.strength || nextMethod !== this.cur.method) {
            this.cur = { ...this.cur, rateHz: nextRate, strength: nextStrength, method: nextMethod };
            if (Math.abs(nextRate - this.lastTaggedRateHz) >= 0.15) {
              this.lastTaggedRateHz = nextRate;
              records.push({ t: this.lastT, method: nextMethod, rate_hz: nextRate, depth: BEAT_PARAMS.strength[nextStrength], state: this.cur.state });
            }
          }
        }
      }
      if (e < this.endAt) return { beat: { ...this.cur, env: env(e) }, records, phase: 'on' };
      records.push(this.off());
      this.phase = 'rest';
      this.restAt = i.now;
      for (const s of REINFORCE_STATES) this.clean[s] = 0;
      return { beat: null, records, phase: 'rest' };
    }

    if (this.phase === 'rest' && this.cur) {
      const s = this.cur.state;
      if (!usable(s) || !i.settings.enabled) this.kept = false;
      if (i.now - this.restAt < p.restS) return { beat: null, records, phase: 'rest' };
      if (!this.kept) {
        this.phase = 'idle';
        this.cur = null;
      } else if (this.clean[s] < p.minCleanS) {
        return { beat: null, records, phase: 'rest' };
      } else if (this.start(s, i, records)) {
        return { beat: { ...this.cur!, env: 0 }, records, phase: 'on' };
      } else {
        this.phase = 'idle';
        this.cur = null;
      }
    }

    if (i.settings.enabled && !i.tagged) {
      const order = i.prefer ? [i.prefer, ...REINFORCE_STATES.filter((s) => s !== i.prefer)] : REINFORCE_STATES;
      for (const s of order) {
        if (this.clean[s] >= p.dwellS && this.start(s, i, records)) return { beat: { ...this.cur!, env: 0 }, records, phase: 'on' };
      }
    }
    return { beat: null, records, phase: this.phase };
  }

  /** The session is ending or starting over: the record that closes a beat still open, if any. */
  close(): StimulusRecord | null {
    const rec = this.phase === 'on' && this.cur ? this.off() : null;
    this.phase = 'idle';
    this.cur = null;
    this.last = null;
    this.clean = perState(() => 0);
    return rec;
  }

  /** A new session: nothing carries over. */
  reset(): void {
    this.close();
    this.lastT = 0;
  }

  private start(s: ReinforceState, i: CycleInput, records: StimulusRecord[]): boolean {
    const st = i.states[s];
    const rate = st.rateHz;
    if (i.frameT === null || rate === null || !(rate > 0) || rate > this.p.maxRateHz) return false;
    const method: StimulusMethod = st.swellOnly ? 'isochronic' : i.settings.method;
    // The rate is the measured one to the hundredth, and stays put for this beat.
    const rateHz = Math.round(rate * 100) / 100;
    const strength = rateHz > this.p.gentleAboveHz ? 'light' : i.settings.strength;
    this.cur = { state: s, method, rateHz, strength };
    this.lastTaggedRateHz = rateHz;
    this.phase = 'on';
    this.onAt = i.now;
    this.endAt = this.p.onS;
    this.kept = true;
    records.push({ t: this.lastT, method, rate_hz: rateHz, depth: BEAT_PARAMS.strength[strength], state: s });
    return true;
  }

  private off(): StimulusRecord {
    const c = this.cur!;
    this.lastT += this.p.offGuardS;
    return { t: this.lastT, method: c.method, rate_hz: c.rateHz, depth: 0, state: c.state };
  }
}
