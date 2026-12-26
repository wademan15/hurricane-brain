/**
 * The simulator: a synthetic Muse 2 behind a fake Web Bluetooth, so the whole app can be tried
 * without a headset. Its bytes go through the real Muse decoder and the real signal engine, so
 * everything on screen is measured from this signal exactly as from a real headset.
 *
 * The head (signal.ts) is not a cartoon: a 1/f background, rhythms 0.5 to 2 Hz wide that wax and
 * wane, blinks, an occasional jaw burst, a pulse with a varying rate, a still head under gravity.
 * The link (headset.ts) is not tidy either: bursts by connection event, catch-up after a late
 * timer, shuffled notifications, a rare lost one, counters that wrap in the first minute.
 *
 * Scenes (SIM_SCENES). The default, "realistic", is an ordinary resting person: alpha, a theta
 * rhythm at 6.6 Hz and a weak beta at 18 Hz, none of them at a golden ratio or an octave, with
 * natural blinks and an occasional jaw burst. The engine should, and does, read "not holding"
 * there. "alpha" is alpha alone (one rhythm, no pair). "golden" is alpha with partners planted at
 * alpha / 1.618 and alpha x 1.618 (6.18, 10, 16.18 Hz). "octave" is alpha with partners planted at
 * alpha / 2 and alpha x 2 (5, 10, 20 Hz). "harmony" has a golden and an octave cascade at once,
 * which is what the Harmony state asks for, and its rhythm at alpha x 1.618 is made from alpha and
 * a faint one at alpha / 1.618, so its phase is the sum of theirs: the harmony indicator has
 * something to find, and the golden scene is its control (three independent phases). "delta" and
 * "gamma" have one slow or fast rhythm beside a weaker alpha. Harmony is an eyes-closed scene: no blinks, because harmony
 * takes no data within a second of one. Each planted cascade has two steps (three peaks), which
 * is what the live screen calls a cascade. "tour" is a slow 300 s story (SIM.tour): no rhythm, alpha alone, an octave
 * partner, a golden ratio partner, both, and back. The scene can be changed while streaming
 * (setScene): the same head carries on, with the new scene's rhythms. In every scene the rhythms have real widths and wax and wane; whether the app shows
 * "octave", "golden ratio" or nothing is the engine's measurement of that signal, not a script.
 *
 * Deterministic: the signal and which notifications are lost depend on the seed only. When the
 * bursts arrive depends on the browser's timers, as it does with a real radio.
 */
import type { BluetoothLike } from '../ble';
import { createHeadset, LINK } from './headset';
import { SIM_LINK, SIM_SEED } from './params';
import { createAthenaHeadset } from './simAthena';

const SIG = (n: number) => `0000${n.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;
const MU = (n: number) => `273e${n.toString(16).padStart(4, '0')}-4c4d-454d-96be-f03bac821358`;

export const SIM_DEVICE_NAME = 'Cohereah Simulator';
export const SIM_ATHENA_NAME = 'Cohereah Athena Simulator';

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
    this.value = new DataView(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    this.dispatchEvent(new Event('characteristicvaluechanged'));
  }
}

export type SimScene = 'realistic' | 'alpha' | 'golden' | 'harmony' | 'octave' | 'delta' | 'gamma' | 'tour';

/** The simulator's scenes, default first. */
export const SIM_SCENES: readonly { id: SimScene; label: string }[] = [
  { id: 'realistic', label: 'Realistic' },
  { id: 'alpha', label: 'Alpha only' },
  { id: 'golden', label: 'Golden ratio' },
  { id: 'harmony', label: 'Harmony' },
  { id: 'octave', label: 'Octave' },
  { id: 'delta', label: 'Delta' },
  { id: 'gamma', label: 'Gamma' },
  { id: 'tour', label: 'Tour' },
];

/** The scene that has something to find for a training target the ordinary resting head does not show. */
export const SCENE_FOR: Readonly<Partial<Record<string, SimScene>>> = { delta: 'delta', gamma: 'gamma', phi: 'golden', octave: 'octave', both: 'harmony' };

export type SimModel = 'classic' | 'athena';

export interface SimMuse {
  bluetooth: BluetoothLike;
  readonly scene: SimScene;
  readonly model: SimModel;
  /** Change what the head plays, while streaming. */
  setScene(scene: SimScene): void;
  stop(): void;
}

const personaOf = (scene: SimScene) => (scene === 'realistic' ? 'resting' : scene);

export function createSimMuse(opts: { scene?: SimScene; model?: SimModel } = {}): SimMuse {
  let scene: SimScene = opts.scene ?? 'realistic';
  const model: SimModel = opts.model ?? 'classic';
  const isAthena = model === 'athena';
  const athena = isAthena
    ? createAthenaHeadset({
        name: SIM_ATHENA_NAME,
        seed: SIM_SEED,
        persona: personaOf(scene),
        blinks: scene !== 'tour' && scene !== 'harmony',
        muscle: true,
        batteryPercent: 88,
      })
    : null;
  const headset = createHeadset({
    name: SIM_DEVICE_NAME,
    seed: SIM_SEED,
    persona: personaOf(scene),
    blinks: scene !== 'tour' && scene !== 'harmony', // the tour blinks by itself while the "eyes are open" (no alpha); harmony is eyes closed
    muscle: true,
    shuffle: SIM_LINK.shuffle,
    lossRate: SIM_LINK.lossRate,
    batteryPercent: 88,
  });
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let last = 0;
  const codes = isAthena ? [1, 0x13, 0x14] : [1, 3, 4, 5, 6, 7, 9, 10, 11, 0x0f, 0x10, 0x11];
  const chars = new Map<number, Char>();
  const onControl = (bytes: Uint8Array) => {
    const reply = athena ? athena.command(bytes) : headset.command(bytes);
    if (reply) setTimeout(() => { for (const r of reply) chars.get(1)!.notify(r); }, LINK.replyDelayMs);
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
  device.name = isAthena ? SIM_ATHENA_NAME : SIM_DEVICE_NAME;
  device.id = isAthena ? 'cohereah-sim-athena' : 'cohereah-sim';
  const drop = () => {
    gatt.connected = false;
    headset.reset();
    athena?.reset();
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

  // Connection events: the gap between them varies (timing only; it never touches the signal).
  let ts = SIM_SEED >>> 0;
  const gap = () => {
    ts = (Math.imul(ts, 1664525) + 1013904223) >>> 0;
    const [lo, hi] = LINK.burstyEventMs;
    return lo + ((hi - lo) * ts) / 4294967296;
  };
  const event = () => {
    if (!running) return;
    const now = performance.now();
    const dt = now - last;
    last = now;
    if (gatt.connected) {
      if (athena) {
        for (const bytes of athena.advance(dt)) chars.get(0x13)!.notify(bytes);
      } else {
        for (const n of headset.advance(dt)) chars.get(n.code)!.notify(n.bytes);
      }
    }
    timer = setTimeout(event, gap());
  };
  function start() {
    if (running) return;
    running = true;
    last = performance.now();
    timer = setTimeout(event, gap());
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
    get model() { return model; },
    setScene(next: SimScene) {
      scene = next;
      const s = athena ? athena.signal : headset.signal;
      s.persona = personaOf(next);
      s.blinks = next !== 'tour' && next !== 'harmony';
      s.tourFrom = s.t;
    },
    stop() {
      running = false;
      if (timer) clearTimeout(timer);
      timer = null;
      if (gatt.connected) drop();
    },
  };
}
