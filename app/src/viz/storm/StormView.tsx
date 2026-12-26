/**
 * The storm, live: a three-layer hurricane model (docs/design/vortex-lab/storm, after Ooyama 1969)
 * stepped on the graphics card and driven only by measured values.
 *
 * - Nothing in the picture is placed. Engine fields become physical terms of the model through
 *   `measure` and `stormDrive` (inputs.ts): the sea's heat, the Earth's spin, a first weak swirl,
 *   moist or dry air, shear, the storm's travel, rough ground. Whether a storm forms, where its wall
 *   of rain sits and whether an eye opens is the model's answer.
 * - The model has no clock of its own. It is stepped only across session time that slow frames
 *   have covered (StormTimeline), played out evenly between reports (pace.ts), and redrawn only after a step or a change of view.
 * - If this device cannot run it, the `fallback` is shown instead.
 * - The picture is never needed: the same state is given as text and in a live region.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { DepthFrame, LinkFrame, SlowFrame } from '../../engine/frames.ts';
import type { FrameSource } from '../frameStore.ts';
import { VIZ_QUALITY, VIZ_STORM, VIZ_VORTEX, type ChanceDriver, type Motion, type Quality } from '../params.ts';
import { paletteFromTokens, type Rgb } from '../vortex/palette.ts';
import { textsFor, type Texts } from '../vortex/texts.ts';
import { VortexTimeline } from '../vortex/timeline.ts';
import { isRest, stormDrive, StormTimeline } from './inputs.ts';
import { FrameGovernor, Pacer } from './pace.ts';
import { Storm, type StormDiagnosis, type StormGpu } from './solver.js';
import { publishStorm, publishStormPicture, type StormPicture } from './state.ts';
import '../viz.css';
import '../vortex/vortex.css';
import './storm.css';

export type StormDensity = 'calm' | 'balanced' | 'data';

export interface StormViewProps {
  source: FrameSource;
  depth?: { subscribeDepth(listener: (f: DepthFrame) => void): () => void };
  /** Brain-heart link frames (four a second while a heart sensor is on). */
  link?: { subscribeLink(listener: (f: LinkFrame) => void): () => void };
  density?: StormDensity;
  chance?: ChanceDriver;
  motion?: Motion | 'auto';
  quality?: Quality;
  /** Shown instead when this device cannot run the model, or cannot run it smoothly. */
  fallback?: ReactNode;
  fallbackWhenSlow?: boolean;
  /** Storm steps per drawn frame never go below this. For the test harness on slow software graphics; leave unset in the app. */
  minStepsPerDraw?: number;
  className?: string;
  style?: CSSProperties;
}

/** A forecaster's name for the storm, from its strongest wind (Saffir-Simpson scale, m/s). */
export function stormStage(vmax: number): string {
  if (vmax < 1) return 'Still air';
  if (vmax < 10) return 'Weak swirl';
  if (vmax < 17) return 'Tropical depression';
  if (vmax < 33) return 'Tropical storm';
  return `Hurricane, category ${vmax < 43 ? 1 : vmax < 50 ? 2 : vmax < 58 ? 3 : vmax < 70 ? 4 : 5}`;
}

interface Readout {
  stage: string;
  wind: string;
  fall: string;
  radius: string;
  hours: string;
}

const readoutOf = (d: StormDiagnosis): Readout => ({
  stage: stormStage(d.vmax),
  wind: d.vmax.toFixed(0),
  fall: Math.abs(d.dp).toFixed(0),
  radius: d.vmax >= 10 ? d.rmw.toFixed(0) : 'none',
  hours: d.hours.toFixed(0),
});

const EMPTY_TEXTS: Texts = { message: 'No data', description: 'Storm: no data.', align: [], peaks: [] };
const sameAlign = (a: Texts, b: Texts) =>
  a.message === b.message && a.description === b.description && a.peaks.length === b.peaks.length && a.align.length === b.align.length && a.align.every((r, i) => r.value === b.align[i]?.value && r.chance === b.align[i]?.chance);

