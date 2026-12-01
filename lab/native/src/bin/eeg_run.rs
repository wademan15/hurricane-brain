//! eeg-run: replay a fixture through the engine copy and print a compact summary as JSON.
//!
//! Usage: eeg-run path/to/name [--full]
//!   reads name.json {"channels": [...], "rate_hz": 256, "seed": 1, "params": {...}} and
//!   name.f32 (little-endian float32, interleaved by channel, microvolts), the same files as
//!   `hb-run` in crates/hb-engine.
//!
//! Default output, one JSON object:
//!   {"diag": {...engine counters...},
//!    "sites": [names],
//!    "frames": [{"t": s, "why": [reason per site], "tracks": [Track as in the slow frame], "states": {...}}, ...]}
//! With --full: every frame as JSON Lines, exactly as hb-run prints them (for the identity check).
//!
//! The engine is the copy in lab/native/gen/hb-engine: crates/hb-engine plus
//! patches/two_composite.patch. Nothing here computes a measurement of its own.

use hb_engine::types::{EegStream, EngineConfig, Frame, ParamValue, StreamDescription};
use hb_engine::Engine;
use std::collections::BTreeMap;
use std::io::{BufWriter, Write};

#[derive(serde::Deserialize)]
struct Meta {
    channels: Vec<String>,
    rate_hz: f64,
    #[serde(default)]
    seed: u64,
    #[serde(default)]
    params: Option<BTreeMap<String, ParamValue>>,
    #[serde(default)]
    mains_hz: Option<u32>,
    #[serde(default)]
    model: Option<String>,
}

fn die(msg: String) -> ! {
    eprintln!("{msg}");
    std::process::exit(1)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 2 || args.len() > 3 {
        eprintln!("usage: eeg-run path/to/name [--full]");
        std::process::exit(2);
    }
    let base = &args[1];
    let full = args.get(2).is_some_and(|a| a == "--full");
    let meta_txt = std::fs::read_to_string(format!("{base}.json")).unwrap_or_else(|e| die(format!("cannot read {base}.json: {e}")));
    let meta: Meta = serde_json::from_str(&meta_txt).unwrap_or_else(|e| die(format!("bad {base}.json: {e}")));
    let bytes = std::fs::read(format!("{base}.f32")).unwrap_or_else(|e| die(format!("cannot read {base}.f32: {e}")));
    if bytes.len() % 4 != 0 {
        die(format!("{base}.f32 length is not a multiple of 4"));
    }
    let samples: Vec<f32> = bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    let nch = meta.channels.len();
    let cfg = EngineConfig {
        streams: StreamDescription {
            eeg: Some(EegStream { channels: meta.channels.clone(), rate_hz: meta.rate_hz, bits: 0, model: meta.model.clone().unwrap_or_default() }),
            ..Default::default()
        },
        params: meta.params.clone(),
        seed: meta.seed,
        mains_hz: meta.mains_hz,
    };
    let mut engine = Engine::new(cfg).unwrap_or_else(|e| die(format!("engine: {e}")));
    let out = std::io::stdout();
    let mut w = BufWriter::new(out.lock());
    let per = 12 * nch;
    let mut idx: u64 = 0;
    let mut frames_out: Vec<serde_json::Value> = Vec::new();
    let mut sites: Vec<String> = Vec::new();
    for chunk in samples.chunks(per) {
        let n = chunk.len() / nch;
        engine.push_eeg(idx, &chunk[..n * nch]);
        idx += n as u64;
        for f in engine.drain() {
            if full {
                serde_json::to_writer(&mut w, &f).expect("serialize");
                w.write_all(b"\n").expect("write");
            } else if let Frame::Slow(s) = &f {
                if sites.is_empty() {
                    sites = s.spectra.iter().map(|x| x.site.clone()).collect();
                }
                let why: Vec<serde_json::Value> = s.spectra.iter().map(|x| serde_json::to_value(x.why).unwrap()).collect();
                frames_out.push(serde_json::json!({
                    "t": s.t,
                    "why": why,
                    "tracks": serde_json::to_value(&s.tracks).unwrap(),
                    "states": serde_json::to_value(&s.states).unwrap(),
                }));
            }
        }
    }
    if !full {
        let d = engine.diagnostics();
        let obj = serde_json::json!({
            "diag": {
                "slow_updates": d.slow_updates,
                "windows_analysed": d.windows_analysed,
                "windows_with_passing_peak": d.windows_with_passing_peak,
                "site_windows": d.site_windows,
                "site_windows_with_passing_peak": d.site_windows_with_passing_peak,
            },
            "sites": sites,
            "frames": frames_out,
        });
        serde_json::to_writer(&mut w, &obj).expect("serialize");
        w.write_all(b"\n").expect("write");
    }
    w.flush().expect("flush");
}
