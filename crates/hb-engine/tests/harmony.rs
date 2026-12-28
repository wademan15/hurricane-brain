//! Harmony (spec 8.7): phase lock of alpha-anchored triplets whose clocks sum. Each case runs
//! over several seeds and prints what it measured. The numbers the spec quotes come from the
//! two ignored tests at the end, which run more seeds for longer:
//! `cargo test -p hb-engine --release --test harmony -- --ignored --nocapture`.

mod common;
use common::*;
use hb_engine::m;
use hb_engine::prng::Rng;
use hb_engine::types::{Frame, HarmonyKind, HarmonyState, HarmonyTriplet, ParamValue, SlowFrame};

const ALPHA: f64 = 10.0;

/// Ornstein-Uhlenbeck sequence: standard deviation `sd`, correlation time `tau` seconds.
fn ou(n: usize, sd: f64, tau: f64, rng: &mut Rng) -> Vec<f64> {
    let a = m::exp(-1.0 / (tau * RATE));
    let s = sd * m::sqrt(1.0 - a * a);
    let mut v = sd * rng.normal();
    (0..n)
        .map(|_| {
            v = a * v + s * rng.normal();
            v
        })
        .collect()
}

/// A wandering phase: frequency `f0` with jitter of standard deviation `rel` of it (3 s
/// correlation), from a random start.
fn wander(n: usize, f0: f64, rel: f64, rng: &mut Rng) -> Vec<f64> {
    let df = ou(n, rel * f0, 3.0, rng);
    let mut ph = rng.uniform(0.0, m::TAU);
    (0..n)
        .map(|i| {
            ph += m::TAU * (f0 + df[i]) / RATE;
            ph
        })
        .collect()
}

/// Waxing and waning: exp of an OU sequence (0.35, 1.5 s), or 1 when `steady`.
fn waxing(n: usize, steady: bool, rng: &mut Rng) -> Vec<f64> {
    if steady {
        return vec![1.0; n];
    }
    ou(n, 0.35, 1.5, rng).into_iter().map(m::exp).collect()
}

/// The two parents and the top of the triplet under test, as multiples of alpha.
fn clocks(middle: bool) -> [f64; 3] {
    let p = phi();
    if middle {
        [ALPHA / p, ALPHA, ALPHA / p + ALPHA]
    } else {
        [ALPHA / (p * p), ALPHA / p, ALPHA / (p * p) + ALPHA / p]
    }
}

/// Microvolts of the three rhythms: alpha is the tallest, wherever it sits in the triplet.
fn amps(middle: bool) -> [f64; 3] {
    if middle {
        [7.0, 12.0, 6.0]
    } else {
        [6.0, 7.0, 12.0]
    }
}

/// Add `v` to every channel with the simulator's weights (temporal 1, frontal 0.75).
fn add_all(out: &mut [Vec<f64>], i: usize, v: f64) {
    let w = [1.0, 0.75, 0.75, 1.0];
    for (c, o) in out.iter_mut().enumerate() {
        o[i] += w[c] * v;
    }
}

/// (a) A truly coupled triplet on a 1/f background: the two parents wander on their own
/// (2 % jitter, own waxing and waning) and the top rhythm's phase is the sum of theirs plus a
/// constant; `share` of the top rhythm's amplitude is that coupled part and the rest is a
/// rhythm of its own at the same frequency.
fn coupled(secs: f64, seed: u64, middle: bool, share: f64) -> Vec<Vec<f64>> {
    let n = (secs * RATE) as usize;
    let mut out = four(n, 1.5, &[], 8.0, seed);
    let mut rng = Rng::new(seed ^ 0xc0de);
    let (f, a) = (clocks(middle), amps(middle));
    let (p1, p2) = (wander(n, f[0], 0.02, &mut rng), wander(n, f[1], 0.02, &mut rng));
    let own = wander(n, f[2], 0.02, &mut rng);
    let (w1, w2, w3, w4) = (waxing(n, false, &mut rng), waxing(n, false, &mut rng), waxing(n, false, &mut rng), waxing(n, false, &mut rng));
    let psi = rng.uniform(0.0, m::TAU);
    for i in 0..n {
        let v = a[0] * w1[i] * m::sin(p1[i]) + a[1] * w2[i] * m::sin(p2[i]) + a[2] * (share * w3[i] * m::sin(p1[i] + p2[i] + psi) + (1.0 - share) * w4[i] * m::sin(own[i]));
        add_all(&mut out, i, v);
    }
    out
}

/// (b) Three independent rhythms at exactly the three clocks, each with its own jitter and
/// its own waxing and waning.
fn independent(secs: f64, seed: u64, middle: bool) -> Vec<Vec<f64>> {
    coupled(secs, seed, middle, 0.0)
}

/// (c) Three sinusoids at exactly the three clocks that never move: steady clocks.
fn steady(secs: f64, seed: u64, middle: bool) -> Vec<Vec<f64>> {
    let n = (secs * RATE) as usize;
    let mut out = four(n, 1.5, &[], 8.0, seed);
    let mut rng = Rng::new(seed ^ 0x57ed);
    let (f, a) = (clocks(middle), amps(middle));
    let ph: Vec<f64> = (0..3).map(|_| rng.uniform(0.0, m::TAU)).collect();
    for i in 0..n {
        let tt = i as f64 / RATE;
        let v: f64 = (0..3).map(|k| a[k] * m::sin(m::TAU * f[k] * tt + ph[k])).sum();
        add_all(&mut out, i, v);
    }
    out
}

