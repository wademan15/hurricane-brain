/**
 * The live screen's calibration minute and mind index, and the in-session contact and battery
 * notices. Pure layout over `MindView` (app/src/mind) and values from state/fit.ts.
 */
import type { MindView } from '../../mind';
import { CAL_MEASURE_WORDS, CALIBRATION_COPY, FIT_COPY, MIND_COPY, MIND_ZONE_WORDS } from '../copy';
import { reasonPlain } from '../measured';
import { Note } from './kit';

/** Plain sentences about the calibration result, for the live screen and the results. */
export function calibrationLines(m: Pick<MindView, 'result'>): string[] {
  const r = m.result;
  if (!r) return [];
  const out: string[] = [];
  if (r.status === 'off') out.push(CALIBRATION_COPY.off);
  else if (r.baselineSource === 'today') out.push(CALIBRATION_COPY.doneToday);
  else if (r.baselineSource === 'profile') out.push(CALIBRATION_COPY.doneProfile);
  else out.push(CALIBRATION_COPY.doneNone);
  const diffs = r.comparisons.filter((c) => c.differs && c.direction);
  for (const c of diffs) out.push(CALIBRATION_COPY.differs(CAL_MEASURE_WORDS[c.measure] ?? c.measure, c.direction as 'higher' | 'lower'));
  if (r.status !== 'off' && !diffs.length && r.comparisons.some((c) => c.diffSd !== null)) out.push(CALIBRATION_COPY.same);
  return out;
}

export function MindStatus({ mind, showNumbers }: { mind: MindView; showNumbers: boolean }) {
  if (mind.phase === 'calibrating') {
    const c = mind.calibration;
    const pct = c.plannedS ? Math.min(1, c.elapsedS / c.plannedS) : 0;
    return (
      <div className="tuning-line" role="status" data-testid="calibrating" data-info={`${CALIBRATION_COPY.title}: ${CALIBRATION_COPY.running(c.leftS)}${c.extended ? ` ${CALIBRATION_COPY.extended}` : ''}`}>
        <span className="sr-only">{CALIBRATION_COPY.title}</span>
        <span aria-hidden="true">Tuning</span>
        <div className="tuning" role="progressbar" aria-label="Calibration" aria-valuemin={0} aria-valuemax={c.plannedS} aria-valuenow={Math.min(c.elapsedS, c.plannedS)}>
          <i style={{ width: `${pct * 100}%` }} />
        </div>
      </div>
    );
  }
  const zone = mind.zone;
  return (
    <div className="mind-status" data-testid="mind-status" data-zone={zone ?? 'none'}>
      <div className="row split">
        <strong>{MIND_COPY.heading}: {zone ? MIND_ZONE_WORDS[zone] : MIND_COPY.notMeasured}</strong>
        <span className="small">
          {mind.recoveries} {mind.recoveries === 1 ? 'recovery' : 'recoveries'} · {mind.rewards} {mind.rewards === 1 ? 'reward' : 'rewards'}
        </span>
      </div>
      {!zone ? <div className="small live-sub">{reasonPlain(mind.index.why)}</div> : null}
      {showNumbers && mind.index.v !== null ? (
        <div className="small live-sub">
          index {mind.index.v.toFixed(2)} · calm for {mind.calmForS} s · calm {mind.zoneS.calm} s, neutral {mind.zoneS.neutral} s, active {mind.zoneS.active} s
        </div>
      ) : null}
    </div>
  );
}

/** Notices that may appear during a session: lost contact and low battery. Gentle text, never a sound. */
export function SessionNotices({ lost, battery, batteryPct }: { lost: string[]; battery: 'low' | 'critical' | null; batteryPct: number | null }) {
  return (
    <>
      {lost.length ? <Note tone="warn">{FIT_COPY.contactLost(lost)}</Note> : null}
      {battery === 'critical' && batteryPct !== null ? <Note tone="warn">{FIT_COPY.batteryCritical(batteryPct)}</Note> : null}
    </>
  );
}
