#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=common.sh
source "$script_dir/common.sh"

usage() {
  printf '%s\n' 'Usage: preflight.sh --project-dir /absolute/path --env-file /absolute/path'
}

project_dir=""
env_file=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --project-dir) project_dir=${2:?missing value}; shift 2 ;;
    --env-file) env_file=${2:?missing value}; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
require_project "$project_dir" "$env_file"
unset_compose_environment

command -v docker >/dev/null || { printf '%s\n' 'Docker is unavailable.' >&2; exit 1; }
docker compose version >/dev/null
if stat -c '%a' "$env_file" >/dev/null 2>&1; then
  mode=$(stat -c '%a' "$env_file")
else
  mode=$(stat -f '%Lp' "$env_file")
fi
[[ "$mode" == 600 ]] || { printf '.env mode must be 0600, found %s.\n' "$mode" >&2; exit 1; }

required=(
  SOL_HABITS_API_TOKEN SOL_HABITS_WORKER_API_TOKEN SOL_HABITS_DB_OWNER_PASSWORD SOL_HABITS_DB_PASSWORD
  SOL_HABITS_DB_PATH SOL_HABITS_INBOX_PATH
)
for variable in "${required[@]}"; do
  value=$(env_value "$env_file" "$variable")
  [[ -n "$value" && "$value" != REPLACE_* ]] || {
    printf 'Missing or placeholder value for %s.\n' "$variable" >&2
    exit 1
  }
done

api_token=$(env_value "$env_file" SOL_HABITS_API_TOKEN)
[[ ${#api_token} -ge 32 ]] || { printf '%s\n' 'API token must be at least 32 characters.' >&2; exit 1; }
worker_api_token=$(env_value "$env_file" SOL_HABITS_WORKER_API_TOKEN)
[[ ${#worker_api_token} -ge 32 ]] || {
  printf '%s\n' 'Worker API token must be at least 32 characters.' >&2
  exit 1
}
[[ "$worker_api_token" != "$api_token" ]] || {
  printf '%s\n' 'Owner and worker API tokens must be different.' >&2
  exit 1
}
for variable in SOL_HABITS_DB_OWNER_PASSWORD SOL_HABITS_DB_PASSWORD; do
  value=$(env_value "$env_file" "$variable")
  [[ ${#value} -ge 32 ]] || {
    printf '%s must be at least 32 characters.\n' "$variable" >&2
    exit 1
  }
done
db_path=$(env_value "$env_file" SOL_HABITS_DB_PATH)
[[ "$db_path" = /srv/sol/habit-tracker/* || "$db_path" = /tmp/sol-habits-*/* ]] || {
  printf '%s\n' 'Database path must be below /srv/sol/habit-tracker (or the local test path).' >&2
  exit 1
}
[[ -d "$db_path" ]] || { printf 'Database path does not exist: %s\n' "$db_path" >&2; exit 1; }
inbox_path=$(env_value "$env_file" SOL_HABITS_INBOX_PATH)
[[ "$inbox_path" = /srv/sol/habit-tracker/* || "$inbox_path" = /tmp/sol-habits-*/* ]] || {
  printf '%s\n' 'Inbox path must be below /srv/sol/habit-tracker (or the local test path).' >&2
  exit 1
}
[[ -d "$inbox_path" ]] || { printf 'Inbox path does not exist: %s\n' "$inbox_path" >&2; exit 1; }

port=$(env_value "$env_file" SOL_HABITS_PORT)
port=${port:-3005}
if ! docker compose --project-directory "$project_dir" --env-file "$env_file" \
  -f "$project_dir/compose.yaml" ps -q habit-api | grep -q .; then
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN 2>/dev/null | grep -q .; then
    printf 'TCP port %s is already in use.\n' "$port" >&2
    exit 1
  fi
fi

docker compose --project-directory "$project_dir" --env-file "$env_file" \
  -f "$project_dir/compose.yaml" config --quiet
printf '%s\n' 'Preflight passed.'
