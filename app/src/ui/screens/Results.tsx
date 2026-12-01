/** A saved session's results (`#/results/<sessionId>`), read from storage. */
import { makeReflection, type SessionResults } from '../../results';
import { Button, Card, PageHeader } from '../components/kit';
import { SessionResultsView } from '../components/ResultsView';
import { fmtDateTime } from '../measured';
import { useAsync, useServices } from '../state/app';

export function Results({ id, navigate }: { id: string; navigate: (to: string) => void }) {
  const { storage } = useServices();
  const q = useAsync<SessionResults | null>(() => storage.getResults(id), [id]);
  const sq = useAsync(() => storage.getSession(id), [id]);
  if (q.loading) return <div className="empty">Loading</div>;
  const r = q.data;
  if (!r) {
    return (
      <div>
        <PageHeader title="No results for this session" sub="Sessions saved before results existed have none." />
        <Card><Button onClick={() => navigate(`history/${id}`)}>Back to the session</Button></Card>
      </div>
    );
  }
  return (
    <div>
      <p><a href={`#/history/${encodeURIComponent(id)}`}>Back to the session</a></p>
      <PageHeader title={`${r.programName}: results`} sub={<span>{fmtDateTime(r.startedAt)}</span>} />
      <SessionResultsView results={r} rows={sq.data?.keyRows ?? null} onReflect={async (v) => {
        await storage.saveReflection(id, v === null ? null : makeReflection(v, new Date().toISOString()));
        q.reload();
      }} />
    </div>
  );
}
