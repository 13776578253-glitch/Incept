#!/bin/sh
set -eu
deploy_root=${INCEPT_DEPLOY_ROOT:-/srv/incept}
env_file="$deploy_root/.env.production"
pricing_root=$(awk -F= '/^INCEPT_BILLING_PRICING_ROOT=/{sub(/\r$/, "", $2); print $2}' "$env_file")
if test -z "$pricing_root"; then exit 0; fi

# Share the quiescence lock with the production backup. Compose run gives the job its own cgroup.
exec 9>"$deploy_root/backup.lock"
if ! flock -n 9; then exit 0; fi
sh deployment/compose.sh --env-file "$env_file" run --rm --no-deps -T --entrypoint node app \
  packages/dashboard/dist/sync-maintenance.mjs pricing-run
