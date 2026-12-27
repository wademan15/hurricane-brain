import { fmtDuration } from '../measured';
/**
 * Progress: your alpha across sessions, today's readiness, weekly goal, streak, trends over weeks, vagal brake and heartbeat
 * sense history, coherence, personal experiments, the weekly check-in, courses and milestones.
 * Everything shown is computed from stored measurements; nothing is estimated or invented.
 */
import { Fragment } from 'react';
import { TRAIN_STATES } from '../train/states';
import type { SessionResults } from '../../results';
import { useMemo, useState } from 'react';
import {
  ADULT_CHECKIN, CHILD_CHECKIN, COURSES, SUGGESTED_TAGS, brakeSeries, checkInDue, coherenceSeries, courseProgress, dayOf, daysBetween, getCourse,
  interoSeries, milestones, runExperiment, streaks, trendDirection, vagalTrend, weekProgress, wellbeing, type SessionLite,
} from '../../progress';
import { dedupeByDay, readiness } from '../../heart-training';
import { progressSettings, type StoredSession } from '../../storage';
import { shownAge, type BrainAgeEntry } from '../../brain-age';
import { AlphaTrendCard } from '../components/AlphaTrendCard';
import { AgeReading, BrainAgeTrend } from './BrainAge';
import { Badge, Button, Card, FoldCard, Note, PageHeader, Segmented } from '../components/kit';
import { Bar, DotSeries, ReadinessRing, VagalTrendChart } from '../components/HeartCharts';
import { useAsync, useProfile, useProfileInfo, useProgress, useServices, useSettings } from '../state/app';
import { isChild } from '../session/child';

export function toLite(s: StoredSession): SessionLite {
  return { day: dayOf(s.startedAt), minutes: s.tEnd !== null ? Math.max(0, (s.tEnd - s.tStart) / 60) : 0, completed: s.completed, programId: s.programId };
}

function ReadinessCard({ navigate }: { navigate: (to: string) => void }) {
  const p = useProgress();
  const { progress } = useServices();
  const today = dayOf(new Date());
  if (!p) return null;
  const rs = dedupeByDay(p.readings);
  const todays = rs.find((r) => r.day === today) ?? null;
  const res = todays ? readiness(rs, todays) : null;
  const tags = p.tags[today] ?? [];
  return (
    <Card>
      <div className="row split">
        <h2 className="h-sm">Morning readiness</h2>
        
      </div>
      {!todays ? (
        <div className="stack">
          <p className="dim">Two quiet minutes with the headset, ideally soon after waking, compared with your own normal.</p>
          <Button variant="primary" onClick={() => navigate('programs/readiness_check')}>Take this morning's reading</Button>
        </div>
      ) : res && res.status === 'ok' ? (
        <div className="row" style={{ alignItems: 'center', gap: 16 }}>
          <ReadinessRing score={res.score!} zone={res.zone!} />
          <div className="stack" style={{ gap: 4 }}>
            <p>{res.text}</p>
            <p className="small dim">Vagal tone (ln RMSSD) {todays.lnRmssd.toFixed(2)}; your normal {res.normalRange![0].toFixed(2)} to {res.normalRange![1].toFixed(2)}. Resting heart rate {todays.restingHr ? `${todays.restingHr.toFixed(0)} bpm` : 'not measured'}.</p>
          </div>
        </div>
      ) : (
        <p>{res?.text}</p>
      )}
      <div className="stack" style={{ marginTop: 8 }}>
        <span className="small dim">Tag today (used by your personal experiments):</span>
        <div className="tag-row" role="group" aria-label="Tags for today">
          {SUGGESTED_TAGS.map((t) => (
            <button key={t} type="button" className="tag-btn" aria-pressed={tags.includes(t)} onClick={() => void progress.setTags(today, tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t])}>
              {tags.includes(t) ? `✓ ${t}` : t}
            </button>
          ))}
        </div>
      </div>
    </Card>
  );
}

export { ReadinessCard };