/// (d) Alpha alone on the background: no rhythm in the other bands.
fn alpha_only(secs: f64, seed: u64) -> Vec<Vec<f64>> {
    let n = (secs * RATE) as usize;
    let mut out = four(n, 1.5, &[], 8.0, seed);
    let mut rng = Rng::new(seed ^ 0xa1fa);
    let (p, w) = (wander(n, ALPHA, 0.02, &mut rng), waxing(n, false, &mut rng));
    for i in 0..n {
        add_all(&mut out, i, 12.0 * w[i] * m::sin(p[i]));
    }
    out
}

/// (e) Alpha alone with blinks: an 80 uV half-sine 0.3 s long on the frontal pair every 2.5
/// to 5.5 s, reaching the temporal channels at `leak` of that.
fn blinks(secs: f64, seed: u64, leak: f64) -> Vec<Vec<f64>> {
    let mut out = alpha_only(secs, seed);
    let mut rng = Rng::new(seed ^ 0xb11c);
    let len = (0.3 * RATE) as usize;
    let mut t = 3.0 + rng.uniform(0.0, 2.0);
    while t + 1.0 < secs {
        let i0 = (t * RATE) as usize;
        for k in 0..len {
            let v = 80.0 * m::sin(m::PI * k as f64 / len as f64);
            out[1][i0 + k] += v;
            out[2][i0 + k] += v;
            out[0][i0 + k] += leak * v;
            out[3][i0 + k] += leak * v;
        }
        t += rng.uniform(2.5, 5.5);
    }
    out
}

/// A non-sinusoidal 10 Hz alpha (tests/harmonic.rs): sin(phi) plus 0.35 of its own second
/// harmonic at a fixed phase, wandering and waxing. Its 20 Hz line is its harmonic.
fn arch_alpha(secs: f64, seed: u64) -> Vec<Vec<f64>> {
    let n = (secs * RATE) as usize;
    let mut out = four(n, 1.5, &[], 8.0, seed);
    let mut rng = Rng::new(seed ^ 0xa1fa);
    let df = ou(n, 0.3, 2.0, &mut rng);
    let am = ou(n, 0.35, 1.5, &mut rng);
    let mut ph = 0.0f64;
    for i in 0..n {
        ph += m::TAU * (ALPHA + df[i]) / RATE;
        let v = 14.0 * m::exp(am[i]) * (m::sin(ph) + 0.35 * m::sin(2.0 * ph + m::PI / 2.0));
        for c in out.iter_mut() {
            c[i] += v;
        }
    }
    out
}

/// Three independent rhythms an octave apart (5, 10, 20 Hz), each with its own jitter.
fn independent_octaves(secs: f64, seed: u64) -> Vec<Vec<f64>> {
    let n = (secs * RATE) as usize;
    let mut out = four(n, 1.5, &[], 8.0, seed);
    let mut rng = Rng::new(seed ^ 0x0c7a);
    for &(f0, uv) in &[(ALPHA / 2.0, 9.0), (ALPHA, 12.0), (2.0 * ALPHA, 6.0)] {
        let (p, w) = (wander(n, f0, 0.02, &mut rng), waxing(n, false, &mut rng));
        for i in 0..n {
            add_all(&mut out, i, uv * w[i] * m::sin(p[i]));
        }
    }
    out
}

/// A coupled middle triplet whose lowest rhythm is broad: its frequency wanders by 8 % (0.5 Hz)
/// where the others wander by 2 %. The coupling holds across its whole width, so the band of
/// the 1.5 control, 1.2 Hz below, sees the same coupling whenever the rhythm passes through.
fn coupled_broad(secs: f64, seed: u64) -> Vec<Vec<f64>> {
    let n = (secs * RATE) as usize;
    let mut out = four(n, 1.5, &[], 8.0, seed);
    let mut rng = Rng::new(seed ^ 0xb40d);
    let f = clocks(true);
    let (p1, p2) = (wander(n, f[0], 0.08, &mut rng), wander(n, f[1], 0.02, &mut rng));
    let w: Vec<Vec<f64>> = (0..3).map(|_| waxing(n, false, &mut rng)).collect();
    for i in 0..n {
        let v = 7.0 * w[0][i] * m::sin(p1[i]) + 12.0 * w[1][i] * m::sin(p2[i]) + 6.0 * w[2][i] * m::sin(p1[i] + p2[i] + 1.0);
        add_all(&mut out, i, v);
    }
    out
}

/// A coupled golden middle triplet with a coupled control triplet beside it: a 5 Hz rhythm and
/// a 15 Hz rhythm whose phase is the sum of the 5 Hz and alpha phases. Something that locks
/// more than one spacing.
fn two_spacings(secs: f64, seed: u64) -> Vec<Vec<f64>> {
    let n = (secs * RATE) as usize;
    let mut out = four(n, 1.5, &[], 8.0, seed);
    let mut rng = Rng::new(seed ^ 0xb0ad);
    let f = clocks(true);
    let (p1, p2, p5) = (wander(n, f[0], 0.02, &mut rng), wander(n, f[1], 0.02, &mut rng), wander(n, ALPHA / 2.0, 0.02, &mut rng));
    let w: Vec<Vec<f64>> = (0..5).map(|_| waxing(n, false, &mut rng)).collect();
    for i in 0..n {
        let v = 7.0 * w[0][i] * m::sin(p1[i]) + 12.0 * w[1][i] * m::sin(p2[i]) + 6.0 * w[2][i] * m::sin(p1[i] + p2[i] + 1.0) + 7.0 * w[3][i] * m::sin(p5[i]) + 6.0 * w[4][i] * m::sin(p5[i] + p2[i] + 2.0);
        add_all(&mut out, i, v);
    }
    out
}

