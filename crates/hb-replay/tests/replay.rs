//! End to end: the CLI on the committed fixtures, quick and without the benchmark.
//! - synth_*: the crate's own synthetic recordings (planted blinks, EMG, sway, 0.1 Hz heart rate).
//! - sim/sim_*: written by the app's real recorder from the in-app simulator's Bluetooth bytes;
//!   they prove that the app's writer and this reader agree.
//!
//! Checks: every report section header, calibration.json keys, and byte-identical reruns.

use std::path::{Path, PathBuf};
use std::process::Command;

const HEADERS: [&str; 6] = [
    "# Hurricane Brain replay and calibration report",
    "## 1. Hardware Integrity Audit",
    "## 2. Session 1 (eyes_closed): spectrum, 1/f fit and cascade calibration",
    "## 3. Session 2 (breath_6bpm): heart, breath and brain-heart measures",
    "## 4. Session 3 (artifacts_math): artifact features, thresholds and critical checks",
    "## 5. Compute budget benchmark",
];

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures")
}

fn run_cli(files: [PathBuf; 3], out_dir: &Path) -> (String, String) {
    std::fs::create_dir_all(out_dir).unwrap();
    let out = out_dir.join("report.md");
    let st = Command::new(env!("CARGO_BIN_EXE_hb-replay"))
        .arg("--s1")
        .arg(&files[0])
        .arg("--s2")
        .arg(&files[1])
        .arg("--s3")
        .arg(&files[2])
        .arg("--out")
        .arg(&out)
        .arg("--quick")
        .arg("--no-bench")
        .status()
        .expect("run hb-replay");
    assert!(st.success(), "hb-replay failed");
    (std::fs::read_to_string(&out).unwrap(), std::fs::read_to_string(out_dir.join("calibration.json")).unwrap())
}

fn check(prefix: &str, files: [PathBuf; 3]) {
    let tmp = std::env::temp_dir().join(format!("hb-replay-test-{prefix}-{}", std::process::id()));
    let (md1, cal1) = run_cli(files.clone(), &tmp.join("a"));
    let (md2, cal2) = run_cli(files, &tmp.join("b"));
    for h in HEADERS {
        assert!(md1.contains(h), "{prefix}: report lacks {h:?}");
    }
    assert!(md1.contains("Skipped (`--no-bench`)"));
    let v: serde_json::Value = serde_json::from_str(&cal1).expect("calibration.json parses");
    for k in ["schema_version", "engine_version", "inputs", "params_in_force", "recommendations", "sections"] {
        assert!(v.get(k).is_some(), "{prefix}: calibration.json lacks {k}");
    }
    assert_eq!(v["schema_version"], 1);
    assert!(v.get("benchmark").is_none(), "--no-bench must omit benchmark");
    assert_eq!(v["inputs"].as_array().unwrap().len(), 3);
    for k in ["hardware_audit", "s1_spectrum_cascade", "s2_breath", "s3_artifacts"] {
        assert!(v["sections"].get(k).is_some(), "{prefix}: sections lacks {k}");
    }
    for r in v["recommendations"].as_array().unwrap() {
        for k in ["param", "current", "recommended", "basis", "n", "source"] {
            assert!(r.get(k).is_some(), "recommendation lacks {k}");
        }
    }
    assert_eq!(md1, md2, "{prefix}: report.md differs between runs");
    assert_eq!(cal1, cal2, "{prefix}: calibration.json differs between runs");
    let _ = std::fs::remove_dir_all(&tmp);
}

#[test]
fn cli_on_fixtures_is_complete_and_deterministic() {
    let f = fixtures();
    check("synth", [f.join("synth_eyes_closed.muse.jsonl"), f.join("synth_breath_6bpm.muse.jsonl"), f.join("synth_artifacts_math.muse.jsonl")]);
    let s = f.join("sim");
    check("sim", [s.join("sim_eyes_closed.muse.jsonl"), s.join("sim_breath_6bpm.muse.jsonl"), s.join("sim_artifacts_math.muse.jsonl")]);
}
