/**
 * HeadsetLog: what a failed first contact leaves behind, so it can be sent back and diagnosed.
 *
 * Attach it to every live source. It keeps, from the moment of attach:
 *  - a ring buffer of the last 500 device `error`, `status`, `info` and `gap` events, with the
 *    wall time each arrived (Classic telemetry is kept as the latest reading instead, so a long
 *    session cannot push the errors out);
 *  - every command written to the headset's control characteristic, with its rc or "no reply"
 *    and the time it took;
 *  - the notification count per characteristic;
 *  - the version (`v1`/`v4`) and status (`s`) replies, the latest battery reading;
 *  - the time from the tap (the chooser opening) to the first EEG sample.
 * It also writes a NOTE record into the session's raw recording for every command, status change
 * and device error, so the .hbraw file carries them in order with the raw bytes.
 *
 * It computes no measurement of the person. Diagnostic only.
 */
import type { StreamDescription } from '../engine/frames';
import { MuseDevice } from './muse/MuseDevice';
import type { MusePipelineStats } from './muse/pipeline';
import type {
  CommandEvent,
  ConnectionState,
  DeviceSlot,
  DeviceSource,
  GapEvent,
  MuseProtocol,
  StatusEvent,
} from './types';

export const HEADSET_LOG_CAPACITY = 500;
/** Commands kept for the saved log (the .hbraw holds every one as a NOTE record). */
export const HEADSET_LOG_COMMANDS = 200;

export type HeadsetLogKind = 'error' | 'status' | 'info' | 'gap';

export interface HeadsetLogEntry {
  /** Wall clock, ms since 1970. */
  wallMs: number;
  slot: DeviceSlot | null;
  kind: HeadsetLogKind;
  /** One line a person can read. */
  text: string;
  /** The event as the device layer emitted it. */
  data: unknown;
}

export interface HeadsetCommandRecord extends CommandEvent {
  wallMs: number;
}

/** Where NOTE records go: the session's raw recording (LinkRecorder or Recorder). */
export interface NoteSink {
  note(json: unknown): void;
}

/** Read-only state of the headset link for the UI (see README "Link info"). */
export interface LinkInfo {
  /** The headset's advertised name, e.g. "Muse-1A2B". */
  name: string | null;
  state: ConnectionState | 'none';
  detail: string | null;
  protocol: MuseProtocol | null;
  /** Latest battery reading in percent, or null before one arrived. */
  battery: number | null;
  /** From the version reply (`v1` Classic, `v4` Athena): firmware and hardware strings, or null. */
  firmware: string | null;
  hardware: string | null;
  versionReply: Record<string, unknown> | null;
  statusReply: Record<string, unknown> | null;
  /** Notifications received per characteristic, keyed "muse:0x0003", "strap:0x2a37". */
  notifications: Record<string, number>;
  /** Milliseconds from the tap (chooser opened) to the first EEG sample of that connect, or null. */
  timeToFirstSampleMs: number | null;
  stats: MusePipelineStats | null;
  secondaryRates: { ppgHz: number; motionHz: number } | null;
  streams: StreamDescription | null;
  /** Latest Classic telemetry: fuel gauge (mV) and the raw temperature reading. */
  telemetry: { fuel_gauge_mv: number; temperature_raw: number } | null;
  /** True only when the browser said the Bluetooth adapter is off or missing. */
  bluetoothOff: boolean;
}

export interface HeadsetLogOptions {
  capacity?: number;
  /** Wall clock, ms since 1970. Default Date.now. */
  wallNow?: () => number;
  /** Monotonic clock, ms. Default performance.now. */
  monoNow?: () => number;
}

const SLOT_NAME = ['muse', 'strap'];

export function charKey(slot: DeviceSlot, char: number): string {
  return `${SLOT_NAME[slot] ?? `slot${slot}`}:0x${char.toString(16).padStart(4, '0')}`;
}

function statusText(s: StatusEvent): string {
  return `${s.state}${s.detail ? `: ${s.detail}` : ''}${s.attempt ? ` (attempt ${s.attempt}${s.retryInMs ? `, next in ${s.retryInMs} ms` : ''})` : ''}`;
}

function gapText(g: GapEvent): string {
  return `${g.stream} gap of ${g.samples} samples (${g.cause}${g.estimated ? ', estimated' : ''})`;
}

function clip(s: string, n = 400): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

