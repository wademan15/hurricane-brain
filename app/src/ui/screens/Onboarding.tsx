/**
 * First run. Two beats, almost no reading:
 *  1. Hello: the logo over the golden field (it answers your finger), one question: your age.
 *  2. Wake the headset: one button. Once it streams, the field lights from your own spectrum,
 *     the four sensors light from their measured contact, and a ring fills while the fit holds.
 *     Then "Dive in" starts a free session.
 * The wellness, safety and privacy notes are one small link away, and always in Learn.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type MouseEvent as RMouseEvent } from 'react';
import logo from '../../assets/cohereah-logo-on-dark.svg';
import type { AgeGroup } from '../../storage';
import type { SafetyFlag } from '../../training';
import { GENERAL_SAFETY, PHOTOSENSITIVITY, PRIVACY_SENTENCE, SAFETY_QUESTIONS } from '../copy';
// Consent: the wellness note sits behind the small link here, and lives in Learn afterwards.
import { WELLNESS } from '../../learn/content';
import { GoldenField, fieldEnergy, type FieldPointer } from '../components/GoldenField';
import { GoldenTuner, type TunerHit } from '../components/GoldenTuner';
import { muscleOk, useFitHold } from '../state/fit';
import { useController, useServices, useSettings } from '../state/app';
import { useStarter } from '../state/start';
import { useRoute } from '../state/router';
import './onboarding.css';

/** Age in years to the app's age group. Under 13 is a child, 13 to 17 a teen. */
export function ageGroupOf(age: number | null): AgeGroup | null {
  if (age === null || !Number.isFinite(age)) return null;
  if (age < 13) return 'child';
  if (age < 18) return 'teen';
  return 'adult';
}

const WHERE: Record<string, string> = { TP9: 'left ear', AF7: 'left forehead', AF8: 'right forehead', TP10: 'right ear' };
/** What each thing is, for Info mode: tap (i), then tap anything. Plain words, no lecture. */
const INFO: Record<string, string> = {
  logo: 'Cohereah, said co-HERE-ah. The gold point in the O is you, here, now.',
  field: 'Points laid out on the golden angle, like a sunflower head. Before the headset it follows your finger. With the headset on, each ring is one of your brain’s rhythms: slow ones in the middle, fast ones at the edge. Brighter means that rhythm is standing out right now.',
  age: 'Your age tunes the experience. Under 13 gets the kids’ view, with a grown-up helping. It stays on this device.',
  rings: 'Two rhythms, drawn as two rings. When the outer one runs 1.618 times the inner, they sit in golden ratio alignment and bloom gold. At 2 times it is an octave, in violet. Cohereah listens for both in your brainwaves, live.',
  slider: 'Slide to change the ratio between the two rhythms, and hear it. The φ mark is the golden ratio, 2 is the octave.',
  band: 'Your Muse, seen from above. The arc fills gold while every sensor holds good contact.',
  sensor_front: 'Forehead sensors sit just above your brows. They turn gold on good skin contact. Blinks and frowns show up here, so keep a soft face.',
  sensor_back: 'Ear sensors rest on the bone behind each ear. Tuck hair away. Glasses arms can lift them; slide them under the band.',
  connect: 'Switch the Muse on, close the Muse phone app, then pick your headset in Chrome’s list. Nothing is paired in system settings.',
  dive: 'Starts a free session. Your rhythms become a moving picture and a gentle sound. Close your eyes whenever you like.',
  fine: 'Safety, privacy and the health questions. Everything stays on this device.',
};

const SENSORS: { name: string; x: number; y: number }[] = [
  { name: 'TP9', x: 14, y: 62 },
  { name: 'AF7', x: 34, y: 22 },
  { name: 'AF8', x: 66, y: 22 },
  { name: 'TP10', x: 86, y: 62 },
];

