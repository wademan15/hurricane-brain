/**
 * MuseJsonlEncoder: raw Muse decoder inputs in, `.muse.jsonl` lines out (docs/spec/muse-jsonl.md).
 *
 * Pure: no Bluetooth, no storage, no clock of its own. It takes the same DeviceInput records the
 * MusePipeline takes (raw notification bytes with their integer-microsecond arrival stamp, and
 * link changes), decodes each packet with the same pure decoders, and writes one JSON line per
 * native packet. Values are only scaled where the scale is exact and published (EEG µV,
 * accelerometer g, gyroscope °/s); optical counts stay raw. Nothing is filtered, held or filled.
 *
 * The one computed record is `hsi`: the Muse does not send its horseshoe indicator over Bluetooth,
 * so a horseshoe-style contact score is derived from the last second of raw EEG per channel and
 * marked `derived: true` (thresholds: RECORDER_HSI, spec section 14).
 */
import type { DeviceInput, LinkConfig, RawNotification } from '../types';
import { DeviceSlot } from '../types';
import {
  athenaAccelToG,
  athenaBatteryPercent,
  athenaEegToUv,
  athenaGyroToDps,
  athenaRaw,
  splitAthenaNotification,
} from '../muse/athena';
import {
  classicAccelToG,
  classicEegToUv,
  classicGyroToDps,
  parseClassicEeg,
  parseClassicImu,
  parseClassicPpg,
  parseClassicTelemetry,
} from '../muse/classic';
import { athenaEegNames, athenaOpticsNames, CLASSIC_EEG_CHARS, CLASSIC_EEG_NAMES, MuseChar } from '../muse/constants';
import { ControlAccumulator, decodeResponseFragment } from '../muse/control';
import { HEART_RATE_MEASUREMENT, parseHeartRateMeasurement } from '../polar/hrm';
import { ECG_RATE_HZ, PMD_CONTROL, PMD_DATA, parseEcgFrame } from '../polar/pmd';

/**
 * Recorder derived contact thresholds (spec section 14, "Recorder derived contact"). Provisional;
 * the calibration sessions are what will move them. SD is over the last 1 s of raw µV.
 */
export const RECORDER_HSI = {
  method: 'sd_1s',
  /** SD at or below this is a flat (open or shorted) input: bad. */
  flat_sd_uv: 1,
  /** SD up to this is good contact. */
  good_max_sd_uv: 50,
  /** SD up to this is usable; above is bad. */
  ok_max_sd_uv: 100,
  /** Any sample at or beyond this magnitude is a railed input: bad (Classic full scale is ±1000 µV). */
  rail_uv: 980,
  /** Fewest samples in the window for a score; fewer gives null. */
  min_samples: 128,
} as const;

/** Classic PPG characteristic -> spec channel name (0x000f ambient, 0x0010 infrared, 0x0011 red; NOTES.md). */
export const CLASSIC_PPG_JSONL_NAMES: Record<number, string> = {
  [MuseChar.PPG_AMBIENT]: 'ambient',
  [MuseChar.PPG_INFRARED]: 'ir',
  [MuseChar.PPG_RED]: 'red',
};

const EEG_FS = 256;

/** A JSON value safe to stringify. */
export type JsonlRecord = Record<string, unknown> & { type: string };

export interface EncoderStats {
  /** Sensor packets written (eeg, ppg, fnirs, accel, gyro, telemetry). */
  packets: number;
  /** Packets lost, counted from counter skips. */
  droppedSeq: number;
  disconnects: number;
  /** Lines written, every type. */
  lines: number;
}

export type HsiValue = 1 | 2 | 4 | null;

interface SeqState {
  last: number;
  modulo: number;
}