function CheckInCard({ child }: { child: boolean }) {
  const p = useProgress();
  const { progress } = useServices();
  const items = child ? CHILD_CHECKIN : ADULT_CHECKIN;
  const [ans, setAns] = useState<Record<string, number>>({});
  const today = dayOf(new Date());
  if (!p) return null;
  const mine = p.checkIns.filter((c) => c.kind === (child ? 'child' : 'adult'));
  const due = checkInDue(mine, today, daysBetween);
  const last = [...mine].sort((a, b) => a.day.localeCompare(b.day)).pop();
  return (
    <Card>
      <h2 className="h-sm" data-info="Five quick questions, once a week.">Weekly check-in</h2>
      {!due && last ? <p>Done this week. Wellbeing {wellbeing(last)?.toFixed(0) ?? '-'} of 100. Next one from {last.day} plus 7 days.</p> : (
        <div className="stack">
          {items.map((it) => (
            <div key={it.id}>
              <div style={{ marginBottom: 4 }}>{it.text}</div>
              <div className="ratebtns ratebtns-light">
                {[0, 1, 2, 3, 4].map((n) => (
                  <button key={n} type="button" aria-pressed={ans[it.id] === n} aria-label={`${it.text} ${n} of 4`} onClick={() => setAns({ ...ans, [it.id]: n })}>{n}</button>
                ))}
              </div>
              <div className="row split small dim"><span>0 {it.lo}</span><span>4 {it.hi}</span></div>
            </div>
          ))}
          <Button variant="primary" disabled={!Object.keys(ans).length} onClick={() => void progress.addCheckIn({ day: today, at: new Date().toISOString(), answers: ans, kind: child ? 'child' : 'adult' })}>Save check-in</Button>
        </div>
      )}
      {mine.length > 1 ? <DotSeries label="Wellbeing over weeks" points={mine.map((c) => ({ day: c.day, value: wellbeing(c) ?? 0 }))} fmt={(v) => v.toFixed(0)} lo={0} hi={100} /> : null}
    </Card>
  );
}

/** Time held in each trained state, summed over every training session (measured hold time only). */
function StatesCard({ results, navigate }: { results: SessionResults[]; navigate: (to: string) => void }) {
  const by = new Map<string, { held: number; best: number; n: number }>();
  for (const r of results) {
    const t = r.target;
    if (!t) continue;
    const x = by.get(t.state) ?? { held: 0, best: 0, n: 0 };
    x.held += t.heldS;
    x.best = Math.max(x.best, t.longestS);
    x.n += 1;
    by.set(t.state, x);
  }
  return (
    <Card>
      <h2 className="h-sm" data-info="For each state you have trained: total time held, and your longest unbroken hold. Only measured hold time counts.">Your states</h2>
      {by.size === 0 ? (
        <div className="row split"><p className="dim">Train a state and your time in it builds up here.</p><Button size="small" variant="primary" onClick={() => navigate('train')}>Train</Button></div>
      ) : (
        <dl className="kv">
          {TRAIN_STATES.filter((s) => by.has(s.key)).map((s) => {
            const x = by.get(s.key)!;
            return <Fragment key={s.key}><dt>{s.name}</dt><dd>{fmtDuration(x.held)} held over {x.n} session{x.n === 1 ? '' : 's'} · best {fmtDuration(x.best)}</dd></Fragment>;
          })}
        </dl>
      )}
    </Card>
  );
}

function BrainAgeCard({ entries, navigate }: { entries: BrainAgeEntry[]; navigate: (to: string) => void }) {
  const r = shownAge(entries);
  return (
    <Card>
      <h2 className="h-sm" data-info="An age read from three minutes of quiet, eyes-closed brainwaves, with the range it stands for.">Brain age</h2>
      {r ? <><AgeReading r={r} of={r.of} /><BrainAgeTrend entries={entries} /></> : <p className="dim">Three quiet minutes with your eyes closed, read as an age.</p>}
      <Button onClick={() => navigate('brain-age')}>{r ? 'Read again' : 'Read my brain age'}</Button>
    </Card>
  );
}

