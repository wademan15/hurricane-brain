/**
 * Record calibration session (You › Lab). Writes the raw headset packets, timed protocol markers
 * and manual flags to a `.muse.jsonl` file on the device (docs/spec/muse-jsonl.md), for the offline
 * calibration harness (crates/hb-replay). Nothing here measures the person: the contact chips are
 * the recorder's derived contact (the Muse does not send its own over Bluetooth), the countdown is a
 * clock, and the pacer is an instruction.
 *
 * The run outlives this screen: leaving the page does not stop a recording.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  CalibrationRun,
  JsonlStore,
  PROTOCOLS,
  downloadBlob,
  gzipBlob,
  scaleProtocol,
  type HsiValue,
  type ProtocolDef,
  type RunView,
  type SavedRecording,
} from '../../device/jsonl';
import { APP_VERSION } from '../session/controller';
import { Button, Icon, Note, PageHeader } from '../components/kit';
import { useController, useServices, useSettings } from '../state/app';
import './record.css';

// ---- the run, kept outside React so it survives navigation --------------------------------------
let store: JsonlStore | null = null;
const getStore = () => (store ??= new JsonlStore());
let active: CalibrationRun | null = null;
let version = 0;
const subs = new Set<() => void>();
let offRun: (() => void) | null = null;
function setActive(r: CalibrationRun | null) {
  offRun?.();
  offRun = null;
  active = r;
  if (r) offRun = r.subscribe(() => bump());
  bump();
}
function bump() {
  version++;
  for (const s of [...subs]) s();
}
function useRun(): { run: CalibrationRun | null; view: RunView | null } {
  useSyncExternalStore(
    (fn) => (subs.add(fn), () => void subs.delete(fn)),
    () => version,
  );
  return { run: active, view: active?.view() ?? null };
}

/** Test hook: #/record/scale/0.05 runs every protocol 20 times faster (for checking the flow). */
function timeScale(): number {
  const m = /\/scale\/([0-9.]+)/.exec(location.hash);
  const v = m ? Number(m[1]) : 1;
  return Number.isFinite(v) && v > 0 && v <= 1 ? v : 1;
}

function fmt(s: number): string {
  if (!Number.isFinite(s)) return '–';
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}
function mb(b: number): string {
  return `${(b / 1e6).toFixed(b < 1e7 ? 2 : 1)} MB`;
}

