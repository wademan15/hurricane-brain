/**
 * The stage every live picture except the storm stands on: canvas, size, camera, pacing, the words
 * for a screen reader, and what to do when frames stop or the graphics fail. A picture is a `Scene`:
 * it draws a `LiveState` and nothing else.
 *
 * The picture moves only across session time that engine frames have covered. With nothing measured
 * it is dark; when frames stop it stands still and is veiled.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { CascadeFrame, LinkFrame, SlowFrame } from '../../engine/frames.ts';
import type { FrameSource } from '../frameStore.ts';
import { VIZ_QUALITY, VIZ_VORTEX, type ChanceDriver, type Motion, type Quality } from '../params.ts';
import { signalColour, SIGNAL_FALLBACK, type SignalKey } from '../signals.ts';
import { FrameGovernor, Pacer } from '../storm/pace.ts';
import { textsFor, type Texts } from '../vortex/texts.ts';
import { VortexTimeline } from '../vortex/timeline.ts';
import { hexRgb, type Rgb } from './gl.ts';
import { LiveMeasures, type LiveState } from './measures.ts';
import '../viz.css';
import '../vortex/vortex.css';
import '../storm/storm.css';

export type SignalColours = Record<SignalKey, Rgb>;
export interface Camera {
  /** Turn and lift the person gave the picture, radians, and how near they stand (1 = as designed). */
  yaw: number;
  lift: number;
  zoom: number;
}
export interface Scene {
  draw(s: LiveState, cam: Camera, w: number, h: number): void;
  destroy(): void;
}
export type SceneFactory = (gl: WebGL2RenderingContext, colours: SignalColours) => Scene;

export interface LiveStageProps {
  scene: SceneFactory;
  /** The picture's name, in its text alternative. */
  name: string;
  source: FrameSource;
  hub?: { subscribeCascade(l: (f: CascadeFrame) => void): () => void; subscribeLink(l: (f: LinkFrame) => void): () => void };
  density?: 'calm' | 'balanced' | 'data';
  chance?: ChanceDriver;
  quality?: Quality;
  motion?: Motion | 'auto';
  fallback?: ReactNode;
  className?: string;
}

const EMPTY: Texts = { message: 'No data', description: 'Vortex: no data.', align: [], peaks: [] };
const same = (a: Texts, b: Texts) => JSON.stringify(a) === JSON.stringify(b);

