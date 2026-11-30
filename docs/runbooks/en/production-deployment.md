# Single-host production release, backup and recovery

The supported topology is **Caddy → non-root Next.js → private PostgreSQL**, with Sync Gateway, shared SQLite, media, drafts and pricing data. Caddy supersedes the old Nginx/Certbot path. Historical evidence remains in `docs/finish-task/2026-10-14-final-caddy-release-readiness.md`; do not issue certificates or reload a proxy using the retired Nginx procedure.

## 1. Fixed boundaries

- Expose only 80/443 and restricted SSH. Never publish Next 3000, PostgreSQL 5432 or Caddy 2019.
- Application containers use a non-root user and read-only root filesystem; only explicit persistent and cache paths are writable.
- Build linux/amd64 images in a local or CI Linux environment. The server verifies and loads artifacts but never installs, builds or runs dev.
- Never run production `migrate dev`, `migrate reset`, seeds or test cleanup. Never use `docker compose down -v`.
- Keep env files, passwords, TOTP seeds, backup credentials and SSH private keys out of Git, chat and ordinary logs.
- Do not run two complete application stacks or a full Next build on the 2 GB host.

## 2. Host and directories

Install Docker Engine, Compose v2, supported Node 24.x, GNU tar, util-linux and tools required by the operations scripts. Use the exact Node version recorded in the release manifest.

```sh
sudo useradd --system --create-home incept
sudo install -d -m 0755 /srv/incept/releases
sudo install -d -m 0700 /srv/incept/backups /srv/incept/monitor
sudo install -d -m 0700 -o 1000 -g 1000 /srv/incept/shared
sudo install -d -m 0700 -o 1000 -g 1000 /srv/incept/caddy/data /srv/incept/caddy/config
```

`/srv/incept/current` points to the reviewed release. PostgreSQL volumes, `shared`, Caddy state and private env live independently of release directories; an application rollback does not roll back those data.

Create `/srv/incept/.env.production` from `deployment/.env.production.example` with mode 0600. Verify at least:

- Exact application image ID, real hostname, shared paths and database settings
- `INCEPT_PROXY=caddy`
- `INCEPT_CADDY_STATE_DIR=/srv/incept/caddy`
- `INCEPT_BILLING_PRICING_ROOT=/data/dashboard/pricing` when versioned reference pricing is enabled

Never overwrite the whole old env to “fix” one setting. Keep a private backup and change only reviewed keys.

## 3. Build and delivery

```sh
docker buildx build --platform linux/amd64 --load -t incept-v4-release:<revision> .
docker image save -o incept-<revision>.tar incept-v4-release:<revision>
```

Deliver the image, matching `deployment/`, required `scripts/` and release manifest. Record the commit, platform, image ID, package hashes, migrations, previous version and recovery path. Verify SHA-256 after transfer and the image ID after `docker image load`. A registry manifest digest and a local Docker image ID are different identities.

## 4. Initial startup and Caddy

Confirm DNS, reachable ports 80/443, and no other Nginx/Certbot process or timer competing for certificates or ports. Caddy obtains and renews certificates automatically; persist both `data` and `config`.

```sh
cd /srv/incept/current
sh deployment/compose.sh config --quiet
sh deployment/compose.sh up -d --wait postgres
sh deployment/compose.sh --profile ops run --rm migrate
sh deployment/compose.sh up -d --wait --wait-timeout 120
```

Check `/api/health/live`, `/api/health/ready`, real HTTPS, bilingual pages, Guest/Pro/Owner, media and sync configuration. Only migration initializes an empty database. Existing volumes do not reinitialize or rotate passwords when env changes.

## 5. Normal release order

1. Review the exact commit, diff, migrations and rollback compatibility.
2. Stop external import CLIs and other writers, quiesce writes and create a consistent maintenance-window backup.
3. Retain the old image, release and private env backup.
4. Stop app explicitly, then run the reviewed `migrate deploy`; recreating the database container can interrupt old application connections.
5. Update image/current and start app, sync-gateway and Caddy; wait for healthy/ready.
6. If needed, run `sh deployment/compose.sh up -d --no-deps --force-recreate proxy` so Caddy resolves the new application address.
7. Complete Guest/Pro/Owner, HTTPS, real-content, media, sync, pricing and mobile smoke checks before restoring writes.

