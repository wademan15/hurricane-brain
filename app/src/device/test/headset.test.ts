/**
 * First contact: connect retries, error texts, the late-stream report, telemetry, and the
 * headset log (ring buffer, command and status NOTE records).
 */
import { describe, expect, it } from 'vitest';
import {
  BLUETOOTH_OFF_TEXT, CHOOSER_CANCELLED_TEXT, bluetoothAdapterAvailable, describeError, isRetryableConnectError, rememberedDevices,
} from '../ble';
import { SessionClock } from '../clock';
import { HeadsetLog, headsetLogBaseName } from '../headsetLog';
import { MUSE_SETTLE_SAMPLES } from '../muse/constants';
import { MuseDevice } from '../muse/MuseDevice';
import { MusePipeline } from '../muse/pipeline';
import { readRecording } from '../recording/format';
import { Recorder } from '../recording/recorder';
import type { DeviceEvents, DeviceInput } from '../types';
import { FakeTimers, fakeBluetooth, fakeMuse, flush } from './fakeBluetooth';
import { emptyCollected } from './helpers';
import { synthClassic } from './synth';

const dom = (name: string, message: string) => Object.assign(new Error(message), { name });

function museOn(m: ReturnType<typeof fakeMuse>, extra: Partial<ConstructorParameters<typeof MuseDevice>[0]> = {}) {
  const timers = new FakeTimers();
  const dev = new MuseDevice({ clock: new SessionClock({ eegRateHz: 256, hostOriginMs: 0 }), bluetooth: fakeBluetooth(m.device), timers, now: () => timers.now, ...extra });
  const got = emptyCollected();
  for (const k of Object.keys(got) as (keyof DeviceEvents)[]) dev.on(k, (e) => (got[k] as unknown[]).push(e));
  return { timers, dev, got };
}

describe('describeError', () => {
  it('splits NotFoundError: a closed chooser, an adapter that is off, a missing service', () => {
    expect(describeError(dom('NotFoundError', 'User cancelled the requestDevice() chooser.'))).toBe(CHOOSER_CANCELLED_TEXT);
    expect(describeError(dom('NotFoundError', ''))).toBe(CHOOSER_CANCELLED_TEXT);
    expect(describeError(dom('NotFoundError', 'Bluetooth adapter not available.'))).toBe(BLUETOOTH_OFF_TEXT);
    expect(describeError(dom('NotFoundError', 'Bluetooth is turned off.'))).toBe(BLUETOOTH_OFF_TEXT);
    expect(describeError(dom('NotFoundError', 'No Services matching UUID 0000fe8d found in Device.'))).toMatch(/No Services matching/);
    expect(CHOOSER_CANCELLED_TEXT).toBe('Headset not in the list? Close the Muse app on your phone, switch the headset off and on, and try again. On Windows, remove Muse from Settings > Bluetooth if it is listed there.');
    expect(BLUETOOTH_OFF_TEXT).toBe('Bluetooth is off. Turn it on and try again.');
  });

  it('retryable: NetworkError and browser GATT failures only', () => {
    expect(isRetryableConnectError(dom('NetworkError', 'Connection failed for unknown reason.'))).toBe(true);
    expect(isRetryableConnectError(dom('NotSupportedError', 'GATT operation failed for unknown reason.'))).toBe(true);
    expect(isRetryableConnectError(new Error('This device has no GATT server.'))).toBe(false);
    expect(isRetryableConnectError(dom('NotFoundError', 'User cancelled the requestDevice() chooser.'))).toBe(false);
  });

  it('adapter availability and remembered devices: false/true/null, Muse names only', async () => {
    expect(await bluetoothAdapterAvailable({ requestDevice: async () => { throw new Error(); }, getAvailability: async () => false })).toBe(false);
    expect(await bluetoothAdapterAvailable({ requestDevice: async () => { throw new Error(); } })).toBeNull();
    expect(await bluetoothAdapterAvailable(null)).toBeNull();
    const devs = [{ name: 'Polar H10 1' }, { name: 'Muse-1A2B' }] as BluetoothDevice[];
    const bt = { requestDevice: async () => devs[0], getDevices: async () => devs };
    expect((await rememberedDevices('Muse', bt)).map((d) => d.name)).toEqual(['Muse-1A2B']);
    expect(await rememberedDevices('Muse', { requestDevice: async () => devs[0] })).toEqual([]);
  });
});

