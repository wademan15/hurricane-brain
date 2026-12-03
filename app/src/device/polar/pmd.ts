/**
 * Polar Measurement Data (PMD) service: the H10's raw ECG stream (130 Hz, microvolts).
 *
 * Published by Polar in its BLE SDK (github.com/polarofficial/polar-ble-sdk, technical
 * documentation "Polar Measurement Data specification"):
 * - Service fb005c80-02e7-f387-1cad-8acd2d8df0c8; control point ...5c81 (write, indicate);
 *   data ...5c82 (notify).
 * - Start ECG: op 0x02, type 0x00 (ECG), setting 0x00 sample rate (1 value, 130), setting 0x01
 *   resolution (1 value, 14 bits).
 * - Data frame: byte 0 measurement type (0x00 ECG), bytes 1-8 sensor timestamp (uint64 LE, ns,
 *   the time of the last sample), byte 9 frame type (0x00: samples as signed 24-bit LE, uV).
 *
 * The ECG is recorded for calibration only; heart rate and intervals still come from the
 * standard Heart Rate Service.
 */
export const PMD_SERVICE = 'fb005c80-02e7-f387-1cad-8acd2d8df0c8';
export const PMD_CONTROL_UUID = 'fb005c81-02e7-f387-1cad-8acd2d8df0c8';
export const PMD_DATA_UUID = 'fb005c82-02e7-f387-1cad-8acd2d8df0c8';
/** Char codes as `charCode` gives them. */
export const PMD_CONTROL = 0x5c81;
export const PMD_DATA = 0x5c82;
export const ECG_RATE_HZ = 130;

export const PMD_START_ECG = new Uint8Array([0x02, 0x00, 0x00, 0x01, ECG_RATE_HZ, 0x00, 0x01, 0x01, 0x0e, 0x00]);

export interface EcgFrame {
  /** Sensor timestamp of the last sample, ns, as a decimal string (it exceeds 2^53). */
  sensorNs: string;
  uv: number[];
}

/** Decode one PMD data notification; null when it is not an uncompressed ECG frame. */
export function parseEcgFrame(d: Uint8Array): EcgFrame | null {
  if (d.length < 10 || d[0] !== 0x00 || d[9] !== 0x00) return null;
  let ns = 0n;
  for (let i = 8; i >= 1; i--) ns = (ns << 8n) | BigInt(d[i]);
  const uv: number[] = [];
  for (let o = 10; o + 2 < d.length; o += 3) {
    let v = d[o] | (d[o + 1] << 8) | (d[o + 2] << 16);
    if (v & 0x800000) v -= 0x1000000;
    uv.push(v);
  }
  return { sensorNs: ns.toString(), uv };
}
