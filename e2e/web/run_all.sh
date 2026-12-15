#!/bin/bash
# usage: bash web/run_all.sh   (from e2e/)
# Every check of the React front end (web/), each against a fresh mock serving web/dist (MOCK_WEB_DIST), one after
# the other: the shell and the 终端, 账号, 抢机, MCP and API tabs (the 终端, 账号, 抢机 and API tabs also on a phone in the dark
# theme). One line per check, then ALL DONE; exit 1 when any did not pass. It does not build: run `npm run build` in web/ first.
# Screenshots go to out/web-<check>/, each check's whole output to out/web-logs/.
cd "$(dirname "$0")/.." || exit 2
if [ ! -f ../web/dist/index.html ]; then
  echo "run_all: web/dist/index.html is missing: run 'npm run build' in web/ first" >&2
  exit 2
fi
OUT=out
rm -rf "$OUT/web-logs"
mkdir -p "$OUT/web-logs"
export MOCK_WEB_DIST=../web/dist
failed=0
N=0
run() {
  local name="$1"; shift
  N=$((N+1))
  local log; log="$OUT/web-logs/$(printf %02d $N).log"
  bash run_check.sh "$@" > "$log" 2>&1
  local line; line=$(grep -aE "ALL PASS|SOME FAILED|FAILED|^FAIL \(" "$log" | tail -1)
  echo "$name: ${line:-NO SUMMARY}"
  case "$line" in "ALL PASS"*) ;; *)
    failed=$((failed+1))
    grep -aE "^FAIL|Error" "$log" | head -15 | cut -c1-600 | sed 's/^/    /' ;;
  esac
}
run "shell" web/cdp_shell.mjs $OUT/web-shell
run "terminal tab" web/cdp_terminal.mjs $OUT/web-terminal
run "terminal tab phone dark" web/cdp_terminal.mjs $OUT/web-terminal-pd phone dark
run "credentials tab" web/cdp_credentials.mjs $OUT/web-credentials
run "credentials tab phone dark" web/cdp_credentials.mjs $OUT/web-credentials-pd phone dark
run "grab tab" web/cdp_grab.mjs $OUT/web-grab
run "grab tab phone dark" web/cdp_grab.mjs $OUT/web-grab-pd phone dark
run "mcp tab" web/cdp_mcp.mjs $OUT/web-mcp
MOCK_CHAT=1 run "api tab" web/cdp_apitab.mjs $OUT/web-apitab
MOCK_CHAT=1 run "api tab phone dark" web/cdp_apitab.mjs $OUT/web-apitab-pd phone dark
if [ "$failed" -gt 0 ]; then
  echo "== $failed failed (whole output in $OUT/web-logs/)"
  exit 1
fi
echo "ALL DONE"
