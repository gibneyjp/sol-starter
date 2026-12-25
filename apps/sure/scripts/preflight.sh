#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: preflight.sh --project-dir /absolute/path [--expect-port PORT] [--deployed]

Checks the environment file, runtime paths and Compose file before a start.
--expect-port  loopback port that must be free (default: SURE_PORT in .env, else 3007)
--deployed     the stack is already running: skip the port-free check, keep the rest.
               Use it after editing .env and before recreating the containers.
USAGE
}

project_dir=""
expected_port=""
deployed=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --project-dir) project_dir=${2:?missing value}; shift 2 ;;
    --expect-port) expected_port=${2:?missing value}; shift 2 ;;
    --deployed) deployed=1; shift ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

[[ "$project_dir" = /* && -d "$project_dir" ]] || { usage >&2; exit 2; }
compose_file="$project_dir/compose/docker-compose.yml"
env_file="$project_dir/.env"
[[ -f "$compose_file" && -f "$env_file" ]] || { printf '%s\n' 'Missing compose file or .env' >&2; exit 1; }

for variable in TZ SURE_PUBLIC_URL SURE_APP_DOMAIN SURE_ALLOWED_HOSTS SURE_PORT SURE_DB_NAME SURE_DB_USER SURE_DB_PASSWORD SURE_SECRET_KEY_BASE SURE_ENCRYPTION_PRIMARY_KEY SURE_ENCRYPTION_DETERMINISTIC_KEY SURE_ENCRYPTION_KEY_DERIVATION_SALT SURE_DB_PATH SURE_REDIS_PATH SURE_STORAGE_PATH SURE_ONBOARDING_STATE SURE_AUTO_SYNC_ENABLED SURE_AUTO_SYNC_TIME PLAID_CLIENT_ID PLAID_SECRET PLAID_ENV; do
  unset "$variable"
done

command -v docker >/dev/null || { printf '%s\n' 'Docker is not installed or not on PATH' >&2; exit 1; }
docker compose version >/dev/null

mode=$(stat -c '%a' "$env_file")
[[ "$mode" == 600 ]] || { printf '.env must be mode 0600 (currently %s)\n' "$mode" >&2; exit 1; }

env_value() { awk -F= -v key="$1" '$1 == key {sub(/^[^=]*=/, ""); print; exit}' "$env_file"; }

for variable in SURE_PUBLIC_URL SURE_APP_DOMAIN SURE_ALLOWED_HOSTS SURE_DB_PASSWORD SURE_SECRET_KEY_BASE SURE_ENCRYPTION_PRIMARY_KEY SURE_ENCRYPTION_DETERMINISTIC_KEY SURE_ENCRYPTION_KEY_DERIVATION_SALT SURE_DB_PATH SURE_REDIS_PATH SURE_STORAGE_PATH; do
  value=$(env_value "$variable")
  [[ -n "$value" && "$value" != REPLACE_* ]] || { printf 'Missing or placeholder value for %s\n' "$variable" >&2; exit 1; }
done

url=$(env_value SURE_PUBLIC_URL)
[[ "$url" =~ ^https://([A-Za-z0-9.-]+\.ts\.net)(:[0-9]+)?/?$ ]] || { printf '%s\n' 'SURE_PUBLIC_URL must be tailnet HTTPS through a *.ts.net name' >&2; exit 1; }
[[ "$(env_value SURE_APP_DOMAIN)" == "${BASH_REMATCH[1]}" ]] || { printf '%s\n' 'SURE_APP_DOMAIN must be the host name in SURE_PUBLIC_URL' >&2; exit 1; }

plaid_env=$(env_value PLAID_ENV)
case "${plaid_env:-sandbox}" in sandbox|production) ;; *) printf '%s\n' 'PLAID_ENV must be sandbox or production' >&2; exit 1 ;; esac
plaid_id=$(env_value PLAID_CLIENT_ID); plaid_secret=$(env_value PLAID_SECRET)
if [[ -n "$plaid_id" && -z "$plaid_secret" ]] || [[ -z "$plaid_id" && -n "$plaid_secret" ]]; then
  printf '%s\n' 'Set both PLAID_CLIENT_ID and PLAID_SECRET, or neither.' >&2; exit 1
fi

for path_key in SURE_DB_PATH SURE_REDIS_PATH SURE_STORAGE_PATH; do
  path=$(env_value "$path_key")
  [[ "$path" = /srv/sol/sure/* ]] || { printf '%s must live below /srv/sol/sure\n' "$path_key" >&2; exit 1; }
  [[ -d "$path" ]] || { printf 'Missing runtime directory for %s: %s\n' "$path_key" "$path" >&2; exit 1; }
done
storage_owner=$(stat -c '%u' "$(env_value SURE_STORAGE_PATH)")
[[ "$storage_owner" == 1000 ]] || { printf 'SURE_STORAGE_PATH must be owned by UID 1000 (currently %s)\n' "$storage_owner" >&2; exit 1; }

if [[ -z "$expected_port" ]]; then
  expected_port=$(env_value SURE_PORT)
  expected_port=${expected_port:-3007}
fi
[[ "$expected_port" =~ ^[0-9]+$ ]] || { printf 'Port must be a number (got %s)\n' "$expected_port" >&2; exit 2; }

if [[ "$deployed" == 1 ]]; then
  port_note="port check skipped (--deployed)"
else
  # Without ss the pipeline below would find nothing and read that as "free".
  command -v ss >/dev/null || { printf '%s\n' 'ss (iproute2) is required to check the port; install it or pass --deployed if the stack already runs.' >&2; exit 1; }
  listeners=$(ss -ltnH "sport = :$expected_port")
  if [[ -n "$listeners" ]]; then
    printf 'TCP port %s is already listening; choose another port, or pass --deployed if that is Sure itself.\n' "$expected_port" >&2
    exit 1
  fi
  port_note="loopback port $expected_port is free"
fi

arch=$(uname -m)
case "$arch" in aarch64|arm64|x86_64|amd64) ;; *) printf 'Expected a 64-bit ARM or x86 host, found %s\n' "$arch" >&2; exit 1 ;; esac

available_kb=$(df -Pk /srv | awk 'NR == 2 {print $4}')
[[ ${available_kb:-0} -ge 10485760 ]] || { printf '%s\n' 'Less than 10 GiB free under /srv; refusing deployment.' >&2; exit 1; }

# The Habit API reads balances over this shared bridge; Compose will not create it.
docker network inspect sol-finance >/dev/null 2>&1 || {
  printf '%s\n' 'Docker network sol-finance is missing; create it once with: docker network create --internal sol-finance' >&2
  exit 1
}

docker compose --project-directory "$project_dir" --env-file "$env_file" -f "$compose_file" config --quiet
printf 'Preflight passed: Compose resolves, runtime paths exist, and %s.\n' "$port_note"
