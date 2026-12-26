/**
 * Headset feedback adapter: engine frames, the mind tracker and the sleep adapter in, the sound
 * layer's `FeedbackInputs` out (app/src/audio, "Headset feedback"). Also the session-mode to
 * sound-settings mapping and the breath pacer pattern the engine is given.
 *
 * Measured or null: every input is a measured value from a frame or the mind view, mapped to the
 * sound's 0..1 ranges, or null. Nothing is held: a heart frame older than `heartFreshS` gives null
 * heart, body, breath and focus inputs. Deterministic: the tracker is fed frames in order and
 * builds inputs at frame times, so a replay builds the same inputs.
 *
 * Every reward and recovery event is emitted once: the tracker keeps the (source, kind, t) of each
 * event it has emitted and drops repeats.
 */
import type { AudioSettingsPatch, BreathCustomTiming, BreathPatternId, FeedbackMode, SoundscapeId } from '../../audio/settings';
import { SLEEP_MIX, SOUNDSCAPE_IDS } from '../../audio/settings';
import { breathTiming, type BreathTiming } from '../../audio/breath-pacer';
import type { FeedbackEvent, FeedbackEventKind, FeedbackInputs, SleepFeedback } from '../../audio/feedback-types';
import type { Frame, HeartFrame, Measured } from '../../engine/frames';
import type { MindEvent, MindView, SessionType } from '../../mind';
import type { ModeSpec } from './plan';

/**
 * Provisional numbers of the adapter (mirror into the spec section 14 table).
 *  movementStillLevel / movementFullLevel: body.level (acc mg + gyro deg/s) mapped on a log scale
 *    to movement 0 at or below the first and 1 at or above the second. 3 is under the engine's
 *    absolute "still" entry level (6); 60 is a clear head movement.
 *  heartFreshS: a heart frame older than this (session seconds) gives null inputs.
 *  beatFreshS: heartBeats is true while the latest measured beat is at most this old.
 *  intervalS: inputs are built at most this often (frame time).
 */
export const FEEDBACK_INPUT_PARAMS = {
  movementStillLevel: 3,
  movementFullLevel: 60,
  heartFreshS: 3,
  beatFreshS: 3,
  intervalS: 1,
} as const;

const mv = (m: Measured | null | undefined): number | null => (m && m.v !== null && Number.isFinite(m.v) ? m.v : null);
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/** body.level to 0..1 movement (log scale between the two declared levels), or null. */
export function movement01(level: number | null, p: { movementStillLevel: number; movementFullLevel: number } = FEEDBACK_INPUT_PARAMS): number | null {
  if (level === null || !Number.isFinite(level)) return null;
  if (level <= p.movementStillLevel) return 0;
  return clamp01(Math.log(level / p.movementStillLevel) / Math.log(p.movementFullLevel / p.movementStillLevel));
}

/** Which reward and recovery kinds a session plays, by its type (and, for free sessions, the feedback mode). */
export function eventKindsFor(sessionType: SessionType, feedbackMode: FeedbackMode): ReadonlySet<FeedbackEventKind> {
  switch (sessionType) {
    case 'mind': return new Set(['calm']);
    case 'heart': return new Set(['heart']);
    case 'body': return new Set(['still']);
    case 'breath': return new Set(['breath']);
    case 'focus': return new Set(['focus']);
    case 'timer':
    case 'sleep': return new Set();
    default:
      switch (feedbackMode) {
        case 'mind': return new Set(['calm']);
        case 'heart': return new Set(['heart']);
        case 'body': return new Set(['still']);
        case 'breath': return new Set(['breath']);
        case 'combined': return new Set(['calm', 'still', 'heart', 'focus']);
        default: return new Set();
      }
  }
}

export interface TaggedEvent extends FeedbackEvent {
  type: 'reward' | 'recovery';
  /** Where it came from, for the once-only key. */
  source: 'mind' | 'body' | 'hr' | 'optics';
}

