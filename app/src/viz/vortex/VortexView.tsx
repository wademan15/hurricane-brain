/**
 * The vortex, live: the fluid simulation of docs/spec/vortex-physics.md driven by engine frames.
 *
 * - The fluid has no clock. It is stepped only across session time that slow frames have covered
 *   (timeline.ts), and it is redrawn only after a step or a change of view. No frames, no motion.
 * - Engine fields reach the fluid through one function, `driveFromFrame` (drive.ts).
 * - Twelve looks from the solver, pinch / wheel / slider zoom through the nested scales.
 * - Density: Calm is the picture alone. Data adds a dashed ring and a frequency label on every
 *   confirmed rhythm, and golden ratio alignment beside octave alignment and the chance level.
 * - Tap a ring to read the rhythm that makes it.
 * - If this device cannot run the simulation (no WebGL, no filterable float render target), the
 *   `fallback` is shown instead. A lost graphics context is rebuilt when the browser restores it.
 * - The picture is never needed: a text alternative, a polite live region and a list of the
 *   confirmed rhythms carry the same state.
 */
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { CouplingReading } from '../../coupling/state.ts';
import type { DepthFrame, SlowFrame } from '../../engine/frames.ts';
import type { FrameSource } from '../frameStore.ts';
import { VIZ_QUALITY, VIZ_VORTEX, type ChanceDriver, type Motion, type Quality } from '../params.ts';
import { isEmptyDrive, VORTEX_LOOKS, type DriveMember } from './drive.ts';
import { paletteFromTokens, type VortexPalette } from './palette.ts';
import { Vortex, type VortexInstance, type VortexTake } from './solver.js';
import { setStoredTake, useStoredTake } from './take.ts';
import { peaksOf, textsFor, type Texts } from './texts.ts';
import { VortexTimeline } from './timeline.ts';
import '../viz.css';
import './vortex.css';

export type VortexDensity = 'calm' | 'balanced' | 'data';

export interface DepthSource {
  subscribeDepth(listener: (f: DepthFrame) => void): () => void;
}

export interface VortexViewProps {
  /** Engine frames: slow, fast and heart. */
  source: FrameSource;
  /** Depth frames (once a second), for the quadrature lock. Optional. */
  depth?: DepthSource;
  /** Latest brain and heart coupling reading. Optional. */
  coupling?: CouplingReading | null;
  /** How much is drawn over the picture. Default 'balanced'. */
  density?: VortexDensity;
  /** Which chance level's excess drives the chains: 'a' (default) or 'b'. */
  chance?: ChanceDriver;
  /** 'auto' (default) follows the system's prefers-reduced-motion. */
  motion?: Motion | 'auto';
  /** Render resolution. */
  quality?: Quality;
  /** Look id, 1 to 12. Uncontrolled when omitted: the choice is kept on this device. */
  take?: number;
  onTakeChange?: (id: number) => void;
  /** The look used until the person chooses one (a light theme asks for a light look). */
  defaultTake?: number;
  /** Shown instead when this device cannot run the simulation, or cannot run it smoothly. */
  fallback?: ReactNode;
  /** Switch to the fallback when the device is too slow. Default true (tests on software graphics turn it off). */
  fallbackWhenSlow?: boolean;
  className?: string;
  style?: CSSProperties;
}

/** The solver's four skins, by index. */
const LEVEL_NAMES = ['Atom', 'Whirlpool', 'Hurricane', 'Galaxy'];

const lookOf = (id: number): VortexTake => VORTEX_LOOKS.find((t) => t.id === id) ?? VORTEX_LOOKS[0]!;

