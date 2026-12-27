/**
 * Turns raw Bluetooth captures of a real Muse S Athena, as OpenMuse writes them (one
 * `ISO time<TAB>characteristic<TAB>hex` line per notification), into `.muse.jsonl` through the
 * app's own decoder and recorder encoder, for crates/hb-replay. Runs only when HB_OPENMUSE_IN is set:
 *
 *   HB_OPENMUSE_IN=a.txt,b.txt HB_OPENMUSE_OUT=/some/dir pnpm exec vitest run e2e/openmuse-to-jsonl.test.ts
 *
 * The captures are other people's recordings: keep them, and the output, out of the repository.
 */
import { createReadStream, createWriteStream, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { describe, expect, it } from 'vitest';
import { MuseJsonlEncoder, RECORDER_HSI } from '../src/device/jsonl/encoder';
import { DeviceSlot } from '../src/device/types';

const IN = process.env.HB_OPENMUSE_IN;
const OUT = process.env.HB_OPENMUSE_OUT ?? '.';

describe.skipIf(!IN)('OpenMuse captures to muse.jsonl', () => {
  it.each((IN ?? '').split(','))('%s', async (file) => {
    mkdirSync(OUT, { recursive: true });
    const name = basename(file).replace(/\.txt$/, '');
    const out = createWriteStream(join(OUT, `${name}.muse.jsonl`));
    let eeg = 0;
    const enc = new MuseJsonlEncoder(0, (r) => {
      if (r.type === 'eeg') eeg++;
      out.write(`${JSON.stringify(r)}\n`);
    });
    enc.setConfig({ name, protocol: 'athena' });
    let t0: number | null = null;
    let last = 0;
    for await (const line of createInterface({ input: createReadStream(file) })) {
      const [iso, uuid, hex] = line.trim().split('\t');
      if (!hex || hex.length % 2) continue;
      // Date.parse keeps milliseconds; the capture has microseconds.
      const us = Date.parse(iso.slice(0, 19) + 'Z') * 1000 + Number((/\.(\d+)/.exec(iso)?.[1] ?? '0').padEnd(6, '0').slice(0, 6));
      if (t0 === null) {
        t0 = us;
        out.write(`${JSON.stringify({
          type: 'header', schema_version: 1, t_ms: 0, session_id: name, protocol: 'free', started_utc: new Date(us / 1000).toISOString(),
          device_model: 'muse_s_athena', device_name: 'Muse', firmware: null, hardware: null, protocol_family: 'athena', preset: null,
          eeg_fs_hz: 256, ppg_fs_hz: 64, imu_fs_hz: 52, mains_hz: null, eeg_units: 'uV', raw_unfiltered: true, simulated: false,
          eeg_channels: ['TP9', 'AF7', 'AF8', 'TP10'], ppg_channels: [], hsi: RECORDER_HSI, schedule: [], app_version: 'openmuse-to-jsonl',
        })}\n`);
      }
      last = Math.max(last, us - t0);
      enc.push({ type: 'raw', slot: DeviceSlot.MUSE, char: parseInt(uuid.slice(4, 8), 16), tUs: last, bytes: Uint8Array.from(Buffer.from(hex, 'hex')) });
    }
    await new Promise<void>((r) => out.end(() => r()));
    console.log(`${name}: ${(last / 1e6).toFixed(0)} s, ${eeg} EEG packets, ${JSON.stringify(enc.stats)}`);
    expect(eeg).toBeGreaterThan(0);
  }, 600_000);
});
