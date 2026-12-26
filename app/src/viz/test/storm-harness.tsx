/**
 * TEST ONLY harness page for storm-check.mjs. Mounts the real StormView and feeds it hand-built
 * fixture frames on the frames' own clock. Never imported by the app.
 *
 *   ?density=calm|balanced|data   ?n=64 (a smaller sea, so software graphics can keep up)
 *   ?nogl=1 (pretend the device has no WebGL)   ?every=ms (wall time between frames, default 250)
 *   window.__storm.run(scenario)   'null' | 'alpha' | 'golden' | 'octave' | 'both' | 'beta' | 'stop'
 */
import { createRoot } from 'react-dom/client';
import type { Frame, SlowFrame } from '../../engine/frames.ts';
import type { FrameSource } from '../frameStore.ts';
import { VIZ_STORM } from '../params.ts';
import { StormView, type StormDensity } from '../storm/StormView.tsx';
import { allNullSlow, cascade, m, slowFrame, spectrum, track } from './fixtures.ts';

type Scenario = 'null' | 'alpha' | 'golden' | 'octave' | 'both' | 'beta' | 'stop';

const q = new URLSearchParams(location.search);
if (q.get('nogl')) HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];
if (q.get('n')) (VIZ_STORM as unknown as { N: number }).N = Number(q.get('n'));

const listeners = new Set<(f: Frame) => void>();
const source: FrameSource = {
  subscribe(l) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
const emit = (f: Frame) => listeners.forEach((l) => l(f));

const SITES = ['AF7', 'AF8', 'TP9', 'TP10'];
type Db = { delta: number; theta: number; alpha: number; beta: number; gamma: number; highBeta?: number };
/** Every site with the given band heights (dB above background), steady, so the inputs are known. */
function withBands(f: SlowFrame, db: Db): SlowFrame {
  return {
    ...f,
    spectra: SITES.map((s) => {
      const sp = spectrum(s, []);
      for (const b of ['delta', 'theta', 'alpha', 'beta', 'gamma'] as const) sp.bands[b] = { above_bg_db: m(db[b]), power: m(40) };
      const k = 10 ** ((db.highBeta ?? 0) / 10);
      sp.flat = sp.flat.map((v, i) => { const hz = sp.f0 + i * sp.df; return hz >= 20 && hz <= 30 ? k : v; });
      return sp;
    }),
  };
}
const QUIET: Db = { delta: 2, theta: 6, alpha: 4, beta: 0, gamma: 2 };

function frameFor(s: Scenario, t: number): SlowFrame {
  const five = [track(1, 3.82, 8, 'delta'), track(2, 6.18, 10, 'theta'), track(3, 10, 13), track(4, 16.18, 9, 'beta'), track(5, 5, 8, 'theta'), track(6, 20, 8, 'beta')];
  if (s === 'alpha') return withBands(slowFrame({ t, tracks: [track(3, 10, 13)], dominant: 3 }), { ...QUIET, alpha: 6 });
  if (s === 'golden') return withBands(slowFrame({ t, tracks: five.slice(0, 4), dominant: 3, phi: cascade('phi', [1, 2, 3, 4], 0.9, t) }), QUIET);
  if (s === 'octave') return withBands(slowFrame({ t, tracks: [five[4]!, five[2]!, five[5]!], dominant: 3, octave: cascade('octave', [5, 3, 6], 0.9, t) }), QUIET);
  if (s === 'both' || s === 'beta') {
    const f = slowFrame({ t, tracks: five, dominant: 3, phi: cascade('phi', [1, 2, 3, 4], 0.9, t), octave: cascade('octave', [5, 3, 6], 0.9, t), both: { active: true, for_s: t } });
    return withBands(f, s === 'beta' ? { ...QUIET, alpha: 1, highBeta: 6 } : QUIET);
  }
  return allNullSlow(t);
}

let scenario: Scenario = 'stop';
let k = 0;
const beat = () => {
  if (scenario === 'stop') return;
  emit(frameFor(scenario, k * 0.25));
  k++;
};
let timer = setInterval(beat, Number(q.get('every') ?? 250));

(window as unknown as { __storm: unknown }).__storm = {
  run(s: Scenario) {
    scenario = s;
  },
  /** Wall time between frames, ms (a quick warm-up, then the engine's own 250). */
  every(ms: number) {
    clearInterval(timer);
    timer = setInterval(beat, ms);
  },
  frameFor,
};

createRoot(document.getElementById('root') as HTMLElement).render(
  <StormView source={source} density={(q.get('density') ?? 'data') as StormDensity} fallbackWhenSlow={false} minStepsPerDraw={Number(q.get('floor') ?? 1)} fallback={<p id="fallback">fallback visualizer</p>} />,
);