export class HeadsetLog {
  private readonly cap: number;
  private readonly wallNow: () => number;
  private readonly monoNow: () => number;
  private ring: HeadsetLogEntry[] = [];
  private head = 0;
  /** Entries pushed out of the ring. */
  overwritten = 0;
  private cmds: HeadsetCommandRecord[] = [];
  private counts = new Map<string, number>();
  private listeners = new Set<() => void>();
  private lastInputNotify = -Infinity;
  private _version = 0;

  private muse: MuseDevice | null = null;
  private name: string | null = null;
  private state: ConnectionState | 'none' = 'none';
  private detail: string | null = null;
  private battery: number | null = null;
  private versionReply: Record<string, unknown> | null = null;
  private statusReply: Record<string, unknown> | null = null;
  private telemetry: LinkInfo['telemetry'] = null;
  private streams: StreamDescription | null = null;
  private tapMs: number | null = null;
  private firstSampleMs: number | null = null;
  private adapterOff = false;

  constructor(opts: HeadsetLogOptions = {}) {
    this.cap = opts.capacity ?? HEADSET_LOG_CAPACITY;
    this.wallNow = opts.wallNow ?? (() => Date.now());
    this.monoNow = opts.monoNow ?? (() => performance.now());
  }

  /** Changes whenever the log changes (input counts at most twice a second). */
  get version(): number {
    return this._version;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  /**
   * Listen to a live source. `sink` receives a NOTE record per command, status change and error;
   * pass the recorder of the connection the source belongs to (null: no NOTE records).
   */
  attach(src: DeviceSource, sink: NoteSink | null): () => void {
    const isMuse = src.kind === 'muse';
    if (src instanceof MuseDevice) this.muse = src;
    const note = (json: Record<string, unknown>) => {
      try {
        sink?.note({ type: 'headset', ...json });
      } catch {
        /* a closed recorder: nothing to write into */
      }
    };
    const offs = [
      src.on('status', (s) => {
        note({ event: 'status', slot: s.slot, state: s.state, ...(s.detail ? { detail: s.detail } : {}), ...(s.attempt ? { attempt: s.attempt } : {}), ...(s.retryInMs ? { retryInMs: s.retryInMs } : {}) });
        this.push({ kind: 'status', slot: s.slot, text: statusText(s), data: s });
        if (isMuse) this.museStatus(src, s);
        this.changed();
      }),
      src.on('error', (e) => {
        note({ event: 'error', slot: e.slot, message: e.message });
        this.push({ kind: 'error', slot: e.slot, text: e.message, data: e });
        this.changed();
      }),
      src.on('info', (i) => {
        if (i.json.source === 'telemetry') {
          this.telemetry = { fuel_gauge_mv: Number(i.json.fuel_gauge_mv), temperature_raw: Number(i.json.temperature_raw) };
          return;
        }
        if (isMuse && 'fw' in i.json) this.versionReply = i.json;
        if (isMuse && ('bp' in i.json || 'hn' in i.json)) this.statusReply = i.json;
        this.push({ kind: 'info', slot: i.slot, text: clip(JSON.stringify(i.json)), data: i });
        this.changed();
      }),
      src.on('gap', (g) => {
        this.push({ kind: 'gap', slot: isMuse ? 0 : 1, text: gapText(g), data: g });
        this.changed();
      }),
      src.on('command', (c) => {
        note({ event: 'command', cmd: c.cmd, rc: c.rc, outcome: c.outcome, ms: Math.round(c.ms), ...(c.error ? { error: c.error } : {}) });
        this.cmds.push({ ...c, wallMs: this.wallNow() });
        if (this.cmds.length > HEADSET_LOG_COMMANDS) this.cmds.splice(0, this.cmds.length - HEADSET_LOG_COMMANDS);
        this.changed();
      }),
      src.on('battery', (b) => {
        if (b.slot !== 0) return;
        this.battery = b.percent;
        this.changed();
      }),
      src.on('streams', (s) => {
        if (isMuse) this.streams = s;
        this.changed();
      }),
      src.on('eeg', () => {
        if (!isMuse || this.tapMs === null || this.firstSampleMs !== null) return;
        this.firstSampleMs = this.monoNow() - this.tapMs;
        this.changed();
      }),
      src.on('input', (i) => {
        if (i.type !== 'raw') return;
        const k = charKey(i.slot, i.char);
        this.counts.set(k, (this.counts.get(k) ?? 0) + 1);
        const t = this.monoNow();
        if (t - this.lastInputNotify >= 500) {
          this.lastInputNotify = t;
          this.changed();
        }
      }),
    ];
    return () => offs.forEach((o) => o());
  }

  /** What the browser says about the adapter: false = off or missing, null = cannot say. */
  setAdapterAvailable(available: boolean | null): void {
    const off = available === false;
    if (off === this.adapterOff) return;
    this.adapterOff = off;
    this.push({ kind: 'info', slot: null, text: off ? 'Bluetooth adapter: off or missing' : 'Bluetooth adapter: available', data: { adapterAvailable: available } });
    this.changed();
  }

  private museStatus(src: DeviceSource, s: StatusEvent): void {
    this.state = s.state;
    this.detail = s.detail ?? null;
    const name = (src as { deviceName?: string | null }).deviceName;
    if (name) this.name = name;
    // Time to first sample runs from the tap: the chooser opening, or the first connect of a
    // remembered device. A failed or cancelled try starts the count again on the next tap.
    if (s.state === 'requesting') {
      this.tapMs = this.monoNow();
      this.firstSampleMs = null;
    } else if (s.state === 'connecting' && this.tapMs === null) {
      this.tapMs = this.monoNow();
      this.firstSampleMs = null;
    } else if ((s.state === 'idle' || s.state === 'failed' || s.state === 'stopped') && this.firstSampleMs === null) {
      this.tapMs = null;
    }
  }

  private push(e: Omit<HeadsetLogEntry, 'wallMs'>): void {
    const entry: HeadsetLogEntry = { wallMs: this.wallNow(), ...e };
    if (this.ring.length < this.cap) {
      this.ring.push(entry);
      return;
    }
    this.ring[this.head] = entry;
    this.head = (this.head + 1) % this.cap;
    this.overwritten++;
  }

  private changed(): void {
    this._version++;
    for (const l of [...this.listeners]) l();
  }

  /** The ring, oldest first. */
  entries(): HeadsetLogEntry[] {
    return this.ring.length < this.cap ? [...this.ring] : [...this.ring.slice(this.head), ...this.ring.slice(0, this.head)];
  }

  commands(): HeadsetCommandRecord[] {
    return [...this.cmds];
  }

  notifications(): Record<string, number> {
    return Object.fromEntries([...this.counts].sort(([a], [b]) => (a < b ? -1 : 1)));
  }

  linkInfo(): LinkInfo {
    const m = this.muse;
    const str = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? null : String(v));
    return {
      name: this.name,
      state: this.state,
      detail: this.detail,
      protocol: m?.protocol ?? null,
      battery: this.battery,
      firmware: str(this.versionReply?.fw),
      hardware: str(this.versionReply?.hw),
      versionReply: this.versionReply,
      statusReply: this.statusReply,
      notifications: this.notifications(),
      timeToFirstSampleMs: this.firstSampleMs === null ? null : Math.round(this.firstSampleMs),
      stats: m ? { ...m.pipeline.stats } : null,
      secondaryRates: m ? m.pipeline.secondaryRates : null,
      streams: this.streams,
      telemetry: this.telemetry,
      bluetoothOff: this.adapterOff,
    };
  }

