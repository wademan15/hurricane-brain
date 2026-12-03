/**
 * The vortex look chosen on this device, shared by every mounted vortex view and look picker.
 * Kept in local storage; null until the person has chosen one.
 */
import { useSyncExternalStore } from 'react';

const TAKE_KEY = 'hb.vortex.take';
const listeners = new Set<() => void>();
let current: number | null | undefined;

function read(): number | null {
  try {
    const raw = localStorage.getItem(TAKE_KEY);
    const v = Number(raw);
    return raw !== null && Number.isInteger(v) && v >= 1 && v <= 12 ? v : null;
  } catch {
    return null;
  }
}

export function getStoredTake(): number | null {
  if (current === undefined) current = read();
  return current;
}

export function setStoredTake(id: number): void {
  current = id;
  try {
    localStorage.setItem(TAKE_KEY, String(id));
  } catch {
    // Private mode: the choice lasts for this visit.
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The chosen look id, or null when none has been chosen yet. */
export function useStoredTake(): number | null {
  return useSyncExternalStore(subscribe, getStoredTake, () => null);
}
