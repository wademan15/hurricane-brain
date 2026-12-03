/**
 * CalibrationRun: one guided calibration recording, from the settle to the footer.
 *
 *  settle    the encoder sees every input (contact and stillness are live) but writes nothing;
 *            a SETTLE_S countdown runs while the head is still and pauses while it moves.
 *  recording header, then every raw packet as it arrives, the protocol's block markers and cues
 *            when they fall due, manual flags; flushed to storage every 2 s.
 *  done      footer written, file closed. `ended` is 'complete' when the protocol ran out.
 *
 * Markers are stamped on the session clock: t0 is the arrival stamp at the start and the host
 * time elapsed since is added in microseconds, the same linear map the session clock uses.
 */
import type { DeviceInput, LinkConfig } from '../types';
import { MuseJsonlEncoder, RECORDER_HSI, type ContactReading } from './encoder';
import { blockAt, recordingBaseName, scheduleOf, type CalibrationProtocol, type ProtocolBlock, type ProtocolDef, type ScheduledEvent } from './protocols';
import type { JsonlStore, JsonlWriter } from './store';

/** Settle before recording, seconds (spec: 30 s of stillness). */
export const SETTLE_S = 30;
/** Head rotation at or below which the head counts as still, RMS °/s over 1 s (provisional, spec section 14). */
export const RECORDER_STILL_MAX_DPS = 5;
const TICK_MS = 100;

export interface RunDeps {
  subscribeInput(fn: (i: DeviceInput) => void): () => void;
  /** Now on the session clock (integer µs), or null without a live link. */
  arrivalNowUs(): number | null;
  museLinkConfig(): LinkConfig | null;
  /** Host clock, ms (performance.now). */
  hostNow?: () => number;
  wallNow?: () => Date;
}

export interface RunInfo {
  deviceName: string | null;
  firmware: string | null;
  hardware: string | null;
  simulated: boolean;
  mainsHz: 50 | 60 | null;
  appVersion: string;
}

export type RunPhase = 'settle' | 'recording' | 'done';

export interface RunView {
  phase: RunPhase;
  /** Seconds left in the settle (counts down only while still). */
  settleLeftS: number;
  still: boolean | null;
  rotationDps: number | null;
  contact: ContactReading;
  battery: number | null;
  /** Seconds since recording started. */
  elapsedS: number;
  block: ProtocolBlock | null;
  nextBlock: ProtocolBlock | null;
  /** The latest cue in the current block, and when it fell. */
  cue: { text: string; note: string; atS: number } | null;
  packets: number;
  dropped: number;
  bytes: number;
  flags: number;
  ended: 'complete' | 'stopped' | null;
  fileName: string | null;
  storageError: string | null;
}

export class CalibrationRun {
  readonly protocol: ProtocolDef;
  private readonly deps: RunDeps;
  private readonly info: RunInfo;
  private readonly store: JsonlStore;
  private readonly encoder: MuseJsonlEncoder;
  private writer: JsonlWriter | null = null;
  private off: (() => void) | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private phase: RunPhase = 'settle';
  private settleLeftMs = SETTLE_S * 1000;
  private lastTickHost = 0;
  private t0Us = 0;
  private t0Host = 0;
  private events: ScheduledEvent[] = [];
  private nextEvent = 0;
  private cue: RunView['cue'] = null;
  private flags = 0;
  private endedS = 0;
  private ended: RunView['ended'] = null;
  private listeners = new Set<() => void>();
  private hostNow: () => number;
  /** Called on every block start (for a haptic tick). */
  onTransition: ((b: ProtocolBlock | null) => void) | null = null;
  name: string | null = null;

  constructor(protocol: ProtocolDef, deps: RunDeps, info: RunInfo, store: JsonlStore) {
    this.protocol = protocol;
    this.deps = deps;
    this.info = info;
    this.store = store;
    this.hostNow = deps.hostNow ?? (() => performance.now());
    this.encoder = new MuseJsonlEncoder(0, (rec) => this.writer?.line(rec));
    this.encoder.setConfig(deps.museLinkConfig());
  }

