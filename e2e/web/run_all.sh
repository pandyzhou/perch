#!/bin/bash
# usage: bash web/run_all.sh   (from e2e/)   JOBS=<n> sets how many run at once (default: the CPUs, 2 to 4)
# Every check of the React front end (web/), each against a fresh mock serving web/dist (MOCK_WEB_DIST), JOBS at a
# time (run_check.sh has a pool of 4 mock ports): the mock's own two checks (chat, tts), the shell and the 状态 page, 终端, 账号, 抢机, MCP, API and 设置 tabs, 创作 › 插件, the
# chat page of 创作 (page, machine bar, extras, actions), a plugin's page (page, side, view, files, form), the form's fields, parts, images,
# prompt and audio, the speech page, the 素材库 and the enlarged view (all but the shell and the MCP tab also on a phone in the dark theme), the press on the pictures at two sizes,
# the six modules that need no mock panel of the pool: the Markdown renderer, the build box's parent side, the chat runner, the page logic, the http runner and the comfyui runner
# (cdp_markdown.mjs, cdp_buildbox.mjs, cdp_chatrunner.mjs, cdp_pagecore.mjs, cdp_httprunner.mjs, cdp_comfyrunner.mjs: each compares the new module with its recording in web/golden/,
# renewed with RECORD=1 node web/cdp_<name>.mjs out/web-<name>; each serves its own page, works in a blank one, or starts its own mock on a port of its own (18096, 18099, 18101; the build box and the Markdown page 18392 and 18393)),
# and the MOSS parity check (golden/parity_graph.mjs: no mock, no browser; it goes by the exit code).
# One line per check in the order below, then ALL DONE; exit 1 when any did not pass. It does not build the page: run `npm run build` in
# web/ first. It does build the six modules for the checks of those (web/vite.md.config.ts, vite.buildbox.config.ts, vite.chatrunner.config.ts,
# vite.page.config.ts, vite.httprunner.config.ts, vite.comfyrunner.config.ts, into out/md-dist, out/buildbox-dist, out/chatrunner-dist, out/page-dist, out/httprunner-dist and out/comfyrunner-dist), and stops with an error when that fails.
# The chat page checks, the plugins page and the 素材库 run with CHECK_TIMEOUT=900 (run_check.sh: 400 s by default): each takes about 2 minutes here and CI is slower.
# Screenshots go to out/web-<check>/, each check's whole output to out/web-logs/.
cd "$(dirname "$0")/.." || exit 2
if [ ! -f ../web/dist/index.html ]; then
  echo "run_all: web/dist/index.html is missing: run 'npm run build' in web/ first" >&2
  exit 2
fi
OUT=out
rm -rf "$OUT/web-logs"
mkdir -p "$OUT/web-logs"
# the modules that only a check uses (no page of the panel loads them): built here, before the checks start
for cfg in vite.md.config.ts vite.buildbox.config.ts vite.chatrunner.config.ts vite.page.config.ts vite.httprunner.config.ts vite.comfyrunner.config.ts; do
  if ! ( cd ../web && npx vite build --config "$cfg" > "../e2e/$OUT/web-logs/build-$cfg.log" 2>&1 ); then
    echo "run_all: building the module of $cfg failed (see $OUT/web-logs/build-$cfg.log)" >&2
    exit 2
  fi
