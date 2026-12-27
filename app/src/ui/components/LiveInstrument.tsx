/**
 * The live session: one screen, no scrolling, the same controls in the same places at every
 * density. Top: Stop, the time, the simulator scene, density and Info. Bottom: Sound and More.
 * Between them the look's own picture of the data:
 *
 * - layout 'top': the spectrum across the top, the state and numerals under it;
 * - layout 'dial': the cascade dial, with the state in its centre;
 * - layout 'gram': a full-bleed spectrogram with the numerals in the row under it, never on the plot.
 *
 * Calm shows the picture, one state word and the four sensor dots. Balanced adds the numerals and
 * the cascades. Full data adds the live waves, bands over time and heart. Golden ratio is always
 * shown beside octave, each with its own chance level (rule 3). Everything is drawn from engine
 * frames; a value not measured shows a dash.
 *
 * On a phone the screen is a set of pages you swipe between, instead of everything stacked: the
 * picture alone and large first, then the look's own cascade view, then waves and bands, then heart
 * and contact. Nothing is drawn over the picture.
 */
import { BreathLine } from './BreathLine';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { CascadeDial, Spectrogram, SpectrumView, startSpectrogram, stormForced, setStormForced, stormPicture, subscribeStormForced, subscribeStormPicture, type SpectrumTrace } from '../../viz';
import type { LiveLayout } from '../looks';
import { useAppearance, useController, useServices } from '../state/app';
import type { LiveSignal } from '../state/liveSignal';
import type { Approach } from '../session/approach';
import { BandHistory, ChainLine, EegTraces, HarmonyLine, HeartRow } from './DataDeck';
import { DensityToggle } from './Density';
import { InfoToggle } from './InfoMode';
import { PictureButton, PICTURES, usePicture } from './PicturePicker';
import { SimScenePicker } from './SimScene';
import { SoundMixer, type HoldingState } from './SoundMixer';
import { StateLights } from './StateLights';

const fmtHold = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const num = (v: number | null) => (v === null ? <span aria-label="not measured">–</span> : v.toFixed(2));

/** After this many seconds with no frames, the screen says the headset is lost (display only). */
export const LOST_AFTER_S = 3;
export const LOST_LONG_S = 30;
const STAGE_KEY = 'cohereah.stage';

/** Seconds since the last slow frame, counted while the session runs; 0 while frames arrive. */
export function useLostFor(sig: LiveSignal | null, running: boolean): number {
  const [since, setSince] = useState<number | null>(null);
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (sig || !running) setSince(null);
    else setSince((s) => s ?? performance.now());
  }, [sig, running]);
  useEffect(() => {
    if (since === null) return;
    const t = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(t);
  }, [since]);
  return since === null ? 0 : Math.max(0, (now - since) / 1000 + 2);
}

export type LiveView = 'calm' | 'balanced' | 'full';

export interface LiveInstrumentProps {
  sig: LiveSignal | null;
  /** The session's name; shown only beside the time at Balanced and Full data. */
  name: ReactNode;
  /** The elapsed time line, e.g. "2:31 of 10:00". */
  time: string;
  /** A training session's target: its name leads the readout, with how long it has held (measured). */
  target?: { name: string; holding: boolean; heldS: number; longestS?: number; measured: boolean; approach?: Approach | null; tint?: string } | null;
  /** A goal session's own line: learning your start and when sound can begin, then how close the goal is. */
  opening?: { word: string | null; line: string | null } | null;
  titleRef?: React.Ref<HTMLHeadingElement>;
  stop: ReactNode;
  soundOn: boolean | null;
  onSound: () => void;
  /** Calibration progress 0..1 while the calibration minute runs, else null. */
  tuning: number | null;
  /** Seconds without data while running (0 when data flows). */
  lostS: number;
  onReconnect: () => void;
  onEnd: () => void;
  /** Everything else (notices, rating sheet, actions) lives behind More. */
  more: ReactNode;
  /** Shown in place, above the picture (a rating request or the replay end). */
  urgent: ReactNode;
  view: LiveView;
  layout: LiveLayout;
  trace: SpectrumTrace;
  /** A light look: its Calm picture is the dial on paper rather than the storm's dark water. */
  light?: boolean;
  /** The Calm picture for the 'top' layout on dark looks (the storm). */
  picture: ReactNode;
  /** The session's start on the frame clock; earlier frames are ignored. Null for a replay. */
  tStart: number | null;
  /** Drawn over the picture at every density (the first session's cues and rings). */
  overlay?: ReactNode;
  /** A breath guide is running: show it. */
  breathing?: boolean;
  /** One more button in the bottom bar (Flow's quiet glow). */
  extra?: ReactNode;
}

