#!/bin/bash
# usage: bash run_check.sh <check.mjs> <out-dir> [flags...]: one check against a fresh mock, stopped after it.
# Mock flags go in the environment (MOCK_CHAT=1, MOCK_TTS=1, MOCK_EXTRA=1; see mock/mock.js).
# The mock serves the page from MOCK_WEB_DIST (default ../web/dist: run `npm run build` in web/ first).
# MOCK_MACHINES is 2 unless the caller sets it.
# A pool of 4 ports (18080-18083), one lock folder per port, so up to 4 checks run at once.
cd "$(dirname "$0")"
REPO=$(cd .. && pwd)
export MOCK_WEB_DIST=${MOCK_WEB_DIST:-../web/dist}
if [ ! -f "$MOCK_WEB_DIST/index.html" ]; then
  echo "run_check: $MOCK_WEB_DIST/index.html is missing: run 'npm run build' in web/ first" >&2
  exit 2
fi
mkdir -p out/locks
PORT=""
LOCK=""
for i in $(seq 1 2400); do
  for p in 18080 18081 18082 18083; do
    l=out/locks/$p
    # a lock older than 12 minutes is left over from a run that was killed
    [ -n "$(find "$l" -maxdepth 0 -mmin +12 2>/dev/null)" ] && rmdir "$l" 2>/dev/null
    if mkdir "$l" 2>/dev/null; then PORT=$p; LOCK=$l; break; fi
  done
  [ -n "$PORT" ] && break
  [ "$i" = 1 ] && echo "run_check: all mock ports are in use, waiting for one..." >&2
  sleep 1
done
[ -z "$PORT" ] && { echo "run_check: no free mock port" >&2; exit 1; }
export MOCK_PORT=$PORT
# whatever still listens on the port: a mock left by a killed run, then this check's own
stop_port() {
  case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*)
      local pid
      pid=$(netstat -ano | grep -E "127.0.0.1:$PORT\s.*LISTENING" | awk '{print $5}' | head -1)
      [ -n "$pid" ] && tasklist //FI "PID eq $pid" //NH 2>/dev/null | grep -qi "node.exe" && taskkill //PID "$pid" //F > /dev/null ;;
    *)
      [ -n "$MOCK_PID" ] && kill "$MOCK_PID" 2>/dev/null
      command -v fuser > /dev/null && fuser -k -n tcp "$PORT" > /dev/null 2>&1 ;;
  esac
  return 0
}
MOCK_PID=""
stop_port
trap 'stop_port; rmdir "$LOCK" 2>/dev/null' EXIT
MOCK_MACHINES=${MOCK_MACHINES:-2} MOCK_WORK_MACHINE=1 node mock/mock.js "$REPO/static" > "out/mock-$PORT.log" 2>&1 &
MOCK_PID=$!
for i in $(seq 1 40); do curl -s -o /dev/null "http://127.0.0.1:$PORT/api/me" && break; sleep 0.3; done
timeout "${CHECK_TIMEOUT:-400}" node "$@"
