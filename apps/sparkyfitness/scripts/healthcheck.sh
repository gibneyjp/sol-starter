#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf '%s\n' 'Usage: healthcheck.sh --project-dir /absolute/path [--url http://127.0.0.1:3004/]'
}

project_dir=""
url=http://127.0.0.1:3004/
while [[ $# -gt 0 ]]; do
  case "$1" in
    --project-dir) project_dir=${2:?missing value}; shift 2 ;;
    --url) url=${2:?missing value}; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
[[ "$project_dir" = /* && -f "$project_dir/.env" ]] || { usage >&2; exit 2; }

for variable in BETTER_AUTH_SECRET DB_PATH GUID NGINX_LISTEN_PORT NGINX_RATE_LIMIT PUID SERVER_BACKUP_PATH SERVER_UPLOADS_PATH SPARKY_FITNESS_ADMIN_EMAIL SPARKY_FITNESS_API_ENCRYPTION_KEY SPARKY_FITNESS_APP_DB_PASSWORD SPARKY_FITNESS_APP_DB_USER SPARKY_FITNESS_DB_NAME SPARKY_FITNESS_DB_PASSWORD SPARKY_FITNESS_DB_USER SPARKY_FITNESS_DISABLE_SIGNUP SPARKY_FITNESS_FRONTEND_PORT SPARKY_FITNESS_FRONTEND_URL SPARKY_FITNESS_LOG_LEVEL TZ; do
  unset "$variable"
done

compose=(docker compose --project-directory "$project_dir" --env-file "$project_dir/.env" -f "$project_dir/compose/docker-compose.yml")

for service in sparkyfitness-db sparkyfitness-server sparkyfitness-frontend; do
  container_id=$("${compose[@]}" ps -q "$service")
  [[ -n "$container_id" ]] || { printf 'Service is not created: %s\n' "$service" >&2; exit 1; }
  [[ $(docker inspect -f '{{.State.Running}}' "$container_id") == true ]] || { printf 'Service is not running: %s\n' "$service" >&2; exit 1; }
done

db_id=$("${compose[@]}" ps -q sparkyfitness-db)
[[ $(docker inspect -f '{{.State.Health.Status}}' "$db_id") == healthy ]] || { printf '%s\n' 'PostgreSQL is not healthy' >&2; exit 1; }
curl --fail --silent --show-error --max-time 10 "$url" >/dev/null
printf '%s\n' 'SparkyFitness containers are running, PostgreSQL is healthy, and the frontend returned HTTP success.'
