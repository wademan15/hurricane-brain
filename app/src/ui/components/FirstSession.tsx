/**
 * The first session's guide: three short cues and the golden ratio rings, now driven by the
 * person's own two strongest peaks instead of a finger. The cues move on measured events and the
 * session clock (ui/state/firstCues.ts); the rings stay still and the number stays blank until two
 * peaks are confirmed (rule 1). It leaves at the first golden ratio or octave state, or a minute
 * after "Close your eyes.".
 */
import { useEffect, useRef, useState } from 'react';
import type { SlowFrame } from '../../engine/frames';
import { useServices } from '../state/app';
import { FIRST_CUE_START, stepFirstCue, strongestPairRatio, type FirstCue, type FirstCueState } from '../state/firstCues';
import { hitOf, TunerRings } from './GoldenTuner';

const WORDS: Record<Exclude<FirstCue, 'done'>, string> = {
  blink: 'Blink.',
  soften: 'Soften your face.',
  eyes: 'Close your eyes.',
};

export function FirstSession({ tStart, onCue }: { tStart: number; onCue?: (c: FirstCue) => void }) {
  const { controller } = useServices();
  const state = useRef<FirstCueState>(FIRST_CUE_START(tStart));
  const [cue, setCue] = useState<FirstCue>('blink');
  const [ratio, setRatio] = useState<number | null>(null);

  useEffect(() => {
    state.current = FIRST_CUE_START(tStart);
    setCue('blink');
    setRatio(null);
    const step = (f: SlowFrame) => {
      if (f.t < tStart) return;
      state.current = stepFirstCue(state.current, f);
      setCue(state.current.cue);
      setRatio(strongestPairRatio(f.tracks));
    };
    const last = controller.hub.latest().slow;
    if (last) step(last);
    return controller.hub.subscribe((f) => {
      if (f.kind === 'slow') step(f as SlowFrame);
    });
  }, [controller, tStart]);

  useEffect(() => { onCue?.(cue); }, [cue]); // eslint-disable-line react-hooks/exhaustive-deps

  if (cue === 'done') return null;
  const hit = ratio === null ? null : hitOf(ratio);
  return (
    <div className="first-guide" data-testid="first-guide" data-cue={cue} data-info="first-guide">
      <p className="first-cue" aria-live="polite">{WORDS[cue]}</p>
      <div className={`first-rings${hit ? ` first-hit-${hit}` : ''}`} data-testid="first-rings" data-ratio={ratio === null ? '' : ratio.toFixed(3)}>
        <TunerRings ratio={ratio} />
        <span className="first-num">{ratio === null ? ' ' : ratio.toFixed(2)}</span>
        <span className="first-name">{hit === 'phi' ? 'golden ratio' : hit === 'octave' ? 'octave' : ' '}</span>
      </div>
    </div>
  );
}
