# Sync Agent One-device Canary Rollout (Phase 5)

> Historical Phase 5 procedure, retained for audit and reproduction of that rollout. Current general release, Caddy, backup and recovery procedures are in `docs/runbooks/en/production-deployment.md`. This record grants no new production authorization; old versions and resource figures are not current status.

This procedure used one Owner approval for the scoped sequence. Before approval, all work stayed local or isolated. Production commands below had not been executed when this manual was written. `--owner-confirm` / `I_AM_THE_OWNER` record that approval; they do not remove technical gates.

Scope: an existing Incept instance, the then-current proxy on 443 and one explicitly authorized Windows device. Preserve manual v1 Import and default reads; migrate v1 to v2, require zero-difference shadow comparison, switch reads to v2, then start one Windows Agent. Windows login tasks are not installed unless separately authorized with `-ConfirmInstall`. Nginx templates were optional non-production backups and are not started.

## 0. Seal and read-only preflight

Seal reviewed sources as an immutable release commit and checksum manifest; build only from that clean commit. Phase 5 was developed in `feature/sync-agent-phase5`, but the final release was rebuilt from main `1a44da2` with only reviewed sync/deployment/docs changes. **Operations routes and mock data were explicitly excluded.** Other navigation/style branches were left untouched.

The Dockerfile supported an optional ignored Prisma engine cache under `deployment/.prisma-engine-cache/`. Cached Debian OpenSSL 3 engines had to match locked Prisma 6.19.3 and their SHA256SUMS; otherwise official Prisma generate downloaded them. Never inject binaries from an unverified source.

Use Node 24.15–24.x and pnpm 10.30.3. Source and lockfile hashes must match the acceptance manifest. Any integration-source change requires the full build, relevant regressions and browser smoke again; the 70k benchmark was not repeated.

After approval, verify SSH host, domain, current release/image, `INCEPT_PROXY=caddy`, data directory, PostgreSQL roles and free volume space. Stop on any mismatch. Never print `.env`, expanded Compose configuration, device tokens or cookies.

```sh
cd /srv/incept/current
export INCEPT_ENV_FILE=/srv/incept/.env.production
export INCEPT_COMPOSE_PROJECT=incept
export ENV_FILE=$INCEPT_ENV_FILE
export RELEASE_IMAGE=incept:OWNER_APPROVED_RELEASE
export CANARY_UUID=OWNER_APPROVED_DEVICE_UUID
export DOMAIN=OWNER_CONFIRMED_DOMAIN
export DATA=/srv/incept/import-20261014/shared
export SECRET_DIR=/srv/incept/secrets
# Actual production DATA follows INCEPT_DATA_DIR; do not assume an example path.
export BACKUP=/srv/incept/backups/sync-$(date -u +%Y%m%dT%H%M%SZ)
umask 077
sh deployment/compose.sh ps
df -h "$DATA"
docker stats --no-stream
```

Historical v1 was `$DATA/dashboard/imports.db`; v2 was `$DATA/sync/v2.db`. Reuse the old UUID when v1 history exists. Pre-allow that UUID, then register the same UUID in the Owner device panel. Registration is not historical adoption.

## 1. Local build and image preparation

Run in the reviewed release directory:

```sh
pnpm install --frozen-lockfile
pnpm db:generate
pnpm --filter @incept/dashboard build:runtime
pnpm --filter @incept/sync-agent build
pnpm --filter @incept/sync-gateway build
pnpm typecheck
pnpm lint
pnpm test
pnpm test:ops
docker build --target runtime -t "$RELEASE_IMAGE" .
docker image inspect "$RELEASE_IMAGE" --format '{{.Id}} {{.Size}}'
```

The production image prunes development dependencies. A local acceptance image with dev dependencies and fixtures is not the release image. Transfer only the approved image digest through the controlled path; do not add registry credentials or third-party destinations.

## 2. Write freeze, consistent backup and restore drill

Stop Windows Agent, manual Import/rollback and price/mapping changes. Wait for no in-flight jobs, then stop Web and Gateway while PostgreSQL remains running. A missing initial Gateway profile is acceptable only when the service genuinely does not exist.

