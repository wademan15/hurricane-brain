//! Reader for raw Muse recordings, `.muse.jsonl` schema 1 (`docs/spec/muse-jsonl.md`).
//!
//! Every line stands alone. A line that is not valid JSON, or a record of a type this reader does
//! not know, is counted and skipped (a crash can leave a half-written last line). Nothing is
//! filtered, resampled or held: the records keep their arrival time `t_ms` and raw `seq`.

use serde_json::Value;

/// One schedule block from the header, seconds from the first data line.
#[derive(Clone, Debug, PartialEq)]
pub struct ScheduleBlock {
    pub block: String,
    pub start_s: f64,
    pub end_s: f64,
}

/// Packet from a stream recorded one channel per line (Classic EEG, Classic PPG) or all channels
/// in one line (Athena EEG, fNIRS, IMU). `ch` indexes the stream's channel list; for a packet that
/// holds every channel `ch` is 0 and `data` is interleaved by channel.
#[derive(Clone, Debug, PartialEq)]
pub struct Packet {
    pub t_ms: f64,
    pub seq: u32,
    pub ch: usize,
    pub data: Vec<f64>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct MarkerRec {
    pub t_ms: f64,
    pub block: String,
    pub phase: String,
    pub note: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct BleRec {
    pub t_ms: f64,
    pub event: String,
    pub stream: Option<String>,
    pub missing: Option<u64>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct HsiRec {
    pub t_ms: f64,
    /// Per EEG channel (header order): the derived score, or None for a null.
    pub values: Vec<Option<u32>>,
}

/// A parsed recording.
#[derive(Clone, Debug, Default)]
pub struct Recording {
    pub header: Value,
    pub protocol: String,
    pub device_model: String,
    /// "classic" or "athena".
    pub family: String,
    pub eeg_rate: f64,
    pub ppg_rate: f64,
    pub imu_rate: f64,
    pub mains_hz: Option<u32>,
    pub eeg_channels: Vec<String>,
    pub ppg_channels: Vec<String>,
    pub schedule: Vec<ScheduleBlock>,
    /// t_ms of the first data line after the header: the schedule clock's zero.
    pub t0_ms: Option<f64>,
    pub eeg: Vec<Packet>,
    pub ppg: Vec<Packet>,
    pub fnirs: Vec<Packet>,
    pub accel: Vec<Packet>,
    pub gyro: Vec<Packet>,
    pub hsi: Vec<HsiRec>,
    pub markers: Vec<MarkerRec>,
    pub ble: Vec<BleRec>,
    pub footer: Option<Value>,
    pub last_t_ms: f64,
    pub lines: usize,
    pub bad_lines: usize,
    pub unknown_records: usize,
    /// EEG records naming a channel outside `eeg_channels` (for example AUX), skipped.
    pub skipped_channel_records: usize,
}

fn f(v: &Value, k: &str) -> Option<f64> {
    v.get(k).and_then(Value::as_f64)
}

fn s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(str::to_string)
}

fn nums(v: &Value) -> Option<Vec<f64>> {
    v.as_array().map(|a| a.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect())
}

fn strs(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default()
}

/// Parse the text of a recording.
pub fn parse(text: &str) -> Result<Recording, String> {
    let mut r = Recording::default();
    let mut have_header = false;
    // Athena optode names in the order first seen (header ppg_channels wins when it lists them).
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        r.lines += 1;
        let v: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(_) => {
                r.bad_lines += 1;
                continue;
            }
        };
        let ty = v.get("type").and_then(Value::as_str).unwrap_or("");
        let t_ms = f(&v, "t_ms").unwrap_or(f64::NAN);
        if ty == "header" {
            if have_header {
                r.unknown_records += 1;
                continue;
            }
            have_header = true;
            read_header(&mut r, &v)?;
            continue;
        }
        if !have_header {
            return Err("the first line is not a header record".into());
        }
        if !t_ms.is_finite() {
            r.bad_lines += 1;
            continue;
        }
        if ty != "footer" && r.t0_ms.is_none() {
            r.t0_ms = Some(t_ms);
        }
        r.last_t_ms = r.last_t_ms.max(t_ms);
        let seq = v.get("seq").and_then(Value::as_u64).map(|x| x as u32);
        match ty {
            "eeg" => {
                let Some(seq) = seq else {
                    r.bad_lines += 1;
                    continue;
                };
                match v.get("samples") {
                    Some(Value::Array(_)) => {
                        // Classic: one channel per line.
                        let ch = s(&v, "ch").unwrap_or_default();
                        match r.eeg_channels.iter().position(|c| *c == ch) {
                            Some(i) => r.eeg.push(Packet { t_ms, seq, ch: i, data: nums(&v["samples"]).unwrap_or_default() }),
                            None => r.skipped_channel_records += 1,
                        }
                    }
                    Some(Value::Object(m)) => {
                        // Athena: every channel in one subpacket, interleaved here in header order.
                        let cols: Vec<Vec<f64>> = r.eeg_channels.iter().map(|c| m.get(c).and_then(nums).unwrap_or_default()).collect();
                        let n = cols.iter().map(Vec::len).min().unwrap_or(0);
                        let mut data = Vec::with_capacity(n * cols.len());
                        for i in 0..n {
                            for c in &cols {
                                data.push(c[i]);
                            }
                        }
                        r.eeg.push(Packet { t_ms, seq, ch: 0, data });
                    }
                    _ => r.bad_lines += 1,
                }
            }
            "ppg" => {
                let (Some(seq), Some(ch)) = (seq, s(&v, "ch")) else {
                    r.bad_lines += 1;
                    continue;
                };
                match r.ppg_channels.iter().position(|c| *c == ch) {
                    Some(i) => r.ppg.push(Packet { t_ms, seq, ch: i, data: nums(&v["samples"]).unwrap_or_default() }),
                    None => r.skipped_channel_records += 1,
                }
            }
            "fnirs" => {
                let (Some(seq), Some(Value::Object(m))) = (seq, v.get("optodes")) else {
                    r.bad_lines += 1;
                    continue;
                };
                if r.ppg_channels.is_empty() {
                    r.ppg_channels = m.keys().cloned().collect();
                }
                let cols: Vec<Vec<f64>> = r.ppg_channels.iter().map(|c| m.get(c).and_then(nums).unwrap_or_default()).collect();
                let n = cols.iter().map(Vec::len).min().unwrap_or(0);
                let mut data = Vec::with_capacity(n * cols.len());
                for i in 0..n {
                    for c in &cols {
                        data.push(c[i]);
                    }
                }
                r.fnirs.push(Packet { t_ms, seq, ch: 0, data });
            }
            "accel" | "gyro" => {
                let Some(seq) = seq else {
                    r.bad_lines += 1;
                    continue;
                };
                let mut data = Vec::new();
                for smp in v.get("samples").and_then(Value::as_array).into_iter().flatten() {
                    let xyz = nums(smp).unwrap_or_default();
                    if xyz.len() == 3 {
                        data.extend_from_slice(&xyz);
                    }
                }
                let p = Packet { t_ms, seq, ch: 0, data };
                if ty == "accel" {
                    r.accel.push(p)
                } else {
                    r.gyro.push(p)
                }
            }
            "hsi" => {
                let vals = v.get("values");
                let values = r.eeg_channels.iter().map(|c| vals.and_then(|m| m.get(c)).and_then(Value::as_u64).map(|x| x as u32)).collect();
                r.hsi.push(HsiRec { t_ms, values });
            }
            "marker" => r.markers.push(MarkerRec { t_ms, block: s(&v, "block").unwrap_or_default(), phase: s(&v, "phase").unwrap_or_default(), note: s(&v, "note") }),
            "ble" => r.ble.push(BleRec { t_ms, event: s(&v, "event").unwrap_or_default(), stream: s(&v, "stream"), missing: v.get("missing").and_then(Value::as_u64) }),
            "footer" => r.footer = Some(v),
            "telemetry" | "battery" | "control" => {}
            _ => r.unknown_records += 1,
        }
    }
    if !have_header {
        return Err("no header record".into());
    }
    Ok(r)
}