  /** The JSON saved beside the .hbraw. */
  exportJson(env: { userAgent: string; platform: string; recordingFile: string | null; recordingBytes: number | null }): Record<string, unknown> {
    const info = this.linkInfo();
    return {
      format: 'hurricane-brain-headset-log',
      version: 1,
      savedAt: new Date(this.wallNow()).toISOString(),
      userAgent: env.userAgent,
      platform: env.platform,
      recording: env.recordingFile ? { file: env.recordingFile, bytes: env.recordingBytes } : null,
      device: { name: info.name, protocol: info.protocol, state: info.state, detail: info.detail, battery: info.battery },
      versionReply: info.versionReply,
      statusReply: info.statusReply,
      pipelineStats: info.stats,
      secondaryRates: info.secondaryRates,
      notifications: info.notifications,
      timeToFirstSampleMs: info.timeToFirstSampleMs,
      telemetry: info.telemetry,
      bluetoothOff: info.bluetoothOff,
      streams: info.streams,
      commands: this.commands(),
      events: this.entries(),
      eventsOverwritten: this.overwritten,
    };
  }
}

/** "headset-log-2026-12-01T18-47-53" from a wall time. */
export function headsetLogBaseName(wallMs: number): string {
  return `headset-log-${new Date(wallMs).toISOString().slice(0, 19).replace(/:/g, '-')}`;
}
