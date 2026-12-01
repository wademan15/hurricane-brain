/**
 * The first session's guide: three short cues and the person's own cascades as nested rings
 * (every confirmed peak, the golden ratio and octave chains, locked when their state is active).
 * The cues move on measured events and the session clock (ui/state/firstCues.ts); the rings show
 * only what the latest frame measured (rule 1). The cue words leave at the first golden ratio or
 * octave state, or a minute after "Close your eyes."; the rings stay for the whole first session,
 * so the person sees their chain lock.
 */
import { useEffect, useRef, useState } from 'react';
import type { SlowFrame } from '../../engine/frames';
import { useServices } from '../state/app';
import { FIRST_CUE_START, stepFirstCue, type FirstCue, type FirstCueState } from '../state/firstCues';
import { CascadeRings, ringsOf, type RingSet } from './CascadeRings';

const WORDS: Record<Exclude<FirstCue, 'done'>, string> = {
  blink: 'Blink.',
  soften: 'Soften your face.',
  eyes: 'Close your eyes.',
};

export function FirstSession({ tStart, onCue }: { tStart: number; onCue?: (c: FirstCue) => void }) {
  const { controller } = useServices();
  const state = useRef<FirstCueState>(FIRST_CUE_START(tStart));
  const [cue, setCue] = useState<FirstCue>('blink');
  const [rings, setRings] = useState<RingSet | null>(null);

  useEffect(() => {
    state.current = FIRST_CUE_START(tStart);
    setCue('blink');
    setRings(null);
    const step = (f: SlowFrame) => {
      if (f.t < tStart) return;
      state.current = stepFirstCue(state.current, f);
      setCue(state.current.cue);
      setRings(ringsOf(f));
    };
    const last = controller.hub.latest().slow;
    if (last) step(last);
    return controller.hub.subscribe((f) => {
      if (f.kind === 'slow') step(f as SlowFrame);
    });
  }, [controller, tStart]);

  useEffect(() => { onCue?.(cue); }, [cue]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="first-guide" data-testid="first-guide" data-cue={cue} data-info="first-guide">
      <p className="first-cue" aria-live="polite">{cue === 'done' ? '\u00a0' : WORDS[cue]}</p>
      <CascadeRings rings={rings} />
    </div>
  );
}
