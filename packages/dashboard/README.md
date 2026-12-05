# Dashboard package

`@incept/dashboard` owns the Token dashboard, its native multi-source collectors, versioned API reference pricing, Sync v2 ledger/view pipeline, performance telemetry, and React presentation. Design invariants, pricing rules, and session integrity policies are defined in [CONTRACT.md](CONTRACT.md).

## Entry points

| Export | Responsibility |
| --- | --- |
| `@incept/dashboard/domain` | Framework-free usage, sync, and billing types |
| `@incept/dashboard/endpoints` | Dashboard and sync API route constants |
| `@incept/dashboard/adapters` | Server-only local filesystem / SQLite loader, runtime workers, and snapshot cache |
| `@incept/dashboard/adapters/billing` | Managed billing publication reader and runtime input builder |
| `@incept/dashboard/sync` | Sync v2 ledger, executor, trusted snapshots, and read-only revision helpers |
| `@incept/dashboard/sync/wire` | Sync wire manifest, hashing, and record validation |
| `@incept/dashboard/sync/rpc` | Gateway ↔ Web HMAC RPC helpers |
| `@incept/dashboard/capture` | Agent-side multi-source capture engine (`captureAll`) |
| `@incept/dashboard/usage` | Sync view projection, versioned pricing, and billing read helpers |
| `@incept/dashboard/performance` | Server-side performance store, ingest, and query helpers |
| `@incept/dashboard/performance/local` | Local collector performance extractor |
| `@incept/dashboard/performance/types` | Shared performance telemetry types |
| `@incept/dashboard/react` | Client dashboard accepting `TokenDashboardData` |
| `@incept/dashboard/next` | Server component that loads data and mounts the client dashboard |
| `@incept/dashboard/testing` | Isolated fixture helpers for tests |
| `@incept/dashboard/messages/en`, `/messages/zh` | Package-owned `dashboard` translations |

The Web host owns `/[locale]/dashboard`, `WorkspaceShell`, navigation, the `NextIntlClientProvider`, and the global theme. It loads the package messages under the `dashboard` namespace, transpiles the package, and includes its source in Tailwind's scan. The package has no imports from `apps/web` or the host's `@/` alias. The client export never imports the local adapter or offline maintenance code.

## Layers and runtime

- `domain` has no Node, React, or Next dependencies.
- `adapters/local` separates collection, pricing, and aggregation; its Node-only typecheck excludes browser libraries.
- `sync/` owns the online Sync v2 write path, `usage/` owns read projection and versioned pricing publication, and `maintenance/` isolates offline CLI maintenance and pricing discovery from online runtime paths.
- `react` uses React and the host's `next-intl` provider; `next` composes the server adapter and client component and is checked with JSX/browser types. Server entry points retain the `server-only` guard.
- Four isolated runtime workers (`dashboard-usage-worker`, `dashboard-sync-worker`, `dashboard-billing-worker`, `dashboard-performance-worker`) are built via esbuild (`pnpm --filter @incept/dashboard build:runtime`).

## Internal modules

The React entry point assembles the toolbar, workbench, and detail sections. `hooks/use-dashboard-window` owns the shared time-window and selected-period state:

- `analytics/`: modular pure derivations (`time-buckets`, `model-migration`, `cache-and-cost`, `kpi-summary`, re-exported via `derive-analytics`).
- `sections/workbench`: main interactive workbench (`kpi-strip`, `trend-workbench` with single-day view, hover inspector, and Volume/Cache/Performance/Migration/Cost/Calendar tabs, `composition-and-models` with ranking table and inline pricing/performance detail row, `performance-charts`, `pricing-maintenance`, and `diagnostics-drawer`).
- `sections/overview`: usage metrics, trend/calendar/model-matrix analysis, and model ranking.
- `sections/models`: token-type breakdown, source distribution, and the sortable model table.
- `sections/costs`: cost metrics, price coverage, and model pricing.
- `sections/projects`: project attribution, searchable/sortable sessions, and the session inspector.
- `components`, `charts`, `formatters`, and `model-colors`: shared visual primitives and display helpers.

