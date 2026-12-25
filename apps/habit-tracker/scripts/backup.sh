#!/usr/bin/env bash
set -euo pipefail
umask 077

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=common.sh
source "$script_dir/common.sh"

usage() {
  printf '%s\n' 'Usage: backup.sh --project-dir /absolute/path --env-file /absolute/path --output-dir /absolute/path'
}

project_dir=""
env_file=""
output_dir=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --project-dir) project_dir=${2:?missing value}; shift 2 ;;
    --env-file) env_file=${2:?missing value}; shift 2 ;;
    --output-dir) output_dir=${2:?missing value}; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
require_project "$project_dir" "$env_file"
[[ "$output_dir" = /* ]] || { usage >&2; exit 2; }
mkdir -p "$output_dir"
unset_compose_environment
compose=(docker compose --project-directory "$project_dir" --env-file "$env_file" -f "$project_dir/compose.yaml")
owner=$(env_value "$env_file" SOL_HABITS_DB_OWNER_USER)
owner=${owner:-sol_habits_owner}
password=$(env_value "$env_file" SOL_HABITS_DB_OWNER_PASSWORD)
database=$(env_value "$env_file" SOL_HABITS_DB_NAME)
database=${database:-sol_habits}
stamp=$(date -u +%Y%m%dT%H%M%SZ)
target="$output_dir/sol-habits-$stamp.dump"
temporary="$target.partial"
trap 'rm -f -- "$temporary"' EXIT

"${compose[@]}" exec -T -e PGPASSWORD="$password" habit-db \
  pg_dump --username "$owner" --dbname "$database" --format=custom \
    --no-owner --no-privileges >"$temporary"
"${compose[@]}" exec -T habit-db pg_restore --list <"$temporary" >/dev/null
mv -- "$temporary" "$target"
shasum -a 256 "$target" >"$target.sha256"
trap - EXIT
printf '%s\n' "$target"
