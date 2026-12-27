/**
 * Heart lab: the live heart readouts that competitors show (vagal tone, coherence with challenge
 * levels) and the brain-heart probes no one else has (brain-heart coherence state, heart-brain
 * golden ratio map, exhale-weighted reading). Every number is measured or "not measured"; the
 * ratio readings carry the chance level beside them (rule 3).
 */
import { ConnectHere } from '../components/ConnectHere';
import { useRef } from 'react';
import { compileField } from '../../training';
import { F } from '../../training/programs/common';
import { beatsIn, exhaleReading, initialBrainHeart, LEVEL_WORDS, levelReached, ratioMap, rhythmsFrom, stepBrainHeart, thresholdFor, type BrainHeartState } from '../../heart-training';
import { heartTrainingSettings } from '../../storage';
import { Button, Card, PageHeader } from '../components/kit';
import { reasonPlain } from '../measured';
import { useLive } from '../components/LiveReadout';
import { useController, useServices, useSettings } from '../state/app';
import type { Measured } from '../../engine/frames';

/** A reading, or quietly why there is none yet. */
const show = (m: Measured | undefined | null, dp = 2, unit = '') =>
  m && m.v !== null ? `${m.v.toFixed(dp)}${unit}` : <span className="nm" title="not measured">{m ? reasonPlain(m.why === 'ok' ? 'no_data' : m.why) : 'not measured'}</span>;
const alphaRef = compileField(F.alphaT);

