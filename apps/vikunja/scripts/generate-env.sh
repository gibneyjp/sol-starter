#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: generate-env.sh --output /absolute/path/.env --url https://server.tailnet.ts.net:3006/

Creates one new, mode-0600 Vikunja environment file with registration enabled
for your first account. It refuses to replace a file because changing
the secret signs every session out and changing the database password breaks
the existing database.
USAGE
}

output=""
url=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --output) output=${2:?missing value}; shift 2 ;;
    --url) url=${2:?missing value}; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

[[ -n "$output" && -n "$url" ]] || { usage >&2; exit 2; }
[[ "$output" = /* ]] || { printf '%s\n' '--output must be an absolute path' >&2; exit 2; }
[[ "$url" =~ ^https://[A-Za-z0-9.-]+\.ts\.net(:[0-9]+)?/?$ ]] || { printf '%s\n' '--url must be tailnet HTTPS through a *.ts.net MagicDNS name' >&2; exit 2; }
[[ ! -e "$output" ]] || { printf 'Refusing to overwrite %s\n' "$output" >&2; exit 1; }
command -v openssl >/dev/null || { printf '%s\n' 'openssl is required' >&2; exit 1; }

parent=$(dirname "$output")
[[ -d "$parent" ]] || { printf 'Missing parent directory: %s\n' "$parent" >&2; exit 1; }
umask 077
temporary=$(mktemp "${parent}/.env.tmp.XXXXXX")
trap 'rm -f "$temporary"' EXIT

db_password=$(openssl rand -hex 32)
secret=$(openssl rand -hex 32)

cat >"$temporary" <<ENV
# Generated $(date -u +%Y-%m-%dT%H:%M:%SZ). Keep mode 0600.
TZ=UTC
VIKUNJA_PUBLIC_URL=${url}
VIKUNJA_PORT=3006
VIKUNJA_DB_NAME=vikunja
VIKUNJA_DB_USER=vikunja
VIKUNJA_DB_PASSWORD=${db_password}
VIKUNJA_SECRET=${secret}
VIKUNJA_DB_PATH=/srv/sol/vikunja/postgresql
VIKUNJA_FILES_PATH=/srv/sol/vikunja/files
VIKUNJA_ENABLE_REGISTRATION=true
VIKUNJA_LOG_LEVEL=WARNING
ENV

chmod 600 "$temporary"
mv "$temporary" "$output"
trap - EXIT
printf 'Created protected environment file: %s\n' "$output"
printf '%s\n' 'Secrets were generated but are intentionally not displayed.'
printf '%s\n' 'Registration is on. Turn it off after your account exists.'
