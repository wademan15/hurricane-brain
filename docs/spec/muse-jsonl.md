# Raw Muse session recording: `.muse.jsonl` (schema 1)

The calibration recorder (app, You › Lab › Record calibration session) writes one JSON object per
line. Values are exactly what the headset sent, decoded to physical units only where the scale is
exact and published (EEG µV, accelerometer g, gyroscope °/s). Nothing is filtered, smoothed,
resampled, interpolated or held. A crash or a Bluetooth drop leaves a valid file up to the last
flushed line (at most about 2 s lost): every line stands alone, and the footer is optional.

Readers: `crates/hb-replay` (Rust). Writer: `app/src/device/jsonl/`.

## Clock

`t_ms` is the host arrival time of the notification that carried the record, in float64
milliseconds since the recording started (`0.0` on the header). It is the same monotonic clock as
the app's session clock (`performance.now()` quantized to whole microseconds before decoding), so
arrival jitter, bursts and gaps are preserved exactly as the radio delivered them. Several records
decoded from one notification share its `t_ms`. Lines are written in arrival order, so `t_ms` never
decreases. Markers are stamped on the same clock at the moment the app emitted them.

`seq` is the packet counter exactly as sent: 16-bit for Classic (wraps 65535 → 0), 8-bit for
Athena subpackets (wraps 255 → 0). Readers unwrap it.

## Record types

### header (line 1)

```json
{"type":"header","schema_version":1,"t_ms":0.0,"session_id":"2026-12-03T15:00:00Z_eyes_closed",
 "protocol":"eyes_closed","started_utc":"2026-12-03T15:00:00.000Z",
 "device_model":"muse_2","device_name":"Muse-1A2B","firmware":"1.3.4","hardware":"…","protocol_family":"classic",
 "preset":"p50","eeg_fs_hz":256,"ppg_fs_hz":64,"imu_fs_hz":52,"mains_hz":60,"eeg_units":"uV",
 "raw_unfiltered":true,"simulated":false,
 "eeg_channels":["TP9","AF7","AF8","TP10"],"ppg_channels":["ambient","ir","red"],
 "hsi":{"derived":true,"method":"sd_1s","good_max_sd_uv":50,"ok_max_sd_uv":100,"flat_sd_uv":1,"rail_uv":980},
 "schedule":[{"block":"baseline","start_s":0,"end_s":120}, …],
 "app_version":"…"}
```

- `protocol`: `eyes_closed | breath_6bpm | artifacts_math | free`.
- `device_model`: `muse_2` (Classic protocol with the optical sensor), `muse_classic` (Classic
  without it: Muse 2016), `muse_s_athena` (Athena protocol), `simulator` (the in-app simulator; it
  speaks the Muse 2 Classic protocol byte for byte).