/** Ring of the last second of samples of one EEG channel. */
class Ring {
  private buf = new Float64Array(EEG_FS);
  private n = 0;
  private i = 0;
  push(x: number): void {
    this.buf[this.i] = x;
    this.i = (this.i + 1) % this.buf.length;
    if (this.n < this.buf.length) this.n++;
  }
  clear(): void {
    this.n = 0;
    this.i = 0;
  }
  score(): { v: HsiValue; sd: number | null } {
    if (this.n < RECORDER_HSI.min_samples) return { v: null, sd: null };
    let s = 0;
    let railed = false;
    for (let k = 0; k < this.n; k++) {
      const x = this.buf[k];
      s += x;
      if (Math.abs(x) >= RECORDER_HSI.rail_uv) railed = true;
    }
    const m = s / this.n;
    let v = 0;
    for (let k = 0; k < this.n; k++) v += (this.buf[k] - m) ** 2;
    const sd = Math.sqrt(v / (this.n - 1));
    let score: HsiValue;
    if (railed || sd <= RECORDER_HSI.flat_sd_uv || sd > RECORDER_HSI.ok_max_sd_uv) score = 4;
    else if (sd > RECORDER_HSI.good_max_sd_uv) score = 2;
    else score = 1;
    return { v: score, sd: Math.round(sd * 100) / 100 };
  }
}

export interface ContactReading {
  values: Record<string, HsiValue>;
  sd: Record<string, number | null>;
}

/**
 * Stateful encoder for one recording. `t0Us` is the arrival stamp that is t_ms 0 (the moment the
 * recording started, on the session clock). Inputs stamped before it are dropped.
 */
export class MuseJsonlEncoder {
  readonly stats: EncoderStats = { packets: 0, droppedSeq: 0, disconnects: 0, lines: 0 };
  private config: LinkConfig | null = null;
  private seq = new Map<string, SeqState>();
  private rings = new Map<string, Ring>();
  private control = new ControlAccumulator();
  private nextHsiMs = 1000;
  private battery: number | null = null;
  /** Gyroscope magnitudes (°/s) of the last second, for the stillness check. */
  private gyroMag: number[] = [];
  private connectedOnce = false;
  private lastT = 0;
  /** Latest control replies, kept for the header (firmware, hardware). */
  version: Record<string, unknown> | null = null;

  private t0Us: number;
  private readonly emit: (rec: JsonlRecord) => void;

  constructor(t0Us: number, emit: (rec: JsonlRecord) => void) {
    this.t0Us = t0Us;
    this.emit = emit;
  }

  /** Restart the time origin (when the settle ends and recording begins). Counters are kept. */
  setOrigin(t0Us: number): void {
    this.t0Us = t0Us;
    this.nextHsiMs = 1000;
    this.lastT = 0;
  }

  /** Link configuration in force, if known (so recording can start mid-connection). */
  setConfig(config: LinkConfig | null): void {
    this.config = config;
    if (config) this.connectedOnce = true;
  }

  get linkConfig(): LinkConfig | null {
    return this.config;
  }

  /** Session-clock arrival stamp -> t_ms. Never goes backwards. */
  tMs(tUs: number): number {
    const t = (tUs - this.t0Us) / 1000;
    if (t > this.lastT) this.lastT = t;
    return this.lastT;
  }

  private out(rec: JsonlRecord): void {
    this.stats.lines++;
    this.emit(rec);
  }

  /** Feed one decoder input. `record` false updates contact and counters without writing (the settle). */
  push(input: DeviceInput, record = true): void {
    if (record && input.tUs < this.t0Us) record = false;
    if (input.slot === DeviceSlot.CHEST_STRAP) return this.onStrap(input, record);
    if (input.slot !== DeviceSlot.MUSE) return;
    if (input.type === 'link') return this.onLink(input.state, input.config ?? null, input.tUs, record);
    this.onRaw(input, record);
    if (record) this.maybeHsi(input.tUs);
  }

