#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf '%s\n' 'Usage: backup.sh --project-dir /absolute/path --backup-root /mounted/path/sparkyfitness --mountpoint /mounted/path [--daily 14] [--weekly 4]'
}

project_dir=""; backup_root=""; mountpoint=""; daily=14; weekly=4
while [[ $# -gt 0 ]]; do
  case "$1" in
    --project-dir) project_dir=${2:?missing value}; shift 2 ;;
    --backup-root) backup_root=${2:?missing value}; shift 2 ;;
    --mountpoint) mountpoint=${2:?missing value}; shift 2 ;;
    --daily) daily=${2:?missing value}; shift 2 ;;
    --weekly) weekly=${2:?missing value}; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
[[ "$project_dir" = /* && "$backup_root" = /* && "$mountpoint" = /* ]] || { usage >&2; exit 2; }
[[ "$daily" =~ ^[0-9]+$ && "$weekly" =~ ^[0-9]+$ ]] || { printf '%s\n' 'Retention values must be integers' >&2; exit 2; }
[[ -f "$project_dir/.env" && -f "$project_dir/compose/docker-compose.yml" ]] || { printf '%s\n' 'Missing project .env or Compose file' >&2; exit 1; }

for variable in BETTER_AUTH_SECRET DB_PATH GUID NGINX_LISTEN_PORT NGINX_RATE_LIMIT PUID SERVER_BACKUP_PATH SERVER_UPLOADS_PATH SPARKY_FITNESS_ADMIN_EMAIL SPARKY_FITNESS_API_ENCRYPTION_KEY SPARKY_FITNESS_APP_DB_PASSWORD SPARKY_FITNESS_APP_DB_USER SPARKY_FITNESS_DB_NAME SPARKY_FITNESS_DB_PASSWORD SPARKY_FITNESS_DB_USER SPARKY_FITNESS_DISABLE_SIGNUP SPARKY_FITNESS_FRONTEND_PORT SPARKY_FITNESS_FRONTEND_URL SPARKY_FITNESS_LOG_LEVEL TZ; do
  unset "$variable"
done

[[ -d "$mountpoint" && $(findmnt -n -o TARGET -T "$mountpoint") == "$mountpoint" ]] || { printf '%s\n' 'Specified backup mount is not mounted; refusing root-disk fallback.' >&2; exit 1; }
mkdir -p "$backup_root"
[[ $(findmnt -n -o TARGET -T "$backup_root") == "$mountpoint" ]] || { printf '%s\n' 'Backup root is not on the specified mount.' >&2; exit 1; }

env_value() { awk -F= -v key="$1" '$1 == key {sub(/^[^=]*=/, ""); print; exit}' "$project_dir/.env"; }
db_user=$(env_value SPARKY_FITNESS_DB_USER); db_name=$(env_value SPARKY_FITNESS_DB_NAME); uploads_path=$(env_value SERVER_UPLOADS_PATH)
[[ -n "$db_user" && -n "$db_name" && -d "$uploads_path" ]] || { printf '%s\n' 'Required database or upload setting is unavailable.' >&2; exit 1; }

umask 077
stamp=$(date +%F); destination="$backup_root/$stamp"
[[ ! -e "$destination" ]] || { printf 'Backup already exists: %s\n' "$destination" >&2; exit 1; }
mkdir "$destination"
trap 'rm -rf "$destination"' ERR
compose=(docker compose --project-directory "$project_dir" --env-file "$project_dir/.env" -f "$project_dir/compose/docker-compose.yml")
"${compose[@]}" exec -T sparkyfitness-db pg_dump -U "$db_user" -d "$db_name" -Fc >"$destination/database.dump"
"${compose[@]}" exec -T sparkyfitness-db pg_dumpall -U "$db_user" --globals-only >"$destination/roles.sql"
tar -C "$uploads_path" -czf "$destination/uploads.tar.gz" .
mkdir "$destination/config"
cp "$project_dir/compose/docker-compose.yml" "$project_dir/VERSIONS.md" "$destination/config/"
docker image inspect $("${compose[@]}" config --images) --format '{{index .RepoDigests 0}}' >"$destination/images.txt"
printf 'created_at=%s\nenvironment_file=NOT_INCLUDED_restore_from_protected_copy\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$destination/manifest.txt"
(cd "$destination" && sha256sum database.dump roles.sql uploads.tar.gz config/docker-compose.yml config/VERSIONS.md images.txt manifest.txt >SHA256SUMS)
test -s "$destination/database.dump"
tar -tzf "$destination/uploads.tar.gz" >/dev/null
sha256sum -c "$destination/SHA256SUMS" >/dev/null
trap - ERR

mapfile -t snapshots < <(find "$backup_root" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | awk '/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/' | sort -r)
declare -A keep weeks
for date_dir in "${snapshots[@]}"; do
  if (( ${#keep[@]} < daily )); then keep["$date_dir"]=1; continue; fi
  week_key=$(date -d "$date_dir" +%G-W%V)
  if [[ -z ${weeks[$week_key]+x} && ${#weeks[@]} -lt weekly ]]; then weeks["$week_key"]=1; keep["$date_dir"]=1; fi
done
for date_dir in "${snapshots[@]}"; do
  [[ -n ${keep[$date_dir]+x} ]] || rm -rf -- "$backup_root/$date_dir"
done
printf 'Verified backup created: %s\n' "$destination"