```sh
sh deployment/compose.sh --profile sync stop sync-gateway app
install -d -m 0700 "$BACKUP"
cp -p "$ENV_FILE" "$BACKUP/env.before"
chmod 0600 "$BACKUP/env.before"
sh deployment/compose.sh exec -T postgres pg_dump -U incept_migrator -d incept -Fc > "$BACKUP/postgres.dump"
sh deployment/compose.sh exec -T postgres pg_restore --list < "$BACKUP/postgres.dump" > /dev/null
sh deployment/compose.sh run --rm --no-deps --user 0 -v "$BACKUP:/backup" --entrypoint node app \
  scripts/production-sync-backup.mjs --source /data/dashboard/imports.db --out /backup/imports.db
# Only if v2 already exists; otherwise record it as absent in the backup manifest.
if test -f "$DATA/sync/v2.db"; then
  sh deployment/compose.sh run --rm --no-deps --user 0 -v "$BACKUP:/backup" --entrypoint node app \
    scripts/production-sync-backup.mjs --source /data/sync/v2.db --out /backup/v2.db
fi
sha256sum "$BACKUP"/postgres.dump "$BACKUP"/imports.db > "$BACKUP/checksums.txt"
```

Use the actual `INCEPT_DATABASE_NAME` when it is not `incept`. The SQLite backup uses the backup API, read-only source, quick_check and streaming hash; it rejects same-path/overwrite and never copies a live `.db` alone. Preserve the existing Owner TOTP encryption-key backup. Keep env/RPC backups administrator-only and include them in the encrypted offsite process.

Before production execution, restore the PG dump into a temporary acceptance database/container and compare SQLite quick_check, revision, receipts and counts. Never overwrite production for a drill. Freeze source v1 commit/rollback state for the same migration/comparison window.

## 3. Independent service secret and production migration

Generate only the Gateway↔Web RPC key; retain existing PG passwords and Owner key:

```sh
install -d -m 0700 -o 1000 -g 1000 "$SECRET_DIR"
docker run --rm --user 0 -v "$SECRET_DIR:/secrets" --entrypoint node "$RELEASE_IMAGE" \
  scripts/sync-secret.mjs --confirm-owner --output=/secrets/sync-rpc.key --uid=1000 --gid=1000
install -d -m 0700 -o 1000 -g 1000 "$DATA/sync"
# Point INCEPT_APP_IMAGE to the reviewed RELEASE_IMAGE using a controlled editor.
sh deployment/compose.sh run --rm migrate
sh deployment/compose.sh exec -T postgres psql -U incept_migrator -d incept -v ON_ERROR_STOP=1 -c \
  'SELECT migration_name,finished_at FROM _prisma_migrations ORDER BY started_at DESC LIMIT 4'
sh deployment/compose.sh exec -T postgres psql -U incept_migrator -d incept -v ON_ERROR_STOP=1 -c \
  "SELECT to_regclass('public.agent_devices'),to_regclass('public.sync_jobs')"
```

The historical PostgreSQL migrations were `20261017010000_sync_agent_devices` and `20261017020000_sync_jobs`, executed by `incept_migrator`; the application used `incept_app` without DDL. SQLite's commit clock was an idempotent additive table, written in the same transaction as committed receipts.

On failure, keep sync disabled/v1 and do not drop tables. Restore only after all writes stop. `prisma migrate resolve` is only for a confirmed failure state; never mark an unapplied migration successful.

## 4. Enable sync while retaining v1 reads

Dry-run first, then apply the approved stage. Mount env/data into the maintenance container rather than putting secrets in argv/stdout:

