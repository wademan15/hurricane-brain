import type { SessionModeId } from '../session/plan';

/** Each mode's glow colour (a theme token) and icon, shared by Home and Sessions. */
export const MODE_TINT: Record<SessionModeId, string> = { mind: 'var(--sig-alpha)', heart: 'var(--sig-heart)', body: 'var(--accent)', breath: 'var(--ok)', focus: 'var(--sig-blood)', timer: 'var(--dim)' };
export const MODE_ICON: Record<SessionModeId, string> = { mind: 'sessions', heart: 'heart', body: 'depths', breath: 'breath', focus: 'focus', timer: 'timer' };
