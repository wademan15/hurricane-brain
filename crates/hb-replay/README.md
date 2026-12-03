# hb-replay

Replays raw Muse recordings (`.muse.jsonl`, schema 1, `docs/spec/muse-jsonl.md`) through the real
session glue the browser runs (`hb_wasm::Core`: EEG engine and heart engine on one clock) and
writes a calibration report (`report.md`) and a machine-readable `calibration.json`.

## Usage

```
export CARGO_TARGET_DIR=/home/user/target-replay   # optional: a private target dir
cargo run -p hb-replay --release -- \
  --s1 20261203_1500_eyes_closed.muse.jsonl \
  --s2 20261203_1515_breath_6bpm.muse.jsonl \
  --s3 20261203_1530_artifacts_math.muse.jsonl \
  --out report.md [--json calibration.json] [--quick] [--no-bench]
```

- Any of `--s1/--s2/--s3` may be left out; its section says "not recorded".
- `--json` defaults to `calibration.json` next to `report.md`.
- `--quick` runs only the default cell of the Session 1 sweep (and a 60 s benchmark prefix).
- `--no-bench` skips the benchmark; then both outputs are byte-identical across runs.
- Always use `--release`: a 600 s recording replays in about 30 s native release; a debug build is
  many times slower.

Synthetic recordings: `cargo run -p hb-replay --release --bin hb-replay-synth -- <eyes_closed|breath_6bpm|artifacts_math> <duration_s> <seed> <out.muse.jsonl>`
(the schedule is scaled to the duration).

Tests: `cargo test -p hb-replay --release` (the integration test replays six recordings twice;
in a debug build that takes several minutes).

## Sources: engine, harness, not in engine yet

Every number is labelled.

- **engine**: a field of a frame the engine produced on replay, named as `kind.field`
  (for example `slow.cascades.phi.chance.a.closeness`, `heart.coherence.score`,
  `depth.coupling[].coupled`). Frames are read generically by field name, so frame kinds and
  fields added later (`cascade` frames, `link` frames) are picked up by a rerun with no code change.
- **harness**: computed by hb-replay from the replayed raw samples, with the method in one line
  (block spectra and fits, alpha reactivity, harness IAF, ULF power, the lag analysis, the
  artifact features and thresholds). The harness's own numbers are in `calibration.json`
  `harness_params` and as constants at the top of each module.
- **engine code run by the harness**: the 8 s background-fit table calls
  `hb_engine::spectral::analyse_site` directly on raw windows.
- **not in engine yet**: a sweep or benchmark parameter the engine rejects as unknown is dropped
  from that run and reported as "not in engine yet (parameter X)"; a field no frame carries is
  null with "engine does not output <field> yet". Nothing is invented in their place.

## Reconstruction (what the replay pushes)

- Classic EEG: each channel's 16-bit counter is unwrapped; a frame for counter k is pushed when
  all four channels' packets for k have arrived, at `first_index = (k - k0) * 12`, in counter
  order. If a channel's packet for k is still missing once a packet 3 or more counters later has
  arrived, k is dropped and the engine sees a 12-sample gap (it repairs or gates it itself). Late
  and duplicate packets are discarded and counted.
- After a `ble` reconnect counters restart: a new segment continues from the arrival-time
  estimate, `prev_end + round(elapsed_s * 256 / 12) * 12 - 12` (both arrivals mark a packet's
  end, hence the `- 12`), never below `prev_end`.
- Athena: one subpacket per counter (8-bit, unwrapped with the arrival time so a gap of more than
  256 packets still unwraps); fNIRS optodes are passed with their names.
- PPG (3 channels, 6 samples at 64 Hz) is assembled by counter like EEG; the Classic `ir` channel
  is given to the engine as `infrared`, the name the live app uses (`CLASSIC_PPG_NAMES`).
- Motion: accelerometer and gyroscope packets with the same counter make one frame of 3 samples
  at 52 Hz; each sample is pushed with `push_motion`.
- Clock: EEG session time is `index / 256`. Each stream's offset is the offline minimum over its
  complete frames of `arrival_s - end_index / rate`; a secondary sample is placed at
  `off_stream + idx / rate - off_eeg`. Live, the app estimates the offsets over a sliding window
  (`app/src/device/clock.ts`); the offline global minimum can differ from what the app had at
  the time by the latency drift inside that window.