/// (e) A coupled middle triplet with jaw clenches: 1 s of 25 uV white noise on every channel
/// every 20 s from 30 s on.
fn clenches(secs: f64, seed: u64) -> Vec<Vec<f64>> {
    let mut out = coupled(secs, seed, true, 1.0);
    let mut rng = Rng::new(seed ^ 0x3a55);
    let mut t = 30.0;
    while t + 1.0 < secs {
        let i0 = (t * RATE) as usize;
        for k in 0..RATE as usize {
            for o in out.iter_mut() {
                o[i0 + k] += 25.0 * rng.normal();
            }
        }
        t += 20.0;
    }
    out
}

fn rows(f: &SlowFrame) -> Vec<(&'static str, &HarmonyTriplet)> {
    let h = f.harmony.as_ref().expect("the engine always sends harmony");
    vec![("lower", &h.lower), ("middle", &h.middle), ("oct_lower", &h.octave.lower), ("oct_middle", &h.octave.middle), ("ctl_a", &h.controls[0]), ("ctl_b", &h.controls[1])]
}

fn row<'a>(f: &'a SlowFrame, name: &str) -> &'a HarmonyTriplet {
    rows(f).into_iter().find(|r| r.0 == name).unwrap().1
}

/// Run recordings on their own threads; results in seed order.
fn par<T: Send + 'static>(seeds: std::ops::Range<u64>, job: impl Fn(u64) -> T + Send + Sync + Copy + 'static) -> Vec<T> {
    let hs: Vec<_> = seeds.map(|s| std::thread::spawn(move || job(s))).collect();
    hs.into_iter().map(|h| h.join().unwrap()).collect()
}

/// What one recording did on one row, over the frames after `from_t`.
#[derive(Default, Debug, Clone, Copy)]
struct Tally {
    frames: usize,
    measured: usize,
    locked: usize,
    steady: usize,
    broadband: usize,
    first_locked: Option<f64>,
    max_level: f64,
    last_level: Option<f64>,
    last_lock: Option<f64>,
    last_chance: Option<f64>,
    max_excess: f64,
    last_span: f64,
}

fn tally(frames: &[Frame], name: &str, from_t: f64) -> Tally {
    let mut t = Tally { max_excess: f64::NEG_INFINITY, ..Default::default() };
    for f in slow(frames) {
        let r = row(f, name);
        if r.locked && t.first_locked.is_none() {
            t.first_locked = Some(f.t);
        }
        if f.t <= from_t {
            continue;
        }
        t.frames += 1;
        t.locked += r.locked as usize;
        t.steady += (r.state == HarmonyState::Steady) as usize;
        t.broadband += (r.state == HarmonyState::Broadband) as usize;
        if let Some(lv) = r.level.v {
            t.measured += 1;
            t.max_level = t.max_level.max(lv);
            t.max_excess = t.max_excess.max(r.excess.v.unwrap());
        }
        t.last_level = r.level.v;
        t.last_lock = r.lock.v;
        t.last_chance = r.chance.v;
        t.last_span = r.span_s;
    }
    t
}

/// A coupled triplet whose spacing is `r` instead of golden: alpha on top (alpha / r and the
/// rest of alpha) or in the middle (alpha (r - 1), alpha, alpha r), as `coupled` otherwise.
fn coupled_at(secs: f64, seed: u64, middle: bool, r: f64, share: f64, scale: f64) -> Vec<Vec<f64>> {
    let n = (secs * RATE) as usize;
    let mut out = four(n, 1.5, &[], 8.0, seed);
    let mut rng = Rng::new(seed ^ 0x5bac);
    let f = if middle { [ALPHA * (r - 1.0), ALPHA, ALPHA * r] } else { [ALPHA - ALPHA / r, ALPHA / r, ALPHA] };
    let mut a = amps(middle);
    for (k, v) in a.iter_mut().enumerate() {
        if (f[k] - ALPHA).abs() > 1e-9 {
            *v *= scale;
        }
    }
    let (p1, p2, own) = (wander(n, f[0], 0.02, &mut rng), wander(n, f[1], 0.02, &mut rng), wander(n, f[2], 0.02, &mut rng));
    let w: Vec<Vec<f64>> = (0..4).map(|_| waxing(n, false, &mut rng)).collect();
    let psi = rng.uniform(0.0, m::TAU);
    for i in 0..n {
        let v = a[0] * w[0][i] * m::sin(p1[i]) + a[1] * w[1][i] * m::sin(p2[i]) + a[2] * (share * w[2][i] * m::sin(p1[i] + p2[i] + psi) + (1.0 - share) * w[3][i] * m::sin(own[i]));
        add_all(&mut out, i, v);
    }
    out
}

