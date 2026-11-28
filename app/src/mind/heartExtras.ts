/**
 * Heart-frame fields that package A (headset heart, breath and body) adds to `HeartFrame`.
 * They are not in `engine/frames.ts` on this branch, so this code reads them as optional fields
 * of these ASSUMED shapes. The lead aligns these with A's final schema at merge; every reader
 * goes through `heartExtras()` below, so a rename is a one-file change.
 *
 *   ppg_quality?:    Measured   0..1, best PPG channel (A.2)
 *   ppg_channel?:    number | string | null (A.2; read for display only)
 *   body?: {                    (A.4)
 *     movement:  Measured       per-second movement level (unit chosen by A; only compared with itself)
 *     stillness: Measured       0..1 relative to the calibration minute
 *     still:     boolean | null true while still (hysteresis and dwell done by A); null when not measured
 *     recoveries?: number       active back to still, counted by A since the session start
 *   }
 *   breath_harmony?: Measured   0..1, how closely measured breath follows the pacer (A.5);
 *                               bands low < 0.5, medium 0.5..0.9, high >= 0.9
 *   breath_bpm_fused?: Measured fused breath rate (A.5); if absent `breath_bpm` is used
 *
 * If A ships a separate BodyFrame kind instead of `body`, adapt `heartExtras` (or add a
 * `bodyFromFrame`) and nothing else here changes.
 */
import type { HeartFrame, Measured } from '../engine/frames';

export interface AssumedBody {
  movement?: Measured;
  stillness?: Measured;
  still?: boolean | null;
  recoveries?: number;
}

export interface AssumedHeartExtras {
  ppg_quality?: Measured;
  ppg_channel?: number | string | null;
  body?: AssumedBody;
  breath_harmony?: Measured;
  breath_bpm_fused?: Measured;
}

const isMeasured = (m: unknown): m is Measured => typeof m === 'object' && m !== null && 'v' in m && 'why' in m;

/** The optional extras of a heart frame, each undefined when the frame does not carry it. */
export function heartExtras(f: HeartFrame): AssumedHeartExtras {
  // Package A's real fields: body.level (movement), body.stillness, body.still, body.recoveries,
  // respiration.harmony and respiration.bpm (fused). The older assumed names are still accepted.
  const x = f as unknown as Omit<HeartFrame, 'body'> & AssumedHeartExtras & { body?: AssumedBody & { level?: Measured } };
  const raw = x.body && typeof x.body === 'object' ? x.body : undefined;
  const body = raw ? { ...raw, movement: raw.movement ?? raw.level } : undefined;
  const resp = f.respiration;
  const harmony = x.breath_harmony ?? resp?.harmony;
  const fused = x.breath_bpm_fused ?? resp?.bpm;
  return {
    ppg_quality: isMeasured(x.ppg_quality) ? x.ppg_quality : undefined,
    ppg_channel: x.ppg_channel ?? undefined,
    body: body
      ? {
          movement: isMeasured(body.movement) ? body.movement : undefined,
          stillness: isMeasured(body.stillness) ? body.stillness : undefined,
          still: typeof body.still === 'boolean' ? body.still : body.still === null ? null : undefined,
          recoveries: typeof body.recoveries === 'number' ? body.recoveries : undefined,
        }
      : undefined,
    breath_harmony: isMeasured(harmony) ? harmony : undefined,
    breath_bpm_fused: isMeasured(fused) ? fused : undefined,
  };
}

/** A finite measured value, or null. */
export function mv(m: Measured | null | undefined): number | null {
  return m && m.v !== null && Number.isFinite(m.v) ? m.v : null;
}