For a backward-compatible schema, restore the old image/release and revalidate. For an incompatible schema, an image-only rollback is unsafe: stop writes, preserve the failure scene and restore the pre-release backup into a separate empty environment. Post-backup writes may be lost and must be preserved and accounted for.

The special sync schema 2/3 procedure is in `docs/runbooks/en/sync-schema-rollback.md`.

## 6. Monitoring and real alert delivery

Install `deployment/incept.service`, `incept-backup.{service,timer}`, `incept-monitor.{service,timer}` and `incept-offsite.service`; also install `incept-pricing.{service,timer}` when reference pricing is enabled. Review unit contents and paths before daemon-reload.

Create private monitor/backup configuration from the corresponding examples with current ownership and modes. Grant the monitor only required read/traverse ACLs, never shared-directory write access.

Configured probes cover:

- HTTPS readiness, disk, raw backups and verified offsite receipts
- Sync 504, snapshot lag, collection integrity and isolation
- Docker/host resources, network, access and SSH checks

Logs or an active timer do not prove delivery. Configure a real HTTPS receiver, trigger a controlled failure, confirm both failure and recovered notifications, and verify idempotent `state.json` recovery. A delivery failure is not a successful notification.

## 7. Raw, offsite and local backups

The daily backup locks scheduling and quiesces writes, then produces a PostgreSQL custom dump, shared data, Caddy state, a complete manifest and SHA-256 before restoring service. SQLite requires a consistent backup mechanism; never copy only a live `.db` while WAL is active.

Offsite storage uses independent encryption credentials and another failure domain. Verify Restic uploads before retention. Remove old copies only after verified offsite storage and recovery sampling. Server-side pruning recognizes valid daily backups and keeps three by default:

```sh
node scripts/production-backup-prune.mjs --dir /srv/incept/backups --keep 3 --dry-run
```

A workstation can pull and verify the latest raw backup over SSH:

```sh
node scripts/production-backup-pull.mjs --dest 'D:\web-backup\incept' --max-gib 50 --min-keep 4 --dry-run
```

Remove `--dry-run` for the real pull. The Windows weekly task entry is:

```powershell
pwsh -NoProfile -File .\scripts\install-local-backup-task.ps1
```

Its default is Sunday at 11:00 for the current interactive user; destination and retention are named parameters. Installing the task does not prove a successful copy. Inspect `latest-pull-status.json` and actual file hashes.

## 8. Restore into a separate empty environment

Use another empty PostgreSQL, empty shared directory, empty Caddy directory and independent Compose project. Never attach existing production volumes:

```sh
cd <recovery release>
docker compose --project-name <new-project> --env-file <recovery-env> -f deployment/compose.production.yml up -d --wait postgres
node scripts/production-backup.mjs --env-file <recovery-env> --project <new-project> --restore <completed-backup> --confirm-empty-target
```

Start PostgreSQL first and do not migrate first; the dump contains schema and migration history. Restore enforces checksums and empty targets. Database and file restoration are not one atomic cross-media transaction. Preserve a failed attempt and retry into a new empty target.

Verify articles, accounts, sessions, drafts, media, sync ledger, pricing publications and playable audio; record actual RTO/RPO. Restore an encrypted offsite copy into a new private directory and verify its manifest first. Recovery passwords and SSH configuration must be available independently of the original host.

## 9. Pricing operations

Candidates, Owner approval, timer, version backup, empty-directory recovery and rollback are documented in `docs/runbooks/en/dashboard-reference-pricing.md`. Without `policy.json`, do not claim automatic-publication preauthorization. Public and Owner views must be checked on the same pricing generation.

## 10. Evidence requirements

Every release records commit, image ID, artifact hashes, migration result, health checks, role acceptance, backup/rollback locations and unexecuted items. Local tests, image build, Git ancestry, public ready and production business acceptance are different forms of evidence and cannot substitute for one another.
