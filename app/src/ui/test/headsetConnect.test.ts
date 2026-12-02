/**
 * First contact through the controller: a cancelled chooser can be retried (P0-5), Bluetooth off
 * is reported, a remembered headset is offered, and the headset log keeps the connection's raw
 * recording whether or not a session ran.
 */
import { describe, expect, it, vi } from 'vitest';
import { CHOOSER_CANCELLED_TEXT, MuseDevice, readRecording } from '../../device';
import { createProfile } from '../../training';
import { DEFAULT_APP_SETTINGS } from '../../storage';
import { SessionController, type ControllerDeps } from '../session/controller';
import { FakeEngine, fakeAudio, ManualSource } from './fakes';

const profile = createProfile('local', '2026-01-01T00:00:00.000Z', 42);

function makeDeps(over: Partial<ControllerDeps> = {}): ControllerDeps {
  return {
    createEngine: () => new FakeEngine(),
    createAudio: () => fakeAudio().audio,
    getSettings: () => ({ ...DEFAULT_APP_SETTINGS, replaySpeed: 'fast' }),
    getProfile: () => profile,
    persist: { saveRecording: async () => {}, saveSession: async () => {}, sessionFinished: async () => {} },
    now: () => new Date('2026-03-01T10:00:00.000Z'),
    random: () => 0.5,
    bluetoothAvailable: () => true,
    bluetooth: null,
    notifyMs: 0,
    ...over,
  };
}

const cancelled = () => Object.assign(new Error('User cancelled the requestDevice() chooser.'), { name: 'NotFoundError' });

describe('SessionController headset connect (first contact)', () => {
  it('a cancelled chooser leaves the source idle, and a second tap opens the chooser again', async () => {
    let requests = 0;
    const bt = { requestDevice: async (): Promise<BluetoothDevice> => { requests++; throw cancelled(); } };
    const c = new SessionController(makeDeps({ bluetooth: bt, museFactory: (clock) => new MuseDevice({ clock, bluetooth: bt }) }));
    await expect(c.connectMuse()).rejects.toThrow();
    expect(c.getState().muse.state).toBe('idle');
    expect(c.getState().notice).toBe(CHOOSER_CANCELLED_TEXT);
    await expect(c.connectMuse()).rejects.toThrow();
    expect(requests).toBe(2);
  });

  it('reports Bluetooth off from getAvailability(), in state and in the headset log', async () => {
    const bt = { requestDevice: async (): Promise<BluetoothDevice> => { throw cancelled(); }, getAvailability: async () => false };
    const c = new SessionController(makeDeps({ bluetooth: bt }));
    await vi.waitFor(() => expect(c.getState().bluetoothOff).toBe(true));
    expect(c.linkInfo().bluetoothOff).toBe(true);
    expect(c.headsetLog.entries().some((e) => /adapter: off/.test(e.text))).toBe(true);
  });

  it('offers a remembered headset, connects it without the chooser, and falls back to the chooser if it fails', async () => {
    const remembered = { name: 'Muse-1A2B' } as BluetoothDevice;
    let requests = 0;
    const bt = { requestDevice: async (): Promise<BluetoothDevice> => { requests++; throw cancelled(); }, getDevices: async () => [remembered] };
    const made: (BluetoothDevice | undefined)[] = [];
    const c = new SessionController(makeDeps({
      bluetooth: bt,
      museFactory: (clock, device) => {
        made.push(device);
        if (device) {
          const s = new ManualSource('muse');
          s.start = async () => {
            s.state = 'failed';
            throw Object.assign(new Error('Connection failed for unknown reason.'), { name: 'NetworkError' });
          };
          return s;
        }
        return new MuseDevice({ clock, bluetooth: bt });
      },
    }));
    await vi.waitFor(() => expect(c.getState().rememberedMuse).toBe('Muse-1A2B'));
    await expect(c.connectMuse({ remembered: true })).rejects.toThrow();
    expect(made[0]).toBe(remembered);
    expect(made[1]).toBeUndefined();
    expect(requests).toBe(1);
    expect(c.getState().rememberedMuse).toBeNull();
  });

  it('keeps the connection recording for the headset log after the link closes, with no session run', async () => {
    const source = new ManualSource('muse');
    const c = new SessionController(makeDeps({ museFactory: () => source }));
    expect(c.headsetLogFiles({ userAgent: 'UA', platform: 'P' }).hbraw).toBeNull();
    await c.connectMuse();
    source.emit('input', { type: 'raw', slot: 0, char: 3, tUs: 10, bytes: new Uint8Array(20) });
    source.emit('error', { slot: 0, message: 'command v1: no reply' });
    const live = c.headsetLogFiles({ userAgent: 'UA', platform: 'P' });
    expect(live.baseName).toBe('headset-log-2026-03-01T10-00-00');
    expect(live.hbraw).not.toBeNull();
    await c.disconnect();
    const after = c.headsetLogFiles({ userAgent: 'UA', platform: 'P' });
    expect(after.hbraw).not.toBeNull();
    const recs = readRecording(after.hbraw as Uint8Array).records;
    expect(recs.some((r) => r.kind === 'input' && r.input.type === 'raw')).toBe(true);
    expect(recs.some((r) => r.kind === 'note' && (r.json as { message?: string }).message === 'command v1: no reply')).toBe(true);
    const json = JSON.parse(after.json);
    expect(json).toMatchObject({ userAgent: 'UA', platform: 'P', notifications: { 'muse:0x0003': 1 }, recording: { file: 'headset-log-2026-03-01T10-00-00.hbraw' } });
    expect(json.events.some((e: { kind: string }) => e.kind === 'error')).toBe(true);
  });
});
