#!/bin/sh
# Prune expired Incept Docker release images and release directories while protecting active and rollback targets.
set -eu
deploy_root=${INCEPT_DEPLOY_ROOT:-/srv/incept}
case "$deploy_root" in /*) ;; *) exit 1 ;; esac
test "$deploy_root" != /
cd "$deploy_root/current"
exec 9>"$deploy_root/release.lock"
flock -n 9
node scripts/ops/production-release-prune.mjs \
  --env-file "$deploy_root/.env.production" \
  --releases-dir "$deploy_root/releases" \
  --current-link "$deploy_root/current" \
  --keep-images 2 \
  --keep-releases 2 \
  "$@"
