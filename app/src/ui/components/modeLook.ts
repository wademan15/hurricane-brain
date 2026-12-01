import type { SessionModeId } from '../session/plan';

/** Each mode's glow colour (a theme token) and icon, shared by Home and Sessions. */
export const MODE_TINT: Record<SessionModeId, string> = { mind: 'var(--octave)', heart: 'var(--bad)', body: 'var(--accent)', breath: 'var(--ok)', focus: 'var(--gold)', timer: 'var(--dim)' };
export const MODE_ICON: Record<SessionModeId, string> = { mind: 'sessions', heart: 'heart', body: 'depths', breath: 'breath', focus: 'focus', timer: 'timer' };