fn read_header(r: &mut Recording, h: &Value) -> Result<(), String> {
    let schema = h.get("schema_version").and_then(Value::as_u64).unwrap_or(0);
    if schema != 1 {
        return Err(format!("unsupported schema_version {schema} (this reader knows 1)"));
    }
    r.header = h.clone();
    r.protocol = s(h, "protocol").unwrap_or_else(|| "free".into());
    r.device_model = s(h, "device_model").unwrap_or_default();
    r.family = s(h, "protocol_family").unwrap_or_else(|| if r.device_model == "muse_s_athena" { "athena".into() } else { "classic".into() });
    r.eeg_rate = f(h, "eeg_fs_hz").unwrap_or(256.0);
    r.ppg_rate = f(h, "ppg_fs_hz").unwrap_or(64.0);
    r.imu_rate = f(h, "imu_fs_hz").unwrap_or(52.0);
    r.mains_hz = h.get("mains_hz").and_then(Value::as_u64).map(|x| x as u32);
    r.eeg_channels = strs(h.get("eeg_channels"));
    if r.eeg_channels.is_empty() {
        return Err("header lists no eeg_channels".into());
    }
    r.ppg_channels = strs(h.get("ppg_channels"));
    for b in h.get("schedule").and_then(Value::as_array).into_iter().flatten() {
        if let (Some(block), Some(a), Some(e)) = (s(b, "block"), f(b, "start_s"), f(b, "end_s")) {
            r.schedule.push(ScheduleBlock { block, start_s: a, end_s: e });
        }
    }
    Ok(())
}