export function HeartLab({ navigate }: { navigate: (to: string) => void }) {
  const live = useLive();
  const { progress } = useServices();
  const st = useController();
  const settings = useSettings();
  const hs = heartTrainingSettings(settings);
  const h = live.heart;
  const bh = useRef<{ t: number; s: BrainHeartState }>({ t: -Infinity, s: initialBrainHeart() });
  const coh = h?.coherence?.score ?? null;
  const level = levelReached(coh?.v ?? null);
  const alpha = alphaRef.resolve({ now: h?.t ?? live.slow?.t ?? 0, slow: live.slow, fast: null, heart: h });
  const coupling = h?.coupling.find((c) => c.brain === 'alpha.above_bg_db@temporal' && c.measure === 'correlation') ?? null;
  if (h && h.t > bh.current.t) {
    bh.current = { t: h.t, s: stepBrainHeart(bh.current.s, { t: h.t, coherenceScore: coh?.v ?? null, alphaDb: alpha.v, couplingP: coupling && !coupling.suspect_artifact ? coupling.p.v : null }) };
  }
  if (!h) bh.current = { t: -Infinity, s: initialBrainHeart() };
  const eeg = (live.slow?.tracks ?? []).filter((t) => t.state === 'confirmed' && !t.harmonic_of).map((t) => ({ id: `${t.band}${t.id}`, hz: t.freq_integrated.v }));
  const map = ratioMap(rhythmsFrom({ hrBpm: h?.hr_bpm.v ?? null, breathBpm: h?.breath_bpm.v ?? null, resonanceHz: h?.resonance_hz.v ?? null, eegPeaks: eeg }));
  const recentBeats = h ? beatsIn(progress.log.range(h.t - 60, h.t), h.t - 60, h.t + 1) : [];
  const ex = exhaleReading(recentBeats);
  const connected = st.muse.state === 'streaming' || st.strap.state === 'streaming';

  return (
    <div className="stack">
      <PageHeader title="Heart lab" sub="Your heart and brain, live." actions={<Button size="small" variant="ghost" onClick={() => navigate('heart/info')}>About these readings</Button>} />
      {!connected && !h ? <ConnectHere>Connect the headset here to see your heart and brain live.</ConnectHere> : null}
      <Card>
        <div className="row split"><h2 className="h-sm">Vagal tone</h2></div>
        <dl className="kv">
          <dt>Vagal index (0-100)</dt><dd>{show(h?.vagal?.vagal_index, 0)}</dd>
          <dt>ln RMSSD</dt><dd>{show(h?.vagal?.ln_rmssd)}</dd>
          <dt>Breathing wave in heart rhythm (RSA)</dt><dd>{show(h?.vagal?.rsa_amp_ms, 0, ' ms')}</dd>
          <dt>ln RSA power</dt><dd>{show(h?.vagal?.ln_rsa)}</dd>
          <dt>Heart rate</dt><dd>{show(h?.hr_bpm, 0, ' bpm')}</dd>
          <dt>Breathing rate (from heart rhythm)</dt><dd>{show(h?.breath_bpm, 1, ' /min')}</dd>
        </dl>
        <p className="small dim">
          Measured over the last minute of beats
          {h ? ` (${h.source === 'chest_strap' ? 'from chest strap' : 'an estimate from the headset pulse, which reads high when the pulse is noisy; a chest strap gives the exact value'})` : ''}.
        </p>
      </Card>
      <Card>
        <div className="row split"><h2 className="h-sm">Coherence</h2></div>
        <p>{coh && coh.v !== null ? <><strong>{LEVEL_WORDS[level]}</strong> (score {coh.v.toFixed(2)}, wave at {show(h?.coherence?.peak_hz, 3, ' Hz')})</> : show(coh)}</p>
        <p className="small dim">Your challenge level is {hs.coherenceLevel}: the sound warms in Heart Coherence when the score is at least {thresholdFor(hs.coherenceLevel).toFixed(2)}. Change it in Settings.</p>
        <Button onClick={() => navigate('programs/coherence_training')}>Start Heart Coherence</Button>
      </Card>
      <Card>
        <div className="row split"><h2 className="h-sm" data-info="FlameInMind's second look at the heart spectrum: a spectrum of the beat spectrum. Its strongest peak near 1.0 reads as 'in your head'; moving toward 0.62 (one over the golden ratio) reads as 'in the heart'. The size of the peak is the internal coherence. How FlameInMind computes it is not published; this is our reading, still being checked against real sessions.">Head or heart</h2></div>
        <dl className="kv" data-testid="heart-second-order">
          <dt>Second-order peak<div className="small dim">1.0 head, toward 0.62 heart</div></dt><dd>{show(h?.second_order?.position)}</dd>
          <dt>Peak size<div className="small dim">Internal coherence</div></dt><dd>{show(h?.second_order?.size)}</dd>
        </dl>
      </Card>
      {hs.showFrontier ? (
        <>
          <Card>
            <div className="row split"><h2 className="h-sm">Brain-heart coherence state</h2></div>
            <p>{bh.current.s.active ? <strong>Holding {Math.round(bh.current.s.forS)} s</strong> : 'Not holding'}</p>
            <dl className="kv">
              <dt>Heart coherence score</dt><dd>{show(coh)}</dd>
              <dt>Alpha above background (temporal)</dt><dd>{show(alpha, 1, ' dB')}</dd>
              <dt>Alpha-heart coupling, p against shifted chance</dt><dd>{coupling ? (coupling.suspect_artifact ? 'not measured (pulse artifact suspected)' : show(coupling.p, 3)) : 'not measured'}</dd>
            </dl>
            <p className="small dim">Comes on when all three hold together for 10 seconds.</p>
          </Card>
          <Card>
            <div className="row split"><h2 className="h-sm">Heart-brain ratio map</h2></div>
            {map.pairs.length ? (
              <>
                <p>Golden ratio steps: {map.phiHits} of {map.pairs.length} pairs (chance about {map.phiExpected.toFixed(1)}, p {map.phiP?.toFixed(2)}). Octave steps: {map.octaveHits} (chance about {map.octaveExpected.toFixed(1)}, p {map.octaveP?.toFixed(2)}).</p>
                <table className="small"><thead><tr><th>Pair</th><th>Ratio</th><th>Golden</th><th>Octave</th></tr></thead><tbody>
                  {map.pairs.map((pp) => <tr key={`${pp.a}-${pp.b}`}><td>{pp.a} : {pp.b}</td><td>{pp.ratio.toFixed(3)}</td><td>{pp.phi.hit ? `φ^${pp.phi.n}` : '-'}</td><td>{pp.octave.hit ? `2^${pp.octave.n}` : '-'}</td></tr>)}
                </tbody></table>
              </>
            ) : <p className="dim">Needs a heart or breathing rhythm and one more measured rhythm.</p>}
            <p className="small dim">Brain-to-brain pairs are scored on the live screen.</p>
          </Card>
          <Card>
            <div className="row split"><h2 className="h-sm">Exhale and inhale</h2></div>
            <p>{ex.slowingMs !== null && ex.speedingMs !== null ? `Out-breaths slow the heart by ${ex.slowingMs.toFixed(0)} ms a beat; in-breaths speed it by ${ex.speedingMs.toFixed(0)} ms (balance ${ex.balance!.toFixed(2)}).` : 'Not measured: needs a minute of clean beats.'}</p>
          </Card>
        </>
      ) : null}
    </div>
  );
}
