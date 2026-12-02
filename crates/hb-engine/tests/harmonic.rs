//! The harmonic test's co-movement half (spec 6.6, December 2026). Octave chains are first
//! class: rhythms at 5, 10 and 20 Hz that move independently must be scored as octaves, and
//! only a rhythm that follows its fundamental's movements at exactly n times is a harmonic.
//! Each case runs over several seeds and prints how often it is classified right.

mod common;
use common::*;
use hb_engine::m;
use hb_engine::prng::Rng;
use hb_engine::types::{HarmonicState, SlowFrame};

/// The simulator's octave chain (`app/src/device/sim/simMuse.ts`): 5, 10 and 20 Hz sinusoids
/// whose frequencies wander by 0.4 % over periods of 92, 37 and 103 s, independently, the same
/// on every sensor up to a fixed phase offset, over the simulator's smooth noise.
fn sim_octave(secs: f64, seed: u64) -> Vec<Vec<f64>> {
    let n = (secs * RATE) as usize;
    let mut rng = Rng::new(seed);
    // (frequency, microvolts, the simulator's tone index k, which sets the wander period 37 + 11 k)
    let tones = [(10.0, 14.0, 0.0), (5.0, 9.0, 5.0), (20.0, 5.0, 6.0)];
    let start: Vec<f64> = tones.iter().map(|_| rng.uniform(0.0, m::TAU)).collect();
    let w = [1.0, 0.75, 0.75, 1.0];
    let mut out = vec![vec![0.0; n]; 4];
    let mut pink = [0.0f64; 4];
    let mut phase = start.clone();
    for i in 0..n {
        let tt = i as f64 / RATE;
        for (k, &(f0, _, kk)) in tones.iter().enumerate() {
            let f = f0 * (1.0 + 0.004 * m::sin(m::TAU * tt / (37.0 + 11.0 * kk)));
            phase[k] += m::TAU * f / RATE;
        }
        for (ch, o) in out.iter_mut().enumerate() {
            pink[ch] = 0.97 * pink[ch] + 3.0 * rng.normal();
            let mut v = pink[ch] + 1.6 * rng.normal();
            for (k, &(_, uv, _)) in tones.iter().enumerate() {
                v += w[ch] * uv * m::sin(phase[k] + ch as f64 * 0.6);
            }
            o[i] = v;
        }
    }
    out
}

/// Ornstein-Uhlenbeck sequence: standard deviation `sd`, correlation time `tau` seconds.
fn ou(n: usize, sd: f64, tau: f64, rng: &mut Rng) -> Vec<f64> {
    let a = m::exp(-1.0 / (tau * RATE));
    let s = sd * m::sqrt(1.0 - a * a);
    let mut v = 0.0;
    (0..n)
        .map(|_| {
            v = a * v + s * rng.normal();
            v
        })
        .collect()
}

/// Rhythms at 5, 10 and 20 Hz, each with its own frequency jitter (2 % standard deviation,
/// 3 s correlation) and its own waxing and waning, on a 1/f background: three independent
/// rhythms at exact octaves on average.
fn independent_octaves(secs: f64, seed: u64) -> Vec<Vec<f64>> {
    let n = (secs * RATE) as usize;
    let mut out = four(n, 1.5, &[], 8.0, seed);
    let mut rng = Rng::new(seed ^ 0x0c7a);
    for &(f0, uv) in &[(5.0, 9.0), (10.0, 12.0), (20.0, 6.0)] {
        let df = ou(n, 0.02 * f0, 3.0, &mut rng);
        let am = ou(n, 0.35, 1.5, &mut rng);
        let mut ph = rng.uniform(0.0, m::TAU);
        for i in 0..n {
            ph += m::TAU * (f0 + df[i]) / RATE;
            let v = uv * m::exp(am[i]) * m::sin(ph);
            for c in out.iter_mut() {
                c[i] += v;
            }
        }
    }
    out
}

