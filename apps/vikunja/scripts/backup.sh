#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf '%s\n' 'Usage: backup.sh --project-dir /absolute/path --backup-root /absolute/path [--keep 14]'
}

project_dir=""; backup_root=""; keep=14
while [[ $# -gt 0 ]]; do
  case "$1" in
    --project-dir) project_dir=${2:?missing value}; shift 2 ;;
    --backup-root) backup_root=${2:?missing value}; shift 2 ;;
    --keep) keep=${2:?missing value}; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
[[ "$project_dir" = /* && "$backup_root" = /* ]] || { usage >&2; exit 2; }
[[ "$keep" =~ ^[1-9][0-9]*$ ]] || { printf '%s\n' '--keep must be a positive integer' >&2; exit 2; }
[[ -f "$project_dir/.env" && -f "$project_dir/compose/docker-compose.yml" ]] || { printf '%s\n' 'Missing project .env or Compose file' >&2; exit 1; }

for variable in TZ VIKUNJA_DB_NAME VIKUNJA_DB_PASSWORD VIKUNJA_DB_PATH VIKUNJA_DB_USER VIKUNJA_ENABLE_REGISTRATION VIKUNJA_FILES_PATH VIKUNJA_LOG_LEVEL VIKUNJA_PORT VIKUNJA_PUBLIC_URL VIKUNJA_SECRET; do
  unset "$variable"
done

env_value() { awk -F= -v key="$1" '$1 == key {sub(/^[^=]*=/, ""); print; exit}' "$project_dir/.env"; }
db_user=$(env_value VIKUNJA_DB_USER); db_name=$(env_value VIKUNJA_DB_NAME); files_path=$(env_value VIKUNJA_FILES_PATH)
[[ -n "$db_user" && -n "$db_name" && -d "$files_path" ]] || { printf '%s\n' 'Required database or files setting is unavailable.' >&2; exit 1; }

umask 077
mkdir -p "$backup_root"
destination="$backup_root/$(date +%Y%m%d-%H%M%S)"
[[ ! -e "$destination" ]] || { printf 'Backup already exists: %s\n' "$destination" >&2; exit 1; }
mkdir "$destination"
trap 'rm -rf "$destination"' ERR
compose=(docker compose --project-directory "$project_dir" --env-file "$project_dir/.env" -f "$project_dir/compose/docker-compose.yml")
"${compose[@]}" exec -T vikunja-db pg_dump -U "$db_user" -d "$db_name" -Fc >"$destination/database.dump"
tar -C "$files_path" -czf "$destination/files.tar.gz" .
mkdir "$destination/config"
cp "$project_dir/compose/docker-compose.yml" "$project_dir/VERSIONS.md" "$destination/config/"
printf 'created_at=%s\nenvironment_file=NOT_INCLUDED_restore_from_protected_copy\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$destination/manifest.txt"
(cd "$destination" && sha256sum database.dump files.tar.gz config/docker-compose.yml config/VERSIONS.md manifest.txt >SHA256SUMS)
test -s "$destination/database.dump"
tar -tzf "$destination/files.tar.gz" >/dev/null
(cd "$destination" && sha256sum -c SHA256SUMS >/dev/null)
trap - ERR

find "$backup_root" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended -regex '.*/[0-9]{8}-[0-9]{6}' -printf '%f\n' | sort -r | tail -n +"$((keep + 1))" | while read -r old; do
  rm -rf -- "${backup_root:?}/$old"
done
printf 'Verified backup created: %s\n' "$destination"
