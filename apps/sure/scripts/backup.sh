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

for variable in TZ SURE_PUBLIC_URL SURE_APP_DOMAIN SURE_ALLOWED_HOSTS SURE_PORT SURE_DB_NAME SURE_DB_USER SURE_DB_PASSWORD SURE_SECRET_KEY_BASE SURE_ENCRYPTION_PRIMARY_KEY SURE_ENCRYPTION_DETERMINISTIC_KEY SURE_ENCRYPTION_KEY_DERIVATION_SALT SURE_DB_PATH SURE_REDIS_PATH SURE_STORAGE_PATH SURE_ONBOARDING_STATE SURE_AUTO_SYNC_ENABLED SURE_AUTO_SYNC_TIME PLAID_CLIENT_ID PLAID_SECRET PLAID_ENV; do
  unset "$variable"
done

env_value() { awk -F= -v key="$1" '$1 == key {sub(/^[^=]*=/, ""); print; exit}' "$project_dir/.env"; }
db_user=$(env_value SURE_DB_USER); db_name=$(env_value SURE_DB_NAME); storage_path=$(env_value SURE_STORAGE_PATH)
[[ -n "$db_user" && -n "$db_name" && -d "$storage_path" ]] || { printf '%s\n' 'Required database or storage setting is unavailable.' >&2; exit 1; }

# The dump holds financial data, and its bank tokens are encrypted with keys
# that live only in .env. The .env file is deliberately not copied here; keep
# its protected copy elsewhere, or a restore cannot read the linked accounts.
# Redis holds only the job queue and is not backed up.
umask 077
mkdir -p "$backup_root"
[[ -w "$backup_root" ]] || { printf 'Backup root is not writable by %s: %s\n' "$(id -un)" "$backup_root" >&2; exit 1; }
[[ -r "$storage_path" && -x "$storage_path" ]] || { printf 'Storage path is not readable by %s: %s\n' "$(id -un)" "$storage_path" >&2; exit 1; }
destination="$backup_root/$(date +%Y%m%d-%H%M%S)"
[[ ! -e "$destination" ]] || { printf 'Backup already exists: %s\n' "$destination" >&2; exit 1; }
mkdir "$destination"
cleanup() { rm -rf -- "${destination:?}"; }
trap cleanup ERR
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM
compose=(docker compose --project-directory "$project_dir" --env-file "$project_dir/.env" -f "$project_dir/compose/docker-compose.yml")
"${compose[@]}" exec -T sure-db pg_dump -U "$db_user" -d "$db_name" -Fc >"$destination/database.dump"
tar -C "$storage_path" -czf "$destination/storage.tar.gz" .
mkdir "$destination/config"
cp "$project_dir/compose/docker-compose.yml" "$project_dir/VERSIONS.md" "$destination/config/"
printf 'created_at=%s\nenvironment_file=NOT_INCLUDED_restore_from_protected_copy\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$destination/manifest.txt"
(cd "$destination" && sha256sum database.dump storage.tar.gz config/docker-compose.yml config/VERSIONS.md manifest.txt >SHA256SUMS)
test -s "$destination/database.dump"
# Read the dump's table of contents with the same PostgreSQL version that wrote
# it. A truncated or damaged dump fails here. This is not a restore test.
"${compose[@]}" exec -T sure-db pg_restore --list <"$destination/database.dump" >/dev/null
tar -tzf "$destination/storage.tar.gz" >/dev/null
(cd "$destination" && sha256sum -c SHA256SUMS >/dev/null)
trap - ERR INT TERM

find "$backup_root" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended -regex '.*/[0-9]{8}-[0-9]{6}' -printf '%f\n' | sort -r | tail -n +"$((keep + 1))" | while read -r old; do
  rm -rf -- "${backup_root:?}/$old"
done
printf 'Backup created; checksums and the dump listing verified (not restore-tested): %s\n' "$destination"
