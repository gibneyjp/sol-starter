#!/bin/sh
# Collects the demo page and what it loads into _site, for any static host.
set -eu
root="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
out="$root/_site"
rm -rf "$out"
mkdir -p "$out/tests/sol-app" "$out/homeassistant"
cp -R "$root/tests/sol-app/preview" "$out/tests/sol-app/preview"
cp -R "$root/homeassistant/www" "$out/homeassistant/www"
cat > "$out/index.html" <<'HTML'
<!doctype html>
<meta charset="utf-8">
<title>Sol demo</title>
<meta http-equiv="refresh" content="0; url=tests/sol-app/preview/index.html">
<a href="tests/sol-app/preview/index.html">Open the Sol demo</a>
HTML
touch "$out/.nojekyll"
printf 'Demo written to %s\n' "$out"
