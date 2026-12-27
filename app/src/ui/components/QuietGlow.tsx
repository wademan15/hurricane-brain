/**
 * Optional full-screen Quiet glow for Flow sessions: no text or numbers, brightness from reward
 * level, gentle scale from measured breathing (still when reduced motion is on or breath is absent).
 */

import { useEffect, useRef } from 'react';
import type { SessionController } from '../session/controller';
import { GLOW, GlowState } from '../session/glow';

export function QuietGlow({ controller, level, still, onClose }: {
  controller: SessionController;
  level: number | null;
  still: boolean;
  onClose: () => void;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const orbRef = useRef<HTMLElement>(null);
  const glowRef = useRef<GlowState | null>(null);
  if (!glowRef.current) glowRef.current = new GlowState();
  const stillRef = useRef(still);
  stillRef.current = still;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    glowRef.current?.setReward(level);
  }, [level]);

  useEffect(() => {
    btnRef.current?.focus();
    const glow = glowRef.current!;
    const latest = controller.hub.latest();
    if (latest.heart && latest.heartAt !== null && performance.now() / 1000 - latest.heartAt <= GLOW.heartFreshS) {
      glow.pushHeart(latest.heart);
    }
    const off = controller.hub.subscribe((f) => {
      if (f.kind === 'heart') glow.pushHeart(f);
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);

    let raf = 0;
    let prev = performance.now();
    const paint = () => {
      const el = orbRef.current;
      if (!el) return;
      el.style.opacity = String(glow.light);
      el.style.transform = `scale(${stillRef.current ? 1 : glow.scale})`;
    };
    paint();
    const loop = (now: number) => {
      glow.advance((now - prev) / 1000);
      prev = now;
      paint();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      off();
      window.removeEventListener('keydown', onKey);
    };
  }, [controller]);

  return (
    <button
      ref={btnRef}
      type="button"
      className="quiet-glow"
      aria-label="Close the glow"
      data-testid="quiet-glow"
      onClick={onClose}
    >
      <i ref={orbRef} aria-hidden="true" />
    </button>
  );
}
