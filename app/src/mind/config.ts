/**
 * Building a MindConfig at session start from the settings and the person's stored Discovery
 * baselines. The config is stored in the session spec, so a replay uses exactly the same one.
 */
import type { UserProfile } from '../training';
import { MIND_PARAMS, MIND_PARAMS_VERSION } from './params';
import {
  DEFAULT_CALIBRATION_SETTINGS, DEFAULT_MIND_SETTINGS, normalizeCalibrationSettings, normalizeMindSettings,
  type CalibrationSettings, type MindSettings, type SessionType,
} from './settings';
import type { CalMeasure, MindConfig, ProfileBaselineRef } from './types';

/** Profile field path of each calibration measure (the training layer's field names). */
export const PROFILE_FIELDS: Record<Exclude<CalMeasure, 'mind'>, string> = {
  alpha: 'spectra[temporal].bands.alpha.above_bg_db',
  theta: 'spectra[temporal].bands.theta.above_bg_db',
  beta: 'spectra[temporal].bands.beta.above_bg_db',
  emg: 'quality[*].emg_db',
  hr: 'heart.hr_bpm',
  breath: 'heart.breath_bpm',
  movement: 'body.movement',
};

type Baselines = UserProfile['baselines'];

/** The stored baseline of a field, preferring the calibration's eye condition, then 'any', then the other. */
export function pickProfileBaseline(baselines: Baselines | null | undefined, field: string, eyes: 'open' | 'closed'): ProfileBaselineRef | null {
  if (!baselines) return null;
  const order: ('open' | 'closed' | 'any')[] = eyes === 'closed' ? ['closed', 'any', 'open'] : ['open', 'any', 'closed'];
  for (const e of order) {
    const b = baselines[`${field}|${e}`];
    if (b && Number.isFinite(b.mean) && Number.isFinite(b.sd)) return { field, mean: b.mean, sd: b.sd, n: b.n, eyes: e, at: b.at ?? null };
  }
  return null;
}

export function profileRefs(baselines: Baselines | null | undefined, eyes: 'open' | 'closed'): Partial<Record<CalMeasure, ProfileBaselineRef>> {
  const out: Partial<Record<CalMeasure, ProfileBaselineRef>> = {};
  for (const [m, field] of Object.entries(PROFILE_FIELDS) as [Exclude<CalMeasure, 'mind'>, string][]) {
    const r = pickProfileBaseline(baselines, field, eyes);
    if (r) out[m] = r;
  }
  return out;
}

/**
 * The session type of a session as the app starts it today. Free sessions and program sessions
 * exist now; the mind, heart, body, breath, timer and sleep modes pass their own type when they
 * are added (the setting already has a switch for each).
 */
export function sessionTypeOf(spec: { kind: 'program' | 'free'; sessionType?: SessionType | null }): SessionType {
  return spec.sessionType ?? (spec.kind === 'free' ? 'free' : 'program');
}

export function mindConfigFor(args: {
  sessionType: SessionType;
  calibration?: Partial<CalibrationSettings> | null;
  mind?: Partial<MindSettings> | null;
  profile?: Pick<UserProfile, 'baselines'> | null;
}): MindConfig {
  const cal = normalizeCalibrationSettings(args.calibration ?? DEFAULT_CALIBRATION_SETTINGS);
  const mind = normalizeMindSettings(args.mind ?? DEFAULT_MIND_SETTINGS);
  return {
    version: MIND_PARAMS_VERSION,
    params: { ...MIND_PARAMS },
    sessionType: args.sessionType,
    calibration: { on: cal.byType[args.sessionType], lengthS: cal.lengthS, differenceSd: cal.differenceSd, eyes: cal.eyes },
    mind,
    profile: profileRefs(args.profile?.baselines, cal.eyes),
  };
}
