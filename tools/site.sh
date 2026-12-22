#!/usr/bin/env bash
# Assemble the published site into a folder: tools/site.sh [out-dir]
# Copies the showcase, the renders and the shared scripts. A render written as a page
# fragment (no <!doctype>, as Claude artifacts are) gets a standard document head, so it
# renders in standards mode with a viewport on its own.
set -euo pipefail
cd "$(dirname "$0")/.."
out="${1:-_site}"

rm -rf "$out"
mkdir -p "$out"
cp index.html AESTHETIC.md "$out/"
cp -R renders shared notes appendix "$out/"
touch "$out/.nojekyll"

head='<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<style>
:root { color-scheme: light; padding: env(safe-area-inset-top, 0px) 0 env(safe-area-inset-bottom, 0px) }
body { margin: 0; font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif }
img { max-width: 100% }
[hidden] { display: none !important }
</style>
</head>
<body>'

find "$out" -name '*.html' | while read -r f; do
  if ! head -c 2048 "$f" | grep -qi '<!doctype'; then
    { printf '%s\n' "$head"; cat "$f"; printf '\n</body>\n</html>\n'; } > "$f.tmp"
    mv "$f.tmp" "$f"
    echo "wrapped ${f#"$out"/}"
  fi
done

echo "site: $(find "$out" -type f | wc -l | tr -d ' ') files in $out"
