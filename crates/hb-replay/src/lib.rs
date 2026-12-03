//! hb-replay: raw `.muse.jsonl` recordings through the real session glue (`hb_wasm::Core`), with
//! a Markdown report and a machine-readable calibration.json.
//!
//! Every number in the outputs is labelled by its source: `engine` (read from a frame field the
//! engine produced on replay, named by frame kind and field path), `harness` (computed here from
//! the replayed raw samples, with its method), or null with the reason (for a field or parameter
//! the engine does not have yet: "engine does not output <field> yet", "not in engine yet
//! (parameter X)"). Deterministic: the same inputs give byte-identical outputs, except the
//! optional benchmark (wall-clock), which is kept in its own `benchmark` object and report section.

pub mod assemble;
pub mod audit;
pub mod bench;
pub mod frames;
pub mod jsonl;
pub mod replay;
pub mod s1;
pub mod s2;
pub mod s3;
pub mod synth;
pub mod util;

use replay::{Prepared, ReplayOpts, ReplayOut};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

pub const SCHEMA_VERSION: u32 = 1;

#[derive(Clone, Debug, Default)]
pub struct Options {
    pub s1: Option<PathBuf>,
    pub s2: Option<PathBuf>,
    pub s3: Option<PathBuf>,
    pub out: PathBuf,
    pub json: Option<PathBuf>,
    pub quick: bool,
    pub bench: bool,
}

/// A loaded, replayed recording.
pub struct Session {
    pub label: String,
    pub file: String,
    pub hash: String,
    pub prep: Prepared,
    /// Replay with the engine defaults.
    pub main: ReplayOut,
}

/// A recommendation (a proposal only; hb-engine parameters are never edited here).
pub fn rec(param: &str, current: Value, recommended: Value, basis: &str, n: usize, source: &str) -> Value {
    json!({ "param": param, "current": current, "recommended": recommended, "basis": basis, "n": n, "source": source })
}

pub fn load(path: &Path, label: &str) -> Result<Session, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let text = String::from_utf8_lossy(&bytes);
    let rec = jsonl::parse(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    let prep = replay::prepare(rec).map_err(|e| format!("{}: {e}", path.display()))?;
    let main = replay::replay(&prep, &Map::new(), &ReplayOpts::default()).map_err(|e| format!("{}: replay: {e}", path.display()))?;
    let file = path.file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default();
    Ok(Session { label: label.to_string(), file, hash: jsonl::fnv1a64(&bytes), prep, main })
}

