/**
 * The breath guide, seen: one word for what to do now and a bar that fills with the in-breath and
 * empties with the out-breath. It follows the guide sound's own clock when that plays, so eye and ear
 * agree. Like the sound, it is an instruction and not a measurement.
 */
import { useEffect, useRef } from 'react';
import type { BreathStage, PacerPhase } from '../../audio/breath-pacer.ts';

const WORD: Record<BreathStage, string> = { in: 'Breathe in', holdIn: 'Hold', out: 'Breathe out', holdOut: 'Rest' };

export function BreathLine({ now }: { now: () => PacerPhase | null }) {
  const word = useRef<HTMLSpanElement>(null);
  const fill = useRef<HTMLElement>(null);
  useEffect(() => {
    let raf = 0;
    let stage: BreathStage | null = null;
    const tick = () => {
      const p = now();
      if (p && word.current && fill.current) {
        if (p.stage !== stage) word.current.textContent = WORD[(stage = p.stage)];
        fill.current.style.transform = `scaleX(${p.lung.toFixed(4)})`;
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [now]);
  return (
    <div className="inst-breath" data-testid="breath-line" aria-live="off" data-info="The breath guide. The bar fills as you breathe in and empties as you breathe out. It shows you when to breathe, not how you are breathing.">
      <span ref={word} />
      <span className="inst-breath-bar"><i ref={fill} /></span>
    </div>
  );
}
