/**
 * Settings for the calibration minute, the mind index and the sturdier fit check.
 * Layout only: values live in AppSettings (`calibration`, `mind`, `fitCheck`).
 */
import { CALIBRATION_LIMITS, MIND_LIMITS, SESSION_TYPES, type SessionType } from '../../mind';
import { CALIBRATION_COPY, FIT_COPY, MIND_COPY } from '../copy';
import { useProfileInfo, useServices, useSettings } from '../state/app';
import { Card, Field, Segmented } from './kit';

const TYPE_LABEL: Record<SessionType, string> = {
  free: 'Free sessions',
  program: 'Programs (they have their own baseline blocks)',
  mind: 'Mind sessions',
  focus: 'Focus sessions',
  heart: 'Heart sessions',
  body: 'Body sessions',
  breath: 'Breath sessions',
  timer: 'Timer (no feedback)',
  sleep: 'Sleep',
};

export function CalibrationMindSettings() {
  const { settings } = useServices();
  const cfg = useSettings();
  const info = useProfileInfo();
  const cal = cfg.calibration;
  const mind = cfg.mind;
  const fit = cfg.fitCheck;
  return (
    <Card>
      <h2>Calibration and mind</h2>
      <p className="dim">{MIND_COPY.what}</p>
      <h3>Calibration minute</h3>
      <p className="small dim">Sessions can start with a short stretch of letting the mind wander. It sets that session's own reference for calm and active, heart rate, movement and breathing, and is compared with your Discovery baseline.</p>
      <Field label={`Calibration length: ${cal.lengthS} s`}>
        <input type="range" min={CALIBRATION_LIMITS.lengthS[0]} max={CALIBRATION_LIMITS.lengthS[1]} step={5} value={cal.lengthS} onChange={(e) => settings.update({ calibration: { ...cal, lengthS: Number(e.target.value) } })} />
      </Field>
      <div role="group" aria-label="Calibrate before these sessions">
        {SESSION_TYPES.map((t) => (
          <label className="check" key={t}>
            <input type="checkbox" checked={cal.byType[t]} onChange={(e) => settings.update({ calibration: { ...cal, byType: { ...cal.byType, [t]: e.target.checked } } })} />
            <span>{TYPE_LABEL[t]}</span>
          </label>
        ))}
      </div>
      <Field label="Eyes during calibration" hint="Chooses which of your Discovery baselines today is compared with." group>
        <Segmented label="Eyes during calibration" value={cal.eyes} onChange={(v) => settings.update({ calibration: { ...cal, eyes: v } })} options={[{ value: 'closed', label: 'Closed' }, { value: 'open', label: 'Open' }]} />
      </Field>
      <Field label={`Say so when today differs from your usual by: ${cal.differenceSd.toFixed(1)} of your usual spreads`} hint="Lower notices smaller differences. Today's level is always the one used.">
        <input type="range" min={CALIBRATION_LIMITS.differenceSd[0]} max={CALIBRATION_LIMITS.differenceSd[1]} step={0.1} value={cal.differenceSd} onChange={(e) => settings.update({ calibration: { ...cal, differenceSd: Number(e.target.value) } })} />
      </Field>
      <p className="small dim">{CALIBRATION_COPY.frontier}</p>

      <h3>Mind index</h3>
      <label className="check">
        <input type="checkbox" checked={mind.enabled} onChange={(e) => settings.update({ mind: { ...mind, enabled: e.target.checked } })} />
        <span><strong>Measure calm, neutral and active</strong><div className="small dim">Beside the rhythm tracking, not instead of it.</div></span>
      </label>
      <Field label={`How far past your calibration counts as calm or active: ${mind.calmThresholdZ.toFixed(2)}`} hint="In units of your calibration's own spread. Higher makes calm harder to reach and active harder to trigger.">
        <input type="range" min={MIND_LIMITS.calmThresholdZ[0]} max={MIND_LIMITS.calmThresholdZ[1]} step={0.05} value={mind.calmThresholdZ} disabled={!mind.enabled} onChange={(e) => settings.update({ mind: { ...mind, calmThresholdZ: Number(e.target.value) } })} />
      </Field>
      <Field label={`Reward after this much steady calm: ${mind.rewardAfterS} s`} hint="A reward is a soft sound, if sound is on, and is counted in the results.">
        <input type="range" min={MIND_LIMITS.rewardAfterS[0]} max={MIND_LIMITS.rewardAfterS[1]} step={1} value={mind.rewardAfterS} disabled={!mind.enabled} onChange={(e) => settings.update({ mind: { ...mind, rewardAfterS: Number(e.target.value) } })} />
      </Field>
      <Field label={mind.rewardRepeatS === 0 ? 'Then: one reward per calm stretch' : `Then another every ${mind.rewardRepeatS} s while calm lasts`}>
        <input type="range" min={MIND_LIMITS.rewardRepeatS[0]} max={MIND_LIMITS.rewardRepeatS[1]} step={1} value={mind.rewardRepeatS} disabled={!mind.enabled} onChange={(e) => settings.update({ mind: { ...mind, rewardRepeatS: Number(e.target.value) } })} />
      </Field>

      <h3>Fit check</h3>
      <label className="check">
        <input type="checkbox" checked={fit.required} onChange={(e) => settings.update({ fitCheck: { ...fit, required: e.target.checked } })} />
        <span><strong>Require the fit check before sessions</strong><div className="small dim">The session starts only once the signal is good. {info.ageGroup === 'child' ? FIT_COPY.childSuggests : ''}</div></span>
      </label>
      <Field label={`Muscle tension limit for "good": ${fit.maxEmgDb} dB`} hint="The engine's muscle level above the background. Lower is stricter.">
        <input type="range" min={3} max={20} step={1} value={fit.maxEmgDb} onChange={(e) => settings.update({ fitCheck: { ...fit, maxEmgDb: Number(e.target.value) } })} />
      </Field>
      <Field label={`Tell me when a sensor loses contact for: ${fit.contactLossS} s`}>
        <input type="range" min={3} max={60} step={1} value={fit.contactLossS} onChange={(e) => settings.update({ fitCheck: { ...fit, contactLossS: Number(e.target.value) } })} />
      </Field>
      <Field label={`Low battery notice at: ${fit.lowBatteryPct}%`}>
        <input type="range" min={5} max={50} step={1} value={fit.lowBatteryPct} onChange={(e) => settings.update({ fitCheck: { ...fit, lowBatteryPct: Number(e.target.value) } })} />
      </Field>
    </Card>
  );
}
