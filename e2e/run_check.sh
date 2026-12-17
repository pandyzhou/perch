#!/bin/bash
# usage: bash run_check.sh <check.mjs> <out-dir> [flags...]: one check against a fresh mock, stopped after it.
# Mock flags go in the environment (MOCK_CHAT=1, MOCK_TTS=1, MOCK_EXTRA=1; see mock/mock.js).
# The mock serves the page from MOCK_WEB_DIST (default ../web/dist: run `npm run build` in web/ first).
# MOCK_MACHINES is 2 unless the caller sets it.
# Each mock binds its own free port. Only its child process is stopped after the check.
cd "$(dirname "$0")"
REPO=$(cd .. && pwd)
export MOCK_WEB_DIST=${MOCK_WEB_DIST:-../web/dist}
if [ ! -f "$MOCK_WEB_DIST/index.html" ]; then
  echo "run_check: $MOCK_WEB_DIST/index.html is missing: run 'npm run build' in web/ first" >&2
  exit 2
fi
mkdir -p out
LOG=$(mktemp out/mock-XXXXXX.log) || exit 2
MOCK_PORT=0 MOCK_MACHINES=${MOCK_MACHINES:-2} MOCK_WORK_MACHINE=1 node mock/mock.js "$REPO/static" > "$LOG" 2>&1 &
MOCK_PID=$!
stop_mock() {
  case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*)
      if [ -n "$WIN_PID" ] && kill -0 "$MOCK_PID" 2>/dev/null; then
        taskkill //PID "$WIN_PID" //F > /dev/null 2>&1
      fi ;;
  esac
  kill "$MOCK_PID" 2>/dev/null || true
}
trap stop_mock EXIT
for i in $(seq 1 120); do
  if [[ $(cat "$LOG") =~ mock\ on\ ([0-9]+)\ pid\ ([0-9]+) ]]; then
    export MOCK_PORT=${BASH_REMATCH[1]}
    WIN_PID=${BASH_REMATCH[2]}
    timeout "${CHECK_TIMEOUT:-400}" node "$@"
    exit $?
  fi
  kill -0 "$MOCK_PID" 2>/dev/null || break
  sleep 0.1
done
echo "run_check: mock failed to start" >&2
cat "$LOG" >&2
exit 2
