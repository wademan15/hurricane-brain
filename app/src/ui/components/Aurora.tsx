/**
 * The light behind every screen. It never moves on its own (CLAUDE.md rule 1): its glow follows
 * measured values (the golden ratio and octave cascades above chance, and how many sensors have
 * contact) and the person's pointer. With no headset it rests, still.
 */
import { useEffect } from 'react';
import { useLiveSignal } from '../state/liveSignal';

export function Aurora({ off }: { off?: boolean }) {
  const sig = useLiveSignal();
  useEffect(() => {
    const r = document.documentElement.style;
    const usable = sig ? sig.sensors.filter((s) => s.usable).length / Math.max(1, sig.sensors.length) : 0;
    r.setProperty('--m-phi', String(off ? 0 : sig?.phi ?? 0));
    r.setProperty('--m-oct', String(off ? 0 : sig?.oct ?? 0));
    r.setProperty('--m-signal', String(off ? 0 : usable));
  }, [sig, off]);
  useEffect(() => {
    let raf = 0;
    let x = 0;
    let y = 0;
    const move = (e: PointerEvent) => {
      x = (e.clientX / window.innerWidth) * 2 - 1;
      y = (e.clientY / window.innerHeight) * 2 - 1;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        document.documentElement.style.setProperty('--px', x.toFixed(3));
        document.documentElement.style.setProperty('--py', y.toFixed(3));
      });
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => {
      window.removeEventListener('pointermove', move);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  return (
    <div className="aurora" aria-hidden="true">
      <i className="a-violet" />
      <i className="a-gold" />
      <i className="a-accent" />
      <i className="a-dust" />
    </div>
  );
}
