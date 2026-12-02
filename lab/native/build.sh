#!/bin/sh
# Build the lab's native harnesses.
#
#   lab/native/build.sh      (from anywhere; needs cargo; works offline once the registry is warm)
#
# 1. Copies crates/hb-engine to lab/native/gen/hb-engine (git-ignored) and applies
#    patches/peak_test.patch, which adds two lab parameters: `peak_test_sites` ("all" = the
#    engine as it is, the default; "composites" = the two-composite peak test) and
#    `composite_dof` ("min" = the engine as it is, the default; "measured" = a composite's
#    degrees of freedom from the measured correlation of its members, with
#    `composite_rho_margin`). With the defaults the copy gives byte-identical frames to the
#    engine in crates/ (lab/native/check_identical.py).
# 2. Builds eeg-run (the engine copy over a fixture, compact JSON out) and ppg-run (the headset
#    pulse detector of crates/hb-heart called directly, plus the timing variants of
#    src/ppg_variant.rs).
#
# The engine and heart crates in crates/ are not modified. Set CARGO_TARGET_DIR to choose where
# the build goes (default lab/native/target, git-ignored).
set -e
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
rm -rf "$here/gen"
mkdir -p "$here/gen"
cp -r "$root/crates/hb-engine" "$here/gen/hb-engine"
(cd "$here/gen" && patch -p0 -s < "$here/patches/peak_test.patch")
# The copy lives outside the repo workspace: give it literal package fields.
sed -i -e 's/^version.workspace = true/version = "0.1.0"/' \
       -e 's/^edition.workspace = true/edition = "2021"/' \
       -e 's/^license.workspace = true/license = "UNLICENSED"/' "$here/gen/hb-engine/Cargo.toml"
: "${CARGO_TARGET_DIR:=$here/target}"
export CARGO_TARGET_DIR
cd "$here"
cargo build --release --offline || cargo build --release
echo "built: $CARGO_TARGET_DIR/release/eeg-run $CARGO_TARGET_DIR/release/ppg-run"
