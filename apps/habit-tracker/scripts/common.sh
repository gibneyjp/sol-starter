#!/usr/bin/env bash
set -euo pipefail

unset_compose_environment() {
  local variable
  for variable in \
    SOL_HABITS_API_TOKEN SOL_HABITS_WORKER_API_TOKEN SOL_HABITS_APP_DB_USER SOL_HABITS_AUTH_FAILURES_PER_MINUTE \
    SOL_HABITS_DB_HOST \
    SOL_HABITS_DB_NAME SOL_HABITS_DB_OWNER_PASSWORD SOL_HABITS_DB_OWNER_USER \
    SOL_HABITS_DB_PASSWORD SOL_HABITS_DB_PATH SOL_HABITS_DB_PORT \
    SOL_HABITS_DB_USER SOL_HABITS_ENVIRONMENT SOL_HABITS_IMAGE_TAG \
    SOL_HABITS_MUTATIONS_PER_MINUTE SOL_HABITS_OWNER_ID SOL_HABITS_PORT \
    SOL_HABITS_WORKER_LEASE_SECONDS SOL_HABITS_WORKER_MAX_ATTEMPTS \
    SOL_HABITS_VOICE_AUTO_APPLY SOL_HABITS_VOICE_AUTO_APPLY_MIN_CONFIDENCE \
    SOL_HABITS_SPARKY_URL SOL_HABITS_SPARKY_API_KEY SOL_HABITS_SEARXNG_URL \
    SOL_HABITS_SCHEDULER_HORIZON_DAYS \
    SOL_HABITS_SCHEDULER_INTERVAL_SECONDS SOL_HABITS_TIMEZONE; do
    unset "$variable"
  done
}

env_value() {
  local env_file=${1:?env file required}
  local key=${2:?key required}
  awk -F= -v key="$key" '$1 == key {sub(/^[^=]*=/, ""); print; exit}' "$env_file"
}

require_project() {
  local project_dir=${1:?project directory required}
  local env_file=${2:?environment file required}
  [[ "$project_dir" = /* && -f "$project_dir/compose.yaml" ]] || {
    printf '%s\n' 'Project directory must be absolute and contain compose.yaml.' >&2
    return 1
  }
  [[ "$env_file" = /* && -f "$env_file" ]] || {
    printf '%s\n' 'Environment file must be an existing absolute path.' >&2
    return 1
  }
}
