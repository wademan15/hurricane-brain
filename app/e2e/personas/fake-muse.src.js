// Browser-side fake Muse 2 (classic protocol) behind a fake navigator.bluetooth.
// SOURCE of the last part of fake-muse.js. Do not inject this file: inject fake-muse.js, which
// build-fake.mjs makes from src/device/sim/signal.ts + headset.ts (types stripped) + this file.
// `createHeadset`, `LINK` and `SIM` come from those two.
//
// Control from tests through window.__fm. Set fm.mode at any time:
//   good        the default person: alpha, theta at 6.6 Hz, a weak beta. NOT golden.
//   golden      alpha with theta planted at alpha / 1.618 and beta at alpha x 1.618.
//   alpha       alpha alone, no other rhythm.
//   octave      alpha with partners planted at alpha / 2 and alpha x 2.
//   blinkyGood  good contact, natural blinks (110 to 250 uV) on AF7 and AF8.
//   bad-ear | left-ear-off | noisy | flat | railed | blinks | jaw | off-head   contact faults.
// and three that change the link, with the default person on it:
//   bursty      30 to 90 ms connection events, shuffled channel order, 0.5% of notifications lost.
//   slowReplies no reply to h and v1.
//   appHeld     Chrome's list stays empty; the chooser ends as a cancel does (NotFoundError).
// The link switches can also be set one by one: fm.bursty, fm.headset.shuffle, fm.headset.lossRate,
// fm.headset.silentTo, fm.appHeld.
const SIG = (n) => `0000${n.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;
const MU = (n) => `273e${n.toString(16).padStart(4, '0')}-4c4d-454d-96be-f03bac821358`;
const headset = createHeadset({ name: 'Muse-FAKE', seed: 12345, persona: 'resting', batteryPercent: 71.5 });
const CONTACTS = ['bad-ear', 'left-ear-off', 'noisy', 'flat', 'railed', 'blinks', 'jaw', 'off-head'];
let mode = 'good';
const fm = (window.__fm = {
  get mode() { return mode; },
  set mode(m) {
    mode = m;
    const s = headset.signal;
    s.persona = m === 'golden' || m === 'alpha' || m === 'octave' ? m : 'resting';
    s.blinks = m === 'blinkyGood';
    s.contact = CONTACTS.includes(m) ? m : 'good';
    fm.bursty = m === 'bursty';
    headset.shuffle = m === 'bursty';
    headset.lossRate = m === 'bursty' ? 0.005 : 0;
    headset.silentTo = m === 'slowReplies' ? ['h', 'v1'] : [];
    fm.appHeld = m === 'appHeld';
  },
  /** Scale of the 10 Hz rhythm (eyes closed > 1, eyes open < 1). */
  get alpha() { return headset.signal.alphaGain; },
  set alpha(g) { headset.signal.alphaGain = g; },
  offUntil: 0, // switched off until this wall time (ms): connects fail
  bursty: false,
  appHeld: false,
  deny: false, // requestDevice rejects like a cancelled chooser
  noBluetooth: false,
  failConnects: 0,
  stalled: false, // the radio is stuck: nothing arrives; on release the headset catches up, then drops what it could not keep
  headset,
  commands: headset.commands,
  requests: 0, // requestDevice calls
  events: 0, // connection events that delivered something
  get t() { return headset.signal.t; },
  get packets() { return headset.sent.eeg; },
});

class Char extends EventTarget {
  constructor(code) { super(); this.uuid = MU(code); this.code = code; this.value = null; this.notifying = false;
    this.properties = { notify: true, writeWithoutResponse: code === 1, write: false, read: false }; }
  async startNotifications() { this.notifying = true; return this; }
  async stopNotifications() { this.notifying = false; return this; }
  async writeValueWithoutResponse(b) { onControl(new Uint8Array(b.buffer ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) : b)); }
  async writeValueWithResponse(b) { return this.writeValueWithoutResponse(b); }
  async writeValue(b) { return this.writeValueWithoutResponse(b); }
  async readValue() { return new DataView(new ArrayBuffer(1)); }
  notify(bytes) { if (!this.notifying) return; this.value = new DataView(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)); this.dispatchEvent(new Event('characteristicvaluechanged')); }
}
const codes = [1, 3, 4, 5, 6, 7, 9, 10, 11, 0x0f, 0x10, 0x11];
const chars = new Map(codes.map((c) => [c, new Char(c)]));
const service = { uuid: SIG(0xfe8d), getCharacteristics: async () => [...chars.values()],
  getCharacteristic: async (id) => { const c = [...chars.values()].find((x) => x.uuid === id); if (!c) throw Object.assign(new Error('nf'), { name: 'NotFoundError' }); return c; } };
const device = new EventTarget();
device.name = 'Muse-FAKE'; device.id = 'fake-muse';
device.gatt = {
  connected: false, device,
  connect: async () => {
    await new Promise((r) => setTimeout(r, 150));
    if (fm.failConnects > 0) { fm.failConnects--; throw Object.assign(new Error('Connection failed for unknown reason.'), { name: 'NetworkError' }); }
    if (Date.now() < fm.offUntil) throw Object.assign(new Error('Connection failed for unknown reason.'), { name: 'NetworkError' });
    device.gatt.connected = true; return device.gatt;
  },
  disconnect: () => { if (device.gatt.connected) fm.drop(); },
  getPrimaryService: async (id) => { if (id === 0xfe8d || id === SIG(0xfe8d)) return service; throw Object.assign(new Error('no service'), { name: 'NotFoundError' }); },
};
fm.drop = () => { device.gatt.connected = false; headset.reset(); for (const c of chars.values()) c.notifying = false; device.dispatchEvent(new Event('gattserverdisconnected')); };
fm.isStreaming = () => headset.streaming;
// The power button: off for `ms`, then it answers connects again.
fm.switchOff = (ms) => { fm.offUntil = Date.now() + ms; fm.drop(); };

function onControl(bytes) {
  const reply = headset.command(bytes);
  if (reply) setTimeout(() => { for (const r of reply) chars.get(1).notify(r); }, LINK.replyDelayMs);
}

// Connection events. Samples are owed by the wall clock, so a late timer is followed by a burst.
let last = performance.now();
let ts = 987654321;
const gap = () => {
  if (!fm.bursty) return LINK.steadyEventMs;
  ts = (Math.imul(ts, 1664525) + 1013904223) >>> 0;
  return LINK.burstyEventMs[0] + ((LINK.burstyEventMs[1] - LINK.burstyEventMs[0]) * ts) / 4294967296;
};
const event = () => {
  setTimeout(event, gap());
  if (fm.stalled) return; // time keeps running: `last` is not moved
  const now = performance.now();
  const dt = now - last;
  last = now;
  if (!device.gatt.connected) return;
  const due = headset.advance(dt);
  if (due.length) fm.events++;
  for (const n of due) chars.get(n.code).notify(n.bytes);
};
setTimeout(event, gap());

const bt = {
  requestDevice: async () => {
    fm.requests++;
    // The Muse phone app (or a system pairing) holds the headset: Chrome's list stays empty and
    // the person gives up. Chrome ends that exactly as it ends a cancel.
    await new Promise((r) => setTimeout(r, fm.appHeld ? 1500 : 200));
    if (fm.deny || fm.appHeld) throw Object.assign(new Error('User cancelled the requestDevice() chooser.'), { name: 'NotFoundError' });
    return device;
  },
  getAvailability: async () => true,
  getDevices: async () => [device],
  addEventListener() {}, removeEventListener() {},
};
Object.defineProperty(navigator, 'bluetooth', { configurable: true, get: () => (fm.noBluetooth ? undefined : bt) });
