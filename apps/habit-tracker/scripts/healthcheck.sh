#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=common.sh
source "$script_dir/common.sh"

usage() {
  printf '%s\n' 'Usage: healthcheck.sh --project-dir /absolute/path --env-file /absolute/path [--url URL]'
}

project_dir=""
env_file=""
url=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --project-dir) project_dir=${2:?missing value}; shift 2 ;;
    --env-file) env_file=${2:?missing value}; shift 2 ;;
    --url) url=${2:?missing value}; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
require_project "$project_dir" "$env_file"
unset_compose_environment
compose=(docker compose --project-directory "$project_dir" --env-file "$env_file" -f "$project_dir/compose.yaml")
port=$(env_value "$env_file" SOL_HABITS_PORT)
url=${url:-http://127.0.0.1:${port:-3005}/api/v1/health}

for service in habit-db habit-api habit-worker; do
  container_id=$("${compose[@]}" ps -q "$service")
  [[ -n "$container_id" ]] || { printf 'Missing service: %s\n' "$service" >&2; exit 1; }
  [[ $(docker inspect -f '{{.State.Running}}' "$container_id") == true ]] || {
    printf 'Service is not running: %s\n' "$service" >&2
    exit 1
  }
  [[ $(docker inspect -f '{{.State.Health.Status}}' "$container_id") == healthy ]] || {
    printf 'Service is not healthy: %s\n' "$service" >&2
    exit 1
  }
done
curl --fail --silent --show-error --max-time 10 "$url" >/dev/null
printf '%s\n' 'Database, API, worker, and HTTP health checks passed.'