/// How well the spacing of a lock is read, and what each spacing is called:
/// `cargo test -p hb-engine --release --test harmony spacing_table -- --ignored --nocapture`.
#[test]
#[ignore]
fn spacing_table() {
    println!("row     ratio share scale | phase lock  golden  other  broad | spacing read: mean  sd  (of frames after 110 s, 4 recordings of 200 s)");
    for middle in [false, true] {
        let name = if middle { "middle" } else { "lower" };
        for &(share, scale) in &[(1.0, 1.0), (0.5, 1.0), (1.0, 0.4)] {
            for &r in &[1.5, phi(), 1.68] {
                let res = par(0..4, move |seed| {
                    let fr = run_default(&coupled_at(200.0, 4000 + seed, middle, r, share, scale), seed + 1);
                    slow(&fr).iter().filter(|f| f.t > 110.0).map(|f| (row(f, name).state, row(f, name).spacing.v)).collect::<Vec<_>>()
                });
                let all: Vec<_> = res.into_iter().flatten().collect();
                let c = |s: HarmonyState| all.iter().filter(|x| x.0 == s).count() as f64 / all.len() as f64;
                let sp: Vec<f64> = all.iter().filter_map(|x| x.1).collect();
                let mean = sp.iter().sum::<f64>() / sp.len().max(1) as f64;
                let sd = (sp.iter().map(|v| (v - mean) * (v - mean)).sum::<f64>() / sp.len().max(1) as f64).sqrt();
                let (l, o, b) = (c(HarmonyState::Locked), c(HarmonyState::OtherSpacing), c(HarmonyState::Broadband));
                println!("{name:6}  {r:.3}  {share:.1}   {scale:.1}  |  {:.2}      {l:.2}    {o:.2}   {b:.2}  |  {mean:.3}  {sd:.3}  n {}", l + o + b, sp.len());
            }
        }
    }
}

/// Records every row of every refresh, for setting the thresholds:
/// `HB_HARMONY_CSV=path cargo test --release --test harmony collect -- --ignored`.
#[test]
#[ignore]
fn collect_statistics() {
    use std::io::Write;
    let path = std::env::var("HB_HARMONY_CSV").unwrap_or("/dev/null".into());
    let mut out = std::fs::File::create(path).unwrap();
    writeln!(out, "case,seed,t,row,state,why,locked,span,lock,shifted,chance,pct,level,alpha,z").unwrap();
    let secs: f64 = std::env::var("HB_HARMONY_SECS").ok().and_then(|s| s.parse().ok()).unwrap_or(300.0);
    let nseeds: u64 = std::env::var("HB_HARMONY_SEEDS").ok().and_then(|s| s.parse().ok()).unwrap_or(16);
    let only = std::env::var("HB_HARMONY_CASES").ok();
    let cases: Vec<(&str, fn(f64, u64) -> Vec<Vec<f64>>, bool)> = vec![
        ("coupled_lower", |s, sd| coupled(s, sd, false, 1.0), true),
        ("coupled_middle", |s, sd| coupled(s, sd, true, 1.0), true),
        ("half_lower", |s, sd| coupled(s, sd, false, 0.5), true),
        ("half_middle", |s, sd| coupled(s, sd, true, 0.5), true),
        ("quarter_lower", |s, sd| coupled(s, sd, false, 0.25), true),
        ("indep_lower", |s, sd| independent(s, sd, false), true),
        ("indep_middle", |s, sd| independent(s, sd, true), true),
        ("steady_lower", |s, sd| steady(s, sd, false), true),
        ("steady_middle", |s, sd| steady(s, sd, true), true),
        ("alpha_only", alpha_only, true),
        ("blinks", |s, sd| blinks(s, sd, 0.1), true),
        ("blinks_unwatched", |s, sd| blinks(s, sd, 0.1), false),
        ("clenches", clenches, true),
        ("two_spacings", two_spacings, true),
        ("arch_alpha", arch_alpha, true),
        ("indep_octaves", independent_octaves, true),
    ];
    for (name, gen, watch) in cases {
        if only.as_ref().is_some_and(|o| !o.split(',').any(|c| c == name)) {
            continue;
        }
        let res = par(0..nseeds, move |seed| {
            let ch = gen(secs, 2000 + seed);
            let (fr, _) = run(&ch, seed + 1, &[("harmony_watchdog", ParamValue::Bool(watch))]);
            let mut lines = String::new();
            for f in slow(&fr) {
                // One line a second.
                if (f.t * 4.0).round() as u64 % 4 != 0 {
                    continue;
                }
                let h = f.harmony.as_ref().unwrap();
                for (rn, r) in rows(f) {
                    let g = |m: hb_engine::Measured| m.v.map(|v| format!("{v:.4}")).unwrap_or_default();
                    lines.push_str(&format!(
                        "{name},{seed},{:.2},{rn},{:?},{:?},{},{:.2},{},{},{},{},{},{},{}\n",
                        f.t,
                        r.state,
                        r.why,
                        r.locked as u8,
                        r.span_s,
                        g(r.lock),
                        g(r.lock_shifted),
                        g(r.chance),
                        g(r.percentile),
                        g(r.level),
                        g(h.alpha),
                        g(r.times_chance)
                    ));
                }
            }
            lines
        });
        for l in res {
            out.write_all(l.as_bytes()).unwrap();
        }
    }
}


const ROWS: [&str; 6] = ["lower", "middle", "oct_lower", "oct_middle", "ctl_a", "ctl_b"];

fn run_default(ch: &[Vec<f64>], seed: u64) -> Vec<Frame> {
    run(ch, seed, &[]).0
}

