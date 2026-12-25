#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf '%s\n' 'Usage: healthcheck.sh --project-dir /absolute/path [--url http://127.0.0.1:3006]'
}

project_dir=""
url=http://127.0.0.1:3006
while [[ $# -gt 0 ]]; do
  case "$1" in
    --project-dir) project_dir=${2:?missing value}; shift 2 ;;
    --url) url=${2:?missing value}; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
[[ "$project_dir" = /* && -f "$project_dir/.env" ]] || { usage >&2; exit 2; }

for variable in TZ VIKUNJA_DB_NAME VIKUNJA_DB_PASSWORD VIKUNJA_DB_PATH VIKUNJA_DB_USER VIKUNJA_ENABLE_REGISTRATION VIKUNJA_FILES_PATH VIKUNJA_LOG_LEVEL VIKUNJA_PORT VIKUNJA_PUBLIC_URL VIKUNJA_SECRET; do
  unset "$variable"
done

compose=(docker compose --project-directory "$project_dir" --env-file "$project_dir/.env" -f "$project_dir/compose/docker-compose.yml")

for service in vikunja-db vikunja; do
  container_id=$("${compose[@]}" ps -q "$service")
  [[ -n "$container_id" ]] || { printf 'Service is not created: %s\n' "$service" >&2; exit 1; }
  [[ $(docker inspect -f '{{.State.Health.Status}}' "$container_id") == healthy ]] || { printf 'Service is not healthy: %s\n' "$service" >&2; exit 1; }
done

curl --fail --silent --show-error --max-time 10 "$url/api/v1/info" >/dev/null
curl --fail --silent --show-error --max-time 10 "$url/" >/dev/null
printf '%s\n' 'Vikunja and PostgreSQL are healthy, and the API and web app returned HTTP success.'
