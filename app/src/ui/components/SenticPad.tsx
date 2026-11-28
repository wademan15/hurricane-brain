/**
 * The touch surface of Sentic mode: a sentograph you press with one finger.
 *
 * Draws only measured things and the guide: the feeling's form as a faint ribbon (the shape to
 * press along with), the live press trace, a glow whose size is the measured press depth, and
 * the soft cue glow (a guide like the breath pacer). Nothing animates when nothing happens.
 */
import { useEffect, useRef } from 'react';
import { AreaRange, buildActon, FEELINGS, sampleComponents, type Acton, type PointerSample, type PressSource, type SenticFeelingId, type Shape, type SourceDetector } from '../../sentics';

export interface PadProps {
  feeling: SenticFeelingId;
  target: Shape | null;
  showForm: boolean;
  detector: SourceDetector;
  area: AreaRange;
  /** Wall time (performance.now()/1000) of the last cue, or null. */
  cueAt: number | null;
  /** Fidelity of the last press 0..1, shown as a soft ring. */
  lastScore: number | null;
  kid: boolean;
  label: string;
  onPressStart: () => void;
  onPressMove: (v: number) => void;
  onPress: (a: Acton, source: PressSource) => void;
  /** Always called when the finger lifts, after onPress if the press counted. */
  onPressEnd: () => void;
}

const now = () => performance.now() / 1000;