Native collectors read CommandCode, Codex, Gemini CLI, Claude Code, DeepSeek Harness, and Kimi Code session files; Antigravity IDE/CLI conversation databases (including `-wal` updates); OpenCode messages; and ZCode model-usage records. Antigravity generation/step copies are merged within the same generation and model while retries remain separate. Model names come from stored metadata; numeric model IDs have no hardcoded name table. Native collectors emit pure token facts (and native recorded costs when present); official USD reference pricing is resolved strictly server-side via the versioned pricing catalog (`usage/pricing/reference-catalog.json` and `channel-mappings.json`) aligned to `dataRevision`.

All shares and rates use fractions (0–1), with percentage conversion performed at display time. Price coverage is measured per event, including unknown portions of mixed-price models, while keeping recorded fees, unpriced tokens, and policy-excluded tokens strictly transparent. Days without activity are included in the calendar; active-day counts remain separate from calendar-day averages.

## Refresh and time window

The page reads the last published snapshot immediately so entering or prefetching the route never blocks on source scans. In production, online reads serve trusted Sync v2 snapshots whenever `INCEPT_SYNC_DATABASE_FILE` is configured (even when `INCEPT_SYNC_ENABLED=0` pauses writes); in local development without Sync v2, snapshots are cached atomically at `~/.incept/dashboard-snapshots.json` (overridable via `INCEPT_DASHBOARD_CACHE_FILE`).

`/api/dashboard/usage?range=7d|14d|30d|all` returns usage with `Cache-Control: no-store` and a shared `ViewStamp` / ETag validator across SSR and polling. In local collection mode, a recent same-day snapshot can satisfy repeated requests for 15 seconds, concurrent requests for the same window share one collection job, and manual `refresh=1` bypasses caches inside the isolated worker (90-second stalled-job bound, 5-minute idle exit).

Every section uses the same request-time window in `Asia/Singapore` (UTC+8), anchored to the current calendar day (default 30 days). `updatedAt` tracks source/configuration modification times; `checkedAt` tracks the latest check.

`pnpm dev`, `pnpm build`, and package tests build the isolated runtime workers automatically. To rebuild them explicitly, run `pnpm --filter @incept/dashboard build:runtime` (and `pnpm --filter @incept/dashboard build:sync-maintenance` for the offline maintenance bundle).

## Multi-device sync

Manual cross-device file imports have been retired in favor of the automated Sync v2 pipeline (`apps/sync/agent` + `apps/sync/gateway` + trusted V2 snapshots). See [CONTRACT.md](CONTRACT.md) and [Sync Agent](../../apps/sync/agent/README.md) for device registration, `--since` one-shot catch-up, and [Sync Operations Runbook](../../docs/runbooks/sync-operations.md).

## Small server-local overrides

`packages/dashboard/dashboard.local.json` is ignored by Git and read only by the server. Start from `dashboard.local.example.json`. When `INCEPT_DASHBOARD_HOME` is set, overrides are read from `$INCEPT_DASHBOARD_HOME/overrides.json`. Overrides are reread when the snapshot expires or on manual refresh; they never import fixed usage totals or quotas.

- `modelAliases`: explicit recorded/request names mapped to the desired model identity; alias cycles are rejected.
- `prices`: exceptional missing/incorrect rates keyed by model name (`inputPerMillion`, `outputPerMillion`, optional `cacheReadPerMillion` / `cacheWritePerMillion` in USD per million tokens; omitted cache rate stays unknown, explicit zero is free).

## Checks

`pnpm --filter @incept/dashboard typecheck` checks pure types, Node modules, and the full package separately. `pnpm --filter @incept/dashboard test` uses isolated fixtures and never reads the user's actual usage logs.
