/**
 * A session cut off by a reload or a closed tab: its recording was saved while it ran, but the
 * session itself never ended. Offer to play it back through the engine so its results can be seen.
 */
import { useState } from 'react';
import { useAsync, useServices } from '../state/app';
import { fmtDateTime, fmtDuration } from '../measured';
import { Button } from './kit';

const SEEN = 'cohereah.interrupted.seen';
const seen = (): string[] => { try { return JSON.parse(localStorage.getItem(SEEN) ?? '[]') as string[]; } catch { return []; } };
const markSeen = (id: string) => { try { localStorage.setItem(SEEN, JSON.stringify([...seen(), id].slice(-50))); } catch { /* private mode: shown again next time */ } };

export function InterruptedSession({ navigate }: { navigate: (to: string) => void }) {
  const { storage, controller } = useServices();
  const [hidden, setHidden] = useState(false);
  const q = useAsync(async () => {
    const [recs, sessions] = await Promise.all([storage.listRecordings(), storage.listSessions()]);
    const saved = new Set(sessions.map((s) => s.id));
    for (const r of recs.slice().sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))) {
      const cut = r.sessions.find((s) => s.tEnd === null && !saved.has(s.sessionId) && !seen().includes(s.sessionId));
      if (cut) return { rec: r, sess: cut };
    }
    return null;
  }, []);
  const hit = q.data;
  if (!hit || hidden) return null;
  const len = hit.rec.durationS !== null ? Math.max(0, hit.rec.durationS - hit.sess.tStart) : null;
  return (
    <div className="card interrupted" role="status">
      <strong>{hit.sess.programName} was cut off</strong>
      <span className="dim small"> · {fmtDateTime(hit.rec.createdAt)}{len !== null ? ` · ${fmtDuration(len)} recorded` : ''}</span>
      <div className="row" style={{ marginTop: 8, gap: 8 }}>
        <Button size="small" variant="primary" onClick={async () => {
          markSeen(hit.sess.sessionId);
          const bytes = await storage.getRecordingBytes(hit.rec.id);
          if (!bytes) return;
          await controller.startReplay(bytes, { label: hit.sess.programName, sessionId: hit.sess.sessionId, speed: 'fast' });
          navigate('session');
        }}>See what was recorded</Button>
        <Button size="small" variant="ghost" onClick={() => { markSeen(hit.sess.sessionId); setHidden(true); }}>Dismiss</Button>
      </div>
    </div>
  );
}