  /**
   * Chest strap (Polar H10 or any standard heart rate strap): one `rr` line per heart rate
   * notification, with the beat intervals exactly as sent (raw 1/1024 s units and ms), and the
   * strap's link changes as `ble` lines with `device: "strap"`. Optional: absent when no strap.
   */
  private onStrap(input: DeviceInput, record: boolean): void {
    if (!record) return;
    const tMs = this.tMs(input.tUs);
    if (input.type === 'link') {
      this.out({ type: 'ble', t_ms: tMs, device: 'strap', event: input.state === 'connected' ? 'connect' : 'disconnect', detail: input.config?.name ?? 'chest strap' });
      return;
    }
    if (input.char === PMD_DATA) {
      const e = parseEcgFrame(input.bytes);
      if (e) this.out({ type: 'ecg', t_ms: tMs, fs_hz: ECG_RATE_HZ, sensor_ns: e.sensorNs, uv: e.uv });
      return;
    }
    if (input.char === PMD_CONTROL) {
      this.out({ type: 'control', t_ms: tMs, device: 'strap', hex: Array.from(input.bytes, (b) => b.toString(16).padStart(2, '0')).join('') });
      return;
    }
    if (input.char !== HEART_RATE_MEASUREMENT) return;
    const m = parseHeartRateMeasurement(input.bytes);
    if (!m) return;
    this.out({ type: 'rr', t_ms: tMs, hr_bpm: m.bpm, contact: m.contact, rr_raw: m.rrRaw, rr_ms: m.rrMs.map((v) => Math.round(v * 1000) / 1000) });
  }

  private onLink(state: 'connected' | 'disconnected', config: LinkConfig | null, tUs: number, record: boolean): void {
    if (state === 'disconnected') {
      this.stats.disconnects++;
      if (record) this.out({ type: 'ble', t_ms: this.tMs(tUs), event: 'disconnect', detail: 'link lost' });
      return;
    }
    const again = this.connectedOnce;
    this.config = config;
    this.connectedOnce = true;
    this.seq.clear(); // counters restart on a new connection
    for (const r of this.rings.values()) r.clear();
    this.gyroMag = [];
    this.control = new ControlAccumulator();
    if (record) {
      const detail = [config?.name ?? '', config?.protocol ?? '', config?.preset ?? ''].filter(Boolean).join(' ');
      this.out({ type: 'ble', t_ms: this.tMs(tUs), event: again ? 'reconnect' : 'connect', detail });
    }
  }

  /** Counter check: returns packets missing before this one (0 if none or first). */
  private step(key: string, seq: number, modulo: number): number {
    const st = this.seq.get(key);
    this.seq.set(key, { last: seq, modulo });
    if (!st) return 0;
    const d = (seq - st.last + modulo) % modulo;
    // d == 1: in order. d == 0: duplicate. Large d (more than half the range): late or reordered.
    if (d <= 1 || d > modulo / 2) return 0;
    return d - 1;
  }

  private gap(tMs: number, stream: string, ch: string | null, from: number, to: number, missing: number, record: boolean): void {
    this.stats.droppedSeq += missing;
    if (!record) return;
    this.out({
      type: 'ble',
      t_ms: tMs,
      event: 'packet_gap',
      stream,
      ...(ch ? { ch } : {}),
      detail: `${ch ?? stream} seq jump ${from}->${to}`,
      missing,
    });
  }

  private seqCheck(stream: string, ch: string | null, seq: number, modulo: number, tMs: number, record: boolean): void {
    const key = `${stream}:${ch ?? ''}`;
    const prev = this.seq.get(key)?.last;
    const missing = this.step(key, seq, modulo);
    if (missing > 0 && prev !== undefined) this.gap(tMs, stream, ch, prev, seq, missing, record);
  }

  private ring(ch: string): Ring {
    let r = this.rings.get(ch);
    if (!r) this.rings.set(ch, (r = new Ring()));
    return r;
  }

