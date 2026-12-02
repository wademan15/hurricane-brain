/** The simulator's scene picker: shown only while the simulator is the headset. Drawn in the look's own controls. */
import { useSyncExternalStore } from 'react';
import { SIM_SCENES, type SimScene } from '../../device/sim/simMuse';
import { useServices } from '../state/app';

const SHORT: Record<SimScene, string> = { alpha: 'Alpha', golden: 'Golden', octave: 'Octave', story: 'Both' };

export function SimScenePicker({ compact = false }: { compact?: boolean }) {
  const { controller } = useServices();
  useSyncExternalStore(controller.subscribe, controller.getState);
  const scene = controller.simScene;
  if (scene === null) return null;
  return (
    <div className={`sim-scene${compact ? ' compact' : ''}`} role="radiogroup" aria-label="Simulator scene" data-info="The simulator plays a made-up brain through the real engine. Alpha is what most people show most of the time; Golden and Octave show a full cascade; Both builds and fades over two minutes.">
      {compact ? null : <span className="sim-label">Simulator</span>}
      {SIM_SCENES.map((s) => (
        <button key={s.id} type="button" role="radio" aria-checked={scene === s.id} title={s.label} onClick={() => controller.setSimScene(s.id)}>
          {compact ? SHORT[s.id] : s.label}
        </button>
      ))}
    </div>
  );
}
