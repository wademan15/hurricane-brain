// Browser-side fake Muse 2 (classic protocol) behind a fake navigator.bluetooth.
// Injected with page.addInitScript. Control from tests through window.__fm.
(() => {
  const SIG = (n) => `0000${n.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;
  const MU = (n) => `273e${n.toString(16).padStart(4, '0')}-4c4d-454d-96be-f03bac821358`;
  const fm = (window.__fm = {
    mode: 'good', // good | bad-ear | left-ear-off | noisy | flat | railed | blinks | jaw | off-head
    alpha: 1, // scale of the 10 Hz rhythm (eyes closed > 1, eyes open < 1)
    offUntil: 0, // switched off until this wall time (ms): connects fail
    deny: false, // requestDevice rejects like a cancelled chooser
    noBluetooth: false,
    failConnects: 0,
    stalled: false,
    commands: [],
    t: 0,
    packets: 0,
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
    notify(bytes) { if (!this.notifying) return; this.value = new DataView(bytes.buffer.slice(0)); this.dispatchEvent(new Event('characteristicvaluechanged')); }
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
  let streaming = false;
  fm.drop = () => { device.gatt.connected = false; streaming = false; for (const c of chars.values()) c.notifying = false; device.dispatchEvent(new Event('gattserverdisconnected')); };
  fm.isStreaming = () => streaming;
  // The power button: off for `ms`, then it answers connects again.
  fm.switchOff = (ms) => { fm.offUntil = Date.now() + ms; fm.drop(); };

  function reply(json) {
    const b = new TextEncoder().encode(json);
    for (let i = 0; i < b.length; i += 10) { const p = b.subarray(i, i + 10); const n = new Uint8Array(20); n[0] = p.length; n.set(p, 1); chars.get(1).notify(n); }
  }
  function onControl(bytes) {
    const cmd = new TextDecoder().decode(bytes.subarray(1, bytes[0])).trim();
    fm.commands.push(cmd);
    if (cmd === 'd') streaming = true;
    if (cmd === 'h') streaming = false;
    const body = cmd.startsWith('v') ? '{"fw":"1.3.4","hw":"fake","rc":0}' : cmd === 's' ? '{"hn":"Muse-FAKE","bp":71.5,"rc":0}' : '{"rc":0}';
    setTimeout(() => reply(body), 5);
  }

  // ---- signal ----
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const gauss = () => { let s = 0; for (let i = 0; i < 6; i++) s += rnd(); return (s - 3) * 1.41; };
  const pink = [0, 0, 0, 0];
  function sampleUv(ch, t) {
    const m = fm.mode;
    if (m === 'flat' || m === 'off-head') return m === 'flat' ? 0 : 900 * Math.sin(2 * Math.PI * 50 * t) + 300 * gauss();
    if (m === 'railed') return 999;
    pink[ch] = 0.97 * pink[ch] + gauss() * 3;
    let v = 14 * fm.alpha * Math.sin(2 * Math.PI * 10 * t + ch) + 8 * Math.sin(2 * Math.PI * 6.18 * t + ch * 0.7) + pink[ch] + 2 * gauss();
    if (m === 'noisy') v += 90 * gauss();
    if (m === 'bad-ear' && (ch === 0 || ch === 3)) v = 700 * Math.sin(2 * Math.PI * 50 * t) + 250 * gauss();
    if (m === 'left-ear-off' && ch === 0) v = 700 * Math.sin(2 * Math.PI * 50 * t) + 250 * gauss();
    if (m === 'blinks' && (ch === 1 || ch === 2) && (t % 2.5) < 0.25) v += 300 * Math.sin(Math.PI * ((t % 2.5) / 0.25));
    if (m === 'jaw') v += 120 * Math.sin(2 * Math.PI * 70 * t) * gauss();
    return v;
  }
  const toRaw = (uv) => Math.max(0, Math.min(4095, Math.round(uv / 0.48828125 + 2048)));
  function eegPacket(seq, raw) {
    const o = new Uint8Array(20); o[0] = (seq >> 8) & 255; o[1] = seq & 255;
    for (let i = 0; i < 6; i++) { const a = raw[2 * i], b = raw[2 * i + 1]; o[2 + 3 * i] = a >> 4; o[3 + 3 * i] = ((a & 15) << 4) | (b >> 8); o[4 + 3 * i] = b & 255; }
    return o;
  }
  let eegSeq = 0, ppgSeq = 0, imuSeq = 0, telSeq = 0, ppgT = 0, imuT = 0, lastTel = 0;
  setInterval(() => {
    if (!streaming || fm.stalled || !device.gatt.connected) return;
    // 12 EEG samples per channel per tick (~46.9 ms of signal)
    const t0 = fm.t;
    for (let ch = 0; ch < 4; ch++) {
      const raw = []; for (let i = 0; i < 12; i++) raw.push(toRaw(sampleUv(ch, t0 + i / 256)));
      chars.get(3 + ch).notify(eegPacket(eegSeq, raw));
    }
    eegSeq = (eegSeq + 1) & 0xffff; fm.t += 12 / 256; fm.packets++;
    // PPG 64 Hz, 6 per packet; heart 66 bpm with respiratory variation
    while (ppgT < fm.t) {
      for (const [k, code] of [[0, 0x0f], [1, 0x10], [2, 0x11]].map(([a, b]) => [a, b])) {
        const o = new Uint8Array(20); o[0] = (ppgSeq >> 8) & 255; o[1] = ppgSeq & 255;
        for (let i = 0; i < 6; i++) {
          const tt = ppgT + i / 64; const hr = 1.1 + 0.08 * Math.sin(2 * Math.PI * 0.1 * tt);
          const v = Math.round(200000 + (fm.mode === 'off-head' ? 0 : 6000 * Math.max(0, Math.sin(2 * Math.PI * hr * tt)) ** 3) + 300 * gauss() + k * 1000);
          o[2 + 3 * i] = (v >> 16) & 255; o[3 + 3 * i] = (v >> 8) & 255; o[4 + 3 * i] = v & 255;
        }
        chars.get(code).notify(o);
      }
      ppgSeq = (ppgSeq + 1) & 0xffff; ppgT += 6 / 64;
    }
    while (imuT < fm.t) {
      const o = new Uint8Array(20); const dv = new DataView(o.buffer); dv.setUint16(0, imuSeq, false);
      const mv = fm.mode === 'noisy' ? 3000 : 40;
      for (let s = 0; s < 3; s++) { dv.setInt16(2 + s * 6, Math.round(mv * gauss()), false); dv.setInt16(4 + s * 6, Math.round(mv * gauss()), false); dv.setInt16(6 + s * 6, Math.round(16384 + mv * gauss()), false); }
      chars.get(10).notify(o);
      const g = new Uint8Array(o); chars.get(9).notify(g);
      imuSeq = (imuSeq + 1) & 0xffff; imuT += 3 / 52;
    }
    if (fm.t - lastTel > 2) { lastTel = fm.t; const o = new Uint8Array(20); const dv = new DataView(o.buffer); dv.setUint16(0, telSeq++, false); dv.setUint16(2, 37000, false); dv.setUint16(4, 1800, false); chars.get(11).notify(o); }
  }, 46.875);

  const bt = {
    requestDevice: async () => {
      await new Promise((r) => setTimeout(r, 200));
      if (fm.deny) throw Object.assign(new Error('User cancelled the requestDevice() chooser.'), { name: 'NotFoundError' });
      return device;
    },
    getAvailability: async () => true,
    getDevices: async () => [device],
    addEventListener() {}, removeEventListener() {},
  };
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, get: () => (fm.noBluetooth ? undefined : bt) });
})();
