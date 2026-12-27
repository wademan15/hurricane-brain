/**
 * Live state indicator lights: compact LED pills that light up the exact moment a measured
 * brainwave, cascade, flow, brain-heart link, or blood-flow state holds (and its sound plays).
 * Toggleable in the Sound mixer and Settings > Appearance; strictly measured-or-null.
 */
import { useEffect, useState } from 'react';
import { bloodStrength, flowStrength, linkStrength, syncStrength } from '../../audio/bio-states';
import { LIBRARY_PARAMS } from '../../audio/library/catalog';
import { DEFAULT_AUDIO_SETTINGS, mergeSettings, type SoundStateKey } from '../../audio/settings';
import { targetStrength } from '../session/target';
import { useController, useServices, useSettings } from '../state/app';

interface StateMeta {
  k: SoundStateKey;
  short: string;
  glyph: string;
  cls: string;
}

const LIGHT_META: readonly StateMeta[] = [
  { k: 'delta', short: 'Delta', glyph: 'δ', cls: 'delta' },
  { k: 'theta', short: 'Theta', glyph: 'θ', cls: 'theta' },
  { k: 'alpha', short: 'Alpha', glyph: 'α', cls: 'alpha' },
  { k: 'beta', short: 'Beta', glyph: 'β', cls: 'beta' },
  { k: 'gamma', short: 'Gamma', glyph: 'γ', cls: 'gamma' },
  { k: 'octave', short: 'Octave', glyph: '2:1', cls: 'oct' },
  { k: 'phi', short: 'Golden', glyph: 'φ', cls: 'phi' },
  { k: 'both', short: 'Harmony', glyph: 'φ·2', cls: 'both' },
  { k: 'flow', short: 'Flow', glyph: '⇄', cls: 'flow' },
  { k: 'link', short: 'Link', glyph: '∿', cls: 'link' },
  { k: 'sync', short: 'Sync', glyph: '≡', cls: 'sync' },
  { k: 'blood', short: 'Blood', glyph: 'O₂', cls: 'blood' },
];

const CORE_FALLBACK: readonly SoundStateKey[] = ['alpha', 'theta', 'phi', 'octave'];
const METHOD_SHORT: Record<string, string> = { binaural: 'binaural', isochronic: 'isochronic', monaural: 'monaural' };

interface LiveLightsSnapshot {
  lit: Set<SoundStateKey>;
  beat: { state: string; rateHz: number; method: string } | null;
}

function readLiveLights(controller: ReturnType<typeof useServices>['controller']): LiveLightsSnapshot {
  const lit = new Set<SoundStateKey>();
  const nowS = performance.now() / 1000;

  if (controller.hasAudio()) {
    for (const v of controller.getAudio().getDebug().library) {
      if (v.state !== 'preview' && v.state !== 'session' && v.state !== 'journey' && v.held) lit.add(v.state);
    }
  }

  // Also read live engine frames directly so lights respond on #/dashboard or when sound is muted.
  const latest = controller.hub.latest();
  const slowFresh = latest.slow && latest.slowAt !== null && nowS - latest.slowAt <= 2.5 ? latest.slow : null;
  if (slowFresh) {
    for (const k of ['delta', 'theta', 'alpha', 'beta', 'gamma', 'phi', 'octave', 'both'] as const) {
      const s = targetStrength(slowFresh, k);
      if (s !== null && s >= LIBRARY_PARAMS.onAt) lit.add(k);
    }
  }
  const casc = controller.hub.latestCascade();
  if (casc && nowS - casc.at <= 2.0) {
    const fs = flowStrength(casc.frame);
    if (fs !== null && fs >= LIBRARY_PARAMS.onAt) lit.add('flow');
    const ss = syncStrength(casc.frame);
    if (ss !== null && ss >= LIBRARY_PARAMS.onAt) lit.add('sync');
  }
  const lnk = controller.hub.latestLink();
  if (lnk && nowS - lnk.at <= 2.5) {
    const ls = linkStrength(lnk.frame);
    if (ls !== null && ls >= LIBRARY_PARAMS.onAt) lit.add('link');
  }
  const heartFresh = latest.heart && latest.heartAt !== null && nowS - latest.heartAt <= 3.0 ? latest.heart : null;
  if (heartFresh) {
    const bs = bloodStrength(heartFresh);
    if (bs !== null && bs >= LIBRARY_PARAMS.onAt) lit.add('blood');
  }

  const rf = controller.hasAudio() ? controller.getAudio().getReinforce?.() : null;
  const beat = rf?.beat && rf.beat.env > 0
    ? { state: rf.beat.state, rateHz: rf.beat.rateHz, method: rf.beat.method }
    : null;

  return { lit, beat };
}

export function StateLights({ compact = false }: { compact?: boolean }) {
  const { controller } = useServices();
  const st = useController();
  const cfg = useSettings();
  const audio = mergeSettings(DEFAULT_AUDIO_SETTINGS, cfg.audio);
  const [snap, setSnap] = useState<LiveLightsSnapshot>(() => readLiveLights(controller));

  useEffect(() => {
    const refresh = () => setSnap(readLiveLights(controller));
    refresh();
    const id = setInterval(refresh, 350);
    return () => clearInterval(id);
  }, [controller]);

  const target = st.session?.target ?? null;
  const armed = target
    ? [target]
    : LIGHT_META.filter((m) => audio.stateSounds[m.k].sound !== 'none').map((m) => m.k);
  const keys = armed.length > 0 ? armed : [...CORE_FALLBACK];

  if (compact) {
    const activeItems = LIGHT_META.filter((m) => keys.includes(m.k) && snap.lit.has(m.k)).slice(0, 3);
    if (activeItems.length === 0) return null;
    return (
      <div className="state-lights compact" role="status" aria-label="Active states" data-testid="state-lights-compact">
        {activeItems.map((m) => (
          <span key={m.k} className={`state-light ${m.cls} on`}>
            <i aria-hidden="true" />
            <span>{m.short}</span>
          </span>
        ))}
      </div>
    );
  }

  const items = LIGHT_META.filter((m) => keys.includes(m.k));
  return (
    <div
      className="state-lights"
      role="status"
      aria-label="Live state indicator lights"
      data-testid="state-lights"
      data-info="Each light glows when that state is measured and its sound plays. Toggle this bar off anytime in Sound or Settings."
    >
      {items.map((m) => {
        const on = snap.lit.has(m.k);
        const hasBeat = snap.beat && snap.beat.state === m.k;
        return (
          <span key={m.k} className={`state-light ${m.cls}${on ? ' on' : ''}`} data-state={m.k} data-on={on ? 'true' : 'false'}>
            <i aria-hidden="true" />
            <span className="sl-name">{m.short}</span>
            {hasBeat ? (
              <span className="sl-beat">{snap.beat!.rateHz.toFixed(1)} Hz {METHOD_SHORT[snap.beat!.method] ?? ''}</span>
            ) : null}
          </span>
        );
      })}
    </div>
  );
}
