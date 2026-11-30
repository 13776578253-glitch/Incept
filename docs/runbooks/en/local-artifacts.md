# Local Temporary Materials and Release Artifacts

`/.scratch/` is a private workspace ignored by Git and Docker build contexts. Keep temporary work scripts, one-off review or reproduction reports, screenshots, ordinary run logs, test fixtures, and synthetic backups here, organized into directories by task and date. It may contain test credentials, cookies, keys, and raw data; do not send it as part of a delivery package.

`/output/` contains only release build packages and their accompanying operations files: image archives, operations archives and their extracted directories, SHA256 checksums, version manifests, and delivery notes. Organize these into directories by version and preserve the original bytes of accepted archives. Do not mix test data, backups, or download tools into release directories. Neither location is committed to Git.

`scripts/` and `deployment/` contain official operations entry points, build gates, reusable regression checks, and their tests. Tools already referenced by `package.json`, Docker builds, or runbooks must not be moved to a private directory merely because their names contain `check` or `test`. Formal acceptance conclusions, task lists, and operating manuals remain committed in `docs/`; temporary reports and raw evidence are stored in `.scratch/`.

## Layout After the 2026-10-14 Cleanup

| Original location | Current location | Contents |
| --- | --- | --- |
| `output/final-caddy-readiness-2026-10-14/release/` | Kept in its original location | Accepted Linux/amd64 images and operations packages |
| Other contents of `output/final-caddy-readiness-2026-10-14/` | `.scratch/final-caddy-readiness-2026-10-14/` | Caddy, recovery, and host-review evidence and fixtures |
| `output/production-readiness-2026-10-13/` | `.scratch/production-readiness-2026-10-13/` | Initial review, remediation, and recovery evidence |
| `output/lighthouse-hardening-2026-10-13/` | `.scratch/lighthouse-hardening-2026-10-13/` | SSH and memory-acceptance materials |
| `output/playwright/` | `.scratch/playwright/` | Browser screenshots, configuration, and evidence |
| `output/readiness-tools/` | `.scratch/readiness-tools/` | Temporary reproduction tools and tool-build fixtures |
| `output/two-round-commits-2026-10-14/` | `.scratch/two-round-commits-2026-10-14/` | Notes and records for the two completed commit rounds |

Old evidence paths in historical reports remain unchanged; use the table above to locate their contents. Intermediate build logs superseded by successful candidates and staging scripts for completed commits were removed. The exact inventory and file hashes are in `.scratch/maintenance-2026-10-14/migration-manifest.json`. Final passing builds, failure-diagnosis conclusions, backups, and recovery evidence were retained.

Absolute paths in old fixtures, mount configurations for stopped acceptance containers, and paths inside Restic snapshots are historical records and are not rewritten automatically. Before repeating verification, create independent fixtures and Compose configurations using the new roots; do not directly restart old acceptance containers. Never run seed/reset against the current development or production database. Production backups are still written explicitly to `/srv/incept/backups` by `deployment/backup.sh`; local drills must also explicitly specify an `--output` under `.scratch`, rather than using a release directory to store backups.

## Completed-Phase Material Cleanup on 2026-10-15

After the user requested the removal of obsolete tests and phase-acceptance reports, the historical drill directories listed above, generated reports, ordinary logs, synthetic backups, and old migration manifest were removed. Original task conclusions and historical evidence paths remain as historical records, but the existence of temporary evidence files is no longer guaranteed. Repeat verification by generating new isolated materials; do not restart old acceptance containers that depend on removed bind mounts.

The currently retained local authentication-acceptance entry point is `.scratch/owner-auth-2026-10-14/verify-db.cjs`; its directory also contains the dedicated test-database configuration and database-creation scripts. Real content-migration packages, real database backups, and account-recovery materials were not test waste in this cleanup and remain retained. Release packages in `output` and official operations scripts were not changed.

See [2026-10-15-scratch-cleanup-and-route-audit.md](../../finish-task/2026-10-15-scratch-cleanup-and-route-audit.md) for the cleanup results and route inventory. The exact file inventory was kept only in the private temporary directory for that cleanup round.
