#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf '%s\n' 'Usage: preflight.sh --project-dir /absolute/path [--expect-port 3006]'
}

project_dir=""
expected_port=3006
while [[ $# -gt 0 ]]; do
  case "$1" in
    --project-dir) project_dir=${2:?missing value}; shift 2 ;;
    --expect-port) expected_port=${2:?missing value}; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

[[ "$project_dir" = /* && -d "$project_dir" ]] || { usage >&2; exit 2; }
compose_file="$project_dir/compose/docker-compose.yml"
env_file="$project_dir/.env"
[[ -f "$compose_file" && -f "$env_file" ]] || { printf '%s\n' 'Missing compose file or .env' >&2; exit 1; }

for variable in TZ VIKUNJA_DB_NAME VIKUNJA_DB_PASSWORD VIKUNJA_DB_PATH VIKUNJA_DB_USER VIKUNJA_ENABLE_REGISTRATION VIKUNJA_FILES_PATH VIKUNJA_LOG_LEVEL VIKUNJA_PORT VIKUNJA_PUBLIC_URL VIKUNJA_SECRET; do
  unset "$variable"
done

command -v docker >/dev/null || { printf '%s\n' 'Docker is not installed or not on PATH' >&2; exit 1; }
docker compose version >/dev/null

mode=$(stat -c '%a' "$env_file")
[[ "$mode" == 600 ]] || { printf '.env must be mode 0600 (currently %s)\n' "$mode" >&2; exit 1; }

env_value() { awk -F= -v key="$1" '$1 == key {sub(/^[^=]*=/, ""); print; exit}' "$env_file"; }

for variable in VIKUNJA_PUBLIC_URL VIKUNJA_DB_PASSWORD VIKUNJA_SECRET VIKUNJA_DB_PATH VIKUNJA_FILES_PATH; do
  value=$(env_value "$variable")
  [[ -n "$value" && "$value" != REPLACE_* ]] || { printf 'Missing or placeholder value for %s\n' "$variable" >&2; exit 1; }
done

url=$(env_value VIKUNJA_PUBLIC_URL)
[[ "$url" =~ ^https://[A-Za-z0-9.-]+\.ts\.net(:[0-9]+)?/?$ ]] || { printf '%s\n' 'VIKUNJA_PUBLIC_URL must be tailnet HTTPS through a *.ts.net name' >&2; exit 1; }

for path_key in VIKUNJA_DB_PATH VIKUNJA_FILES_PATH; do
  path=$(env_value "$path_key")
  [[ "$path" = /srv/sol/vikunja/* ]] || { printf '%s must live below /srv/sol/vikunja\n' "$path_key" >&2; exit 1; }
  [[ -d "$path" ]] || { printf 'Missing runtime directory for %s: %s\n' "$path_key" "$path" >&2; exit 1; }
done
files_owner=$(stat -c '%u' "$(env_value VIKUNJA_FILES_PATH)")
[[ "$files_owner" == 1000 ]] || { printf 'VIKUNJA_FILES_PATH must be owned by UID 1000 (currently %s)\n' "$files_owner" >&2; exit 1; }

if ss -ltnH "sport = :$expected_port" | grep -q .; then
  printf 'TCP port %s is already listening; choose another port before deployment.\n' "$expected_port" >&2
  exit 1
fi

arch=$(uname -m)
case "$arch" in aarch64|arm64|x86_64|amd64) ;; *) printf 'Expected a 64-bit ARM or x86 host, found %s\n' "$arch" >&2; exit 1 ;; esac

available_kb=$(df -Pk /srv | awk 'NR == 2 {print $4}')
[[ ${available_kb:-0} -ge 10485760 ]] || { printf '%s\n' 'Less than 10 GiB free under /srv; refusing deployment.' >&2; exit 1; }

docker compose --project-directory "$project_dir" --env-file "$env_file" -f "$compose_file" config --quiet
printf '%s\n' 'Preflight passed: Compose resolves, runtime paths exist, and loopback port is free.'
