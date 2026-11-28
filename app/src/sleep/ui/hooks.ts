/**
 * The sleep adapter for the running app, made once per set of services (no edit to the services
 * wiring needed), and a hook for its state.
 */
import { useSyncExternalStore } from 'react';
import type { Services } from '../../ui/state/app';
import { SleepAdapter, type SleepAdapterState } from '../adapter';
import type { SleepOutput } from '../types';
import type { SleepSettings } from '../../storage/types';
import { sleepSoundCommand } from '../control';

const adapters = new WeakMap<Services, SleepAdapter>();

/**
 * Sound hook for the night. The sound module (package C) owns smart fade and the wake rise
 * sound. Unless a sink is set here, each output goes to `SessionController.setSleepSound`.
 */
export type SleepSoundSink = (o: SleepOutput, s: SleepSettings) => void;
let soundSink: SleepSoundSink | null = null;
export function setSleepSoundSink(fn: SleepSoundSink | null): void {
  soundSink = fn;
}

export function sleepAdapterFor(services: Services): SleepAdapter {
  let a = adapters.get(services);
  if (!a) {
    a = new SleepAdapter({
      settings: () => services.settings.get().sleep,
      profileId: () => services.profile.get()?.userId ?? 'local',
      storage: services.storage,
      // By default the night's sound goes to the session's sound (smart fade, wake rise).
      onOutput: (o, s) => (soundSink ? soundSink(o, s) : services.controller.setSleepSound(sleepSoundCommand(o, s))),
    });
    adapters.set(services, a);
  }
  return a;
}

export function useSleepState(a: SleepAdapter): SleepAdapterState {
  return useSyncExternalStore(a.subscribe, a.getState);
}