function clampHolds(sig: LiveSignal, sinceS: number): LiveSignal {
  const c = (ch: LiveSignal['chains']['phi']) => (ch.heldS > sinceS ? { ...ch, heldS: Math.max(0, sinceS) } : ch);
  return { ...sig, chains: { phi: c(sig.chains.phi), oct: c(sig.chains.oct) } };
}

interface StateNow { word: string; cls: string; sub: string | null }

function stateOf(sig: LiveSignal | null, tStart: number | null): StateNow {
  const phi = sig?.chains.phi;
  const oct = sig?.chains.oct;
  const both = !!(phi?.locked && oct?.locked);
  // A hold never reaches back before this session started.
  const since = tStart !== null && sig ? Math.max(0, sig.t - tStart) : Infinity;
  const raw = both ? Math.min(phi!.heldS, oct!.heldS) : phi?.locked ? phi.heldS : oct?.locked ? oct.heldS : null;
  const held = raw === null ? null : Math.min(raw, since);
  const peaks = phi?.locked ? phi.peaks.length : oct?.locked ? oct.peaks.length : 0;
  const harm = sig?.harmony?.locked ? '  ·  in harmony' : '';
  if (held !== null) {
    return { word: both ? 'Both' : phi?.locked ? 'Golden' : 'Octave', cls: both ? 'both' : phi?.locked ? 'phi' : 'oct', sub: `${peaks} peak${peaks === 1 ? '' : 's'} · held ${fmtHold(held)}${harm}` };
  }
  if (!sig) return { word: '–', cls: '', sub: null };
  if (sig.harmony?.locked) return { word: 'Harmony', cls: 'harm', sub: `golden triplet locked · held ${fmtHold(Math.min(sig.harmony.heldS ?? 0, since))}` };
  return { word: 'Listening', cls: '', sub: sig.strongest ? `${sig.strongest.hz.toFixed(1)} Hz peak · ${Math.round(sig.strongest.db)} dB above background` : null };
}

/** A session with its own goal leads with that goal; an alignment that holds meanwhile keeps its place in the small text. */
function goalState(word: string, s: StateNow): StateNow {
  return { word, cls: '', sub: s.cls && s.sub ? `${s.word} · ${s.sub}` : s.sub };
}

/** Golden ratio and octave, each with its own chance by the same procedure. */
function RatioNums({ sig }: { sig: LiveSignal | null }) {
  const a = sig?.align;
  return (
    <div className="inst-nums" data-info="How closely your peaks line up, 0 to 1, for golden ratio and for octave. Under each, what random peaks reach by the same measure: above that is real alignment.">
      <div className="n phi"><b>{num(a?.phi ?? null)}</b><span>Golden ratio</span><em>chance {a?.chancePhi != null ? a.chancePhi.toFixed(2) : '–'}</em></div>
      <div className="n oct"><b>{num(a?.oct ?? null)}</b><span>Octave</span><em>chance {a?.chanceOct != null ? a.chanceOct.toFixed(2) : '–'}</em></div>
    </div>
  );
}

function Dots({ sig }: { sig: LiveSignal | null }) {
  const names = sig?.sensors.length ? sig.sensors : ['TP9', 'AF7', 'AF8', 'TP10'].map((name) => ({ name, usable: null as boolean | null }));
  return (
    <ul className="inst-dots" aria-label="Sensor contact" data-info="The four sensors, left ear to right ear: lit when that sensor's signal is clean enough to measure.">
      {names.map((s) => (
        <li key={s.name} className={s.usable === null ? 'nm' : s.usable ? 'ok' : 'bad'}>
          <span className="sr-only">{s.name}: {s.usable === null ? 'not measured' : s.usable ? 'good contact' : 'poor contact'}</span>
        </li>
      ))}
    </ul>
  );
}