```sh
docker run --rm --user 0 -v /srv/incept:/ops -v "$DATA:/data" --entrypoint node "$RELEASE_IMAGE" \
  scripts/sync-stage.mjs --env-file=/ops/.env.production --stage=upload --device="$CANARY_UUID"
docker run --rm --user 0 -v /srv/incept:/ops -v "$DATA:/data" --entrypoint node "$RELEASE_IMAGE" \
  scripts/sync-stage.mjs --env-file=/ops/.env.production --stage=upload --device="$CANARY_UUID" --apply --owner-confirm
sh deployment/compose.sh --profile sync up -d --wait --wait-timeout 120 app sync-gateway proxy
sh deployment/compose.sh exec -T proxy caddy validate --config /etc/caddy/Caddyfile
sh deployment/compose.sh exec -T proxy caddy reload --config /etc/caddy/Caddyfile
curl --fail --silent --show-error "https://$DOMAIN/api/health/ready"
test "$(curl -s -o /dev/null -w '%{http_code}' "https://$DOMAIN/api/internal/sync")" = 404
test "$(curl -s -o /dev/null -w '%{http_code}' "https://$DOMAIN/api/internal/sync/check")" = 404
test "$(curl -s -o /dev/null -w '%{http_code}' "https://$DOMAIN/rpc")" = 404
test "$(curl -s -o /dev/null -w '%{http_code}' "https://$DOMAIN/rpc/status")" = 404
test "$(curl -s -o /dev/null -w '%{http_code}' "https://$DOMAIN/healthz")" = 404
test "$(curl -s -o /dev/null -w '%{http_code}' "https://$DOMAIN/healthz/")" = 404
```

Only `/api/sync/ws` proxied to internal `sync-gateway:3101`; no new public port. `/api/internal/sync*`, `/rpc*` and `/healthz*` returned 404 at Caddy. Gateway and Web still verified independent HMAC authentication.

## 5. One-time Windows authorization and binding while Agent stays stopped

After recent Owner verification, create the device in Settings → Account → Token sync devices with `CANARY_UUID` and only approved sources. The token appears once; bind through the hidden input and never copy it into URLs/logs.

```powershell
# Extract the SHA256-verified ZIP and enter incept-sync-agent-win-node24.
node --version
Get-FileHash .\dist\agent.mjs -Algorithm SHA256
& .\windows\Bind.ps1 -Endpoint 'https://OWNER_CONFIRMED_DOMAIN' -StateDirectory "$env:LOCALAPPDATA\Incept\sync-agent" -EnableRemote
node .\dist\agent.mjs status
```

Bind writes only current-user DPAPI credentials and config. Do not run `run-once`, `Start.ps1` or `sync-now` yet. Expected status is `configured:true`, `running:false`. Use `-HomeDirectory` only for an explicitly selected source home; no test CA/TLS exception in production.

The UUID must match old v1 ownership. Never change UUID/namespace or delete outbox to make the first sync green. If old scope is unclear, stop before starting Agent and use review.

Only if separately approved, after first-upload acceptance:

```powershell
& .\windows\Install.ps1
& .\windows\Install.ps1 -ConfirmInstall
```

Uninstall with `Uninstall.ps1 -ConfirmUninstall`, retaining credentials and outbox.

## 6. v1 migration, shadow comparison and v2 cutover with Agent stopped

Confirm Agent is stopped, stop app/Gateway and freeze v1 plus manual Import/rollback/pricing/mapping changes. There is exactly one v2 writer: one online App/Sync Worker, or an offline maintenance process while App is stopped. Never scale app to two or share one SQLite writer across releases.

```sh
sh deployment/compose.sh --profile sync stop app sync-gateway
sh deployment/compose.sh run --rm --no-deps --entrypoint node app \
  packages/dashboard/dist/sync-maintenance.mjs migrate-v1 \
  --owner-confirm=I_AM_THE_OWNER --reason=OWNER_APPROVED_PHASE5_ROLLOUT
sh deployment/compose.sh run --rm --no-deps --entrypoint node app \
  packages/dashboard/dist/sync-maintenance.mjs legacy-status
sh deployment/compose.sh run --rm --no-deps --entrypoint node app \
  packages/dashboard/dist/sync-maintenance.mjs reviews \
  --owner-confirm=I_AM_THE_OWNER --reason=OWNER_APPROVED_REVIEW
```

Migration reads v1 and writes the v2 shadow, with idempotent replay and updated commit/rollback state. Unadopted v1 remains; native/earliest valid batch priority and legacy/live pricing follow Phase 1.

With sources still frozen:

```sh
docker run --rm --user 0 -v /srv/incept:/ops --entrypoint node "$RELEASE_IMAGE" \
  scripts/sync-stage.mjs --env-file=/ops/.env.production --stage=shadow --device="$CANARY_UUID" --apply --owner-confirm
sh deployment/compose.sh run --rm --no-deps -v "$BACKUP:/review" --entrypoint node app \
  packages/dashboard/dist/sync-maintenance.mjs compare --report=/review/compare.json
```