/** Reward and recovery events carried by one heart frame (body, heart rate zone, optics focus). Pure. */
export function heartFrameEvents(f: HeartFrame): TaggedEvent[] {
  const out: TaggedEvent[] = [];
  for (const e of f.body?.events ?? []) {
    if (e.kind === 'reward') out.push({ kind: 'still', t: e.t, type: 'reward', source: 'body' });
    else if (e.kind === 'recovery') out.push({ kind: 'still', t: e.t, type: 'recovery', source: 'body' });
  }
  for (const e of f.hr_zone?.events ?? []) {
    // A new session low counts as a heart reward (Muse: birds for a new or sustained low rate).
    if (e.kind === 'reward' || e.kind === 'new_low') out.push({ kind: 'heart', t: e.t, type: 'reward', source: 'hr' });
    else if (e.kind === 'recovery') out.push({ kind: 'heart', t: e.t, type: 'recovery', source: 'hr' });
  }
  for (const e of f.optics?.focus.events ?? []) {
    out.push({ kind: 'focus', t: e.t, type: e.kind === 'boost' ? 'reward' : 'recovery', source: 'optics' });
  }
  return out;
}

/** A mind event as a feedback event, or null. Pure. */
export function mindFeedbackEvent(e: MindEvent): TaggedEvent | null {
  if (e.kind === 'reward') return { kind: 'calm', t: e.t, type: 'reward', source: 'mind' };
  if (e.kind === 'recovery') return { kind: 'calm', t: e.t, type: 'recovery', source: 'mind' };
  return null;
}

export interface FeedbackSnapshot {
  /** Session time (frame clock) the inputs refer to. */
  t: number;
  mind: MindView | null;
  /** Latest heart frame, or null. */
  heart: HeartFrame | null;
  /** Time of the latest measured beat, or null. */
  lastBeatT: number | null;
  sleep: SleepFeedback | null;
  /** Focus sessions: the optics focus level drives the soundscape in place of the mind index. */
  focusDrivesIndex: boolean;
}

/** Inputs for the sound from one snapshot and the events to play. Pure and deterministic. */
export function feedbackInputs(s: FeedbackSnapshot, events: readonly TaggedEvent[] = [], p = FEEDBACK_INPUT_PARAMS): FeedbackInputs {
  const h = s.heart && s.t - s.heart.t <= p.heartFreshS ? s.heart : null;
  const body = h?.body;
  let mindIndex: number | null;
  let mindZone: FeedbackInputs['mindZone'];
  if (s.focusDrivesIndex) {
    const lvl = mv(h?.optics?.focus.level);
    mindIndex = lvl === null ? null : clamp01(lvl / 100);
    mindZone = null;
  } else {
    mindIndex = s.mind ? mv(s.mind.calm01) : null;
    mindZone = s.mind?.phase === 'tracking' ? s.mind.zone : null;
  }
  const hasBeats = !!h && h.source !== 'none' && s.lastBeatT !== null && s.t - s.lastBeatT <= p.beatFreshS;
  const toEv = (e: TaggedEvent): FeedbackEvent => ({ kind: e.kind, t: e.t });
  return {
    t: s.t,
    mindIndex,
    mindZone,
    stillness: mv(body?.stillness),
    movement: movement01(mv(body?.level), p),
    heartBpm: h ? mv(h.hr_bpm) : null,
    heartRelative: mv(h?.hr_zone?.delta_bpm),
    heartBeats: h ? hasBeats : null,
    breathHarmony: mv(h?.respiration?.harmony),
    rewards: events.filter((e) => e.type === 'reward').map(toEv),
    recoveries: events.filter((e) => e.type === 'recovery').map(toEv),
    sleep: s.sleep,
  };
}

/**
 * Stateful, deterministic collector: frames and mind events in, inputs out about once a second.
 * `build` drains the events gathered since the last build; each event is emitted once.
 */
export class FeedbackTracker {
  private heart: HeartFrame | null = null;
  private lastBeatT: number | null = null;
  private pending: TaggedEvent[] = [];
  private seen = new Set<string>();
  private sleep: SleepFeedback | null = null;
  private lastBuildT = -Infinity;
  private readonly kinds: ReadonlySet<FeedbackEventKind>;
  private readonly focusDrivesIndex: boolean;