function useReducedMotionQuery(): boolean {
  const q = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(q);
    if (!mq) return;
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

const sameTexts = (a: Texts, b: Texts) =>
  a.message === b.message &&
  a.description === b.description &&
  a.align.every((r, i) => r.value === b.align[i]?.value && r.chance === b.align[i]?.chance) &&
  a.align.length === b.align.length &&
  a.peaks.length === b.peaks.length &&
  a.peaks.every((p, i) => {
    const q = b.peaks[i]!;
    return p.id === q.id && p.f.toFixed(1) === q.f.toFixed(1) && p.h.toFixed(1) === q.h.toFixed(1) && p.phi === q.phi && p.oct === q.oct;
  });

const EMPTY_TEXTS: Texts = { message: 'No data', description: 'Vortex: no data.', align: [], peaks: [] };

export function VortexView({
  source,
  depth,
  coupling = null,
  density = 'balanced',
  chance = 'a',
  motion = 'auto',
  quality = 'medium',
  take,
  onTakeChange,
  defaultTake = VIZ_VORTEX.TAKE_DEFAULT,
  fallback = null,
  fallbackWhenSlow = true,
  className,
  style,
}: VortexViewProps) {
  const systemReduced = useReducedMotionQuery();
  const reduced = motion === 'auto' ? systemReduced : motion === 'reduced';
  const ownTake = useStoredTake();
  const look = lookOf(take ?? ownTake ?? defaultTake);
  const zooms = look.view === 0 || look.view === 2;

  const hostRef = useRef<HTMLDivElement>(null);
  const glRef = useRef<HTMLDivElement>(null);
  const pictureRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const tlRef = useRef<VortexTimeline | null>(null);
  const liveRef = useRef({ density, reduced, quality, look, slowGuard: fallbackWhenSlow, selected: null as number | null, view: VIZ_VORTEX.VIEW_START as number, autoFit: true, onView: (_v: number, _level: string) => {}, dirty: true });
  const [unsupported, setUnsupported] = useState(false);
  const [lost, setLost] = useState(false);
  const [stale, setStale] = useState(false);
  const [texts, setTexts] = useState<Texts>(EMPTY_TEXTS);
  const [announcement, setAnnouncement] = useState('');
  const [view, setViewState] = useState<number>(VIZ_VORTEX.VIEW_START);
  const [level, setLevel] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const [looksOpen, setLooksOpen] = useState(false);
  const ids = useId();

  // Latest props for the draw loop, which lives for the life of the source.
  useEffect(() => {
    const l = liveRef.current;
    Object.assign(l, { density, reduced, quality, look, selected, slowGuard: fallbackWhenSlow, dirty: true });
    l.onView = (v, name) => {
      setViewState(v);
      setLevel(name);
    };
  }, [density, reduced, quality, look, selected, fallbackWhenSlow]);
  useEffect(() => {
    if (tlRef.current) tlRef.current.chance = chance;
  }, [chance]);
  useEffect(() => {
    tlRef.current?.setCoupling(coupling);
  }, [coupling]);

  useEffect(() => {
    const host = hostRef.current;
    const picture = pictureRef.current;
    const overlay = overlayRef.current;
    const glHost = glRef.current;
    if (!host || !picture || !overlay || !glHost) return;
    const live = liveRef.current;
    const tl = new VortexTimeline({ chance });
    tl.setCoupling(coupling);
    tlRef.current = tl;
    const wall = () => performance.now() / 1000;
    // Frames stopped: a timer re-armed by every slow frame. It is a task like the frames themselves,
    // so a busy page that delivers frames late does not read as frames having stopped.
    let framesStopped = false;
    let staleTimer: ReturnType<typeof setTimeout> | undefined;
    const offFrames = source.subscribe((f) => {
      tl.push(f);
      if (f.kind !== 'slow') return;
      framesStopped = false;
      clearTimeout(staleTimer);
      staleTimer = setTimeout(() => {
        framesStopped = true;
      }, VIZ_VORTEX.SLOW_STALE_S * 1000);
    });
    const offDepth = depth?.subscribeDepth((f) => tl.pushDepth(f));

    // --- the simulation and its canvas (built here so a rebuild never reuses a lost context) ---
    let sim: VortexInstance | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let lookId = -1;
    /** True from a fresh build until the first step that forces anything. */
    let atRest = true;
    let epoch = tl.epoch;
    let cssW = 0;
    let cssH = 0;
    const onLost = (e: Event) => {
      e.preventDefault();
      setLost(true);
    };
    const onRestored = () => {
      build();
      setLost(false);
    };
    const teardown = () => {
      if (canvas) {
        canvas.removeEventListener('webglcontextlost', onLost);
        canvas.removeEventListener('webglcontextrestored', onRestored);
        canvas.remove();
      }
      try {
        sim?.destroy();
      } catch {
        // The context is already gone.
      }
      sim = null;
      canvas = null;
    };
    let palette: VortexPalette = {};
    const size = () => {
      const rect = picture.getBoundingClientRect();
      cssW = rect.width;
      cssH = rect.height;
      const device = window.devicePixelRatio || 1;
      const cap = cssW < VIZ_VORTEX.NARROW_BELOW_PX ? VIZ_VORTEX.DPR_CAP_NARROW : VIZ_VORTEX.DPR_CAP_WIDE;
      const q = VIZ_QUALITY[live.quality];
      let dpr = Math.min(device, cap, q.maxDpr);
      if (cssW * cssH * dpr * dpr > q.maxPixels) dpr = Math.sqrt(q.maxPixels / Math.max(1, cssW * cssH));
      if (canvas) {
        const w = Math.max(1, Math.round(cssW * dpr));
        const h = Math.max(1, Math.round(cssH * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
          // A resized canvas is cleared. Draw the same state again at once, so the picture never blinks.
          if (sim) {
            sim.radius = (Math.min(cssW, cssH) / 2) * VIZ_VORTEX.RADIUS_FRACTION * (w / Math.max(1, cssW));
            sim.draw(live.view, [0, 0], palette);
          }
        }
      }
      overlay.width = Math.max(1, Math.round(cssW * device));
      overlay.height = Math.max(1, Math.round(cssH * device));
      live.dirty = true;
    };
    const build = (): boolean => {
      teardown();
      const c = document.createElement('canvas');
      c.className = 'hb-vortex-canvas';
      c.setAttribute('aria-hidden', 'true');
      try {
        sim = Vortex.create(c, live.look);
      } catch {
        sim = null;
        setUnsupported(true);
        return false;
      }
      lookId = live.look.id;
      atRest = true;
      canvas = c;
      c.addEventListener('webglcontextlost', onLost);
      c.addEventListener('webglcontextrestored', onRestored);
      glHost.append(c);
      size();
      return true;
    };
    /** Return the fluid to rest (new session clock, an unmeasured gap). */
    const rest = () => {
      sim?.reset();
      atRest = true;
      live.dirty = true;
    };
    if (!build()) {
      clearTimeout(staleTimer);
      offFrames();
      offDepth?.();
      tlRef.current = null;
      return;
    }
    const ro = new ResizeObserver(size);
    ro.observe(picture);

    // --- overlay: rings and labels in Data, and the selected ring ---
    const ink = getComputedStyle(host);
    // The look's colours for the picture itself, read again when the look changes.
    palette = paletteFromTokens((name) => getComputedStyle(host).getPropertyValue(name));
    const lookWatch = new MutationObserver(() => {
      palette = paletteFromTokens((name) => getComputedStyle(host).getPropertyValue(name));
      liveRef.current.dirty = true;
    });
    lookWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-look', 'data-mode', 'data-contrast'] });
    const colour = (name: string, fallbackValue: string) => ink.getPropertyValue(name).trim() || fallbackValue;
    const gold = colour('--hb-gold', '#e2b86b');
    const pale = colour('--hb-ink', '#c9d4e3');
    const pill = 'rgba(5, 7, 13, 0.74)';
    const drawOverlay = () => {
      const ctx = overlay.getContext('2d');
      if (!ctx) return;
      const device = overlay.width / Math.max(1, cssW);
      ctx.setTransform(device, 0, 0, device, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);
      const slow = tl.latest();
      if (!slow || live.look.view !== 0) return;
      const data = live.density === 'data';
      if (!data && live.selected === null) return;
      const cur = tl.current();
      const target = tl.target();
      const rows = peaksOf(slow, target.members as DriveMember[], target.chains);
      const unit = (Math.min(cssW, cssH) / 2) * VIZ_VORTEX.RADIUS_FRACTION * 0.94;
      const cx = cssW / 2;
      const cy = cssH / 2;
      ctx.font = `500 12px ${ink.fontFamily || 'system-ui, sans-serif'}`;
      ctx.textBaseline = 'middle';
      for (const m of cur.members as DriveMember[]) {
        const row = rows.find((r) => r.id === m.id);
        if (!row) continue; // leaving the picture: no longer a measured rhythm, so no label
        const isSel = live.selected === m.id;
        if (!data && !isSel) continue;
        const r = unit * Math.exp(Vortex.rhoOf(m.f) - live.view);
        if (r < VIZ_VORTEX.LABEL_MIN_R_PX || r > Math.hypot(cssW, cssH)) continue;
        // Dark under light so the ring reads on every look, paper or night.
        ctx.setLineDash(isSel ? [] : [2, 6]);
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = 'rgba(5, 7, 13, 0.35)';
        ctx.stroke();
        ctx.lineWidth = 1;
        ctx.globalAlpha = isSel ? 0.95 : 0.6;
        ctx.strokeStyle = row.phi ? gold : pale;
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.setLineDash([]);
        const ang = -Math.PI * 0.3;
        const lx = cx + r * Math.cos(ang);
        const ly = cy + r * Math.sin(ang);
        if (ly < 64 || ly > cssH - 48 || lx > cssW - 24) continue;
        const txt = isSel
          ? `${row.f.toFixed(1)} Hz ${row.band} · ${row.h.toFixed(1)} dB above background`
          : `${row.f.toFixed(1)} Hz ${row.band}`;
        const tw = ctx.measureText(txt).width;
        const bx = Math.min(lx + 6, cssW - tw - 28);
        ctx.fillStyle = pill;
        ctx.beginPath();
        ctx.roundRect(bx, ly - 11, tw + 16, 22, 11);
        ctx.fill();
        ctx.fillStyle = row.phi ? gold : pale;
        ctx.fillText(txt, bx + 8, ly);
        ctx.beginPath();
        ctx.arc(lx, ly, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    // --- the loop: step across measured time, draw only when something changed ---
    let raf = 0;
    let lastStepTick: number | null = null;
    let lastTick: number | null = null;
    let shownLevel = '';
    let shownViewValue: number = VIZ_VORTEX.VIEW_START;
    let slowSince: number | null = null;
    let shown: Texts = EMPTY_TEXTS;
    let shownStale = false;
    let seenSlow: SlowFrame | null = null;
    let pendingDesc = '';
    let pendingSince = 0;
    let announced = '';
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (tl.epoch !== epoch) {
        // A new session clock or an unmeasured gap: the fluid starts again from rest.
        epoch = tl.epoch;
        rest();
      }
      if (!sim) return;
      if (lookId !== live.look.id) {
        sim.setTake(live.look);
        lookId = live.look.id;
        live.dirty = true;
      }
      tl.dropBacklog();
      const rate = live.reduced ? VIZ_VORTEX.REDUCED_MOTION_RATE : 1;
      let n = 0;
      let stepped = false;
      const began = performance.now();
      // Pace the steps owed evenly over one frame interval of wall time, so sixteen steps that
      // arrive together four times a second are drawn as steady motion and not as four jolts.
      // This only spreads measured steps out; it never adds one.
      const sinceTick = lastTick === null ? 0 : Math.min(VIZ_VORTEX.SLOW_FRAME_MS, began - lastTick) / 1000;
      lastTick = began;
      const interval = tl.frameIntervalS();
      const owed = tl.pendingSteps();
      const quota = owed === 0 ? 0 : interval === null ? VIZ_VORTEX.MAX_STEPS_PER_DRAW
        : Math.min(VIZ_VORTEX.MAX_STEPS_PER_DRAW, Math.max(1, Math.ceil((owed * sinceTick) / interval)));
      while (n < quota) {
        const step = tl.next();
        if (!step) break;
        // A fluid at rest under a drive that forces nothing stays exactly at rest: no work to do.
        if (!(atRest && isEmptyDrive(step.drive))) {
          sim.step(step.drive, step.ds * rate);
          atRest = false;
          stepped = true;
        }
        n++;
        if (performance.now() - began > VIZ_VORTEX.STEP_BUDGET_MS) break;
      }
      // A device that cannot keep the fluid moving smoothly gets the fallback instead of a stutter.
      if (stepped && lastStepTick !== null && began - lastStepTick > VIZ_VORTEX.SLOW_FRAME_MS) {
        slowSince ??= lastStepTick;
        if (live.slowGuard && began - slowSince > VIZ_VORTEX.SLOW_FALLBACK_S * 1000) {
          dispose();
          setUnsupported(true);
          return;
        }
      } else if (stepped) slowSince = null;
      lastStepTick = stepped ? began : null;
      // Framing: until the person zooms, the outermost confirmed ring is kept just inside the circle,
      // so the whole vortex is in view. It moves only as steps are taken, at a declared rate.
      if (n > 0 && live.autoFit) {
        const ms = tl.current().members;
        if (ms.length) {
          // With a cascade of three or more, frame the cascade, so the storm fills the picture; a
          // confirmed rhythm outside it may then lie beyond the edge. Otherwise frame every rhythm.
          let outer = -Infinity;
          for (const c of tl.current().chains) {
            if (c.idx.length < 3) continue;
            for (const i of c.idx) { const m = ms[i]; if (m) outer = Math.max(outer, Vortex.rhoOf(m.f)); }
          }
          if (outer === -Infinity) for (const m of ms) outer = Math.max(outer, Vortex.rhoOf(m.f));
          const want = Math.max(VIZ_VORTEX.VIEW_MIN, Math.min(VIZ_VORTEX.VIEW_MAX, outer + VIZ_VORTEX.FIT_MARGIN_RHO));
          const maxMove = VIZ_VORTEX.FIT_RHO_PER_S * n * tl.stepS();
          const next = live.view + Math.max(-maxMove, Math.min(maxMove, want - live.view));
          if (next !== live.view) {
            live.view = next;
            live.dirty = true;
          }
        }
      }
      // The level at the edge of view, for the scale control's label.
      const pr = sim.profiles();
      let name = '';
      if (pr) for (let i = 0; i < pr.rings.length; i++) if (pr.rings[i]! >= live.view - VIZ_VORTEX.LEVEL_EDGE_RHO) { name = LEVEL_NAMES[pr.skins[i]!] ?? ''; break; }
      const shownView = Math.round(live.view / VIZ_VORTEX.KEY_RHO_STEP) * VIZ_VORTEX.KEY_RHO_STEP;
      if (name !== shownLevel || shownView !== shownViewValue) {
        shownLevel = name;
        shownViewValue = shownView;
        live.onView(shownView, name);
      }
      const slow = tl.latest();
      if (stepped || live.dirty || slow !== seenSlow) {
        if (stepped || live.dirty) {
          const k = canvas ? canvas.width / Math.max(1, cssW) : 1;
          sim.radius = (Math.min(cssW, cssH) / 2) * VIZ_VORTEX.RADIUS_FRACTION * k;
          sim.draw(live.view, [0, 0], palette);
        }
        drawOverlay();
        live.dirty = false;
      }
      const t = wall();
      const isStale = framesStopped;
      if (slow !== seenSlow || isStale !== shownStale) {
        seenSlow = slow;
        if (isStale !== shownStale) {
          shownStale = isStale;
          setStale(isStale);
        }
        const next = textsFor(tl, isStale);
        if (!sameTexts(shown, next)) {
          shown = next;
          setTexts(next);
        }
      }
      if (shown.description !== pendingDesc) {
        pendingDesc = shown.description;
        pendingSince = t;
      } else if (pendingDesc !== announced && t - pendingSince >= VIZ_VORTEX.ANNOUNCE_DELAY_S) {
        announced = pendingDesc;
        setAnnouncement(pendingDesc);
      }
    };
    const start = () => {
      if (!raf && document.visibilityState === 'visible') raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      lastTick = null;
    };
    const onVis = () => {
      if (document.visibilityState !== 'visible') return stop();
      // Time that passed unseen was not simulated: start from rest at the newest frame.
      if (tl.pendingS() > VIZ_VORTEX.GAP_RESET_S) {
        tl.dropBacklog(0);
        rest();
      }
      start();
    };
    document.addEventListener('visibilitychange', onVis);
    start();

    let disposed = false;
    function dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(staleTimer);
      stop();
      document.removeEventListener('visibilitychange', onVis);
      ro.disconnect();
      lookWatch.disconnect();
      offFrames();
      offDepth?.();
      teardown();
      tlRef.current = null;
    }
    return dispose;
    // `chance` and `coupling` are applied through the effects above without rebuilding the fluid.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [source, depth]);

  // --- zoom: wheel, pinch, and a slider for keys and screen readers ---
  // The view lives in the draw loop's state; the slider shows it. A zoom by hand ends the automatic framing.
  const setView = (x: number) => {
    const l = liveRef.current;
    l.view = Math.max(VIZ_VORTEX.VIEW_MIN, Math.min(VIZ_VORTEX.VIEW_MAX, x));
    l.autoFit = false;
    l.dirty = true;
    setViewState(l.view);
  };
  useEffect(() => {
    const el = pictureRef.current;
    if (!el || unsupported) return;
    const pts = new Map<number, { x: number; y: number; x0: number; y0: number }>();
    let pinch: number | null = null;
    let moved = false;
    const onWheel = (e: WheelEvent) => {
      if (!zooms) return;
      e.preventDefault();
      setView(liveRef.current.view + e.deltaY * VIZ_VORTEX.WHEEL_RHO_PER_PX);
    };
    const down = (e: PointerEvent) => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
      if (pts.size === 1) moved = false;
      else moved = true;
      el.setPointerCapture?.(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      p.x = e.clientX;
      p.y = e.clientY;
      if (Math.hypot(p.x - p.x0, p.y - p.y0) > 8) moved = true;
      if (pts.size === 2 && zooms) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        if (pinch !== null && d > 0) setView(liveRef.current.view - Math.log(d / pinch));
        pinch = d;
      }
    };
    const up = (e: PointerEvent) => {
      const p = pts.get(e.pointerId);
      pts.delete(e.pointerId);
      pinch = null;
      if (!p || moved || e.type !== 'pointerup' || liveRef.current.look.view !== 0) return;
      // A tap: the ring nearest the point, if one is close.
      const rect = el.getBoundingClientRect();
      const r = Math.hypot(e.clientX - rect.left - rect.width / 2, e.clientY - rect.top - rect.height / 2);
      const unit = (Math.min(rect.width, rect.height) / 2) * VIZ_VORTEX.RADIUS_FRACTION * 0.94;
      const rho = liveRef.current.view + Math.log(Math.max(r, 1e-3) / unit);
      let best: number | null = null;
      let bestD: number = VIZ_VORTEX.TAP_RHO;
      for (const m of (tlRef.current?.target().members ?? []) as DriveMember[]) {
        const d = Math.abs(Vortex.rhoOf(m.f) - rho);
        if (d < bestD) {
          bestD = d;
          best = m.id;
        }
      }
      setSelected((s) => (best === s ? null : best));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
  }, [zooms, unsupported]);

  const choose = (id: number) => {
    if (take === undefined) setStoredTake(id);
    onTakeChange?.(id);
  };

  if (unsupported) return <>{fallback}</>;

  const sel = selected === null ? null : (texts.peaks.find((p) => p.id === selected) ?? null);
  // `hb-hurricane` and `hb-calm-message` are kept beside the vortex's own class names: they are the
  // hooks the end-to-end scripts (app/e2e) find the live picture and its calm reason by.
  return (
    <div
      ref={hostRef}
      className={`hb-vortex hb-hurricane${className ? ` ${className}` : ''}`}
      style={{ '--hbv-ramp': `${VIZ_VORTEX.RAMP_S}s`, '--hbv-stale-opacity': VIZ_VORTEX.STALE_OPACITY, ...style } as CSSProperties}
      data-density={density}
      data-stale={stale || undefined}
      data-look={look.key}
      data-testid="vortex-view"
    >
      {/* The simulation's canvas is created and replaced by the effect, never by React. */}
      <div ref={glRef} className="hb-vortex-gl" aria-hidden="true" />
      <div ref={pictureRef} className="hb-vortex-picture" role="img" aria-label={texts.description}>
        <canvas ref={overlayRef} className="hb-vortex-overlay" aria-hidden="true" />
      </div>
      {texts.message ? (
        <div className="hb-vortex-message hb-calm-message" aria-hidden="true">{texts.message}</div>
      ) : null}
      {lost ? (
        <div className="hb-vortex-message" role="status">Graphics paused: the browser reclaimed the graphics context.</div>
      ) : null}
      <div className="hb-sr-only" aria-live="polite" aria-atomic="true">{announcement}</div>

      {density === 'data' && texts.align.length ? (
        <dl className="hb-vortex-align" data-testid="vortex-align">
          {texts.align.map((r) => (
            <div key={r.kind} data-kind={r.kind}>
              <dt>{r.label}</dt>
              <dd>{r.value}</dd>
              <dd className="chance"><span>Chance level</span> {r.chance}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {density === 'data' && look.view !== 0 && texts.peaks.length ? (
        <ul className="hb-vortex-peaks" aria-hidden="true">
          {texts.peaks.map((p) => (
            <li key={p.id} data-phi={p.phi || undefined}>{p.f.toFixed(1)} Hz</li>
          ))}
        </ul>
      ) : null}

      {/* The same rhythms as text, for anyone not looking at the picture. */}
      <ul className="hb-sr-only" aria-label="Confirmed rhythms">
        {texts.peaks.map((p) => (
          <li key={p.id}>
            {p.f.toFixed(1)} Hz {p.band}, {p.h.toFixed(1)} dB above background
            {p.phi ? ', in the golden ratio chain' : ''}{p.oct ? ', in the octave chain' : ''}
          </li>
        ))}
      </ul>
      {sel ? (
        <p className="hb-sr-only" role="status" data-testid="vortex-selected">
          Selected ring: {sel.f.toFixed(1)} Hz {sel.band}, {sel.h.toFixed(1)} dB above background.
        </p>
      ) : null}

      <div className="hb-vortex-tools">
        {zooms && density !== 'calm' ? (
          <label className="hb-vortex-zoom">
            <span className="k">Scale<span className="hb-sr-only">: zoom through the nested levels</span></span>
            <input
              type="range"
              min={VIZ_VORTEX.VIEW_MIN}
              max={VIZ_VORTEX.VIEW_MAX}
              step={VIZ_VORTEX.KEY_RHO_STEP}
              value={view}
              aria-valuetext={level || undefined}
              onChange={(e) => setView(Number(e.currentTarget.value))}
            />
            <output className="v" data-testid="vortex-level">{level || 'Still water'}</output>
          </label>
        ) : null}
        <button
          type="button"
          className="hb-vortex-look"
          aria-expanded={looksOpen}
          aria-controls={`${ids}-looks`}
          onClick={() => setLooksOpen((v) => !v)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.2" /><circle cx="12" cy="12" r="8.4" /></svg>
          <span>{look.name}</span>
        </button>
      </div>
      {looksOpen ? (
        <div className="hb-vortex-looks" id={`${ids}-looks`} role="group" aria-label="Look">
          {VORTEX_LOOKS.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={t.id === look.id}
              title={t.line}
              onClick={() => {
                choose(t.id);
                setLooksOpen(false);
              }}
            >
              <span className="n">{t.id}</span>
              {t.name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
