# Dashboard Official API-Equivalent Cost Contract

Effective since 2026-11-14; amended on 2026-11-29 for versioned automatic pricing and public projections. Historical replay amounts are evidence, not current rules, and remain in `docs/research/2026-11-14-dashboard-billing-contract.md`.

1. **Use USD reference costs.** Dashboard's primary costs are estimated from official provider API token rates, preferably published in USD. A CNY-only rate must retain the original price, FX source, FX date and converted value in its version. Subscriptions, discounts, third-party payments and per-call tool charges remain separate measures.
2. **Select rates by canonical model and event time.** Channel and raw model identify the source; special prefixes require explicit, auditable mappings to a canonical pricing key. Every detail retains its source, raw model, canonical model and rate version. Display grouping never rewrites raw events.
3. **Keep recorded amounts for audit only.** Preserve source `recordedCost` and unknown-currency state. Primary totals aggregate only USD estimates; unknown-currency amounts are never treated as dollars.
4. **Retain unpriced usage and reasons.** If the model, applicable rate, measurement component or schedule is unknown, retain the usage and reason and leave cost empty. Report estimated, unpriced and excluded tokens separately. Coverage is estimated ÷ (estimated + unpriced), with an empty value for a zero denominator. Internal review routes may count toward usage while remaining outside pricing.
5. **Require evidence for cache, context and schedules.** Charge cache writes once and explicitly mark a five-minute default. Long-context pricing requires request-level threshold evidence; ambiguous daily aggregates stay unpriced. Peak schedules retain UTC offset, calendar and version.
6. **Make publications rebuildable.** A committed V4 snapshot, complete rates, mappings, necessary human evidence, algorithm version and frozen `asOf` are the recovery inputs. SQLite details, indexes, checkpoints, discovery caches and aggregates are rebuildable outputs.
7. **Use shadow rebuilds for rule changes.** Compare old and new rules on one ledger snapshot, including event identity, five token buckets, affected scope, amounts and all windows, before atomically switching the active manifest. Ordinary ledger advancement keeps the existing incremental path.
8. **Keep automatic pricing conservative.** Discovery consults a general catalog and verifies against a provider's public prices. Automatic publication requires official USD rates, an exact model, complete components and valid Owner preauthorization. Existing-price changes, alias ambiguity and unknown effective dates require review.
9. **Version Owner decisions.** Mappings, effective dates, cache evidence, approvals and preauthorization are versioned records. Writes retain Owner, same-origin and current sensitive-action policy; the publisher rechecks parent and authorization under its write lock.
10. **Use one pricing basis for public and Owner reads.** Guest/Pro SSR and public polling reconcile through the same Billing release before public-field projection. The pricing generation participates in cache/ETag invalidation. Raw Billing details, projects, sessions and Owner diagnostics are never exposed.

## Current entry points

- Operations, backup and recovery: `docs/runbooks/en/dashboard-reference-pricing.md`
- Rates and mappings: `packages/dashboard/src/adapters/local/usage-rate-catalog.ts`, `packages/dashboard/src/sync/usage-billing-channel-mappings.json`
- Publication and public projection: `packages/dashboard/src/sync/billing-release.ts`, `packages/dashboard/src/domain/public-summary.ts`
- Initial production and public-consistency acceptance: `docs/finish-task/2026-11-29-dashboard-automatic-pricing-release.md`
