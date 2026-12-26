/**
 * Turning "run this program with these choices" into the concrete, storable description of a
 * session (SessionSpec): what to instantiate and what to give the runner. The spec is written
 * into the recording, so a replay rebuilds the same plan and the runner gives the same record.
 */
import {
  bestStrategy, deriveSeed, getProgram, planDiscoverySession, planProbeOrder,
  type BaselineSummary, type CheckIn, type InstantiateOptions, type Posture, type RunnerOptions, type UserProfile, type VarValue,
} from '../../training';
import type { MindConfig, SessionType } from '../../mind';
import type { BreathCustomTiming, BreathPatternId, SoundStateKey } from '../../audio/settings';

export interface ProgramRequest {
  programId: string;
  values?: Record<string, VarValue>;
  /** Overrides the profile's ladder level. */
  level?: number;
  /** Strategy for 'user_choice' blocks. */
  userStrategy?: string;
  posture?: Posture;
  checkIn?: CheckIn;
  /** Anchor to use for pairing and probe programs. */
  anchorId?: string;
}

export interface SessionSpec {
  kind: 'program' | 'free';
  programId: string | null;
  instantiate: InstantiateOptions | null;
  /** Everything the runner needs except frames. JSON-safe. */
  runner: RunnerOptions | null;
  /**
   * The calibration minute and mind index config (app/src/mind), fixed at session start from the
   * settings and the profile's Discovery baselines. Stored with the spec so a replay is identical.
   * Absent in recordings made before it existed (a replay then uses the defaults).
   */
  mind?: MindConfig | null;
  /** Session type for the per-type calibration switch; absent means free or program by `kind`. */
  sessionType?: SessionType | null;
  /** A headset session mode (Mind, Heart, Body, Breath, Focus, Timer): its length and breath pattern. */
  mode?: ModeSpec | null;
  /** The first session after the first run: no calibration minute, a fixed length, and guided cues. */
  firstRun?: boolean;
  /** A training session from the Train screen: the state it targets and its length. */
  train?: TrainSpec | null;
  /** Optional bounded length for a multi-state Free play session (seconds; null runs until stopped). */
  freeDurationS?: number | null;
}

/** One tap on a Train tile: the state to train and how long (null runs until stopped). */
export interface TrainRequest {
  target: SoundStateKey;
  durationS: number | null;
}
export type TrainSpec = TrainRequest;

/** A training session: a free session whose sound plays only the target state, for a set length. */
export function trainSessionSpec(req: TrainRequest): SessionSpec {
  const lim = MODE_DURATION_LIMITS_MIN;
  const durationS = req.durationS === null || !Number.isFinite(req.durationS) ? null : Math.round(Math.min(lim[1] * 60, Math.max(lim[0] * 60, req.durationS)));
  return { kind: 'free', programId: null, instantiate: null, runner: null, train: { target: req.target, durationS } };
}

/** The headset session modes started from the Sessions screen. */
export type SessionModeId = 'mind' | 'heart' | 'body' | 'breath' | 'focus' | 'timer';
export const SESSION_MODE_IDS: readonly SessionModeId[] = ['mind', 'heart', 'body', 'breath', 'focus', 'timer'];

/** Names of the headset session modes (the session title). */
export const MODE_NAMES: Record<SessionModeId, string> = { mind: 'Mind', heart: 'Heart', body: 'Body', breath: 'Breath', focus: 'Focus', timer: 'Timer' };

/** Durations offered, minutes. "Custom" takes any whole number of minutes from 1 to 180. */
export const MODE_DURATIONS_MIN: readonly number[] = [5, 10, 15, 20, 30];
export const MODE_DURATION_LIMITS_MIN = [1, 180] as const;

export interface ModeRequest {
  mode: SessionModeId;
  /** Session length, seconds; null runs until stopped. */
  durationS: number | null;
  /** Breath sessions: the pattern the guide and the engine's pacer follow. */
  breathPattern?: BreathPatternId;
  breathCustom?: BreathCustomTiming;
}

/** Stored in the spec (and so in the recording): what the mode was started with. */
export interface ModeSpec {
  mode: SessionModeId;
  durationS: number | null;
  breathPattern: BreathPatternId | null;
  breathCustom: BreathCustomTiming | null;
}

export function modeSessionSpec(req: ModeRequest): SessionSpec {
  const lim = MODE_DURATION_LIMITS_MIN;
  const durationS = req.durationS === null || !Number.isFinite(req.durationS) ? null : Math.round(Math.min(lim[1] * 60, Math.max(lim[0] * 60, req.durationS)));
  return {
    kind: 'free', programId: null, instantiate: null, runner: null,
    sessionType: req.mode,
    mode: {
      mode: req.mode,
      durationS,
      breathPattern: req.mode === 'breath' ? (req.breathPattern ?? 'resonance') : null,
      breathCustom: req.mode === 'breath' && req.breathPattern === 'custom' && req.breathCustom ? { ...req.breathCustom } : null,
    },
  };
}

