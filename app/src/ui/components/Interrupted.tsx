/**
 * A session the page closed on (reload, tab stopped). One quiet card: what happened, and keep it
 * or let it go. Shown on Home and at the top of History.
 */
import { useState } from 'react';
import { interruptedLine } from '../measured';
import { useAsync, useController, useProfile, useServices } from '../state/app';
import { Button, Card } from './kit';

/** The interrupted sessions of the active person, or nothing. `onChange` runs after save or discard. */
export function InterruptedSessions({ onChange, tight }: { onChange?: () => void; tight?: boolean }) {
  const { storage } = useServices();
  const st = useController();
  const profile = useProfile();
  const q = useAsync(() => storage.listRunning(profile?.userId), [profile?.userId, st.session?.id, st.finished?.sessionId]);
  const [busy, setBusy] = useState<string | null>(null);
  // The session running now (or just finished) has a checkpoint too; it is not interrupted.
  const list = (q.data ?? []).filter((c) => c.id !== st.session?.id && c.id !== st.finished?.sessionId);
  if (!list.length) return null;
  const act = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    try {
      await fn();
    } finally {
      setBusy(null);
      q.reload();
      onChange?.();
    }
  };
  return (
    <>
      {list.map((c) => (
        <Card key={c.id} tight={tight} className="interrupted">
          <div className="row split" data-testid="interrupted-session">
            <div style={{ minWidth: 0 }}>
              <strong>{interruptedLine(c)}</strong>
              <div className="small dim">{c.programName}</div>
            </div>
            <div className="row">
              <Button size="small" disabled={busy !== null} onClick={() => act(c.id, () => storage.keepInterrupted(c.id))}>Save it</Button>
              <Button size="small" variant="ghost" disabled={busy !== null} onClick={() => act(c.id, () => storage.discardInterrupted(c.id))}>Discard</Button>
            </div>
          </div>
        </Card>
      ))}
    </>
  );
}