/// A non-sinusoidal 10 Hz alpha: an arch-shaped (mu-like) waveform, sin(phi) plus 0.35 of its
/// own second harmonic at a fixed phase, whose frequency wanders (0.3 Hz, 2 s) and whose
/// amplitude waxes and wanes, on a 1/f background. Its 20 Hz line is its true harmonic.
/// With `steady_amp` the amplitude is constant, so only the frequency moves.
fn arch_alpha(secs: f64, seed: u64, steady_amp: bool) -> Vec<Vec<f64>> {
    let n = (secs * RATE) as usize;
    let mut out = four(n, 1.5, &[], 8.0, seed);
    let mut rng = Rng::new(seed ^ 0xa1fa);
    let df = ou(n, 0.3, 2.0, &mut rng);
    let am = if steady_amp { vec![0.0; n] } else { ou(n, 0.35, 1.5, &mut rng) };
    let mut ph = 0.0f64;
    for i in 0..n {
        ph += m::TAU * (10.0 + df[i]) / RATE;
        let v = 14.0 * m::exp(am[i]) * (m::sin(ph) + 0.35 * m::sin(2.0 * ph + m::PI / 2.0));
        for c in out.iter_mut() {
            c[i] += v;
        }
    }
    out
}

struct Tally {
    frames: usize,
    pair_tracked: usize,
    marked: usize,
    octave_step: usize,
    octave_state: usize,
    first_octave_state: Option<f64>,
}

/// Count, over slow frames after `from_t`, how often the pair at (`f_lo`, `f_hi`) is tracked and
/// marked harmonic, and how often the octave cascade has a step and the octave state is on.
fn tally(frames: &[&SlowFrame], f_lo: f64, f_hi: f64, from_t: f64) -> Tally {
    let mut t = Tally { frames: 0, pair_tracked: 0, marked: 0, octave_step: 0, octave_state: 0, first_octave_state: None };
    for f in frames.iter().filter(|f| f.t > from_t) {
        t.frames += 1;
        if let (Some(lo), Some(hi)) = (track_near(f, f_lo, 0.1 * f_lo), track_near(f, f_hi, 0.1 * f_hi)) {
            t.pair_tracked += 1;
            if hi.harmonic_of.is_some_and(|h| h.id == lo.id) {
                t.marked += 1;
            }
        }
        t.octave_step += (f.cascades.octave.steps >= 1) as usize;
        if f.states.octave.active {
            t.octave_state += 1;
            t.first_octave_state.get_or_insert(f.t);
        }
    }
    t
}

/// (a) The simulator's octave chain and independent octaves with independent jitter: never
/// harmonics, and the octave state is reached in every recording.
#[test]
fn independent_octave_rhythms_are_scored_as_octaves() {
    for (name, gen) in [("simulator octave chain", sim_octave as fn(f64, u64) -> Vec<Vec<f64>>), ("independent jitter", independent_octaves)] {
        let (mut seeds_ok, mut tracked, mut marked, mut frames, mut on) = (0, 0, 0, 0, 0);
        let seeds = 6u64;
        for seed in 0..seeds {
            let ch = gen(150.0, 40 + seed);
            let (fr, _) = run(&ch, seed + 1, &[]);
            let s = slow(&fr);
            let a = tally(&s, 5.0, 10.0, 40.0);
            let b = tally(&s, 10.0, 20.0, 40.0);
            let whole = tally(&s, 5.0, 10.0, 0.0);
            // Every pair the frame shows as near 2:1 carries its test, and none is marked.
            let last = s.last().unwrap();
            let not_harm = last.pairs.iter().filter(|p| p.harmonic_test.as_ref().is_some_and(|h| h.state == HarmonicState::NotHarmonic)).count();
            println!(
                "{name}, seed {seed}: 5/10 tracked {} marked {}; 10/20 tracked {} marked {}; octave step {} of {} frames; octave state {} (first at {:?} s); pairs decided not harmonic at the end {not_harm}",
                a.pair_tracked, a.marked, b.pair_tracked, b.marked, a.octave_step, a.frames, a.octave_state, whole.first_octave_state
            );
            tracked += a.pair_tracked + b.pair_tracked;
            marked += a.marked + b.marked;
            frames += a.frames;
            on += a.octave_state;
            if a.octave_state > 0 {
                seeds_ok += 1;
            }
        }
        println!("{name}: octave state reached in {seeds_ok} of {seeds} recordings, on in {on} of {frames} frames after 40 s; harmonic mark in {marked} of {tracked} tracked pair-frames");
        assert_eq!(seeds_ok, seeds, "{name}: the octave state must be reached in every recording");
        assert!(marked as f64 <= 0.02 * tracked as f64, "{name}: marked harmonic in {marked} of {tracked}");
    }
}