/// Run everything and return (report.md, calibration.json).
pub fn run(opts: &Options) -> Result<(String, String), String> {
    let labels = ["Session 1 (eyes_closed)", "Session 2 (breath_6bpm)", "Session 3 (artifacts_math)"];
    let paths = [&opts.s1, &opts.s2, &opts.s3];
    let mut loaded: Vec<Option<Session>> = Vec::new();
    for (p, l) in paths.iter().zip(labels) {
        loaded.push(match p {
            Some(p) => Some(load(p, l)?),
            None => None,
        });
    }
    let ss: [Option<&Session>; 3] = [loaded[0].as_ref(), loaded[1].as_ref(), loaded[2].as_ref()];
    let any = ss.iter().flatten().next().ok_or("no session given (use --s1, --s2 and/or --s3)")?;

    let mut md = String::new();
    md.push_str("# Hurricane Brain replay and calibration report\n\n");
    md.push_str(&format!("Engine: `{}`. Replay seed {}. Mode: {}.\n\n", any.main.version, replay::SEED, if opts.quick { "quick (default sweep cell only)" } else { "full sweep" }));
    md.push_str("Sources: **engine** = a field of a frame the engine produced when this recording was replayed through `hb_wasm::Core` (named as `kind.field`); **harness** = computed by hb-replay from the replayed raw samples (method given in one line); **not in engine yet** = the field or parameter does not exist in this engine build (a rerun after it lands fills it in). Recommendations are proposals only.\n\n");
    md.push_str("Inputs:\n\n| session | file | protocol | device | FNV-1a 64 | EEG duration, s |\n|---|---|---|---|---|---|\n");
    let mut inputs = Vec::new();
    for (i, s) in ss.iter().enumerate() {
        match s {
            Some(s) => {
                md.push_str(&format!("| {} | `{}` | {} | {} | `{}` | {} |\n", labels[i], s.file, s.prep.rec.protocol, s.prep.rec.device_model, s.hash, util::fmt(Some(s.prep.duration_s))));
                inputs.push(json!({ "session": (["s1", "s2", "s3"][i]), "file": s.file, "fnv1a64": s.hash, "protocol": s.prep.rec.protocol, "device_model": s.prep.rec.device_model, "duration_s": util::num(Some(s.prep.duration_s)) }));
            }
            None => md.push_str(&format!("| {} | not recorded | | | | |\n", labels[i])),
        }
    }
    md.push('\n');
    for s in ss.iter().flatten() {
        if s.prep.rec.protocol != ["eyes_closed", "breath_6bpm", "artifacts_math"][labels.iter().position(|l| *l == s.label).unwrap_or(0)] {
            md.push_str(&format!("Note: {} was given a recording of protocol `{}`.\n\n", s.label, s.prep.rec.protocol));
        }
    }

    let mut recs: Vec<Value> = Vec::new();
    let (a_json, a_md) = audit::run(&ss);
    md.push_str(&a_md);
    let (s1_json, s1_md) = s1::run(ss[0], opts.quick, &mut recs);
    md.push_str(&s1_md);
    let (s2_json, s2_md) = s2::run(ss[1]);
    md.push_str(&s2_md);
    let (s3_json, s3_md) = s3::run(ss[2], &mut recs);
    md.push_str(&s3_md);

    let mut cal = Map::new();
    cal.insert("schema_version".into(), json!(SCHEMA_VERSION));
    cal.insert("engine_version".into(), json!(any.main.version));
    cal.insert("seed".into(), json!(replay::SEED));
    cal.insert("mode".into(), json!(if opts.quick { "quick" } else { "full" }));
    cal.insert("inputs".into(), Value::Array(inputs));
    cal.insert("params_in_force".into(), any.main.params.clone());
    cal.insert("harness_params".into(), harness_params());
    cal.insert("recommendations".into(), Value::Array(recs));
    cal.insert("sections".into(), json!({ "hardware_audit": a_json, "s1_spectrum_cascade": s1_json, "s2_breath": s2_json, "s3_artifacts": s3_json }));

    if opts.bench {
        let (b_json, b_md) = bench::run(&ss, opts.quick);
        md.push_str(&b_md);
        cal.insert("benchmark".into(), b_json);
    } else {
        md.push_str("## 5. Compute budget benchmark\n\nSkipped (`--no-bench`).\n\n");
    }
    let cal_text = serde_json::to_string_pretty(&Value::Object(cal)).map_err(|e| e.to_string())? + "\n";
    Ok((md, cal_text))
}

/// The harness's own fixed numbers (method choices, not engine parameters), echoed into
/// calibration.json so a reader can see every number the harness used.
pub fn harness_params() -> Value {
    json!({
        "seed": replay::SEED,
        "slim_array_max": replay::SLIM_ARRAY_MAX,
        "tick_s": replay::TICK_S,
        "assemble_drop_after_counters": assemble::DROP_AFTER,
        "s1": s1::params_json(),
        "s2": s2::params_json(),
        "s3": s3::params_json(),
    })
}

/// Write the outputs; returns the path calibration.json went to.
pub fn write(opts: &Options, md: &str, cal: &str) -> Result<PathBuf, String> {
    std::fs::write(&opts.out, md).map_err(|e| format!("{}: {e}", opts.out.display()))?;
    let jp = opts.json.clone().unwrap_or_else(|| opts.out.parent().map(|d| d.join("calibration.json")).unwrap_or_else(|| PathBuf::from("calibration.json")));
    std::fs::write(&jp, cal).map_err(|e| format!("{}: {e}", jp.display()))?;
    Ok(jp)
}
