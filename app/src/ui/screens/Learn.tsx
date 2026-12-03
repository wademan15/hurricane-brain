/**
 * Learn: the tutorial and the science, in one calm place. Everything the immersive surfaces
 * leave unsaid lives here: how to use the app, evidence grades and sources for every program
 * and technique, the frontier ideas, safety and wellbeing, privacy and the precise terms.
 *
 * Routes: #/learn, #/learn/<topic>, #/learn/programs/<programId>, #/learn/techniques/<id>.
 */
import { useEffect, type ReactNode } from 'react';
import { NOT_OFFERED, PROGRAMS, STRATEGIES, type Evidence } from '../../training';
import {
  BREATH_GUIDE_NOTE, FRONTAL_BALANCE_NOTE, LOCKING_NOTE, EVIDENCE_GRADES_INTRO, EVIDENCE_GRADE_TEXT, EXPERIMENTAL_NOTE, EXTRA_TOPICS,
  GOLDEN_RATIO_SCIENCE, NO_ENTRAINMENT, SIGNATURES_SCIENCE, STORE_DESCRIPTION, WELLBEING_POINTS, WELLNESS,
} from '../../learn/content';
import {
  FIT_STEPS, GENERAL_SAFETY, GLOSSARY, GOLDEN_RATIO_TEXT, HEADPHONES, PHOTOSENSITIVITY, PRIVACY, SMALL_HEAD_TIPS, techniqueCautions,
} from '../copy';
import { Badge, Note, PageHeader } from '../components/kit';
import { APP_VERSION } from '../session/controller';

const TOPICS: { id: string; title: string; blurb: string }[] = [
  { id: 'start', title: 'Getting started', blurb: 'Fitting the band, sound, and how a session flows.' },
  { id: 'golden', title: 'Golden ratio and octave', blurb: 'What the alignment measures, and the ideas behind it.' },
  { id: 'programs', title: 'The science of each program', blurb: 'Evidence grades and sources, program by program.' },
  { id: 'techniques', title: 'The science of each technique', blurb: 'Evidence grades and sources for every way in.' },
  { id: 'more', title: 'Signatures, guides and limits', blurb: 'What the sensors can and cannot read.' },
  { id: 'safety', title: 'Safety and wellbeing', blurb: 'Who should check first, and how to stop gently.' },
  { id: 'privacy', title: 'Privacy', blurb: 'Where your data lives.' },
  { id: 'words', title: 'Words used on the live screen', blurb: 'The precise terms behind the plain ones.' },
  { id: 'about', title: 'About', blurb: 'Version and description.' },
];

function Topic({ id, open, title, children }: { id: string; open: boolean; title: string; children: ReactNode }) {
  return (
    <details className="card learn-topic" id={`learn-${id}`} open={open}>
      <summary><h2 style={{ display: 'inline', margin: 0 }}>{title}</h2></summary>
      <div className="stack" style={{ marginTop: 12 }}>{children}</div>
    </details>
  );
}

function EvidenceBlock({ id, name, evidence, experimental }: { id: string; name: string; evidence: Evidence; experimental?: boolean }) {
  return (
    <section id={id} className="learn-evidence" style={{ marginBottom: 16 }}>
      <div className="row split">
        <h3 style={{ margin: 0 }}>{name}</h3>
        <Badge title={EVIDENCE_GRADE_TEXT[evidence.grade]}>Grade {evidence.grade}</Badge>
      </div>
      <p className="small"><strong>{EVIDENCE_GRADE_TEXT[evidence.grade]}.</strong> {evidence.summary}</p>
      {evidence.sources.length ? <p className="small dim">Sources named in the research brief: {evidence.sources.join('; ')}.</p> : null}
      {experimental ? <p className="small dim">{EXPERIMENTAL_NOTE}</p> : null}
    </section>
  );
}