export function LiveStage({ scene, name, source, hub, density = 'balanced', chance = 'a', quality = 'medium', motion = 'auto', fallback = null, className }: LiveStageProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const glRef = useRef<HTMLDivElement>(null);
  const picRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [lost, setLost] = useState(false);
  const [stale, setStale] = useState(false);
  const [texts, setTexts] = useState<Texts>(EMPTY);
  const [said, setSaid] = useState('');
  /** A rhythm is lit through the shared gate, so "no confirmed peak" would contradict the picture. */
  const [lit, setLit] = useState(false);

  useEffect(() => {
    const host = hostRef.current, glHost = glRef.current, pic = picRef.current;
    if (!host || !glHost || !pic) return;
    const live = new LiveMeasures(chance);
    // The words (the calm reason, alignment beside chance) come from the same reader the storm uses.
    const words = new VortexTimeline({ chance });
    const pacer = new Pacer();
    const governor = new FrameGovernor();
    const cam: Camera = { yaw: 0, lift: 0, zoom: 1 };
    const reduced = motion === 'reduced' || (motion === 'auto' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    let act: Scene | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let dirty = true;
    let stopped = false;
    let staleTimer: ReturnType<typeof setTimeout> | undefined;
    const offs = [
      source.subscribe((f) => {
        live.push(f);
        words.push(f);
        if (f.kind !== 'slow') return;
        stopped = false;
        clearTimeout(staleTimer);
        staleTimer = setTimeout(() => { stopped = true; }, VIZ_VORTEX.SLOW_STALE_S * 1000);
      }),
      hub?.subscribeCascade((f) => live.pushCascade(f)),
      hub?.subscribeLink((f) => live.pushLink(f)),
    ];

    const size = () => {
      if (!canvas) return;
      const r = pic.getBoundingClientRect(), q = VIZ_QUALITY[quality];
      let dpr = Math.min(window.devicePixelRatio || 1, q.maxDpr, 2);
      if (r.width * r.height * dpr * dpr > q.maxPixels) dpr = Math.sqrt(q.maxPixels / Math.max(1, r.width * r.height));
      dpr *= governor.scale;
      const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        act?.draw(live.state, cam, w, h);
      }
      dirty = true;
    };
    const onLost = (e: Event) => { e.preventDefault(); act = null; setLost(true); };
    const onRestored = () => { if (build()) setLost(false); };
    const drop = () => {
      canvas?.removeEventListener('webglcontextlost', onLost);
      canvas?.removeEventListener('webglcontextrestored', onRestored);
      act?.destroy();
      canvas?.remove();
      act = canvas = null;
    };
    const build = (): boolean => {
      drop();
      const c = document.createElement('canvas');
      c.className = 'hb-vortex-canvas';
      c.setAttribute('aria-hidden', 'true');
      try {
        const gl = c.getContext('webgl2', { antialias: true, alpha: false, stencil: false });
        if (!gl) throw new Error('no WebGL 2');
        const colours = Object.fromEntries((Object.keys(SIGNAL_FALLBACK) as SignalKey[]).map((k) => {
          const v = signalColour(host, k);
          return [k, hexRgb(v.startsWith('#') ? v : SIGNAL_FALLBACK[k])];
        })) as SignalColours;
        act = scene(gl, colours);
      } catch (err) {
        console.warn(`${name}: this device cannot draw it.`, err);
        setFailed(true);
        return false;
      }
      canvas = c;
      c.addEventListener('webglcontextlost', onLost);
      c.addEventListener('webglcontextrestored', onRestored);
      glHost.append(c);
      size();
      return true;
    };

    let raf = 0;
    let last: number | null = null;
    let turn = 0;
    let moved = false;
    let drew = false;
    let shown = EMPTY;
    let shownStale = false;
    let seen: SlowFrame | null = null;
    let litNow = false;
    let sayAt = 0;
    let toSay = '';
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const gap = last === null ? 0 : now - last;
      last = now;
      // A still picture is never redrawn at another resolution: nothing was drawn, so nothing was slow.
      if (gap && drew && governor.push(gap)) size();
      drew = false;
      if (live.advance(pacer.advance(gap / 1000, live.pending()) * (reduced && live.pending() < 1 ? VIZ_VORTEX.REDUCED_MOTION_RATE : 1))) moved = true;
      turn = (turn + 1) % governor.every;
      if (act && canvas && (dirty || (moved && turn === 0))) {
        act.draw(live.state, cam, canvas.width, canvas.height);
        dirty = moved = false;
        drew = true;
      }
      const slow = live.latest();
      if (slow !== seen || stopped !== shownStale) {
        seen = slow;
        if (stopped !== shownStale) setStale((shownStale = stopped));
        const on = !stopped && live.state.bands.some((b) => b.field.some((x) => x > 0.01));
        if (on !== litNow) setLit((litNow = on));
        const next = textsFor(words, stopped);
        if (!same(shown, next)) setTexts((shown = next));
      }
      if (shown.description !== toSay) {
        toSay = shown.description;
        sayAt = now + VIZ_VORTEX.ANNOUNCE_DELAY_S * 1000;
      } else if (sayAt && now >= sayAt) {
        sayAt = 0;
        setSaid(toSay.replace(/^Vortex: /, ''));
      }
    };
    const start = () => { if (!raf && document.visibilityState === 'visible') raf = requestAnimationFrame(tick); };
    const stop = () => { cancelAnimationFrame(raf); raf = 0; last = null; };
    const onVis = () => {
      if (document.visibilityState === 'visible') { pacer.reset(); start(); } else stop();
    };

    // Mouse: drag turns, wheel zooms. Touch: two fingers turn and zoom, so one finger still swipes the pages.
    const pts = new Map<number, { x: number; y: number }>();
    const look = (dx: number, dy: number) => {
      cam.yaw += dx * 0.006;
      cam.lift = Math.max(-1.2, Math.min(0.9, cam.lift + dy * 0.006));
      dirty = true;
    };
    const zoom = (k: number) => { cam.zoom = Math.max(0.6, Math.min(2.5, cam.zoom * k)); dirty = true; };
    const wheel = (e: WheelEvent) => { e.preventDefault(); zoom(Math.exp(-e.deltaY * 0.0012)); };
    const down = (e: PointerEvent) => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (e.pointerType === 'mouse') pic.setPointerCapture?.(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      const before = pts.size === 2 ? Math.hypot(...spread(pts)) : 0;
      p.x = e.clientX;
      p.y = e.clientY;
      if (pts.size === 2) {
        const after = Math.hypot(...spread(pts));
        if (before > 0 && after > 0) zoom(after / before);
        look(dx / 2, dy / 2);
      } else if (e.pointerType === 'mouse') look(dx, dy);
    };
    const up = (e: PointerEvent) => { pts.delete(e.pointerId); };

    const ro = new ResizeObserver(size);
    if (build()) {
      ro.observe(pic);
      document.addEventListener('visibilitychange', onVis);
      pic.addEventListener('wheel', wheel, { passive: false });
      pic.addEventListener('pointerdown', down);
      pic.addEventListener('pointermove', move);
      pic.addEventListener('pointerup', up);
      pic.addEventListener('pointercancel', up);
      start();
    }
    return () => {
      clearTimeout(staleTimer);
      stop();
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      pic.removeEventListener('wheel', wheel);
      pic.removeEventListener('pointerdown', down);
      pic.removeEventListener('pointermove', move);
      pic.removeEventListener('pointerup', up);
      pic.removeEventListener('pointercancel', up);
      offs.forEach((off) => off?.());
      drop();
    };
  }, [scene, name, source, hub, chance, quality, motion]);

  if (failed) return <>{fallback}</>;
  // These pictures are night scenes in every look, so their colours are the dark-screen ones.
  return (
    <div
      ref={hostRef}
      className={`hb-vortex hb-storm hb-live theme-scope${className ? ` ${className}` : ''}`}
      data-mode="dark"
      data-density={density}
      data-stale={stale || undefined}
      data-testid="live-picture"
      data-picture={name}
      style={{ '--hbv-ramp': `${VIZ_VORTEX.RAMP_S}s`, '--hbv-stale-opacity': VIZ_VORTEX.STALE_OPACITY, background: '#04070d' } as CSSProperties}
    >
      <div ref={glRef} className="hb-vortex-gl" aria-hidden="true" />
      <div ref={picRef} className="hb-vortex-picture" role="img" aria-label={texts.description.replace(/^Vortex/, name)} />
      {texts.message && !lit ? <div className="hb-vortex-message hb-calm-message" aria-hidden="true">{texts.message.replace('Calm water', 'Quiet')}</div> : null}
      {lost ? <div className="hb-vortex-message" role="status">Graphics paused: the browser reclaimed the graphics context.</div> : null}
      <div className="hb-sr-only" aria-live="polite" aria-atomic="true">{said}</div>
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
    </div>
  );
}

function spread(pts: Map<number, { x: number; y: number }>): [number, number] {
  const [a, b] = [...pts.values()];
  return [a!.x - b!.x, a!.y - b!.y];
}
