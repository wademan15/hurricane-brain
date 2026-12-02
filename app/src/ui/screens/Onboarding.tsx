/**
 * First run. Two beats, almost no reading:
 *  1. Hello: the logo over the golden field (it answers your finger), and one tap to begin.
 *  2. Wake the headset: one button. Once it streams, the field lights from your own spectrum,
 *     the four sensors light from their measured contact, and a ring fills while the fit holds.
 *     Then "Dive in" starts a free session.
 * The wellness, safety and privacy notes are one small link away, and always in Learn.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type MouseEvent as RMouseEvent } from 'react';
import logo from '../../assets/cohereah-logo-on-dark.svg';
import type { SafetyFlag } from '../../training';
import { PRIVACY_SENTENCE, SAFETY_QUESTIONS } from '../copy';
// Consent: the wellness note sits behind the small link here, and lives in Learn afterwards.
import { WELLNESS } from '../../learn/content';
import { GoldenField, fieldEnergy, type FieldPointer } from '../components/GoldenField';
import { GoldenTuner, type TunerHit } from '../components/GoldenTuner';
import { HeadsetLogDialog, useLongPress } from '../components/HeadsetLog';
import { BLUETOOTH_OFF_TEXT } from '../../device';
import { Headband, type PadState } from '../components/Headband';
import { RawTraces, TRACE_LABEL } from '../components/RawTraces';
import { TRAINING_PARAMS } from '../../training';
import type { ChannelQuality } from '../../engine/frames';
import { muscleOk, spectrumMeasured, useFitHold } from '../state/fit';
import { useController, useServices, useSettings } from '../state/app';
import { useStarter } from '../state/start';
import { useRoute } from '../state/router';
import './onboarding.css';

/** What each thing is, for Info mode: tap (i), then tap anything. Plain words, no lecture. */
const INFO: Record<string, string> = {
  logo: 'Cohereah, said co-HERE-ah. The gold point in the O is you, here, now.',
  field: 'Points laid out on the golden angle, like a sunflower head. Before the headset it follows your finger. With the headset on, each ring stands for a frequency, slow in the middle and fast at the edge, and brighter rings are where your signal stands above its background right now.',
  rings: 'Two rhythms, drawn as two rings. When the outer one runs 1.618 times the inner, they sit in golden ratio alignment and bloom gold. At 2 times it is an octave, in violet. Cohereah listens for both in your brainwaves, live.',
  slider: 'Slide to change the ratio between the two rhythms, and hear it. The φ mark is the golden ratio, 2 is the octave.',
  band: 'Your Muse 2, seen from above as you wear it. Each of the four sensors lights gold when it measures good skin contact, and the line under the band fills while all four hold.',
  traces: 'The raw signal from each sensor, live, the last three seconds. A steady wavy line is good. A thick fuzzy band means the pad is lifted; a flat line means it reads nothing; a spike on the brow rows is a blink.',
  sensor_front: 'Forehead sensors sit just above your brows. They turn gold on good skin contact. Blinks and frowns show up here, so keep a soft face.',
  sensor_back: 'Ear sensors rest on the bone behind each ear. Tuck hair away. Glasses arms can lift them; slide them under the band.',
  connect: 'Close the Muse phone app first, or it keeps the headset to itself. Hold the Muse button until its lights move, then pick it in Chrome’s list. Don’t pair it in system settings.',
  dive: 'Starts a free session. Your rhythms become a moving picture and a gentle sound. Close your eyes whenever you like.',
  device: 'Your headset’s name, battery and firmware, as it reports them.',
};

const SENSORS = ['TP9', 'AF7', 'AF8', 'TP10'];

type Fault = { name: string; rank: number; text: string; settling: boolean };

