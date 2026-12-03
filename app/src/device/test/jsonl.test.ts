import { describe, expect, it } from 'vitest';
import { MuseJsonlEncoder, type JsonlRecord } from '../jsonl/encoder';
import { PROTOCOLS, protocolById, recordingBaseName, scaleProtocol, scheduleOf } from '../jsonl/protocols';
import { CalibrationRun } from '../jsonl/run';
import { JsonlStore, MemoryBackend } from '../jsonl/store';
import { CLASSIC_EEG_CHARS, CLASSIC_PPG_CHARS, MuseChar } from '../muse/constants';
import { classicEegToUv } from '../muse/classic';
import type { DeviceInput, LinkConfig } from '../types';
import { DeviceSlot } from '../types';
import { synthAthena, synthClassic, tenHz } from './synth';

const CLASSIC_CFG: LinkConfig = {
  name: 'Muse-TEST',
  protocol: 'classic',
  preset: 'p50',
  eegChars: CLASSIC_EEG_CHARS.slice(0, 4),
  ppgChars: CLASSIC_PPG_CHARS,
  motionChars: [MuseChar.ACCEL, MuseChar.GYRO],
};

function encodeAll(inputs: DeviceInput[], t0Us = 0): JsonlRecord[] {
  const out: JsonlRecord[] = [];
  const enc = new MuseJsonlEncoder(t0Us, (r) => out.push(r));
  for (const i of inputs) enc.push(i);
  return out;
}

