#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=common.sh
source "$script_dir/common.sh"

usage() {
  printf '%s\n' 'Usage: verify-backup.sh --project-dir /absolute/path --env-file /absolute/path --backup /absolute/file.dump'
}

project_dir=""
env_file=""
backup=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --project-dir) project_dir=${2:?missing value}; shift 2 ;;
    --env-file) env_file=${2:?missing value}; shift 2 ;;
    --backup) backup=${2:?missing value}; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
require_project "$project_dir" "$env_file"
[[ "$backup" = /* && -f "$backup" ]] || { usage >&2; exit 2; }
unset_compose_environment
compose=(docker compose --project-directory "$project_dir" --env-file "$env_file" -f "$project_dir/compose.yaml")
owner=$(env_value "$env_file" SOL_HABITS_DB_OWNER_USER)
owner=${owner:-sol_habits_owner}
password=$(env_value "$env_file" SOL_HABITS_DB_OWNER_PASSWORD)
database=$(env_value "$env_file" SOL_HABITS_DB_NAME)
database=${database:-sol_habits}
verify_database="${database}_restore_verify"

cleanup() {
  "${compose[@]}" exec -T -e PGPASSWORD="$password" habit-db \
    dropdb --if-exists --force --username "$owner" "$verify_database" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup
"${compose[@]}" exec -T -e PGPASSWORD="$password" habit-db \
  createdb --username "$owner" "$verify_database"
"${compose[@]}" exec -T -e PGPASSWORD="$password" habit-db \
  pg_restore --exit-on-error --no-owner --no-privileges --username "$owner" \
    --dbname "$verify_database" <"$backup"
revision=$("${compose[@]}" exec -T -e PGPASSWORD="$password" habit-db \
  psql --username "$owner" --dbname "$verify_database" --tuples-only --no-align \
    --command 'SELECT version_num FROM alembic_version')
source_revision=$("${compose[@]}" exec -T -e PGPASSWORD="$password" habit-db \
  psql --username "$owner" --dbname "$database" --tuples-only --no-align \
    --command 'SELECT version_num FROM alembic_version')
habit_count=$("${compose[@]}" exec -T -e PGPASSWORD="$password" habit-db \
  psql --username "$owner" --dbname "$verify_database" --tuples-only --no-align \
    --command 'SELECT count(*) FROM habits')
[[ "$revision" == "$source_revision" ]] || {
  printf 'Restored revision %s does not match source revision %s.\n' "$revision" "$source_revision" >&2
  exit 1
}

# Read-only row counts: the restored copy against the live database. Writes made after the
# backup can make the live count higher (or lower, after a delete), so a difference is reported;
# an empty restored table where the live one has rows fails the check.
count_rows() {
  local db=$1 table=$2 exists
  exists=$("${compose[@]}" exec -T -e PGPASSWORD="$password" habit-db \
    psql --username "$owner" --dbname "$db" --tuples-only --no-align \
      --command "SELECT to_regclass('public.$table') IS NOT NULL")
  if [[ "$exists" != "t" ]]; then
    printf 'missing'
    return
  fi
  "${compose[@]}" exec -T -e PGPASSWORD="$password" habit-db \
    psql --username "$owner" --dbname "$db" --tuples-only --no-align \
      --command "SELECT count(*) FROM public.$table"
}
failed=0
for table in habits gym_workouts gym_sets routines voice_inbox_entries; do
  restored=$(count_rows "$verify_database" "$table")
  live=$(count_rows "$database" "$table")
  if [[ "$restored" == "$live" ]]; then
    printf '%-22s %s rows\n' "$table" "$restored"
  elif [[ "$restored" == "missing" || ( "$restored" == "0" && "$live" != "0" && "$live" != "missing" ) ]]; then
    printf '%-22s restored %s, live %s: the backup is missing data\n' "$table" "$restored" "$live" >&2
    failed=1
  else
    printf '%-22s restored %s, live %s (writes since the backup?)\n' "$table" "$restored" "$live"
  fi
done
[[ "$failed" == 0 ]] || exit 1
printf 'Restore verification passed at revision %s with %s habits.\n' "$revision" "$habit_count"
