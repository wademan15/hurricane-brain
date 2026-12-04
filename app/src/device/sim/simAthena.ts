/**
 * Synthetic Muse S Athena notification generator (characteristic 273e0013, preset p1041 / p1031).
 *
 * Wraps the same deterministic `createSignal` head used by Classic simulator mode, encoding:
 *  - EEG4 (0x11, 4 channels x 4 samples at 256 Hz, 14-bit unsigned)
 *  - OPTICS16 (0x36, 16 channels x 1 sample at 64 Hz, 20-bit unsigned, Beer-Lambert attenuated)
 *  - IMU (0x47, 6 channels x 3 samples at 52 Hz, 16-bit signed LE)
 *  - BATTERY_OLD (0x98, 20-byte battery block every 2 s)
 *
 * Kept separate from `signal.ts` and `headset.ts` so `e2e/personas/fake-muse.js` stays untouched.
 */
import { packUintLE } from '../bytes';
import {
  ACCEL_SCALE_G,
  ATHENA_BATTERY_DIVISOR,
  ATHENA_EEG_MIDPOINT,
  ATHENA_EEG_SCALE_UV,
  ATHENA_GYRO_SCALE_DPS,
  AthenaTag,
} from '../muse/constants';
import { createSignal, SIM, type Persona, type Signal } from './signal';

export interface AthenaHeadset {
  readonly signal: Signal;
  readonly name: string;
  streaming: boolean;
  command(bytes: Uint8Array): Uint8Array[] | null;
  advance(dtMs: number): Uint8Array[];
  reset(): void;
}

function packSub(tag: number, counter: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + payload.length);
  out[0] = tag;
  out[1] = counter & 0xff;
  out.set(payload, 5);
  return out;
}

function wrapPacket(pktSeq: number, subs: readonly Uint8Array[], clockTick: number): Uint8Array {
  let subBytes = 0;
  for (const s of subs) subBytes += s.length;
  const len = 9 + subBytes;
  const out = new Uint8Array(len);
  out[0] = len;
  out[1] = pktSeq & 0xff;
  new DataView(out.buffer).setUint32(2, clockTick >>> 0, true);
  let off = 9;
  for (const s of subs) {
    out.set(s, off);
    off += s.length;
  }
  return out;
}

const clampInt = (x: number, lo: number, hi: number): number => {
  const r = Math.round(x);
  return r < lo ? lo : r > hi ? hi : r;
};

/**
 * Beer-Lambert attenuation exponents per micromolar change (matching typical 730/850/660 nm
 * tissue extinction * pathlength so the real Rust MBLL solver recovers realistic uM shifts).
 */
const ATT_HBO = { nir: 0.0022, ir: 0.0058, red: 0.0016 };
const ATT_HBR = { nir: 0.0064, ir: 0.0038, red: 0.0115 };