/** What is wrong with one sensor, from the engine's measured fields (Muse device engineer, finding 5). */
export function faultOf(q: ChannelQuality, maxEmgDb: number): Fault | null {
  const where = TRACE_LABEL[q.name] ?? q.name;
  const lower = where.toLowerCase();
  if (q.usable) return muscleOk(q, maxEmgDb) ? null : { name: q.name, rank: 1, text: 'Soften your jaw and forehead', settling: false };
  if (q.why === 'warming_up') return { name: q.name, rank: 0, text: `${where} is settling`, settling: true };
  if ((q.railed ?? 0) > 0.1 || (q.mains_uv ?? 0) > 50) return { name: q.name, rank: 4, text: `Press the ${lower} pad onto skin`, settling: false };
  if (q.sd_uv !== null && q.sd_uv < 1) return { name: q.name, rank: 4, text: `${where} pad reads nothing: check it touches skin`, settling: false };
  if (q.sd_uv !== null && q.sd_uv > 100) return { name: q.name, rank: 3, text: `${where}: move hair aside, then hold still`, settling: false };
  if (q.why === 'gap' || q.why === 'no_data') return { name: q.name, rank: 2, text: 'Bring the headset a little closer', settling: false };
  return { name: q.name, rank: 2, text: 'Be still for a moment', settling: false };
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function Onboarding({ onDone }: { onDone: () => void }) {
  const { settings, profile, controller } = useServices();
  const st = useController();
  const cfg = useSettings();
  const { navigate } = useRoute();
  const { startNow } = useStarter(navigate);
  const [beat, setBeat] = useState<'hello' | 'tune' | 'connect'>(() => (profile.get() ? 'connect' : 'hello'));
  const [safety, setSafety] = useState<Partial<Record<SafetyFlag, boolean>>>(() => ({ ...(profile.get()?.safety ?? {}) }));
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pointer, setPointer] = useState<FieldPointer | null>(null);
  const [found, setFound] = useState<TunerHit>(null);
  const [infoMode, setInfoMode] = useState(false);
  const [infoText, setInfoText] = useState<string | null>(null);
  const [foundPhi, setFoundPhi] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  // A long press on the info button opens the headset log (for sending back a failed first contact).
  const [logOpen, setLogOpen] = useState(false);
  const infoPress = useLongPress(() => setLogOpen(true));
  const tunerVoice = useMemo(() => ({
    start: () => controller.getAudio().start({ fadeS: 0.8 }),
    tuner: (c: { ratio: number; phi: number; octave: number } | null) => controller.getAudio().tuner(c),
  }), [controller]);


  useEffect(() => {
    document.title = 'Cohereah';
  }, []);

  // Headset state
  const tolerance = TRAINING_PARAMS.fitHoldToleranceS * (cfg.fitHoldS / 10);
  const { slow, hold, good } = useFitHold(cfg.fitHoldS, cfg.fitCheck.maxEmgDb, tolerance, true);
  const streaming = st.muse.state === 'streaming';
  const connecting = ['requesting', 'connecting', 'starting'].includes(st.muse.state);
  const energy = useMemo(() => (streaming ? fieldEnergy(slow?.spectra) : null), [slow, streaming]);
  const quality: Record<string, ChannelQuality> = Object.fromEntries((slow?.quality ?? []).map((q) => [q.name, q]));
  const progress = good ? 1 : Math.min(1, hold.goodForS / Math.max(1, cfg.fitHoldS));
  const faults = SENSORS.map((n) => (quality[n] ? faultOf(quality[n], cfg.fitCheck.maxEmgDb) : null)).filter((f): f is Fault => !!f).sort((x, y) => y.rank - x.rank);
  const toFix = faults.filter((f) => !f.settling && f.rank >= 2);
  const pads: Record<string, PadState> = Object.fromEntries(SENSORS.map((n) => {
    const q = quality[n];
    return [n, !q || q.why === 'warming_up' || q.why === 'no_data' ? 'unknown' : q.usable ? 'ok' : 'bad'];
  }));
  // Fit time on the engine's own clock, from the first measured frame of this connection.
  const firstT = useRef<number | null>(null);
  if (!streaming) firstT.current = null;
  else if (slow && firstT.current === null) firstT.current = slow.t;
  const fitFor = slow && firstT.current !== null ? slow.t - firstT.current : null;

  const hint = (() => {
    if (!streaming) return null;
    if (!slow || !slow.quality.length) return 'Finding you…';
    if (good) return 'There you are.';
    if (toFix.length === SENSORS.length && toFix.every((f) => f.rank >= 4)) return 'Put the headset on';
    if (toFix.length >= 2) return `${toFix.length} sensors to fix`;
    if (faults.length) return faults[0].text;
    if (!spectrumMeasured(slow)) return 'Be still. Soft jaw.';
    return 'Finding you…';
  })();
  const subHint = streaming && !good && toFix.length >= 2 && toFix.length < SENSORS.length ? toFix[0].text : null;

  // Once the fit has held, a few more measured seconds of it carry you straight in.
  const autoGo = useRef(false);
  useEffect(() => {
    if (!good || autoGo.current || busy || infoMode || sheet) return;
    if (hold.goodForS >= cfg.fitHoldS + 3) {
      autoGo.current = true;
      void finish(true);
    }
  });

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!profile.get()) {
        const seed = crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;
        await profile.create({ name: 'Me', ageGroup: null, safety, questionnaire: null }, new Date(), seed);
      }
      setBeat('tune');
    } catch (e) {
      setError(`Could not save on this device: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const saveSafety = async (next: Partial<Record<SafetyFlag, boolean>>) => {
    setSafety(next);
    const p = profile.get();
    if (p) await profile.put({ ...p, safety: next });
  };

  const finish = async (dive: boolean) => {
    setBusy(true);
    setError(null);
    try {
      settings.update({ onboarded: true, photoNoticeSeen: true });
      if (dive) await startNow({ kind: 'free', first: true });
      else {
        navigate('home');
        onDone();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      navigate('home');
    } finally {
      setBusy(false);
    }
  };

  // Info mode: a tap on anything marked with data-info explains it instead of doing it.
  const infoCapture = (e: RMouseEvent | RPointerEvent) => {
    if (!infoMode) return;
    const el = (e.target as Element).closest('[data-info]');
    if (!el || el.closest('.ob-infobar')) return;
    e.preventDefault();
    e.stopPropagation();
    setInfoText(INFO[(el as HTMLElement).dataset.info ?? ''] ?? null);
  };

  const track = (e: RPointerEvent) => {
    const r = stage.current?.getBoundingClientRect();
    if (!r) return;
    setPointer({ x: e.clientX - r.left, y: e.clientY - r.top });
  };

  return (
    <main className={`ob ${found === 'phi' ? 'ob-phi' : found === 'octave' ? 'ob-oct' : ''}`} data-beat={beat} data-info-mode={infoMode ? 'on' : undefined} onClickCapture={infoCapture} onPointerDownCapture={infoCapture}>
      <div
        className="ob-stage"
        data-info="field"
        ref={stage}
        onPointerMove={track}
        onPointerDown={track}
        onPointerLeave={() => setPointer(null)}
        onPointerUp={(e) => { if (e.pointerType !== 'mouse') setPointer(null); }}
        onPointerCancel={() => setPointer(null)}
      >
        <GoldenField pointer={pointer} energy={energy} />
      </div>

      <div className="ob-content">
        <h1 className="ob-logo" data-info="logo">
          <img src={logo} alt="Cohereah" />
        </h1>

        {beat === 'hello' ? (
          <form
            className="ob-panel"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy) void save();
            }}
          >
            <div className="ob-mid">
              <p className="ob-tag">See your mind. Hear it.</p>
            </div>
            <div className="ob-actions">
              <button type="submit" className="ob-go" disabled={busy}>
                Begin
              </button>
            </div>
          </form>
        ) : beat === 'tune' ? (
          <div className="ob-panel">
            <div className="ob-mid">
              <p className="ob-tag">
                {foundPhi ? 'That glow is golden ratio alignment.' : 'Slide. Find the golden ratio.'}
              </p>
              <GoldenTuner
                info
                voice={cfg.soundOn ? tunerVoice : null}
                onHit={(h) => {
                  setFound(h);
                  if (h === 'phi') setFoundPhi(true);
                }}
              />
            </div>
            <div className="ob-actions">
              <button type="button" className={`ob-go ${foundPhi ? '' : 'ob-go-quiet'}`} onClick={() => setBeat('connect')}>
                {foundPhi ? 'Now find it in you' : 'Skip'}
              </button>
            </div>
          </div>
        ) : (
          <div className="ob-panel ob-connect">
            <div className="ob-mid">
              <div className="ob-head" data-testid="ob-head" data-info="band">
                <Headband pads={pads} progress={progress} labels={!streaming} infoFor={(n) => (n.startsWith('TP') ? 'sensor_back' : 'sensor_front')} />
              </div>
              {streaming ? <RawTraces pads={pads} /> : null}
            </div>
            <div className="ob-actions">
              <p className="ob-tag" aria-live="polite">
                {!st.bluetooth
                  ? 'This browser cannot reach a headset. Use Chrome on Android, Windows or Mac, with Bluetooth on.'
                  : streaming
                    ? hint
                    : connecting
                      ? 'Pick your Muse in the list.'
                      : st.bluetoothOff
                        ? BLUETOOTH_OFF_TEXT
                        : 'Close the Muse app. Hold the Muse button until the lights move.'}
              </p>
              <p className="ob-small" aria-live="polite">
                {streaming
                  ? (subHint ?? (fitFor !== null && !good ? `Fit ${clock(fitFor)}` : '\u00a0'))
                  : st.bluetooth
                    ? connecting
                      ? 'Brow pads just above your eyebrows. Ear pads behind your ears.'
                      : 'Then put it on.'
                    : '\u00a0'}
              </p>
              {!st.bluetooth ? (
                <button type="button" className="ob-go" disabled={busy} onClick={() => void finish(false)}>
                  Look around
                </button>
              ) : streaming ? (
                <button type="button" className="ob-go" data-info="dive" disabled={busy || !(good || st.engine === 'ready')} onClick={() => void finish(true)}>
                  {good ? 'Dive in' : 'Start now'}
                </button>
              ) : (
                <button
                  type="button"
                  className="ob-go"
                  data-info="connect"
                  disabled={!st.bluetooth || connecting || busy}
                  onClick={() => {
                    setError(null);
                    controller.connectMuse().catch(() => {});
                  }}
                >
                  {connecting ? 'Connecting…' : 'Connect headset'}
                </button>
              )}
              {st.notice && !streaming ? <p className="ob-small ob-warn">{st.notice}</p> : null}
              {streaming ? (
                <p className="ob-device" data-info="device" data-testid="ob-device">
                  {[st.muse.name, st.muse.battery !== null ? `battery ${Math.round(st.muse.battery)}%` : null, st.muse.firmware ? `fw ${st.muse.firmware}` : null].filter(Boolean).join(' · ')}
                </p>
              ) : null}
              {st.bluetooth ? (
                <button type="button" className="ob-link" disabled={busy} data-testid="ob-tune-in" onClick={() => { settings.update({ onboarded: true, photoNoticeSeen: true }); navigate('first-contact'); }}>
                  Tune in step by step
                </button>
              ) : null}
              {st.bluetooth ? (
                <button type="button" className="ob-link" disabled={busy} onClick={() => void finish(false)}>
                  Explore
                </button>
              ) : null}
            </div>
          </div>
        )}

        {error ? <p className="ob-small ob-warn" role="alert">{error}</p> : null}
      </div>

      <button
        type="button"
        className="ob-i"
        aria-label={infoMode ? 'Leave info mode' : 'Info mode: tap anything to learn what it is'}
        aria-pressed={infoMode}
        {...infoPress.handlers}
        onClick={() => {
          if (infoPress.consumeClick()) return;
          setInfoMode(!infoMode);
          setInfoText(null);
        }}
      >
        i
      </button>
      {infoMode ? (
        <div className="ob-infobar" role="status" aria-live="polite" onClick={() => setInfoText(null)}>
          {infoText ?? 'Tap anything to see what it is.'}
          {infoText ? null : (
            <button type="button" className="ob-care" onClick={(e) => { e.stopPropagation(); setSheet(true); }}>
              Privacy and care
            </button>
          )}
        </div>
      ) : null}

      {logOpen ? <HeadsetLogDialog onClose={() => setLogOpen(false)} /> : null}

      {sheet ? (
        <div className="ob-sheet" role="dialog" aria-modal="true" aria-label="Privacy and care">
          <div className="ob-sheet-inner">
            <h2>Privacy and care</h2>
            <p>{WELLNESS}</p>
            <p>{PRIVACY_SENTENCE}</p>
            <p className="ob-small">Safety notes and the science are in Learn, any time.</p>
            <fieldset>
              <legend>Does any of this apply? It only changes which techniques are offered.</legend>
              {SAFETY_QUESTIONS.map((q) => (
                <label key={q.flag} className="ob-check">
                  <input type="checkbox" checked={!!safety[q.flag]} onChange={(e) => void saveSafety({ ...safety, [q.flag]: e.target.checked })} />
                  <span>{q.text}</span>
                </label>
              ))}
            </fieldset>
            <button type="button" className="ob-go" onClick={() => setSheet(false)}>Done</button>
          </div>
        </div>
      ) : null}
    </main>
  );
}
