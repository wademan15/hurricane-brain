/**
 * Sleep nights on the device ('sleepNights' store of the local database). Nothing leaves the
 * device unless the person exports a night.
 */
import type { KvBackend } from '../storage/backend';
import type { SleepNight } from './session';
import type { SleepStage } from './types';

/** A short row for lists, so the history does not load every epoch of every night. */
export interface SleepNightSummary {
  id: string;
  profileId: string;
  startedAt: string;
  endedAt: string | null;
  score: number | null;
  timeAsleepS: number | null;
}

export class SleepStore {
  private readonly kv: KvBackend;
  constructor(kv: KvBackend) {
    this.kv = kv;
  }
  async save(n: SleepNight): Promise<void> {
    await this.kv.put('sleepNights', n.id, n);
  }
  async get(id: string): Promise<SleepNight | null> {
    return (await this.kv.get<SleepNight>('sleepNights', id)) ?? null;
  }
  async delete(id: string): Promise<void> {
    await this.kv.delete('sleepNights', id);
  }
  /** Nights, newest first; one person's when a profile id is given. */
  async list(profileId?: string): Promise<SleepNightSummary[]> {
    const all = await this.kv.getAll<SleepNight>('sleepNights');
    return all
      .filter((n) => profileId === undefined || n.profileId === profileId)
      .sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0))
      .map((n) => ({ id: n.id, profileId: n.profileId, startedAt: n.startedAt, endedAt: n.endedAt, score: n.results.score.v, timeAsleepS: n.results.timeAsleepS.v }));
  }
  /**
   * The person's usual sleeping heart rate from earlier nights: the median of their nightly
   * averages (at least 3 nights), or null.
   */
  async usualHr(profileId: string): Promise<number | null> {
    const all = (await this.kv.getAll<SleepNight>('sleepNights')).filter((n) => n.profileId === profileId);
    const xs = all.map((n) => n.results.hrAvg.v).filter((v): v is number => v !== null).sort((a, b) => a - b);
    if (xs.length < 3) return null;
    const m = xs.length >> 1;
    return xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2;
  }
}

const STAGE_CODE: Record<SleepStage, string> = { wake: 'W', light: 'L', deep: 'D', rem: 'R' };

/** One night as CSV: one row per epoch (features and stages). Empty cell = not measured. */
export function sleepNightCsv(n: SleepNight): string {
  const cell = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : String(v));
  const head = [
    't0_s', 't1_s', 'stage', 'confidence', 'why', 'online_stage', 'valid_frac',
    'frontal_sw_db', 'frontal_delta_db', 'frontal_theta_db', 'frontal_alpha_db', 'frontal_sigma_db', 'frontal_beta_db',
    'temporal_sw_db', 'temporal_delta_db', 'temporal_theta_db', 'temporal_alpha_db', 'temporal_sigma_db', 'temporal_beta_db',
    'spindle_frac_frontal', 'spindle_frac_temporal', 'kc_count', 'eye_move_frac', 'blink_frac', 'muscle_frac', 'motion_frac', 'emg_db',
    'hr_bpm', 'rmssd_ms', 'movement', 'still_frac', 'position',
  ];
  const lines = [
    `# Hurricane Brain sleep night ${n.id}, started ${n.startedAt}. Stages are an estimate from a consumer headset, not a medical sleep test.`,
    `# params ${n.paramsId}; score ${n.results.score.v ?? ''} (${n.results.score.why})`,
    head.join(','),
  ];
  n.epochs.forEach((e, k) => {
    const s = n.staged[k];
    const o = n.online[k];
    lines.push([
      e.t0, e.t1, s?.stage ? STAGE_CODE[s.stage] : '', s?.confidence, s?.why, o?.stage ? STAGE_CODE[o.stage] : '', e.validFrac,
      e.frontal.swDb, e.frontal.deltaDb, e.frontal.thetaDb, e.frontal.alphaDb, e.frontal.sigmaDb, e.frontal.betaDb,
      e.temporal.swDb, e.temporal.deltaDb, e.temporal.thetaDb, e.temporal.alphaDb, e.temporal.sigmaDb, e.temporal.betaDb,
      e.frontal.spindleFrac, e.temporal.spindleFrac, e.frontal.kcCount ?? e.temporal.kcCount, e.eyeMoveFrac, e.blinkFrac, e.muscleFrac, e.motionFrac, e.emgDb,
      e.hrBpm, e.rmssdMs, e.movement, e.stillFrac, e.position,
    ].map(cell).join(','));
  });
  return lines.join('\n') + '\n';
}
