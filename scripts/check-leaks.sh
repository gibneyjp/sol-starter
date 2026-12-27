#!/bin/sh
# Looks for things that should not be in a public repository: keys, private network addresses,
# phone names and hardware addresses. Give it a file of your own words (one per line: your name,
# employer, street, device names) to look for those too. Keep that file outside this repository.
#
#   sh scripts/check-leaks.sh [--words /path/to/private-words.txt]
set -eu

root="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
words=""
if [ "${1:-}" = "--words" ]; then words="${2:?give a file}"; fi
if [ -n "$words" ] && [ ! -s "$words" ]; then
    printf 'No words to look for in %s\n' "$words" >&2
    exit 2
fi
cd "$root"
found=0

look() { # name, extended regex, allowed regex
    hits="$(grep -rnIE --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=.venv --exclude=check-leaks.sh -e "$2" . | grep -vE -e "$3" | cut -c1-200 || true)"
    if [ -n "$hits" ]; then
        printf '\n%s\n%s\n' "$1" "$hits"
        found=1
    fi
}

look "Private keys and access tokens" \
    'BEGIN [A-Z ]*PRIVATE KEY|sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{20,}\.' '^$'
look "Private network addresses" \
    '(^|[^0-9.])(192\.168|10\.[0-9]{1,3}|172\.(1[6-9]|2[0-9]|3[01])|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7]))\.[0-9]{1,3}\.[0-9]{1,3}([^0-9.]|$)' '^$'
look "Tailscale names" '[a-z0-9-]+\.ts\.net' 'example\.ts\.net|tailnet\.ts\.net|\*\.ts\.net|\\\.ts\\\.net'
look "A real phone's notify action" 'mobile_app_[a-z0-9_]+' 'mobile_app_(your_phone|notification_action)'
look "Hardware addresses" '([0-9a-fA-F]{2}:){5,7}[0-9a-fA-F]{2}' '^$'
look "Home folders" '/(Users|home)/[a-z][a-z0-9_-]+' '/home/(user|assistant)|/Users/you'

if [ -n "$words" ]; then
    while IFS= read -r word; do
        case "$word" in ''|'#'*) continue ;; esac
        # File contents and file names both count.
        hits="$(grep -rnIiwF --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=.venv -e "$word" . | cut -c1-200 || true)"
        names="$(find . -path ./.git -prune -o -iname "*$word*" -print)"
        if [ -n "$hits$names" ]; then
            printf '\nPrivate word: %s\n%s\n%s\n' "$word" "$hits" "$names"
            found=1
        fi
    done < "$words"
fi

if [ "$found" -ne 0 ]; then
    printf '\nLeak check failed.\n' >&2
    exit 1
fi
printf '%s\n' 'Leak check passed.'
