/**
 * Writes `.muse.jsonl` recordings made by the real recorder (CalibrationRun + encoder) from the
 * in-app simulator's Bluetooth byte stream, for crates/hb-replay's fixtures. Runs only when
 * HB_SIM_FIXTURE_DIR is set:
 *
 *   HB_SIM_FIXTURE_DIR=../crates/hb-replay/tests/fixtures/sim HB_SIM_FIXTURE_S=40 pnpm exec vitest run e2e/make-jsonl-fixtures.test.ts
 *
 * Protocol schedules are scaled to HB_SIM_FIXTURE_S seconds (default 40). Deterministic: the
 * simulator is seeded and its link timer is a fixed 47 ms step here.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { protocolById, scaleProtocol, type CalibrationProtocol } from '../src/device/jsonl/protocols';
import { CalibrationRun } from '../src/device/jsonl/run';
import { JsonlStore, MemoryBackend } from '../src/device/jsonl/store';
import { CLASSIC_EEG_CHARS, CLASSIC_PPG_CHARS, MuseChar } from '../src/device/muse/constants';
import { encodeCommand } from '../src/device/muse/control';
import { createHeadset } from '../src/device/sim/headset';
import type { DeviceInput } from '../src/device/types';
import { DeviceSlot } from '../src/device/types';

const DIR = process.env.HB_SIM_FIXTURE_DIR;
const SECONDS = Number(process.env.HB_SIM_FIXTURE_S ?? 40);

async function make(protocol: Exclude<CalibrationProtocol, 'free'>, seed: number): Promise<string> {
  const hs = createHeadset({ seed, name: 'Muse-SIM0' });
  const listeners = new Set<(i: DeviceInput) => void>();
  let host = 0;
  const send = (i: DeviceInput) => listeners.forEach((l) => l(i));
  const cfg = {
    name: hs.name, protocol: 'classic' as const, preset: 'p50',
    eegChars: CLASSIC_EEG_CHARS.slice(0, 4), ppgChars: CLASSIC_PPG_CHARS, motionChars: [MuseChar.ACCEL, MuseChar.GYRO],
  };
  const store = new JsonlStore(new MemoryBackend());
  const proto = scaleProtocol(protocolById(protocol), SECONDS / 600);
  const run = new CalibrationRun(
    proto,
    {
      subscribeInput: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
      arrivalNowUs: () => Math.round(host * 1000),
      museLinkConfig: () => cfg,
      hostNow: () => host,
      wallNow: () => new Date(Date.UTC(2026, 11, 3, 15, 0)),
    },
    { deviceName: hs.name, firmware: null, hardware: null, simulated: true, mainsHz: 60, appVersion: 'fixture' },
    store,
  );
  run.start();
  send({ type: 'link', slot: DeviceSlot.MUSE, tUs: 0, state: 'connected', config: cfg });
  for (const c of ['h', 's', 'p50', 'd', 'v1']) {
    for (const f of hs.command(encodeCommand(c)) ?? []) send({ type: 'raw', slot: DeviceSlot.MUSE, char: MuseChar.CONTROL, tUs: Math.round(host * 1000), bytes: f });
  }
  const tick = (run as unknown as { tick(): void }).tick.bind(run);
  const STEP = 47;
  let started = false;
  for (host = 0; host < (SECONDS + 3) * 1000; host += STEP) {
    for (const n of hs.advance(STEP)) send({ type: 'raw', slot: DeviceSlot.MUSE, char: n.code, tUs: Math.round(host * 1000), bytes: n.bytes });
    if (!started && host >= 1000) {
      run.skipSettle(); // 1 s of data first so contact and the control replies are known
      started = true;
    }
    tick();
    if (run.view().phase === 'done') break;
  }
  await new Promise((r) => setTimeout(r, 0));
  const [saved] = await store.list();
  return (await store.blob(saved.name)).text();
}

describe.skipIf(!DIR)('simulator fixtures for hb-replay', () => {
  it('writes the three protocols', async () => {
    mkdirSync(DIR!, { recursive: true });
    const names: [Exclude<CalibrationProtocol, 'free'>, number][] = [['eyes_closed', 1], ['breath_6bpm', 2], ['artifacts_math', 3]];
    for (const [p, seed] of names) {
      const text = await make(p, seed);
      const lines = text.trimEnd().split('\n');
      expect(JSON.parse(lines[0]).type).toBe('header');
      expect(JSON.parse(lines[lines.length - 1]).type).toBe('footer');
      writeFileSync(join(DIR!, `sim_${p}.muse.jsonl`), text);
    }
  }, 120_000);
});
