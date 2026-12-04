/**
 * Lab: the 5th top-level destination on the main bar.
 * Houses the Custom Live Dashboard, Prefrontal Blood Flow (fNIRS) studio, Space & Field Scanner
 * (Room Hum Capture, Sacred Space, Tree contact), Heart & Brain benches, and headset diagnostics.
 */
import { useState, useSyncExternalStore } from 'react';
import { loadRoomProfile, roomFilterActive, subscribeRoomProfile } from '../../space/scanner';
import { deviceText } from '../components/bits';
import { Badge, Button, Card, Icon, Note, PageHeader } from '../components/kit';
import { useController, useServices } from '../state/app';

const STUDIOS: { to: string; icon: string; title: string; line: string }[] = [
  { to: 'dashboard', icon: 'lab', title: 'Custom live dashboard', line: 'Choose and arrange your own live readouts with custom sound alerts' },
  { to: 'blood', icon: 'heart', title: 'Prefrontal blood flow', line: 'Forehead HbO, HbR, deep-cortex separation, left-right symmetry and SpO₂' },
  { to: 'space', icon: 'discover', title: 'Space & field scanner', line: '15s room hum notch capture, Sacred Space 7.83 / 7.29×φⁿ landmarks, and Tree contact' },
  { to: 'coupling', icon: 'coupling', title: 'Heart and brain together', line: '0.1 Hz slow waves, In the flow, hemisphere symmetry, and golden/octave arcs' },
  { to: 'heart', icon: 'heart', title: 'Heart lab', line: 'Vagal tone, heart coherence, and heart-brain ratio map' },
  { to: 'depths', icon: 'depths', title: 'Depths', line: 'Richness, multi-scale entropy, the fractal edge, and nesting' },
];

const DIAGNOSTICS: { to: string; icon: string; title: string; line: string }[] = [
  { to: 'fit', icon: 'focus', title: 'Fit and signal check', line: 'Live contact quality and muscle noise for every sensor' },
  { to: 'signal', icon: 'signal', title: 'Signal', line: 'Conditioned brainwaves, spectrogram, band power, pulse, and motion' },
  { to: 'first-contact', icon: 'discover', title: 'Tune in', line: 'Step-by-step guided headset check with live traces' },
];

export function Lab({ navigate }: { navigate: (to: string) => void }) {
  const { controller } = useServices();
  const st = useController();
  const roomSnap = useSyncExternalStore(subscribeRoomProfile, () => JSON.stringify({ p: loadRoomProfile(), a: roomFilterActive() }));
  void roomSnap;
  const room = loadRoomProfile();
  const roomOn = roomFilterActive();

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const muse = deviceText(st.muse, 'Headset');
  const connected = st.muse.state === 'streaming' || st.strap.state === 'streaming';
  const connecting = ['requesting', 'connecting', 'starting'].includes(st.muse.state);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Lab"
        sub="Open-ended live instruments, custom dashboards, prefrontal blood flow, room hum capture, and sensor diagnostics."
      />

      <Card className="tight">
        <div className="row split">
          <div>
            <div className="row" style={{ gap: 8 }}>
              <span className={`pill ${muse.tone}`}>
                <i className="led" aria-hidden="true" />
                {st.muse.name ?? 'Headset'}
                {st.muse.battery !== null ? ` · ${Math.round(st.muse.battery)}%` : ''}
              </span>
              {roomOn && room ? <Badge tone="ok">Room notch: {room.humLinesHz.length} lines</Badge> : null}
            </div>
            <p className="small dim" style={{ margin: '8px 0 0' }}>{muse.text}</p>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {connected && !st.session ? (
              <Button size="small" variant="ghost" disabled={busy} onClick={() => void act(() => controller.disconnect())}>
                Disconnect
              </Button>
            ) : !connected ? (
              <>
                <Button size="small" variant="primary" disabled={!st.bluetooth || connecting || busy} onClick={() => void act(() => controller.connectMuse(st.rememberedMuse ? { remembered: true } : {}))}>
                  {connecting ? 'Connecting' : st.rememberedMuse ? `Reconnect ${st.rememberedMuse}` : 'Connect headset'}
                </Button>
                <Button size="small" variant="ghost" disabled={busy} onClick={() => void act(() => controller.connectMuse({ simulate: 'realistic', simModel: 'athena' }))} data-testid="lab-sim-athena">
                  Try simulator
                </Button>
              </>
            ) : null}
          </div>
        </div>
        {err ? <div style={{ marginTop: 10 }}><Note tone="bad">{err}</Note></div> : null}
      </Card>

      <div className="section-title"><h2>Instruments & studios</h2></div>
      <div className="train-list">
        {STUDIOS.map((x) => (
          <button key={x.to} type="button" className="train-row" onClick={() => navigate(x.to)} data-testid={`lab-${x.to}`}>
            <Icon name={x.icon} />
            <span><strong>{x.title}</strong><small>{x.line}</small></span>
            <span className="chev" aria-hidden="true">›</span>
          </button>
        ))}
      </div>

      <div className="section-title"><h2>Headset & signal check</h2></div>
      <div className="train-list">
        {DIAGNOSTICS.map((x) => (
          <button key={x.to} type="button" className="train-row" onClick={() => navigate(x.to)} data-testid={`lab-${x.to}`}>
            <Icon name={x.icon} />
            <span><strong>{x.title}</strong><small>{x.line}</small></span>
            <span className="chev" aria-hidden="true">›</span>
          </button>
        ))}
      </div>

      <div className="section-title"><h2>Developer capture</h2></div>
      <div className="train-list">
        <button type="button" className="train-row" onClick={() => navigate('record')} data-testid="lab-record">
          <Icon name="timer" />
          <span><strong>Record calibration session</strong><small>Three guided 10-minute recordings of raw headset packets, saved and exported as .muse.jsonl</small></span>
          <span className="chev" aria-hidden="true">›</span>
        </button>
      </div>
    </div>
  );
}
