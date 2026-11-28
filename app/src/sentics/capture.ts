/**
 * The touchscreen sentograph. Turns pointer samples of one press into an acton: a vertical
 * (pressure) trace and a horizontal (away / toward) trace over time.
 *
 * Phones differ in what they report, so the vertical component comes from the best real source:
 *  - 'force': PointerEvent.pressure, when it truly varies (force-sensitive screens, styluses)
 *  - 'area':  finger contact area (width x height), which grows as the finger presses harder;
 *             most Android phones report it even when pressure is fake
 *  - 'drag':  downward travel of the finger or mouse (a laptop touchpad or mouse has no force)
 * The source is decided from the first few presses and can be forced in settings.
 * Horizontal: away from the body is up the screen in force and area modes; right in drag mode.
 * Every value comes from the pointer; nothing is invented between samples.
 */
import { SENTIC_PARAMS as P } from './params';

export type PressSource = 'force' | 'area' | 'drag';

export interface PointerSample {
  /** Seconds (any clock, increasing). */
  t: number;
  x: number;
  y: number;
  /** PointerEvent.pressure, 0..1. */
  pressure: number;
  /** Contact width and height, CSS px (1 for a mouse). */
  width: number;
  height: number;
  pointerType: string;
}

export interface Acton {
  /** Seconds since the press began, one per sample. */
  t: number[];
  /** Vertical component 0..1. */
  v: number[];
  /** Horizontal component -1..1. */
  h: number[];
  durationS: number;
  source: PressSource;
}

/** Decides which source a device really offers, from raw presses. Pure and deterministic. */
export class SourceDetector {
  private presses = 0;
  private forceSpread = 0;
  private areaSpread = 0;
  private fakeForce = 0;
  private mouse = 0;
  private decided: PressSource | null = null;

  private readonly forced: PressSource | 'auto';
  constructor(forced: PressSource | 'auto' = 'auto') {
    this.forced = forced;
  }

  observe(samples: readonly PointerSample[]): void {
    if (!samples.length || this.decided) return;
    this.presses++;
    if (samples[0].pointerType === 'mouse') this.mouse++;
    const ps = samples.map((s) => s.pressure);
    const as = samples.map((s) => s.width * s.height);
    const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
    this.forceSpread = Math.max(this.forceSpread, spread(ps));
    const amax = Math.max(...as);
    this.areaSpread = Math.max(this.areaSpread, amax > 0 ? spread(as) / amax : 0);
    if (ps.every((p) => P.pressureFakeValues.some((f) => Math.abs(p - f) < 1e-3))) this.fakeForce++;
    if (this.presses >= P.pressureDecidePresses) this.decided = this.pick();
  }

  private pick(): PressSource {
    if (this.mouse > 0) return 'drag';
    if (this.forceSpread >= P.pressureMinSpread && this.fakeForce < this.presses) return 'force';
    if (this.areaSpread >= 0.08) return 'area';
    return 'drag';
  }

  /** The source to use now: forced, decided, or the best guess so far. */
  source(): PressSource {
    if (this.forced !== 'auto') return this.forced;
    if (this.decided) return this.decided;
    return this.presses ? this.pick() : 'area';
  }

  isDecided(): boolean {
    return this.forced !== 'auto' || this.decided !== null;
  }
}

/**
 * Keeps the running range of contact area so area can be normalised to 0..1 per person and phone.
 * The resting touch maps near 0.15, the largest seen near 1.
 */
export class AreaRange {
  min = Infinity;
  max = 0;
  observe(area: number): void {
    if (!(area > 0)) return;
    if (area < this.min) this.min = area;
    if (area > this.max) this.max = area;
  }
  norm(area: number): number {
    if (!(this.max > this.min)) return area > 0 ? 0.5 : 0;
    return Math.max(0, Math.min(1, 0.15 + (0.85 * (area - this.min)) / (this.max - this.min)));
  }
}

/** One sample's vertical and horizontal values given the press origin. */
export function sampleComponents(s: PointerSample, origin: PointerSample, source: PressSource, area: AreaRange): { v: number; h: number } {
  const dx = s.x - origin.x;
  const dy = s.y - origin.y;
  const clampH = (x: number) => Math.max(-1, Math.min(1, x / P.horizontalFullPx));
  if (source === 'force') return { v: Math.max(0, Math.min(1, s.pressure)), h: clampH(-dy) };
  if (source === 'area') return { v: area.norm(s.width * s.height), h: clampH(-dy) };
  return { v: Math.max(0, Math.min(1, dy / P.dragFullPx)), h: clampH(dx) };
}

/** Build an acton from the samples of one press (pointerdown to pointerup). Null if too short. */
export function buildActon(samples: readonly PointerSample[], source: PressSource, area: AreaRange): Acton | null {
  if (samples.length < 2) return null;
  const t0 = samples[0].t;
  const dur = samples[samples.length - 1].t - t0;
  if (dur < P.minActonS) return null;
  const origin = samples[0];
  const out: Acton = { t: [], v: [], h: [], durationS: Math.min(dur, P.maxActonS), source };
  for (const s of samples) {
    const t = s.t - t0;
    if (t > P.maxActonS) break;
    const c = sampleComponents(s, origin, source, area);
    out.t.push(t);
    out.v.push(c.v);
    out.h.push(c.h);
  }
  // A press ends at release: the last sample is the lift, so the vertical returns to zero there.
  out.t.push(out.durationS);
  out.v.push(0);
  out.h.push(out.h[out.h.length - 1]);
  return out;
}