describe('muse.jsonl encoder', () => {
  it('writes one line per native Classic packet with exact µV, raw optical counts and IMU units', () => {
    const syn = synthClassic({ seconds: 3, eeg: tenHz(200, 2048), ppg: true, motion: true });
    const recs = encodeAll(syn.inputs);
    const eeg = recs.filter((r) => r.type === 'eeg');
    const raws = syn.inputs.filter((i) => i.type === 'raw' && CLASSIC_EEG_CHARS.slice(0, 4).includes(i.char));
    expect(eeg.length).toBe(raws.length);
    for (const r of eeg) {
      expect(['TP9', 'AF7', 'AF8', 'TP10']).toContain(r.ch);
      expect((r.samples as number[]).length).toBe(12);
    }
    // values are the exact scale of the sent integers: global sample idx -> raw
    const first = eeg.find((r) => r.ch === 'TP9')!;
    const sent0 = syn.sentEeg.get(0)!;
    expect((first.samples as number[])[0]).toBe(classicEegToUv(sent0[0]));
    const ppg = recs.filter((r) => r.type === 'ppg');
    expect(new Set(ppg.map((r) => r.ch))).toEqual(new Set(['ambient', 'ir', 'red']));
    for (const r of ppg) for (const v of r.samples as number[]) expect(Number.isInteger(v)).toBe(true);
    const acc = recs.filter((r) => r.type === 'accel');
    expect(acc.length).toBeGreaterThan(0);
    expect((acc[0].samples as number[][]).length).toBe(3);
    // t_ms never decreases
    let last = -1;
    for (const r of recs) {
      if (typeof r.t_ms === 'number') {
        expect(r.t_ms).toBeGreaterThanOrEqual(last);
        last = r.t_ms;
      }
    }
    // derived contact once a second, marked derived
    const hsi = recs.filter((r) => r.type === 'hsi');
    expect(hsi.length).toBeGreaterThanOrEqual(2);
    expect(hsi[0].derived).toBe(true);
    expect(Object.keys(hsi[hsi.length - 1].values as object)).toEqual(['TP9', 'AF7', 'AF8', 'TP10']);
  });

  it('logs counter skips as packet_gap with the missing count', () => {
    const syn = synthClassic({ seconds: 2, dropEeg: new Set([10, 11]) });
    const recs = encodeAll(syn.inputs);
    const gaps = recs.filter((r) => r.type === 'ble' && r.event === 'packet_gap' && r.stream === 'eeg');
    expect(gaps.length).toBe(4); // one per channel
    for (const g of gaps) expect(g.missing).toBe(2);
  });

  it('derives bad contact for a flat channel and good for a normal one', () => {
    const syn = synthClassic({ seconds: 2, eeg: (ch, idx) => (ch === 1 ? 2048 : Math.round(2048 + 40 * Math.sin(idx / 3))) });
    const recs = encodeAll(syn.inputs);
    const hsi = recs.filter((r) => r.type === 'hsi').pop()!;
    expect((hsi.values as Record<string, number>).AF7).toBe(4);
    expect((hsi.values as Record<string, number>).TP9).toBe(1);
  });

  it('writes Athena EEG as one multi-channel line per subpacket, optics as fnirs, IMU as accel + gyro', () => {
    const syn = synthAthena({ seconds: 1, eegChannels: 8, opticsChannels: 8, motion: true } as Parameters<typeof synthAthena>[0]);
    const recs = encodeAll(syn.inputs);
    const eeg = recs.filter((r) => r.type === 'eeg');
    expect(eeg.length).toBeGreaterThan(0);
    expect(Object.keys(eeg[0].samples as object)).toContain('TP9');
    expect(recs.some((r) => r.type === 'fnirs')).toBe(true);
  });

  it('marks a reconnect and does not count the counter restart as a gap', () => {
    const a = synthClassic({ seconds: 1 }).inputs;
    const b = synthClassic({ seconds: 1, startCounter: 5, t0Us: 3_000_000 }).inputs;
    const recs = encodeAll([...a, { type: 'link', slot: DeviceSlot.MUSE, tUs: 2_000_000, state: 'disconnected' }, ...b]);
    const ble = recs.filter((r) => r.type === 'ble');
    expect(ble.map((r) => r.event)).toEqual(['connect', 'disconnect', 'reconnect']);
  });

  it('writes chest strap beats as rr lines, intervals exactly as sent', () => {
    // flags 0x16: 8-bit bpm, contact supported and detected, RR present; 64 bpm, RR 958 and 1000 (1/1024 s)
    const bytes = new Uint8Array([0x16, 64, 958 & 0xff, 958 >> 8, 1000 & 0xff, 1000 >> 8]);
    const recs = encodeAll([
      { type: 'link', slot: DeviceSlot.CHEST_STRAP, tUs: 1_000_000, state: 'connected', config: { ...CLASSIC_CFG, name: 'Polar H10 1234' } },
      { type: 'raw', slot: DeviceSlot.CHEST_STRAP, char: 0x2a37, tUs: 2_000_000, bytes },
      { type: 'raw', slot: DeviceSlot.CHEST_STRAP, char: 0x2a19, tUs: 2_100_000, bytes: new Uint8Array([90]) },
    ]);
    expect(recs.map((r) => r.type)).toEqual(['ble', 'rr']);
    expect(recs[0]).toMatchObject({ device: 'strap', event: 'connect', detail: 'Polar H10 1234' });
    expect(recs[1]).toEqual({ type: 'rr', t_ms: 2000, hr_bpm: 64, contact: true, rr_raw: [958, 1000], rr_ms: [935.547, 976.563] });
  });

  it('writes the Polar ECG stream as ecg lines in microvolts', () => {
    // type 0 (ECG), timestamp 2^60 + 5 ns, frame type 0, samples 100, -2, 8388607
    const ts = (1n << 60n) + 5n;
    const head = [0x00, ...Array.from({ length: 8 }, (_, i) => Number((ts >> BigInt(8 * i)) & 0xffn)), 0x00];
    const s24 = (v: number) => { const u = v < 0 ? v + 0x1000000 : v; return [u & 0xff, (u >> 8) & 0xff, (u >> 16) & 0xff]; };
    const bytes = new Uint8Array([...head, ...s24(100), ...s24(-2), ...s24(8388607)]);
    const recs = encodeAll([
      { type: 'raw', slot: DeviceSlot.CHEST_STRAP, char: 0x5c81, tUs: 500_000, bytes: new Uint8Array([0xf0, 0x02, 0x00, 0x00, 0x00]) },
      { type: 'raw', slot: DeviceSlot.CHEST_STRAP, char: 0x5c82, tUs: 3_000_000, bytes },
      { type: 'raw', slot: DeviceSlot.CHEST_STRAP, char: 0x5c82, tUs: 3_100_000, bytes: new Uint8Array([0x02, ...head.slice(1)]) },
    ]);
    expect(recs).toEqual([
      { type: 'control', t_ms: 500, device: 'strap', hex: 'f002000000' },
      { type: 'ecg', t_ms: 3000, fs_hz: 130, sensor_ns: ts.toString(), uv: [100, -2, 8388607] },
    ]);
  });
});

