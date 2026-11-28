/**
 * Learn: the info and tutorial section. The one screen where the science, the method and its
 * limits are spelled out (texts in ./info.ts and sleep/ui/sleep.info.ts).
 */
import { Card, PageHeader } from '../components/kit';
import { GOLDEN_RATIO_TEXT, GLOSSARY, PRIVACY } from '../copy';
import { SLEEP_INFO, SLEEP_INFO_TITLE } from '../../sleep/ui/sleep.info';
import {
  LEARN_GOLDEN_RATIO_INFO, LEARN_HEADSET_INFO, LEARN_INTRO, LEARN_MIND_INFO, LEARN_SAFETY_INFO, LEARN_SOUND_INFO, LEARN_STORE_DESCRIPTION_INFO,
  LEARN_WELLNESS_INFO, LEARN_WHAT_IT_DOES_NOT_CLAIM_INFO,
} from './info';

function Section({ title, items, open }: { title: string; items: string[]; open?: boolean }) {
  return (
    <Card>
      <details open={open}>
        <summary><strong>{title}</strong></summary>
        <div className="stack small" style={{ marginTop: 8 }}>
          {items.map((t) => <p key={t}>{t}</p>)}
        </div>
      </details>
    </Card>
  );
}

export function Learn() {
  const g = LEARN_GOLDEN_RATIO_INFO;
  return (
    <div data-testid="learn">
      <PageHeader title="Learn" sub={LEARN_INTRO} />
      <Section title="What Hurricane Brain is" items={[LEARN_STORE_DESCRIPTION_INFO, LEARN_WELLNESS_INFO, ...LEARN_WHAT_IT_DOES_NOT_CLAIM_INFO]} open />
      <Section title="Golden ratio alignment" items={[GOLDEN_RATIO_TEXT.measurement, g.research, g.winter, g.mainstream, g.stance, g.sharedReference]} />
      <Section title="Calm, neutral and active" items={LEARN_MIND_INFO} />
      <Section title="Body, breath, heart, focus and oxygen" items={LEARN_HEADSET_INFO} />
      <Section title="The sound" items={LEARN_SOUND_INFO} />
      <Section title={SLEEP_INFO_TITLE} items={SLEEP_INFO} />
      <Section title="Safety" items={LEARN_SAFETY_INFO} />
      <Section title="Privacy" items={PRIVACY} />
      <Card>
        <details>
          <summary><strong>Words used on the live screen</strong></summary>
          <dl className="small" style={{ marginTop: 8 }}>{GLOSSARY.map((t) => <div key={t.term} style={{ marginBottom: 8 }}><dt><strong>{t.term}</strong></dt><dd style={{ margin: 0 }} className="dim">{t.text}</dd></div>)}</dl>
        </details>
      </Card>
    </div>
  );
}
