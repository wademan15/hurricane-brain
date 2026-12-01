"""Check that the lab's engine copy, with its added parameter at the default, is the engine.

    python3 lab/native/check_identical.py [fixture names...]

Runs `hb-run` (crates/hb-engine, unmodified) and `eeg-run --full` (the copy with
patches/two_composite.patch) on cross-check fixtures and compares the frame streams byte for
byte. Both binaries must be built: `cargo build -p hb-engine --release --bin hb-run` and
`lab/native/build.sh`, with the same CARGO_TARGET_DIR (default: lab/native/target).
"""
import hashlib
import os
import subprocess
import sys

here = os.path.dirname(os.path.abspath(__file__))
target = os.environ.get("CARGO_TARGET_DIR", os.path.join(here, "target"))
fixtures = os.path.join(here, "..", "fixtures")
names = sys.argv[1:] or ["phi3_10db", "both_phi_octave_12db", "background_only", "artifact_blinks", "phi3_10db_loss1pct"]
ok = True
for name in names:
    base = os.path.join(fixtures, name)
    a = subprocess.run([os.path.join(target, "release", "hb-run"), base], capture_output=True, check=True).stdout
    b = subprocess.run([os.path.join(target, "release", "eeg-run"), base, "--full"], capture_output=True, check=True).stdout
    same = a == b
    ok &= same
    print(f"{name}: {len(a)} bytes, sha256 {hashlib.sha256(a).hexdigest()[:16]}, copy {'identical' if same else 'DIFFERENT'}")
sys.exit(0 if ok else 1)