- Blocks come from start/end markers, else the header `schedule` (seconds from the first data
  line). Start/end markers are pushed to the engine as `block_start` / `block_end`. In
  breath_6bpm the pacer is set to 5 s in, 5 s out during `breath_paced`.
- Frames are drained after every push. Wave frames are counted and dropped; numeric arrays longer
  than 64 values (spectra) are replaced by their length before analysis.

## Report sections

1. **Hardware Integrity Audit** (harness): effective rate per stream, packet drop % from the
   unwrapped counters, the recorder's `packet_gap` events, the longest gap between packets, arrival
   jitter (p50 / p99 inter-arrival vs nominal), derived contact (the recorder's `hsi`, computed from
   1 s of raw SD; not the Muse's own horseshoe indicator), disconnects, and the engine's frame census.
2. **Session 1, eyes_closed**: block-averaged spectra per site with four or five background
   curves (the current slow-path curve as `bg_curve_terms` says, today a quadratic in log-log over
   2-45 Hz; a quartic; a single power law 1-45 Hz; the FOOOF knee; the cascade path's linear range
   when `cascade_fit_lo_hz/hi_hz` exist), residual alpha per curve and whether a curve absorbs
   alpha; the engine's own `fit_background` on 8 s windows; alpha reactivity; IAF (engine track,
   `cascade.iaf` when present, harness); the sweep over tolerance x window, with golden beside
   octave and chance A in every row, Tort PAC (`depth.coupling`) and dPAC (`cascade.pac`); and the cascade background model x
   spectrum sites sweep (`cascade_aperiodic` linear | knee x `cascade_spectrum` all | ears), with
   `aperiodic_knee_hz` and `aperiodic_rms_db` to compare the two background models (full mode only).
3. **Session 2, breath_6bpm**: optical beats and flagged share, HRV continuity, heart fields by
   block, `heart.coupling` with chance and p, `link` frames (kind "link", or a `link` block in heart frames) when present, harness ULF power near
   0.1 Hz (direct and envelopes), the heart-rate to alpha-envelope lag with a circular-shift chance
   level, and the SST trace when the engine outputs one.
4. **Session 3, artifacts_math**: per-block distributions of five features (0.25 s epochs), Youden
   thresholds against cue windows, flag rates by block at the recommended thresholds and at the
   engine's values (when it has the parameters), the engine's own artifact flags by block, and two
   critical checks with PASS / FAIL / NOT MEASURABLE and their numbers.
5. **Compute budget** (wall clock, native, not deterministic): whole Core per 0.25 s tick (mean,
   p99), and separable costs by difference (chance surrogates, PAC surrogates, depth frames,
   cascade surrogates when the parameters exist). Anything over 25 ms per tick is flagged. A phone
   running WebAssembly is typically 3-10x slower (an estimate).

`calibration.json`: `schema_version`, `engine_version`, `seed`, `mode`, `inputs` (file, FNV-1a 64
hash, protocol, duration), `params_in_force` (the engine's full parameter set), `harness_params`,
`recommendations` (`param, current, recommended, basis, n, source`; proposals only, hb-engine is
never edited), `sections`, and `benchmark` unless `--no-bench`.

## Limits

- Synthetic and simulator fixtures test the harness, not a brain. Thresholds and verdicts from
  them mean nothing about real headsets.
- Harness features are not the engine's: a threshold recommended for `rho_emg` or `sfm` assumes
  the cascade path defines them the same way (power 55-115 / 1-45 Hz; flatness 35-100 Hz). `theta_a`
  is a 0.1 s step amplitude, not a peak-to-peak range. Check before adopting.
- Cue windows decide what counts as an artifact epoch (from a cue to the next cue; blinks and pops
  at most 1.5 s), so Youden's J depends on how promptly the person followed the cue.
- Epoch features are autocorrelated (1 s windows, 0.25 s hop); the Mann-Whitney z overstates
  significance and is reported as an effect size.
- The 8 s engine-fit table runs on raw samples without the engine's conditioning filters (the
  multitaper removes each window's linear trend). Mains is excluded by the header's `mains_hz`.
- The ULF direct power on a dry, DC-coupled Muse is dominated by electrode drift.
- In the sweep, a window the engine rejects for `slow_window_s` is retried without it so the cascade
  parameters still run; the slow-frame metrics of that cell then carry the rejection as reason.
- The benchmark measures one run per configuration; differences under about 0.2 ms per tick are
  noise. Complexity measures alone are not separable by parameters.
