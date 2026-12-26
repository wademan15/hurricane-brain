/** The simulator's scene picker: shown only while the simulator is the headset. Drawn in the look's own controls. */
import { useSyncExternalStore } from 'react';
import { SIM_SCENES, type SimScene } from '../../device/sim/simMuse';
import { useServices } from '../state/app';

const SHORT: Record<SimScene, string> = { realistic: 'Real', alpha: 'Alpha', golden: 'Golden', harmony: 'Harmony', octave: 'Octave', delta: 'Delta', gamma: 'Gamma', tour: 'Tour' };

export function SimScenePicker({ compact = false }: { compact?: boolean }) {
  const { controller } = useServices();
  const st = useSyncExternalStore(controller.subscribe, controller.getState);
  const scene = controller.simScene;
  const model = controller.simModel;
  if (scene === null) return null;
  return (
    <div className={`sim-scene${compact ? ' compact' : ''}`} role="radiogroup" aria-label="Simulator scene" data-info="The simulator plays a made-up brain through the real engine. Realistic is an ordinary resting person; Alpha is one rhythm alone; Golden and Octave plant partners at that ratio, Harmony plants both; Delta and Gamma plant one slow or fast rhythm; Tour passes through every state over five minutes.">
      {compact ? null : <span className="sim-label">Simulator</span>}
      {SIM_SCENES.map((s) => (
        <button key={s.id} type="button" role="radio" aria-checked={scene === s.id} title={s.label} onClick={() => controller.setSimScene(s.id)}>
          {compact ? SHORT[s.id] : s.label}
        </button>
      ))}
      {!compact && !st.session ? (
        <button
          type="button"
          aria-pressed={model === 'athena'}
          title="Toggle 16-channel Muse S Athena fNIRS optical simulation"
          onClick={() => void controller.setSimModel(model === 'athena' ? 'classic' : 'athena')}
          data-testid="sim-model-toggle"
        >
          {model === 'athena' ? 'Athena fNIRS' : 'Muse 2 PPG'}
        </button>
      ) : null}
    </div>
  );
}