describe('calibration protocols', () => {
  it('match the spec schedules', () => {
    const p1 = protocolById('eyes_closed');
    expect(p1.blocks.map((b) => [b.block, b.start_s, b.end_s])).toEqual([['baseline', 0, 120], ['eyes_closed', 120, 600]]);
    const p2 = protocolById('breath_6bpm');
    expect(p2.blocks.map((b) => [b.block, b.start_s, b.end_s])).toEqual([['baseline', 0, 120], ['breath_paced', 120, 480], ['recovery', 480, 600]]);
    const p3 = protocolById('artifacts_math');
    expect(p3.blocks.map((b) => [b.block, b.start_s, b.end_s])).toEqual([
      ['baseline', 0, 60], ['blinks', 60, 120], ['recovery', 120, 150], ['jaw_clench', 150, 210], ['recovery', 210, 240],
      ['head_sway', 240, 300], ['recovery', 300, 330], ['mental_math', 330, 510], ['sensor_pop', 510, 600],
    ]);
    for (const p of PROTOCOLS) for (const c of p.cues) expect(p.blocks.some((b) => b.block === c.block && c.t_s >= b.start_s && c.t_s < b.end_s)).toBe(true);
  });

  it('orders an end before the next start at the same time', () => {
    const ev = scheduleOf(protocolById('eyes_closed'));
    const at120 = ev.filter((e) => e.t_s === 120);
    expect(at120.map((e) => e.kind)).toEqual(['end', 'start']);
  });

  it('names files {YYYYMMDD_HHMM}_{protocol}', () => {
    expect(recordingBaseName(new Date(2026, 11, 3, 9, 5), 'breath_6bpm')).toBe('20261203_0905_breath_6bpm');
  });
});

describe('CalibrationRun', () => {
  it('settles, records header, markers, data and footer into the store', async () => {
    let host = 0;
    const listeners = new Set<(i: DeviceInput) => void>();
    const store = new JsonlStore(new MemoryBackend());
    const syn = synthClassic({ seconds: 4, ppg: true, motion: true });
    const proto = scaleProtocol(protocolById('eyes_closed'), 0.005); // 3 s
    const run = new CalibrationRun(
      proto,
      {
        subscribeInput: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
        arrivalNowUs: () => Math.round(host * 1000),
        museLinkConfig: () => CLASSIC_CFG,
        hostNow: () => host,
        wallNow: () => new Date(2026, 11, 3, 15, 0),
      },
      { deviceName: 'Muse-TEST', firmware: '1.2.3', hardware: null, simulated: false, mainsHz: 60, appVersion: 't' },
      store,
    );
    run.start();
    run.skipSettle();
    expect(run.view().phase).toBe('recording');
    // deliver inputs in arrival order while advancing the host clock and ticking
    const tick = (run as unknown as { tick(): void }).tick.bind(run);
    let k = 0;
    for (host = 0; host <= 3600; host += 50) {
      while (k < syn.inputs.length && syn.inputs[k].tUs <= host * 1000) {
        for (const l of listeners) l(syn.inputs[k]);
        k++;
      }
      if (host === 300) run.flag('test');
      tick();
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(run.view().phase).toBe('done');
    expect(run.view().ended).toBe('complete');
    const [saved] = await store.list();
    expect(saved.name).toBe('20261203_1500_eyes_closed');
    expect(saved.complete).toBe(true);
    const lines = (await (await store.blob(saved.name)).text()).trimEnd().split('\n').map((l) => JSON.parse(l));
    expect(lines[0].type).toBe('header');
    expect(lines[0].protocol).toBe('eyes_closed');
    expect(lines[0].raw_unfiltered).toBe(true);
    expect(lines[0].device_model).toBe('muse_2');
    expect(lines[lines.length - 1].type).toBe('footer');
    const markers = lines.filter((l) => l.type === 'marker');
    expect(markers.map((m) => `${m.block}:${m.phase}`)).toEqual([
      'baseline:start', 'baseline:manual_flag', 'baseline:end', 'eyes_closed:start', 'eyes_closed:end',
    ]);
    expect(lines.filter((l) => l.type === 'eeg').length).toBeGreaterThan(100);
  });
});