/// (b) A non-sinusoidal 10 Hz alpha with its true 20 Hz harmonic: the pair is marked, and the
/// octave state is never reached from it.
#[test]
fn a_true_harmonic_of_an_arch_shaped_alpha_is_marked_and_never_an_octave() {
    for (name, steady_amp) in [("arch-shaped alpha, waxing and waning", false), ("arch-shaped alpha, steady amplitude", true)] {
        let (mut seeds_ok, mut tracked, mut marked, mut step, mut on) = (0, 0, 0, 0, 0);
        let seeds = 6u64;
        for seed in 0..seeds {
            let ch = arch_alpha(150.0, 80 + seed, steady_amp);
            let (fr, _) = run(&ch, seed + 1, &[]);
            let s = slow(&fr);
            let a = tally(&s, 10.0, 20.0, 40.0);
            let all = tally(&s, 10.0, 20.0, 0.0);
            println!(
                "{name}, seed {seed}: 10/20 tracked {} marked {} after 40 s; whole recording: octave step {}, octave state {}",
                a.pair_tracked, a.marked, all.octave_step, all.octave_state
            );
            tracked += a.pair_tracked;
            marked += a.marked;
            step += all.octave_step;
            on += all.octave_state;
            if a.pair_tracked > 0 && a.marked as f64 >= 0.95 * a.pair_tracked as f64 && all.octave_state == 0 {
                seeds_ok += 1;
            }
        }
        println!("{name}: right in {seeds_ok} of {seeds} recordings; marked in {marked} of {tracked} pair-frames after 40 s; octave step {step}, octave state {on} frames in all");
        assert!(tracked > 1000, "{name}: the test needs the pair tracked ({tracked})");
        assert!(marked as f64 >= 0.97 * tracked as f64, "{name}: marked in {marked} of {tracked}");
        assert_eq!(on, 0, "{name}: octave state from a harmonic");
        assert_eq!(step, 0, "{name}: octave step credited to a harmonic");
    }
}

/// The lab's harmonic recording (tests/review.rs): an 8 Hz rhythm whose frequency wanders,
/// with harmonics at 2 and 3 times its phase, steady amplitude.
fn harmonic_recording(secs: f64, seed: u64) -> Vec<Vec<f64>> {
    let n = (secs * RATE) as usize;
    let mut out = four(n, 1.8, &[], 8.0, seed);
    let mut rng = Rng::new(seed ^ 0x5eed);
    let (mut ph, mut df) = (0.0f64, 0.0f64);
    for i in 0..n {
        df += -df / (1.5 * RATE) + 0.6 * m::sqrt(2.0 / (1.5 * RATE)) * rng.normal();
        ph += m::TAU * (8.0 + df) / RATE;
        let v = 9.0 * (m::sin(ph) + 0.5 * m::sin(2.0 * ph + 0.7) + 0.35 * m::sin(3.0 * ph + 0.2));
        for c in out.iter_mut() {
            c[i] += v;
        }
    }
    out
}

