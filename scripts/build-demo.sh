#!/bin/sh
# Collects the demo page and what it loads into _site, for any static host.
set -eu
root="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
out="$root/_site"
rm -rf "$out"
mkdir -p "$out/tests/sol-app" "$out/homeassistant"
cp -R "$root/tests/sol-app/preview" "$out/tests/sol-app/preview"
cp -R "$root/homeassistant/www" "$out/homeassistant/www"
# demo/index.html becomes the front page, one folder up from where it is in the repository.
sed 's#"\.\./#"#g' "$root/demo/index.html" > "$out/index.html"
touch "$out/.nojekyll"
printf 'Demo written to %s\n' "$out"