/// FNV-1a, 64 bit, as 16 hex digits: the input file's identity in calibration.json.
pub fn fnv1a64(bytes: &[u8]) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01B3);
    }
    format!("{h:016x}")
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEAD: &str = r#"{"type":"header","schema_version":1,"t_ms":0.0,"protocol":"eyes_closed","device_model":"muse_2","protocol_family":"classic","eeg_fs_hz":256,"ppg_fs_hz":64,"imu_fs_hz":52,"mains_hz":60,"eeg_channels":["TP9","AF7","AF8","TP10"],"ppg_channels":["ambient","ir","red"],"schedule":[{"block":"baseline","start_s":0,"end_s":12},{"block":"eyes_closed","start_s":12,"end_s":60}]}"#;

    #[test]
    fn parses_header_and_records() {
        let text = format!(
            "{HEAD}\n{}\n{}\n{}\n{}\nnot json\n{}\n",
            r#"{"type":"eeg","t_ms":10.5,"seq":7,"ch":"AF7","samples":[1,2,3,4,5,6,7,8,9,10,11,12]}"#,
            r#"{"type":"eeg","t_ms":10.5,"seq":7,"ch":"AUX","samples":[1,2,3,4,5,6,7,8,9,10,11,12]}"#,
            r#"{"type":"gyro","t_ms":11.0,"seq":3,"samples":[[1,2,3],[4,5,6],[7,8,9]]}"#,
            r#"{"type":"marker","t_ms":12.0,"block":"baseline","phase":"start"}"#,
            r#"{"type":"footer","t_ms":20.0,"packets_written":3}"#
        );
        let r = parse(&text).unwrap();
        assert_eq!(r.protocol, "eyes_closed");
        assert_eq!(r.mains_hz, Some(60));
        assert_eq!(r.schedule.len(), 2);
        assert_eq!(r.t0_ms, Some(10.5));
        assert_eq!(r.eeg.len(), 1);
        assert_eq!(r.eeg[0].ch, 1);
        assert_eq!(r.skipped_channel_records, 1);
        assert_eq!(r.gyro[0].data.len(), 9);
        assert_eq!(r.markers.len(), 1);
        assert_eq!(r.bad_lines, 1);
        assert!(r.footer.is_some());
    }

    #[test]
    fn rejects_missing_header() {
        assert!(parse(r#"{"type":"eeg","t_ms":1,"seq":1,"ch":"TP9","samples":[]}"#).is_err());
    }
}
