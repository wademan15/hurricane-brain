/**
 * The autonomic state ladder on the live screen (polyvagal-informed; see src/polyvagal/README.md).
 * Fed by every heart frame in order, through the hub, so it is deterministic on replays.
 * Shows "Listening" until a baseline exists; nothing moves unless a measured value moved.
 */
import { useEffect, useRef, useState } from 'react';
import type { HeartFrame, SlowFrame } from '../../engine/frames';
import {
  CoregCoach, POLYVAGAL_NOTE, RecoveryLog, StateLadder, ladderInput, rungLabel,
  type CoregPrompt, type LadderNames, type LadderReading, type RecoverySummary,
} from '../../polyvagal';
import { useServices } from '../state/app';

interface LadderView {
  reading: LadderReading | null;
  summary: RecoverySummary | null;
  prompt: CoregPrompt | null;
}

function useLadder(coreg: boolean): LadderView {
  const { controller } = useServices();
  const [view, setView] = useState<LadderView>({ reading: null, summary: null, prompt: null });
  const coregRef = useRef(coreg);
  useEffect(() => {
    coregRef.current = coreg;
  }, [coreg]);
  useEffect(() => {
    const ladder = new StateLadder();
    const log = new RecoveryLog();
    const coach = new CoregCoach();
    let slow: SlowFrame | null = null;
    let prompt: CoregPrompt | null = null;
    const unsub = controller.hub.subscribe((f) => {
      if (f.kind === 'slow') { slow = f; return; }
      if (f.kind !== 'heart') return;
      const h = f as HeartFrame;
      const r = ladder.update(ladderInput(h.t, h, slow));
      log.add(r);
      const p = coregRef.current ? coach.next(r) : null;
      if (p) prompt = p;
      if (r.rung === 'unknown') prompt = null;
      setView({ reading: r, summary: log.summary(), prompt });
    });
    return unsub;
  }, [controller]);
  return view;
}

const fmtS = (s: number) => (s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`);

export function StateLadderPanel({ names, coreg, simple }: { names: LadderNames; coreg: boolean; simple: boolean }) {
  const { reading, summary, prompt } = useLadder(coreg);
  const rung = reading?.rung ?? 'unknown';
  const label = rungLabel(rung, names);
  const rungs = (['settled', 'activated', 'low'] as const);
  return (
    <div className="ladder" data-testid="state-ladder" role="status" aria-live="polite">
      <div className="row" style={{ gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <strong>{label.name}</strong>
        <span className="small dim">{label.reading}</span>
        {reading && rung !== 'unknown' && !simple ? <span className="small faint">confidence {Math.round(reading.confidence * 100)}%</span> : null}
      </div>
      <div className="chips" style={{ marginTop: 4 }} aria-hidden="true">
        {rungs.map((r) => (
          <span key={r} className={`chip${r === rung ? '' : ' faint'}`}>{rungLabel(r, names).name}</span>
        ))}
      </div>
      {summary && (summary.glimmers > 0 || summary.medianRecoveryS !== null) ? (
        <div className="small dim" style={{ marginTop: 4 }}>
          {summary.glimmers > 0 ? `Returns to calm: ${summary.glimmers}` : null}
          {summary.medianRecoveryS !== null ? ` · typical time to settle: ${fmtS(summary.medianRecoveryS)}` : null}
        </div>
      ) : null}
      {coreg && prompt ? <p className="ladder-prompt" data-testid="coreg-prompt">For the grown-up: {prompt.text}</p> : null}
      {names === 'polyvagal' ? <div className="small faint">{POLYVAGAL_NOTE}</div> : null}
    </div>
  );
}
