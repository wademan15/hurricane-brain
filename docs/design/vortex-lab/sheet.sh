#!/bin/sh
# sheet.sh <dir> <cols> name:query ...   renders and tiles
D=$1; C=$2; shift 2
node "$(dirname "$0")/shoot.mjs" "$D" "$@" | grep -v " ok$"
IN=""; N=0; for s in "$@"; do IN="$IN -i $D/${s%%:*}.png"; N=$((N+1)); done
R=$(( (N + C - 1) / C ))
ffmpeg -loglevel error -y $IN -filter_complex "concat=n=$N:v=1:unsafe=1,tile=${C}x${R}" -frames:v 1 "$D/sheet.png"
