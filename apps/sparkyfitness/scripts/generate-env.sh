#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: generate-env.sh --output /absolute/path/.env --url https://fitness.tailnet.ts.net [--admin-email address]

Creates one new, mode-0600 SparkyFitness environment file. It refuses to
replace a file because changing any generated secret invalidates sessions and
can make encrypted data unreadable.
EOF
}

output=""
url=""
admin_email=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --output) output=${2:?missing value}; shift 2 ;;
    --url) url=${2:?missing value}; shift 2 ;;
    --admin-email) admin_email=${2:?missing value}; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

[[ "$output" = /* ]] || { printf '%s\n' '--output must be an absolute path' >&2; exit 2; }
if [[ ! "$url" =~ ^https://[^/]+(/.*)?$ && ! "$url" =~ ^http://[A-Za-z0-9.-]+\.ts\.net(:[0-9]+)?(/.*)?$ ]]; then
  printf '%s\n' '--url must use HTTPS, or tailnet-only HTTP through a *.ts.net MagicDNS name' >&2
  exit 2
fi
[[ -n "$output" && -n "$url" ]] || { usage >&2; exit 2; }
[[ ! -e "$output" ]] || { printf 'Refusing to overwrite %s\n' "$output" >&2; exit 1; }
command -v openssl >/dev/null || { printf '%s\n' 'openssl is required' >&2; exit 1; }

parent=$(dirname "$output")
[[ -d "$parent" ]] || { printf 'Missing parent directory: %s\n' "$parent" >&2; exit 1; }
umask 077
temporary=$(mktemp "${parent}/.env.tmp.XXXXXX")
trap 'rm -f "$temporary"' EXIT

db_password=$(openssl rand -base64 36 | tr -d '\n')
app_db_password=$(openssl rand -base64 36 | tr -d '\n')
api_key=$(openssl rand -hex 32)
auth_secret=$(openssl rand -base64 32 | tr -d '\n')
uid=$(id -u)
gid=$(id -g)

cat >"$temporary" <<EOF
# Generated $(date -u +%Y-%m-%dT%H:%M:%SZ). Keep mode 0600.
PUID=${uid}
GUID=${gid}
TZ=UTC
SPARKY_FITNESS_FRONTEND_URL=${url}
SPARKY_FITNESS_FRONTEND_PORT=3004
SPARKY_FITNESS_DB_NAME=sparkyfitness_db
SPARKY_FITNESS_DB_USER=sparky
SPARKY_FITNESS_DB_PASSWORD=${db_password}
SPARKY_FITNESS_APP_DB_USER=sparky_app
SPARKY_FITNESS_APP_DB_PASSWORD=${app_db_password}
SPARKY_FITNESS_API_ENCRYPTION_KEY=${api_key}
BETTER_AUTH_SECRET=${auth_secret}
DB_PATH=/srv/sol/sparkyfitness/postgresql
SERVER_UPLOADS_PATH=/srv/sol/sparkyfitness/uploads
SERVER_BACKUP_PATH=/srv/sol/sparkyfitness/app-backups
SPARKY_FITNESS_DISABLE_SIGNUP=false
SPARKY_FITNESS_ADMIN_EMAIL=${admin_email}
SPARKY_FITNESS_LOG_LEVEL=ERROR
NGINX_RATE_LIMIT=5r/s
EOF

chmod 600 "$temporary"
mv "$temporary" "$output"
trap - EXIT
printf 'Created protected environment file: %s\n' "$output"
printf '%s\n' 'Secrets were generated but are intentionally not displayed.'
