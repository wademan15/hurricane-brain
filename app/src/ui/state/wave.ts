/**
 * The live EEG trace as the engine gives it: wave frames (spec section 9, `EngineClient.subscribeWave`),
 * 128 Hz, conditioned and gated by the engine. Every screen that draws "the live signal" of a sensor
 * reads it from here. Nothing is filtered, re-centred, held or filled in:
 *
 * - a channel whose `uv` is empty is drawn empty, with the frame's own reason (`why`);
 * - samples inside a `gated` range are drawn dimmed, the rest at full strength;
 * - a missing frame is a gap in the line;
 * - when frames stop arriving for WAVE_STALE_S, every row goes empty with the reason 'stale'.
 *
 * The store keeps the frames of the last TRACE_SECONDS for the life of the page, per frame hub,
 * so a screen that mounts mid-session shows what was already measured.
 */
import { useEffect, useState } from 'react';
import type { WaveFrame } from '../../engine/frames';
import type { UiReason } from '../measured';
import { reasonPlain } from '../measured';
import { useServices } from './app';

/** Seconds of trace across a row (display window). */
export const TRACE_SECONDS = 4;
/** Wave frames come 8 times a second; after this long without one the traces go empty. */
export const WAVE_STALE_S = 1;
/** Frames 1/8 s apart; a longer step between two frames is a gap in the line. */
const FRAME_GAP_S = 0.2;

export interface WaveRun {
  gated: boolean;
  /** Session time (s) and microvolts of each sample, oldest first. */
  pts: { t: number; uv: number }[];
}

export interface WaveRow {
  name: string;
  /** Null while the channel's latest frame carries samples; otherwise why the row is empty now. */
  why: UiReason | null;
  /** Unbroken stretches of line. A change between gated and clean starts a new run that shares its first point with the last one. */
  runs: WaveRun[];
}

export interface WaveView {
  /** Session time of the newest sample (the right edge), or null when nothing is shown. */
  tEnd: number | null;
  rows: WaveRow[];
  /** True while wave frames are arriving (not stale, not reset). */
  live: boolean;
}

export const EMPTY_WAVE: WaveView = { tEnd: null, rows: [], live: false };

/** Short words for a row's reason, from the existing reason copy. */
const SHORT_WHY: Partial<Record<UiReason, string>> = {
  bad_contact: 'poor contact',
  gap: 'packets lost',
  warming_up: 'warming up',
  artifact: 'artifact',
  insufficient_clean: 'not clean enough',
  no_data: 'no data',
  stale: 'no signal',
  no_frame: 'waiting',
};
export const waveWhy = (why: UiReason): string => SHORT_WHY[why] ?? reasonPlain(why);

export class WaveStore {
  private frames: WaveFrame[] = [];
  private lastWall: number | null = null;
  private readonly listeners = new Set<() => void>();

  push(f: WaveFrame, wall: number): void {
    const last = this.frames[this.frames.length - 1];
    // A new session's clock starts again: the old trace belongs to the old session.
    if (last && f.t < last.t) this.frames = [];
    if (last && f.t === last.t) return;
    this.frames.push(f);
    const keepFrom = f.t - TRACE_SECONDS - 0.25;
    let drop = 0;
    while (drop < this.frames.length && this.frames[drop].t < keepFrom) drop++;
    if (drop) this.frames = this.frames.slice(drop);
    this.lastWall = wall;
    for (const l of [...this.listeners]) l();
  }

  clear(): void {
    this.frames = [];
    this.lastWall = null;
    for (const l of [...this.listeners]) l();
  }