- `mains_hz`: 50, 60 or null (the app's setting; null = auto).
- `schedule`: the protocol's timed blocks, in seconds from the header (t_ms 0). Block markers are
  written when each falls due, stamped with the time they were actually written.

### eeg

Classic (one notification per electrode, 12 samples, the native packet):

```json
{"type":"eeg","t_ms":1245.31,"seq":1042,"ch":"TP9","samples":[12.2,-3.4, … 12 values µV]}
```

`ch` is `TP9 | AF7 | AF8 | TP10 | AUX`. µV = 0.48828125 × (raw12 − 2048), exact in float64.

Athena (one subpacket holds every channel):

```json
{"type":"eeg","t_ms":1245.31,"seq":17,"samples":{"TP9":[…],"AF7":[…],"AF8":[…],"TP10":[…],"AUX1":[…],…}}
```

4 samples per channel (4-channel mode) or 2 (8-channel mode). µV = (raw14 − 8192) × 1450 / 16383.

### ppg (Classic optical sensor, Muse 2 and Muse S on Classic firmware)

The Muse 2 sends its three optical channels as three separate notifications (characteristics
0x000f, 0x0010, 0x0011), each with its own counter and arrival time. They are recorded one per line
so the arrival of each is kept:

```json
{"type":"ppg","t_ms":1250.10,"seq":318,"ch":"ir","samples":[6 raw 24-bit ADC counts]}
```

`ch`: 0x000f → `ambient`, 0x0010 → `ir`, 0x0011 → `red` (muse-lsl PPG1/2/3; mapping and sources in
`app/src/device/NOTES.md`). Counts are unscaled integers.

### fnirs (Athena optics)

```json
{"type":"fnirs","t_ms":1250.10,"seq":44,"optodes":{"LO_NIR":[…],"RO_NIR":[…], …}}
```

Raw 20-bit counts. Names per `ATHENA_OPTICS_16` in `app/src/device/muse/constants.ts`; 4, 8 or 16
optodes by preset; 3, 2 or 1 samples each.

### accel, gyro

```json
{"type":"accel","t_ms":1254.00,"seq":210,"samples":[[ax,ay,az],[ax,ay,az],[ax,ay,az]]}
{"type":"gyro","t_ms":1254.05,"seq":210,"samples":[[gx,gy,gz],[gx,gy,gz],[gx,gy,gz]]}
```

Accelerometer in g (raw × 0.0000610352), gyroscope in °/s (raw × 0.0074768 Classic, × −0.0074768
Athena). Athena sends both in one IMU subpacket; it is written as an `accel` and a `gyro` line
with the same `seq` and `t_ms`.

### telemetry (Classic, about 0.1 Hz) and battery (Athena)

```json
{"type":"telemetry","t_ms":10230.2,"seq":3,"battery_pct":84.2,"fuel_gauge_mv":3920.4,"temperature_raw":1240}
{"type":"battery","t_ms":10230.2,"battery_pct":84.0}
```

### rr (chest strap, optional)

Written only when a chest strap (Polar H10 or any standard Bluetooth heart rate strap) is paired
alongside the headset. One line per heart rate notification (about 1 a second), on the same clock
as the headset. `rr_raw` are the beat intervals exactly as sent, in 1/1024 s; `rr_ms` the same in
milliseconds. `contact` is the strap's skin contact flag (null when the strap has none). The strap's
link changes are `ble` lines with `"device":"strap"`.

```json
{"type":"rr","t_ms":5120.4,"hr_bpm":64,"contact":true,"rr_raw":[958],"rr_ms":[935.547]}
```

### ecg (Polar chest strap, optional)

Polar straps (H10) also stream raw ECG over the Polar Measurement Data service. The app starts it
when the strap is paired; other straps simply have none. One line per notification (about 10 a
second, about 73 samples each at 130 Hz). `uv` are the samples exactly as sent, in microvolts;
`sensor_ns` is the strap's own clock at the last sample (a decimal string, it exceeds 2^53).
PMD control-point replies are logged as `control` lines with `"device":"strap"` and the raw bytes
in `hex`.

```json
{"type":"ecg","t_ms":5121.0,"fs_hz":130,"sensor_ns":"599634983000000000","uv":[-104,-98,…]}
```

### hsi (derived electrode contact, 1 Hz)

The Muse does not send its horseshoe indicator over Bluetooth. The recorder derives a
horseshoe-style score per EEG channel from the last 1 s of raw samples of that channel and marks
it as derived:

```json
{"type":"hsi","t_ms":1300.0,"derived":true,"values":{"TP9":1,"AF7":2,"AF8":1,"TP10":4},"sd_uv":{"TP9":11.2,…},"battery_pct":84}
```

1 = good (flat < SD ≤ good_max), 2 = ok (good_max < SD ≤ ok_max), 4 = bad (SD > ok_max, SD ≤ flat,
or any sample at or beyond ±rail). `null` when that channel had fewer than 128 samples in the last
second. Thresholds are in the header (`hsi`) and in spec section 14 ("Recorder derived contact").
Analyses must treat these as a recorder diagnostic, not a measurement.

### marker

```json
{"type":"marker","t_ms":120000.0,"block":"eyes_closed","phase":"start","note":"optional"}
```

- `block`: `baseline | eyes_closed | breath_paced | blinks | jaw_clench | head_sway | mental_math | sensor_pop | recovery | flag`.
- `phase`: `start | end | manual_flag | cue`.
  - `manual_flag`: the person tapped Flag artifact (`block` is the block in force).
  - `cue`: an instruction shown inside a block, ground truth for the artifact ROC. Notes used:
    `blink`, `look_left`, `look_right` (blinks), `clench`, `relax`, `furrow` (jaw_clench),
    `nod`, `turn`, `sway` (head_sway), `inhale`, `exhale` (breath_paced), `lift`, `reseat`
    (sensor_pop).

### ble

```json
{"type":"ble","t_ms":48210.4,"event":"packet_gap","stream":"eeg","ch":"TP9","detail":"TP9 seq jump 1042->1045","missing":2}
{"type":"ble","t_ms":50210.4,"event":"disconnect","detail":"…"}
{"type":"ble","t_ms":53110.0,"event":"reconnect","detail":"Muse-1A2B classic p50"}
```

`packet_gap`: a stream's counter skipped; `missing` = packets lost. Counters restart after a
reconnect; the first packet after one is not a gap.

### control

```json
{"type":"control","t_ms":812.0,"json":{"fw":"1.3.4","hw":"…","rc":0}}
```

A JSON reply the headset sent on its control characteristic.

### footer (last line, when the recording ended normally)

```json
{"type":"footer","t_ms":600100.0,"packets_written":42180,"dropped_seq_count":3,"ended":"complete"}
```

`ended`: `complete` (the protocol ran to its end) or `stopped` (stopped early). A file without a
footer ended by a crash or a closed tab; everything before it is valid.

## Protocols

| protocol | blocks (seconds) |
| --- | --- |
| `eyes_closed` | baseline 0–120 (eyes open), eyes_closed 120–600 |
| `breath_6bpm` | baseline 0–120 (eyes closed, natural breath), breath_paced 120–480 (5 s in, 5 s out), recovery 480–600 |
| `artifacts_math` | baseline 0–60, blinks 60–120, recovery 120–150, jaw_clench 150–210, recovery 210–240, head_sway 240–300, recovery 300–330, mental_math 330–510, sensor_pop 510–600 |
| `free` | none: markers only from Flag artifact |

The schedule clock starts at the header (t_ms 0). A 30 s stillness and contact settle runs before
the header is written (the countdown pauses while the head moves) and is not recorded.

## File name

`{YYYYMMDD_HHMM}_{protocol}.muse.jsonl` (local time at start), optionally `.gz` on export.