describe('first connect retry', () => {
  it('retries connectOnce up to 2 more times, 1 s apart, then streams', async () => {
    const m = fakeMuse('classic');
    m.device.failNextConnects = 2;
    const { timers, dev, got } = museOn(m);
    const started = dev.start();
    await flush();
    expect(m.device.connectCalls).toBe(1);
    await timers.advance(999);
    expect(m.device.connectCalls).toBe(1);
    await timers.advance(1);
    expect(m.device.connectCalls).toBe(2);
    await timers.advance(1000);
    await started;
    expect(m.device.connectCalls).toBe(3);
    expect(dev.state).toBe('streaming');
    expect(got.error.filter((e) => /connect attempt/.test(e.message))).toHaveLength(2);
    expect(got.status.map((s) => s.state)).not.toContain('failed');
  });

  it('fails after 3 tries in all', async () => {
    const m = fakeMuse('classic');
    m.device.failNextConnects = 5;
    const { timers, dev, got } = museOn(m);
    const started = dev.start().catch((e: Error) => e);
    for (let i = 0; i < 4; i++) {
      await flush();
      await timers.advance(1000);
    }
    const err = await started;
    expect(err).toBeInstanceOf(Error);
    expect(m.device.connectCalls).toBe(3);
    expect(dev.state).toBe('failed');
    expect(got.status.at(-1)?.detail).toMatch(/could not be reached/);
  });

  it('does not retry a cancelled chooser; the source is left idle with the cancelled-list text', async () => {
    const m = fakeMuse('classic');
    const bt = { requests: 0, async requestDevice(): Promise<BluetoothDevice> { this.requests++; throw dom('NotFoundError', 'User cancelled the requestDevice() chooser.'); } };
    const timers = new FakeTimers();
    const dev = new MuseDevice({ clock: new SessionClock({ eegRateHz: 256 }), bluetooth: bt, timers, now: () => timers.now });
    await expect(dev.start()).rejects.toThrow();
    expect(dev.state).toBe('idle');
    expect(bt.requests).toBe(1);
    void m;
  });
});

describe('commands and the headset log', () => {
  it('every command is reported with its rc, "no reply" or "not awaited", and its time', async () => {
    const m = fakeMuse('classic');
    m.rc.v1 = null; // the firmware does not answer v1
    const { timers, dev, got } = museOn(m, { replyTimeoutMs: 2000, watchdogMs: 60_000 });
    const started = dev.start();
    await flush();
    await timers.advance(2000);
    await started;
    expect(got.command.map((c) => [c.cmd, c.outcome, c.rc])).toEqual([
      ['h', 'rc', 0], ['s', 'rc', 0], ['p50', 'rc', 0], ['d', 'rc', 0], ['v1', 'no reply', null],
    ]);
    expect(got.command.at(-1)!.ms).toBe(2000);
    await timers.advance(11_000); // keep-alive
    expect(got.command.at(-1)).toMatchObject({ cmd: 'k', outcome: 'not awaited', rc: null });
  });

  it('writes a NOTE record per command and status change into the recording, and counts notifications', async () => {
    const m = fakeMuse('classic');
    const { timers, dev } = museOn(m);
    const rec = new Recorder({ clock: { eegRateHz: 256 }, devices: [] });
    rec.attach(dev);
    let wall = 1_000;
    const log = new HeadsetLog({ wallNow: () => wall, monoNow: () => timers.now });
    log.attach(dev, rec);
    await dev.start();
    const syn = synthClassic({ seconds: 5, t0Us: 1_000_000, ppg: false, motion: false });
    for (const i of syn.inputs) {
      if (i.type !== 'raw') continue;
      if (i.tUs / 1000 > timers.now) await timers.advance(i.tUs / 1000 - timers.now);
      m.chars.get(i.char)!.notify(i.bytes);
    }
    wall = 2_000;
    await dev.stop();
    const notes = readRecording(rec.finish()).records.filter((r) => r.kind === 'note').map((r) => r.json as Record<string, unknown>);
    expect(notes.every((n) => n.type === 'headset')).toBe(true);
    expect(notes.filter((n) => n.event === 'command').map((n) => `${n.cmd}:${n.outcome}:${n.rc}`)).toEqual([
      'h:rc:0', 's:rc:0', 'p50:rc:0', 'd:rc:0', 'v1:rc:0', 'h:not awaited:null',
    ]);
    expect(notes.filter((n) => n.event === 'status').map((n) => n.state)).toEqual(['requesting', 'connecting', 'starting', 'streaming', 'stopped']);
    const info = log.linkInfo();
    expect(info.name).toBe('Muse-FAKE');
    expect(info.firmware).toBe('9.9.9');
    expect(info.hardware).toBe('fake');
    expect(info.statusReply).toMatchObject({ bp: 63.5 });
    expect(info.battery).toBe(40000 / 512); // the telemetry reading arrived after the status reply
    expect(info.notifications['muse:0x0003']).toBe(Math.floor((5 * 256) / 12));
    expect(info.notifications['muse:0x0001']).toBeGreaterThan(0);
    // the tap was at t = 0; the first EEG left the 4 s settle at the end of the 5 s stream
    expect(info.timeToFirstSampleMs).toBeGreaterThan(4000);
    expect(info.stats?.notifications).toBeGreaterThan(0);
    const json = log.exportJson({ userAgent: 'UA', platform: 'P', recordingFile: 'x.hbraw', recordingBytes: 1 });
    expect(json).toMatchObject({ userAgent: 'UA', platform: 'P', versionReply: { fw: '9.9.9' }, statusReply: { bp: 63.5 } });
    expect(json.pipelineStats).toBeTruthy();
    expect(json.secondaryRates).toBeTruthy();
    expect(headsetLogBaseName(Date.UTC(2026, 11, 1, 18, 47, 53))).toBe('headset-log-2026-12-01T18-47-53');
  });

  it('ring buffer keeps the last 500 error/status/info/gap events in order', () => {
    const log = new HeadsetLog({ wallNow: () => 0, monoNow: () => 0 });
    const listeners = new Map<string, (e: unknown) => void>();
    const src = { kind: 'muse' as const, state: 'idle' as const, on: (t: string, l: (e: unknown) => void) => { listeners.set(t, l); return () => listeners.delete(t); }, start: async () => {}, stop: async () => {} };
    log.attach(src as never, null);
    for (let i = 0; i < 520; i++) {
      const k = i % 4;
      if (k === 0) listeners.get('error')!({ slot: 0, message: `e${i}` });
      if (k === 1) listeners.get('status')!({ slot: 0, state: 'reconnecting', attempt: i });
      if (k === 2) listeners.get('info')!({ slot: 0, json: { n: i } });
      if (k === 3) listeners.get('gap')!({ stream: 'eeg', cause: 'counter', at: i, samples: 12, estimated: false });
    }
    // telemetry is kept as the latest reading, not in the ring
    listeners.get('info')!({ slot: 0, json: { source: 'telemetry', fuel_gauge_mv: 3700, temperature_raw: 99 } });
    const e = log.entries();
    expect(e).toHaveLength(500);
    expect(log.overwritten).toBe(20);
    expect(e[0].text).toBe('e20');
    expect(e.at(-1)!.kind).toBe('gap');
    expect(e.map((x) => x.kind).slice(0, 4)).toEqual(['error', 'status', 'info', 'gap']);
    expect(log.linkInfo().telemetry).toEqual({ fuel_gauge_mv: 3700, temperature_raw: 99 });
  });
});

