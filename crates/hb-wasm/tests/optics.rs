//! The optical channel names in the stream description reach the heart engine's optics.

use hb_wasm::Core;
use serde_json::Value;

fn frames_for(names: &[&str]) -> Vec<Value> {
    let cfg = serde_json::json!({
        "streams": {"eeg": null, "ppg": {"channels": names, "rate_hz": 64}, "motion": null, "chest_strap": null},
        "seed": 1
    });
    let mut core = Core::new(&cfg.to_string()).unwrap();
    let nch = names.len();
    let mut out = Vec::new();
    for k in 0..(5 * 64 / 4) {
        let block: Vec<f32> = (0..4 * nch).map(|i| 40000.0 + (i % nch) as f32 * 100.0 + (k % 7) as f32).collect();
        core.push_ppg(k as f64 * 4.0 / 64.0, &block);
        let v: Value = serde_json::from_str(&core.drain_json()).unwrap();
        out.extend(v.as_array().unwrap().iter().cloned());
    }
    out
}

#[test]
fn athena_and_classic_optics_are_routed_by_name() {
    let a16 = [
        "LO_NIR", "RO_NIR", "LO_IR", "RO_IR", "LI_NIR", "RI_NIR", "LI_IR", "RI_IR", "LO_RED", "RO_RED", "LO_AMB", "RO_AMB", "LI_RED", "RI_RED", "LI_AMB", "RI_AMB",
    ];
    for (names, layout) in [(&a16[..], "athena16"), (&a16[..8], "athena8"), (&a16[4..8], "athena4"), (&["ambient", "infrared", "red"][..], "classic")] {
        let f = frames_for(names);
        let last = f.iter().rev().find(|x| x["kind"] == "heart").expect("heart frame");
        assert_eq!(last["optics"]["layout"], layout, "{names:?}");
    }
    // Names the optics do not know: no optics block at all.
    let f = frames_for(&["a", "b", "c"]);
    assert!(f.iter().filter(|x| x["kind"] == "heart").all(|x| x.get("optics").is_none()));
}
