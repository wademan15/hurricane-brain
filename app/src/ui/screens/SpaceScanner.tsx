/**
 * Space & Field Scanner (#/space):
 *  1. Room & Hum Capture — ambient EMI spectrum (0.5..100 Hz), 50/60 Hz + switching-supply hum
 *     detector, and 15-second narrowband Room Hum Capture (high-Q notch profile applied to sessions).
 *  2. Sacred Space — ambient electromagnetic harmonic landscape with toggleable Schumann (7.83 Hz)
 *     and Planck-phi (7.29 Hz x phi^n) landmark guides + Golden/Octave chain scores vs chance.
 *  3. Tree & Living Field — high-impedance contact mode (TP9/TP10 + FPz against bark/plant) showing
 *     raw microvolt traces, 1/f spectral slope, Golden/Octave harmonic ratios vs chance, and a live
 *     50/60 Hz mains-contamination warning.
 *
 * Reads raw packets via `controller.subscribeRaw` without human skin-contact gating and never
 * writes into human session history.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  buildRoomProfile,
  loadRoomProfile,
  PLANCK_PHI_HZ,
  roomFilterActive,
  saveRoomProfile,
  SCHUMANN_HZ,
  SCHUMANN_PHI_HZ,
  setRoomFilterActive,
  SpaceAnalyzer,
  subscribeRoomProfile,
  type RoomProfile,
  type SpaceSnapshot,
} from '../../space/scanner';
import { fmtDateTime } from '../measured';
import { Badge, Button, Card, Note, PageHeader, Segmented } from '../components/kit';
import { useController, useServices } from '../state/app';

export type SpaceMode = 'room' | 'sacred' | 'tree';

const CAPTURE_DURATION_S = 15;

function useRoomStore(): { profile: RoomProfile | null; active: boolean } {
  const [, setTick] = useState(0);
  useEffect(() => subscribeRoomProfile(() => setTick((n) => n + 1)), []);
  return { profile: loadRoomProfile(), active: roomFilterActive() };
}

function SpectrumPlot({
  snap,
  maxHz,
  showSchumann,
  showPlanckPhi,
  notchedHz,
}: {
  snap: SpaceSnapshot;
  maxHz: number;
  showSchumann: boolean;
  showPlanckPhi: boolean;
  notchedHz: readonly number[];
}) {
  const W = 600;
  const H = 190;
  const padL = 36;
  const padR = 12;
  const padT = 14;
  const padB = 24;
  const pw = W - padL - padR;
  const ph = H - padT - padB;

  const idxMax = snap.freqsHz.findIndex((f) => f > maxHz);
  const end = idxMax === -1 ? snap.freqsHz.length : Math.max(2, idxMax);
  const freqs = snap.freqsHz.slice(0, end);
  const db = snap.psdDb.slice(0, end);
  const bg = snap.bgDb.slice(0, end);

  let loDb = Infinity;
  let hiDb = -Infinity;
  for (let i = 0; i < db.length; i++) {
    if (db[i] < loDb) loDb = db[i];
    if (db[i] > hiDb) hiDb = db[i];
  }
  if (!Number.isFinite(loDb) || !Number.isFinite(hiDb)) {
    loDb = -20;
    hiDb = 30;
  }
  loDb = Math.floor(loDb - 4);
  hiDb = Math.max(loDb + 15, Math.ceil(hiDb + 6));

  const xOf = (f: number) => padL + ((f - freqs[0]) / Math.max(1, maxHz - freqs[0])) * pw;
  const yOf = (v: number) => padT + (1 - (Math.max(loDb, Math.min(hiDb, v)) - loDb) / (hiDb - loDb)) * ph;

  const psdPath = freqs.map((f, i) => `${i === 0 ? 'M' : 'L'}${xOf(f).toFixed(1)} ${yOf(db[i]).toFixed(1)}`).join(' ');
  const bgPath = freqs.map((f, i) => `${i === 0 ? 'M' : 'L'}${xOf(f).toFixed(1)} ${yOf(bg[i]).toFixed(1)}`).join(' ');

  const ticks: number[] = [];
  const step = maxHz <= 60 ? 10 : 20;
  for (let f = step; f <= maxHz; f += step) ticks.push(f);

  return (
    <div data-testid="space-spectrum" style={{ marginTop: 10 }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={`Field spectrum from 0.5 to ${maxHz} Hz`}
        style={{ background: 'var(--surface-3)', borderRadius: 10, border: '1px solid var(--glass-edge)', display: 'block' }}
      >
        {/* Horizontal dB grid */}
        {[0.25, 0.5, 0.75].map((fr) => {
          const v = loDb + fr * (hiDb - loDb);
          const y = yOf(v);
          return (
            <g key={fr}>
              <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--dim)" strokeOpacity="0.14" />
              <text x={padL - 5} y={y + 3} textAnchor="end" fontSize="9" fill="var(--dim)">
                {Math.round(v)}
              </text>
            </g>
          );
        })}

        {/* Active notched room hum bands */}
        {notchedHz.filter((f) => f <= maxHz).map((f) => (
          <line key={`n-${f}`} x1={xOf(f)} x2={xOf(f)} y1={padT} y2={H - padB} stroke="var(--ok)" strokeOpacity="0.4" strokeDasharray="2 2" />
        ))}

        {/* Schumann landmarks */}
        {showSchumann
          ? SCHUMANN_HZ.filter((f) => f <= maxHz).map((f) => (
              <g key={`s-${f}`}>
                <line x1={xOf(f)} x2={xOf(f)} y1={padT} y2={H - padB} stroke="#6fe0d2" strokeOpacity="0.45" strokeDasharray="3 3" />
                <text x={xOf(f) + 2} y={padT + 9} fontSize="8.5" fill="#6fe0d2">
                  {f}
                </text>
              </g>
            ))
          : null}

        {/* Planck-phi landmarks */}
        {showPlanckPhi
          ? [...PLANCK_PHI_HZ, ...SCHUMANN_PHI_HZ.slice(2)].filter((f) => f <= maxHz).map((f, idx) => (
              <g key={`p-${f}-${idx}`}>
                <line x1={xOf(f)} x2={xOf(f)} y1={padT} y2={H - padB} stroke="#e2ba68" strokeOpacity="0.45" strokeDasharray="2 3" />
                {idx < 5 ? (
                  <text x={xOf(f) + 2} y={padT + 19} fontSize="8.5" fill="#e2ba68">
                    {f}
                  </text>
                ) : null}
              </g>
            ))
          : null}

        {/* 1/f background fit & PSD */}
        <path d={bgPath} fill="none" stroke="var(--dim)" strokeOpacity="0.55" strokeWidth="1.2" strokeDasharray="4 3" />
        <path d={psdPath} fill="none" stroke="var(--text)" strokeWidth="1.6" />

        {/* Confirmed peaks */}
        {snap.peaks.filter((p) => p.hz <= maxHz).map((p) => {
          const bi = Math.min(freqs.length - 1, Math.max(0, Math.round((p.hz - freqs[0]) / Math.max(0.05, freqs[1] - freqs[0]))));
          return <circle key={p.hz} cx={xOf(p.hz)} cy={yOf(db[bi])} r="3" fill="var(--gold)" />;
        })}

        {/* X axis ticks */}
        {ticks.map((f) => (
          <text key={f} x={xOf(f)} y={H - 7} textAnchor="middle" fontSize="9.5" fill="var(--dim)">
            {f} Hz
          </text>
        ))}
      </svg>
    </div>
  );
}