/// (a) A truly coupled triplet: the level is high and the triplet is locked, in every
/// recording, about 80 s in (60 s of clean signal, the warm-up and the dwell). Nothing else
/// is locked. With half of the top rhythm coupled the level is about half: it is graded.
#[test]
fn a_coupled_triplet_is_locked_and_its_level_is_graded() {
    for (middle, name) in [(false, "lower"), (true, "middle")] {
        let res = par(0..3, move |seed| {
            let fr = run_default(&coupled(200.0, 300 + seed, middle, 1.0), seed + 1);
            ROWS.map(|r| tally(&fr, r, 110.0))
        });
        for (seed, t) in res.iter().enumerate() {
            let own = t[ROWS.iter().position(|r| *r == name).unwrap()];
            println!(
                "coupled {name}, seed {seed}: locked {} of {} frames after 110 s (first at {:?} s); at the end lock {:.3}, chance {:.3}, level {:.3}",
                own.locked,
                own.frames,
                own.first_locked,
                own.last_lock.unwrap(),
                own.last_chance.unwrap(),
                own.last_level.unwrap()
            );
            assert_eq!(own.locked, own.frames, "coupled {name}, seed {seed}: not locked throughout after 110 s");
            assert!(own.first_locked.unwrap() <= 100.0, "coupled {name}, seed {seed}: first locked at {:?}", own.first_locked);
            assert!(own.last_lock.unwrap() >= 0.9 && own.last_level.unwrap() >= 0.8, "coupled {name}, seed {seed}: {own:?}");
            for (r, o) in ROWS.iter().zip(t.iter()) {
                if *r != name {
                    assert_eq!(o.locked + o.broadband, 0, "coupled {name}, seed {seed}: row {r} locked");
                    assert!(o.max_level < 0.25, "coupled {name}, seed {seed}: row {r} level {}", o.max_level);
                }
            }
        }
    }
    let half = par(0..2, |seed| tally(&run_default(&coupled(200.0, 320 + seed, false, 0.5), seed + 1), "lower", 110.0));
    for (seed, h) in half.iter().enumerate() {
        println!("half coupled lower, seed {seed}: lock {:.3}, level {:.3}, locked {} of {}", h.last_lock.unwrap(), h.last_level.unwrap(), h.locked, h.frames);
        let lv = h.last_level.unwrap();
        assert!(lv > 0.2 && lv < 0.75, "half coupled, seed {seed}: level {lv}");
    }
}

/// Golden is told from its neighbours: a lock planted at 1.5 is in step and is not golden, one at
/// golden is, and the spacing is read back. `spacing_table` has more spacings and weaker locks.
#[test]
fn a_lock_at_another_spacing_is_not_called_golden() {
    for (middle, name) in [(false, "lower"), (true, "middle")] {
        for (r, golden) in [(1.5, false), (phi(), true)] {
            let res = par(0..2, move |seed| {
                let fr = run_default(&coupled_at(140.0, 5000 + seed, middle, r, 1.0, 1.0), seed + 1);
                slow(&fr).iter().filter(|f| f.t > 105.0).map(|f| (row(f, name).locked, row(f, name).spacing.v)).collect::<Vec<_>>()
            });
            for (seed, v) in res.iter().enumerate() {
                let lit = v.iter().filter(|x| x.0).count();
                assert_eq!(lit, if golden { v.len() } else { 0 }, "{name} at {r:.3}, seed {seed}: golden in {lit} of {}", v.len());
                for s in v.iter().filter_map(|x| x.1) {
                    assert!((s - r).abs() < 0.02, "{name} at {r:.3}, seed {seed}: spacing read as {s:.3}");
                }
            }
        }
    }
}

/// (b) Independent rhythms at exactly the three clocks, each wandering on its own: never
/// locked here. The rate over many seeds is measured by `false_lock_rate_over_many_seeds`.
#[test]
fn independent_rhythms_at_the_three_clocks_are_not_locked() {
    for (middle, name) in [(false, "lower"), (true, "middle")] {
        let res = par(0..6, move |seed| {
            let fr = run_default(&independent(240.0, 400 + seed, middle), seed + 1);
            ROWS.map(|r| tally(&fr, r, 0.0))
        });
        let (mut locked, mut measured, mut worst) = (0, 0, 0.0f64);
        for t in &res {
            for o in t {
                locked += o.locked;
                measured += o.measured;
                worst = worst.max(o.max_level);
            }
        }
        println!("independent {name}: locked in {locked} of {measured} measured row-frames over 6 recordings of 240 s; largest level {worst:.3}");
        assert_eq!(locked, 0, "independent {name}: false lock");
        // The level is given only with 60 clean seconds behind it; under that it reached 0.44 here.
        assert!(worst < 0.25, "independent {name}: level {worst}");
        assert!(measured > 6 * 6 * 400);
    }
}

/// (c) Three steady clocks at exactly the three frequencies: "steady", never locked. The
/// lock itself is high, which is why the state must say what it is.
#[test]
fn three_steady_clocks_read_steady_not_locked() {
    for (middle, name) in [(false, "lower"), (true, "middle")] {
        let res = par(0..2, move |seed| tally(&run_default(&steady(150.0, 500 + seed, middle), seed + 1), name, 80.0));
        for (seed, t) in res.iter().enumerate() {
            println!("steady {name}, seed {seed}: steady in {} of {} frames after 80 s, locked {}; lock {:.3}, chance {:.3}", t.steady, t.frames, t.locked, t.last_lock.unwrap(), t.last_chance.unwrap());
            assert_eq!(t.locked, 0, "steady {name}, seed {seed}: locked");
            assert!(t.steady as f64 >= 0.95 * t.frames as f64, "steady {name}, seed {seed}: steady in {} of {}", t.steady, t.frames);
            assert!(t.last_lock.unwrap() > 0.9);
            // A steady row has no level: a graded display must not read one off it.
            assert!(t.last_level.is_none() && t.max_level == 0.0, "steady {name}, seed {seed}: level given");
        }
    }
}

