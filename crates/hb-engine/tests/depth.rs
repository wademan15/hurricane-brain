//! Depth frames from the whole engine: timing, nulls, determinism, and the direction of each
//! measure on planted signals. Research: docs/research/frontier-measures.md.
mod common;
use common::*;
use hb_engine::types::*;

fn depth(frames: &[Frame]) -> Vec<&DepthFrame> {
    frames.iter().filter_map(|f| if let Frame::Depth(d) = f { Some(&**d) } else { None }).collect()
}

fn alpha() -> Rhythm {
    Rhythm { f: 10.0, bw: 0.4, snr_db: 12.0 }
}

#[test]
fn one_frame_a_second_null_while_warming_then_measured() {
    let ch = four((40.0 * RATE) as usize, 1.0, &[alpha()], 20.0, 1);
    let (frames, _) = run(&ch, 1, &[]);
    let d = depth(&frames);
    assert!((38..=41).contains(&d.len()), "{} depth frames in 40 s", d.len());
    for w in d.windows(2) {
        assert!((w[1].t - w[0].t - 1.0).abs() < 1e-9);
    }
    let first = d[0];
    assert!(first.lzc.v.is_none() && first.lzc.why == Reason::WarmingUp);
    assert!(first.coupling.iter().all(|c| c.z.v.is_none() && !c.coupled));
    let late = d.last().unwrap();
    assert!(late.lzc.v.is_some() && late.mse_ci.v.is_some() && late.hfd.v.is_some(), "{late:?}");
    assert!(late.aperiodic.v.is_some());
    assert_eq!(late.channels.len(), 4);
    assert_eq!(late.sync.len(), 4);
    assert!(late.sync.iter().all(|s| s.wpli.v.is_some()));
    assert!(late.kuramoto.v.is_some());
    assert!(late.coupling.iter().all(|c| c.mi.v.is_some() && c.chance.v.is_some()));
    // Long-range correlations need two clean minutes: still null at 40 s, with its reason.
    assert!(late.lrtc.v.is_none() && late.lrtc.why == Reason::InsufficientClean);
}

#[test]
fn identical_on_replay_and_whatever_the_chunking() {
    let ch = four((30.0 * RATE) as usize, 1.0, &[alpha()], 20.0, 2);
    let (a, _) = run(&ch, 7, &[]);
    let (b, _) = run(&ch, 7, &[]);
    let mut e = hb_engine::Engine::new(config(7, &[])).unwrap();
    let c = run_engine(&mut e, &interleave(&ch), 4, 64);
    let ja: Vec<String> = depth(&a).iter().map(|d| serde_json::to_string(d).unwrap()).collect();
    let jb: Vec<String> = depth(&b).iter().map(|d| serde_json::to_string(d).unwrap()).collect();
    let jc: Vec<String> = depth(&c).iter().map(|d| serde_json::to_string(d).unwrap()).collect();
    assert_eq!(ja, jb);
    assert_eq!(ja, jc);
}

#[test]
fn steeper_background_reads_simpler() {
    let flat = four((30.0 * RATE) as usize, 0.6, &[], 20.0, 3);
    let steep = four((30.0 * RATE) as usize, 2.2, &[], 20.0, 3);
    let (fa, _) = run(&flat, 1, &[]);
    let (fb, _) = run(&steep, 1, &[]);
    let a = *depth(&fa).last().unwrap();
    let b = *depth(&fb).last().unwrap();
    let (la, lb) = (a.lzc.v.unwrap(), b.lzc.v.unwrap());
    assert!(la > lb + 0.1, "lzc flat {la} steep {lb}");
    assert!(a.hfd.v.unwrap() > b.hfd.v.unwrap(), "hfd");
    assert!(a.aperiodic.v.unwrap() < b.aperiodic.v.unwrap(), "aperiodic");
}

#[test]
fn long_range_correlations_after_two_minutes() {
    let ch = four((150.0 * RATE) as usize, 1.0, &[alpha()], 20.0, 4);
    let (frames, _) = run(&ch, 1, &[]);
    let late = *depth(&frames).last().unwrap();
    let v = late.lrtc.v.expect("lrtc after 150 s");
    assert!(late.lrtc_span_s >= 120.0);
    // A stationary Gaussian rhythm has short memory: near 0.5, not the 0.6 to 0.9 of real alpha.
    assert!(v > 0.25 && v < 0.8, "lrtc {v}");
}

#[test]
fn no_planted_coupling_rarely_reads_coupled() {
    let ch = four((60.0 * RATE) as usize, 1.0, &[Rhythm { f: 6.0, bw: 0.5, snr_db: 8.0 }, Rhythm { f: 20.0, bw: 1.0, snr_db: 6.0 }], 20.0, 5);
    let (frames, _) = run(&ch, 1, &[]);
    let d = depth(&frames);
    let measured: Vec<&CouplingPair> = d.iter().flat_map(|f| f.coupling.iter()).filter(|c| c.z.v.is_some()).collect();
    assert!(measured.len() > 50);
    let coupled = measured.iter().filter(|c| c.coupled).count();
    assert!((coupled as f64) < 0.1 * measured.len() as f64, "{coupled} of {} coupled without coupling", measured.len());
}

#[test]
fn switched_off_means_no_depth_frames() {
    let ch = four((20.0 * RATE) as usize, 1.0, &[alpha()], 20.0, 6);
    let (frames, _) = run(&ch, 1, &[("depth_enabled", ParamValue::Bool(false))]);
    assert!(depth(&frames).is_empty());
}
