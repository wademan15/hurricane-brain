/**
 * TEST ONLY harness page for vortex-check.mjs. Mounts the real VortexView and feeds it hand-built
 * fixture frames, 4 a second on the frames' own clock. Never imported by the app.
 *
 *   ?density=calm|balanced|data   ?take=1..12   ?nogl=1 (pretend the device has no WebGL)
 *   ?guard=1 (keep the too-slow fallback on; off by default because CI draws with software graphics)
 *   ?mg=N (pressure multigrid cycles per step; 1 so software graphics can step the fluid at all)
 *   window.__vortex.run(scenario)   'null' | 'golden' | 'octave' | 'both' | 'chance' | 'stop'
 *   window.__vortex.frames          slow frames emitted so far
 *   window.__vortex.frameFor(s,t,k) the frame a scenario emits at session time t, frame number k
 */
import { createRoot } from 'react-dom/client';
import type { Frame, SlowFrame } from '../../engine/frames.ts';
import type { FrameSource } from '../frameStore.ts';
import { Vortex } from '../vortex/solver.js';
import { VortexView, type VortexDensity } from '../vortex/VortexView.tsx';
import { allNullSlow, cascade, emptyCascade, heartFrame, m, phiCascadeFrame, slowFrame, spectrum, track } from './fixtures.ts';

type Scenario = 'null' | 'golden' | 'octave' | 'both' | 'chance' | 'stop';

const q = new URLSearchParams(location.search);
if (q.get('nogl')) HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];

if (q.get('mg')) (Vortex.PRM as Record<string, number>).MG_CYCLES = Number(q.get('mg'));

const listeners = new Set<(f: Frame) => void>();
const source: FrameSource = {
  subscribe(l) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
const emit = (f: Frame) => listeners.forEach((l) => l(f));

const SITES = ['AF7', 'AF8', 'TP9', 'TP10'];
/** Band power that wanders slowly with the frame count, so the paddles have something to follow. */
function withSpectra(f: SlowFrame, k: number): SlowFrame {
  return {
    ...f,
    spectra: SITES.map((s, i) => {
      const sp = spectrum(s, []);
      for (const b of ['delta', 'theta', 'alpha', 'beta', 'gamma'] as const) {
        sp.bands[b] = { above_bg_db: m(1), power: m(30 + 20 * Math.sin(0.37 * k + i * 1.3 + b.length)) };
      }
      return sp;
    }),
  };
}

function frameFor(s: Scenario, t: number, k: number): SlowFrame {
  if (s === 'golden') {
    const f = phiCascadeFrame(t);
    return withSpectra({ ...f, cascades: { ...f.cascades, phi: cascade('phi', f.cascades.phi.tracks, 0.8, t) } }, k);
  }
  if (s === 'octave') {
    const tracks = [track(1, 5, 9, 'theta'), track(2, 10, 12), track(3, 20, 8, 'beta')];
    return withSpectra(slowFrame({ t, tracks, dominant: 2, octave: cascade('octave', [1, 2, 3], 0.8, t) }), k);
  }
  if (s === 'both') {
    const tracks = [track(1, 3.82, 8, 'delta'), track(2, 6.18, 10, 'theta'), track(3, 10, 13), track(4, 16.18, 9, 'beta'), track(5, 5, 8, 'theta'), track(6, 20, 8, 'beta')];
    return withSpectra(slowFrame({ t, tracks, dominant: 3, phi: cascade('phi', [1, 2, 3, 4], 0.8, t), octave: OCT(t), both: { active: true, for_s: t } }), k);
  }
  if (s === 'chance') {
    // The same four rhythms, no alignment beyond chance.
    const f = phiCascadeFrame(t);
    return withSpectra({ ...f, cascades: { phi: emptyCascade('phi'), octave: emptyCascade('octave') } }, k);
  }
  return allNullSlow(t);
}

/** The octave cascade with its own closeness and its own chance level, so the readout can be seen to read each field. */
const OCT = (t: number) => {
  const c = cascade('octave', [5, 3, 6], 0.7, t);
  return { ...c, closeness: m(0.74), chance: { ...c.chance, a: { ...c.chance.a, closeness: m(0.27) } } };
};

let scenario: Scenario = 'stop';
let k = 0;
const frames: SlowFrame[] = [];
setInterval(() => {
  if (scenario === 'stop') return;
  const t = k * 0.25;
  const f = frameFor(scenario, t, k);
  frames.push(f);
  emit(f);
  if (q.get('heart') && k % 4 === 0) emit(heartFrame(t, [{ t: t - 0.1, ibi: 1000 }], (t * 0.6) % (2 * Math.PI)));
  k++;
}, 250);

(window as unknown as { __vortex: unknown }).__vortex = {
  run(s: Scenario) {
    scenario = s;
  },
  frames,
  /** The frame a scenario emits at session time t (frame number k): for stills stepped off the wall clock. */
  frameFor,
};

const density = (q.get('density') ?? 'balanced') as VortexDensity;
createRoot(document.getElementById('root') as HTMLElement).render(
  <VortexView source={source} density={density} take={q.get('take') ? Number(q.get('take')) : undefined} fallbackWhenSlow={!!q.get('guard')} fallback={<p id="fallback">fallback visualizer</p>} />,
);