function RawWavesCard({ waves }: { waves: SpaceSnapshot['waves'] }) {
  const W = 320;
  const H = 34;
  return (
    <Card>
      <h3>Raw microvolt traces (2 s)</h3>
      <div className="stack" data-testid="space-raw-waves" style={{ gap: 6, marginTop: 8 }}>
        {waves.map((w) => {
          let maxAbs = 15;
          for (const v of w.uv) if (Math.abs(v) > maxAbs) maxAbs = Math.abs(v);
          const d = w.uv
            .map((v, i) => `${i === 0 ? 'M' : 'L'}${((i / Math.max(1, w.uv.length - 1)) * W).toFixed(1)} ${(H / 2 - (v / maxAbs) * (H / 2 - 3)).toFixed(1)}`)
            .join(' ');
          return (
            <div key={w.name} style={{ display: 'grid', gridTemplateColumns: '3.6em minmax(0, 1fr) 4.4em', alignItems: 'center', gap: 8 }}>
              <span className="small mono">{w.name}</span>
              <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} style={{ background: 'var(--surface-3)', borderRadius: 6 }}>
                <path d={d} fill="none" stroke="var(--accent)" strokeWidth="1.3" />
              </svg>
              <span className="small dim mono" style={{ textAlign: 'right' }}>±{Math.round(maxAbs)} µV</span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

export function SpaceScanner({ navigate }: { navigate: (to: string) => void }) {
  const { controller } = useServices();
  const st = useController();
  const room = useSyncExternalStore(subscribeRoomProfile, () => JSON.stringify({ p: loadRoomProfile(), a: roomFilterActive() }));
  void room;
  const { profile, active: filterOn } = useRoomStore();

  const [mode, setMode] = useState<SpaceMode>('room');
  const [previewNotch, setPreviewNotch] = useState(false);
  const [showSchumann, setShowSchumann] = useState(true);
  const [showPlanckPhi, setShowPlanckPhi] = useState(true);
  const [snap, setSnap] = useState<SpaceSnapshot | null>(null);
  const [capturing, setCapturing] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const analyzerRef = useRef<SpaceAnalyzer | null>(null);
  const captureFramesRef = useRef<SpaceSnapshot[]>([]);
  const captureStartRef = useRef<number | null>(null);

  // Sync preview notch filter inside SpaceScanner (always disabled while capturing a new room print!)
  const effectiveNotch = capturing === null && previewNotch && profile ? profile.humLinesHz : [];
  useEffect(() => {
    analyzerRef.current?.setNotchLines(effectiveNotch);
  }, [effectiveNotch.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!analyzerRef.current) analyzerRef.current = new SpaceAnalyzer();
    const an = analyzerRef.current;
    an.reset();
    let lastUi = 0;
    const off = controller.subscribeRaw((tap) => {
      if (tap.kind !== 'eeg') return;
      const s = an.push(tap.samples, tap.nChannels, tap.rateHz, tap.channels);
      if (!s) return;
      if (captureStartRef.current !== null) {
        captureFramesRef.current.push(s);
      }
      const now = performance.now();
      if (now - lastUi >= 220) {
        lastUi = now;
        setSnap(s);
      }
    });
    return () => {
      off();
    };
  }, [controller]);

  // 15-second Room Hum Capture timer
  useEffect(() => {
    if (capturing === null) return;
    const id = setInterval(() => {
      const t0 = captureStartRef.current;
      if (t0 === null) return;
      const elapsed = (performance.now() - t0) / 1000;
      if (elapsed >= CAPTURE_DURATION_S) {
        const built = buildRoomProfile(captureFramesRef.current, CAPTURE_DURATION_S);
        captureStartRef.current = null;
        captureFramesRef.current = [];
        setCapturing(null);
        saveRoomProfile(built);
        setRoomFilterActive(built.humLinesHz.length > 0);
        setPreviewNotch(built.humLinesHz.length > 0);
      } else {
        setCapturing(Math.max(1, Math.ceil(CAPTURE_DURATION_S - elapsed)));
      }
    }, 250);
    return () => clearInterval(id);
  }, [capturing]);

  const beginCapture = () => {
    setPreviewNotch(false);
    analyzerRef.current?.setNotchLines([]);
    captureFramesRef.current = snap ? [snap] : [];
    captureStartRef.current = performance.now();
    setCapturing(CAPTURE_DURATION_S);
  };

  const streaming = st.muse.state === 'streaming';

  return (
    <div>
      <PageHeader
        title="Space & field scanner"
        sub="Un-gated ambient spectrum (0.5 to 100 Hz), 15-second room hum notch capture, Schumann and Planck-phi landmarks, and high-impedance living-field contact."
      />

      <div style={{ marginBottom: 14 }}>
        <Segmented<SpaceMode>
          label="Scanner mode"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'room', label: 'Room & hum' },
            { value: 'sacred', label: 'Sacred space' },
            { value: 'tree', label: 'Tree & living field' },
          ]}
        />
      </div>

      {err ? <Note tone="bad">{err}</Note> : null}

      {!streaming ? (
        <Card tight>
          <div className="row split">
            <div>
              <strong>Headset not streaming</strong>
              <div className="small dim">Connect your Muse headset (or open the simulator) to run live un-gated spectral analysis.</div>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <Button
                size="small"
                variant="primary"
                disabled={!st.bluetooth}
                onClick={() => void controller.connectMuse(st.rememberedMuse ? { remembered: true } : {}).catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)))}
              >
                {st.rememberedMuse ? `Reconnect ${st.rememberedMuse}` : 'Connect headset'}
              </Button>
              <Button
                size="small"
                variant="ghost"
                onClick={() => void controller.connectMuse({ simulate: 'golden' }).catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)))}
                data-testid="space-start-sim"
              >
                Try simulator
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      {mode === 'room' ? (
        <Card data-testid="space-room-card">
          <div className="row split">
            <div>
              <h2 className="h-sm" style={{ margin: 0 }}>Room hum & electro-smog</h2>
              <p className="small dim" style={{ margin: '4px 0 0' }}>
                Set the headband untouched on a table in front of you, capture a 15-second room profile, and notch stationary mains & appliance hums out of live sessions.
              </p>
            </div>
            <Badge tone={filterOn ? 'ok' : 'default'}>
              {filterOn && profile ? `Room filter active (${profile.humLinesHz.length} notched)` : 'Room filter off'}
            </Badge>
          </div>

          <div className="row" style={{ gap: 8, marginTop: 12 }}>
            {capturing !== null ? (
              <Button size="small" variant="danger" onClick={() => { captureStartRef.current = null; setCapturing(null); }}>
                Cancel capture ({capturing}s left)
              </Button>
            ) : (
              <Button size="small" variant="primary" disabled={!streaming} onClick={beginCapture} data-testid="capture-room-btn">
                Capture 15s room profile
              </Button>
            )}
            {profile ? (
              <>
                <Button
                  size="small"
                  variant={filterOn ? 'gold' : 'default'}
                  onClick={() => {
                    const next = !filterOn;
                    setRoomFilterActive(next);
                    setPreviewNotch(next);
                  }}
                  data-testid="toggle-room-filter"
                >
                  {filterOn ? 'Room hum filter: On' : 'Apply room hum filter'}
                </Button>
                <Button size="small" variant="ghost" onClick={() => setPreviewNotch((v) => !v)}>
                  {previewNotch ? 'Show raw room' : 'Preview notched spectrum'}
                </Button>
                <Button size="small" variant="ghost" onClick={() => { saveRoomProfile(null); setRoomFilterActive(false); setPreviewNotch(false); }}>
                  Clear profile
                </Button>
              </>
            ) : null}
          </div>

          {profile ? (
            <dl className="kv" style={{ marginTop: 12 }} data-testid="saved-room-profile">
              <dt>Captured profile</dt>
              <dd>{fmtDateTime(profile.capturedAt)} · {profile.rmsUv.toFixed(1)} µV RMS</dd>
              <dt>Mains grid line</dt>
              <dd>{profile.mainsHz ? `${profile.mainsHz} Hz` : 'none dominant'}</dd>
              <dt>Notched hum lines<div className="small dim">High-Q (`Q = 35`) narrowband biquad notches</div></dt>
              <dd>{profile.humLinesHz.length ? profile.humLinesHz.map((f) => `${f.toFixed(1)} Hz`).join(', ') : 'no narrowband spikes above 8 dB'}</dd>
            </dl>
          ) : null}
        </Card>
      ) : null}

      {mode === 'sacred' ? (
        <Card data-testid="space-sacred-card">
          <div className="row split">
            <div>
              <h2 className="h-sm" style={{ margin: 0 }}>Sacred space harmonics</h2>
              <p className="small dim" style={{ margin: '4px 0 0' }}>
                Place the headset still on a non-conductive surface away from power bricks to inspect ambient Schumann and Planck-phi harmonic alignments against surrogate chance.
              </p>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <Button size="small" variant={showSchumann ? 'primary' : 'ghost'} onClick={() => setShowSchumann((v) => !v)}>
                Schumann (7.83 Hz)
              </Button>
              <Button size="small" variant={showPlanckPhi ? 'gold' : 'ghost'} onClick={() => setShowPlanckPhi((v) => !v)}>
                Planck-φ (7.29 × φⁿ)
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      {mode === 'tree' ? (
        <Card data-testid="space-tree-card">
          <h2 className="h-sm" style={{ margin: 0 }}>Tree & living field contact</h2>
          <p className="small dim" style={{ margin: '6px 0 0' }}>
            Wrap or press the ear sensors (`TP9`, `TP10`) and center forehead reference (`FPz`) lightly against living bark or a stem. Step back at least one metre after placing so your own body does not couple mains hum into the electrodes.
          </p>
          {snap && snap.mainsRatio > 0.35 ? (
            <div style={{ marginTop: 10 }}>
              <Note tone="warn">
                Mains pickup ({snap.mainsHz ?? '50/60'} Hz) carries {Math.round(snap.mainsRatio * 100)}% of total field power. Improve reference contact on damp bark, move away from power lines, or apply your Room Hum Profile.
              </Note>
            </div>
          ) : null}
        </Card>
      ) : null}

      {snap ? (
        <>
          <Card>
            <div className="row split">
              <strong>Live field spectrum ({snap.windowS.toFixed(1)} s Welch window · 0.25 Hz bins)</strong>
              <span className="small dim mono">{snap.meanRmsUv.toFixed(1)} µV RMS</span>
            </div>
            <SpectrumPlot
              snap={snap}
              maxHz={mode === 'room' ? 100 : 60}
              showSchumann={mode === 'sacred' && showSchumann}
              showPlanckPhi={mode === 'sacred' && showPlanckPhi}
              notchedHz={effectiveNotch}
            />
            <dl className="kv" style={{ marginTop: 12 }} data-testid="space-metrics">
              <dt>Mains line & share</dt>
              <dd>{snap.mainsHz ? `${snap.mainsHz} Hz` : 'none dominant'} · {Math.round(snap.mainsRatio * 100)}% of 1–100 Hz power</dd>
              <dt>Electro-smog narrowband excess</dt>
              <dd>{snap.electroSmogDb.toFixed(2)} dB · {snap.humLines.length ? snap.humLines.map((h) => `${h.hz} Hz (+${h.prominenceDb} dB)`).join(', ') : 'clean'}</dd>
              <dt>`1/f` spectral slope (`1–40 Hz`)</dt>
              <dd>{snap.slope1f !== null ? `${snap.slope1f.toFixed(2)}` : 'warming up'}</dd>
              <dt>Confirmed peaks (`0.75–46 Hz`)</dt>
              <dd>{snap.peaks.length ? snap.peaks.map((p) => `${p.hz.toFixed(2)} Hz`).join(', ') : 'none above 4.2 dB'}</dd>
              <dt>Golden ratio chain (`×1.618`)<div className="small dim">Paired with identical-pipeline random peak chance</div></dt>
              <dd data-testid="space-golden">
                {snap.golden.score !== null && snap.golden.chance !== null
                  ? `${snap.golden.score.toFixed(2)}, chance ${snap.golden.chance.toFixed(2)}${snap.golden.aboveChance ? ', above chance' : ', within chance'}`
                  : 'needs at least 2 confirmed peaks'}
              </dd>
              <dt>Octave chain (`×2.0`)<div className="small dim">Paired with identical-pipeline random peak chance</div></dt>
              <dd data-testid="space-octave">
                {snap.octave.score !== null && snap.octave.chance !== null
                  ? `${snap.octave.score.toFixed(2)}, chance ${snap.octave.chance.toFixed(2)}${snap.octave.aboveChance ? ', above chance' : ', within chance'}`
                  : 'needs at least 2 confirmed peaks'}
              </dd>
            </dl>
          </Card>

          {mode === 'sacred' ? (
            <Card>
              <h3>Landmark alignments (±0.50 Hz)</h3>
              <dl className="kv" data-testid="space-landmarks">
                {snap.landmarks
                  .filter((l) => (l.family === 'schumann' ? showSchumann : showPlanckPhi))
                  .slice(0, 12)
                  .map((l, i) => (
                    <div key={`${l.family}-${l.landmarkHz}-${i}`} style={{ display: 'contents' }}>
                      <dt>{l.landmarkHz.toFixed(2)} Hz <span className="small dim">({l.family === 'schumann' ? 'Schumann' : 'Planck-φ'})</span></dt>
                      <dd>{l.peakHz !== null && l.missHz !== null ? `peak at ${l.peakHz.toFixed(2)} Hz (${l.missHz >= 0 ? '+' : ''}${l.missHz.toFixed(2)} Hz)` : 'no peak near landmark'}</dd>
                    </div>
                  ))}
              </dl>
            </Card>
          ) : null}

          {mode === 'tree' ? <RawWavesCard waves={snap.waves} /> : null}
        </>
      ) : streaming ? (
        <Card><p className="dim">Collecting initial 4-second 1024-sample window...</p></Card>
      ) : null}

      <div className="row" style={{ marginTop: 12 }}>
        <Button size="small" variant="ghost" onClick={() => navigate('lab')}>Back to Lab</Button>
      </div>
    </div>
  );
}
