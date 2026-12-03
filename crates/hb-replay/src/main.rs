//! hb-replay CLI. See README.md.

use hb_replay::{run, write, Options};
use std::path::PathBuf;

const USAGE: &str = "usage: hb-replay [--s1 eyes_closed.muse.jsonl] [--s2 breath_6bpm.muse.jsonl] [--s3 artifacts_math.muse.jsonl] --out report.md [--json calibration.json] [--quick] [--no-bench]";

fn main() {
    let mut opts = Options { bench: true, ..Default::default() };
    let mut out: Option<PathBuf> = None;
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        let mut val = |name: &str| {
            args.next().map(PathBuf::from).unwrap_or_else(|| {
                eprintln!("{name} needs a value\n{USAGE}");
                std::process::exit(2)
            })
        };
        match a.as_str() {
            "--s1" => opts.s1 = Some(val("--s1")),
            "--s2" => opts.s2 = Some(val("--s2")),
            "--s3" => opts.s3 = Some(val("--s3")),
            "--out" => out = Some(val("--out")),
            "--json" => opts.json = Some(val("--json")),
            "--quick" => opts.quick = true,
            "--no-bench" => opts.bench = false,
            "-h" | "--help" => {
                println!("{USAGE}");
                return;
            }
            other => {
                eprintln!("unknown argument {other}\n{USAGE}");
                std::process::exit(2)
            }
        }
    }
    let Some(out) = out else {
        eprintln!("--out is required\n{USAGE}");
        std::process::exit(2)
    };
    opts.out = out;
    match run(&opts).and_then(|(md, cal)| write(&opts, &md, &cal)) {
        Ok(jp) => println!("wrote {} and {}", opts.out.display(), jp.display()),
        Err(e) => {
            eprintln!("hb-replay: {e}");
            std::process::exit(1)
        }
    }
}