let wakeLock: { release(): Promise<void> } | null = null;
async function holdWake(on: boolean) {
  try {
    if (on && !wakeLock) {
      const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
      wakeLock = (await wl?.request('screen')) ?? null;
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    wakeLock = null;
  }
}

// ---- screen -----------------------------------------------------------------------------------------
export function RecordCalibration({ navigate }: { navigate: (to: string) => void }) {
  const { run, view } = useRun();
  const st = useController();
  const { controller } = useServices();
  const settings = useSettings();
  const streaming = st.muse.state === 'streaming';
  const busy = st.muse.state === 'requesting' || st.muse.state === 'connecting' || st.muse.state === 'starting' || st.muse.state === 'reconnecting';
  const recording = view && view.phase !== 'done';

  useEffect(() => {
    void holdWake(!!recording);
  }, [recording]);

  const start = (p: ProtocolDef) => {
    const info = controller.linkInfo();
    const r = new CalibrationRun(
      scaleProtocol(p, timeScale()),
      {
        subscribeInput: (fn) => controller.subscribeInput(fn),
        arrivalNowUs: () => controller.arrivalNowUs(),
        museLinkConfig: () => controller.museLinkConfig(),
      },
      {
        deviceName: info.name,
        firmware: info.firmware,
        hardware: info.hardware,
        simulated: controller.simulating,
        mainsHz: settings.mains === 'auto' ? null : settings.mains,
        appVersion: APP_VERSION,
      },
      getStore(),
    );
    r.onTransition = () => {
      try {
        navigator.vibrate?.(60);
      } catch {
        /* no haptics */
      }
    };
    setActive(r);
    r.start();
  };

  return (
    <div className="rec">
      <PageHeader title="Record calibration session" sub="Raw headset data with timed markers, saved on this device for tuning the engine." />
      {view && run ? (
        <RunPanel run={run} view={view} onClose={() => setActive(null)} />
      ) : (
        <>
          {!streaming ? (
            <div className="rec-connect">
              <p>{busy ? 'Connecting to the headset…' : 'Connect your Muse first. The recorder writes exactly what it sends.'}</p>
              <div className="rec-actions">
                <Button variant="primary" disabled={!st.bluetooth || busy} onClick={() => controller.connectMuse().catch(() => {})}>
                  Connect headset
                </Button>
                <Button disabled={busy} onClick={() => controller.connectMuse({ simulate: true }).catch(() => {})}>
                  Use the simulator
                </Button>
              </div>
              {!st.bluetooth ? <Note tone="warn">This browser has no Bluetooth. Use Chrome on Android or Windows, or try the simulator.</Note> : null}
            </div>
          ) : (
            <p className="rec-linked">
              <span className="rec-dot ok" aria-hidden="true" /> {st.muse.name ?? 'Headset'} connected
              {controller.simulating ? ' (simulator: its recording is marked as simulated)' : ''}
              {st.muse.battery !== null ? ` · battery ${Math.round(st.muse.battery)}%` : ''}
            </p>
          )}
          {streaming && !controller.simulating ? (
            st.strap.state === 'streaming' || st.strap.state === 'reconnecting' ? (
              <p className="rec-linked" data-testid="rec-strap">
                <span className="rec-dot ok" aria-hidden="true" /> {st.strap.name ?? 'Chest strap'} connected: its heartbeats{/^Polar/i.test(st.strap.name ?? '') ? ' and ECG' : ''} are recorded too
                {st.strap.battery !== null ? ` · battery ${Math.round(st.strap.battery)}%` : ''}
              </p>
            ) : (
              <div className="rec-actions">
                <Button size="small" variant="ghost" disabled={!st.bluetooth || st.strap.state === 'connecting'} onClick={() => controller.connectStrap().catch(() => {})} data-testid="rec-connect-strap">
                  {st.strap.state === 'connecting' ? 'Connecting the chest strap…' : '+ Connect chest strap (optional)'}
                </Button>
              </div>
            )
          ) : null}
          <h2 className="rec-h2">Choose a protocol</h2>
          <div className="train-list">
            {PROTOCOLS.map((p) => (
              <button key={p.id} type="button" className="train-row" disabled={!streaming || st.link?.kind !== 'live'} onClick={() => start(p)} data-testid={`rec-${p.id}`}>
                <Icon name={p.id === 'breath_6bpm' ? 'heart' : p.id === 'artifacts_math' ? 'signal' : p.id === 'free' ? 'discover' : 'depths'} />
                <span>
                  <strong>{p.title}{Number.isFinite(p.duration_s) ? ` · ${Math.round(p.duration_s / 60)} min` : ''}</strong>
                  <small>{p.line}</small>
                </span>
                <span className="chev" aria-hidden="true">›</span>
              </button>
            ))}
          </div>
          <p className="small dim">
            Before you start: sit comfortably, put your phone on silent and keep the screen on. The recorder settles for 30 seconds of stillness first. Record all three protocols, then export the three files.
          </p>
          <Saved />
          <p className="small dim"><button type="button" className="rec-link" onClick={() => navigate('lab')}>‹ Back to Lab</button></p>
        </>
      )}
    </div>
  );
}

const HSI_TEXT: Record<string, string> = { '1': 'good', '2': 'fair', '4': 'poor' };
function Contact({ values }: { values: Record<string, HsiValue> }) {
  return (
    <div className="rec-contact" aria-label="Sensor contact, derived from the raw signal">
      {Object.entries(values).map(([ch, v]) => (
        <span key={ch} className={`rec-chip q${v ?? 0}`}>
          <b>{ch}</b> {v === null ? 'no data' : HSI_TEXT[String(v)]}
        </span>
      ))}
    </div>
  );
}

function Pacer({ view, run }: { view: RunView; run: CalibrationRun }) {
  const pacer = run.protocol.pacer;
  if (!pacer || view.block?.block !== pacer.block) return null;
  const cycle = pacer.in_s + pacer.out_s;
  const t = (view.elapsedS - view.block.start_s) % cycle;
  const inhale = t < pacer.in_s;
  const x = inhale ? t / pacer.in_s : 1 - (t - pacer.in_s) / pacer.out_s;
  const ease = 0.5 - 0.5 * Math.cos(Math.PI * x);
  return (
    <div className="rec-pacer" aria-live="off">
      <div className="rec-pacer-ring" style={{ transform: `scale(${0.45 + 0.55 * ease})` }} />
      <span>{inhale ? 'In' : 'Out'}</span>
    </div>
  );
}

function RunPanel({ run, view, onClose }: { run: CalibrationRun; view: RunView; onClose: () => void }) {
  const total = run.protocol.duration_s;
  if (view.phase === 'settle') {
    return (
      <div className="rec-stage">
        <p className="rec-kicker">{run.protocol.title} · settling</p>
        <div className="rec-count" aria-live="polite">{view.settleLeftS}</div>
        <p className="rec-line">
          {view.still === null ? 'Waiting for movement data…' : view.still ? 'Still. Keep resting comfortably.' : 'Moving. The countdown pauses until you are still.'}
        </p>
        <Contact values={view.contact.values} />
        <p className="small dim">Recording starts after 30 seconds of stillness. Contact is derived from the raw signal (the Muse does not send its own).</p>
        <div className="rec-actions">
          <Button onClick={() => run.skipSettle()}>Start now</Button>
          <Button onClick={() => void run.stop().then(onClose)}>Cancel</Button>
        </div>
      </div>
    );
  }
  if (view.phase === 'recording') {
    const b = view.block;
    const left = b ? b.end_s - view.elapsedS : Number.isFinite(total) ? total - view.elapsedS : NaN;
    return (
      <div className="rec-stage" data-block={b?.block ?? 'free'}>
        <p className="rec-kicker">
          <span className="rec-dot rec" aria-hidden="true" /> Recording · {fmt(view.elapsedS)}{Number.isFinite(total) ? ` of ${fmt(total)}` : ''}
        </p>
        <h2 className="rec-block">{b?.title ?? (Number.isFinite(total) ? 'Finishing' : 'Free recording')}</h2>
        {b ? <p className="rec-line">{b.line}</p> : null}
        <Pacer view={view} run={run} />
        {view.cue && !run.protocol.pacer ? <p className="rec-cue" key={`${view.cue.atS}`}>{view.cue.text}</p> : null}
        {Number.isFinite(left) ? <p className="rec-left">{fmt(left)} left in this part{view.nextBlock ? ` · next: ${view.nextBlock.title}` : ''}</p> : null}
        <Button variant="primary" size="big" block onClick={() => run.flag()} data-testid="rec-flag">
          Flag artifact
        </Button>
        <Contact values={view.contact.values} />
        <p className="rec-stats small dim">
          {view.packets.toLocaleString()} packets · {view.dropped} lost · {mb(view.bytes)} · {view.flags} flags
          {view.battery !== null ? ` · battery ${Math.round(view.battery)}%` : ''}
        </p>
        {view.storageError ? <Note tone="bad">Saving failed: {view.storageError}</Note> : null}
        <div className="rec-actions">
          <Button onClick={() => void run.stop()}>Stop recording</Button>
        </div>
      </div>
    );
  }
  return <Finished run={run} view={view} onClose={onClose} />;
}

function Finished({ run, view, onClose }: { run: CalibrationRun; view: RunView; onClose: () => void }) {
  const [msg, setMsg] = useState<string | null>(null);
  if (!run.name) {
    return (
      <div className="rec-stage">
        <p className="rec-line">Cancelled. Nothing was recorded.</p>
        <Button onClick={onClose}>Back</Button>
      </div>
    );
  }
  return (
    <div className="rec-stage">
      <p className="rec-kicker">{view.ended === 'complete' ? 'Recording complete' : 'Recording stopped early'}</p>
      <h2 className="rec-block">{view.fileName}</h2>
      <p className="rec-line">
        {fmt(view.elapsedS)} · {view.packets.toLocaleString()} packets · {view.dropped} lost · {mb(view.bytes)} · {view.flags} flags
      </p>
      <div className="rec-actions">
        <Button variant="primary" onClick={() => void exportRec(run.name!, false, setMsg)}>Export .muse.jsonl</Button>
        <Button onClick={() => void exportRec(run.name!, true, setMsg)}>Export compressed (.gz)</Button>
        <Button onClick={onClose}>Done</Button>
      </div>
      {msg ? <p className="small dim" role="status">{msg}</p> : null}
    </div>
  );
}

async function exportRec(name: string, gz: boolean, setMsg: (s: string) => void) {
  try {
    const blob = await getStore().blob(name);
    if (gz) {
      const z = await gzipBlob(blob);
      if (!z) {
        setMsg('This browser cannot compress; exporting the plain file instead.');
        downloadBlob(blob, `${name}.muse.jsonl`);
        return;
      }
      downloadBlob(z, `${name}.muse.jsonl.gz`);
      setMsg(`Saved ${name}.muse.jsonl.gz (${mb(z.size)}).`);
    } else {
      downloadBlob(blob, `${name}.muse.jsonl`);
      setMsg(`Saved ${name}.muse.jsonl (${mb(blob.size)}).`);
    }
  } catch (e) {
    setMsg(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function Saved() {
  const [list, setList] = useState<SavedRecording[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const s = useMemo(() => getStore(), []);
  useEffect(() => {
    let alive = true;
    s.list().then((l) => alive && setList(l)).catch(() => alive && setList([]));
    return () => {
      alive = false;
    };
  }, [s, tick]);
  if (!list || list.length === 0) return null;
  return (
    <section className="rec-saved">
      <h2 className="rec-h2">Saved on this device</h2>
      {!s.persistent ? <Note tone="warn">This browser keeps recordings only until the page closes. Export each one right away.</Note> : null}
      <ul>
        {list.map((r) => (
          <li key={r.name}>
            <span>
              <strong>{r.name}.muse.jsonl</strong>
              <small>{mb(r.bytes)}{r.complete ? '' : ' · ended without a footer (interrupted); everything up to the break is kept'}</small>
            </span>
            <span className="rec-actions">
              <Button size="small" onClick={() => void exportRec(r.name, false, setMsg)}>Export</Button>
              <Button size="small" onClick={() => void exportRec(r.name, true, setMsg)}>.gz</Button>
              <Button size="small" onClick={() => void s.remove(r.name).then(() => setTick((t) => t + 1))}>Delete</Button>
            </span>
          </li>
        ))}
      </ul>
      {msg ? <p className="small dim" role="status">{msg}</p> : null}
    </section>
  );
}
