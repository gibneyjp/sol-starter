#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: generate-env.sh --output /absolute/path/.env --timezone Area/City

Creates one new, mode-0600 settings file from .env.example, with every secret
generated and none printed. It refuses to replace a file, because new database
passwords would lock the API out of an existing database.
USAGE
}

output=""
timezone=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --output) output=${2:?missing value}; shift 2 ;;
    --timezone) timezone=${2:?missing value}; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
[[ "$output" = /* ]] || { printf '%s\n' '--output must be an absolute path' >&2; exit 2; }
[[ "$timezone" =~ ^[A-Za-z0-9_+/-]+$ ]] || { printf '%s\n' '--timezone must be a name such as Europe/Madrid' >&2; exit 2; }
[[ ! -d /usr/share/zoneinfo || -f "/usr/share/zoneinfo/$timezone" ]] || { printf 'Unknown time zone: %s\n' "$timezone" >&2; exit 2; }
[[ ! -e "$output" ]] || { printf 'Refusing to overwrite %s\n' "$output" >&2; exit 1; }
command -v openssl >/dev/null || { printf '%s\n' 'openssl is required' >&2; exit 1; }

example="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)/.env.example"
umask 077
temporary=$(mktemp "$(dirname "$output")/.env.tmp.XXXXXX")
trap 'rm -f "$temporary"' EXIT

while IFS= read -r line || [[ -n "$line" ]]; do
  case "$line" in
    SOL_HABITS_TIMEZONE=*) printf 'SOL_HABITS_TIMEZONE=%s\n' "$timezone" ;;
    [A-Z]*=REPLACE_*) printf '%s=%s\n' "${line%%=*}" "$(openssl rand -hex 32)" ;;
    *) printf '%s\n' "$line" ;;
  esac
done < "$example" > "$temporary"

mv "$temporary" "$output"
trap - EXIT
printf 'Wrote %s\n' "$output"