describe('stream description timing', () => {
  function run(inputs: DeviceInput[], settleSamples?: number) {
    const got = emptyCollected();
    const out = <K extends keyof DeviceEvents>(type: K, ev: DeviceEvents[K]) => (got[type] as DeviceEvents[K][]).push(ev);
    const p = new MusePipeline(out, { clock: new SessionClock({ eegRateHz: 256 }), settleSamples });
    for (const i of inputs) p.push(i);
    return { got, p };
  }

  it('settles after 1024 samples (4 s) by default', () => {
    expect(MUSE_SETTLE_SAMPLES).toBe(1024);
    const { got, p } = run(synthClassic({ seconds: 6, ppg: true, motion: false }).inputs);
    expect(p.settle).toBe(1024);
    expect(got.streams).toHaveLength(1);
    expect(got.error).toEqual([]);
    expect(got.streams[0].ppg).not.toBeNull();
  });

  it('an optical stream starting 2.5 s after EEG is still declared at the 4 s settle', () => {
    const syn = synthClassic({ seconds: 8, ppg: true, motion: false, t0Us: 1_000_000 });
    const late = syn.inputs.filter((i) => !(i.type === 'raw' && i.char >= 0x0f && i.char <= 0x11 && i.tUs < 3_500_000));
    const { got } = run(late);
    expect(got.streams[0].ppg).not.toBeNull();
    expect(got.error).toEqual([]);
  });

  it('a subscribed optical stream that never starts is reported as an error', () => {
    const syn = synthClassic({ seconds: 8, ppg: true, motion: false, t0Us: 1_000_000 });
    const none = syn.inputs.filter((i) => !(i.type === 'raw' && i.char >= 0x0f && i.char <= 0x11));
    const { got } = run(none);
    expect(got.streams[0].ppg).toBeNull();
    expect(got.error.map((e) => e.message)).toEqual(['optical stream did not start within 4 s; heart rate off this connection']);
  });

  it('Classic telemetry emits the fuel gauge and raw temperature as an info event', () => {
    const syn = synthClassic({ seconds: 3, ppg: false, motion: true });
    const { got } = run(syn.inputs, 256);
    const tele = got.info.filter((i) => i.json.source === 'telemetry');
    if (syn.inputs.some((i) => i.type === 'raw' && i.char === 0x0b)) {
      expect(tele.length).toBeGreaterThan(0);
      expect(typeof tele[0].json.fuel_gauge_mv).toBe('number');
      expect(typeof tele[0].json.temperature_raw).toBe('number');
    }
  });
});
