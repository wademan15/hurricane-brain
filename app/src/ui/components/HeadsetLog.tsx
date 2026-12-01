/**
 * The headset log: what the headset sent and answered, saved as two files to send back when a
 * connection or the fit fails on a real headset. Shown in Settings > Headset, and as a dialog from
 * a long press on the first-run info button. Reads the controller's read-only link info only; every
 * value shown was received from the headset or counted from what was received.
 */
import { useRef, useSyncExternalStore, type PointerEvent as RPointerEvent } from 'react';
import type { SessionController } from '../session/controller';
import { useServices } from '../state/app';
import { Button, Modal, download } from './kit';

/** Hold time of the long press that opens the log, ms. */
export const LONG_PRESS_MS = 700;

/** The controller's link info, re-read whenever the headset log changes. */
export function useLinkInfo(controller: SessionController) {
  // Re-renders when the log's version moves; the read itself is cheap.
  useSyncExternalStore(controller.subscribeLinkInfo, () => controller.headsetLog.version);
  return controller.linkInfo();
}

/** Download headset-log-<time>.hbraw (when a connection was recorded) and headset-log-<time>.json. */
export function saveHeadsetLog(controller: SessionController): void {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const files = controller.headsetLogFiles({ userAgent: nav.userAgent, platform: nav.userAgentData?.platform || nav.platform || '' });
  if (files.hbraw) download(`${files.baseName}.hbraw`, files.hbraw as BlobPart, 'application/octet-stream');
  download(`${files.baseName}.json`, files.json, 'application/json');
}

/**
 * A long press: `onLong` fires after LONG_PRESS_MS of holding. Spread `handlers` on the element
 * and call `consumeClick()` first thing in its onClick: it returns true (skip the click) right
 * after a long press.
 */
export function useLongPress(onLong: () => void, ms = LONG_PRESS_MS) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = useRef(false);
  const cancel = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  const handlers = {
    onPointerDown: (e: RPointerEvent) => {
      if (e.button !== 0) return;
      fired.current = false;
      cancel();
      timer.current = setTimeout(() => {
        timer.current = null;
        fired.current = true;
        onLong();
      }, ms);
    },
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
  };
  const consumeClick = () => {
    const f = fired.current;
    fired.current = false;
    return f;
  };
  return { handlers, consumeClick };
}

const fmtMs = (ms: number) => (ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`);
const time = (wallMs: number) => new Date(wallMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** The log itself: a few lines on the link, the latest events, and the save button. */
export function HeadsetLogPanel() {
  const { controller } = useServices();
  const info = useLinkInfo(controller);
  const events = controller.headsetLog.entries().slice(-60).reverse();
  const commands = controller.headsetLog.commands().slice(-30).reverse();
  const counts = Object.entries(info.notifications);
  const total = counts.reduce((a, [, n]) => a + n, 0);
  const st = info.stats;
  return (
    <div className="stack" data-testid="headset-log">
      <dl className="kv">
        <dt>Headset</dt><dd>{info.name ?? 'none yet'}{info.protocol ? ` · ${info.protocol}` : ''}</dd>
        <dt>Link</dt><dd>{info.bluetoothOff ? 'Bluetooth is off' : info.state === 'none' ? 'not connected yet' : `${info.state}${info.detail ? `: ${info.detail}` : ''}`}</dd>
        {info.battery !== null ? (<><dt>Battery</dt><dd>{Math.round(info.battery)}%</dd></>) : null}
        <dt>Firmware</dt><dd>{info.firmware ? `${info.firmware}${info.hardware ? ` · hardware ${info.hardware}` : ''}` : 'no reply yet'}</dd>
        <dt>First sample</dt><dd>{info.timeToFirstSampleMs !== null ? `${fmtMs(info.timeToFirstSampleMs)} after the tap` : 'none yet'}</dd>
        <dt>Received</dt><dd>{total} notifications</dd>
        {st ? (<><dt>Lost samples</dt><dd>{st.eegGapSamples} EEG · {st.ppgGapSamples} pulse · {st.motionGapSamples} motion</dd></>) : null}
      </dl>
      <div className="row">
        <Button variant="primary" onClick={() => saveHeadsetLog(controller)}>Save headset log</Button>
      </div>
      <details className="small">
        <summary>Events ({events.length})</summary>
        {events.length ? (
          <ul className="dim" style={{ paddingLeft: 18, margin: '6px 0', overflowWrap: 'anywhere' }}>
            {events.map((e, i) => (
              <li key={`${e.wallMs}-${i}`}><span className="mono">{time(e.wallMs)}</span> {e.kind}: {e.text}</li>
            ))}
          </ul>
        ) : <p className="dim">Nothing yet.</p>}
      </details>
      <details className="small">
        <summary>Commands ({commands.length})</summary>
        {commands.length ? (
          <ul className="dim" style={{ paddingLeft: 18, margin: '6px 0' }}>
            {commands.map((c, i) => (
              <li key={`${c.wallMs}-${i}`}><span className="mono">{c.cmd}</span> {c.outcome === 'rc' ? `rc ${c.rc}` : c.outcome} · {Math.round(c.ms)} ms</li>
            ))}
          </ul>
        ) : <p className="dim">None sent yet.</p>}
      </details>
      <details className="small">
        <summary>Per characteristic</summary>
        {counts.length ? (
          <ul className="dim mono" style={{ paddingLeft: 18, margin: '6px 0' }}>
            {counts.map(([k, n]) => <li key={k}>{k} {n}</li>)}
          </ul>
        ) : <p className="dim">Nothing received yet.</p>}
        {st ? <p className="dim">Malformed {st.malformed} · late {st.lateClassicNotifications} · duplicates {st.duplicateSubpackets} · dropped before start {st.droppedBeforeAnchor}</p> : null}
      </details>
    </div>
  );
}

/** The log as a dialog (first run: long press on the info button). */
export function HeadsetLogDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Headset log" onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}>
      <HeadsetLogPanel />
    </Modal>
  );
}