/// (d) Alpha alone on the background: every triplet is measured (the other members need no
/// confirmed peak), none is locked, and the frame says which members have a track.
#[test]
fn alpha_alone_is_measured_and_not_locked() {
    let res = par(0..4, |seed| {
        let fr = run_default(&alpha_only(200.0, 600 + seed), seed + 1);
        let t = ROWS.map(|r| tally(&fr, r, 80.0));
        let last = slow(&fr).last().map(|f| f.harmony.clone().unwrap()).unwrap();
        (t, last)
    });
    for (seed, (t, last)) in res.iter().enumerate() {
        let worst = t.iter().map(|o| o.max_level).fold(0.0, f64::max);
        println!(
            "alpha only, seed {seed}: lower measured in {} of {} frames after 80 s; locked {}; largest level on any row {worst:.3}; at the end lower lock {:.3} against chance {:.3}, span {:.0} s on {:?}",
            t[0].measured,
            t[0].frames,
            t.iter().map(|o| o.locked).sum::<usize>(),
            t[0].last_lock.unwrap(),
            t[0].last_chance.unwrap(),
            t[0].last_span,
            last.lower.channels
        );
        for (r, o) in ROWS.iter().zip(t.iter()) {
            assert_eq!(o.locked, 0, "alpha only, seed {seed}: row {r} locked");
            assert!(o.measured as f64 >= 0.9 * o.frames as f64, "alpha only, seed {seed}: row {r} measured in {} of {}", o.measured, o.frames);
            assert!(o.max_level < 0.3, "alpha only, seed {seed}: row {r} level {}", o.max_level);
        }
        // The frame: alpha is the anchor and the only member with a track; the clocks sum.
        assert!((last.alpha.v.unwrap() - ALPHA).abs() < 0.2);
        assert_eq!(last.lower.kind, HarmonyKind::GoldenLower);
        assert_eq!(last.lower.channels, vec!["TP9".to_string(), "TP10".to_string()]);
        for tr in [&last.lower, &last.middle, &last.octave.lower, &last.octave.middle, &last.controls[0], &last.controls[1]] {
            let c = tr.clocks.unwrap();
            assert_eq!(c[0] + c[1], c[2], "{:?}: the clocks must sum exactly", tr.kind);
            assert_eq!(tr.members.len(), 3);
            for mb in &tr.members {
                let is_alpha = (mb.f - last.alpha.v.unwrap()).abs() < 1e-9;
                assert_eq!(mb.track.is_some(), is_alpha, "{:?}: member at {:.2} Hz, track {:?}", tr.kind, mb.f, mb.track);
            }
            assert!(!tr.one_waveform);
        }
        let a = last.alpha.v.unwrap();
        assert!((last.lower.clocks.unwrap()[2] - a).abs() < 1e-9 && (last.middle.clocks.unwrap()[1] - a).abs() < 1e-12);
        assert!((last.middle.clocks.unwrap()[2] / a - phi()).abs() < 1e-9 && (last.octave.middle.clocks.unwrap()[2] / a - 2.0).abs() < 1e-12);
        assert!((last.controls[0].ratio - 1.5).abs() < 1e-12 && (last.controls[1].clocks.unwrap()[2] / a - 1.8).abs() < 1e-9);
    }
}

/// With no alpha there is nothing to anchor on: every triplet is null with the reason, and
/// no number is given. Switched off, the reason is "not available".
#[test]
fn no_confirmed_alpha_is_null_with_the_reason() {
    let ch = four((60.0 * RATE) as usize, 1.5, &[], 8.0, 77);
    for (params, why) in [(vec![], hb_engine::Reason::NotConfirmed), (vec![("harmony_enabled", ParamValue::Bool(false))], hb_engine::Reason::NotAvailable)] {
        let (fr, _) = run(&ch, 1, &params);
        for f in slow(&fr) {
            let h = f.harmony.as_ref().unwrap();
            assert!(h.alpha.v.is_none() && h.alpha_track.is_none());
            for (_, r) in rows(f) {
                assert_eq!(r.state, HarmonyState::Null);
                assert_eq!(r.why, why);
                assert!(r.clocks.is_none() && r.members.is_empty() && !r.locked && r.locked_since.is_none());
                for mv in [r.level, r.lock, r.lock_shifted, r.excess, r.chance, r.times_chance, r.percentile] {
                    assert!(mv.v.is_none() && mv.why == why);
                }
            }
        }
    }
}

/// (e) Blinks: no slot is taken within a second of one, so the span behind the numbers is a
/// fraction of the recording, and nothing is locked. Without the watchdog the span is whole.
#[test]
fn blinks_are_gated_out_of_the_slots() {
    let res = par(0..2, |seed| {
        let ch = blinks(200.0, 700 + seed, 0.1);
        let watched = tally(&run_default(&ch, seed + 1), "lower", 60.0);
        let (fr, _) = run(&ch, seed + 1, &[("harmony_watchdog", ParamValue::Bool(false))]);
        let unwatched = ROWS.map(|r| tally(&fr, r, 60.0));
        let all = ROWS.map(|r| tally(&run_default(&ch, seed + 1), r, 0.0));
        (watched, unwatched, all)
    });
    for (seed, (w, u, all)) in res.iter().enumerate() {
        println!(
            "blinks, seed {seed}: span behind the lower triplet at the end {:.0} s with the watchdog, {:.0} s without; locked frames {} and {}",
            w.last_span,
            u[0].last_span,
            all.iter().map(|o| o.locked).sum::<usize>(),
            u.iter().map(|o| o.locked).sum::<usize>()
        );
        assert!(w.last_span < 0.6 * u[0].last_span, "blinks, seed {seed}: span {} against {}", w.last_span, u[0].last_span);
        assert!(u[0].last_span > 110.0);
        assert_eq!(all.iter().map(|o| o.locked + o.broadband).sum::<usize>(), 0, "blinks, seed {seed}: locked");
    }
}

