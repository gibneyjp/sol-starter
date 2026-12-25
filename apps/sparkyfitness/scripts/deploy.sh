#!/usr/bin/env bash
set -euo pipefail

usage() { printf '%s\n' 'Usage: deploy.sh --project-dir /absolute/path --initial'; }

project_dir=""
initial=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --project-dir) project_dir=${2:?missing value}; shift 2 ;;
    --initial) initial=true; shift ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
[[ "$project_dir" = /* && "$initial" == true ]] || { usage >&2; exit 2; }
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)

# The project .env is authoritative. Docker Compose otherwise gives exported
# shell variables higher precedence, which can silently recreate containers
# with a stale public URL or credential.
for variable in BETTER_AUTH_SECRET DB_PATH GUID NGINX_LISTEN_PORT NGINX_RATE_LIMIT PUID SERVER_BACKUP_PATH SERVER_UPLOADS_PATH SPARKY_FITNESS_ADMIN_EMAIL SPARKY_FITNESS_API_ENCRYPTION_KEY SPARKY_FITNESS_APP_DB_PASSWORD SPARKY_FITNESS_APP_DB_USER SPARKY_FITNESS_DB_NAME SPARKY_FITNESS_DB_PASSWORD SPARKY_FITNESS_DB_USER SPARKY_FITNESS_DISABLE_SIGNUP SPARKY_FITNESS_FRONTEND_PORT SPARKY_FITNESS_FRONTEND_URL SPARKY_FITNESS_LOG_LEVEL TZ; do
  unset "$variable"
done

compose=(docker compose --project-directory "$project_dir" --env-file "$project_dir/.env" -f "$project_dir/compose/docker-compose.yml")
[[ -z $("${compose[@]}" ps -aq 2>/dev/null || true) ]] || {
  printf '%s\n' 'Existing installation found. Back it up first; this first-install command will not update it.' >&2
  exit 1
}
"$script_dir/preflight.sh" --project-dir "$project_dir"
"${compose[@]}" pull
"${compose[@]}" up -d
for attempt in {1..18}; do
  "$script_dir/healthcheck.sh" --project-dir "$project_dir" && exit 0
  sleep 10
done
printf '%s\n' 'Installation did not become healthy; inspect only this project with docker compose logs.' >&2
"${compose[@]}" logs --tail 100 >&2
exit 1
