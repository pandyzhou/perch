#!/bin/bash
# usage: bash readme_shots.sh [samples-folder] [target-folder]
# Retakes the README's seven screenshots (docs/screenshots/*.png) from a fresh mock in its showcase mode
# (MOCK_SHOWCASE=1: clean data, a library of sample pictures, three conversations), through run_check.sh.
# The page is the React front end: the mock serves web/dist (MOCK_WEB_DIST), so run `npm run build` in web/ first.
# samples-folder (default e2e/.samples) holds the sample pictures and a samples.json that lists them (see README.md);
# without that file the pictures are generated colour gradients. target-folder (default ../docs/screenshots) is where
# the pictures are written. Not part of run_all.sh: it writes into docs/.
cd "$(dirname "$0")"
SAMPLES=${1:-.samples}
TARGET=${2:-../docs/screenshots}
if [ ! -f ../web/dist/index.html ]; then
  echo "readme_shots: web/dist/index.html is missing: run 'npm run build' in web/ first" >&2
  exit 2
fi
if [ -f "$SAMPLES/samples.json" ]; then
  export MOCK_SAMPLES_DIR="$(cd "$SAMPLES" && pwd)"
else
  echo "readme_shots: no samples.json in $SAMPLES, the sample pictures are generated gradients"
  unset MOCK_SAMPLES_DIR
fi
MOCK_WEB_DIST=../web/dist MOCK_SHOWCASE=1 MOCK_CHAT=1 MOCK_MACHINES=1 bash run_check.sh readme_shots.mjs "$TARGET"