  private onRaw(n: RawNotification, record: boolean): void {
    const tMs = record ? this.tMs(n.tUs) : 0;
    if (n.char === MuseChar.CONTROL) {
      for (const json of this.control.push(decodeResponseFragment(n.bytes))) {
        if ('fw' in json) this.version = json;
        if (typeof json.bp === 'number') this.battery = json.bp;
        if (record) this.out({ type: 'control', t_ms: tMs, json });
      }
      return;
    }
    if (n.char === MuseChar.ATHENA_DATA || n.char === MuseChar.ATHENA_DATA_2) return this.onAthena(n, tMs, record);

    const eegCh = CLASSIC_EEG_CHARS.indexOf(n.char);
    if (eegCh >= 0) {
      const p = parseClassicEeg(n.bytes);
      if (!p) return;
      const ch = CLASSIC_EEG_NAMES[eegCh];
      const samples = p.raw.map(classicEegToUv);
      const ring = this.ring(ch);
      for (const x of samples) ring.push(x);
      this.seqCheck('eeg', ch, p.seq, 65536, tMs, record);
      if (record) {
        this.stats.packets++;
        this.out({ type: 'eeg', t_ms: tMs, seq: p.seq, ch, samples });
      }
      return;
    }
    const ppgName = CLASSIC_PPG_JSONL_NAMES[n.char];
    if (ppgName) {
      const p = parseClassicPpg(n.bytes);
      if (!p) return;
      this.seqCheck('ppg', ppgName, p.seq, 65536, tMs, record);
      if (record) {
        this.stats.packets++;
        this.out({ type: 'ppg', t_ms: tMs, seq: p.seq, ch: ppgName, samples: p.raw });
      }
      return;
    }
    if (n.char === MuseChar.ACCEL || n.char === MuseChar.GYRO) {
      const p = parseClassicImu(n.bytes);
      if (!p) return;
      const accel = n.char === MuseChar.ACCEL;
      const f = accel ? classicAccelToG : classicGyroToDps;
      const samples = [0, 1, 2].map((s) => [0, 1, 2].map((a) => f(p.raw[s * 3 + a])));
      if (!accel) this.noteGyro(samples);
      this.seqCheck(accel ? 'accel' : 'gyro', null, p.seq, 65536, tMs, record);
      if (record) {
        this.stats.packets++;
        this.out({ type: accel ? 'accel' : 'gyro', t_ms: tMs, seq: p.seq, samples });
      }
      return;
    }
    if (n.char === MuseChar.TELEMETRY) {
      const t = parseClassicTelemetry(n.bytes);
      if (!t) return;
      this.battery = t.batteryPercent;
      if (record) {
        this.stats.packets++;
        this.out({
          type: 'telemetry',
          t_ms: tMs,
          seq: t.seq,
          battery_pct: t.batteryPercent,
          fuel_gauge_mv: t.fuelGaugeMv,
          temperature_raw: t.temperatureRaw,
        });
      }
    }
  }

