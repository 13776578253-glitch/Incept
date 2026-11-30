# Next Stage

This is the short entry point for active product work. Source-code acceptance criteria live in [BACKLOG.md](./BACKLOG.md); operational evidence and completed implementation records do not belong here.

## Active

- **Production operations and release verification:** complete real alert failure/recovery delivery, verify the Codex rebase left open by the 2026-11-01 branch handoff, and produce an explicit migration/deployment record for the commits after the documented `6691f60` production release. See [operations TODO](./current-task/2026-11-28-production-operations-todo.md) and [sync integrity remaining](./current-task/2026-11-29-sync-integrity-remaining.md).
- **Docs import and grammar:** resolve B-14 cross-locale replacement before treating collection replace as fully accepted; decide the remaining B-03 nested outline and B-04 checklist grammar. See [BACKLOG.md](./BACKLOG.md).
- **Model performance:** review the Phase 0 evidence and decide whether to authorize the first read-only prototype. The current investigation is `docs/research/2026-11-29-model-performance-phase0.md`; investigation does not imply implementation approval.

## Verified Baseline

As of 2026-11-29:

- `main` and `origin/main` are `0d5cb80`.
- The latest fully documented production acceptance is `6691f60`. Later Roadmap, Operations, Kimi, unit-rate and remote-refresh commits exist on main but have no subsequent production record.
- The automatic-pricing release is recorded in [Dashboard pricing release](./finish-task/2026-11-29-dashboard-automatic-pricing-release.md).
- Post-`6691f60` Dashboard work is indexed in [Kimi, unit rates and remote refresh](./finish-task/2026-11-29-dashboard-kimi-unit-rates-and-remote-refresh.md); Operations evolution is indexed in [Server Operations console](./finish-task/2026-11-29-server-operations-console.md).
- Git-only branch and tag evidence is indexed in [Git history disposition](./research/git-history-disposition-2026-11-29.md).

## Boundaries

- `BACKLOG.md` is the only source-code TODO inventory.
- Code merged into main is not proof of production deployment, a production migration, or an external-service acceptance.
- Completed milestones belong in `finish-task/`; research and validation evidence belong in `research/`; superseded decisions and schema snapshots belong in `history/`.
- Do not restore old Operations mocks, Design Lab code or automatic Codex recovery experiments merely because their original branches are not ancestors of main.
