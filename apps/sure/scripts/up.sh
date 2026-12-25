#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: up.sh --project-dir /absolute/path [--dry-run] [service ...]

Creates or recreates the Sure containers from the project's .env.
A variable exported in the calling shell wins over --env-file in Docker
Compose, so this script first unsets every variable the Compose file reads.
Always start the stack through it, not with a bare `docker compose up`.

--dry-run   resolve the Compose file and print the command; start nothing
            and do not contact the Docker daemon.
service     optional service names (for example: sure-web sure-worker).
USAGE
}

project_dir=""
dry_run=0
services=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --project-dir) project_dir=${2:?missing value}; shift 2 ;;
    --dry-run) dry_run=1; shift ;;
    --help|-h) usage; exit 0 ;;
    -*) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
    *) services+=("$1"); shift ;;
  esac
done
[[ "$project_dir" = /* && -f "$project_dir/.env" && -f "$project_dir/compose/docker-compose.yml" ]] || { usage >&2; exit 2; }

for service in "${services[@]}"; do
  case "$service" in sure-db|sure-redis|sure-web|sure-worker) ;; *) printf 'Unknown service: %s\n' "$service" >&2; exit 2 ;; esac
done

for variable in TZ SURE_PUBLIC_URL SURE_APP_DOMAIN SURE_ALLOWED_HOSTS SURE_PORT SURE_DB_NAME SURE_DB_USER SURE_DB_PASSWORD SURE_SECRET_KEY_BASE SURE_ENCRYPTION_PRIMARY_KEY SURE_ENCRYPTION_DETERMINISTIC_KEY SURE_ENCRYPTION_KEY_DERIVATION_SALT SURE_DB_PATH SURE_REDIS_PATH SURE_STORAGE_PATH SURE_ONBOARDING_STATE SURE_AUTO_SYNC_ENABLED SURE_AUTO_SYNC_TIME PLAID_CLIENT_ID PLAID_SECRET PLAID_ENV; do
  unset "$variable"
done

compose=(docker compose --project-directory "$project_dir" --env-file "$project_dir/.env" -f "$project_dir/compose/docker-compose.yml")

"${compose[@]}" config --quiet
if [[ "$dry_run" == 1 ]]; then
  printf 'Compose file resolves. Would run: %s up -d %s\n' "${compose[*]}" "${services[*]}"
  exit 0
fi
"${compose[@]}" up -d "${services[@]}"