  constructor(opts: { kinds: ReadonlySet<FeedbackEventKind>; focusDrivesIndex?: boolean }) {
    this.kinds = opts.kinds;
    this.focusDrivesIndex = !!opts.focusDrivesIndex;
  }

  private add(e: TaggedEvent | null): void {
    if (!e || !this.kinds.has(e.kind)) return;
    const key = `${e.source}|${e.type}|${e.t}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.pending.push(e);
  }

  pushFrame(f: Frame): void {
    if (f.kind !== 'heart') return;
    this.heart = f;
    for (const b of f.beats) if (this.lastBeatT === null || b.t > this.lastBeatT) this.lastBeatT = b.t;
    for (const e of heartFrameEvents(f)) this.add(e);
  }

  pushMind(e: MindEvent): void {
    this.add(mindFeedbackEvent(e));
  }

  setSleep(s: SleepFeedback | null): void {
    this.sleep = s;
  }

  /** True when inputs are due at frame time t (at most once per `intervalS`). */
  due(t: number): boolean {
    return t - this.lastBuildT >= FEEDBACK_INPUT_PARAMS.intervalS;
  }

  build(t: number, mind: MindView | null): FeedbackInputs {
    this.lastBuildT = t;
    const events = this.pending.splice(0);
    return feedbackInputs({ t, mind, heart: this.heart, lastBeatT: this.lastBeatT, sleep: this.sleep, focusDrivesIndex: this.focusDrivesIndex }, events);
  }
}

// ---- session modes -> sound settings ------------------------------------------------------------

/**
 * The sound settings a session type sets on top of the person's own feedback settings.
 * Free sessions and programs keep the person's choice.
 */
export function modeAudioPatch(sessionType: SessionType, mode: ModeSpec | null, userInvert = false): AudioSettingsPatch {
  switch (sessionType) {
    // The person's own choice (the mixer's "At target") decides whether calm quiets or blooms.
    case 'mind': return { feedback: { mode: 'mind', mindInvert: userInvert } };
    // A training program: its own reward drives the sound, so each program is heard as itself. The
    // soundscape glides with the shortest declared activity time constant (1 s, the settings floor),
    // so the reward is heard within about a second while the change stays a glide, never a step.
    case 'program': return { feedback: { mode: 'program', activityTauS: 1 } };
    case 'heart': return { feedback: { mode: 'heart' } };
    case 'body': return { feedback: { mode: 'body' } };
    case 'breath': {
      const pattern = mode?.breathPattern ?? 'resonance';
      return { feedback: { mode: 'breath' }, breathGuide: { pattern, ...(mode?.breathCustom ? { custom: mode.breathCustom } : {}) } };
    }
    // Focus: the optics focus level takes the mind index's place, and a rising level fills the soundscape out.
    // The person's "At target" choice flips it, as it does everywhere else.
    case 'focus': return { feedback: { mode: 'mind', mindInvert: !userInvert } };
    case 'timer': return { feedback: { outputMode: 'tracking_only' } };
    // Sleep: the soundscape follows the movement sensor (calm while lying still), and fades with sleep.
    // Its layers sit at a night's level (SLEEP_MIX).
    case 'sleep': {
      const { calmLevel, ...mix } = SLEEP_MIX;
      return { feedback: { mode: 'body', calmLevel, mix } };
    }
    default: return {};
  }
}

/** The engine's pacer pattern [in, hold, out, hold] in seconds, from the guide's timing. */
export function pacerPattern(t: BreathTiming): [number, number, number, number] {
  return [t.inS, t.holdInS, t.outS, t.holdOutS];
}

/** The breath timing a breath session plays: its own pattern, else the person's breath settings. */
export function breathTimingFor(pattern: BreathPatternId, custom: BreathCustomTiming | null | undefined, bpm: number): BreathTiming {
  return breathTiming({ pattern, bpm, ...(custom ? { custom } : {}) });
}

/** A sleep soundscape id (app/src/sleep/ui/labels.ts) as the sound layer's id; unknown ids play silence. */
export function sleepSoundscapeId(id: string): SoundscapeId {
  return (SOUNDSCAPE_IDS as readonly string[]).includes(id) ? (id as SoundscapeId) : 'silence';
}
