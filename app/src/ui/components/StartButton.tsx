import { useState, type ReactNode } from 'react';
import { getProgram } from '../../training';
import type { ProgramRequest } from '../session/plan';
import { useController } from '../state/app';
import { programNeeds, useConnectThen } from '../state/connectThen';
import { useStarter } from '../state/start';
import { Button, Note } from './kit';

/** Starts a program with the profile's defaults, connecting the headset first when it is not connected yet. */
export function StartButton({ req, navigate, children, variant = 'primary' }: { req: ProgramRequest; navigate: (to: string) => void; children: ReactNode; variant?: 'primary' | 'default' }) {
  const { begin } = useStarter(navigate);
  const st = useController();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const needs = programNeeds(getProgram(req.programId) ?? undefined, st);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await begin({ kind: 'program', req });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const link = useConnectThen(() => void go());
  return (
    <div>
      <Button variant={variant} disabled={(!!needs.why && !needs.connect) || busy || link.waiting} onClick={() => (needs.connect ? link.start() : void go())}>
        {children}
      </Button>
      {link.waiting ? <div className="small dim" role="status" style={{ marginTop: 4 }}>Connecting your headset. It starts as soon as the signal is ready.</div>
        : needs.why ? <div className="small dim" style={{ marginTop: 4 }}>{needs.why}</div> : null}
      {error ?? link.error ? <Note tone="bad">{error ?? link.error}</Note> : null}
    </div>
  );
}