  /** Wall time (s) the newest frame arrived, or null. */
  lastAt(): number | null {
    return this.lastWall;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /** What to draw at wall time `wall` (seconds, the same clock as `push`). */
  view(wall: number): WaveView {
    return waveView(this.frames, this.lastWall !== null && wall - this.lastWall <= WAVE_STALE_S);
  }
}

/** The rows for a run of wave frames (oldest first). Pure; `live` false gives empty rows marked stale. */
export function waveView(frames: readonly WaveFrame[], live: boolean): WaveView {
  const latest = frames[frames.length - 1];
  if (!latest) return EMPTY_WAVE;
  if (!live) return { tEnd: null, rows: latest.channels.map((c) => ({ name: c.name, why: 'stale', runs: [] })), live: false };
  const tEnd = latest.t;
  const from = tEnd - TRACE_SECONDS;
  const rows: WaveRow[] = latest.channels.map((lc) => {
    const runs: WaveRun[] = [];
    let cur: WaveRun | null = null;
    let prevT: number | null = null;
    for (const f of frames) {
      const ch = f.channels.find((c) => c.name === lc.name);
      const n = ch?.uv.length ?? 0;
      if (!ch || n === 0 || (prevT !== null && f.t - prevT > FRAME_GAP_S)) cur = null;
      prevT = f.t;
      if (!ch || n === 0) continue;
      const dt = 1 / f.rate_hz;
      for (let i = 0; i < n; i++) {
        const v = ch.uv[i];
        const t = f.t - (n - 1 - i) * dt;
        if (t < from || !Number.isFinite(v)) {
          if (!Number.isFinite(v)) cur = null;
          continue;
        }
        const gated = ch.gated.some((g) => i >= g.from && i < g.to);
        const p = { t, uv: v };
        if (!cur) {
          cur = { gated, pts: [p] };
          runs.push(cur);
        } else if (cur.gated !== gated) {
          const joint: { t: number; uv: number } = cur.pts[cur.pts.length - 1];
          cur = { gated, pts: [joint, p] };
          runs.push(cur);
        } else cur.pts.push(p);
      }
    }
    const why: UiReason | null = lc.uv.length ? null : lc.why === 'ok' ? 'no_data' : lc.why;
    return { name: lc.name, why, runs };
  });
  return { tEnd, rows, live: true };
}

/** Wave frames fanned out by the hub, one store per hub. */
interface WaveHub {
  subscribeWave(listener: (f: WaveFrame) => void): () => void;
  latestWave(): { frame: WaveFrame; at: number } | null;
}
const stores = new WeakMap<WaveHub, WaveStore>();
const wallS = () => performance.now() / 1000;
export function waveStoreOf(hub: WaveHub): WaveStore {
  let st = stores.get(hub);
  if (!st) {
    const s = new WaveStore();
    hub.subscribeWave((f) => s.push(f, wallS()));
    stores.set(hub, s);
    st = s;
  }
  return st;
}

/**
 * The live wave view, recomputed when a wave frame arrives and when the frames stop (checked four
 * times a second, so a stopped stream goes empty within WAVE_STALE_S + 0.25 s).
 */
export function useWave(): WaveView {
  const { controller } = useServices();
  const hub = controller.hub;
  const st = waveStoreOf(hub);
  const read = () => (hub.latestWave() === null ? EMPTY_WAVE : st.view(wallS()));
  const [view, setView] = useState<WaveView>(read);
  useEffect(() => {
    const on = () => setView(read());
    const off = st.subscribe(on);
    const timer = setInterval(() => {
      setView((prev) => {
        const next = read();
        // Only a change of liveness re-renders between frames: no motion without a new frame.
        return prev.live === next.live && prev.rows.length === next.rows.length ? prev : next;
      });
    }, 250);
    on();
    return () => {
      off();
      clearInterval(timer);
    };
  }, [st, hub]); // eslint-disable-line react-hooks/exhaustive-deps -- read reads st and hub
  return view;
}

export interface WaveDrawStyle {
  ink: string;
  grid: string;
  dim: string;
  font: string;
  /** ± this many µV fills `fill` of half a row. */
  uvScale: number;
  /** Fraction of half a row that ±uvScale reaches. */
  fill: number;
  lineWidth: number;
  /** Write each empty row's reason in its row (default). Off when rows are too short to hold text. */
  whyText?: boolean;
}

/**
 * Draw the rows into [0, w] x [0, h], one row each, newest sample at the right edge. Gated stretches
 * get a faint band behind them and a dimmed line; an empty row gets its reason in short words.
 */
export function drawWave(ctx: CanvasRenderingContext2D, w: number, h: number, view: WaveView, names: string[], s: WaveDrawStyle): void {
  const nc = names.length;
  if (!nc) return;
  const rowH = h / nc;
  const byName = new Map(view.rows.map((r) => [r.name, r]));
  const X = (t: number) => w - ((view.tEnd! - t) / TRACE_SECONDS) * w;
  ctx.font = s.font;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  names.forEach((name, ch) => {
    const mid = rowH * ch + rowH / 2;
    ctx.globalAlpha = 1;
    ctx.strokeStyle = s.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, mid);
    ctx.lineTo(w, mid);
    ctx.stroke();
    const row = byName.get(name);
    if (row && view.tEnd !== null) {
      const Y = (uv: number) => mid - Math.max(-1, Math.min(1, uv / s.uvScale)) * (rowH / 2) * s.fill;
      // Each trace stays inside its own row.
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, mid - rowH / 2, w, rowH);
      ctx.clip();
      for (const run of row.runs) {
        if (run.gated && run.pts.length) {
          // A set-aside stretch: a thin band along the row's foot, named when there is room.
          const x0 = X(run.pts[0].t);
          const wd = Math.max(1, X(run.pts[run.pts.length - 1].t) - x0);
          ctx.globalAlpha = 0.45;
          ctx.fillStyle = s.dim;
          ctx.fillRect(x0, mid + rowH / 2 - 3, wd, 2);
          if (wd > 110 && rowH >= 26) {
            ctx.globalAlpha = 0.9;
            ctx.font = s.font;
            ctx.textBaseline = 'bottom';
            ctx.fillText('blink or movement', x0 + 2, mid + rowH / 2 - 5);
            ctx.textBaseline = 'middle';
          }
        }
        ctx.globalAlpha = run.gated ? 0.3 : 0.95;
        ctx.strokeStyle = s.ink;
        ctx.lineWidth = s.lineWidth;
        ctx.beginPath();
        run.pts.forEach((p, i) => (i ? ctx.lineTo(X(p.t), Y(p.uv)) : ctx.moveTo(X(p.t), Y(p.uv))));
        ctx.stroke();
      }
      ctx.restore();
    }
    const why = row ? row.why : view.rows.length ? 'no_data' : null;
    if (why && s.whyText !== false) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = s.dim;
      ctx.fillText(waveWhy(why), 6, mid);
    }
  });
  ctx.globalAlpha = 1;
}
