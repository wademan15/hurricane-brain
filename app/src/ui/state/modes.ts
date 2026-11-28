/** Which headset session modes the current connection can run, and why not. Pure. */
import { SESSIONS_COPY } from '../copy';
import { SESSION_MODE_IDS, type SessionModeId } from '../session/plan';
import type { ControllerState } from '../session/controller';

/** Which modes the connected headset can run, and why not. Pure. */
export function modeAvailability(st: Pick<ControllerState, 'link' | 'engine' | 'muse' | 'strap' | 'streams' | 'session'>): Record<SessionModeId, string | null> {
  const museOn = /streaming|reconnecting/.test(st.muse.state);
  const ready = st.link?.kind === 'live' && st.engine === 'ready' && museOn && !st.link.heartOnly && !st.session;
  const out = {} as Record<SessionModeId, string | null>;
  for (const m of SESSION_MODE_IDS) out[m] = ready ? null : SESSIONS_COPY.connectFirst;
  if (ready) {
    const strapOn = /streaming|reconnecting/.test(st.strap.state);
    if (!st.streams?.ppg && !strapOn) out.heart = SESSIONS_COPY.heartNeedsPulse;
    if (!(st.streams?.ppg?.channels ?? []).some((c) => /NIR/i.test(c))) out.focus = SESSIONS_COPY.focusNeedsAthena;
  }
  return out;
}

