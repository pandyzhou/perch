#!/bin/bash
# usage: bash web/compare.sh <name> <hash> [shoot.mjs options...]   (from e2e/)
# One page, old front end and new, side by side: photographs <hash> with static/ (MOCK_WEB_DIST unset), then with
# web/dist, into out/compare/<name>-old.png and -new.png, and runs pngdiff on them (the differences, as crops,
# in out/compare/<name>-diff/). Prints IDENTICAL (exit 0) or what differs (exit 1); 2 when a photograph failed.
# The options are those of shoot.mjs (--theme, --width, --height, --full, --wait, --eval, --hide, --logged-out).
# Mock switches (MOCK_CHAT=1, MOCK_MACHINES=3, ...) are taken from the environment, for both runs. MOCK_NOW (the
# mock's clock, and the page's) is the same for both: yours, else 2026-12-15 10:00 in Beijing.
# It does not build: run `npm run build` in web/ first. WEB_DIST (a folder, relative to e2e/ or absolute; default ../web/dist) says
# where the new page is built, for a build into a folder of its own (npx vite build --outDir ../e2e/out/dist-b --emptyOutDir).
cd "$(dirname "$0")/.." || exit 2
if [ $# -lt 2 ]; then
  echo "usage: bash web/compare.sh <name> <hash> [shoot.mjs options...]" >&2
  exit 2
fi
NAME=$1; HASH=$2; shift 2
WEB_DIST=${WEB_DIST:-../web/dist}
if [ ! -f "$WEB_DIST/index.html" ]; then
  echo "compare: $WEB_DIST/index.html is missing: run 'npm run build' in web/ first" >&2
  exit 2
fi
export MOCK_NOW=${MOCK_NOW:-$(node -e "console.log(Date.parse('2026-12-15T10:00:00+08:00'))")}
OUT=out/compare
mkdir -p "$OUT"
rm -rf "$OUT/$NAME-diff" "$OUT/$NAME-old.png" "$OUT/$NAME-new.png"
echo "== old (static/)"
env -u MOCK_WEB_DIST bash run_check.sh web/shoot.mjs "$OUT/$NAME-old.png" "$HASH" "$@" || { echo "compare: the old page could not be photographed" >&2; exit 2; }
echo "== new (web/dist)"
MOCK_WEB_DIST="$WEB_DIST" bash run_check.sh web/shoot.mjs "$OUT/$NAME-new.png" "$HASH" "$@" || { echo "compare: the new page could not be photographed" >&2; exit 2; }
echo "== diff"
[ -f "$OUT/$NAME-old.png" ] && [ -f "$OUT/$NAME-new.png" ] || { echo "compare: a photograph is missing" >&2; exit 2; }
node web/pngdiff.mjs "$OUT/$NAME-old.png" "$OUT/$NAME-new.png" --out "$OUT/$NAME-diff"
