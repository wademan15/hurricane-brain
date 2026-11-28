/**
 * User settings of the calibration minute and the mind index (stored as `settings.calibration`
 * and `settings.mind` in AppSettings). Every choice has a default; `normalize*` fills anything
 * missing or out of range, so settings saved by an older version load safely.
 */

/** Session types the calibration minute can be turned on or off for. */
export type SessionType = 'free' | 'program' | 'mind' | 'heart' | 'body' | 'breath' | 'focus' | 'timer' | 'sleep';
export const SESSION_TYPES: SessionType[] = ['free', 'program', 'mind', 'heart', 'body', 'breath', 'focus', 'timer', 'sleep'];

export interface CalibrationSettings {
  /** Length of the calibration minute, s (30 to 120). */
  lengthS: number;
  /** On or off for each session type. */
  byType: Record<SessionType, boolean>;
  /** Eyes during calibration: chooses which stored Discovery baseline it is compared with. */
  eyes: 'closed' | 'open';
  /** "Differs a lot from your usual": today's level is this many of your usual SDs away (0.5 to 4). */
  differenceSd: number;
}

export interface MindSettings {
  /** Compute the mind index (calm, neutral, active). */
  enabled: boolean;
  /** How far above the calibration level counts as calm, in calibration-scale units (0.2 to 1.5). Active mirrors it. */
  calmThresholdZ: number;
  /** Seconds of sustained calm before a reward event (2 to 30; Muse gives birds after 5). */
  rewardAfterS: number;
  /** While calm continues, another reward every this many seconds (0 = one per calm stretch; up to 60). */
  rewardRepeatS: number;
}

export const DEFAULT_CALIBRATION_SETTINGS: CalibrationSettings = {
  lengthS: 60,
  byType: { free: true, program: false, mind: true, heart: true, body: true, breath: true, focus: true, timer: false, sleep: false },
  eyes: 'closed',
  differenceSd: 1.5,
};

export const DEFAULT_MIND_SETTINGS: MindSettings = {
  enabled: true,
  calmThresholdZ: 0.5,
  rewardAfterS: 5,
  rewardRepeatS: 10,
};

export const CALIBRATION_LIMITS = { lengthS: [30, 120], differenceSd: [0.5, 4] } as const;
export const MIND_LIMITS = { calmThresholdZ: [0.2, 1.5], rewardAfterS: [2, 30], rewardRepeatS: [0, 60] } as const;

function num(v: unknown, def: number, [lo, hi]: readonly [number, number]): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def;
}

/** Defaults for anything missing or invalid. Pure; safe to run on its own output. */
export function normalizeCalibrationSettings(s: Partial<CalibrationSettings> | null | undefined): CalibrationSettings {
  const d = DEFAULT_CALIBRATION_SETTINGS;
  const byType = { ...d.byType };
  for (const t of SESSION_TYPES) if (typeof s?.byType?.[t] === 'boolean') byType[t] = s.byType[t];
  return {
    lengthS: num(s?.lengthS, d.lengthS, CALIBRATION_LIMITS.lengthS),
    byType,
    eyes: s?.eyes === 'open' ? 'open' : 'closed',
    differenceSd: num(s?.differenceSd, d.differenceSd, CALIBRATION_LIMITS.differenceSd),
  };
}

export function normalizeMindSettings(s: Partial<MindSettings> | null | undefined): MindSettings {
  const d = DEFAULT_MIND_SETTINGS;
  return {
    enabled: typeof s?.enabled === 'boolean' ? s.enabled : d.enabled,
    calmThresholdZ: num(s?.calmThresholdZ, d.calmThresholdZ, MIND_LIMITS.calmThresholdZ),
    rewardAfterS: num(s?.rewardAfterS, d.rewardAfterS, MIND_LIMITS.rewardAfterS),
    rewardRepeatS: num(s?.rewardRepeatS, d.rewardRepeatS, MIND_LIMITS.rewardRepeatS),
  };
}