Compare complete 7d/30d/all objects: cost, tokens, model/source/project, provenance and ordering, excluding read `checkedAt` and new sync metadata. Since Agent is stopped, the report contains only v1 migration results. Any nonzero difference blocks cutover. A changed v1 source requires a new backup/migration/comparison, not a generic ignore.

Only with zero differences, a frozen source and a report younger than five minutes:

```sh
docker run --rm --user 0 -v /srv/incept:/ops -v "$DATA:/data" -v "$BACKUP:/review" --entrypoint node "$RELEASE_IMAGE" \
  scripts/sync-stage.mjs --env-file=/ops/.env.production --stage=v2 --device="$CANARY_UUID" \
  --report=/review/compare.json --v1=/data/dashboard/imports.db --v2=/data/sync/v2.db --apply --owner-confirm
sh deployment/compose.sh --profile sync up -d --wait --wait-timeout 120 app sync-gateway proxy
sh deployment/compose.sh exec -T proxy caddy validate --config /etc/caddy/Caddyfile
sh deployment/compose.sh exec -T proxy caddy reload --config /etc/caddy/Caddyfile
```

The cutover script rechecks v1 checksums/rollback state, report freshness and agreement between env paths and `--v1`/`--v2`. Stale, missing, nonzero, mismatched or changed inputs are rejected. Agent remains stopped until Owner Dashboard confirms migrated v2 charts match the v1 comparison.

## 7. Start Agent and review first-upload history overlap

Only after v2 cutover and successful Owner reads:

```powershell
& .\windows\Start.ps1
node .\dist\agent.mjs status
node .\dist\agent.mjs sync-now
```

Two first-upload outcomes:

- **Genuinely new events:** source/session is absent from migrated v1; the job completes, v2 revision advances and charts increase by the new amount.
- **Unadopted overlap with old v1:** server returns `review_required` / `V1_ADOPTION_REVIEW_REQUIRED`; old v1/v2 statistics stay unchanged and Agent retains the outbox in `review`. Never delete/reset or adopt all history merely to make sync green.

For old v1, verify device UUID, source/session/origin and manifest, stop Agent and export the private review file:

```powershell
node .\dist\agent.mjs export-review --state "$env:LOCALAPPDATA\Incept\sync-agent" --batch OWNER_REVIEWED_BATCH_ID
# Produces state\review-BATCH_ID.json; transfer through the approved private channel.
```

After exact Owner verification of candidate identity, manifest, old batches and pricing/mappings:

```sh
sh deployment/compose.sh run --rm --no-deps -v "$BACKUP:/review" --entrypoint node app \
  packages/dashboard/dist/sync-maintenance.mjs adopt-exact \
  --candidate=/review/review-candidate.json --legacy-batches=OWNER_APPROVED_BATCH_IDS \
  --device="$CANARY_UUID" --manifest=OWNER_REVIEWED_MANIFEST_HASH \
  --owner-confirm=I_AM_THE_OWNER --reason=OWNER_APPROVED_EXACT_ADOPTION
```

This verifies exact old events, prices, mappings, complete staging and ownership. Use a comma-separated list for at most 100 batches; cross-device adoption is refused. Replaying the same committed plan is idempotent. If exact proof fails, remain in review. `adopt-reviewed` additionally requires `--accept-reviewed-manifest=<same hash>` after actual review. Rolled-back/fenced scopes, stale parents and lost historical scope remain rejected.

For ordinary review resolution, `resolve-review --id=<number> --successor=<reviewed generation> --owner-confirm=I_AM_THE_OWNER --reason=...`; no successor retains the old version and closes review. `admission:...` entries follow binding/adoption, not numeric review IDs. Dismissal does not mean uploaded or unblocked.

After a committed server result, resume on stopped Windows:

```powershell
node .\dist\agent.mjs resume-reviewed --state "$env:LOCALAPPDATA\Incept\sync-agent" --batch OWNER_REVIEWED_BATCH_ID --confirm-reviewed
```

This accepts only the current server head and matching committed receipt, then advances local lineage through the existing acknowledgement transaction. It cannot cross a rollback/head fence or reset the local queue without a server commit.