export function Progress({ navigate }: { navigate: (to: string) => void }) {
  const { storage, settings: settingsStore } = useServices();
  const settings = useSettings();
  const profile = useProfile();
  const info = useProfileInfo();
  const p = useProgress();
  const ps = progressSettings(settings);
  const child = isChild(info.ageGroup);
  const sessions = useAsync(() => storage.listSessions(profile?.userId), [profile?.userId, p]);
  const results = useAsync(() => storage.listResults(profile?.userId), [profile?.userId, p]);
  const recordings = useAsync(() => storage.listRecordings(), [p]);
  const today = dayOf(new Date());
  const lite = useMemo(() => (sessions.data ?? []).map(toLite), [sessions.data]);
  const [expTag, setExpTag] = useState<string>('caffeine');
  const [lag, setLag] = useState<'day_before' | 'same_day'>('day_before');
  const setPs = (patch: Partial<typeof ps>) => settingsStore.update({ progress: { ...ps, ...patch } });

  if (!p) return <div><PageHeader title="Progress" /><Card><p className="dim">Loading.</p></Card></div>;
  const week = weekProgress(lite, today, ps);
  const st = streaks(lite.filter((s) => s.completed).map((s) => s.day), today, ps.streakGraceDays);
  const trend = vagalTrend(p.readings);
  const dir = trendDirection(trend, today);
  const brake = brakeSeries(p);
  const intero = interoSeries(p);
  const coh = coherenceSeries(p);
  const usedTags = Array.from(new Set([...Object.values(p.tags).flat(), ...SUGGESTED_TAGS]));
  const exp = runExperiment(p.readings, p.tags, expTag, lag, 1);
  const course = getCourse(ps.courseId);
  const cp = course && ps.courseStart ? courseProgress(course, ps.courseStart, today, lite) : null;
  const ms = milestones(lite, p, today, ps.streakGraceDays);

  return (
    <div className="stack">
      <PageHeader title="Progress" sub="Your journey, day by day." />
      {sessions.data && results.data && recordings.data ? <AlphaTrendCard sessions={sessions.data} results={results.data} recordings={recordings.data} navigate={navigate} /> : null}
      <StatesCard results={results.data ?? []} navigate={navigate} />
      {!child ? <ReadinessCard navigate={navigate} /> : null}
      <BrainAgeCard entries={p.brainAge} navigate={navigate} />

      <Card>
        <h2 className="h-sm">This week</h2>
        <div className="stack" style={{ gap: 6 }}>
          <span>{week.minutes.toFixed(0)} of {week.minutesGoal} minutes</span>
          <Bar share={week.minutesShare} label="Weekly minutes goal" />
          <span>{week.sessions} of {week.sessionsGoal} sessions</span>
          <Bar share={week.sessionsShare} label="Weekly sessions goal" />
          {week.met ? <Note tone="ok">Weekly goal met.</Note> : null}
          {ps.showStreaks ? <p>Streak: {st.current} day{st.current === 1 ? '' : 's'} (longest {st.longest}). {ps.streakGraceDays ? `${ps.streakGraceDays} rest day a week never breaks it.` : ''}</p> : null}
        </div>
      </Card>

      <FoldCard title="Heart over time" sub="Vagal tone, vagal brake, heartbeat sense, coherence and your experiments">
        <div className="stack">
      {!child ? (
        <Card>
          <div className="row split">
            <h2 className="h-sm">Vagal tone over time</h2>
            {dir !== 'unknown' ? <Badge tone={dir === 'up' ? 'ok' : dir === 'down' ? 'warn' : 'default'}>{dir === 'up' ? 'Rising' : dir === 'down' ? 'Falling' : 'Steady'}</Badge> : null}
          </div>
          <VagalTrendChart points={trend} label="Morning vagal tone, ln RMSSD" />
        </Card>
      ) : null}

      <Card>
        <h2 className="h-sm" data-info="How much the breathing wave in your heart rhythm eases under a short challenge (withdrawal), and how far it comes back.">Vagal brake</h2>
        {p.brake.length ? <p>{p.brake[p.brake.length - 1].result.text}</p> : null}
        <DotSeries label="Vagal brake withdrawal, ln units" points={brake.withdrawal} />
        <Button onClick={() => navigate('programs/vagal_brake_test')}>Run the vagal brake test</Button>
      </Card>

      <Card>
        <h2 className="h-sm">Heartbeat sense</h2>
        {p.intero.length ? <p>{p.intero[p.intero.length - 1].result.text}</p> : <p className="dim">Count your heartbeats and see how close you get.</p>}
        <DotSeries label="Heartbeat sense accuracy" points={intero} fmt={(v) => `${Math.round(v * 100)}%`} lo={0} hi={1} />
        <Button onClick={() => navigate('programs/interoception_check')}>Practise heartbeat sense</Button>
      </Card>

      <Card>
        <h2 className="h-sm">Heart coherence</h2>
        <DotSeries label="Mean coherence score per session" points={coh} />
        <div className="row">
          <Button onClick={() => navigate('programs/coherence_training')}>Coherence practice</Button>
          <Button variant="ghost" onClick={() => navigate('heart')}>Heart lab</Button>
        </div>
      </Card>

      {!child ? (
        <Card>
          <div className="row split">
            <h2 className="h-sm">Personal experiment</h2>
            
          </div>
          <p className="small dim">Does a tag go with a different morning reading for you? Tag your days above; the answer appears once both groups have five mornings.</p>
          <div className="row">
            <label className="row">Tag <select value={expTag} onChange={(e) => setExpTag(e.target.value)}>{usedTags.map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
            <Segmented label="When" value={lag} onChange={setLag} options={[{ value: 'day_before', label: 'Day before' }, { value: 'same_day', label: 'Same day' }]} />
          </div>
          <p>{exp.text}</p>
          {exp.ci ? <p className="small dim">Difference {exp.diff!.toFixed(3)} ln units (90% interval {exp.ci[0].toFixed(3)} to {exp.ci[1].toFixed(3)}), {exp.nTagged} tagged and {exp.nOther} other mornings, permutation p = {exp.p!.toFixed(3)}.</p> : null}
        </Card>
      ) : null}

        </div>
      </FoldCard>

      {ps.weeklyCheckIn ? <CheckInCard child={child} /> : null}

      <Card>
        <h2 className="h-sm">Courses</h2>
        {cp ? (
          <div className="stack">
            <strong>{cp.course.name}</strong>
            {cp.finished ? <Note tone="ok">Course finished. Compare your first and last weeks above.</Note> : (
              <>
                <span>Week {cp.weekIndex + 1} of {cp.course.weeks.length}: {cp.week!.title}</span>
                <span className="dim">{cp.week!.goal}</span>
                <ul>{cp.done.map((d) => <li key={d.programId}><a href={`#/programs/${d.programId}`}>{d.programId.replace(/_/g, ' ')}</a>: {d.done} of {d.times}</li>)}</ul>
                {cp.week!.daily ? <span className="small">Morning readings this week: {cp.dailyDone} of 7</span> : null}
              </>
            )}
            <Bar share={cp.overall} label="Course progress" />
            <Button variant="ghost" onClick={() => setPs({ courseId: null, courseStart: null })}>Leave the course</Button>
          </div>
        ) : (
          <div className="stack">
            {COURSES.filter((c) => c.audience === 'all' || (child ? c.audience === 'child' : c.audience === 'adult')).map((c) => (
              <div key={c.id} className="stack" style={{ gap: 4 }}>
                <div className="row split"><strong>{c.name}</strong><Badge>{c.weeks.length} weeks</Badge></div>
                <span className="dim small">{c.summary}</span>
                <Button size="small" onClick={() => setPs({ courseId: c.id, courseStart: today })}>Start this course</Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      {ps.showMilestones ? (
        <Card>
          <h2 className="h-sm">Milestones</h2>
          <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
            {ms.map((m) => (
              <li key={m.id} style={{ opacity: m.earned ? 1 : 0.55 }}>
                <strong>{m.earned ? '✓ ' : ''}{m.title}</strong> <span className="dim small">{m.text}{m.day ? ` (${m.day})` : ''}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