export function createAthenaHeadset(opts: {
  name?: string;
  seed?: number;
  persona?: Persona;
  blinks?: boolean;
  muscle?: boolean;
  batteryPercent?: number;
} = {}): AthenaHeadset {
  const signal = createSignal(opts);
  const battery = opts.batteryPercent ?? 88;
  let streaming = false;
  let preset = 'p1031';
  let owedMs = 0;
  let t = 0;
  let optT = 0;
  let imuT = 0;
  let lastBat = -2;
  let pktSeq = 0;
  let eegCnt = 0;
  let optCnt = 0;
  let imuCnt = 0;
  let batCnt = 0;

  const uv = [0, 0, 0, 0];
  const p3 = [0, 0, 0];
  const acc = [0, 0, 0];
  const gyro = [0, 0, 0];
  const eegStepMs = (4 / SIM.eegRateHz) * 1000;

  // ATHENA_OPTICS_16 channel order:
  // 0:LO_NIR, 1:RO_NIR, 2:LO_IR, 3:RO_IR, 4:LI_NIR, 5:RI_NIR, 6:LI_IR, 7:RI_IR,
  // 8:LO_RED, 9:RO_RED, 10:LO_AMB, 11:RO_AMB, 12:LI_RED, 13:RI_RED, 14:LI_AMB, 15:RI_AMB
  const opticsSample = (timeS: number): number[] => {
    signal.ppg(p3);
    // Extract cardiac pulse waveform (-0.5..+1.5) from simulated IR channel.
    const pulseWave = (p3[1] - SIM.ppgDc[1]) / Math.max(1, SIM.ppgPulse[1]);
    // Mayer 0.095 Hz vascular wave + slow prefrontal task oxygenation wave after the 60 s auto-baseline locks.
    const mayer = 0.38 * Math.sin(2 * Math.PI * SIM.slowWaveHz * timeS);
    const effortEnv = timeS <= 62 ? 0 : 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, (timeS - 62) / 14));
    const wave = Math.sin(2 * Math.PI * 0.022 * Math.max(0, timeS - 62));
    const cortexBoost = effortEnv * (1.35 + 0.55 * wave);
    const superficial = 0.35 * mayer + 0.22 * effortEnv;

    // Sites: LO (0), RO (1), LI (2), RI (3)
    const hbo = [
      superficial + cortexBoost * 1.08, // LO (left outer: slightly stronger boost -> positive asymmetry)
      superficial + cortexBoost * 0.86, // RO (right outer)
      superficial * 0.95,               // LI (left inner short-separation)
      superficial * 0.92,               // RI (right inner short-separation)
    ];
    const hbr = [
      -0.34 * cortexBoost - 0.12 * mayer,
      -0.28 * cortexBoost - 0.12 * mayer,
      -0.10 * mayer,
      -0.10 * mayer,
    ];

    const amb = [4100, 4250, 3980, 4120];
    const i0 = 290000;
    const ch = (site: number, wl: 'nir' | 'ir' | 'red'): number => {
      const att = ATT_HBO[wl] * hbo[site] + ATT_HBR[wl] * hbr[site];
      // Calibrated AC/DC ratio between RED (~0.0056) and IR (~0.010) yields R ~ 0.56 -> SpO2 ~ 97-98%.
      const ac = wl === 'ir' ? 0.010 * pulseWave : wl === 'red' ? 0.0056 * pulseWave : 0.0065 * pulseWave;
      const outerScale = site < 2 ? 0.88 : 1.05;
      return clampInt(amb[site] + i0 * outerScale * Math.exp(-att) * (1 + ac), 0, 1048575);
    };

    return [
      ch(0, 'nir'), ch(1, 'nir'), ch(0, 'ir'), ch(1, 'ir'),
      ch(2, 'nir'), ch(3, 'nir'), ch(2, 'ir'), ch(3, 'ir'),
      ch(0, 'red'), ch(1, 'red'), amb[0], amb[1],
      ch(2, 'red'), ch(3, 'red'), amb[2], amb[3],
    ];
  };

  const self: AthenaHeadset = {
    signal,
    name: opts.name ?? 'MuseS-Athena-SIM',
    get streaming() { return streaming; },
    set streaming(v: boolean) { streaming = v; },

    command(bytes) {
      const n = bytes.length;
      if (n < 3 || bytes[0] !== n - 1 || bytes[n - 1] !== 0x0a) return null;
      let cmd = '';
      for (let i = 1; i < n - 1; i++) cmd += String.fromCharCode(bytes[i]);
      let body: string | null = '{"rc":0}';
      if (cmd === 'dc001' || cmd === 'd') {
        if (!streaming) owedMs = 0;
        streaming = true;
      } else if (cmd === 'h') {
        streaming = false;
      } else if (cmd.startsWith('p')) {
        preset = cmd;
      } else if (cmd === 'L1') {
        return null; // L1 is sent without awaiting a reply
      } else if (cmd === 'k') {
        body = '{"rc":0}';
      } else if (cmd === 's') {
        body = `{"hn":"${self.name}","sn":"0000-ATHENA-SIM","ma":"00-55-da-b9-00-01","bp":${battery},"ps":1041,"rc":0}`;
      } else if (cmd.startsWith('v')) {
        body = '{"ap":"headset","sp":"athena","tp":"consumer","hw":"4.0","fw":"3.1.19","pv":2,"rc":0}';
      } else {
        void preset;
        body = '{"rc":0}';
      }
      const out: Uint8Array[] = [];
      for (let i = 0; i < body.length; i += 19) {
        const part = body.slice(i, i + 19);
        const o = new Uint8Array(20);
        o[0] = part.length;
        for (let k = 0; k < part.length; k++) o[1 + k] = part.charCodeAt(k);
        out.push(o);
      }
      return out;
    },

    advance(dtMs) {
      const out: Uint8Array[] = [];
      if (!streaming) return out;
      owedMs = Math.min(owedMs + dtMs, 2000);
      while (owedMs >= eegStepMs) {
        owedMs -= eegStepMs;
        const subs: Uint8Array[] = [];

        // 4 samples of 4-channel EEG (sample-major: 16 x 14-bit unsigned)
        const eegRaw: number[] = [];
        for (let s = 0; s < 4; s++) {
          signal.eeg(uv);
          for (let ch = 0; ch < 4; ch++) {
            eegRaw.push(clampInt(uv[ch] / ATHENA_EEG_SCALE_UV + ATHENA_EEG_MIDPOINT, 0, 16383));
          }
        }
        subs.push(packSub(AthenaTag.EEG4, eegCnt++, packUintLE(eegRaw, 14)));
        t += 4 / SIM.eegRateHz;

        // 16-channel optics at 64 Hz (1 sample per 4 EEG samples!)
        while (optT < t - 1e-9) {
          optT += 1 / SIM.ppgRateHz;
          subs.push(packSub(AthenaTag.OPTICS16, optCnt++, packUintLE(opticsSample(optT), 20)));
        }

        // IMU: 3 samples per packet at 52 Hz
        while (imuT < t - 1e-9) {
          imuT += 3 / SIM.imuRateHz;
          const imuBuf = new Uint8Array(36);
          const dv = new DataView(imuBuf.buffer);
          let k = 0;
          for (let s = 0; s < 3; s++) {
            signal.motion(acc, gyro);
            for (let ax = 0; ax < 3; ax++) {
              dv.setInt16(k * 2, clampInt(acc[ax] / ACCEL_SCALE_G, -32768, 32767), true);
              k++;
            }
            for (let ax = 0; ax < 3; ax++) {
              dv.setInt16(k * 2, clampInt(gyro[ax] / ATHENA_GYRO_SCALE_DPS, -32768, 32767), true);
              k++;
            }
          }
          subs.push(packSub(AthenaTag.IMU, imuCnt++, imuBuf));
        }

        // Battery every 2 s
        if (t - lastBat >= 2) {
          lastBat = t;
          const batBuf = new Uint8Array(20);
          new DataView(batBuf.buffer).setUint16(0, clampInt(battery * ATHENA_BATTERY_DIVISOR, 0, 65535), true);
          subs.push(packSub(AthenaTag.BATTERY_OLD, batCnt++, batBuf));
        }

        // Split into packets <= 240 bytes so single-byte pktLen never overflows 255.
        let batch: Uint8Array[] = [];
        let batchBytes = 9;
        const clockTick = Math.round(t * 256);
        for (const sub of subs) {
          if (batch.length > 0 && batchBytes + sub.length > 235) {
            out.push(wrapPacket(pktSeq++, batch, clockTick));
            batch = [];
            batchBytes = 9;
          }
          batch.push(sub);
          batchBytes += sub.length;
        }
        if (batch.length > 0) out.push(wrapPacket(pktSeq++, batch, clockTick));
      }
      return out;
    },

    reset() {
      streaming = false;
      owedMs = 0;
    },
  };
  return self;
}
