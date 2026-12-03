//! Write a synthetic recording: hb-replay-synth <protocol> <duration_s> <seed> <out.muse.jsonl>
//! Protocols: eyes_closed, breath_6bpm, artifacts_math. The schedule is scaled to the duration.

fn main() {
    let a: Vec<String> = std::env::args().collect();
    if a.len() != 5 {
        eprintln!("usage: hb-replay-synth <eyes_closed|breath_6bpm|artifacts_math> <duration_s> <seed> <out.muse.jsonl>");
        std::process::exit(2);
    }
    if hb_replay::synth::schedule(&a[1]).is_empty() {
        eprintln!("unknown protocol {}", a[1]);
        std::process::exit(2);
    }
    let dur: f64 = a[2].parse().expect("duration_s");
    let seed: u64 = a[3].parse().expect("seed");
    std::fs::write(&a[4], hb_replay::synth::generate(&a[1], dur, seed)).expect("write");
}
