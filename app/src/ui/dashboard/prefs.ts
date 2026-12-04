/**
 * Per-profile widget layout preferences for the Custom Live Dashboard (#/dashboard).
 * Pure helpers + localStorage persistence so widget toggling and ordering are deterministic.
 */

export type DashboardWidgetId =
  | 'storm'
  | 'flow'
  | 'link'
  | 'blood'
  | 'hemispheres'
  | 'spectrum'
  | 'heart'
  | 'waves'
  | 'bands';

export interface DashboardWidgetMeta {
  id: DashboardWidgetId;
  title: string;
  desc: string;
  wide?: boolean;
}

export const DASHBOARD_WIDGETS: readonly DashboardWidgetMeta[] = [
  { id: 'storm', title: 'Live storm', desc: 'Fluid vortex driven by golden ratio, octave, shear, drag, and warmth', wide: true },
  { id: 'flow', title: 'In the flow', desc: 'Back-of-head over forehead spectrum balance, alpha/theta, and cascade' },
  { id: 'link', title: 'Brain-heart 0.1 Hz link', desc: 'Heart Mayer wave against inverted slow brain waves with surrogate chance' },
  { id: 'blood', title: 'Prefrontal blood flow', desc: 'Forehead HbO, HbR, deep cortex, left-right balance, and SpO₂' },
  { id: 'hemispheres', title: 'Hemisphere symmetry', desc: 'Left vs right ear alpha sync, dominance, and 2nd-order symmetry' },
  { id: 'spectrum', title: 'Spectrum & cascades', desc: 'Power spectrum with confirmed peaks and golden/octave chains vs chance', wide: true },
  { id: 'heart', title: 'Heart & vagal tone', desc: 'Heart rate, RMSSD, vagal index, heart coherence, and breath rate' },
  { id: 'waves', title: 'Conditioned EEG waves', desc: 'Live 4-sensor microvolt traces with blink and muscle gating', wide: true },
  { id: 'bands', title: 'Bands over time', desc: 'Delta, theta, alpha, beta, and gamma above background', wide: true },
];

export const ALL_WIDGET_IDS: readonly DashboardWidgetId[] = DASHBOARD_WIDGETS.map((w) => w.id);

export const DEFAULT_DASHBOARD_WIDGETS: readonly DashboardWidgetId[] = [
  'storm',
  'flow',
  'link',
  'blood',
  'spectrum',
  'heart',
];

const KEY_PREFIX = 'cohereah.dashboard.v1.';

export function sanitizeWidgetList(raw: unknown): DashboardWidgetId[] {
  if (!Array.isArray(raw)) return [...DEFAULT_DASHBOARD_WIDGETS];
  const seen = new Set<DashboardWidgetId>();
  const out: DashboardWidgetId[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && (ALL_WIDGET_IDS as readonly string[]).includes(item) && !seen.has(item as DashboardWidgetId)) {
      seen.add(item as DashboardWidgetId);
      out.push(item as DashboardWidgetId);
    }
  }
  return out.length > 0 ? out : [...DEFAULT_DASHBOARD_WIDGETS];
}

export function toggleDashboardWidget(current: readonly DashboardWidgetId[], id: DashboardWidgetId): DashboardWidgetId[] {
  if (current.includes(id)) {
    // Keep at least one widget visible so the dashboard is never blank.
    if (current.length <= 1) return [...current];
    return current.filter((x) => x !== id);
  }
  return [...current, id];
}

export function moveDashboardWidget(
  current: readonly DashboardWidgetId[],
  id: DashboardWidgetId,
  dir: -1 | 1,
): DashboardWidgetId[] {
  const idx = current.indexOf(id);
  if (idx < 0) return [...current];
  const target = idx + dir;
  if (target < 0 || target >= current.length) return [...current];
  const next = [...current];
  const tmp = next[idx];
  next[idx] = next[target];
  next[target] = tmp;
  return next;
}

export function loadDashboardWidgets(profileId: string | null | undefined): DashboardWidgetId[] {
  try {
    const raw = localStorage.getItem(`${KEY_PREFIX}${profileId ?? 'default'}`);
    if (!raw) return [...DEFAULT_DASHBOARD_WIDGETS];
    return sanitizeWidgetList(JSON.parse(raw));
  } catch {
    return [...DEFAULT_DASHBOARD_WIDGETS];
  }
}

export function saveDashboardWidgets(profileId: string | null | undefined, widgets: readonly DashboardWidgetId[]): void {
  try {
    localStorage.setItem(`${KEY_PREFIX}${profileId ?? 'default'}`, JSON.stringify(sanitizeWidgetList(widgets)));
  } catch {
    /* localStorage may be blocked */
  }
}