/// A strictly periodic waveform (tests/review.rs): a 4 Hz train of 40 uV half-sine pulses on
/// the frontal pair, over a 10 Hz rhythm. One waveform whose lines at 4 and 8 Hz never move.
fn pulse_train(secs: f64, seed: u64) -> Vec<Vec<f64>> {
    let n = (secs * RATE) as usize;
    let mut ch = four(n, 1.5, &[Rhythm { f: 10.0, bw: 0.4, snr_db: 10.0 }], 10.0, seed);
    let len = (0.25 * RATE) as usize;
    let mut t = 0.1;
    while t + 0.25 < secs {
        let i0 = (t * RATE) as usize;
        for k in 0..len {
            let v = 40.0 * m::sin(m::PI * k as f64 / len as f64);
            ch[1][i0 + k] += v;
            ch[2][i0 + k] += v;
            ch[0][i0 + k] += 0.1 * v;
            ch[3][i0 + k] += 0.1 * v;
        }
        t += 0.25;
    }
    ch
}

/// Two broad independent rhythms at 10 and 20 Hz (tests/review.rs, the independent octave pair).
fn broad_pair(secs: f64, seed: u64) -> Vec<Vec<f64>> {
    four((secs * RATE) as usize, 1.5, &[Rhythm { f: 10.0, bw: 0.3, snr_db: 12.0 }, Rhythm { f: 20.0, bw: 0.4, snr_db: 12.0 }], 10.0, seed)
}

/// Records the statistic of every tested pair in every frame, for setting the thresholds:
/// `HB_HARMONIC_CSV=path cargo test --release --test harmonic collect -- --ignored`.
#[test]
#[ignore]
fn collect_statistics() {
    use std::io::Write;
    let path = std::env::var("HB_HARMONIC_CSV").unwrap_or("/dev/null".into());
    let mut out = std::fs::File::create(path).unwrap();
    writeln!(out, "case,truth,seed,t,lo_f,hi_f,n,state,span,lock,shifted,clock").unwrap();
    let arch_w = |s: f64, sd: u64| arch_alpha(s, sd, false);
    let arch_s = |s: f64, sd: u64| arch_alpha(s, sd, true);
    let cases: Vec<(&str, &str, Box<dyn Fn(f64, u64) -> Vec<Vec<f64>>>)> = vec![
        ("sim", "indep", Box::new(sim_octave)),
        ("jitter", "indep", Box::new(independent_octaves)),
        ("broad", "indep", Box::new(broad_pair)),
        ("arch", "harm", Box::new(arch_w)),
        ("arch_steady", "harm", Box::new(arch_s)),
        ("harmrec", "harm", Box::new(harmonic_recording)),
        ("pulse", "periodic", Box::new(pulse_train)),
    ];
    let only = std::env::var("HB_HARMONIC_CASES").ok();
    for (name, truth, gen) in &cases {
        if only.as_ref().is_some_and(|o| !o.split(',').any(|c| c == *name)) {
            continue;
        }
        for seed in 0..8u64 {
            let ch = gen(150.0, 1000 + seed);
            let (fr, _) = run(&ch, seed + 1, &[]);
            for f in slow(&fr) {
                let fq = |id: u32| f.tracks.iter().find(|t| t.id == id).and_then(|t| t.freq_integrated.v.or(t.freq.v)).unwrap_or(f64::NAN);
                for p in &f.pairs {
                    if let Some(h) = &p.harmonic_test {
                        if let (Some(l), Some(sh), Some(c)) = (h.lock.v, h.lock_shifted.v, h.clock.v) {
                            writeln!(out, "{name},{truth},{seed},{:.2},{:.3},{:.3},{},{:?},{:.3},{:.4},{:.4},{:.4}", f.t, fq(p.lo), fq(p.hi), h.n.unwrap_or(0), h.state, h.span_s, l, sh, c).unwrap();
                        }
                    }
                }
            }
        }
    }
}

