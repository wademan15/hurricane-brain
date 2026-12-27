/** Which live picture the session shows: the choice, kept on this device, and the button and sheet that change it. */
import { lazy, Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { LivePictureProps } from '../../viz/live/views';

export type PictureId = 'storm' | 'brain' | 'spiral' | 'water' | 'aurora';
export const PICTURES: { id: PictureId; name: string; line: string; change: string; info: string }[] = [
  {
    id: 'storm', name: 'Storm', line: 'A hurricane seen from above, grown by your rhythms.',
    change: 'Rhythms in step build it and open its calm eye. A tense, busy mind pulls it apart.',
    info: 'The storm: heart and slow rhythms warm the sea, octave turns it, golden ratio smooths it. When they hold together a hurricane forms with a clear eye.',
  },
  {
    id: 'brain', name: 'Brain', line: 'Your brain, seen from behind. It glows where a rhythm is strong.',
    change: 'Relax and teal spreads over it. Focus and yellow-green lights up.',
    info: 'The brain, seen from behind, so left is left. Each colour is a rhythm, brightest under the sensor that measures it. Curved lines are its electric field. Gold spiral: golden ratio. Violet rings: octave. Drag to turn it, or use two fingers.',
  },
  {
    id: 'spiral', name: 'Spiral', line: 'All your rhythms on one staircase, slow at the bottom, fast at the top. The widest steps are the strongest.',
    change: 'Relax and the teal steps widen. Focus and the yellow-green ones above them do.',
    info: 'The spiral: your whole spectrum on one turning stair, slow at the bottom. Each turn is an octave, so octaves stand straight above each other in violet, and golden steps turn by the same angle in gold. Drag to turn it, or use two fingers.',
  },
  {
    id: 'water', name: 'Water', line: 'Your head as a pool, seen from above, nose at the top. Each strong rhythm sends ripples from the sensor that hears it.',
    change: 'Relax and teal ripples roll in from behind your ears. Focus makes small, tight yellow-green ones.',
    info: 'The water, seen from above with your forehead at the top. Each rhythm sends ripples from the sensors that measure it: long waves are slow, short ones fast. A coral ring is a heartbeat. The water calms as a state holds.',
  },
  {
    id: 'aurora', name: 'Aurora', line: 'Northern lights from your left ear to your right. Slow rhythms hang low, fast ones high. The sea glows with your heartbeat.',
    change: 'Relax and the teal curtain brightens. Focus and yellow-green lights up above it.',
    info: 'The aurora: one curtain for each rhythm, slow ones low and fast ones high, from your left ear to your right. The glow under the horizon is your heart, brighter as heart and brain move together.',
  },
];

/** What each colour means, in every picture but the storm (signals.css). */
const COLOURS: { v: string; name: string }[] = [
  { v: '--sig-delta', name: 'Delta, deep rest' },
  { v: '--sig-theta', name: 'Theta, dreamy' },
  { v: '--sig-alpha', name: 'Alpha, relaxed' },
  { v: '--sig-beta', name: 'Beta, focused' },
  { v: '--sig-gamma', name: 'Gamma, very fast' },
  { v: '--gold', name: 'Golden ratio' },
  { v: '--octave', name: 'Octave' },
  { v: '--sig-heart', name: 'Heart' },
];

const KEY = 'cohereah.picture';
const subs = new Set<() => void>();
const read = (): PictureId => {
  try {
    const v = localStorage.getItem(KEY);
    if (PICTURES.some((p) => p.id === v)) return v as PictureId;
  } catch { /* storage may be blocked */ }
  return 'storm';
};
let now: PictureId | null = null;
export const chosenPicture = (): PictureId => (now ??= read());
export function choosePicture(id: PictureId): void {
  now = id;
  try { localStorage.setItem(KEY, id); } catch { /* storage may be blocked */ }
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const usePicture = (): PictureId => useSyncExternalStore(subscribe, chosenPicture, () => 'storm');

const VIEWS = {
  brain: lazy(() => import('../../viz/live/views').then((m) => ({ default: m.BrainView }))),
  spiral: lazy(() => import('../../viz/live/views').then((m) => ({ default: m.SpiralView }))),
  water: lazy(() => import('../../viz/live/views').then((m) => ({ default: m.WaterView }))),
  aurora: lazy(() => import('../../viz/live/views').then((m) => ({ default: m.AuroraView }))),
};
/** Any picture but the storm, loaded when first chosen. */
export function LivePicture({ id, ...p }: LivePictureProps & { id: Exclude<PictureId, 'storm'> }) {
  const View = VIEWS[id];
  return <Suspense fallback={null}><View key={id} {...p} /></Suspense>;
}

/** The button in the live screen's bottom bar, with its sheet. */
export function PictureButton({ onChoose }: { onChoose?: () => void }): ReactNode {
  const id = usePicture();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [open]);
  return (
    <>
      <button type="button" className="btn small" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)} data-testid="picture-button" data-info="Changes the live picture. All of them show the same measurements in the same colours.">Picture</button>
      {open ? (
        <>
          <div className="nav-scrim" onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="inst-more" role="dialog" aria-label="Picture">
            <div className="row split"><strong>Picture</strong><button type="button" className="btn small" onClick={() => setOpen(false)}>Done</button></div>
            <div className="picture-list" role="radiogroup" aria-label="Live picture">
              {PICTURES.map((p) => (
                <button key={p.id} type="button" role="radio" aria-checked={p.id === id} onClick={() => { choosePicture(p.id); onChoose?.(); setOpen(false); }}>
                  <b>{p.name}</b>
                  <span>{p.line}</span>
                  <span className="picture-change">{p.change}</span>
                </button>
              ))}
            </div>
            <p className="small dim picture-key-h">The colours, the same in every picture but Storm</p>
            <ul className="picture-key">
              {COLOURS.map((c) => <li key={c.v}><i style={{ background: `var(${c.v})` }} aria-hidden="true" />{c.name}</li>)}
            </ul>
          </div>
        </>
      ) : null}
    </>
  );
}