  /** Start listening and the settle countdown. */
  start(): void {
    if (this.off) return;
    this.off = this.deps.subscribeInput((i) => this.encoder.push(i, this.phase === 'recording'));
    this.lastTickHost = this.hostNow();
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private changed(): void {
    for (const l of [...this.listeners]) l();
  }

  private nowUs(): number {
    return this.t0Us + Math.round((this.hostNow() - this.t0Host) * 1000);
  }

  private tick(): void {
    const now = this.hostNow();
    const dt = now - this.lastTickHost;
    this.lastTickHost = now;
    if (this.phase === 'settle') {
      const rot = this.encoder.rotationDps();
      if (rot !== null && rot <= RECORDER_STILL_MAX_DPS) this.settleLeftMs = Math.max(0, this.settleLeftMs - dt);
      if (this.settleLeftMs <= 0) this.begin();
    } else if (this.phase === 'recording') {
      const t = (now - this.t0Host) / 1000;
      while (this.nextEvent < this.events.length && this.events[this.nextEvent].t_s <= t) this.fire(this.events[this.nextEvent++]);
      if (t >= this.protocol.duration_s) void this.finish('complete');
    }
    this.changed();
  }

  /** Skip the rest of the settle and start recording now. */
  skipSettle(): void {
    if (this.phase === 'settle') this.begin();
  }

  private begin(): void {
    const t0 = this.deps.arrivalNowUs();
    if (t0 === null) return; // no live link: keep waiting
    this.t0Us = t0;
    this.t0Host = this.hostNow();
    const started = (this.deps.wallNow ?? (() => new Date()))();
    const base = recordingBaseName(started, this.protocol.id);
    this.name = base;
    this.writer = this.store.create(base);
    this.encoder.setOrigin(t0);
    const cfg = this.encoder.linkConfig ?? this.deps.museLinkConfig();
    const athena = cfg?.protocol === 'athena';
    const hasPpg = athena ? true : (cfg?.ppgChars?.length ?? 0) > 0;
    const model = this.info.simulated ? 'simulator' : athena ? 'muse_s_athena' : hasPpg ? 'muse_2' : 'muse_classic';
    const fw = this.encoder.version?.fw;
    const hw = this.encoder.version?.hw;
    this.writer.line({
      type: 'header',
      schema_version: 1,
      t_ms: 0,
      session_id: `${started.toISOString().replace(/\.\d{3}Z$/, 'Z')}_${this.protocol.id}`,
      protocol: this.protocol.id as CalibrationProtocol,
      started_utc: started.toISOString(),
      device_model: model,
      device_name: cfg?.name ?? this.info.deviceName,
      firmware: (typeof fw === 'string' ? fw : null) ?? this.info.firmware,
      hardware: (typeof hw === 'string' ? hw : null) ?? this.info.hardware,
      protocol_family: cfg?.protocol ?? null,
      preset: cfg?.preset ?? null,
      eeg_fs_hz: 256,
      ppg_fs_hz: 64,
      imu_fs_hz: 52,
      mains_hz: this.info.mainsHz,
      eeg_units: 'uV',
      raw_unfiltered: true,
      simulated: this.info.simulated,
      eeg_channels: athena ? null : this.encoder.eegChannels(),
      ppg_channels: athena ? null : hasPpg ? ['ambient', 'ir', 'red'] : [],
      hsi: { derived: true, ...RECORDER_HSI },
      still_max_dps: RECORDER_STILL_MAX_DPS,
      schedule: this.protocol.blocks.map((b) => ({ block: b.block, start_s: b.start_s, end_s: b.end_s })),
      app_version: this.info.appVersion,
    });
    this.events = scheduleOf(this.protocol);
    this.nextEvent = 0;
    this.phase = 'recording';
    this.changed();
  }

  private fire(e: ScheduledEvent): void {
    const tUs = this.nowUs();
    if (e.kind === 'cue') {
      this.encoder.marker(tUs, e.block, 'cue', e.note);
      this.cue = { text: e.text, note: e.note, atS: e.t_s };
      return;
    }
    this.encoder.marker(tUs, e.block, e.kind);
    if (e.kind === 'start') {
      this.cue = null;
      this.onTransition?.(this.protocol.blocks.find((b) => b.block === e.block && Math.abs(b.start_s - e.t_s) < 1e-6) ?? null);
    }
  }

  /** The person tapped Flag artifact. */
  flag(note?: string): void {
    if (this.phase !== 'recording') return;
    const t = (this.hostNow() - this.t0Host) / 1000;
    this.encoder.marker(this.nowUs(), blockAt(this.protocol, t)?.block ?? 'flag', 'manual_flag', note);
    this.flags++;
    this.changed();
  }

  /** Stop early (or cancel the settle). */
  async stop(): Promise<void> {
    if (this.phase === 'settle') {
      this.dispose();
      this.phase = 'done';
      this.changed();
      return;
    }
    await this.finish('stopped');
  }

  private async finish(ended: 'complete' | 'stopped'): Promise<void> {
    if (this.phase !== 'recording') return;
    this.phase = 'done';
    this.ended = ended;
    const tUs = this.nowUs();
    // Close any block still open, then the footer.
    const t = (this.hostNow() - this.t0Host) / 1000;
    this.endedS = t;
    const open = blockAt(this.protocol, Math.min(t, this.protocol.duration_s - 1e-6));
    if (ended === 'stopped' && open) this.encoder.marker(tUs, open.block, 'end', 'stopped early');
    this.encoder.footer(tUs, ended);
    this.dispose();
    await this.writer?.close();
    this.changed();
  }

  private dispose(): void {
    this.off?.();
    this.off = null;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  view(): RunView {
    const t = this.phase === 'recording' ? (this.hostNow() - this.t0Host) / 1000 : this.endedS;
    const block = this.phase === 'recording' ? blockAt(this.protocol, t) : null;
    const nextBlock = this.phase === 'recording' ? this.protocol.blocks.find((b) => b.start_s > t) ?? null : this.protocol.blocks[0] ?? null;
    const rot = this.encoder.rotationDps();
    const cue = this.cue && block && this.cue.atS >= block.start_s ? this.cue : null;
    return {
      phase: this.phase,
      settleLeftS: Math.ceil(this.settleLeftMs / 1000),
      still: rot === null ? null : rot <= RECORDER_STILL_MAX_DPS,
      rotationDps: rot,
      contact: this.encoder.contact(),
      battery: this.encoder.batteryPct,
      elapsedS: t,
      block,
      nextBlock,
      cue,
      packets: this.encoder.stats.packets,
      dropped: this.encoder.stats.droppedSeq,
      bytes: this.writer?.totalBytes ?? 0,
      flags: this.flags,
      ended: this.ended,
      fileName: this.name ? `${this.name}.muse.jsonl` : null,
      storageError: this.writer?.error ?? null,
    };
  }
}
