/**
 * A synthetic Muse 2 as the radio sees it: control commands in, notifications out, in the Classic
 * packet layouts. No Bluetooth objects and no timers here; simMuse.ts (the in-app simulator) and
 * the e2e fake headset (generated from this file, see app/e2e/personas/build-fake.mjs) wrap it.
 * Self-contained apart from signal.ts, erasable TypeScript only.
 *
 * What it does that a tidy fake does not:
 *  - Samples are owed by elapsed wall time. A late timer is followed by a catch-up burst, as a
 *    radio does after a slow connection event. More than `maxBacklogMs` behind and the oldest
 *    packets are dropped, counters still advancing, as a headset with a full buffer does.
 *  - Counters start near the top of their 16 bits, so every run crosses a wrap in its first minute.
 *  - Optical data flows only after preset p50 or p51. The gyroscope has its own values.
 *  - Optionally: the four EEG notifications of one packet in a random order, and single
 *    notifications lost at a set rate.
 *  - Commands are checked for framing ([length][text][newline]) and logged; replies are split into
 *    [length][up to 19 bytes] fragments with stale bytes after the text, as the real replies are.
 *  - Optionally no reply at all to chosen commands.
 *
 * Wire formats: muse-js and muse-rs (see device/NOTES.md). Written here from those descriptions,
 * not by calling the app's decoder or its test encoder.
 */
import { createSignal, SIM, type Signal, type SignalOptions } from './signal';

/** How the link behaves. Not engine parameters. */
export const LINK = {
  eegPacketMs: (12 / 256) * 1000,
  /** A headset this far behind drops its oldest packets. */
  maxBacklogMs: 2000,
  /** Connection event spacing of the bursty link, ms. */
  burstyEventMs: [30, 90],
  /** The steady link's timer, ms. */
  steadyEventMs: 47,
  replyDelayMs: 30,
  telemetryEveryS: 2,
  firstCounters: { eeg: 65000, ppg: 65300, imu: 65400, telemetry: 65530 },
} as const;

export interface HeadsetOptions extends SignalOptions {
  name?: string;
  batteryPercent?: number;
  /** Shuffle the four EEG notifications of each packet. */
  shuffle?: boolean;
  /** Chance that any one data notification is lost. */
  lossRate?: number;
  /** Commands that get no reply. */
  silentTo?: string[];
}

export interface Notification { code: number; bytes: Uint8Array }

export interface Headset {
  signal: Signal;
  name: string;
  /** Every command received, in order. */
  commands: string[];
  /** Control writes that were not [length][printable text][newline]. */
  badFrames: number;
  streaming: boolean;
  /** Optical data is on (preset p50 or p51 was sent on this connection). */
  optical: boolean;
  shuffle: boolean;
  lossRate: number;
  silentTo: string[];
  /** Counts of what was sent and what was deliberately lost. */
  sent: { eeg: number; ppg: number; imu: number; lost: number; dropped: number };
  /** A control write. Returns the reply fragments (control notifications), or null for no reply. */
  command(bytes: Uint8Array): Uint8Array[] | null;
  /** Wall time moved on by dtMs: returns the notifications now due, in sending order. */
  advance(dtMs: number): Notification[];
  /** The link dropped: streaming stops and the preset is forgotten. */
  reset(): void;
}

