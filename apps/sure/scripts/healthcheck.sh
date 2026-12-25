#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf '%s\n' 'Usage: healthcheck.sh --project-dir /absolute/path [--url http://127.0.0.1:3007]'
}

project_dir=""
url=http://127.0.0.1:3007
while [[ $# -gt 0 ]]; do
  case "$1" in
    --project-dir) project_dir=${2:?missing value}; shift 2 ;;
    --url) url=${2:?missing value}; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
[[ "$project_dir" = /* && -f "$project_dir/.env" ]] || { usage >&2; exit 2; }

for variable in TZ SURE_PUBLIC_URL SURE_APP_DOMAIN SURE_ALLOWED_HOSTS SURE_PORT SURE_DB_NAME SURE_DB_USER SURE_DB_PASSWORD SURE_SECRET_KEY_BASE SURE_ENCRYPTION_PRIMARY_KEY SURE_ENCRYPTION_DETERMINISTIC_KEY SURE_ENCRYPTION_KEY_DERIVATION_SALT SURE_DB_PATH SURE_REDIS_PATH SURE_STORAGE_PATH SURE_ONBOARDING_STATE SURE_AUTO_SYNC_ENABLED SURE_AUTO_SYNC_TIME PLAID_CLIENT_ID PLAID_SECRET PLAID_ENV; do
  unset "$variable"
done

compose=(docker compose --project-directory "$project_dir" --env-file "$project_dir/.env" -f "$project_dir/compose/docker-compose.yml")

for service in sure-db sure-redis sure-web sure-worker; do
  container_id=$("${compose[@]}" ps -q "$service")
  [[ -n "$container_id" ]] || { printf 'Service is not created: %s\n' "$service" >&2; exit 1; }
  [[ $(docker inspect -f '{{.State.Health.Status}}' "$container_id") == healthy ]] || { printf 'Service is not healthy: %s\n' "$service" >&2; exit 1; }
done

# /up is exempt from Sure's Host check, so it answers on the loopback address.
# Other paths answer only to the names in SURE_ALLOWED_HOSTS.
curl --fail --silent --show-error --max-time 10 "$url/up" >/dev/null
printf '%s\n' 'Sure, its worker, PostgreSQL and Redis are healthy, and /up returned HTTP success.'