export function Onboarding({ onDone }: { onDone: () => void }) {
  const { settings, profile, controller } = useServices();
  const st = useController();
  const cfg = useSettings();
  const { navigate } = useRoute();
  const { startNow } = useStarter(navigate);
  const [beat, setBeat] = useState<'hello' | 'tune' | 'connect'>(() => (profile.get() ? 'connect' : 'hello'));
  const [ageText, setAgeText] = useState('');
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

  const age = ageText.trim() === '' ? null : Number(ageText);
  const ageOk = age === null || (Number.isInteger(age) && age >= 3 && age <= 120);
  const kid = ageGroupOf(age) === 'child' || profile.get() !== null && (cfg.profileInfo[profile.get()!.userId]?.ageGroup === 'child');

  useEffect(() => {
    document.title = 'Cohereah';
  }, []);

  // Headset state
  const { slow, hold, good } = useFitHold(cfg.fitHoldS, cfg.fitCheck.maxEmgDb);
  const streaming = st.muse.state === 'streaming';
  const connecting = ['requesting', 'connecting', 'starting'].includes(st.muse.state);
  const energy = useMemo(() => (streaming ? fieldEnergy(slow?.spectra) : null), [slow, streaming]);
  const quality = Object.fromEntries((slow?.quality ?? []).map((q) => [q.name, q]));
  const progress = good ? 1 : Math.min(1, hold.goodForS / Math.max(1, cfg.fitHoldS));

  const hint = (() => {
    if (!streaming) return null;
    if (!slow || !slow.quality.length) return 'Listening…';
    const bad = slow.quality.find((q) => !q.usable);
    if (bad) {
      if (bad.why === 'bad_contact' || bad.why === 'no_data') return `Press the ${WHERE[bad.name] ?? bad.name} sensor onto skin`;
      if (bad.why === 'gap') return 'Bring the headset closer';
      return 'Be still. Soft jaw.';
    }
    if (slow.quality.some((q) => !muscleOk(q, cfg.fitCheck.maxEmgDb))) return 'Soften your jaw and forehead';
    return good ? null : 'Hold still…';
  })();

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!profile.get()) {
        const seed = crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;
        await profile.create({ name: 'Me', ageGroup: ageGroupOf(age), safety, questionnaire: null }, new Date(), seed);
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
      if (dive) await startNow({ kind: 'free' });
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
    <main className={`ob ${kid ? 'ob-kid' : ''} ${found === 'phi' ? 'ob-phi' : found === 'octave' ? 'ob-oct' : ''}`} data-beat={beat} data-info-mode={infoMode ? 'on' : undefined} onClickCapture={infoCapture} onPointerDownCapture={infoCapture}>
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
        <GoldenField pointer={pointer} energy={energy} kid={kid} />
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
              if (ageOk && !busy) void save();
            }}
          >
            <p className="ob-tag">See your mind. Hear it.</p>
            <label className="ob-age" data-info="age">
              <span>How old are you?</span>
              <input
                type="number"
                inputMode="numeric"
                min={3}
                max={120}
                placeholder="Age"
                value={ageText}
                aria-invalid={!ageOk}
                onChange={(e) => setAgeText(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))}
              />
            </label>
            <button type="submit" className="ob-go" disabled={!ageOk || busy}>
              Let’s go
            </button>
          </form>
        ) : beat === 'tune' ? (
          <div className="ob-panel">
            <p className="ob-tag">
              {foundPhi ? 'That glow is golden ratio alignment.' : 'Slide. Find the golden ratio.'}
            </p>
            <GoldenTuner
              info
              onHit={(h) => {
                setFound(h);
                if (h === 'phi') setFoundPhi(true);
              }}
            />
            <button type="button" className={`ob-go ${foundPhi ? '' : 'ob-go-quiet'}`} onClick={() => setBeat('connect')}>
              {foundPhi ? 'Now find it in you' : 'Skip'}
            </button>
          </div>
        ) : (
          <div className="ob-panel">
            <div className="ob-head" data-testid="ob-head" data-info="band" aria-hidden={!streaming}>
              <svg viewBox="0 0 100 80" className="ob-band" role="img" aria-label="Headband sensors">
                <path d="M10 66 C 10 10, 90 10, 90 66" className="ob-arc" />
                {progress > 0 ? <path d="M10 66 C 10 10, 90 10, 90 66" className="ob-arc-fill" pathLength={1} style={{ strokeDasharray: `${progress} 1` }} /> : null}
                {SENSORS.map((s) => {
                  const q = quality[s.name];
                  const state = !q || q.why === 'warming_up' || q.why === 'no_data' ? 'unknown' : q.usable ? 'ok' : 'bad';
                  return (
                    <g key={s.name} data-info={s.name.startsWith('TP') ? 'sensor_back' : 'sensor_front'} className={`ob-sensor ${state}`} data-sensor={s.name} data-state={state}>
                      <circle cx={s.x} cy={s.y} r={state === 'ok' ? 6.5 : 5} />
                      {!streaming ? <text x={s.x} y={s.y + 14} textAnchor="middle" className="ob-sensor-label">{s.name.startsWith('TP') ? 'behind ear' : 'forehead'}</text> : null}
                    </g>
                  );
                })}
              </svg>
            </div>
            <p className="ob-tag" aria-live="polite">
              {!st.bluetooth
                ? 'Open this in Chrome to reach your headset'
                : good
                  ? 'There you are.'
                  : streaming
                    ? hint
                    : connecting
                      ? 'Front pads just above your brows. Back pads behind your ears.'
                      : 'Switch on your Muse. Put it on.'}
            </p>
            {good || streaming ? (
              <button type="button" className="ob-go" data-info="dive" disabled={busy || !(good || st.engine === 'ready')} onClick={() => void finish(true)}>
                {good ? 'Dive in' : 'Dive in anyway'}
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
            <button type="button" className="ob-link" disabled={busy} onClick={() => void finish(false)}>
              {streaming ? 'Look around first' : 'Not now, look around'}
            </button>
          </div>
        )}

        {error ? <p className="ob-small ob-warn" role="alert">{error}</p> : null}
      </div>

      <button
        type="button"
        className="ob-i"
        aria-label={infoMode ? 'Leave info mode' : 'Info mode: tap anything to learn what it is'}
        aria-pressed={infoMode}
        onClick={() => {
          setInfoMode(!infoMode);
          setInfoText(null);
        }}
      >
        i
      </button>
      {infoMode ? (
        <div className="ob-infobar" role="status" aria-live="polite" onClick={() => setInfoText(null)}>
          {infoText ?? 'Tap anything to see what it is.'}
        </div>
      ) : null}

      <button type="button" className="ob-fine" data-info="fine" onClick={() => setSheet(true)}>
        Safety &amp; privacy
      </button>

      {sheet ? (
        <div className="ob-sheet" role="dialog" aria-modal="true" aria-label="Safety and privacy">
          <div className="ob-sheet-inner">
            <h2>Safety &amp; privacy</h2>
            <p>{WELLNESS}</p>
            <ul>{GENERAL_SAFETY.map((t) => <li key={t}>{t}</li>)}</ul>
            <ul>{PHOTOSENSITIVITY.map((t) => <li key={t}>{t}</li>)}</ul>
            <p>{PRIVACY_SENTENCE}</p>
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
