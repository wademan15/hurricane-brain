import { describe, expect, it } from 'vitest';
import { SessionClock } from '../clock';
import { splitAthenaNotification } from '../muse/athena';
import { ATHENA_OPTICS_16, MuseChar } from '../muse/constants';
import { MusePipeline } from '../muse/pipeline';
import { DeviceSlot } from '../types';
import { createAthenaHeadset } from './simAthena';
import { createSimMuse } from './simMuse';

const cmdBytes = (cmd: string): Uint8Array => {
  const out = new Uint8Array(cmd.length + 2);
  out[0] = cmd.length + 1;
  for (let i = 0; i < cmd.length; i++) out[1 + i] = cmd.charCodeAt(i);
  out[out.length - 1] = 0x0a;
  return out;
};

describe('Athena 16-channel fNIRS simulator', () => {
  it('encodes valid Athena packets that MusePipeline decodes into 4 EEG + 16 fNIRS optical channels', () => {
    const hs = createAthenaHeadset({ seed: 20261204, persona: 'golden' });
    expect(hs.command(cmdBytes('v4'))).not.toBeNull();
    expect(hs.command(cmdBytes('s'))).not.toBeNull();
    expect(hs.command(cmdBytes('p1031'))).not.toBeNull();
    expect(hs.command(cmdBytes('dc001'))).not.toBeNull();
    expect(hs.streaming).toBe(true);

    const events: { type: string; ev: unknown }[] = [];
    const clock = new SessionClock({ eegRateHz: 256 });
    const pipe = new MusePipeline((type, ev) => events.push({ type, ev }), { clock, settleSamples: 128 });
    pipe.push({ type: 'link', state: 'connected', slot: DeviceSlot.MUSE, tUs: 0, config: { name: hs.name, protocol: 'athena', preset: 'p1031' } });

    let tUs = 10_000;
    for (let step = 0; step < 30; step++) {
      const pkts = hs.advance(100); // 3 s total
      for (const bytes of pkts) {
        const split = splitAthenaNotification(bytes);
        expect(split.droppedBytes).toBe(0);
        expect(split.unknownTags).toEqual([]);
        tUs += 15_000;
        pipe.push({ type: 'raw', slot: DeviceSlot.MUSE, char: MuseChar.ATHENA_DATA, tUs, bytes });
      }
    }

    const streamsEv = events.find((e) => e.type === 'streams')?.ev as { eeg: { channels: string[] } | null; ppg: { channels: string[]; rate_hz: number } | null } | undefined;
    expect(streamsEv).toBeDefined();
    expect(streamsEv!.eeg?.channels).toEqual(['TP9', 'AF7', 'AF8', 'TP10']);
    expect(streamsEv!.ppg?.channels).toEqual(ATHENA_OPTICS_16);
    expect(streamsEv!.ppg?.rate_hz).toBe(64);
    expect(events.some((e) => e.type === 'ppg')).toBe(true);
    expect(events.some((e) => e.type === 'motion')).toBe(true);
    expect(events.some((e) => e.type === 'battery')).toBe(true);
  });

  it('createSimMuse defaults to classic and supports model="athena"', () => {
    const classic = createSimMuse();
    expect(classic.model).toBe('classic');
    classic.stop();

    const athena = createSimMuse({ scene: 'golden', model: 'athena' });
    expect(athena.model).toBe('athena');
    expect(athena.scene).toBe('golden');
    athena.setScene('octave');
    expect(athena.scene).toBe('octave');
    athena.stop();
  });

  it('decodes cleanly when MuseDevice selects default preset p1041', () => {
    const hs = createAthenaHeadset({ seed: 99, persona: 'golden' });
    expect(hs.command(cmdBytes('p1041'))).not.toBeNull();
    expect(hs.command(cmdBytes('dc001'))).not.toBeNull();
    const events: { type: string; ev: unknown }[] = [];
    const clock = new SessionClock({ eegRateHz: 256 });
    const pipe = new MusePipeline((type, ev) => events.push({ type, ev }), { clock, settleSamples: 128 });
    pipe.push({ type: 'link', state: 'connected', slot: DeviceSlot.MUSE, tUs: 0, config: { name: hs.name, protocol: 'athena', preset: 'p1041' } });
    let tUs = 10_000;
    for (let step = 0; step < 20; step++) {
      for (const bytes of hs.advance(100)) {
        const split = splitAthenaNotification(bytes);
        expect(split.droppedBytes).toBe(0);
        tUs += 15_000;
        pipe.push({ type: 'raw', slot: DeviceSlot.MUSE, char: MuseChar.ATHENA_DATA, tUs, bytes });
      }
    }
    const streamsEv = events.find((e) => e.type === 'streams')?.ev as { eeg: { channels: string[] } | null; ppg: { channels: string[] } | null } | undefined;
    expect(streamsEv?.eeg?.channels).toEqual(['TP9', 'AF7', 'AF8', 'TP10']);
    expect(streamsEv?.ppg?.channels).toEqual(ATHENA_OPTICS_16);
  });
});
