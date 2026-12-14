#!/bin/bash
# Every check, each against a fresh mock (run_check.sh), JOBS at a time; then the Markdown renderer's check and
# the MOSS parity check, which need no mock. One line per check, in order, then what failed; exit 1 if anything did.
# Screenshots go to out/<check>/, each check's whole output to out/logs/.
# The results folder must not be called TMP/TEMP/TMPDIR: those names are the system's temp folder for every
# program started from here (browsers would put their profiles and downloads into it).
cd "$(dirname "$0")"
OUT=out
rm -rf "$OUT/logs"
mkdir -p "$OUT/logs"
T0=$(date +%s)
CPUS=$(nproc 2>/dev/null || echo 4)
JOBS=${JOBS:-$(( CPUS < 2 ? 2 : CPUS > 4 ? 4 : CPUS ))}
N=0
run() {
  local name="$1"; shift
  N=$((N+1)); local idx; idx=$(printf %03d $N)
  while [ "$(jobs -rp | wc -l)" -ge "$JOBS" ]; do sleep 0.5; done
  ( bash run_check.sh "$@" > "$OUT/logs/$idx.log" 2>&1
    line=$(grep -aE "ALL PASS|SOME FAILED|FAILED" "$OUT/logs/$idx.log" | tail -1)
    echo "$name: ${line:-NO SUMMARY}" > "$OUT/logs/$idx.txt" ) &
}

run "sampler light" cdp_sampler.mjs $OUT/sampler light
run "sampler legacy" cdp_sampler.mjs $OUT/sampler-legacy light legacy
run "sampler dark phone" cdp_sampler.mjs $OUT/sampler-dp dark phone
run "models light" cdp_models.mjs $OUT/models light
run "models missing" cdp_models.mjs $OUT/models-missing light missing
run "models dark phone" cdp_models.mjs $OUT/models-dp dark phone
run "flow" cdp_flow.mjs $OUT/flow
run "flow phone dark" cdp_flow.mjs $OUT/flow-pd phone dark
run "progress" cdp_progress.mjs $OUT/progress
run "library" cdp_library.mjs $OUT/library
run "library phone dark" cdp_library.mjs $OUT/library-pd phone dark
run "overview" cdp_overview.mjs $OUT/overview
run "overview phone dark" cdp_overview.mjs $OUT/overview-pd phone dark
run "plugins" cdp_plugins.mjs $OUT/plugins
run "plugins phone dark" cdp_plugins.mjs $OUT/plugins-pd phone dark
run "migrate" cdp_migrate.mjs $OUT/migrate
run "t6" cdp_t6.mjs $OUT/t6
run "t6 phone dark" cdp_t6.mjs $OUT/t6-pd phone dark
run "runtest" runtest/run.mjs $OUT/runtest
# the two extra plugins (hello-comfy, broken-build): MOCK_EXTRA=1 for these runs only
MOCK_EXTRA=1 run "extra plugins" cdp_extra.mjs $OUT/extra
MOCK_EXTRA=1 run "extra plugins phone dark" cdp_extra.mjs $OUT/extra-pd phone dark
run "deployflow" cdp_deployflow.mjs $OUT/deployflow
run "deployflow phone dark" cdp_deployflow.mjs $OUT/deployflow-pd phone dark
MOCK_CHAT=1 run "chat mock" cdp_chatmock.mjs $OUT/chatmock
MOCK_CHAT=1 run "f1 glue" cdp_f1.mjs $OUT/f1
MOCK_CHAT=1 run "api tab" cdp_apitab.mjs $OUT/apitab
MOCK_CHAT=1 run "api tab phone dark" cdp_apitab.mjs $OUT/apitab-pd phone dark
for x in a b c; do
  MOCK_CHAT=1 run "chat $x" cdp_chat_$x.mjs $OUT/chat-$x
  MOCK_CHAT=1 run "chat $x phone dark" cdp_chat_$x.mjs $OUT/chat-$x-pd phone dark
done
MOCK_TTS=1 run "tts mock" cdp_ttsmock.mjs $OUT/ttsmock
MOCK_TTS=1 run "http runner" cdp_http.mjs $OUT/http
for c in audio simple tts_e2e libaudio; do
  MOCK_TTS=1 run "$c" cdp_$c.mjs $OUT/$c
  MOCK_TTS=1 run "$c phone dark" cdp_$c.mjs $OUT/$c-pd phone dark
done
run "settings" cdp_settings.mjs $OUT/settings
run "settings phone dark" cdp_settings.mjs $OUT/settings-pd phone dark
MOCK_CHAT=1 run "press 1200x900" cdp_press.mjs $OUT/press 1200 900
MOCK_CHAT=1 run "press 1920x1080" cdp_press.mjs $OUT/press-hd 1920 1080
run "lightbox" cdp_lightbox.mjs $OUT/lightbox
run "lightbox phone dark" cdp_lightbox.mjs $OUT/lightbox-pd phone dark
run "grab tab" cdp_grab.mjs $OUT/grab
run "grab tab phone dark" cdp_grab.mjs $OUT/grab-pd phone dark
run "expand" cdp_expand.mjs $OUT/expand
run "expand phone dark" cdp_expand.mjs $OUT/expand-pd phone dark
run "expand models" cdp_expmodels.mjs $OUT/expmodels
run "expand models phone dark" cdp_expmodels.mjs $OUT/expmodels-pd phone dark
run "triggers" cdp_triggers.mjs $OUT/triggers
run "triggers phone dark" cdp_triggers.mjs $OUT/triggers-pd phone dark
MOCK_CHAT=1 run "machines" cdp_machines.mjs $OUT/machines
MOCK_CHAT=1 run "machines phone dark" cdp_machines.mjs $OUT/machines-pd phone dark
wait

# no mock: the Markdown renderer serves its own page; the parity check runs build.js in a vm
node cdp_markdown.mjs $OUT/markdown > "$OUT/logs/markdown.log" 2>&1
echo "markdown: $(grep -aE 'ALL PASS|FAILED' "$OUT/logs/markdown.log" | tail -1)" > "$OUT/logs/900.txt"
if node golden/parity_graph.mjs > "$OUT/logs/parity.log" 2>&1; then r="ALL PASS"; else r="FAILED ($(tail -1 "$OUT/logs/parity.log"))"; fi
echo "MOSS parity: $r" > "$OUT/logs/901.txt"

failed=0
for f in "$OUT"/logs/[0-9][0-9][0-9].txt; do
  cat "$f"
  grep -q ": ALL PASS" "$f" || failed=$((failed+1))
done
echo "total time: $(( $(date +%s) - T0 )) s, $JOBS at a time"
if [ "$failed" -gt 0 ]; then
  echo
  echo "== $failed failed; their FAIL lines (whole output in $OUT/logs/):"
  for f in "$OUT"/logs/[0-9][0-9][0-9].txt; do
    grep -q ": ALL PASS" "$f" && continue
    log="${f%.txt}.log"
    case "$f" in */900.txt) log="$OUT/logs/markdown.log" ;; */901.txt) log="$OUT/logs/parity.log" ;; esac
    echo "-- $(cat "$f")"
    grep -aE "^FAIL|Error|UNEXPECTED" "$log" | head -15 | cut -c1-600
  done
  exit 1
fi
echo "ALL DONE"
