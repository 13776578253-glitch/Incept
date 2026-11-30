# Owner Production Change Authorization — Sync Agent Phase 5

> Historical Phase 5 authorization, preserved for audit. Current releases follow `docs/runbooks/en/production-deployment.md`; this record does not authorize new production work.

Status at the time: **Owner approved one-device canary execution, subject to the repaired release baseline before any production change.** Local/isolated acceptance and release sealing were in progress. See the [rollout runbook](./sync-agent-production-rollout.md) and [Phase 5 proof](../../research/sync-agent-phase5-rollout-proof.md).

| Target | Approved change | Impact and protection |
| --- | --- | --- |
| Release source/image | Rebuild immutable Phase 5 from main `1a44da2` and deploy to the Owner-confirmed existing host | Operations routes/mock excluded; preserve Docs/navigation and other branches; verify target/image digest |
| Existing Nginx 443 at that stage | Add `/api/sync/ws`; internal paths return 404 and Gateway stays on the container network | Short reload, existing routes retained, no new public port; Caddy later replaced this proxy path |
| PostgreSQL | Consistent dump, then migrator-role AgentDevice/SyncJob migration with privilege/index checks | Maintenance-window write freeze, no application DDL, verify a restored copy first |
| v1/v2 SQLite | Backup API for v1, separate v2 database, v1→v2 migration, zero-difference shadow before v2 reads | Retain imports.db, Agent stopped before cutover, full 7d/30d/all comparison required |
| Configuration and secrets | Private RPC key, read-only Web/Gateway injection, one-device allowlist, staged flags | No secrets in Git/log/URL, no whole-env overwrite, one v2 writer |
| Windows device | One Owner-selected device/sources; Bind/Start/status/remote refresh only after v2 cutover | DPAPI token protection, first overlap requires review and preserves old statistics, exact Owner approval for history, no login autostart by default |

Execution order: backup/restore verification → PostgreSQL migration → v1→v2 migration → zero-difference 7d/30d/all shadow → v2 reads → one Windows Agent → first-upload/history-overlap review. Ambiguous adoption stays in review. Approval does not bypass the zero-difference gate or automatically adopt overlapping history.

The historical window estimate was 30–60 minutes, with 5–15 minutes for write freeze and App/Gateway recreation depending on backup size. The historical limits were App 768 MiB, PG 384 MiB, Gateway 128 MiB and Nginx 96 MiB; actual host OS/other services and at least 2 GiB working space still required verification.

The first batch was limited to one device every five minutes, batches up to 20k records, queue 4/per-device 2, with memory/disk/store backpressure. Multi-device and large-batch expansion were outside the initial approval.

Monitor health, jobs/receipts/revision, outbox, reviews, cgroup events and DB/WAL/free disk. OOM, repeated memory.max, long locks or an unconsumable queue required disabling sync/remote, reading v1 and stopping Gateway/Agent while retaining PG tables, v2, receipts and outbox.

The approval explicitly required migration/reconciliation/v2 cutover before starting Windows Agent. Any overlap with old v1 history had to enter review while preserving old statistics. Exact legacy adoption used Owner-provided device UUID/source/manifest/batch scope. Operations and Windows login autostart were excluded; autostart required separate explicit `Install.ps1 -ConfirmInstall` approval. Any mismatch in host, domain, device or history scope stopped execution.
