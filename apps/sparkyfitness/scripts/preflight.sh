#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf '%s\n' 'Usage: preflight.sh --project-dir /absolute/path [--expect-port 3004]'
}

project_dir=""
expected_port=3004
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

for variable in BETTER_AUTH_SECRET DB_PATH GUID NGINX_LISTEN_PORT NGINX_RATE_LIMIT PUID SERVER_BACKUP_PATH SERVER_UPLOADS_PATH SPARKY_FITNESS_ADMIN_EMAIL SPARKY_FITNESS_API_ENCRYPTION_KEY SPARKY_FITNESS_APP_DB_PASSWORD SPARKY_FITNESS_APP_DB_USER SPARKY_FITNESS_DB_NAME SPARKY_FITNESS_DB_PASSWORD SPARKY_FITNESS_DB_USER SPARKY_FITNESS_DISABLE_SIGNUP SPARKY_FITNESS_FRONTEND_PORT SPARKY_FITNESS_FRONTEND_URL SPARKY_FITNESS_LOG_LEVEL TZ; do
  unset "$variable"
done

command -v docker >/dev/null || { printf '%s\n' 'Docker is not installed or not on PATH' >&2; exit 1; }
docker compose version >/dev/null

mode=$(stat -c '%a' "$env_file")
[[ "$mode" == 600 ]] || { printf '.env must be mode 0600 (currently %s)\n' "$mode" >&2; exit 1; }

required=(SPARKY_FITNESS_FRONTEND_URL SPARKY_FITNESS_DB_PASSWORD SPARKY_FITNESS_APP_DB_PASSWORD SPARKY_FITNESS_API_ENCRYPTION_KEY BETTER_AUTH_SECRET DB_PATH SERVER_UPLOADS_PATH SERVER_BACKUP_PATH PUID GUID)
for variable in "${required[@]}"; do
  value=$(awk -F= -v key="$variable" '$1 == key {sub(/^[^=]*=/, ""); print; exit}' "$env_file")
  [[ -n "$value" && "$value" != REPLACE_* && "$value" != changeme_* ]] || { printf 'Missing or placeholder value for %s\n' "$variable" >&2; exit 1; }
done

url=$(awk -F= '$1 == "SPARKY_FITNESS_FRONTEND_URL" {sub(/^[^=]*=/, ""); print; exit}' "$env_file")
if [[ ! "$url" =~ ^https://[^/]+(/.*)?$ && ! "$url" =~ ^http://[A-Za-z0-9.-]+\.ts\.net(:[0-9]+)?(/.*)?$ ]]; then
  printf '%s\n' 'SPARKY_FITNESS_FRONTEND_URL must use private HTTPS or tailnet-only HTTP through a *.ts.net name' >&2
  exit 1
fi

for path_key in DB_PATH SERVER_UPLOADS_PATH SERVER_BACKUP_PATH; do
  path=$(awk -F= -v key="$path_key" '$1 == key {sub(/^[^=]*=/, ""); print; exit}' "$env_file")
  [[ "$path" = /srv/sol/sparkyfitness/* ]] || { printf '%s must live below /srv/sol/sparkyfitness\n' "$path_key" >&2; exit 1; }
  [[ -d "$path" ]] || { printf 'Missing runtime directory for %s: %s\n' "$path_key" "$path" >&2; exit 1; }
done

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
