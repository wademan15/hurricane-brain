/** The simulator's scene picker: shown only while the simulator is the headset. */
import { useSyncExternalStore } from 'react';
import { SIM_SCENES } from '../../device/sim/simMuse';
import { useServices } from '../state/app';

export function SimScenePicker() {
  const { controller } = useServices();
  useSyncExternalStore(controller.subscribe, controller.getState);
  const scene = controller.simScene;
  if (scene === null) return null;
  return (
    <label className="sim-scene" data-info="The simulator plays a made-up brain through the real engine. Alpha only is what most people show most of the time; the cascades show what golden ratio and octave alignment look like.">
      <span>Simulator</span>
      <select value={scene} onChange={(e) => controller.setSimScene(e.target.value as typeof scene)}>
        {SIM_SCENES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
      </select>
    </label>
  );
}
