/**
 * Headset & signal: reached from the Headset pill on Home (and Settings > Devices).
 * Houses live connection actions, sensor fit check, raw signal traces, guided Tune in,
 * and raw `.muse.jsonl` calibration capture.
 */
import { useState } from 'react';
import { Button, Card, Icon, Note, PageHeader } from '../components/kit';
import { deviceText } from '../components/bits';
import { useController, useServices } from '../state/app';

const ITEMS: { to: string; icon: string; title: string; line: string }[] = [
  { to: 'fit', icon: 'focus', title: 'Fit and signal check', line: 'Live contact quality and muscle noise for every sensor' },
  { to: 'signal', icon: 'signal', title: 'Signal', line: 'Raw brainwaves, spectrogram, band power, pulse and motion' },
  { to: 'first-contact', icon: 'discover', title: 'Tune in', line: 'Step-by-step headset check with live traces' },
];

export function Lab({ navigate }: { navigate: (to: string) => void }) {
  const { controller } = useServices();
  const st = useController();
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
      <PageHeader title="Headset & signal" sub="Check sensor contact, inspect raw traces, or capture a calibration recording." />

      <Card className="tight">
        <div className="row split">
          <div>
            <span className={`pill ${muse.tone}`}>
              <i className="led" aria-hidden="true" />
              {st.muse.name ?? 'Headset'}
              {st.muse.battery !== null ? ` · ${Math.round(st.muse.battery)}%` : ''}
            </span>
            <p className="small dim" style={{ margin: '8px 0 0' }}>{muse.text}</p>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {connected && !st.session ? (
              <Button size="small" variant="ghost" disabled={busy} onClick={() => void act(() => controller.disconnect())}>Disconnect</Button>
            ) : !connected ? (
              <>
                <Button size="small" variant="primary" disabled={!st.bluetooth || connecting || busy} onClick={() => void act(() => controller.connectMuse(st.rememberedMuse ? { remembered: true } : {}))}>
                  {connecting ? 'Connecting' : st.rememberedMuse ? `Reconnect ${st.rememberedMuse}` : 'Connect headset'}
                </Button>
                <Button size="small" variant="ghost" disabled={busy} onClick={() => void act(() => controller.connectMuse({ simulate: true }))}>
                  Try simulator
                </Button>
              </>
            ) : null}
          </div>
        </div>
        {err ? <div style={{ marginTop: 10 }}><Note tone="bad">{err}</Note></div> : null}
      </Card>

      <div className="train-list">
        {ITEMS.map((x) => (
          <button key={x.to} type="button" className="train-row" onClick={() => navigate(x.to)}>
            <Icon name={x.icon} />
            <span><strong>{x.title}</strong><small>{x.line}</small></span>
            <span className="chev" aria-hidden="true">›</span>
          </button>
        ))}
      </div>

      <div className="section-title"><h2>Developer capture</h2></div>
      <div className="train-list">
        <button type="button" className="train-row" onClick={() => navigate('record')}>
          <Icon name="timer" />
          <span><strong>Record calibration session</strong><small>Three guided 10-minute recordings of raw headset packets, saved and exported as .muse.jsonl</small></span>
          <span className="chev" aria-hidden="true">›</span>
        </button>
      </div>
    </div>
  );
}
