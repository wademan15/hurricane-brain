/**
 * Starting a session. With fit coaching on (the default) every session first goes through the
 * "get ready" screen; with it off, or when no headset is involved, it starts at once.
 */
import { useCallback } from 'react';
import { getProgram } from '../../training';
import type { ModeRequest, ProgramRequest, TrainRequest } from '../session/plan';
import { useController, useServices, useSettings } from './app';

export type PendingStart = { kind: 'free'; first?: boolean; durationS?: number | null } | { kind: 'program'; req: ProgramRequest } | { kind: 'mode'; req: ModeRequest } | { kind: 'train'; req: TrainRequest };


export function usesHeadset(p: PendingStart): boolean {
  if (p.kind === 'free' || p.kind === 'mode' || p.kind === 'train') return true;
  return !!getProgram(p.req.programId)?.requires.eeg;
}

export function useStarter(navigate: (to: string) => void) {
  const { controller, pending } = useServices();
  const settings = useSettings();
  const st = useController();
  const startNow = useCallback(
    async (p: PendingStart) => {
      controller.primeAudio();
      pending.replace(null);
      if (p.kind === 'free') await controller.startFree({ first: p.first, durationS: p.durationS });
      else if (p.kind === 'mode') await controller.startMode(p.req);
      else if (p.kind === 'train') await controller.startTraining(p.req);
      else await controller.startProgram(p.req);
      navigate('session');
    },
    [controller, pending, navigate],
  );
  const begin = useCallback(
    async (p: PendingStart) => {
      // Prime/unlock the AudioContext synchronously inside the user's tap gesture so mobile Chrome
      // allows sound even if #/ready waits for headband fit and auto-starts later.
      controller.primeAudio();
      const coach = (settings.fitCoaching || settings.fitCheck.required) && usesHeadset(p) && st.muse.state !== 'none' && !st.link?.heartOnly;
      if (coach) {
        pending.replace(p);
        navigate('ready');
      } else await startNow(p);
    },
    [controller, settings.fitCoaching, settings.fitCheck.required, st.muse.state, st.link?.heartOnly, pending, navigate, startNow],
  );
  return { begin, startNow };
}
