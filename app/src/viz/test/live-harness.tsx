/**
 * TEST ONLY harness for the live pictures (live-check.mjs). Mounts a real picture and feeds it
 * hand-built frames. Never imported by the app.
 *   ?view=brain|spiral|water|aurora   ?density=calm|balanced|data   ?nogl=1
 *   window.__live.run(scenario)  'null' | 'weak' | 'alpha' | 'golden' | 'octave' | 'both' | 'body' | 'stop'
 */
import { createRoot } from 'react-dom/client';
import type { CascadeFrame, Frame, HeartFrame, LinkFrame } from '../../engine/frames.ts';
import { AuroraView, BrainView, SpiralView, WaterView } from '../live/views.tsx';
import { liveFrames, type LiveScenario } from './liveFixtures.ts';

const VIEWS = { brain: BrainView, spiral: SpiralView, water: WaterView, aurora: AuroraView };
const q = new URLSearchParams(location.search);
if (q.get('nogl')) HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];

const set = <T,>() => { const s = new Set<(f: T) => void>(); return { on: (l: (f: T) => void) => { s.add(l); return () => { s.delete(l); }; }, emit: (f: T) => s.forEach((l) => l(f)) }; };
const main = set<Frame>(), casc = set<CascadeFrame>(), link = set<LinkFrame>();
const source = { subscribe: main.on };
const hub = { subscribeCascade: casc.on, subscribeLink: link.on };

let scenario: LiveScenario | 'stop' = 'stop';
let k = 0;
setInterval(() => {
  if (scenario === 'stop') return;
  const f = liveFrames(scenario, k++);
  if (f.heart) main.emit(f.heart as HeartFrame);
  if (f.cascade) casc.emit(f.cascade);
  if (f.link) link.emit(f.link);
  main.emit(f.slow);
}, 250);
(window as unknown as { __live: unknown }).__live = { run: (s: LiveScenario | 'stop') => { scenario = s; } };

const View = VIEWS[(q.get('view') ?? 'brain') as keyof typeof VIEWS];
createRoot(document.getElementById('root')!).render(<View source={source} hub={hub} density={(q.get('density') ?? 'calm') as 'calm'} fallback={<p id="fallback">fallback picture</p>} />);