/// (e) Jaw clenches over a coupled middle triplet: the clenched seconds give no slots (the
/// span grows more slowly than in the same recording without them), the lock is still found
/// from the clean seconds, and no control lights.
#[test]
fn muscle_bursts_are_gated_and_the_clean_seconds_still_count() {
    let res = par(0..2, |seed| {
        let with = run_default(&clenches(200.0, 800 + seed), seed + 1);
        let without = run_default(&coupled(200.0, 800 + seed, true, 1.0), seed + 1);
        let span_at = |fr: &[Frame], t: f64| slow(fr).iter().find(|f| f.t >= t).map(|f| row(f, "middle").span_s).unwrap();
        (ROWS.map(|r| tally(&with, r, 0.0)), span_at(&with, 100.0), span_at(&without, 100.0))
    });
    for (seed, (t, s_with, s_without)) in res.iter().enumerate() {
        let mid = t[1];
        println!("clenches, seed {seed}: span at 100 s {s_with:.0} s against {s_without:.0} s without them; middle first locked at {:?} s, lock {:.3}; controls locked {}", mid.first_locked, mid.last_lock.unwrap(), t[4].locked + t[5].locked);
        assert!(*s_with <= s_without - 8.0, "clenches, seed {seed}: span {s_with} against {s_without}");
        assert!(mid.first_locked.is_some_and(|x| x <= 140.0) && mid.last_lock.unwrap() > 0.9, "clenches, seed {seed}: {mid:?}");
        assert_eq!(t[4].locked + t[5].locked + t[0].locked, 0);
    }
}

/// Something that locks more than one spacing is not golden: with a control triplet locked
/// beside it, the golden triplet reads "broadband" and its marked state stays off.
#[test]
fn a_golden_lock_beside_a_locked_control_reads_broadband() {
    let res = par(0..2, |seed| {
        let fr = run_default(&two_spacings(200.0, 900 + seed), seed + 1);
        (tally(&fr, "middle", 110.0), tally(&fr, "ctl_a", 110.0))
    });
    for (seed, (mid, ctl)) in res.iter().enumerate() {
        println!("two spacings, seed {seed}: golden middle broadband in {} of {} frames, locked {}; control locked {}; golden lock {:.3}", mid.broadband, mid.frames, mid.locked, ctl.locked, mid.last_lock.unwrap());
        assert_eq!(mid.locked, 0, "two spacings, seed {seed}: golden marked beside a locked control");
        assert_eq!(mid.broadband, mid.frames);
        assert_eq!(ctl.locked, ctl.frames);
    }
}

/// A golden lock on a broad rhythm also shows in the neighbouring control, at a fraction of
/// its strength. That is one spacing with a tail, not every spacing alike: the golden triplet
/// stays marked, and the control's numbers are in the frame beside it.
#[test]
fn a_weaker_control_does_not_veto_a_golden_lock() {
    let res = par(0..4, |seed| {
        let fr = run_default(&coupled_broad(240.0, 950 + seed), seed + 1);
        (tally(&fr, "middle", 120.0), tally(&fr, "ctl_a", 120.0))
    });
    for (seed, (mid, ctl)) in res.iter().enumerate() {
        println!(
            "broad coupled middle, seed {seed}: golden locked {} of {} frames after 120 s (broadband {}), lock {:.3}; 1.5 control locked {}, lock {:.3}",
            mid.locked,
            mid.frames,
            mid.broadband,
            mid.last_lock.unwrap(),
            ctl.locked,
            ctl.last_lock.unwrap()
        );
        assert!(mid.locked as f64 >= 0.9 * mid.frames as f64, "broad coupled, seed {seed}: golden locked {} of {}", mid.locked, mid.frames);
        assert_eq!(mid.broadband, 0, "broad coupled, seed {seed}: vetoed by a weaker control");
    }
}

/// The octave counterpart and the harmonic test (6.6) see the same thing: a non-sinusoidal
/// alpha locks the octave middle triplet (alpha, alpha, 2 alpha) and the frame says it is one
/// waveform; three independent rhythms an octave apart lock nothing. The golden rows stay
/// dark in both.
#[test]
fn the_octave_row_locks_on_a_waveform_and_not_on_independent_octaves() {
    let res = par(0..2, |seed| {
        let arch = run_default(&arch_alpha(200.0, 1000 + seed), seed + 1);
        let indep = run_default(&independent_octaves(200.0, 1100 + seed), seed + 1);
        let one = slow(&arch).iter().filter(|f| f.t > 110.0 && f.harmony.as_ref().unwrap().octave.middle.one_waveform).count();
        (ROWS.map(|r| tally(&arch, r, 110.0)), one, ROWS.map(|r| tally(&indep, r, 0.0)))
    });
    for (seed, (arch, one, indep)) in res.iter().enumerate() {
        let om = arch[3];
        println!(
            "arch-shaped alpha, seed {seed}: octave middle locked in {} of {} frames after 110 s (one waveform by 6.6 in {one}), lock {:.3}; golden rows locked {}. Independent octaves: locked frames {}",
            om.locked,
            om.frames,
            om.last_lock.unwrap(),
            arch[0].locked + arch[1].locked,
            indep.iter().map(|o| o.locked).sum::<usize>()
        );
        assert_eq!(om.locked, om.frames, "arch, seed {seed}");
        assert!(*one as f64 >= 0.9 * om.frames as f64, "arch, seed {seed}: one waveform in {one} of {}", om.frames);
        assert_eq!(arch[0].locked + arch[1].locked + arch[0].broadband + arch[1].broadband, 0);
        assert_eq!(indep.iter().map(|o| o.locked).sum::<usize>(), 0, "independent octaves, seed {seed}");
    }
}