done
export MOCK_WEB_DIST=../web/dist
T0=$(date +%s)
CPUS=$(nproc 2>/dev/null || echo 4)
JOBS=${JOBS:-$(( CPUS < 2 ? 2 : CPUS > 4 ? 4 : CPUS ))}
N=0
run() {
  local name="$1"; shift
  N=$((N+1)); local idx; idx=$(printf %02d $N)
  while [ "$(jobs -rp | wc -l)" -ge "$JOBS" ]; do sleep 0.5; done
  ( t1=$(date +%s)
    bash run_check.sh "$@" > "$OUT/web-logs/$idx.log" 2>&1
    line=$(grep -aE "ALL PASS|SOME FAILED|FAILED|^FAIL \(" "$OUT/web-logs/$idx.log" | tail -1)
    echo "$name: ${line:-NO SUMMARY} $(( $(date +%s) - t1 )) s" > "$OUT/web-logs/$idx.txt" ) &
}
MOCK_CHAT=1 run "chat mock" web/cdp_chatmock.mjs $OUT/web-chatmock
MOCK_TTS=1 run "tts mock" web/cdp_ttsmock.mjs $OUT/web-ttsmock
run "shell" web/cdp_shell.mjs $OUT/web-shell
run "terminal tab" web/cdp_terminal.mjs $OUT/web-terminal
run "terminal tab phone dark" web/cdp_terminal.mjs $OUT/web-terminal-pd phone dark
run "credentials tab" web/cdp_credentials.mjs $OUT/web-credentials
run "credentials tab phone dark" web/cdp_credentials.mjs $OUT/web-credentials-pd phone dark
run "grab tab" web/cdp_grab.mjs $OUT/web-grab
run "grab tab phone dark" web/cdp_grab.mjs $OUT/web-grab-pd phone dark
run "mcp tab" web/cdp_mcp.mjs $OUT/web-mcp
CHECK_TIMEOUT=900 run "plugins page" web/cdp_plugins.mjs $OUT/web-plugins
CHECK_TIMEOUT=900 run "plugins page phone dark" web/cdp_plugins.mjs $OUT/web-plugins-pd phone dark
run "dashboard tab" web/cdp_dashboard.mjs $OUT/web-dashboard
run "dashboard tab phone dark" web/cdp_dashboard.mjs $OUT/web-dashboard-pd phone dark
MOCK_CHAT=1 CHECK_TIMEOUT=900 run "chat page" web/cdp_chat.mjs $OUT/web-chat
MOCK_CHAT=1 CHECK_TIMEOUT=900 run "chat page phone dark" web/cdp_chat.mjs $OUT/web-chat-pd phone dark
MOCK_MACHINES=2 MOCK_EXTRA=1 MOCK_SHARED_COMFY=1 run "shared ComfyUI workspace" web/cdp_comfy_workspace.mjs $OUT/web-comfy-workspace
MOCK_CHAT=1 MOCK_MACHINES=3 run "machine bar" web/cdp_machinebar.mjs $OUT/web-machinebar
MOCK_CHAT=1 MOCK_MACHINES=3 run "machine bar phone dark" web/cdp_machinebar.mjs $OUT/web-machinebar-pd phone dark
MOCK_CHAT=1 CHECK_TIMEOUT=900 run "chat page extras" web/cdp_chatextras.mjs $OUT/web-chatextras
MOCK_CHAT=1 CHECK_TIMEOUT=900 run "chat page extras phone dark" web/cdp_chatextras.mjs $OUT/web-chatextras-pd phone dark
MOCK_CHAT=1 CHECK_TIMEOUT=900 run "chat page actions" web/cdp_chatactions.mjs $OUT/web-chatactions
MOCK_CHAT=1 CHECK_TIMEOUT=900 run "chat page actions phone dark" web/cdp_chatactions.mjs $OUT/web-chatactions-pd phone dark
MOCK_EXTRA=1 MOCK_TTS=1 run "plugin page" web/cdp_genpage.mjs $OUT/web-genpage
MOCK_EXTRA=1 MOCK_TTS=1 run "plugin page phone dark" web/cdp_genpage.mjs $OUT/web-genpage-pd phone dark
MOCK_EXTRA=1 MOCK_TTS=1 run "plugin page side" web/cdp_genside.mjs $OUT/web-genside
MOCK_EXTRA=1 MOCK_TTS=1 run "plugin page side phone dark" web/cdp_genside.mjs $OUT/web-genside-pd phone dark
MOCK_CHAT=1 MOCK_EXTRA=1 MOCK_TTS=1 run "plugin page view" web/cdp_genview.mjs $OUT/web-genview
MOCK_CHAT=1 MOCK_EXTRA=1 MOCK_TTS=1 run "plugin page view phone dark" web/cdp_genview.mjs $OUT/web-genview-pd phone dark
MOCK_CHAT=1 run "form fields" web/cdp_formfields.mjs $OUT/web-formfields
MOCK_CHAT=1 run "form fields phone dark" web/cdp_formfields.mjs $OUT/web-formfields-pd phone dark
MOCK_CHAT=1 run "form parts" web/cdp_formparts.mjs $OUT/web-formparts
MOCK_CHAT=1 run "form parts phone dark" web/cdp_formparts.mjs $OUT/web-formparts-pd phone dark
MOCK_CHAT=1 run "form images" web/cdp_formimages.mjs $OUT/web-formimages
MOCK_CHAT=1 run "form images phone dark" web/cdp_formimages.mjs $OUT/web-formimages-pd phone dark
MOCK_CHAT=1 run "form prompt" web/cdp_formprompt.mjs $OUT/web-formprompt
MOCK_CHAT=1 run "form prompt phone dark" web/cdp_formprompt.mjs $OUT/web-formprompt-pd phone dark
run "settings tab" web/cdp_settings.mjs $OUT/web-settings
run "settings tab phone dark" web/cdp_settings.mjs $OUT/web-settings-pd phone dark
MOCK_CHAT=1 run "api tab" web/cdp_apitab.mjs $OUT/web-apitab
MOCK_CHAT=1 run "api tab phone dark" web/cdp_apitab.mjs $OUT/web-apitab-pd phone dark
MOCK_CHAT=1 MOCK_TTS=1 run "form audio" web/cdp_formaudio.mjs $OUT/web-formaudio
MOCK_CHAT=1 MOCK_TTS=1 run "form audio phone dark" web/cdp_formaudio.mjs $OUT/web-formaudio-pd phone dark
MOCK_EXTRA=1 MOCK_TTS=1 run "plugin page files" web/cdp_genfiles.mjs $OUT/web-genfiles
MOCK_EXTRA=1 MOCK_TTS=1 run "plugin page files phone dark" web/cdp_genfiles.mjs $OUT/web-genfiles-pd phone dark
MOCK_CHAT=1 MOCK_EXTRA=1 MOCK_TTS=1 run "plugin page form" web/cdp_genform.mjs $OUT/web-genform
MOCK_CHAT=1 MOCK_EXTRA=1 MOCK_TTS=1 run "plugin page form phone dark" web/cdp_genform.mjs $OUT/web-genform-pd phone dark
MOCK_TTS=1 CHECK_TIMEOUT=900 run "speech" web/cdp_speech.mjs $OUT/web-speech
MOCK_TTS=1 CHECK_TIMEOUT=900 run "speech phone dark" web/cdp_speech.mjs $OUT/web-speech-pd phone dark
MOCK_TTS=1 CHECK_TIMEOUT=900 run "library" web/cdp_library.mjs $OUT/web-library
MOCK_TTS=1 CHECK_TIMEOUT=900 run "library phone dark" web/cdp_library.mjs $OUT/web-library-pd phone dark
run "lightbox" web/cdp_lightbox.mjs $OUT/web-lightbox
run "lightbox phone dark" web/cdp_lightbox.mjs $OUT/web-lightbox-pd phone dark
MOCK_CHAT=1 run "press 1200x900" web/cdp_press.mjs $OUT/web-press 1200 900
MOCK_CHAT=1 run "press 1920x1080" web/cdp_press.mjs $OUT/web-press-hd 1920 1080
# these serve their own page or start their own mocks: not through run_check.sh (same line format as the others)
direct() {
  local name="$1"; shift
  N=$((N+1)); local idx; idx=$(printf %02d $N)
  while [ "$(jobs -rp | wc -l)" -ge "$JOBS" ]; do sleep 0.5; done
  ( t1=$(date +%s)
    timeout 400 node "$@" > "$OUT/web-logs/$idx.log" 2>&1
    line=$(grep -aE "ALL PASS|SOME FAILED|FAILED|^FAIL \(" "$OUT/web-logs/$idx.log" | tail -1)
    echo "$name: ${line:-NO SUMMARY} $(( $(date +%s) - t1 )) s" > "$OUT/web-logs/$idx.txt" ) &
}
direct "markdown module" web/cdp_markdown.mjs $OUT/web-markdown
direct "build box module" web/cdp_buildbox.mjs $OUT/web-buildbox
direct "chat runner module" web/cdp_chatrunner.mjs $OUT/web-chatrunner
direct "page core module" web/cdp_pagecore.mjs $OUT/web-pagecore
direct "http runner module" web/cdp_httprunner.mjs $OUT/web-httprunner
direct "comfy runner module" web/cdp_comfyrunner.mjs $OUT/web-comfyrunner
# the MOSS parity check: no mock, no browser; it goes by the exit code (0: PASS, else FAIL (n) as its last line)
parity() {
  local name="$1"; shift
  N=$((N+1)); local idx; idx=$(printf %02d $N)
  while [ "$(jobs -rp | wc -l)" -ge "$JOBS" ]; do sleep 0.5; done
  ( t1=$(date +%s)
    timeout 400 node "$@" > "$OUT/web-logs/$idx.log" 2>&1
    rc=$?
    secs=$(( $(date +%s) - t1 ))
    if [ $rc -eq 0 ]; then echo "$name: ALL PASS $secs s" > "$OUT/web-logs/$idx.txt"
    else echo "$name: FAILED ($(tail -n 1 "$OUT/web-logs/$idx.log" | cut -c1-200)) $secs s" > "$OUT/web-logs/$idx.txt"; fi ) &
}
parity "MOSS parity" golden/parity_graph.mjs
wait
failed=0
for f in "$OUT"/web-logs/[0-9][0-9].txt; do
  cat "$f"
  grep -q ": ALL PASS" "$f" || failed=$((failed+1))
done
echo "total time: $(( $(date +%s) - T0 )) s, $JOBS at a time"
if [ "$failed" -gt 0 ]; then
  echo "== $failed failed (whole output in $OUT/web-logs/); their FAIL lines:"
  for f in "$OUT"/web-logs/[0-9][0-9].txt; do
    grep -q ": ALL PASS" "$f" && continue
    echo "-- $(cat "$f")"
    grep -aE "^FAIL|Error" "${f%.txt}.log" | head -15 | cut -c1-600 | sed 's/^/    /'
  done
  exit 1
fi
echo "ALL DONE"
