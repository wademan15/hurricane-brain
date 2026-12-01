/**
 * The simulator: a synthetic Muse 2 behind a fake Web Bluetooth, so the whole app can be tried
 * without a headset. Its bytes go through the real Muse decoder and the real signal engine, so
 * everything on screen is measured from this signal exactly as from a real headset.
 *
 * The signal is deterministic (seeded). Scenes: alpha only (the default: what most people show
 * most of the time), a golden ratio cascade building (3.82, 6.18, 10, 16.18 Hz, 26.18 Hz forming),
 * an octave cascade (5, 10, 20 Hz), or a 120 s story with both rising and fading. Pink background noise per
 * sensor, a pulse with breathing variation, and a still head.
 */
import type { BluetoothLike } from '../ble';
import { SIM } from './params';

const SIG = (n: number) => `0000${n.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;
const MU = (n: number) => `273e${n.toString(16).padStart(4, '0')}-4c4d-454d-96be-f03bac821358`;

export const SIM_DEVICE_NAME = 'Cohereah Simulator';

class Char extends EventTarget {
  readonly uuid: string;
  value: DataView | null = null;
  notifying = false;
  readonly properties: { notify: boolean; writeWithoutResponse: boolean; write: boolean; read: boolean };
  private readonly onWrite: (b: Uint8Array) => void;
  constructor(code: number, onWrite: (b: Uint8Array) => void) {
    super();
    this.onWrite = onWrite;
    this.uuid = MU(code);
    this.properties = { notify: true, writeWithoutResponse: code === 1, write: false, read: false };
  }
  async startNotifications() { this.notifying = true; return this; }
  async stopNotifications() { this.notifying = false; return this; }
  async writeValueWithoutResponse(b: BufferSource) {
    const u = b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    this.onWrite(u.slice());
  }
  async writeValueWithResponse(b: BufferSource) { return this.writeValueWithoutResponse(b); }
  async writeValue(b: BufferSource) { return this.writeValueWithoutResponse(b); }
  async readValue() { return new DataView(new ArrayBuffer(1)); }
  notify(bytes: Uint8Array) {
    if (!this.notifying) return;
    this.value = new DataView(bytes.buffer.slice(0));
    this.dispatchEvent(new Event('characteristicvaluechanged'));
  }
}

/** Smooth 0..1 ramp between a and b seconds. */
const ramp = (t: number, a: number, b: number) => (t <= a ? 0 : t >= b ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * (t - a)) / (b - a)));
/** On between [a, b] with soft edges of e seconds. */
const window_ = (t: number, a: number, b: number, e: number) => ramp(t, a, a + e) * (1 - ramp(t, b - e, b));

interface Tone { f: number; uv: number; env: (s: number) => number }
const PHI = (1 + Math.sqrt(5)) / 2;

/** What the simulator plays. Alpha is what most people show most of the time: one alpha peak, no pair. */
export type SimScene = 'alpha' | 'golden' | 'octave' | 'story';
export const SIM_SCENES: { id: SimScene; label: string }[] = [
  { id: 'alpha', label: 'Alpha only' },
  { id: 'golden', label: 'Golden ratio cascade' },
  { id: 'octave', label: 'Octave cascade' },
  { id: 'story', label: 'Both, building and fading' },
];

function tonesFor(scene: SimScene): Tone[] {
  const on = (from: number) => (s: number) => ramp(s, from, from + 8);
  if (scene === 'alpha') return [{ f: 10, uv: SIM.alphaUv, env: () => 1 }];
  if (scene === 'golden') return [
    { f: 10, uv: SIM.alphaUv, env: () => 1 },
    { f: 10 / PHI, uv: 10, env: on(4) },
    { f: 10 * PHI, uv: 7, env: on(14) },
    { f: 10 / PHI / PHI, uv: 12, env: on(24) },
    { f: 10 * PHI * PHI, uv: 4.5, env: (s) => 0.75 * ramp(s, 40, 70) },
  ];
  if (scene === 'octave') return [
    { f: 10, uv: SIM.alphaUv, env: () => 1 },
    { f: 5, uv: 9, env: on(4) },
    { f: 20, uv: 6, env: on(14) },
  ];
  return story();
}

/** The story, one cycle of SIM.cycleS seconds. */
function story(): Tone[] {
  const C = SIM.cycleS;
  return [
    { f: 10, uv: SIM.alphaUv, env: () => 1 },
    { f: 10 / PHI, uv: 10, env: (s) => window_(s, 0.12 * C, 0.9 * C, 6) },
    { f: 10 * PHI, uv: 7, env: (s) => window_(s, 0.22 * C, 0.88 * C, 6) },
    { f: 10 / PHI / PHI, uv: 12, env: (s) => window_(s, 0.32 * C, 0.85 * C, 6) },
    // The fifth member forms slowly and never fully locks.
    { f: 10 * PHI * PHI, uv: 4.5, env: (s) => 0.75 * window_(s, 0.5 * C, 0.84 * C, 14) },
    // The octave chain on its own rail.
    { f: 5, uv: 9, env: (s) => window_(s, 0.45 * C, 0.95 * C, 6) },
    { f: 20, uv: 5, env: (s) => window_(s, 0.55 * C, 0.95 * C, 6) },
  ];
}

export interface SimMuse {
  bluetooth: BluetoothLike;
  scene: SimScene;
  setScene(scene: SimScene): void;
  stop(): void;
}

export function createSimMuse(initial: SimScene = 'alpha'): SimMuse {
  let scene = initial;
  let sceneT0 = 0;
  let streaming = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  const codes = [1, 3, 4, 5, 6, 7, 9, 10, 11, 0x0f, 0x10, 0x11];
  const chars = new Map<number, Char>();
  const reply = (json: string) => {
    const b = new TextEncoder().encode(json);
    for (let i = 0; i < b.length; i += 10) {
      const p = b.subarray(i, i + 10);
      const n = new Uint8Array(20);
      n[0] = p.length;
      n.set(p, 1);
      chars.get(1)!.notify(n);
    }
  };
  const onControl = (bytes: Uint8Array) => {
    const cmd = new TextDecoder().decode(bytes.subarray(1, bytes[0])).trim();
    if (cmd === 'd') streaming = true;
    if (cmd === 'h') streaming = false;
    const body = cmd.startsWith('v') ? '{"fw":"1.3.4","hw":"sim","rc":0}' : cmd === 's' ? `{"hn":"${SIM_DEVICE_NAME}","bp":88,"rc":0}` : '{"rc":0}';
    setTimeout(() => reply(body), 5);
  };
  for (const c of codes) chars.set(c, new Char(c, onControl));
  const service = {
    uuid: SIG(0xfe8d),
    getCharacteristics: async () => [...chars.values()],
    getCharacteristic: async (id: string) => {
      const c = [...chars.values()].find((x) => x.uuid === id);
      if (!c) throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
      return c;
    },
  };
  const device = new EventTarget() as EventTarget & { name: string; id: string; gatt: Record<string, unknown> };
  device.name = SIM_DEVICE_NAME;
  device.id = 'cohereah-sim';
  const drop = () => {
    gatt.connected = false;
    streaming = false;
    for (const c of chars.values()) c.notifying = false;
    device.dispatchEvent(new Event('gattserverdisconnected'));
  };
  const gatt = {
    connected: false,
    device,
    connect: async () => {
      await new Promise((r) => setTimeout(r, 150));
      gatt.connected = true;
      start();
      return gatt;
    },
    disconnect: () => { if (gatt.connected) drop(); },
    getPrimaryService: async (id: number | string) => {
      if (id === 0xfe8d || id === SIG(0xfe8d)) return service;
      throw Object.assign(new Error('no service'), { name: 'NotFoundError' });
    },
  };
  device.gatt = gatt;

  // ---- signal (seeded, so every run is the same) ----
  let seed = 20261201;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const gauss = () => { let s = 0; for (let i = 0; i < 6; i++) s += rnd(); return (s - 3) * 1.41; };
  const pink = [0, 0, 0, 0];
  let tones = tonesFor(scene);
  let phase = tones.map(() => [0, 0, 0, 0]);
  let t = 0;
  // Sensor weights: temporal sensors (TP9, TP10) carry slow rhythms more, frontal ones less.
  const W = [1, 0.75, 0.75, 1];
  const sampleUv = (ch: number, tt: number) => {
    pink[ch] = 0.97 * pink[ch] + gauss() * 3;
    const s = scene === 'story' ? tt % SIM.cycleS : tt - sceneT0;
    let v = pink[ch] + 1.6 * gauss();
    tones.forEach((tone, k) => {
      // A slow, small frequency wander, as real rhythms have.
      const f = tone.f * (1 + 0.004 * Math.sin((2 * Math.PI * tt) / (37 + 11 * k)));
      // Each rhythm also drifts in phase on its own (the same drift at every sensor), so two
      // rhythms an octave apart are independent rhythms, not one wave and its harmonic.
      const n = Math.round(tt * 256);
      const u = (x: number) => { const r = Math.sin(x) * 43758.5453; return r - Math.floor(r); };
      phase[k][ch] += (2 * Math.PI * f) / 256 + SIM.phaseDrift * (u(n * 12.9898 + k * 78.233) + u(n * 39.3468 + k * 11.135) - 1);
      v += W[ch] * tone.uv * tone.env(s) * Math.sin(phase[k][ch] + ch * 0.6);
    });
    return v;
  };
  const toRaw = (uv: number) => Math.max(0, Math.min(4095, Math.round(uv / 0.48828125 + 2048)));
  const eegPacket = (seq: number, raw: number[]) => {
    const o = new Uint8Array(20);
    o[0] = (seq >> 8) & 255;
    o[1] = seq & 255;
    for (let i = 0; i < 6; i++) {
      const a = raw[2 * i], b = raw[2 * i + 1];
      o[2 + 3 * i] = a >> 4;
      o[3 + 3 * i] = ((a & 15) << 4) | (b >> 8);
      o[4 + 3 * i] = b & 255;
    }
    return o;
  };
  let eegSeq = 0, ppgSeq = 0, imuSeq = 0, telSeq = 0, ppgT = 0, imuT = 0, lastTel = 0, beatPhase = 0;
  const tick = () => {
    if (!streaming || !gatt.connected) return;
    for (let ch = 0; ch < 4; ch++) {
      const raw: number[] = [];
      for (let i = 0; i < 12; i++) raw.push(toRaw(sampleUv(ch, t + i / 256)));
      chars.get(3 + ch)!.notify(eegPacket(eegSeq, raw));
    }
    eegSeq = (eegSeq + 1) & 0xffff;
    t += 12 / 256;
    // Pulse at 64 Hz: about 62 beats a minute, faster on the in-breath (breathing 6 a minute).
    while (ppgT < t) {
      const vals: number[] = [];
      for (let i = 0; i < 6; i++) {
        const tt = ppgT + i / 64;
        const hz = SIM.heartBpm / 60 + 0.09 * Math.sin(2 * Math.PI * 0.1 * tt);
        beatPhase += hz / 64;
        vals.push(6000 * Math.max(0, Math.sin(2 * Math.PI * beatPhase)) ** 3 + 250 * gauss());
      }
      [0x0f, 0x10, 0x11].forEach((code, k) => {
        const o = new Uint8Array(20);
        o[0] = (ppgSeq >> 8) & 255;
        o[1] = ppgSeq & 255;
        for (let i = 0; i < 6; i++) {
          const v = Math.round(200000 + vals[i] * (1 - 0.2 * k) + k * 1000);
          o[2 + 3 * i] = (v >> 16) & 255;
          o[3 + 3 * i] = (v >> 8) & 255;
          o[4 + 3 * i] = v & 255;
        }
        chars.get(code)!.notify(o);
      });
      ppgSeq = (ppgSeq + 1) & 0xffff;
      ppgT += 6 / 64;
    }
    while (imuT < t) {
      const o = new Uint8Array(20);
      const dv = new DataView(o.buffer);
      dv.setUint16(0, imuSeq, false);
      for (let s = 0; s < 3; s++) {
        dv.setInt16(2 + s * 6, Math.round(30 * gauss()), false);
        dv.setInt16(4 + s * 6, Math.round(30 * gauss()), false);
        dv.setInt16(6 + s * 6, Math.round(16384 + 30 * gauss()), false);
      }
      chars.get(10)!.notify(o);
      chars.get(9)!.notify(new Uint8Array(o));
      imuSeq = (imuSeq + 1) & 0xffff;
      imuT += 3 / 52;
    }
    if (t - lastTel > 2) {
      lastTel = t;
      const o = new Uint8Array(20);
      const dv = new DataView(o.buffer);
      dv.setUint16(0, telSeq++, false);
      dv.setUint16(2, 45000, false);
      dv.setUint16(4, 1800, false);
      chars.get(11)!.notify(o);
    }
  };
  function start() {
    if (!timer) timer = setInterval(tick, 46.875);
  }

  const bluetooth = {
    requestDevice: async () => {
      await new Promise((r) => setTimeout(r, 100));
      return device;
    },
    getAvailability: async () => true,
    getDevices: async () => [device],
    addEventListener() {},
    removeEventListener() {},
  } as unknown as BluetoothLike;
  return {
    bluetooth,
    get scene() { return scene; },
    setScene(next: SimScene) {
      scene = next;
      sceneT0 = t;
      tones = tonesFor(next);
      phase = tones.map(() => [0, 0, 0, 0]);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      if (gatt.connected) drop();
    },
  };
}
