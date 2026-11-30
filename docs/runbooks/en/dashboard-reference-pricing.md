# Dashboard Reference Pricing Operations and Recovery

This runbook covers the versioned Managed Billing introduced on 2026-11-29. See `docs/decisions/en/dashboard-api-equivalent-billing.md` for rules and `docs/finish-task/2026-11-29-dashboard-automatic-pricing-release.md` for the initial production acceptance.

## Boundaries

- Official API USD cost is a reference estimate, not a subscription charge or channel invoice.
- V4, published rules, mappings and necessary human evidence are recovery inputs. Billing SQLite, checkpoints, caches and shadow workspaces are rebuildable.
- Discovery is not publication. Without versioned Owner preauthorization, candidates require manual confirmation.
- Reads and discovery use persisted local data. An upstream failure does not remove the last successful publication.

## Production configuration and scheduling

Set `INCEPT_BILLING_PRICING_ROOT=/data/dashboard/pricing` and persist its host directory through deployment configuration. For the first migration, provide the reviewed `--publication`, `--catalog-sidecar` and a consistent V4 copy, then use the maintenance bundle's `pricing-bootstrap`. Never build production rules directly from an untrusted page.

Install `deployment/incept-pricing.service` and `incept-pricing.timer`. The task and backups share a mutex. Inspect service results, failureCount, active release and generation; an active timer alone is not proof of a successful run.

## Candidates, approval and publication

1. `pricing-run` reads current rules, unpriced groups and human decisions, then fetches and verifies candidates. Equivalent evidence reuses one candidate; fetch time alone does not create a rate version.
2. `pricing-policy` sets or revokes Owner preauthorization, including trusted sources, model scope, allowed actions and expiry. Revoked candidates return to review.
3. Automatic pricing may only cover newly visible unpriced usage while every other member's amount, exclusion state and rate version stays unchanged. Without `policy.json`, no automatic-publication preauthorization exists.
4. For other changes, run `pricing-publish --preview`, inspect same-snapshot member differences, and require Owner publication with the matching `--review-digest`.
5. Use `pricing-rollback --release=<id>` to build a new projection from the selected old rules on current V4. Do not overwrite or delete ledger history.

Owner confirmation retains same-origin and sensitive-action checks. The UI keeps the current costs until the new generation is ready and rejects stale responses.

## Backup

Include `active.json`, complete `releases/`, rates, mappings, human evidence, approvals, policy, referenced algorithm bundles and hashes, plus consistent V4 backups and required snapshot identities. Upstream caches, billing SQLite, checkpoints and shadow files are not the only recovery copies.

## Empty-directory recovery

1. Prepare archived rules, evidence, algorithms and a V4 copy in an isolated, offline environment.
2. Read the release ID from `active.json`, then the algorithm and `asOf` from `releases/<id>.json`.
3. Run:

```text
node <pricing-root>/algorithms/<algorithm>.mjs pricing-rebuild --root=<pricing-root> --source=<absolute V4 copy> --as-of=<asOf>
```

4. Compare member amounts, rate versions, event identities, daily aggregates and every window before switching to one new generation.
5. Replay historical reports with their historical V4. Current-service recovery may use current V4 and a current `asOf`. Never substitute another algorithm bundle for the manifest-pinned one.

Also verify old-Agent compatibility, idempotent reruns, rollback to old rules, and public SSR/polling consistency on the same generation.