export function StormView({
  source,
  depth,
  link,
  density = 'balanced',
  chance = 'a',
  motion = 'auto',
  quality = 'medium',
  fallback = null,
  fallbackWhenSlow = true,
  minStepsPerDraw = 1,
  className,
  style,
}: StormViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const glRef = useRef<HTMLDivElement>(null);
  const pictureRef = useRef<HTMLDivElement>(null);
  const tlRef = useRef<StormTimeline | null>(null);
  const liveRef = useRef({ quality, reduced: false, slowGuard: fallbackWhenSlow, floor: minStepsPerDraw, view: VIZ_STORM.VIEW_START as number, dirty: true, scale: 1 });
  const [unsupported, setUnsupported] = useState(false);
  const [lost, setLost] = useState(false);
  const [stale, setStale] = useState(false);
  const [texts, setTexts] = useState<Texts>(EMPTY_TEXTS);
  const [readout, setReadout] = useState<Readout | null>(null);
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    const mq = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : undefined;
    const set = () => {
      liveRef.current.reduced = motion === 'auto' ? !!mq?.matches : motion === 'reduced';
    };
    set();
    mq?.addEventListener('change', set);
    return () => mq?.removeEventListener('change', set);
  }, [motion]);
  useEffect(() => {
    Object.assign(liveRef.current, { quality, slowGuard: fallbackWhenSlow, dirty: true });
  }, [quality, fallbackWhenSlow]);
  useEffect(() => {
    if (tlRef.current) tlRef.current.chance = chance;
  }, [chance]);

  useEffect(() => {
    const host = hostRef.current;
    const picture = pictureRef.current;
    const glHost = glRef.current;
    if (!host || !picture || !glHost) return;
    const live = liveRef.current;
    const tl = new StormTimeline({ chance, stepHz: 64 });
    // The words (calm reason, alignment beside chance) come from the same reader the vortex used.
    const words = new VortexTimeline({ chance });
    tlRef.current = tl;
    let framesStopped = false;
    let staleTimer: ReturnType<typeof setTimeout> | undefined;
    const offFrames = source.subscribe((f) => {
      tl.push(f);
      words.push(f);
      if (f.kind !== 'slow') return;
      framesStopped = false;
      clearTimeout(staleTimer);
      staleTimer = setTimeout(() => {
        framesStopped = true;
      }, VIZ_VORTEX.SLOW_STALE_S * 1000);
    });
    const offDepth = depth?.subscribeDepth((f) => tl.pushDepth(f));
    const offLink = link?.subscribeLink((f) => tl.pushLink(f));

    let sim: StormGpu | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let atRest = true;
    let epoch = tl.epoch;
    let cssW = 0;
    let cssH = 0;
    let colours: { sea?: Rgb; cloud?: Rgb; sheen?: Rgb } = {};
    const readColours = () => {
      const pal = paletteFromTokens((name) => getComputedStyle(host).getPropertyValue(name));
      if (pal.paper) {
        // A light look: the sea is the page's own clay a shade down, cloud is white.
        colours = { sea: [pal.paper[0] * 0.8, pal.paper[1] * 0.85, pal.paper[2] * 0.9], cloud: [1, 1, 1], sheen: pal.ink ?? pal.accent };
      } else {
        colours = { sea: pal.sea ?? pal.space, sheen: pal.accent };
      }
      live.dirty = true;
    };
    const draw = () => {
      if (!sim || !canvas) return;
      const k = canvas.width / Math.max(1, cssW);
      sim.draw({ view: live.view, radius: (Math.min(cssW, cssH) / 2) * k, ...colours });
    };
    const size = () => {
      const rect = picture.getBoundingClientRect();
      cssW = rect.width;
      cssH = rect.height;
      const device = window.devicePixelRatio || 1;
      const q = VIZ_QUALITY[live.quality];
      let dpr = Math.min(device, q.maxDpr, cssW < VIZ_VORTEX.NARROW_BELOW_PX ? VIZ_VORTEX.DPR_CAP_NARROW : VIZ_VORTEX.DPR_CAP_WIDE);
      if (cssW * cssH * dpr * dpr > q.maxPixels) dpr = Math.sqrt(q.maxPixels / Math.max(1, cssW * cssH));
      dpr *= live.scale;
      if (canvas) {
        const w = Math.max(1, Math.round(cssW * dpr));
        const h = Math.max(1, Math.round(cssH * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
          draw(); // a resized canvas is cleared: draw the same state again at once
        }
      }
      live.dirty = true;
    };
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
    /** What this device is showing, for the plain readout in the session's More sheet. */
    let chip = '';
    let why: StormPicture['reason'] = 'no WebGL 2';
    let kept: number | null = null;
    const tell = (running: StormPicture['running'], reason: StormPicture['reason']) =>
      publishStormPicture({ running, reason, chip, kept, coarse: live.scale < 1 });
    const build = (): boolean => {
      teardown();
      const c = document.createElement('canvas');
      c.className = 'hb-vortex-canvas';
      c.setAttribute('aria-hidden', 'true');
      try {
        const gl = c.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false });
        if (!gl) throw new Error('no WebGL 2');
        // No graphics chip (the browser is drawing in software): the model cannot keep up with the session, so
        // the fallback is shown from the start instead of a picture that stays dark.
        const info = gl.getExtension('WEBGL_debug_renderer_info');
        chip = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
        if (live.slowGuard && /swiftshader|llvmpipe|software/i.test(chip)) {
          why = 'no graphics chip (software drawing)';
          throw new Error(why);
        }
        sim = Storm.gpu(gl, Storm.create({ n: VIZ_STORM.N, rest: true }));
        tell('model', '');
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (why === 'no WebGL 2' && /EXT_color_buffer_float|float/i.test(msg)) {
          why = 'no float colour buffer';
        }
        sim = null;
        tell('fallback', why);
        setUnsupported(true);
        return false;
      }
      atRest = true;
      canvas = c;
      c.addEventListener('webglcontextlost', onLost);
      c.addEventListener('webglcontextrestored', onRestored);
      glHost.append(c);
      size();
      return true;
    };
    if (!build()) {
      clearTimeout(staleTimer);
      offFrames();
      offDepth?.();
      offLink?.();
      tlRef.current = null;
      return;
    }
    readColours();
    const ro = new ResizeObserver(size);
    ro.observe(picture);
    const lookWatch = new MutationObserver(readColours);
    lookWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-look', 'data-mode', 'data-contrast'] });

    let raf = 0;
    /** Storm steps owed by timeline steps already taken (a fraction carries over). */
    let owed = 0;
    /** The drive of the last step, kept so that the same inputs are not worked out and uploaded again. */
    let drove: ReturnType<typeof stormDrive> | null = null;
    /** Session seconds the pacer has released and the storm has not yet used. */
    let credit = 0;
    const pacer = new Pacer();
    let governor = new FrameGovernor();
    let drawTurn = 0;
    /** The storm has moved since it was last drawn. */
    let moved = false;
    /** Steps allowed per drawn frame: lowered while frames come slowly, raised again when they do not. */
    let cap: number = VIZ_STORM.MAX_STEPS_PER_DRAW;
    let lastTick: number | null = null;
    let lastStepTick: number | null = null;
    let slowSince: number | null = null;
    /** Falling behind: session time skipped (timeline steps dropped) since the window opened. */
    let lagAt = performance.now();
    let lagDropped = 0;
    let lateBefore = false;
    let lastRead = -Infinity;
    let shown: Texts = EMPTY_TEXTS;
    let shownStale = false;
    let seenSlow: SlowFrame | null = null;
    let pendingDesc = '';
    let pendingSince = 0;
    let announced = '';
    let stageShown = '';
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (!sim) return;
      const now = performance.now();
      if (tl.epoch !== epoch) {
        // A new session clock or an unmeasured gap: the time between was not measured, so the storm starts again.
        epoch = tl.epoch;
        sim.reset();
        atRest = true;
        live.dirty = true;
        owed = 0;
        credit = 0;
        pacer.reset();
        setReadout(null);
        publishStorm(null);
      }
      const gapMs = lastTick === null ? 0 : now - lastTick;
      if (lastTick !== null) {
        const gap = gapMs;
        if (!atRest && governor.push(gap)) {
          live.scale = governor.scale;
          size();
        }
        // Phones in power saving draw at 30 frames a second, so the step budget follows the frame time, not a
        // fixed count per frame: it only shrinks when frames come slower than SLOW_GAP_MS.
        if (gap > VIZ_STORM.SLOW_GAP_MS && cap > live.floor) cap = Math.max(live.floor, cap - 2);
        else if (gap < VIZ_STORM.FAST_GAP_MS && cap < VIZ_STORM.MAX_STEPS_PER_DRAW) cap++;
      }
      lastTick = now;
      tl.dropBacklog();
      const rate = (live.reduced ? VIZ_VORTEX.REDUCED_MOTION_RATE : 1) * VIZ_STORM.STORM_S_PER_S;
      /** Session seconds one storm step covers. */
      const cost = sim.P.dt / rate;
      credit += pacer.advance(gapMs / 1000, tl.pendingS() + owed * cost);
      // Test harness on software graphics: run at least this many steps whatever the pace.
      const least = live.floor > 1 ? live.floor : 0;
      let ran = 0;
      let drive = null;
      while (ran < cap && (credit >= cost || ran < least)) {
        if (owed < 1) {
          const step = tl.next();
          if (!step) {
            credit = 0; // nothing measured is left: nothing moves, and no time is saved up
            break;
          }
          // Still air under inputs that force nothing stays still: no work to do, nothing moves.
          if (atRest && isRest(step.inputs)) {
            credit -= step.ds;
            continue;
          }
          drive = stormDrive(step.inputs, sim.P);
          owed += (step.ds * rate) / sim.P.dt;
          if (owed < 1) continue;
        }
        drive ??= drove ?? stormDrive(tl.current(), sim.P);
        drove = drive;
        sim.step(drive);
        owed -= 1;
        credit -= cost;
        ran++;
        atRest = false;
      }
      credit = Math.min(Math.max(credit, 0), cap * cost);
      const stepped = ran > 0;
      if (stepped && lastStepTick !== null && now - lastStepTick > VIZ_VORTEX.SLOW_FRAME_MS && cap === 1) {
        slowSince ??= lastStepTick;
        if (live.slowGuard && now - slowSince > VIZ_VORTEX.SLOW_FALLBACK_S * 1000) {
          tell('fallback', 'too slow to keep up');
          dispose();
          setUnsupported(true);
          return;
        }
      } else if (stepped) slowSince = null;
      lastStepTick = stepped ? now : null;
      // The storm must keep up with the session. If more than LAG_SHARE of a window of session time had to be
      // skipped, the picture is first drawn coarser; if that is not enough, the fallback takes over.
      if (now - lagAt > VIZ_STORM.LAG_WINDOW_S * 1000) {
        const lost = (tl.dropped - lagDropped) * tl.h;
        const late = live.floor <= 1 && lost > VIZ_STORM.LAG_SHARE * ((now - lagAt) / 1000);
        // One late window (shader set-up, a screenshot, the tab coming back) is not a slow device: two in a row are.
        const behind = late && lateBefore;
        lateBefore = late;
        if (stepped || lost > 0) kept = Math.max(0, Math.min(1, 1 - lost / ((now - lagAt) / 1000)));
        lagAt = now;
        lagDropped = tl.dropped;
        if (behind && live.scale > VIZ_STORM.LAG_SCALE) {
          live.scale = VIZ_STORM.LAG_SCALE;
          size();
          tell('model', '');
        } else if (behind && live.slowGuard) {
          tell('fallback', 'too slow to keep up');
          dispose();
          setUnsupported(true);
          return;
        } else tell('model', '');
      }
      if (stepped) moved = true;
      drawTurn = (drawTurn + 1) % governor.every;
      if (live.dirty || (moved && drawTurn === 0)) {
        draw();
        live.dirty = false;
        moved = false;
      }
      if (stepped && now - lastRead > VIZ_STORM.READOUT_EVERY_S * 1000) {
        lastRead = now;
        sim.requestRead();
      }
      // The numbers arrive a frame or more later; waiting for them would hold the picture up.
      const state = sim.pollRead();
      if (state) {
        const dg = Storm.diagnose(state);
        const r = readoutOf(dg);
        publishStorm({ windMs: dg.vmax, ringKm: dg.rmw, pressureFallHpa: Math.abs(dg.dp), hours: dg.hours, stage: r.stage, inputs: tl.current() });
        setReadout((p) => (p && p.stage === r.stage && p.wind === r.wind && p.fall === r.fall && p.radius === r.radius && p.hours === r.hours ? p : r));
        stageShown = r.stage;
      }
      const slow = tl.latest();
      const isStale = framesStopped;
      if (slow !== seenSlow || isStale !== shownStale) {
        seenSlow = slow;
        if (isStale !== shownStale) {
          shownStale = isStale;
          setStale(isStale);
        }
        const next = textsFor(words, isStale);
        if (!sameAlign(shown, next)) {
          shown = next;
          setTexts(next);
        }
      }
      const desc = `${stageShown ? `${stageShown}. ` : ''}${shown.description.replace(/^Vortex: /, '')}`;
      if (desc !== pendingDesc) {
        pendingDesc = desc;
        pendingSince = now;
      } else if (pendingDesc !== announced && now - pendingSince >= VIZ_VORTEX.ANNOUNCE_DELAY_S * 1000) {
        announced = pendingDesc;
        setAnnouncement(pendingDesc);
      }
    };
    const start = () => {
      if (!raf && document.visibilityState === 'visible') raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      publishStorm(null);
      raf = 0;
      lastTick = null;
    };
    const onVis = () => {
      if (document.visibilityState !== 'visible') return stop();
      tl.dropBacklog();
      start();
    };
    document.addEventListener('visibilitychange', onVis);
    start();

    // Zoom: wheel and pinch change how much of the sea is in view.
    const setView = (v: number) => {
      live.view = Math.max(VIZ_STORM.VIEW_MIN, Math.min(VIZ_STORM.VIEW_MAX, v));
      live.dirty = true;
    };
    const pts = new Map<number, { x: number; y: number }>();
    let pinch: number | null = null;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setView(live.view * Math.exp(e.deltaY * 0.0015));
    };
    const down = (e: PointerEvent) => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    };
    const move = (e: PointerEvent) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      p.x = e.clientX;
      p.y = e.clientY;
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        if (pinch !== null && d > 0) setView((live.view * pinch) / d);
        pinch = d;
      }
    };
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      pinch = null;
    };
    picture.addEventListener('wheel', onWheel, { passive: false });
    picture.addEventListener('pointerdown', down);
    picture.addEventListener('pointermove', move);
    picture.addEventListener('pointerup', up);
    picture.addEventListener('pointercancel', up);

    let disposed = false;
    function dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(staleTimer);
      stop();
      document.removeEventListener('visibilitychange', onVis);
      picture!.removeEventListener('wheel', onWheel);
      picture!.removeEventListener('pointerdown', down);
      picture!.removeEventListener('pointermove', move);
      picture!.removeEventListener('pointerup', up);
      picture!.removeEventListener('pointercancel', up);
      ro.disconnect();
      lookWatch.disconnect();
      offFrames();
      offDepth?.();
      offLink?.();
      teardown();
      tlRef.current = null;
    }
    return dispose;
    // `chance` is applied through the effect above without rebuilding the storm.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [source, depth, link]);

  if (unsupported) return <>{fallback}</>;

  const description = `Storm: ${readout ? `${readout.stage}, strongest wind ${readout.wind} metres per second. ` : ''}${texts.description.replace(/^Vortex: /, '')}`;
  // `hb-hurricane` and `hb-calm-message` are the hooks the end-to-end scripts (app/e2e) find the live picture by.
  return (
    <div
      ref={hostRef}
      className={`hb-vortex hb-storm hb-hurricane${className ? ` ${className}` : ''}`}
      style={{ '--hbv-ramp': `${VIZ_VORTEX.RAMP_S}s`, '--hbv-stale-opacity': VIZ_VORTEX.STALE_OPACITY, ...style } as CSSProperties}
      data-density={density}
      data-stale={stale || undefined}
      data-testid="storm-view"
    >
      {/* The model's canvas is created and replaced by the effect, never by React. */}
      <div ref={glRef} className="hb-vortex-gl" aria-hidden="true" />
      <div ref={pictureRef} className="hb-vortex-picture" role="img" aria-label={description} />
      {texts.message && (!readout || readout.stage === 'Still air') ? (
        <div className="hb-vortex-message hb-calm-message" aria-hidden="true">{texts.message}</div>
      ) : null}
      {lost ? <div className="hb-vortex-message" role="status">Graphics paused: the browser reclaimed the graphics context.</div> : null}
      <div className="hb-sr-only" aria-live="polite" aria-atomic="true">{announcement}</div>

      {/* The storm's own numbers, read off the model. Shown with the full readouts only: nothing else lies over the picture. */}
      {density === 'data' && readout && readout.stage !== 'Still air' ? (
        <dl className="hb-storm-readout" data-testid="storm-readout">
          <div className="stage"><dt>Storm</dt><dd>{readout.stage}</dd></div>
          <div><dt>Wind</dt><dd>{readout.wind} <span>m/s</span></dd></div>
          <div><dt>Pressure fall</dt><dd>{readout.fall} <span>hPa</span></dd></div>
          <div><dt>Wind ring</dt><dd>{readout.radius}{readout.radius === 'none' ? '' : <span> km</span>}</dd></div>
          <div><dt>Storm time</dt><dd>{readout.hours} <span>h</span></dd></div>
        </dl>
      ) : null}
      <p className="hb-sr-only" data-testid="storm-state" data-stage={readout?.stage ?? ''} data-wind={readout?.wind ?? ''} data-hours={readout?.hours ?? ''} data-ring={readout?.radius ?? ''}>
        {readout ? `${readout.stage}, wind ${readout.wind} metres per second.` : 'Still air.'}
      </p>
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
      <ul className="hb-sr-only" aria-label="Confirmed rhythms">
        {texts.peaks.map((p) => (
          <li key={p.id}>
            {p.f.toFixed(1)} Hz {p.band}, {p.h.toFixed(1)} dB above background
            {p.phi ? ', in the golden ratio chain' : ''}{p.oct ? ', in the octave chain' : ''}
          </li>
        ))}
      </ul>
    </div>
  );
}
