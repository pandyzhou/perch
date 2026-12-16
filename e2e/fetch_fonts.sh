#!/bin/bash
# MiSans, the panel's font, fetched as the Dockerfile fetches it (the same version, files and CSS) into e2e/.fonts
# (or MISANS_DIR): the mock serves it as the panel does, so text is laid out as on the real page.
# Does nothing when the folder is already complete.
set -euo pipefail
cd "$(dirname "$0")"
VERSION=$(sed -n 's/^ARG MISANS_VERSION=//p' ../Dockerfile)
DIR=${MISANS_DIR:-.fonts}
if [ -f "$DIR/misans.css" ] && [ "$(ls "$DIR"/*.woff2 2>/dev/null | wc -l)" -gt 150 ]; then exit 0; fi
mkdir -p "$DIR"
cd "$DIR"
base="https://cdn.jsdelivr.net/npm/misans@${VERSION}/lib/Normal"
for spec in Bold:700 Heavy:900; do
  name="${spec%%:*}"; weight="${spec##*:}"
  curl -fsSL --retry 5 --retry-all-errors "$base/MiSans-$name.min.css" -o "$name.css"
  grep -o "MiSans-$name\.[0-9]*\.woff2" "$name.css" | sort -u \
    | xargs -P 8 -I{} curl -fsSL --retry 5 --retry-all-errors "$base/{}" -o "{}"
  sed -i "s/font-weight:[0-9]*/font-weight:$weight/g; s#url('#url('/fonts/#g" "$name.css"
done
cat Bold.css Heavy.css > misans.css
rm Bold.css Heavy.css
test "$(ls *.woff2 | wc -l)" -gt 150
echo "fetch_fonts: MiSans $VERSION, $(ls *.woff2 | wc -l) files"
