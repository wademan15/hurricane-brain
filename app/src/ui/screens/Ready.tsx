import { TRAINING_PARAMS } from '../../training';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { roomProfileSnapshot, subscribeRoomProfile } from '../../space/scanner';
import { fmtDateTime } from '../measured';
import { Button, Card, Note, PageHeader } from '../components/kit';
import { FitCoach } from '../components/FitCoach';
import { useCascade } from './CascadeCard';
import { batteryLevel, useFitHold } from '../state/fit';
import { FIT_COPY, CALIBRATION_COPY } from '../copy';
import { usesHeadset, useStarter } from '../state/start';
import { useController, useProfileInfo, useServices, useSettings } from '../state/app';
import { getProgram } from '../../training';
import { sessionTypeOf } from '../../mind';
import { MODE_NAMES } from '../session/plan';
import { TRAIN_STATE_BY_KEY } from '../train/states';

/** Before every session: look at the fit, then start. Skipping is always possible. */
export function Ready({ navigate }: { navigate: (to: string) => void }) {
  const { pending } = useServices();
  const settings = useSettings();
  const st = useController();
  const info = useProfileInfo();
  const p = pending.get();
  const { startNow } = useStarter(navigate);
  const { slow, hold, good, pulse, lost } = useFitHold(settings.fitHoldS, settings.fitCheck.maxEmgDb, TRAINING_PARAMS.fitHoldToleranceS * (settings.fitHoldS / 10));
  const cascade = useCascade();
  const room = useSyncExternalStore(subscribeRoomProfile, roomProfileSnapshot);
  const required = settings.fitCheck.required;
  const battery = batteryLevel(st.muse.battery, settings.fitCheck.lowBatteryPct);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const autoStarted = useRef(false);
  // A training tile is one tap: once the fit holds, the session starts by itself.
  useEffect(() => {
    if (!p || p.kind !== 'train' || !good || autoStarted.current) return;
    autoStarted.current = true;
    setBusy(true);
    startNow(p).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  }, [p, good, startNow]);

  if (!p && st.session) {
    // Back from a running session lands here; there is nothing to get ready for, so go back to it.
    return (
      <div>
        <PageHeader title="A session is running" />
        <Card>
          <p className="dim">{st.session.programName} is still going.</p>
          <Button variant="primary" onClick={() => navigate('session')}>Return to the session</Button>
        </Card>
      </div>
    );
  }
  if (!p) {
    return (
      <div>
        <PageHeader title="Nothing is waiting to start" />
        <Card>
          <p className="dim">Choose a session on Home or in Programs.</p>
          <Button variant="primary" onClick={() => navigate('home')}>Go to Home</Button>
        </Card>
      </div>
    );
  }
  const name = p.kind === 'free' ? 'Free session' : p.kind === 'train' ? `${TRAIN_STATE_BY_KEY[p.req.target]?.name ?? 'Training'} training` : p.kind === 'mode' ? `${MODE_NAMES[p.req.mode]} session` : (getProgram(p.req.programId)?.name ?? 'Session');
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await startNow(p);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const noHeadset = !usesHeadset(p) || st.muse.state === 'none';
  const calibrates = settings.calibration.byType[p.kind === 'mode' ? p.req.mode : sessionTypeOf({ kind: p.kind === 'train' ? 'free' : p.kind })];
  return (
    <div>
      <PageHeader title="Get ready" sub={`${name}. Check the headband first, then start. Most sessions are eyes closed, so a good fit now means you will not need the screen.`} />
      {error ? <Note tone="bad">{error}</Note> : null}
      {noHeadset ? <Note tone="warn">No headset is connected, so there is no signal to check.</Note> : null}
      {battery && st.muse.battery !== null ? <Note tone="warn">{battery === 'critical' ? FIT_COPY.batteryCritical(st.muse.battery) : FIT_COPY.batteryLow(st.muse.battery)}</Note> : null}
      {calibrates ? <Note>{p.kind === 'train' && p.req.target === 'flow' ? 'Your first minute is your starting point. After it, your forehead is measured against that minute.' : p.kind === 'train' ? `You train from the first second. The first ${settings.calibration.lengthS} also set today's reference.` : `${CALIBRATION_COPY.title}: the session starts with ${settings.calibration.lengthS} seconds of letting your mind wander, to set today's reference.`}</Note> : null}
      {usesHeadset(p) ? (
        <p className="room-line" data-testid="room-line">
          {room.profile && room.active
            ? <>Leaving out electrical lines found in your room on {fmtDateTime(room.profile.capturedAt)}. <a href="#/space">Change</a></>
            : <>Optional, with the headset off: <a href="#/space">check the room</a> for electrical lines, 15 seconds.</>}
        </p>
      ) : null}
      <FitCoach slow={slow} hold={hold} requiredS={settings.fitHoldS} good={good} lost={lost} smallHead={info.ageGroup === 'child' || info.ageGroup === 'teen'} maxEmgDb={settings.fitCheck.maxEmgDb} pulse={pulse} noise={cascade?.emg ?? []} required={required && !noHeadset} />
      <div className="ready-bar">
        <Button variant="primary" size="big" disabled={!good || busy} onClick={() => void go()}>Start session</Button>
        {required && !noHeadset ? null : <Button disabled={busy} onClick={() => void go()}>Skip check</Button>}
        <Button variant="ghost" onClick={() => { pending.replace(null); navigate('home'); }}>Back</Button>
      </div>
    </div>
  );
}
