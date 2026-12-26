/**
 * Custom Live Dashboard (#/dashboard):
 * Pick and reorder any combination of live biofeedback panels (Storm, In the Flow, Brain-Heart
 * 0.1 Hz Link, Prefrontal Blood Flow, Hemisphere Symmetry, Spectrum, Heart & Vagal, EEG Waves,
 * Bands), arm sound alerts on any of the 12 measured indicators, and start or monitor Free play.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { HurricaneView, SpectrumView, StormView, stormForced, subscribeStormForced } from '../../viz';
import { BandHistory, ChainLine, EegTraces, HeartRow } from '../components/DataDeck';
import { Badge, Button, Card, Note, PageHeader } from '../components/kit';
import { SimScenePicker } from '../components/SimScene';
import { SoundMixer } from '../components/SoundMixer';
import { StateLights } from '../components/StateLights';
import {
  DASHBOARD_WIDGETS,
  DEFAULT_DASHBOARD_WIDGETS,
  loadDashboardWidgets,
  moveDashboardWidget,
  saveDashboardWidgets,
  toggleDashboardWidget,
  type DashboardWidgetId,
} from '../dashboard/prefs';
import { lookOf } from '../looks';
import { fmtDuration } from '../measured';
import { useAppearance, useController, useCoupling, useProfile, useServices, useSettings } from '../state/app';
import { useLiveSignal } from '../state/liveSignal';
import { useStarter } from '../state/start';
import { trainMinutes } from '../train/prefs';
import { BloodFlowCard } from './BloodFlow';
import { HemispheresCard, InTheFlowCard } from './CascadeCard';
import { LinkCard } from './LinkCard';

function HeartVagalWidget() {
  const { controller } = useServices();
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, [controller]);
  const l = controller.hub.latest();
  const h = l.heart && l.heartAt !== null && performance.now() / 1000 - l.heartAt <= 3 ? l.heart : null;
  return (
    <Card data-testid="dash-heart-widget">
      <div className="row split" style={{ marginBottom: 8 }}>
        <h2 className="h-sm" style={{ margin: 0 }}>Heart & vagal tone</h2>
        <Badge tone={h?.high_hrv.active ? 'ok' : 'default'}>{h ? (h.high_hrv.active ? 'High HRV state' : 'Measuring') : 'Waiting for pulse'}</Badge>
      </div>
      <HeartRow />
      {h ? (
        <dl className="kv" style={{ marginTop: 10 }}>
          <dt>Vagal tone (0–100)</dt>
          <dd>{h.vagal?.vagal_index.v != null ? Math.round(h.vagal.vagal_index.v) : `not measured (${(h.vagal?.vagal_index.why ?? 'warming_up').replace(/_/g, ' ')})`}</dd>
          <dt>Heart coherence</dt>
          <dd>{h.coherence?.score.v != null ? h.coherence.score.v.toFixed(2) : `not measured (${(h.coherence?.score.why ?? 'warming_up').replace(/_/g, ' ')})`}</dd>
          <dt>Breathing rate</dt>
          <dd>{h.respiration?.bpm.v != null ? `${h.respiration.bpm.v.toFixed(1)} / min` : h.breath_bpm.v != null ? `${h.breath_bpm.v.toFixed(1)} / min` : 'not measured'}</dd>
        </dl>
      ) : null}
    </Card>
  );
}

export function Dashboard({ navigate }: { navigate: (to: string) => void }) {
  const { controller, view, settings: settingsStore } = useServices();
  const st = useController();
  const profile = useProfile();
  const settings = useSettings();
  const ap = useAppearance();
  const sig = useLiveSignal();
  useCoupling();
  const { begin } = useStarter(navigate);

  const profileId = profile?.userId ?? 'default';
  const [widgetState, setWidgetState] = useState<{ profileId: string; list: DashboardWidgetId[] }>(() => ({
    profileId,
    list: loadDashboardWidgets(profileId),
  }));
  const widgets = widgetState.profileId === profileId ? widgetState.list : loadDashboardWidgets(profileId);
  const [editing, setEditing] = useState(false);
  const [mixOpen, setMixOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const updateWidgets = (next: DashboardWidgetId[]) => {
    setWidgetState({ profileId, list: next });
    saveDashboardWidgets(profileId, next);
  };

  const forceVortex = useSyncExternalStore(subscribeStormForced, stormForced, () => false);
  const motion = settings.reducedMotion === 'on' ? 'reduced' : settings.reducedMotion === 'off' ? 'full' : 'auto';
  const look = lookOf(ap.look);

  const stormPic = useMemo(
    () => (
      <StormView
        key={forceVortex ? 'forced' : 'auto'}
        source={view}
        depth={view}
        link={controller.hub}
        density="balanced"
        quality={settings.vizQuality}
        chance={settings.chanceDriver}
        motion={motion}
        fallback={<HurricaneView source={view} quality={settings.vizQuality} chance={settings.chanceDriver} motion={motion} showFieldNames={ap.technicalNames} />}
        fallbackWhenSlow={!forceVortex}
      />
    ),
    [view, controller, settings.vizQuality, settings.chanceDriver, motion, ap.technicalNames, forceVortex],
  );

  const startFreePlay = async () => {
    setErr(null);
    controller.primeAudio();
    try {
      if (st.muse.state !== 'streaming' && st.strap.state !== 'streaming') {
        await controller.connectMuse(st.rememberedMuse ? { remembered: true } : {});
      }
      const m = trainMinutes();
      await begin({ kind: 'free', durationS: m === null ? null : m * 60 });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const connected = st.muse.state === 'streaming' || st.strap.state === 'streaming';
  const holdingNow = sig?.chains.phi.locked && sig?.chains.oct.locked ? 'both' : sig?.chains.phi.locked ? 'phi' : sig?.chains.oct.locked ? 'oct' : '';

  const renderWidget = (id: DashboardWidgetId) => {
    switch (id) {
      case 'storm':
        return (
          <Card key={id} className="dash-wide" data-testid="dash-storm-widget">
            <div className="row split" style={{ marginBottom: 8 }}>
              <h2 className="h-sm" style={{ margin: 0 }}>Live storm</h2>
              {st.session ? (
                <Badge tone="ok">{st.session.programName} · {fmtDuration(st.session.elapsedS)}</Badge>
              ) : (
                <Badge>{connected ? 'Streaming' : 'Idle'}</Badge>
              )}
            </div>
            <div className="dash-storm-box dash-viz">{stormPic}</div>
          </Card>
        );
      case 'flow':
        return <div key={id}><InTheFlowCard /></div>;
      case 'link':
        return <div key={id}><LinkCard alwaysShow /></div>;
      case 'blood':
        return <div key={id}><BloodFlowCard onOpenStudio={() => navigate('blood')} /></div>;
      case 'hemispheres':
        return <div key={id}><HemispheresCard /></div>;
      case 'spectrum':
        return (
          <Card key={id} className="dash-wide" data-testid="dash-spectrum-widget">
            <h2 className="h-sm" style={{ margin: '0 0 8px' }}>Spectrum & cascades</h2>
            <div className="dash-viz" style={{ height: 210, position: 'relative' }}>
              <SpectrumView source={controller.hub} site="temporal" labels="short" trace={look.trace} />
            </div>
            <div style={{ marginTop: 8 }}>
              <ChainLine kind="phi" chain={sig?.chains.phi ?? null} chance={sig?.align.chancePhi ?? null} />
              <ChainLine kind="oct" chain={sig?.chains.oct ?? null} chance={sig?.align.chanceOct ?? null} />
            </div>
          </Card>
        );
      case 'heart':
        return <div key={id}><HeartVagalWidget /></div>;
      case 'waves':
        return (
          <Card key={id} className="dash-wide" data-testid="dash-waves-widget">
            <div style={{ minHeight: 160 }}>
              <EegTraces sensors={sig?.sensors ?? []} />
            </div>
          </Card>
        );
      case 'bands':
        return (
          <Card key={id} className="dash-wide" data-testid="dash-bands-widget">
            <div style={{ minHeight: 130 }}>
              <BandHistory since={st.session?.tStart ?? null} />
            </div>
          </Card>
        );
    }
  };

  return (
    <div>
      <PageHeader
        title="Custom dashboard"
        sub="Arrange your own combination of live readouts and turn on instrument alerts for any measured state."
        actions={
          <div className="row" style={{ gap: 8 }}>
            <Button size="small" variant={mixOpen ? 'gold' : 'default'} onClick={() => setMixOpen(true)} data-testid="dash-sound-alerts">
              Sound alerts
            </Button>
            <Button size="small" variant={editing ? 'primary' : 'default'} onClick={() => setEditing((v) => !v)} data-testid="dash-customize">
              {editing ? 'Done arranging' : 'Customize'}
            </Button>
          </div>
        }
      />

      {err ? <Note tone="bad">{err}</Note> : null}

      <Card tight>
        <div className="row split">
          <div>
            <strong>{st.session ? `Running: ${st.session.programName}` : connected ? 'Live sensors streaming' : 'No sensor connected'}</strong>
            <div className="small dim">
              {st.session
                ? 'Sound alerts play live right now. Tap Full storm for the distraction-free session view.'
                : 'Start Free play so every enabled sound alert plays and harmonises together.'}
            </div>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {st.session ? (
              <Button size="small" variant="primary" onClick={() => navigate('session')}>Full storm</Button>
            ) : (
              <>
                {!connected ? (
                  <Button size="small" variant="ghost" onClick={() => void controller.connectMuse({ simulate: 'golden', simModel: 'athena' }).catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)))} data-testid="dash-start-sim">
                    Try simulator
                  </Button>
                ) : null}
                <Button size="small" variant="primary" onClick={() => void startFreePlay()} data-testid="dash-start-free">
                  Start free play
                </Button>
              </>
            )}
          </div>
        </div>
        <div style={{ marginTop: 8 }}>
          <SimScenePicker />
        </div>
      </Card>

      {ap.stateLights ? (
        <div style={{ marginBottom: 14 }}>
          <StateLights />
        </div>
      ) : null}

      {editing ? (
        <Card data-testid="dash-picker">
          <div className="row split" style={{ marginBottom: 10 }}>
            <h2 className="h-sm" style={{ margin: 0 }}>Choose & order panels ({widgets.length} active)</h2>
            <Button size="small" variant="ghost" onClick={() => updateWidgets([...DEFAULT_DASHBOARD_WIDGETS])}>
              Reset default
            </Button>
          </div>
          <div className="stack" style={{ gap: 8 }}>
            {DASHBOARD_WIDGETS.map((w) => {
              const idx = widgets.indexOf(w.id);
              const on = idx >= 0;
              return (
                <div
                  key={w.id}
                  className="row split"
                  style={{
                    padding: '8px 12px',
                    borderRadius: 'var(--radius-md)',
                    background: on ? 'var(--surface-2)' : 'transparent',
                    border: '1px solid var(--glass-edge)',
                  }}
                >
                  <label className="row" style={{ gap: 10, cursor: 'pointer', flex: 1, minWidth: 0 }}>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => updateWidgets(toggleDashboardWidget(widgets, w.id))}
                      data-testid={`toggle-widget-${w.id}`}
                    />
                    <span style={{ minWidth: 0 }}>
                      <strong style={{ display: 'block' }}>{w.title}</strong>
                      <small className="dim">{w.desc}</small>
                    </span>
                  </label>
                  {on ? (
                    <div className="row" style={{ gap: 4, flex: 'none' }}>
                      <Button
                        size="small"
                        variant="ghost"
                        disabled={idx === 0}
                        aria-label={`Move ${w.title} up`}
                        onClick={() => updateWidgets(moveDashboardWidget(widgets, w.id, -1))}
                      >
                        ↑
                      </Button>
                      <Button
                        size="small"
                        variant="ghost"
                        disabled={idx === widgets.length - 1}
                        aria-label={`Move ${w.title} down`}
                        onClick={() => updateWidgets(moveDashboardWidget(widgets, w.id, 1))}
                      >
                        ↓
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </Card>
      ) : null}

      <div className="dash-grid" data-testid="dash-grid">
        {widgets.map((id) => renderWidget(id))}
      </div>

      {mixOpen ? (
        <SoundMixer
          soundOn={settings.soundOn}
          onSound={() => {
            const next = !settings.soundOn;
            settingsStore.update({ soundOn: next });
            controller.setSoundOn(next);
          }}
          onClose={() => setMixOpen(false)}
          sessionType={st.session?.sessionType ?? 'free'}
          sessionName={st.session?.programName ?? 'Free play'}
          holding={holdingNow}
          portal
        />
      ) : null}
    </div>
  );
}
