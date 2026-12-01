/**
 * The live session at Full data: one screen, no scrolling. The spectrum with the measured cascades
 * on top, the state and its hold time, golden ratio, octave and chance side by side (rule 3), the
 * four sensor waves, band power over time, heart rate and HRV, and each sensor's contact.
 * Everything is drawn from engine frames; a value not measured shows a dash.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { SpectrumView } from '../../viz';
import { useServices } from '../state/app';
import type { LiveSignal } from '../state/liveSignal';
import { BandHistory, ChainLine, EegTraces, HeartRow } from './DataDeck';
import { DensityToggle } from './Density';
import { InfoToggle } from './InfoMode';
import { SimScenePicker } from './SimScene';

const fmtHold = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const num = (v: number | null) => (v === null ? <span aria-label="not measured">–</span> : v.toFixed(2));

/** After this many seconds with no frames, the screen says the headset is lost (display only). */
export const LOST_AFTER_S = 3;
export const LOST_LONG_S = 30;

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

export interface LiveInstrumentProps {
  sig: LiveSignal | null;
  title: ReactNode;
  stop: ReactNode;
  soundOn: boolean | null;
  onSound: () => void;
  onEyesClosed: () => void;
  /** Calibration progress 0..1 while the calibration minute runs, else null. */
  tuning: number | null;
  /** Seconds without data while running (0 when data flows). */
  lostS: number;
  onReconnect: () => void;
  onEnd: () => void;
  /** Everything else (notices, rating sheet, actions) lives behind More. */
  more: ReactNode;
  /** Shown in place, above the instrument (a rating request or the replay end). */
  urgent: ReactNode;
}

export function LiveInstrument(p: LiveInstrumentProps) {
  const { controller } = useServices();
  const [moreOpen, setMoreOpen] = useState(false);
  const sig = p.sig;
  const phi = sig?.chains.phi;
  const oct = sig?.chains.oct;
  const both = !!(phi?.locked && oct?.locked);
  const word = both ? 'Both' : phi?.locked ? 'Golden' : oct?.locked ? 'Octave' : sig ? 'Listening' : '–';
  const held = both ? Math.min(phi!.heldS, oct!.heldS) : phi?.locked ? phi.heldS : oct?.locked ? oct.heldS : null;
  const peaks = phi?.locked ? phi.peaks.length : oct?.locked ? oct.peaks.length : 0;
  useEffect(() => {
    if (!moreOpen) return;
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape') setMoreOpen(false); };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [moreOpen]);
  return (
    <div className="instrument">
      <header className="inst-top">
        {p.stop}
        <div className="inst-title">
          {p.title}
          {p.tuning !== null ? (
            <div className="tuning" role="progressbar" aria-label="Tuning to you" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.tuning * 100)} data-info="Tuning: the first minute sets today's own reference for calm and active. Training feedback starts when the line is full.">
              <i style={{ width: `${p.tuning * 100}%` }} />
            </div>
          ) : null}
        </div>
        <SimScenePicker />
        <DensityToggle />
        <InfoToggle />
      </header>

      <div className="inst-alerts">
      {p.lostS >= LOST_AFTER_S ? (
        <div className="inst-lost" role="status">
          <span>{p.lostS >= LOST_LONG_S ? 'Still not found. Is it switched on?' : 'Headset lost. Reconnecting…'}</span>
          <button type="button" className="btn small" onClick={p.onReconnect}>Reconnect</button>
          <button type="button" className="btn small" onClick={p.onEnd}>End</button>
        </div>
      ) : null}
      {p.urgent}
      </div>

      <section className="inst-spectrum" data-info="Your brainwave spectrum. Each white dot is a peak confirmed against your background. Gold arcs marked ×1.62 join peaks in golden ratio, the violet rail marked ×2 joins octave pairs. Bold means that alignment is locked now; a dashed step is still forming.">
        <div className="inst-spec-plot"><SpectrumView source={controller.hub} site="temporal" labels="short" /></div>
      </section>

      <section className="inst-state">
        <div className="inst-word" role="status" data-info="The state now: Golden when golden ratio alignment holds above chance, Octave for octave alignment, Both when they hold together. The time is how long it has held, and the count is its peaks.">
          <span className={`w ${both ? 'both' : phi?.locked ? 'phi' : oct?.locked ? 'oct' : ''}`}>{word}</span>
          <small>{held !== null ? `${peaks} peaks · ${fmtHold(held)}` : ' '}</small>
        </div>
        <div className="inst-nums" data-info="How closely your peaks line up, 0 to 1: golden ratio, octave, and what random peaks reach by the same measure (chance). Above chance is real alignment.">
          <div className="n phi"><b>{num(sig?.align.phi ?? null)}</b><span>Golden ratio</span></div>
          <div className="n oct"><b>{num(sig?.align.oct ?? null)}</b><span>Octave</span></div>
          <div className="n ch"><b>{num(sig?.align.chancePhi ?? null)}</b><span>Chance</span></div>
        </div>
      </section>
      <div className="inst-chains">
        <ChainLine kind="phi" chain={phi ?? null} chance={sig?.align.chancePhi ?? null} />
        <ChainLine kind="oct" chain={oct ?? null} chance={sig?.align.chanceOct ?? null} />
      </div>

      <section className="inst-waves"><EegTraces sensors={sig?.sensors ?? []} /></section>
      <section className="inst-low">
        <BandHistory />
        <HeartRow />
      </section>

      <footer className="inst-bot">
        {p.soundOn !== null ? (
          <button type="button" className="btn small" aria-pressed={!p.soundOn} onClick={p.onSound}>{p.soundOn ? 'Sound on' : 'Sound off'}</button>
        ) : null}
        <button type="button" className="btn small" onClick={p.onEyesClosed} data-info="Darkens the screen for eyes-closed training. The sound carries the feedback; tap to come back.">Eyes closed</button>
        <button type="button" className="btn small" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}>More</button>
      </footer>

      {moreOpen ? (
        <>
          <div className="nav-scrim" onClick={() => setMoreOpen(false)} aria-hidden="true" />
          <div className="inst-more" role="dialog" aria-label="More">
            <div className="row split"><strong>More</strong><button type="button" className="btn small" onClick={() => setMoreOpen(false)}>Done</button></div>
            <SimScenePicker />
            {p.more}
          </div>
        </>
      ) : null}
    </div>
  );
}
