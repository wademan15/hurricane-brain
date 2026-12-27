//! Replays one `.muse.jsonl` recording and writes the engine's frames, one JSON object per line,
//! for analysis outside this crate (real recordings, app-side gates, the storm).
//!
//! Usage: hb-replay-frames <in.muse.jsonl> <out.jsonl> [kinds, comma separated; default slow] [params JSON]
//! HB_KEEP_ARRAYS=1 keeps the spectra in the frames (the storm reads them).
//!
//! The first line is `{"kind":"meta",...}` with the blocks on the session clock, the engine
//! version and the audited gaps.

use hb_replay::frames::kind;
use hb_replay::replay::{prepare, replay, ReplayOpts};
use serde_json::{json, Map, Value};
use std::io::{BufWriter, Write};

fn go() -> Result<(), String> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    if a.len() < 2 {
        return Err("usage: hb-replay-frames <in.muse.jsonl> <out.jsonl> [kinds] [params JSON]".into());
    }
    let text = std::fs::read_to_string(&a[0]).map_err(|e| format!("{}: {e}", a[0]))?;
    let p = prepare(hb_replay::jsonl::parse(&text)?)?;
    let kinds: Vec<&str> = a.get(2).map(String::as_str).unwrap_or("slow").split(',').collect();
    let params: Map<String, Value> = match a.get(3) {
        Some(s) => serde_json::from_str(s).map_err(|e| format!("params: {e}"))?,
        None => Map::new(),
    };
    let out = replay(&p, &params, &ReplayOpts { keep_arrays: std::env::var_os("HB_KEEP_ARRAYS").is_some(), ..Default::default() })?;
    let f = std::fs::File::create(&a[1]).map_err(|e| format!("{}: {e}", a[1]))?;
    let mut w = BufWriter::new(f);
    let blocks: Vec<Value> = p.blocks.iter().map(|b| json!({ "name": b.name, "t0": b.t0, "t1": b.t1 })).collect();
    let meta = json!({ "kind": "meta", "file": a[0], "engine": out.version, "duration_s": p.duration_s,
        "blocks": blocks, "unknown_params": out.unknown_params, "replay_ms": out.total_ms });
    writeln!(w, "{meta}").map_err(|e| e.to_string())?;
    for fr in out.frames.iter().filter(|f| kinds.contains(&kind(f))) {
        writeln!(w, "{fr}").map_err(|e| e.to_string())?;
    }
    w.flush().map_err(|e| e.to_string())
}

fn main() {
    if let Err(e) = go() {
        eprintln!("hb-replay-frames: {e}");
        std::process::exit(1)
    }
}
