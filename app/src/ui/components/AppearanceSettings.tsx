/**
 * Settings, Appearance (docs/design/theming.md). Everything here is stored for the active person
 * and travels with their profile export. None of it changes a measurement.
 */
import { useState, useSyncExternalStore } from 'react';
import type { Appearance } from '../../storage';
import { useAppearance, useProfile, useServices } from '../state/app';
import { LOOKS } from '../looks';
import { DENSITY } from './Density';
import { Button, Card, Field, Segmented } from './kit';

/** People who have passed the grown-up gate in this tab (in memory only: a reload locks again). */
const unlocked = new Set<string>();
export const isUnlocked = (id: string | undefined): boolean => !id || unlocked.has(id);

/** The grown-up lock is an arithmetic gate: add two numbers. A hold-to-unlock would pass for a determined child. */
export function GrownUpGate({ userId, onPass }: { userId: string; onPass: () => void }) {
  const [[a, b]] = useState(() => {
    const r = crypto.getRandomValues(new Uint8Array(2));
    return [6 + (r[0] % 7), 6 + (r[1] % 7)] as const;
  });
  const [v, setV] = useState('');
  const [bad, setBad] = useState(false);
  return (
    <Card>
      <h2 data-info="Settings are locked for this profile. To open them, add these two numbers.">Grown-ups only</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (Number(v) === a + b) {
            unlocked.add(userId);
            onPass();
          } else {
            setBad(true);
            setV('');
          }
        }}
      >
        <Field label={`What is ${a} + ${b}?`}>
          <input type="text" inputMode="numeric" autoComplete="off" value={v} aria-invalid={bad} onChange={(e) => { setBad(false); setV(e.target.value); }} />
        </Field>
        {bad ? <p className="err" role="alert">Not quite. Try again.</p> : null}
        <button type="submit" className="btn primary">Unlock settings</button>
      </form>
    </Card>
  );
}

export function AppearanceSettings() {
  const { profile: store, controller } = useServices();
  const p = useProfile();
  const ap = useAppearance();
  const st = useSyncExternalStore(controller.subscribe, controller.getState);
  const sim = controller.simulating && st.muse.state !== 'none';
  const set = (patch: Partial<Appearance>) => p && store.setAppearance(p.userId, patch);
  if (!p) return null;
  return (
    <Card>
      <h2>Appearance</h2>
      <p className="dim small">Saved for {store.info(p.userId).name} on this device, and included when you export their profile. None of this changes what is measured.</p>

      <div role="group" aria-labelledby="look-label" className="field">
        <span className="label" id="look-label" data-info="Twelve complete looks for the whole app. Tap one and the app changes at once. Try the simulator to see each with live data.">Look</span>
        <div className="look-grid">
          {LOOKS.map((l) => (
            <button key={l.id} type="button" className="look-card theme-scope" data-look={l.id} data-theme="still-water" data-mode={l.light ? 'light' : 'dark'} aria-pressed={ap.look === l.id} onClick={() => set({ look: l.id, theme: 'still-water' })} data-testid={`look-${l.id}`}>
              <span className="lk-name">{l.name}</span>
              <span className="lk-sw" aria-hidden="true"><i style={{ background: 'var(--gold)' }} /><i style={{ background: 'var(--octave)' }} /><i style={{ background: 'var(--accent)' }} /><i style={{ background: 'var(--text)' }} /></span>
              <span className="small" style={{ color: 'var(--dim)' }}>{l.feel}</span>
              <span className="lk-btn" aria-hidden="true">Start</span>
            </button>
          ))}
        </div>
        {sim ? null : (
          <div className="row" style={{ marginTop: 8 }}>
            <Button size="small" onClick={() => { void controller.connectMuse({ simulate: true }).then(() => { location.hash = '#/home'; }).catch(() => {}); }} data-info="Streams a realistic brain and pulse through the real engine, so you can see each look with live data and no headset.">
              Preview with the simulator
            </Button>
          </div>
        )}
      </div>

      {ap.look === 'still-water' ? (
        <Field label="Light or dark" group>
          <Segmented label="Light or dark" value={ap.mode} onChange={(v) => set({ mode: v })} options={[{ value: 'system', label: 'Follow device' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
        </Field>
      ) : null}
      <Field label="Session screen" hint="Sessions are often used with eyes closed or in a dim room, so the session screen stays dark unless you choose otherwise." group>
        <Segmented label="Session screen" value={ap.session} onChange={(v) => set({ session: v })} options={[{ value: 'dark', label: 'Always dark' }, { value: 'match', label: 'Match my mode' }, { value: 'candle', label: 'Candlelight' }]} />
      </Field>
      <Field label="Dim during session" hint="Dims to near black after this long without a touch or key. The sound carries the feedback; touch the screen to bring it back." group>
        <Segmented label="Dim during session" value={ap.dim} onChange={(v) => set({ dim: v })} options={[{ value: 'off', label: 'Off' }, { value: '30', label: 'After 30 seconds' }, { value: '120', label: 'After 2 minutes' }]} />
      </Field>
      <Field label="Readouts" hint="Minimal: the picture and one line with golden ratio, octave and chance. Standard: the usual panel. Full instrument: every panel. Independent of the theme." group>
        <Segmented label="Readouts" value={ap.readouts} onChange={(v) => set({ readouts: v })} options={DENSITY.map((d) => ({ value: d.value, label: d.label }))} />
      </Field>
      <label className="check">
        <input type="checkbox" checked={ap.showNumbers} onChange={(e) => set({ showNumbers: e.target.checked })} />
        <span><strong>Show numbers</strong><div className="small dim">Off shows words such as "high, well above chance" instead of values. The words come from the measured values; the precise numbers stay one tap away in Details.</div></span>
      </label>
      <Field label="Text size" hint="On top of your device's own font size." group>
        <Segmented label="Text size" value={ap.textSize} onChange={(v) => set({ textSize: v })} options={[{ value: 'device', label: 'Device' }, { value: 'larger', label: 'Larger' }, { value: 'largest', label: 'Largest' }]} />
      </Field>
      <label className="check">
        <input type="checkbox" checked={ap.highContrast} onChange={(e) => set({ highContrast: e.target.checked })} />
        <span><strong>High contrast</strong><div className="small dim">Raises dim text and borders to at least 7 to 1.</div></span>
      </label>
      <label className="check">
        <input type="checkbox" checked={ap.reduceColour} onChange={(e) => set({ reduceColour: e.target.checked })} />
        <span><strong>Reduce colour reliance</strong><div className="small dim">Adds a shape or a word to anything that is otherwise told apart by colour alone.</div></span>
      </label>
      <Field label="Calm ladder on the session screen" hint="Reads your heart, and your brain for the sleepy rung, against your own usual: settled, revved up, or low and slow. Polyvagal names use ventral, sympathetic and dorsal." group>
        <Segmented label="Calm ladder on the session screen" value={ap.stateLadder} onChange={(v) => set({ stateLadder: v })} options={[{ value: 'plain', label: 'Plain names' }, { value: 'polyvagal', label: 'Polyvagal names' }, { value: 'off', label: 'Off' }]} />
      </Field>
      <label className="check">
        <input type="checkbox" checked={ap.technicalNames} onChange={(e) => set({ technicalNames: e.target.checked })} />
        <span><strong>Show technical names in the picture's readout</strong><div className="small dim">Adds the engine's field names under each row when you tap the picture.</div></span>
      </label>
    </Card>
  );
}