Finally, use two independent Owner browser sessions for Refresh now and compare timestamps/charts. The read revision must cover the completed job. Offline, reconnect/resume and one historical-conflict notification are acceptance cases; never clear committed data for a demonstration.

## 8. Acceptance, monitoring and limits

```sh
sh deployment/compose.sh --profile sync ps
docker stats --no-stream
sh deployment/compose.sh exec -T app node packages/dashboard/dist/sync-maintenance.mjs status
sh deployment/compose.sh exec -T app node -e 'console.log(require("node:fs").readFileSync("/sys/fs/cgroup/memory.events","utf8"))'
df -h "$DATA"
# Only in a maintenance window without an active writer/reader; back off on busy.
sh deployment/compose.sh run --rm --no-deps --entrypoint node app \
  packages/dashboard/dist/sync-maintenance.mjs maintain --owner-confirm=I_AM_THE_OWNER --reason=OWNER_APPROVED_MAINTENANCE
```

Run the last command only with app stopped. The ordinary Worker performs bounded PASSIVE/TRUNCATE during idle intervals with busy_timeout=0 and backs off for external readers/writers. Maintenance never changes revision, receipts, adoptions or committed events.

Historical initial limits: one device, at most 20,000 records per new batch, 429/Retry-After=300 above that, and at most 500 records/512 KiB per page. App queue 4/per-device 2, DB+WAL+SHM 4 GiB, 2 GiB free disk and 85% cgroup pressure triggered 503/Retry-After for new uploads. Committed receipt recovery and durable outbox remained intact.

Historical container limits were App 768 MiB, PG 384 MiB, Gateway 128 MiB and Caddy 96 MiB, totaling 1376 MiB before OS/Docker/other services. Deployment free space had to cover the image, PG dump, v1/v2 copies and at least 2 GiB working space, with 5 GiB recommended as a warning threshold.

OOM, repeated memory.events.max, persistent SQLITE_BUSY, low disk or an unconsumable queue/job/outbox required returning to v1 and disabling new sync while preserving evidence. The 70k case and multi-device high load were outside the initial approval.

## 9. Secret rotation and rollback

For RPC-key rotation, stop Agent/new jobs and wait for in-flight work. Back up the old key privately, stop Gateway/app, rotate atomically, then recreate Web/Gateway with the same key. Validate/reload Caddy and verify both sides before starting Agent. Outbox/jobs remain durable; never mix different service keys.

```sh
docker run --rm --user 0 -v "$SECRET_DIR:/secrets" --entrypoint node "$RELEASE_IMAGE" \
  scripts/sync-secret.mjs --confirm-owner --rotate --output=/secrets/sync-rpc.key --uid=1000 --gid=1000
sh deployment/compose.sh --profile sync up -d --force-recreate --wait app sync-gateway
sh deployment/compose.sh exec -T proxy caddy validate --config /etc/caddy/Caddyfile
sh deployment/compose.sh exec -T proxy caddy reload --config /etc/caddy/Caddyfile
```

Device-token rotation/revocation retains recent Owner verification and audit without printing the token. Rebinding preserves outbox. Emergency software rollback first disables sync and reads v1 rather than overwriting new commits:

```sh
docker run --rm --user 0 -v /srv/incept:/ops --entrypoint node "$RELEASE_IMAGE" \
  scripts/sync-stage.mjs --env-file=/ops/.env.production --stage=disabled --apply --owner-confirm
sh deployment/compose.sh --profile sync stop sync-gateway
sh deployment/compose.sh up -d --force-recreate --wait app proxy
sh deployment/compose.sh exec -T proxy caddy validate --config /etc/caddy/Caddyfile
sh deployment/compose.sh exec -T proxy caddy reload --config /etc/caddy/Caddyfile
```

Then stop Windows Agent. Retain new PG tables, v2, audit and local outbox; verify old Import, Owner/TOTP, Docs and Music. Use the backup-recorded digest for an older image and never overwrite the whole current env with an old copy.

Only for actual database damage and full disaster recovery, stop all writes, validate PG dump and SQLite copies in a temporary environment, then restore the same backup point through the maintenance plan. Preserve/replay later commits separately. Never copy an old `.db` over a live WAL directory while services run.
