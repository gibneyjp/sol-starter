#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: generate-env.sh --output /absolute/path/.env --url https://server.tailnet.ts.net:3007/

Creates one new, mode-0600 Sure environment file with sign-up open for the
first account and the Plaid keys left empty. It refuses to replace a
file: a new secret key or new encryption keys make the bank tokens already in
the database unreadable, and a new database password breaks the existing
database.
USAGE
}

output=""
url=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --output) output=${2:?missing value}; shift 2 ;;
    --url) url=${2:?missing value}; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

[[ -n "$output" && -n "$url" ]] || { usage >&2; exit 2; }
[[ "$output" = /* ]] || { printf '%s\n' '--output must be an absolute path' >&2; exit 2; }
[[ "$url" =~ ^https://([A-Za-z0-9.-]+\.ts\.net)(:([0-9]+))?/?$ ]] || { printf '%s\n' '--url must be tailnet HTTPS through a *.ts.net MagicDNS name' >&2; exit 2; }
domain=${BASH_REMATCH[1]}
port=${BASH_REMATCH[3]:-3007}
[[ ! -e "$output" ]] || { printf 'Refusing to overwrite %s\n' "$output" >&2; exit 1; }
command -v openssl >/dev/null || { printf '%s\n' 'openssl is required' >&2; exit 1; }

parent=$(dirname "$output")
[[ -d "$parent" ]] || { printf 'Missing parent directory: %s\n' "$parent" >&2; exit 1; }
umask 077
temporary=$(mktemp "${parent}/.env.tmp.XXXXXX")
trap 'rm -f "$temporary"' EXIT

db_password=$(openssl rand -hex 32)
secret_key_base=$(openssl rand -hex 64)
primary_key=$(openssl rand -hex 32)
deterministic_key=$(openssl rand -hex 32)
derivation_salt=$(openssl rand -hex 32)

cat >"$temporary" <<ENV
# Generated $(date -u +%Y-%m-%dT%H:%M:%SZ). Keep mode 0600.
TZ=UTC
SURE_PUBLIC_URL=${url%/}/
SURE_APP_DOMAIN=${domain}
SURE_ALLOWED_HOSTS=${domain}
SURE_PORT=${port}
SURE_DB_NAME=sure_production
SURE_DB_USER=sure
SURE_DB_PASSWORD=${db_password}
SURE_SECRET_KEY_BASE=${secret_key_base}
SURE_ENCRYPTION_PRIMARY_KEY=${primary_key}
SURE_ENCRYPTION_DETERMINISTIC_KEY=${deterministic_key}
SURE_ENCRYPTION_KEY_DERIVATION_SALT=${derivation_salt}
SURE_DB_PATH=/srv/sol/sure/postgresql
SURE_REDIS_PATH=/srv/sol/sure/redis
SURE_STORAGE_PATH=/srv/sol/sure/storage
SURE_ONBOARDING_STATE=open
SURE_AUTO_SYNC_ENABLED=1
SURE_AUTO_SYNC_TIME=05:15
PLAID_CLIENT_ID=
PLAID_SECRET=
PLAID_ENV=sandbox
ENV

chmod 600 "$temporary"
mv "$temporary" "$output"
trap - EXIT
printf 'Created protected environment file: %s\n' "$output"
printf '%s\n' 'Secrets were generated but are intentionally not displayed.'
printf '%s\n' 'Keep a protected copy of this file off the server: without its keys the database cannot be read.'
printf '%s\n' 'Sign-up is open. Close it after your account exists.'
