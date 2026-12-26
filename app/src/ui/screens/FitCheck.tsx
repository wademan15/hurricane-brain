import { TRAINING_PARAMS } from '../../training';
import { Card, PageHeader } from '../components/kit';
import { ConnectHere } from '../components/ConnectHere';
import { FitCoach } from '../components/FitCoach';
import { useCascade } from './CascadeCard';
import { FIT_STEPS } from '../copy';
import { useFitHold } from '../state/fit';
import { useController, useProfileInfo, useSettings } from '../state/app';

export function FitCheck() {
  const st = useController();
  const settings = useSettings();
  const info = useProfileInfo();
  const { slow, hold, good, pulse, lost } = useFitHold(settings.fitHoldS, settings.fitCheck.maxEmgDb, TRAINING_PARAMS.fitHoldToleranceS * (settings.fitHoldS / 10));
  const cascade = useCascade();
  const live = st.link !== null;
  return (
    <div>
      <PageHeader title="Fit and signal check" sub="Contact quality for each sensor, from the engine's own measurement." />
      {!live ? <ConnectHere>Put the headband on and connect it here. Each sensor lights when it touches skin.</ConnectHere> : null}
      <FitCoach slow={slow} hold={hold} requiredS={settings.fitHoldS} good={good} lost={lost} smallHead={info.ageGroup === 'child' || info.ageGroup === 'teen'} maxEmgDb={settings.fitCheck.maxEmgDb} pulse={pulse} noise={cascade?.emg ?? []} />
      <Card>
        <h2>Fitting the headband</h2>
        <ol className="steps">
          {FIT_STEPS.map((s) => (
            <li key={s.title}>
              <strong>{s.title}</strong>
              <div className="dim">{s.text}</div>
            </li>
          ))}
        </ol>
        <p className="small dim">Most sessions are eyes closed, so get the fit right first and then you will not need to look at the screen.</p>
      </Card>
    </div>
  );
}
