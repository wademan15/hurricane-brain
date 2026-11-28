/**
 * TEST ONLY. Heart frames carrying the headset blocks (body, position, respiration, heart rate
 * zone, optics), shaped exactly like the engine's (engine/frames.ts), for wiring tests.
 */
import type { HeartFrame, Measured, Optics, OpticsEvent, PositionLabel, ZoneEvent } from '../../engine/frames';
import { heartFrame } from '../../training/test-fixtures';

const M = (v: number | null, why: Measured['why'] = 'ok'): Measured => ({ v, se: null, why: v === null ? (why === 'ok' ? 'not_available' : why) : 'ok' });
const N = (): Measured => ({ v: null, se: null, why: 'not_available' });

export interface HeadsetOpts {
  hr?: number | null;
  beats?: number[];
  source?: HeartFrame['source'];
  ppgQuality?: number | null;
  level?: number | null;
  stillness?: number | null;
  still?: boolean;
  bodyEvents?: ZoneEvent[];
  hrDelta?: number | null;
  hrEvents?: ZoneEvent[];
  hrZone?: 'low' | 'neutral' | 'high' | null;
  breathBpm?: number | null;
  harmony?: number | null;
  position?: PositionLabel | null;
  pitch?: number | null;
  focus?: number | null;
  focusEvents?: OpticsEvent[];
  focusScore?: number | null;
  spo2?: number | null;
  optics?: boolean;
  bodyTotals?: { measured_s: number; still_s: number; relaxed_s: number; neutral_s: number; active_s: number; recoveries: number; rewards: number };
  hrTotals?: { low_s: number; neutral_s: number; high_s: number; recoveries: number; rewards: number; low: number | null; high: number | null; mean: number | null };
}

export function headsetHeart(t: number, o: HeadsetOpts = {}): HeartFrame {
  const base = heartFrame(t, { hr: o.hr === undefined ? 62 : o.hr });
  const bt = o.bodyTotals ?? { measured_s: 0, still_s: 0, relaxed_s: 0, neutral_s: 0, active_s: 0, recoveries: 0, rewards: 0 };
  const ht = o.hrTotals ?? { low_s: 0, neutral_s: 0, high_s: 0, recoveries: 0, rewards: 0, low: null, high: null, mean: null };
  const f: HeartFrame = {
    ...base,
    source: o.source ?? 'headset_ppg',
    beats: (o.beats ?? []).map((bt0) => ({ t: bt0, ibi_ms: 1000, flagged: false })),
    ppg_quality: o.ppgQuality === undefined ? M(0.8) : M(o.ppgQuality, 'artifact'),
    ppg_channel: 0,
    motion: { present: true, gated: false, gated_s_60: 0 },
    body: {
      second_t: t, level: M(o.level === undefined ? 4 : o.level), acc_mg: M(2), gyro_dps: M(2), calibration_level: M(4),
      stillness: M(o.stillness === undefined ? 0.8 : o.stillness), zone: 'relaxed', zone_for_s: 5, still: o.still ?? true, still_for_s: 5,
      ...bt, events: o.bodyEvents ?? [], tremor_mg: N(),
    },
    position: { pitch_deg: M(o.pitch === undefined ? 5 : o.pitch), roll_deg: M(0), label: o.position === undefined ? 'upright' : o.position, label_for_s: 10, totals_s: { upright: 10, back: 0, left: 0, right: 0, front: 0 } },
    respiration: {
      accel_bpm: M(o.breathBpm === undefined ? 6 : o.breathBpm), accel_phase: M(0), accel_quality: M(0.8), accel_amp_mg: M(1), heart_bpm: N(),
      bpm: M(o.breathBpm === undefined ? 6 : o.breathBpm), phase: M(0), source: 'accel', phase_source: 'accel', agree: null, pacer: null,
      harmony: M(o.harmony === undefined ? null : o.harmony), harmony_band: o.harmony == null ? null : o.harmony >= 0.9 ? 'high' : o.harmony >= 0.5 ? 'medium' : 'low',
    },
    hr_zone: {
      calibration_bpm: M(64), delta_bpm: M(o.hrDelta === undefined ? -2 : o.hrDelta), zone: o.hrZone === undefined ? 'low' : o.hrZone, zone_for_s: 3,
      session_low_bpm: M(ht.low), session_high_bpm: M(ht.high), session_mean_bpm: M(ht.mean),
      low_s: ht.low_s, neutral_s: ht.neutral_s, high_s: ht.high_s, recoveries: ht.recoveries, rewards: ht.rewards, events: o.hrEvents ?? [],
    },
    pulse_leak: [],
    rsa_bpm: N(),
  };
  if (o.optics || o.focus !== undefined || o.spo2 !== undefined || o.focusEvents || o.focusScore !== undefined) f.optics = optics(o);
  return f;
}

function optics(o: HeadsetOpts): Optics {
  const side = { hbo_um: M(0.2), hbr_um: M(-0.1), hbt_um: M(0.1), hbo_deep_um: N() };
  return {
    layout: 'athena16', ambient_subtracted: true, motion: false,
    baseline: { state: 'set', source: 'marked', t0: 0, t1: 60 },
    sites: [], left: side, right: side, hbo_um: M(0.2), hbr_um: M(-0.1), asymmetry_um: M(0),
    focus: {
      level: M(o.focus === undefined ? null : o.focus), z: M(0.5), active: false, for_s: 0, boosts: 0, recoveries: 0,
      score: M(o.focusScore === undefined ? null : o.focusScore), events: o.focusEvents ?? [],
    },
    spo2: { pct: M(o.spo2 === undefined ? null : o.spo2), ratio: N(), perfusion_pct: N(), quality: N(), site: null },
    mayer_share: N(), mayer_hz: N(), nvc: [],
  };
}
