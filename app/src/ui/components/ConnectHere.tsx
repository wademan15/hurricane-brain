/** Connect from the page you are on. Shows nothing once a headset is streaming. */
import { useState } from 'react';
import { describeError } from '../../device';
import { useController, useServices } from '../state/app';
import { headsetComing } from '../state/connectThen';
import { Button, Note } from './kit';

export function ConnectHere({ children }: { children: string }) {
  const st = useController();
  const { controller } = useServices();
  const [error, setError] = useState<string | null>(null);
  if (st.muse.state === 'streaming' || st.muse.state === 'reconnecting') return null;
  const busy = headsetComing(st);
  const connect = (o: { remembered?: boolean; simulate?: boolean }) => {
    setError(null);
    controller.connectMuse(o).catch((e: unknown) => setError(describeError(e)));
  };
  return (
    <div className="connect-here" data-testid="connect-here">
      <p>{busy ? 'Connecting your headset.' : children}</p>
      <div className="row">
        <Button variant="primary" disabled={!st.bluetooth || busy} onClick={() => connect(st.rememberedMuse ? { remembered: true } : {})}>
          {st.rememberedMuse ? `Reconnect ${st.rememberedMuse}` : 'Connect headset'}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => connect({ simulate: true })}>Use the simulator</Button>
      </div>
      {!st.bluetooth ? <p className="small dim">This browser has no Bluetooth. Chrome on Android or Windows does.</p> : null}
      {error ? <Note tone="warn">{error}</Note> : null}
    </div>
  );
}