  private onAthena(n: RawNotification, tMs: number, record: boolean): void {
    const split = splitAthenaNotification(n.bytes);
    for (const sp of split.subpackets) {
      const raw = athenaRaw(sp);
      const { kind, channels, samples } = sp.info;
      const stream = kind === 'eeg' ? 'eeg' : kind === 'optics' ? 'fnirs' : kind === 'imu' ? 'imu' : kind;
      if (kind !== 'battery') this.seqCheck(stream, `tag${sp.tag.toString(16)}`, sp.counter, 256, tMs, record);
      if (kind === 'eeg') {
        const names = athenaEegNames(channels);
        const per: Record<string, number[]> = {};
        names.forEach((nm) => (per[nm] = []));
        for (let s = 0; s < samples; s++) {
          for (let c = 0; c < channels; c++) {
            const uv = athenaEegToUv(raw[s * channels + c]);
            per[names[c]].push(uv);
            this.ring(names[c]).push(uv);
          }
        }
        if (record) {
          this.stats.packets++;
          this.out({ type: 'eeg', t_ms: tMs, seq: sp.counter, samples: per });
        }
      } else if (kind === 'optics') {
        const names = athenaOpticsNames(channels);
        const per: Record<string, number[]> = {};
        names.forEach((nm) => (per[nm] = []));
        for (let s = 0; s < samples; s++) for (let c = 0; c < channels; c++) per[names[c]].push(raw[s * channels + c]);
        if (record) {
          this.stats.packets++;
          this.out({ type: 'fnirs', t_ms: tMs, seq: sp.counter, optodes: per });
        }
      } else if (kind === 'imu') {
        const acc = [0, 1, 2].map((s) => [0, 1, 2].map((a) => athenaAccelToG(raw[s * 6 + a])));
        const gyro = [0, 1, 2].map((s) => [3, 4, 5].map((a) => athenaGyroToDps(raw[s * 6 + a])));
        this.noteGyro(gyro);
        if (record) {
          this.stats.packets += 2;
          this.out({ type: 'accel', t_ms: tMs, seq: sp.counter, samples: acc });
          this.out({ type: 'gyro', t_ms: tMs, seq: sp.counter, samples: gyro });
        }
      } else if (kind === 'battery') {
        if (raw.length) {
          this.battery = Math.min(100, Math.max(0, athenaBatteryPercent(raw[0])));
          if (record) this.out({ type: 'battery', t_ms: tMs, battery_pct: this.battery });
        }
      } else if (kind === 'drlref' && record) {
        this.out({ type: 'drlref', t_ms: tMs, seq: sp.counter, samples: raw });
      }
    }
  }

  /** The current derived contact per EEG channel (for the live contact check). */
  contact(): ContactReading {
    const values: Record<string, HsiValue> = {};
    const sd: Record<string, number | null> = {};
    for (const ch of this.eegChannels()) {
      const s = this.ring(ch).score();
      values[ch] = s.v;
      sd[ch] = s.sd;
    }
    return { values, sd };
  }

  private noteGyro(samples: number[][]): void {
    for (const [x, y, z] of samples) this.gyroMag.push(Math.hypot(x, y, z));
    if (this.gyroMag.length > 52) this.gyroMag.splice(0, this.gyroMag.length - 52);
  }

  /** RMS head rotation over the last second, °/s, or null before 26 gyroscope samples. */
  rotationDps(): number | null {
    const g = this.gyroMag;
    if (g.length < 26) return null;
    return Math.sqrt(g.reduce((s, x) => s + x * x, 0) / g.length);
  }

  get batteryPct(): number | null {
    return this.battery;
  }

  eegChannels(): string[] {
    const c = this.config;
    if (c?.protocol === 'athena') {
      // The four scalp sites are what contact means; the AUX inputs are often unconnected.
      return athenaEegNames(4);
    }
    return CLASSIC_EEG_NAMES.slice(0, Math.min(4, (c?.eegChars ?? CLASSIC_EEG_CHARS.slice(0, 4)).length));
  }

  private maybeHsi(tUs: number): void {
    const t = (tUs - this.t0Us) / 1000;
    if (t < this.nextHsiMs) return;
    while (this.nextHsiMs <= t) this.nextHsiMs += 1000;
    const c = this.contact();
    this.out({ type: 'hsi', t_ms: this.tMs(tUs), derived: true, values: c.values, sd_uv: c.sd, battery_pct: this.battery });
  }

  /** A protocol or manual marker at arrival stamp `tUs`. */
  marker(tUs: number, block: string, phase: 'start' | 'end' | 'manual_flag' | 'cue', note?: string): void {
    this.out({ type: 'marker', t_ms: this.tMs(tUs), block, phase, ...(note ? { note } : {}) });
  }

  footer(tUs: number, ended: 'complete' | 'stopped'): void {
    this.out({ type: 'footer', t_ms: this.tMs(tUs), packets_written: this.stats.packets, dropped_seq_count: this.stats.droppedSeq, ended });
  }
}
