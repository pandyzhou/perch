#!/bin/bash
# usage: BASE_DIST=<folder> bash web/compare.sh <name> <hash> [shoot.mjs options...]   (from e2e/)
# One page, two builds of the React front end: photographs <hash> with the build in BASE_DIST (required; relative to e2e/ or
# absolute; for example the commit before, built with: npx vite build --outDir ../e2e/out/dist-base --emptyOutDir in web/),
# then with WEB_DIST (default ../web/dist), into out/compare/<name>-base.png and -new.png, and runs pngdiff on them (the
# differences, as crops, in out/compare/<name>-diff/). Prints IDENTICAL (exit 0) or what differs (exit 1); 2 when a photograph failed.
# The options are those of shoot.mjs (--theme, --width, --height, --full, --wait, --eval, --hide, --logged-out).
# Mock switches (MOCK_CHAT=1, MOCK_MACHINES=3, ...) are taken from the environment, for both runs. MOCK_NOW (the
# mock's clock, and the page's) is the same for both: yours, else 2026-12-15 10:00 in Beijing.
# It does not build: run `npm run build` in web/ first.
cd "$(dirname "$0")/.." || exit 2
if [ $# -lt 2 ]; then
  echo "usage: BASE_DIST=<folder> bash web/compare.sh <name> <hash> [shoot.mjs options...]" >&2
  exit 2
fi
NAME=$1; HASH=$2; shift 2
WEB_DIST=${WEB_DIST:-../web/dist}
if [ -z "$BASE_DIST" ]; then
  echo "usage: BASE_DIST=<folder> bash web/compare.sh <name> <hash> [shoot.mjs options...]" >&2
  echo "compare: BASE_DIST (the build to compare with) is not set" >&2
  exit 2
fi
for d in "$BASE_DIST" "$WEB_DIST"; do
  if [ ! -f "$d/index.html" ]; then
    echo "usage: BASE_DIST=<folder> bash web/compare.sh <name> <hash> [shoot.mjs options...]" >&2
    echo "compare: $d/index.html is missing: build the page there first (npm run build in web/, or npx vite build --outDir)" >&2
    exit 2
  fi
done
export MOCK_NOW=${MOCK_NOW:-$(node -e "console.log(Date.parse('2026-12-15T10:00:00+08:00'))")}
OUT=out/compare
mkdir -p "$OUT"
rm -rf "$OUT/$NAME-diff" "$OUT/$NAME-base.png" "$OUT/$NAME-new.png"
echo "== base ($BASE_DIST)"
MOCK_WEB_DIST="$BASE_DIST" bash run_check.sh web/shoot.mjs "$OUT/$NAME-base.png" "$HASH" "$@" || { echo "compare: the base page could not be photographed" >&2; exit 2; }
echo "== new ($WEB_DIST)"
MOCK_WEB_DIST="$WEB_DIST" bash run_check.sh web/shoot.mjs "$OUT/$NAME-new.png" "$HASH" "$@" || { echo "compare: the new page could not be photographed" >&2; exit 2; }
echo "== diff"
[ -f "$OUT/$NAME-base.png" ] && [ -f "$OUT/$NAME-new.png" ] || { echo "compare: a photograph is missing" >&2; exit 2; }
node web/pngdiff.mjs "$OUT/$NAME-base.png" "$OUT/$NAME-new.png" --out "$OUT/$NAME-diff"