export function createHeadset(opts: HeadsetOptions = {}): Headset {
  const signal = createSignal(opts);
  // The link's own randomness (order, loss) is separate from the head's, so turning loss on
  // does not change the signal underneath.
  let ls = ((opts.seed ?? 20261201) ^ 0x5bd1e995) >>> 0;
  const lrand = () => {
    ls = (ls + 0x6d2b79f5) >>> 0;
    let x = Math.imul(ls ^ (ls >>> 15), 1 | ls);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };

  let eegSeq: number = LINK.firstCounters.eeg, ppgSeq: number = LINK.firstCounters.ppg, imuSeq: number = LINK.firstCounters.imu, telSeq: number = LINK.firstCounters.telemetry;
  let owedMs = 0, t = 0, ppgT = 0, imuT = 0, lastTel = -LINK.telemetryEveryS;
  const battery = opts.batteryPercent ?? 72;
  const uv = [0, 0, 0, 0], p3 = [0, 0, 0], acc = [0, 0, 0], gyro = [0, 0, 0];
  const stale = new Uint8Array(20);

  const head = (seq: number) => { const o = new Uint8Array(20); o[0] = (seq >> 8) & 255; o[1] = seq & 255; return o; };
  /** EEG: twelve 12-bit unsigned values, big-endian, two to every three bytes. 0.48828125 µV a step, 2048 = 0 µV. */
  const eegBytes = (seq: number, raw: number[]) => {
    const o = head(seq);
    for (let i = 0; i < 6; i++) {
      const a = raw[2 * i], b = raw[2 * i + 1];
      o[2 + 3 * i] = a >> 4;
      o[3 + 3 * i] = ((a & 15) << 4) | (b >> 8);
      o[4 + 3 * i] = b & 255;
    }
    return o;
  };
  const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
  const put16 = (o: Uint8Array, at: number, v: number) => { const u = v & 0xffff; o[at] = u >> 8; o[at + 1] = u & 255; };

  const self: Headset = {
    signal,
    name: opts.name ?? 'Muse-SIM0',
    commands: [],
    badFrames: 0,
    streaming: false,
    optical: false,
    shuffle: opts.shuffle ?? false,
    lossRate: opts.lossRate ?? 0,
    silentTo: opts.silentTo ?? [],
    sent: { eeg: 0, ppg: 0, imu: 0, lost: 0, dropped: 0 },

    command(bytes) {
      const n = bytes.length;
      let ok = n >= 3 && bytes[0] === n - 1 && bytes[n - 1] === 0x0a;
      for (let i = 1; ok && i < n - 1; i++) if (bytes[i] < 0x20 || bytes[i] > 0x7e) ok = false;
      if (!ok) { self.badFrames++; return null; }
      let cmd = '';
      for (let i = 1; i < n - 1; i++) cmd += String.fromCharCode(bytes[i]);
      self.commands.push(cmd);
      let body: string | null = '{"rc":0}';
      if (cmd === 'd') { if (!self.streaming) owedMs = 0; self.streaming = true; }
      else if (cmd === 'h') self.streaming = false;
      else if (cmd === 'p50' || cmd === 'p51') self.optical = true;
      else if (cmd === 'p20' || cmd === 'p21') self.optical = false;
      else if (cmd === 'k') body = '{"rc":0}';
      else if (cmd === 's') body = `{"hn":"${self.name}","sn":"0000-SIM0-0000","ma":"00-55-da-b0-00-00","id":"00000000 00000000 00000000","bp":${battery},"ts":0,"ps":${self.optical ? 50 : 21},"rc":0}`;
      else if (cmd.charAt(0) === 'v') body = '{"ap":"headset","sp":"synthetic","tp":"consumer","hw":"3.1","bn":27,"fw":"1.0.19","bl":"1.0.19","pv":1,"rc":0}';
      else body = null; // not a command this headset knows: it says nothing
      if (body === null || self.silentTo.indexOf(cmd) >= 0) return null;
      const out: Uint8Array[] = [];
      for (let i = 0; i < body.length; i += 19) {
        const part = body.slice(i, i + 19);
        const o = new Uint8Array(stale); // what follows the text is whatever was there before
        o[0] = part.length;
        for (let k = 0; k < part.length; k++) o[1 + k] = part.charCodeAt(k);
        stale.set(o);
        out.push(o);
      }
      return out;
    },

    advance(dtMs) {
      const out: Notification[] = [];
      if (!self.streaming) return out;
      owedMs += dtMs;
      const send = (code: number, bytes: Uint8Array, real: boolean) => {
        const lost = lrand() < self.lossRate; // drawn for every notification, so loss is repeatable
        if (!real) return;
        if (lost) self.sent.lost++;
        else out.push({ code, bytes });
      };
      while (owedMs >= LINK.eegPacketMs) {
        owedMs -= LINK.eegPacketMs;
        // Too far behind: this packet is generated (the head moves on) but never sent.
        const real = owedMs < LINK.maxBacklogMs;
        if (!real) self.sent.dropped++;
        const raws: number[][] = [[], [], [], []];
        for (let i = 0; i < 12; i++) {
          signal.eeg(uv);
          for (let ch = 0; ch < 4; ch++) raws[ch].push(clamp(Math.round(uv[ch] / 0.48828125 + 2048), 0, 4095));
        }
        const order = [0, 1, 2, 3];
        const r1 = lrand(), r2 = lrand(), r3 = lrand();
        if (self.shuffle) {
          const rs = [r1, r2, r3];
          for (let i = 3; i > 0; i--) { const j = Math.floor(rs[3 - i] * (i + 1)); const tmp = order[i]; order[i] = order[j]; order[j] = tmp; }
        }
        for (const ch of order) send(3 + ch, eegBytes(eegSeq, raws[ch]), real);
        eegSeq = (eegSeq + 1) & 0xffff;
        if (real) self.sent.eeg++;
        t += 12 / SIM.eegRateHz;

        // Optical: six 24-bit unsigned values a packet, three channels with one counter.
        while (ppgT < t) {
          const pk = [head(ppgSeq), head(ppgSeq), head(ppgSeq)];
          for (let i = 0; i < 6; i++) {
            signal.ppg(p3);
            for (let k = 0; k < 3; k++) {
              const v = clamp(Math.round(p3[k]), 0, 0xffffff);
              pk[k][2 + 3 * i] = (v >> 16) & 255;
              pk[k][3 + 3 * i] = (v >> 8) & 255;
              pk[k][4 + 3 * i] = v & 255;
            }
          }
          ppgT += 6 / SIM.ppgRateHz;
          if (!self.optical) continue; // the heart beats on; nothing is sent, the counter does not move
          for (let k = 0; k < 3; k++) send(0x0f + k, pk[k], real);
          ppgSeq = (ppgSeq + 1) & 0xffff;
          if (real) self.sent.ppg++;
        }
        // Movement: three (x, y, z) signed 16-bit samples a packet; accelerometer 1/16384 g a step,
        // gyroscope 0.0074768 deg/s a step. Two characteristics, each with its own values.
        while (imuT < t) {
          const a = head(imuSeq), g = head(imuSeq);
          for (let s = 0; s < 3; s++) {
            signal.motion(acc, gyro);
            for (let ax = 0; ax < 3; ax++) {
              put16(a, 2 + s * 6 + ax * 2, clamp(Math.round(acc[ax] * 16384), -32768, 32767));
              put16(g, 2 + s * 6 + ax * 2, clamp(Math.round(gyro[ax] / 0.0074768), -32768, 32767));
            }
          }
          imuT += 3 / SIM.imuRateHz;
          send(0x0a, a, real);
          send(0x09, g, real);
          imuSeq = (imuSeq + 1) & 0xffff;
          if (real) self.sent.imu++;
        }
        if (t - lastTel >= LINK.telemetryEveryS) {
          lastTel = t;
          const o = head(telSeq);
          telSeq = (telSeq + 1) & 0xffff;
          put16(o, 2, Math.round(battery * 512));
          put16(o, 4, 1800); // fuel gauge, x 2.2 mV
          put16(o, 6, 0);
          put16(o, 8, 30); // temperature, raw
          if (real) out.push({ code: 0x0b, bytes: o });
        }
      }
      return out;
    },

    reset() {
      self.streaming = false;
      self.optical = false;
      owedMs = 0;
    },
  };
  return self;
}
