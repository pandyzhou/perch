#!/bin/bash
# usage: bash readme_shots.sh [samples-folder]
# Retakes the README's seven screenshots (docs/screenshots/*.png) from a fresh mock in its showcase mode
# (MOCK_SHOWCASE=1: clean data, a library of sample pictures, three conversations), through run_check.sh.
# samples-folder (default e2e/.samples) holds the sample pictures and a samples.json that lists them (see README.md);
# without that file the pictures are generated colour gradients. Not part of run_all.sh: it writes into docs/.
cd "$(dirname "$0")"
SAMPLES=${1:-.samples}
if [ -f "$SAMPLES/samples.json" ]; then
  export MOCK_SAMPLES_DIR="$(cd "$SAMPLES" && pwd)"
else
  echo "readme_shots: no samples.json in $SAMPLES, the sample pictures are generated gradients"
  unset MOCK_SAMPLES_DIR
fi
MOCK_SHOWCASE=1 MOCK_CHAT=1 MOCK_MACHINES=1 bash run_check.sh readme_shots.mjs ../docs/screenshots
