//! Section 1: hardware integrity audit. All harness (computed from the recording's packets).

use crate::assemble::Assembled;
use crate::frames;
use crate::replay::Prepared;
use crate::util::{fmt, num, quantile};
use crate::Session;
use serde_json::{json, Map, Value};
use std::fmt::Write;

fn stream(name: &str, a: Option<&Assembled>, rate: f64, prep: &Prepared, ble_stream: &str) -> (Value, String) {
    let gaps: Vec<&crate::jsonl::BleRec> = prep.rec.ble.iter().filter(|b| b.event == "packet_gap" && b.stream.as_deref() == Some(ble_stream)).collect();
    let gap_missing: u64 = gaps.iter().filter_map(|b| b.missing).sum();
    let Some(a) = a else {
        return (json!({ "present": false }), format!("| {name} | not recorded | | | | | | |\n"));
    };
    let pp = a.per_packet.max(1) as f64;
    let received: u64 = a.channels.iter().map(|c| c.packets).sum();
    let expected: u64 = a.channels.iter().map(|c| c.expected).sum();
    let drop = if expected > 0 { Some(100.0 * (1.0 - received as f64 / expected as f64)) } else { None };
    // Effective rate per packet channel: samples received over the span of arrivals.
    let rates: Vec<f64> = a
        .channels
        .iter()
        .filter_map(|c| match (c.first_ms, c.last_ms) {
            (Some(f), Some(l)) if l > f => Some((c.packets as f64 * pp) / ((l - f) / 1000.0 + pp / rate)),
            _ => None,
        })
        .collect();
    let eff = crate::util::mean(&rates);
    let max_gap = a.channels.iter().map(|c| c.max_gap_ms).fold(0.0, f64::max);
    let ia: Vec<f64> = a.channels.iter().flat_map(|c| c.inter_arrival_ms.iter().copied()).collect();
    let nominal = pp / rate * 1000.0;
    let (p50, p99) = (quantile(&ia, 0.5), quantile(&ia, 0.99));
    let late: u64 = a.channels.iter().map(|c| c.late).sum();
    let dups: u64 = a.channels.iter().map(|c| c.duplicates).sum();
    let j = json!({
        "present": true,
        "nominal_rate_hz": rate,
        "effective_rate_hz": num(eff),
        "packets_received": received,
        "packets_expected_from_seq": expected,
        "packet_drop_pct": num(drop),
        "ble_packet_gap_events": gaps.len(),
        "ble_packet_gap_missing": gap_missing,
        "max_gap_ms": num(Some(max_gap)),
        "inter_arrival_ms": { "nominal": num(Some(nominal)), "p50": num(p50), "p99": num(p99) },
        "frames_complete": a.frames.len(),
        "frames_dropped_incomplete": a.dropped_incomplete,
        "late_packets": late,
        "duplicate_packets": dups,
        "segments": a.segments,
        "samples_per_packet": a.per_packet,
    });
    let row = format!(
        "| {name} | {} (nominal {rate}) | {} | {} / {} | {} | {} | {} / {} (nominal {}) | {} incomplete, {} late, {} dup |\n",
        fmt(eff),
        fmt(drop),
        gaps.len(),
        gap_missing,
        fmt(Some(max_gap)),
        a.segments,
        fmt(p50),
        fmt(p99),
        fmt(Some(nominal)),
        a.dropped_incomplete,
        late,
        dups
    );
    (j, row)
}