export function Learn({ path }: { path: string[] }) {
  const topic = path[1] ?? '';
  const item = path[2] ?? '';
  useEffect(() => {
    const el = document.getElementById(item ? `learn-${topic}-${item}` : topic ? `learn-${topic}` : '');
    el?.scrollIntoView?.({ block: 'start' });
  }, [topic, item]);

  return (
    <div>
      <PageHeader title="Learn" sub="How to use the app, and the science behind every part of it." />
      <nav aria-label="Learn topics" className="tag-row" style={{ marginBottom: 16 }}>
        {TOPICS.map((t) => <a key={t.id} className="btn small" href={`#/learn/${t.id}`}>{t.title}</a>)}
        {EXTRA_TOPICS.map((t) => <a key={t.id} className="btn small" href={`#/learn/${t.id}`}>{t.title}</a>)}
      </nav>

      <Topic id="start" open={topic === 'start' || topic === ''} title="Getting started">
        <h3>Fitting the band</h3>
        <ol>{FIT_STEPS.map((s) => <li key={s.title} style={{ marginBottom: 8 }}><strong>{s.title}.</strong> {s.text}</li>)}</ol>
        <h3>Smaller heads</h3>
        <ul>{SMALL_HEAD_TIPS.map((t) => <li key={t}>{t}</li>)}</ul>
        <h3>Sound</h3>
        <ul>{HEADPHONES.map((t) => <li key={t}>{t}</li>)}</ul>
        <h3>The screen</h3>
        <ul>{PHOTOSENSITIVITY.map((t) => <li key={t}>{t}</li>)}</ul>
        <h3>How a session flows</h3>
        <p>Choose a program, check the fit, and settle in. Most sessions are eyes closed: the sound carries your state as a slow change in a continuous tone, and the picture moves only when a measured value moves. When a rhythm pattern holds, the sound blooms; when it eases, the sound eases with it. Afterwards, History keeps every session for you to replay and export.</p>
      </Topic>

      <Topic id="golden" open={topic === 'golden'} title="Golden ratio and octave">
        <p>{GOLDEN_RATIO_TEXT.measurement}</p>
        <p>{GOLDEN_RATIO_SCIENCE.research}</p>
        <h3>Two readings</h3>
        <p>{GOLDEN_RATIO_SCIENCE.winter}</p>
        <p>{GOLDEN_RATIO_SCIENCE.mainstream}</p>
        <Note>{GOLDEN_RATIO_SCIENCE.stance}</Note>
        <p className="small dim">{GOLDEN_RATIO_SCIENCE.history}</p>
      </Topic>

      <Topic id="programs" open={topic === 'programs'} title="The science of each program">
        <p>{EVIDENCE_GRADES_INTRO}</p>
        {PROGRAMS.map((p) => <EvidenceBlock key={p.id} id={`learn-programs-${p.id}`} name={p.name} evidence={p.evidence} experimental={p.experimental} />)}
        <h3>Not offered, and why</h3>
        <ul>{NOT_OFFERED.map((n) => <li key={n.target} style={{ marginBottom: 8 }}><strong>{n.target.replace(/_/g, ' ')}</strong>: {n.reason}</li>)}</ul>
      </Topic>

      <Topic id="techniques" open={topic === 'techniques'} title="The science of each technique">
        <p>{EVIDENCE_GRADES_INTRO}</p>
        {STRATEGIES.map((s) => <EvidenceBlock key={s.id} id={`learn-techniques-${s.id}`} name={s.name} evidence={s.evidence} />)}
      </Topic>

      <Topic id="more" open={topic === 'more'} title="Signatures, guides and limits">
        <h3>Signatures</h3>
        <p>{SIGNATURES_SCIENCE}</p>
        <h3>The breath guide</h3>
        <p>{BREATH_GUIDE_NOTE}</p>
        <h3>Left-right balance and locking</h3>
        <p>{LOCKING_NOTE}</p>
        <p>{FRONTAL_BALANCE_NOTE}</p>
      </Topic>

      {EXTRA_TOPICS.map((t) => (
        <Topic key={t.id} id={t.id} open={topic === t.id} title={t.title}>
          {t.paragraphs.map((p) => <p key={p}>{p}</p>)}
          {t.sources?.length ? <p className="small dim">Sources: {t.sources.join('; ')}.</p> : null}
        </Topic>
      ))}

      <Topic id="safety" open={topic === 'safety'} title="Safety and wellbeing">
        <Note>{WELLNESS}</Note>
        <ul>{WELLBEING_POINTS.map((t) => <li key={t} style={{ marginBottom: 8 }}>{t}</li>)}</ul>
        <h3>Stopping and staying safe</h3>
        <ul>{GENERAL_SAFETY.map((t) => <li key={t} style={{ marginBottom: 8 }}>{t}</li>)}</ul>
        <h3>Technique cautions</h3>
        <ul>{techniqueCautions().map((t) => <li key={t}>{t}</li>)}</ul>
        <p className="small dim">{NO_ENTRAINMENT}</p>
      </Topic>

      <Topic id="privacy" open={topic === 'privacy'} title="Privacy">
        <ul>{PRIVACY.map((t) => <li key={t}>{t}</li>)}</ul>
      </Topic>

      <Topic id="words" open={topic === 'words'} title="Words used on the live screen">
        <dl>{GLOSSARY.map((g) => <div key={g.term} style={{ marginBottom: 8 }}><dt><strong>{g.term}</strong></dt><dd style={{ margin: 0 }} className="dim">{g.text}</dd></div>)}</dl>
      </Topic>

      <Topic id="about" open={topic === 'about'} title="About">
        <p>Cohereah {APP_VERSION}. {STORE_DESCRIPTION}</p>
        <p className="dim">Sound credits: instruments from the Versilian Community Sample Library and VSCO 2 Community Edition (CC0). Rain by alex36917, storm by Digifish music and ocean waves by Luftrum, edited by Porrumentzio, from Freesound (CC BY). Other nature recordings are public domain or free to use.</p>
      </Topic>
    </div>
  );
}