function resolveState(state: string, values: Record<string, VarValue>): string {
  return state.replace(/\$\{(\w+)\}/g, (_m, name: string) => String(values[name] ?? ''));
}

/** Prior baselines for the runner from the profile's stored resting baselines (eyes closed first). */
export function priorBaselines(profile: UserProfile): Record<string, BaselineSummary> {
  const out: Record<string, BaselineSummary> = {};
  const order: Record<string, number> = { closed: 0, any: 1, open: 2 };
  const best: Record<string, number> = {};
  for (const [key, b] of Object.entries(profile.baselines)) {
    const field = key.slice(0, key.lastIndexOf('|'));
    const rank = order[b.eyes] ?? 3;
    if (best[field] === undefined || rank < best[field]) {
      best[field] = rank;
      const { at: _at, ...summary } = b;
      out[field] = summary;
    }
  }
  return out;
}

export interface PrepareContext {
  profile: UserProfile;
  startedAtIso: string;
  sessionId: string;
  headset: string | null;
  engine: { version: string | null; params: Record<string, number | string | boolean> | null };
}

export function prepareProgramSession(req: ProgramRequest, ctx: PrepareContext): SessionSpec {
  const program = getProgram(req.programId);
  if (!program) throw new Error(`unknown program '${req.programId}'`);
  const { profile } = ctx;
  const values: Record<string, VarValue> = {};
  for (const v of program.variables) values[v.id] = req.values?.[v.id] ?? v.default;
  const stateId = resolveState(program.state, values);
  const instantiate: InstantiateOptions = {
    values: req.values ?? {},
    level: program.ladder ? (req.level ?? profile.programs[program.id]?.level ?? 1) : undefined,
    bestStrategy: bestStrategy(profile, stateId),
    resonanceBpm: profile.resonance?.bpm,
  };
  if (req.userStrategy) instantiate.userStrategy = req.userStrategy;
  const seed = deriveSeed(profile.seed, `session:${profile.sessions.length}:${program.id}`);
  if (program.id === 'discovery_sampler') {
    instantiate.strategySlots = planDiscoverySession(profile).strategies;
  }
  if (program.id === 'anchor_probe') {
    const pairs = Number(values.probe_pairs ?? 3);
    instantiate.probeOrder = planProbeOrder(pairs, seed);
  }
  const signature = program.requires.signature || program.requires.anchor
    ? (profile.signatures.find((s) => s.state === stateId && s.status === 'reliable') ?? profile.signatures.find((s) => s.state === stateId) ?? null)
    : null;
  let anchor: RunnerOptions['anchor'] = null;
  if (program.requires.anchor) {
    const a = profile.anchors.find((x) => !x.retired && (req.anchorId ? x.id === req.anchorId : x.state === stateId));
    if (a) anchor = { id: a.id, controlId: a.control.id };
  }
  const runner: RunnerOptions = {
    sessionId: ctx.sessionId,
    userId: profile.userId,
    startedAt: ctx.startedAtIso,
    seed,
    priorBaselines: priorBaselines(profile),
    signature,
    anchor,
    ...(ctx.headset ? { headset: ctx.headset } : {}),
    ...(req.posture ? { posture: req.posture } : {}),
    ...(req.checkIn ? { checkIn: req.checkIn } : {}),
    ...(ctx.engine.version ? { engineVersion: ctx.engine.version } : {}),
    ...(ctx.engine.params ? { engineParams: ctx.engine.params } : {}),
  };
  return { kind: 'program', programId: program.id, instantiate, runner };
}

export function freeSessionSpec(opts: { first?: boolean; durationS?: number | null } = {}): SessionSpec {
  const lim = MODE_DURATION_LIMITS_MIN;
  const durationS = opts.durationS === undefined || opts.durationS === null || !Number.isFinite(opts.durationS)
    ? null
    : Math.round(Math.min(lim[1] * 60, Math.max(lim[0] * 60, opts.durationS)));
  const spec: SessionSpec = { kind: 'free', programId: null, instantiate: null, runner: null, ...(durationS !== null ? { freeDurationS: durationS } : {}) };
  return opts.first ? { ...spec, firstRun: true } : spec;
}

export function newSessionId(now: Date, random: () => number, programId: string | null): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').slice(0, 15);
  const salt = Math.floor(random() * 36 ** 4).toString(36).padStart(4, '0');
  return `s_${stamp}_${programId ?? 'free'}_${salt}`;
}