pub fn session(s: &Session) -> (Value, String) {
    let p = &s.prep;
    let mut md = String::new();
    let dur = p.rec.t0_ms.map(|t0| (p.rec.last_t_ms - t0) / 1000.0);
    let _ = writeln!(md, "#### {} (`{}`, {}, {})\n", s.label, s.file, p.rec.device_model, p.rec.family);
    let _ = writeln!(md, "Recorded span {} s; clock offsets (offline minimum latency): EEG {} s, PPG {} s, IMU {} s. Footer: {}.\n", fmt(dur), fmt(Some(p.off_eeg)), fmt(p.off_ppg), fmt(p.off_motion), if p.rec.footer.is_some() { "present" } else { "absent (recording ended without one)" });
    md.push_str("| stream | effective rate, Hz | packet drop % (seq) | ble packet_gap events / missing | max gap, ms | segments | inter-arrival p50 / p99, ms | assembly |\n|---|---|---|---|---|---|---|---|\n");
    let (je, re) = stream("EEG", Some(&p.eeg), p.rec.eeg_rate, p, "eeg");
    let (jp, rp) = stream(if p.rec.family == "athena" { "optics (fNIRS)" } else { "PPG" }, p.ppg.as_ref(), p.rec.ppg_rate, p, if p.rec.family == "athena" { "fnirs" } else { "ppg" });
    let (jm, rm) = stream("IMU (accel+gyro pairs)", p.motion.as_ref(), p.rec.imu_rate, p, "imu");
    md.push_str(&re);
    md.push_str(&rp);
    md.push_str(&rm);
    // Derived contact.
    let mut hsi = Map::new();
    md.push_str("\nDerived contact (recorder's `hsi`, computed from 1 s of raw SD; a recorder diagnostic, not the Muse's own horseshoe indicator): % of records with value 1 (good)\n\n| channel | good % | ok % | bad % | null % | records |\n|---|---|---|---|---|---|\n");
    for (c, name) in p.rec.eeg_channels.iter().enumerate() {
        let n = p.rec.hsi.len();
        let cnt = |v: Option<u32>| p.rec.hsi.iter().filter(|h| h.values.get(c).copied().flatten() == v).count();
        let pct = |k: usize| if n > 0 { Some(100.0 * k as f64 / n as f64) } else { None };
        let (g, o, b, z) = (cnt(Some(1)), cnt(Some(2)), cnt(Some(4)), cnt(None));
        hsi.insert(name.clone(), json!({ "good_pct": num(pct(g)), "ok_pct": num(pct(o)), "bad_pct": num(pct(b)), "null_pct": num(pct(z)), "records": n }));
        let _ = writeln!(md, "| {name} | {} | {} | {} | {} | {n} |", fmt(pct(g)), fmt(pct(o)), fmt(pct(b)), fmt(pct(z)));
    }
    let disconnects = p.rec.ble.iter().filter(|b| b.event == "disconnect").count();
    let reconnects = p.rec.ble.iter().filter(|b| b.event == "reconnect").count();
    let _ = writeln!(md, "\nEEG samples filled by linear interpolation for the harness analyses (runs up to the engine's gap_repair_max_samples): {:?} per channel.", p.repaired);
    let _ = writeln!(md, "\nDisconnects: {disconnects} (reconnects {reconnects}). Unparseable lines: {}; unknown record types skipped: {}; EEG records for channels not in the header list (e.g. AUX) skipped: {}.\n", p.rec.bad_lines, p.rec.unknown_records, p.rec.skipped_channel_records);
    // Engine frame census: shows which frame kinds the engine produced on this recording.
    let mut kinds: std::collections::BTreeMap<String, usize> = std::collections::BTreeMap::new();
    for f in &s.main.frames {
        *kinds.entry(frames::kind(f).to_string()).or_default() += 1;
    }
    kinds.insert("wave".into(), s.main.wave_frames);
    let census: Vec<String> = kinds.iter().map(|(k, v)| format!("{k} {v}")).collect();
    let _ = writeln!(md, "Engine frames produced on replay (engine): {}.\n", census.join(", "));
    let j = json!({
        "file": s.file,
        "protocol": p.rec.protocol,
        "device_model": p.rec.device_model,
        "recorded_span_s": num(dur),
        "clock_offset_s": { "eeg": num(Some(p.off_eeg)), "ppg": num(p.off_ppg), "imu": num(p.off_motion), "method": "offline global minimum of arrival - end_index/rate (live uses a sliding window, app/src/device/clock.ts)" },
        "eeg": je, "ppg": jp, "imu": jm,
        "derived_contact": Value::Object(hsi),
        "eeg_samples_repaired_for_harness": p.repaired,
        "disconnects": disconnects,
        "reconnects": reconnects,
        "bad_lines": p.rec.bad_lines,
        "unknown_records": p.rec.unknown_records,
        "engine_frame_counts": kinds,
        "source": "harness",
    });
    (j, md)
}

pub fn run(sessions: &[Option<&Session>; 3]) -> (Value, String) {
    let mut md = String::from("## 1. Hardware Integrity Audit\n\nSource: harness (packet counters, arrival times and recorder records of each file). Packet drop % = 1 - received / expected, where expected is the unwrapped counter span per channel and segment. Effective rate = samples received / span of arrivals. Max gap = longest time between consecutive packets of one channel within a connection segment.\n\n");
    let mut j = Map::new();
    for (i, s) in sessions.iter().enumerate() {
        let key = ["s1", "s2", "s3"][i];
        match s {
            Some(s) => {
                let (sj, smd) = session(s);
                j.insert(key.into(), sj);
                md.push_str(&smd);
            }
            None => {
                j.insert(key.into(), json!("not recorded"));
                let _ = writeln!(md, "#### {}: not recorded\n", ["Session 1 (eyes_closed)", "Session 2 (breath_6bpm)", "Session 3 (artifacts_math)"][i]);
            }
        }
    }
    (Value::Object(j), md)
}