const PHONE_Q = '(max-width: 899px)';
/** Which picture this device is showing, in plain words: the storm model or the older drawn spiral, and why. */
function PictureLine() {
  const pic = useSyncExternalStore(subscribeStormPicture, stormPicture, () => null);
  const forced = useSyncExternalStore(subscribeStormForced, stormForced, () => false);
  if (!pic) return null;
  const chip = pic.chip ? ` Graphics: ${pic.chip}.` : '';
  const text =
    pic.running === 'model'
      ? `Picture: storm model.${pic.kept === null ? '' : ` Keeping up with ${Math.round(pic.kept * 100)}% of session time${pic.coarse ? ', drawn coarser' : ''}.`}${pic.fps === null ? '' : ` ${Math.round(pic.fps)} frames a second.`}${chip}`
      : `Picture: older drawn spiral, not the storm model. Reason: ${pic.reason}.${chip}`;
  const hardwareBlock = pic.reason === 'no WebGL 2' || pic.reason === 'no float colour buffer';
  return (
    <div className="picture-line" data-testid="picture-line" data-running={pic.running}>
      <p className="small dim">{text}</p>
      {pic.running === 'fallback' && !hardwareBlock ? (
        <button type="button" className="btn small" onClick={() => setStormForced(true)}>Run the storm model anyway</button>
      ) : forced ? (
        <button type="button" className="btn small" onClick={() => setStormForced(false)}>Let the app choose again</button>
      ) : null}
    </div>
  );
}

/** What a session with its own goal is doing now: learning your start (and when sound can begin), or how close its goal is. */
function OpeningLine({ line }: { line: string }) {
  return (
    <div className="inst-approach" data-testid="opening" data-info="What this session is doing now. It first learns your own starting point in silence, then its sound answers you.">
      <span className="inst-approach-text">{line}</span>
    </div>
  );
}

/** The way to the target: one rung lit for each step the engine has measured, and what is missing in words. */
function ApproachLine({ a, tint }: { a: Approach; tint?: string }) {
  return (
    <div className="inst-approach" data-testid="approach" style={tint ? { ['--way' as string]: tint } : undefined} data-info="How close you are. Each mark lights when that step is measured; the last one is the state itself, and its sound begins there.">
      <span className="inst-approach-text">{a.line}</span>
      <span className="inst-rungs" role="img" aria-label={`${a.rung} of ${a.of} steps`}>
        {Array.from({ length: a.of }, (_, i) => <i key={i} className={i < a.rung ? 'on' : undefined} />)}
      </span>
    </div>
  );
}

const phoneSub = (cb: () => void) => {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};
  const m = window.matchMedia(PHONE_Q);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};
const phoneNow = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(PHONE_Q).matches;
/** True on a phone-width screen: the live screen becomes swipeable pages. */
export function usePhone(): boolean {
  return useSyncExternalStore(phoneSub, phoneNow, () => false);
}

