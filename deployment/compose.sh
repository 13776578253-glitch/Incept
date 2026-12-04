#!/bin/sh
# All production operations use the same Caddy Compose definition and project name.
set -eu
repo=$(CDPATH='' cd -- "$(dirname "$0")/.." && pwd)
env_file=${INCEPT_ENV_FILE:-/srv/incept/.env.production}
project=${INCEPT_COMPOSE_PROJECT:-incept}
while test "$#" -gt 0; do
  case "$1" in
    --env-file) env_file=$2; shift 2 ;;
    --project) project=$2; shift 2 ;;
    *) break ;;
  esac
done
case "$env_file" in /*) ;; *) echo 'Use an absolute env file path.' >&2; exit 2 ;; esac
test -f "$env_file"
override=$(awk -F= '/^INCEPT_COMPOSE_OVERRIDE=/{sub(/\r$/, "", $2); print $2}' "$env_file")
if test -n "$override"; then
  case "$override" in /*) ;; *) echo 'Use an absolute override path.' >&2; exit 2 ;; esac
  test -f "$override"
  set -- -f "$override" "$@"
fi
remote=$(awk -F= '/^INCEPT_SYNC_REMOTE_ENABLED=/{sub(/\r$/, "", $2); print $2}' "$env_file")
if test "$remote" = 1; then set -- --profile sync "$@"; fi
exec docker compose --project-name "$project" --env-file "$env_file" -f "$repo/deployment/compose.production.yml" "$@"
