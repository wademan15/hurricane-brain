/** Settings for heart training and progress. Every choice has a default; nothing is asked up front. */
import { heartTrainingSettings, progressSettings } from '../../storage';
import { Card, Field, Segmented } from './kit';
import { useServices, useSettings } from '../state/app';

export function HeartSettings() {
  const { settings } = useServices();
  const cfg = useSettings();
  const ht = heartTrainingSettings(cfg);
  const ps = progressSettings(cfg);
  const setH = (patch: Partial<typeof ht>) => settings.update({ heartTraining: { ...ht, ...patch } });
  const setP = (patch: Partial<typeof ps>) => settings.update({ progress: { ...ps, ...patch } });
  return (
    <Card>
      <h2>Heart and progress</h2>
      <div className="stack">
        <Field label="Coherence challenge level" hint="How strong the smooth heart wave must be for the sound to warm.">
          <Segmented label="Coherence challenge level" value={ht.coherenceLevel} onChange={(v) => setH({ coherenceLevel: v })} options={[1, 2, 3, 4].map((n) => ({ value: n as 1 | 2 | 3 | 4, label: String(n) }))} />
        </Field>
        <label className="check"><input type="checkbox" checked={ht.autoCoherenceLevel} onChange={(e) => setH({ autoCoherenceLevel: e.target.checked })} /> <span>Suggest the next level when I hold one easily</span></label>
        <label className="check"><input type="checkbox" checked={ht.allowBreathHolds} onChange={(e) => setH({ allowBreathHolds: e.target.checked })} /> <span>Allow breath patterns with holds (box, 4-7-8). Stop if you feel light-headed.</span></label>
        <label className="check"><input type="checkbox" checked={ht.readinessCard} onChange={(e) => setH({ readinessCard: e.target.checked })} /> <span>Show morning readiness on Home</span></label>
        <label className="check"><input type="checkbox" checked={ht.showFrontier} onChange={(e) => setH({ showFrontier: e.target.checked })} /> <span>Show the brain-heart readings in the Heart lab</span></label>
        <Field label="Weekly goal, minutes">
          <input type="number" min={0} max={1000} step={5} value={ps.weeklyMinutes} onChange={(e) => setP({ weeklyMinutes: Math.max(0, Number(e.target.value) || 0) })} />
        </Field>
        <Field label="Weekly goal, sessions">
          <input type="number" min={0} max={50} step={1} value={ps.weeklySessions} onChange={(e) => setP({ weeklySessions: Math.max(0, Math.round(Number(e.target.value) || 0)) })} />
        </Field>
        <label className="check"><input type="checkbox" checked={ps.showStreaks} onChange={(e) => setP({ showStreaks: e.target.checked })} /> <span>Show streaks</span></label>
        <Field label="Rest days a week that keep a streak">
          <Segmented label="Rest days a week" value={ps.streakGraceDays} onChange={(v) => setP({ streakGraceDays: v })} options={[0, 1, 2].map((n) => ({ value: n, label: String(n) }))} />
        </Field>
        <label className="check"><input type="checkbox" checked={ps.showMilestones} onChange={(e) => setP({ showMilestones: e.target.checked })} /> <span>Show milestones</span></label>
        <label className="check"><input type="checkbox" checked={ps.weeklyCheckIn} onChange={(e) => setP({ weeklyCheckIn: e.target.checked })} /> <span>Weekly check-in</span></label>
      </div>
    </Card>
  );
}