export function LiveInstrument(p: LiveInstrumentProps) {
  const { controller } = useServices();
  const ap = useAppearance();
  const [moreOpen, setMoreOpen] = useState(false);
  const [mixOpen, setMixOpen] = useState(false);
  const [soundStat, setSoundStat] = useState(() => controller.soundStatus());
  const session = useController().session;
  useEffect(() => {
    if (p.soundOn === null) return;
    const read = () => setSoundStat(controller.soundStatus());
    read();
    const id = setInterval(read, 500);
    return () => clearInterval(id);
  }, [controller, p.soundOn]);
  const audioPaused = p.soundOn === true && soundStat.ctxState === 'suspended';
  const soundNote =
    p.soundOn === null ? null
      : p.soundOn === false ? 'Sound off'
      : audioPaused ? 'Sound paused by browser'
      : soundStat.error ? `Sound unavailable`
      : soundStat.loading ? 'Loading sound…'
      : null;
  const approach = p.lostS >= LOST_AFTER_S ? null : p.target?.approach ?? null;
  const opening = p.lostS >= LOST_AFTER_S || p.target ? null : p.opening ?? null;
  const goalWord = opening?.word ?? null;
  // A frame from before this session started is not this session's data.
  const fresh = p.sig && (p.tStart === null || p.sig.t >= p.tStart) ? p.sig : null;
  // Holds count from this session's start at the earliest.
  const sig = fresh && p.tStart !== null ? clampHolds(fresh, fresh.t - p.tStart) : fresh;
  const st = p.target
    ? {
        word: p.target.name,
        cls: p.target.holding ? 'target on' : 'target',
        sub: !p.target.measured
          ? 'Not measured yet'
          : `${p.target.holding ? 'Holding' : 'Held'} ${fmtHold(p.target.heldS)}${p.target.longestS && p.target.longestS >= 1 ? ` · best ${fmtHold(p.target.longestS)}` : ''}`,
      }
    : goalWord !== null ? goalState(goalWord, stateOf(sig, p.tStart)) : stateOf(sig, p.tStart);
  const calm = p.view === 'calm';
  // The stage shows the vortex or the look's own picture; the choice is kept on this device.
  const [stage, setStageState] = useState<'vortex' | 'own'>(() => {
    try { const v = localStorage.getItem(STAGE_KEY); if (v === 'vortex' || v === 'own') return v; } catch { /* storage may be blocked */ }
    return !p.light && p.layout === 'top' ? 'vortex' : 'own';
  });
  const setStage = (v: 'vortex' | 'own') => {
    setStageState(v);
    try { localStorage.setItem(STAGE_KEY, v); } catch { /* storage may be blocked */ }
  };
  const showVortex = stage === 'vortex';
  const chosen = usePicture();
  const pic = PICTURES.find((x) => x.id === chosen)!;
  const ownName = p.layout === 'dial' ? 'Dial' : p.layout === 'gram' ? 'Spectrogram' : calm ? 'Dial' : 'Spectrum';
  const full = p.view === 'full';
  const phone = usePhone();
  const [page, setPage] = useState(0);
  // The page the session was started from may have been scrolled. Put it at the top before the first paint,
  // at once, so the picture does not slide into place.
  useLayoutEffect(() => {
    if (!phone) return;
    document.getElementById('main')?.scrollTo?.({ top: 0, behavior: 'instant' });
    window.scrollTo?.({ top: 0, behavior: 'instant' });
  }, [phone]);
  const pagerRef = useRef<HTMLDivElement>(null);
  const settleRef = useRef(0);
  const touchingRef = useRef(false);
  const flickRef = useRef<{ x: number; y: number; at: number; page: number } | null>(null);
  const settle = (el: HTMLDivElement) => {
    if (touchingRef.current) return;
    const want = Math.round(el.scrollLeft / Math.max(1, el.clientWidth)) * el.clientWidth;
    if (Math.abs(el.scrollLeft - want) > 1) el.scrollTo({ left: want, behavior: 'smooth' });
  };
  useEffect(() => startSpectrogram(controller.hub, 'temporal'), [controller]);
  useEffect(() => {
    if (!moreOpen) return;
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape') setMoreOpen(false); };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [moreOpen]);

  const breathNow = useCallback(() => controller.breathNow(), [controller]);
  const breath = p.breathing ? <BreathLine now={breathNow} /> : null;

  const word = (
    <div className="inst-word" role="status" data-info="The state now: Golden when golden ratio alignment holds above chance, Octave for octave alignment, Both when they hold together. A session with its own goal shows that goal instead: whether you are there. Under it, how long it has held; while listening, your strongest peak.">
      <span className={`w ${st.cls}`}>{st.word}</span>
      {calm ? null : <small>{st.sub ?? ' '}</small>}
      {breath}
      {approach ? <ApproachLine a={approach} tint={p.target?.tint} /> : opening?.line && !breath ? <OpeningLine line={opening.line} /> : null}
    </div>
  );

  const picture = showVortex ? p.picture : calm
    ? p.layout === 'dial' ? <CascadeDial source={controller.hub} site="temporal" trace={p.trace} labels={false} />
      : p.layout === 'gram' ? <Spectrogram source={controller.hub} site="temporal" axes={false} since={p.tStart} />
      : <CascadeDial source={controller.hub} site="temporal" trace={p.trace} labels={false} />
    : p.layout === 'dial' ? <CascadeDial source={controller.hub} site="temporal" trace={p.trace} />
      : p.layout === 'gram' ? <Spectrogram source={controller.hub} site="temporal" since={p.tStart} />
      : <SpectrumView source={controller.hub} site="temporal" labels="short" trace={p.trace} />;

  const stageInfoOwn = p.layout === 'dial'
    ? 'The cascade dial: your spectrum around the ring, low frequencies at the lower left. Each white point is a confirmed peak. Gold chords join peaks in golden ratio, violet chords join octaves; bold means that alignment is locked now.'
    : p.layout === 'gram'
      ? 'The spectrogram: frequency up the side, time across, brighter where a rhythm stands above your background. Gold and violet lines are the golden ratio and octave cascade peaks; a line that holds is a cascade that holds.'
      : 'Your brainwave spectrum. Each white dot is a peak confirmed against your background. Gold arcs marked ×1.62 join peaks in golden ratio, the violet rail marked ×2 joins octave pairs. Bold means that alignment is locked now; a dashed step is still forming.';
  const stageInfo = showVortex
    ? pic.info
    : stageInfoOwn;

  const ownView = p.layout === 'dial' ? <CascadeDial source={controller.hub} site="temporal" trace={p.trace} />
    : p.layout === 'gram' ? <Spectrogram source={controller.hub} site="temporal" since={p.tStart} />
    : <SpectrumView source={controller.hub} site="temporal" labels="short" trace={p.trace} />;
  // Phone pages by density: Calm is the picture alone, Balanced adds the look's own view, Full data all four.
  const pages = [
    { id: 'vortex', name: pic.name },
    { id: 'cascade', name: p.layout === 'dial' ? 'Dial' : p.layout === 'gram' ? 'Spectrogram' : 'Spectrum' },
    { id: 'waves', name: 'Waves' },
    { id: 'body', name: 'Bands' },
  ].slice(0, calm ? 1 : full ? 4 : 2);
  const showPicture = () => {
    setStage('vortex');
    pagerRef.current?.scrollTo({ left: 0, behavior: 'smooth' });
  };
  const bottomBar = (
    <footer className="inst-bot">
      {p.soundOn !== null ? (
        <button type="button" className={`btn small inst-sound${p.soundOn ? '' : ' off'}`} aria-expanded={mixOpen} aria-haspopup="dialog" onClick={() => setMixOpen(!mixOpen)} data-info="Opens the sound mixer: choose the training sound, what happens when you reach your target, and the sound of each cascade. Changes play at once.">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4v16M12 4v16M18 4v16" /><circle cx="6" cy="14" r="2.2" /><circle cx="12" cy="9" r="2.2" /><circle cx="18" cy="15" r="2.2" /></svg>
          {p.soundOn ? 'Sound' : 'Sound off'}
        </button>
      ) : null}
      <PictureButton onChoose={showPicture} />
      {p.extra}
      <button type="button" className="btn small" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}>More</button>
    </footer>
  );
  const sheets = (
    <>
      {mixOpen ? (
        <SoundMixer
          soundOn={p.soundOn}
          onSound={p.onSound}
          onClose={() => setMixOpen(false)}
          sessionType={session?.sessionType ?? null}
          sessionName={session?.programName ?? null}
          holding={(st.cls as HoldingState) ?? ''}
        />
      ) : null}
      {moreOpen ? (
        <>
          <div className="nav-scrim" onClick={() => setMoreOpen(false)} aria-hidden="true" />
          <div className="inst-more" role="dialog" aria-label="More">
            <div className="row split"><strong>More</strong><button type="button" className="btn small" onClick={() => setMoreOpen(false)}>Done</button></div>
            {chosen === 'storm' ? <PictureLine /> : null}
            <SimScenePicker />
            {p.more}
            <p className="small dim build-stamp">Build {__BUILD_STAMP__}</p>
          </div>
        </>
      ) : null}
    </>
  );

  if (phone) {
    // The same readout, in the same place, under the picture on pages 1 and 2.
    const readout = (
      <div className="inst-page-under">
        <div className="inst-page-read">
          {word}
          <RatioNums sig={sig} />
        </div>
        <div className="inst-chains">
          <ChainLine kind="phi" chain={sig?.chains.phi ?? null} chance={sig?.align.chancePhi ?? null} />
          <ChainLine kind="oct" chain={sig?.chains.oct ?? null} chance={sig?.align.chanceOct ?? null} />
          <HarmonyLine h={sig?.harmony ?? null} />
        </div>
        {ap.stateLights ? <StateLights /> : null}
      </div>
    );
    const go = (i: number) => {
      const el = pagerRef.current;
      if (el) el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' });
    };
    return (
      <div className="instrument inst-phone" data-view={p.view} data-layout={p.layout} data-page={pages[page]?.id}>
        <header className="inst-top">
          {p.stop}
          <div className="inst-title">
            <h1 className="title" tabIndex={-1} ref={p.titleRef}>
              <span className="inst-name">{p.name}</span>
              <small>{p.time}</small>
            </h1>
            {p.tuning !== null ? (
              <div className="tuning" role="progressbar" aria-label="Tuning to you" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.tuning * 100)} data-info="Tuning: the first minute sets today's own reference for calm and active. Training feedback starts when the line is full.">
                <i style={{ width: `${p.tuning * 100}%` }} />
              </div>
            ) : null}
          </div>
          <Dots sig={sig} />
          <InfoToggle />
        </header>

        <div className="inst-alerts">
          {audioPaused ? (
            <div className="inst-lost" role="status" data-testid="sound-unlock-banner">
              <span>Sound is paused by the browser.</span>
              <button type="button" className="btn small primary" onClick={() => void controller.unlockAudio().then(() => setSoundStat(controller.soundStatus()))}>Tap to enable sound</button>
            </div>
          ) : null}
          {p.lostS >= LOST_AFTER_S ? (
            <div className="inst-lost" role="status">
              <span>{p.lostS >= LOST_LONG_S ? 'Still not found. Is it switched on?' : 'Headset lost. Reconnecting…'}</span>
              <button type="button" className="btn small" onClick={p.onReconnect}>Reconnect</button>
              <button type="button" className="btn small" onClick={p.onEnd}>End</button>
            </div>
          ) : null}
          {p.urgent}
        </div>

        <div className="inst-pager" ref={pagerRef} onScroll={(e) => {
          const el = e.currentTarget;
          const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
          if (i !== page) setPage(i);
          // When a swipe or pinch leaves the pages part-way, settle on the nearest page,
          // but never while a finger is still on the screen.
          window.clearTimeout(settleRef.current);
          if (!touchingRef.current) settleRef.current = window.setTimeout(() => settle(el), 220);
        }}
        onTouchStart={(e) => {
          touchingRef.current = true;
          window.clearTimeout(settleRef.current);
          const t = e.touches[0];
          const el = e.currentTarget;
          flickRef.current = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY, at: performance.now(), page: Math.round(el.scrollLeft / Math.max(1, el.clientWidth)) } : null;
        }}
        onTouchEnd={(e) => {
          touchingRef.current = e.touches.length > 0;
          if (touchingRef.current) return;
          const el = e.currentTarget;
          window.clearTimeout(settleRef.current);
          // A flick turns one page by its direction and speed, as a thumb expects: a fifth of the
          // width, or a quick short flick, is enough.
          const f = flickRef.current;
          const t = e.changedTouches[0];
          flickRef.current = null;
          if (f && t) {
            const dx = t.clientX - f.x;
            const dy = t.clientY - f.y;
            const v = Math.abs(dx) / Math.max(1, performance.now() - f.at);
            if (Math.abs(dx) > Math.abs(dy) && (Math.abs(dx) > el.clientWidth * 0.2 || (v > 0.3 && Math.abs(dx) > 24))) {
              const to = Math.max(0, Math.min(pages.length - 1, f.page + (dx < 0 ? 1 : -1)));
              el.scrollTo({ left: to * el.clientWidth, behavior: 'smooth' });
              return;
            }
          }
          settleRef.current = window.setTimeout(() => settle(el), 120);
        }}
        onTouchCancel={() => { touchingRef.current = false; }}>
          <section className="inst-page" aria-label={pic.name} data-info={`${pic.info} Swipe for your spectrum, waves and heart.`}>
            {/* Page one is the picture and one line of fixed height under it. Nothing here changes size while the
                session runs, so the picture never moves or rescales; every number is on the next pages. */}
            <div className="inst-page-pic">{p.picture}</div>
            <div className="inst-page-line" role="status">
              {/* A held state's name wears its signal's colour, so the word and the light in the picture read as one. */}
              <span className={`w ${st.cls}`} style={p.target?.holding && p.target.tint ? { color: p.target.tint } : undefined}>{st.word}</span>
              {p.overlay ? <div className="inst-page-cue">{p.overlay}</div> : breath ? breath : soundNote ? <span className="inst-sound-note" data-testid="sound-status">{soundNote}</span> : approach ? <ApproachLine a={approach} tint={p.target?.tint} /> : opening?.line ? <OpeningLine line={opening.line} /> : ap.stateLights && goalWord === null ? <StateLights compact /> : null}
            </div>
          </section>
          {pages.length > 1 ? <section className="inst-page" aria-label={pages[1].name} data-info={stageInfoOwn}>
            <div className="inst-page-pic inst-page-own">{ownView}</div>
            {readout}
          </section> : null}
          {pages.length > 2 ? <>
          <section className="inst-page inst-page-data" aria-label="Waves">
            <div className="inst-waves"><EegTraces sensors={sig?.sensors ?? []} /></div>
          </section>
          <section className="inst-page inst-page-data" aria-label="Bands, heart and contact">
            <div className="inst-page-bands"><BandHistory since={p.tStart} /></div>
            <HeartRow />
            <div className="deck-card inst-contact">
              <div className="deck-h">Sensor contact</div>
              <Dots sig={sig} />
              <p className="inst-contact-names">{(sig?.sensors.length ? sig.sensors.map((x) => x.name) : ['TP9', 'AF7', 'AF8', 'TP10']).join('  ·  ')}</p>
            </div>
          </section>
          </> : null}
        </div>

        {pages.length > 1 ? <nav className="inst-pages" aria-label="Pages">
          {pages.map((pg, i) => (
            <button key={pg.id} type="button" aria-current={i === page ? 'page' : undefined} onClick={() => go(i)}>{pg.name}</button>
          ))}
        </nav> : null}

        {bottomBar}
        {sheets}
      </div>
    );
  }

  return (
    <div className="instrument" data-view={p.view} data-layout={p.layout}>
      <header className="inst-top">
        {p.stop}
        <div className="inst-title">
          <h1 className="title" tabIndex={-1} ref={p.titleRef}>
            {calm ? <span className="sr-only">{p.name}</span> : <span className="inst-name">{p.name}</span>}
            <small>{p.time}</small>
          </h1>
          {p.tuning !== null ? (
            <div className="tuning" role="progressbar" aria-label="Tuning to you" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.tuning * 100)} data-info="Tuning: the first minute sets today's own reference for calm and active. Training feedback starts when the line is full.">
              <i style={{ width: `${p.tuning * 100}%` }} />
            </div>
          ) : null}
        </div>
        <div className="inst-scene"><SimScenePicker compact /></div>
        <DensityToggle />
        <InfoToggle />
      </header>

      <div className="inst-alerts">
        {audioPaused ? (
          <div className="inst-lost" role="status" data-testid="sound-unlock-banner">
            <span>Sound is paused by the browser.</span>
            <button type="button" className="btn small primary" onClick={() => void controller.unlockAudio().then(() => setSoundStat(controller.soundStatus()))}>Tap to enable sound</button>
          </div>
        ) : null}
        {p.lostS >= LOST_AFTER_S ? (
          <div className="inst-lost" role="status">
            <span>{p.lostS >= LOST_LONG_S ? 'Still not found. Is it switched on?' : 'Headset lost. Reconnecting…'}</span>
            <button type="button" className="btn small" onClick={p.onReconnect}>Reconnect</button>
            <button type="button" className="btn small" onClick={p.onEnd}>End</button>
          </div>
        ) : null}
        {p.urgent}
      </div>

      <section className="inst-spectrum" data-info={stageInfo}>
        <div className="inst-spec-plot">{picture}</div>
        {(
          <div className="inst-stage-switch" role="group" aria-label="Picture" data-info={`Switch the main picture between ${pic.name} and this look's own view. Both are drawn from the same measurements. The Picture button below changes ${pic.name} for another.`}>
            <button type="button" aria-pressed={stage === 'vortex'} onClick={() => setStage('vortex')}>{pic.name}</button>
            <button type="button" aria-pressed={stage === 'own'} onClick={() => setStage('own')}>{ownName}</button>
          </div>
        )}
        {calm ? (
          <div className="inst-calm">
            {word}
            <Dots sig={sig} />
          </div>
        ) : p.layout === 'dial' ? (
          <div className="inst-centre">{word}</div>
        ) : null}
        {p.overlay ? <div className="inst-overlay">{p.overlay}</div> : null}
      </section>

      {calm ? null : (
        <>
          <section className="inst-state">
            {p.layout === 'dial' ? <div className="inst-dial-sub"><span className="inst-dial-word">{word}</span><Dots sig={sig} /><small>{st.sub ?? ' '}</small></div> : word}
            <RatioNums sig={sig} />
          </section>
          <div className="inst-chains">
            <ChainLine kind="phi" chain={sig?.chains.phi ?? null} chance={sig?.align.chancePhi ?? null} />
            <ChainLine kind="oct" chain={sig?.chains.oct ?? null} chance={sig?.align.chanceOct ?? null} />
          <HarmonyLine h={sig?.harmony ?? null} />
          </div>
        </>
      )}

      {full ? (
        <>
          <section className="inst-waves"><EegTraces sensors={sig?.sensors ?? []} /></section>
          <section className="inst-low">
            <BandHistory since={p.tStart} />
            <HeartRow />
          </section>
        </>
      ) : null}

      <footer className="inst-bot">
        {ap.stateLights ? <div className="inst-lights-row"><StateLights /></div> : null}
        {p.soundOn !== null ? (
          <button type="button" className={`btn small inst-sound${p.soundOn ? '' : ' off'}`} aria-expanded={mixOpen} aria-haspopup="dialog" onClick={() => setMixOpen(!mixOpen)} data-info="Opens the sound mixer: choose the training sound, what happens when you reach your target, and the sound of each cascade. Changes play at once.">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4v16M12 4v16M18 4v16" /><circle cx="6" cy="14" r="2.2" /><circle cx="12" cy="9" r="2.2" /><circle cx="18" cy="15" r="2.2" /></svg>
            {p.soundOn ? 'Sound' : 'Sound off'}
          </button>
        ) : null}
        <PictureButton onChoose={showPicture} />
      {p.extra}
        <button type="button" className="btn small" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}>More</button>
        {soundNote ? <p className="inst-sound-status" data-testid="sound-status" role="status">{soundNote}</p> : null}
      </footer>

      {mixOpen ? (
        <SoundMixer
          soundOn={p.soundOn}
          onSound={p.onSound}
          onClose={() => setMixOpen(false)}
          sessionType={session?.sessionType ?? null}
          sessionName={session?.programName ?? null}
          holding={(st.cls as HoldingState) ?? ''}
        />
      ) : null}

      {moreOpen ? (
        <>
          <div className="nav-scrim" onClick={() => setMoreOpen(false)} aria-hidden="true" />
          <div className="inst-more" role="dialog" aria-label="More">
            <div className="row split"><strong>More</strong><button type="button" className="btn small" onClick={() => setMoreOpen(false)}>Done</button></div>
            {chosen === 'storm' ? <PictureLine /> : null}
            <SimScenePicker />
            {p.more}
          </div>
        </>
      ) : null}
    </div>
  );
}