export function SenticPad(props: PadProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef<{ samples: PointerSample[]; id: number } | null>(null);
  const trace = useRef<{ t: number; v: number }[]>([]);
  const fadeFrom = useRef<number | null>(null);
  const raf = useRef<number | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  const draw = () => {
    raf.current = null;
    const c = canvasRef.current;
    if (!c) return;
    const p = propsRef.current;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const hue = FEELINGS[p.feeling].hue;
    const t = now();
    let animating = false;

    // Cue: a soft glow that swells in the form's shape (guide).
    if (p.cueAt !== null) {
      const form = FEELINGS[p.feeling].form;
      const u = (t - p.cueAt) / Math.max(0.6, form.durationS);
      if (u >= 0 && u <= 1) {
        animating = true;
        const k = Math.sin(Math.PI * u) ** 2;
        const grd = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.6);
        grd.addColorStop(0, `hsla(${hue}, 60%, 60%, ${0.22 * k})`);
        grd.addColorStop(1, `hsla(${hue}, 60%, 40%, 0)`);
        g.fillStyle = grd;
        g.fillRect(0, 0, w, h);
      }
    }

    // The form ribbon, spanning 80% of the width for its own duration.
    const x0 = w * 0.1, x1 = w * 0.9, yb = h * 0.85, yh = h * 0.6;
    const durT = p.target?.durationS ?? 1;
    if (p.showForm && p.target) {
      g.beginPath();
      p.target.v.forEach((v, i) => {
        const x = x0 + ((x1 - x0) * i) / (p.target!.v.length - 1);
        const y = yb - v * yh;
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      });
      g.lineWidth = p.kid ? 14 : 10;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.strokeStyle = `hsla(${hue}, 40%, 62%, 0.22)`;
      g.stroke();
    }

    // The live (or fading) press trace, on the same time scale.
    const tr = trace.current;
    let alpha = 1;
    if (!live.current && fadeFrom.current !== null) {
      alpha = Math.max(0, 1 - (t - fadeFrom.current) / 2.5);
      if (alpha > 0) animating = true;
    }
    if (tr.length > 1 && alpha > 0) {
      g.beginPath();
      tr.forEach((s, i) => {
        const x = x0 + (x1 - x0) * Math.min(1.25, s.t / durT);
        const y = yb - s.v * yh;
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      });
      g.lineWidth = 3;
      g.strokeStyle = `hsla(${hue}, 70%, 70%, ${0.9 * alpha})`;
      g.stroke();
    }

    // Glow: size is the measured press depth right now.
    const depth = live.current && tr.length ? tr[tr.length - 1].v : 0;
    if (depth > 0) {
      const r = (p.kid ? 60 : 40) + depth * Math.min(w, h) * 0.3;
      const grd = g.createRadialGradient(w / 2, h * 0.42, 0, w / 2, h * 0.42, r);
      grd.addColorStop(0, `hsla(${hue}, 70%, 72%, 0.55)`);
      grd.addColorStop(1, `hsla(${hue}, 70%, 50%, 0)`);
      g.fillStyle = grd;
      g.beginPath();
      g.arc(w / 2, h * 0.42, r, 0, Math.PI * 2);
      g.fill();
    }

    // Last press: a ring filled by its fidelity.
    if (p.lastScore !== null && !live.current && alpha > 0) {
      const r = p.kid ? 54 : 36;
      g.beginPath();
      g.arc(w / 2, h * 0.42, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p.lastScore);
      g.lineWidth = 4;
      g.strokeStyle = `hsla(${hue}, 60%, 70%, ${0.7 * alpha})`;
      g.stroke();
    }

    if (animating || live.current) raf.current = requestAnimationFrame(draw);
  };

  const kick = () => {
    if (raf.current === null) raf.current = requestAnimationFrame(draw);
  };

  useEffect(kick, [props.feeling, props.target, props.cueAt, props.lastScore, props.showForm]);
  useEffect(() => () => {
    if (raf.current !== null) cancelAnimationFrame(raf.current);
    raf.current = null;
  }, []);
  useEffect(() => {
    const on = () => kick();
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);

  const toSample = (e: PointerEvent | React.PointerEvent): PointerSample => ({
    t: e.timeStamp / 1000, x: e.clientX, y: e.clientY, pressure: e.pressure, width: e.width || 1, height: e.height || 1, pointerType: e.pointerType,
  });

  const addSample = (s: PointerSample) => {
    const l = live.current;
    if (!l) return;
    l.samples.push(s);
    props.area.observe(s.width * s.height);
    const src = props.detector.source();
    const c = sampleComponents(s, l.samples[0], src, props.area);
    trace.current.push({ t: s.t - l.samples[0].t, v: c.v });
    props.onPressMove(c.v);
  };

  return (
    <canvas
      ref={canvasRef}
      className="sentic-pad"
      role="img"
      aria-label={props.label}
      style={{ width: '100%', height: props.kid ? '60vh' : '52vh', touchAction: 'none', borderRadius: 'var(--radius-lg)', background: 'var(--surface)', display: 'block', cursor: 'pointer' }}
      onPointerDown={(e) => {
        if (live.current) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        live.current = { samples: [], id: e.pointerId };
        trace.current = [];
        fadeFrom.current = null;
        props.onPressStart();
        addSample(toSample(e));
        kick();
      }}
      onPointerMove={(e) => {
        if (!live.current || live.current.id !== e.pointerId) return;
        const evs = typeof e.nativeEvent.getCoalescedEvents === 'function' ? e.nativeEvent.getCoalescedEvents() : [e.nativeEvent];
        for (const ev of evs.length ? evs : [e.nativeEvent]) addSample(toSample(ev));
      }}
      onPointerUp={(e) => {
        const l = live.current;
        if (!l || l.id !== e.pointerId) return;
        addSample(toSample(e));
        live.current = null;
        if (trace.current.length) trace.current.push({ t: trace.current[trace.current.length - 1].t + 0.001, v: 0 });
        fadeFrom.current = now();
        props.detector.observe(l.samples);
        const src = props.detector.source();
        const a = buildActon(l.samples, src, props.area);
        if (a) props.onPress(a, src);
        props.onPressEnd();
        kick();
      }}
      onPointerCancel={() => {
        live.current = null;
        fadeFrom.current = now();
        props.onPressEnd();
        kick();
      }}
    />
  );
}
