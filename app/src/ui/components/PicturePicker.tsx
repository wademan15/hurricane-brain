/** Which live picture the session shows: the choice, kept on this device, and the button and sheet that change it. */
import { lazy, Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { LivePictureProps } from '../../viz/live/views';

export type PictureId = 'storm' | 'brain' | 'spiral' | 'water' | 'aurora';
export const PICTURES: { id: PictureId; name: string; line: string; info: string }[] = [
  {
    id: 'storm', name: 'Storm', line: 'Your rhythms are its climate. Harmony opens the eye.',
    info: 'The storm: heart and slow rhythms warm the sea, octave turns it, golden ratio smooths it. When they hold together a hurricane forms with a clear eye.',
  },
  {
    id: 'brain', name: 'Brain', line: 'Each rhythm lights up where it is, with its field around your head.',
    info: 'The brain, seen from behind, so left is left. Each colour is a rhythm, brightest under the sensor that measures it. Curved lines are its electric field. Gold spiral: golden ratio. Violet rings: octave. Drag to turn it, or use two fingers.',
  },
  {
    id: 'spiral', name: 'Spiral', line: 'One turn is an octave. Golden steps make a star, octaves a column.',
    info: 'The spiral: your whole spectrum on one turning stair, slow at the bottom. Each turn is an octave, so octaves stand straight above each other in violet, and golden steps turn by the same angle in gold. Drag to turn it, or use two fingers.',
  },
  {
    id: 'water', name: 'Water', line: 'Ripples from your four sensors meet in a dark pool.',
    info: 'The water, seen from above with your forehead at the top. Each rhythm sends ripples from the sensors that measure it: long waves are slow, short ones fast. A coral ring is a heartbeat. The water calms as a state holds.',
  },
  {
    id: 'aurora', name: 'Aurora', line: 'Curtains of light over a sea that glows with your heart.',
    info: 'The aurora: one curtain for each rhythm, slow ones low and fast ones high, from your left ear to your right. The glow under the horizon is your heart, brighter as heart and brain move together.',
  },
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
                </button>
              ))}
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}
