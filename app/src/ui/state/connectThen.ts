/**
 * "Connect, then do it": one tap on anything that needs the headset connects it first and carries
 * on as soon as the signal is ready, wherever in the app it was tapped.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { describeError } from '../../device';
import type { Program } from '../../training';
import type { ControllerState } from '../session/controller';
import { useController, useServices } from './app';

export const headsetReady = (st: ControllerState): boolean =>
  st.link?.kind === 'live' && st.engine === 'ready' && /streaming/.test(st.muse.state) && !st.link.heartOnly;

/** Is a headset on its way in right now? */
export const headsetComing = (st: ControllerState): boolean => ['requesting', 'connecting', 'starting'].includes(st.muse.state);

export function useConnectThen(run: () => void) {
  const st = useController();
  const { controller } = useServices();
  const [waiting, setWaiting] = useState(false);
  /** Why the headset did not come in. The tap still stands: if a headset or the simulator connects next, it carries on. */
  const [error, setError] = useState<string | null>(null);
  const ready = headsetReady(st);
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    if ((!waiting && error === null) || !ready || st.session) return;
    setWaiting(false);
    setError(null);
    latest.current();
  }, [waiting, error, ready, st.session]);
  const start = useCallback(() => {
    // Inside the tap, so the browser allows sound when the session starts later.
    controller.primeAudio();
    setError(null);
    if (ready) { latest.current(); return; }
    setWaiting(true);
    if (headsetComing(st)) return;
    controller.connectMuse(st.rememberedMuse ? { remembered: true } : {}).catch((e: unknown) => {
      setWaiting(false);
      setError(describeError(e));
    });
  }, [controller, ready, st]);
  return { start, waiting, error, ready };
}

/** What stands between a program and its start. `connect`: a tap can bring the headset in first. */
export function programNeeds(program: Program | undefined, st: ControllerState): { connect: boolean; why: string | null } {
  if (!program) return { connect: false, why: 'This program is not in this version of the app.' };
  if (st.session) return { connect: false, why: 'A session is already running.' };
  const live = st.link?.kind === 'live' && st.engine === 'ready';
  const museOn = st.muse.state === 'streaming';
  const strapOn = st.strap.state === 'streaming';
  if (!live || (program.requires.eeg && !museOn)) return { connect: true, why: 'Connects your headset first, then starts.' };
  if (program.requires.heart === 'required' && !strapOn && !(museOn && !!st.streams?.ppg)) {
    return { connect: false, why: 'This program needs a heart signal: a headset with a pulse sensor, or the chest strap.' };
  }
  return { connect: false, why: null };
}
