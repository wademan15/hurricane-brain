/** About these readings: method, evidence and limits for every heart reading (kept out of the live screens). */
import { EVIDENCE_WORDS, HEART_INFO } from '../../heart-training';
import { Button, Card, PageHeader } from '../components/kit';

export function HeartInfo({ navigate }: { navigate: (to: string) => void }) {
  return (
    <div className="stack">
      <PageHeader title="About these readings" sub="How each heart reading is made, and how strong the science behind it is." actions={<Button size="small" variant="ghost" onClick={() => navigate('heart')}>Back</Button>} />
      {HEART_INFO.map((e) => (
        <Card key={e.id}>
          <h2 className="h-sm">{e.title}</h2>
          <p>{e.what}</p>
          <dl className="kv">
            <dt>How it is measured</dt><dd>{e.how}</dd>
            <dt>Evidence</dt><dd>{EVIDENCE_WORDS[e.evidence]}. {e.evidenceText}</dd>
            {e.sources.length ? <><dt>Sources</dt><dd>{e.sources.join('; ')}</dd></> : null}
          </dl>
        </Card>
      ))}
    </div>
  );
}