/// (f) The same samples give the same harmony, bit for bit, whatever the packet size.
#[test]
fn harmony_is_deterministic() {
    let ch = coupled(120.0, 31, false, 1.0);
    let data = interleave(&ch);
    let out = |chunk: usize| -> String {
        let mut e = hb_engine::Engine::new(config(5, &[])).unwrap();
        let fr = run_engine(&mut e, &data, 4, chunk);
        slow(&fr).iter().map(|f| serde_json::to_string(&f.harmony).unwrap()).collect::<Vec<_>>().join("\n")
    };
    let a = out(12);
    assert!(a.contains("\"state\":\"locked\""), "the recording must reach the locked state for this to test anything");
    assert_eq!(a, out(12));
    assert_eq!(a, out(97));
}

/// The false-lock rate the spec states (8.7): independent rhythms at the three clocks, and
/// alpha alone, 48 recordings of 300 s each. Target: no more than 1 recording in 20 with any
/// locked frame on a golden row, and no more than 1 % of measured frames.
#[test]
#[ignore]
fn false_lock_rate_over_many_seeds() {
    let cases: Vec<(&str, fn(f64, u64) -> Vec<Vec<f64>>)> =
        vec![("independent, lower clocks", |s, sd| independent(s, sd, false)), ("independent, middle clocks", |s, sd| independent(s, sd, true)), ("alpha alone", alpha_only)];
    for (name, gen) in cases {
        let res = par(0..48, move |seed| {
            let fr = run_default(&gen(300.0, 2000 + seed), seed + 1);
            ROWS.map(|r| tally(&fr, r, 0.0))
        });
        let golden_recs = res.iter().filter(|t| t[0].locked + t[1].locked > 0).count();
        let any_recs = res.iter().filter(|t| t.iter().any(|o| o.locked > 0)).count();
        let (mut locked, mut measured, mut pos, mut worst) = (0usize, 0usize, 0usize, 0.0f64);
        for t in &res {
            for o in &t[..2] {
                locked += o.locked;
                measured += o.measured;
                worst = worst.max(o.max_level);
            }
            pos += (t[0].max_level > 0.0 || t[1].max_level > 0.0) as usize;
        }
        println!("{name}: golden rows locked in {golden_recs} of 48 recordings and {locked} of {measured} measured frames; any row locked in {any_recs} recordings; largest golden level {worst:.3}; recordings with a golden level above 0 at some moment {pos}");
        assert!(golden_recs * 20 <= 48 && locked * 100 <= measured, "{name}: false-lock target missed");
    }
}

/// The lock rate the spec states (8.7): 12 recordings of 300 s per case.
#[test]
#[ignore]
fn lock_rate_over_many_seeds() {
    let cases: Vec<(&str, &str, fn(f64, u64) -> Vec<Vec<f64>>)> = vec![
        ("coupled, lower", "lower", |s, sd| coupled(s, sd, false, 1.0)),
        ("coupled, middle", "middle", |s, sd| coupled(s, sd, true, 1.0)),
        ("half coupled, lower", "lower", |s, sd| coupled(s, sd, false, 0.5)),
        ("half coupled, middle", "middle", |s, sd| coupled(s, sd, true, 0.5)),
        ("quarter coupled, lower", "lower", |s, sd| coupled(s, sd, false, 0.25)),
        ("steady, lower", "lower", |s, sd| steady(s, sd, false)),
        ("steady, middle", "middle", |s, sd| steady(s, sd, true)),
    ];
    for (name, own, gen) in cases {
        let res = par(0..12, move |seed| tally(&run_default(&gen(300.0, 2000 + seed), seed + 1), own, 120.0));
        let recs = res.iter().filter(|t| t.locked > 0).count();
        let (locked, frames, steady): (usize, usize, usize) = res.iter().fold((0, 0, 0), |a, t| (a.0 + t.locked, a.1 + t.frames, a.2 + t.steady));
        let first: Vec<f64> = res.iter().filter_map(|t| t.first_locked).collect();
        let mut lv: Vec<f64> = res.iter().filter_map(|t| t.last_level).collect();
        lv.sort_by(f64::total_cmp);
        let mut lk: Vec<f64> = res.iter().filter_map(|t| t.last_lock).collect();
        lk.sort_by(f64::total_cmp);
        println!(
            "{name}: locked in {recs} of 12 recordings, {locked} of {frames} frames after 120 s (steady in {steady}); first locked {:.0} to {:.0} s; lock at the end {:.2} to {:.2}; level at the end {:.2} to {:.2}",
            first.iter().cloned().fold(f64::INFINITY, f64::min),
            first.iter().cloned().fold(0.0, f64::max),
            lk.first().copied().unwrap_or(f64::NAN),
            lk.last().copied().unwrap_or(f64::NAN),
            lv.first().copied().unwrap_or(f64::NAN),
            lv.last().copied().unwrap_or(f64::NAN)
        );
    }
}
