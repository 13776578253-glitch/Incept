# Agent Session Integrity and Isolation Policy

> Established on 2026-10-19 and moved from `plans/` to current decisions on 2026-11-29. Test counts, r5 status and NO-GO statements below describe those historical checks, not current production. `4f03bf3` later extended integrity visibility.

Healthy data continues through strict synchronization while damaged evidence is isolated per session. Collection reports retain actual coverage. Global `allowIncomplete` remains disabled and the Agent engine uses the strict record path.

## Isolation and durable records

The Codex collector reports `OPENING_PREFIX_MISSING`, `OPENING_USAGE_UNCERTAIN`, `INVALID_TIMESTAMP`, `INVALID_COUNTER` and `MALFORMED_RECORD` through session integrity. A genuinely unreadable source remains a source-level failure. Capture validates protocol fields, time, identity, deduplication, cumulative deltas and candidates per session; a group-validation failure isolates only that session. Original logs are read-only and snapshots stay in a private temporary directory.

When the opening is missing, the original cumulative amount remains isolation-impact evidence and is never converted into events. A first cumulative point without `last_usage` establishes only an anchor. Invalid source timestamps are not replaced with file mtime for admitted records. Healthy sessions retain the existing header/record, manifest, retained-prefix, receipt and server token checks.

Isolation records live in the independent state's `session_isolations` table with source/session/reason, affected times and records, unattributable prefix tokens, locator digest, first/last seen, occurrences and active state. Repeating the same source/session/reason updates details rather than creating a new alert. Recovery clears active state while retaining audit history. A missing old origin is never automatically marked repaired.

## Recovery rules

- A complete, reliable session may re-enter later collection while retaining its isolation audit.
- For an isolated session without a complete historical head, an explicit `recoveryRanges.afterTimestampMs` may admit only records strictly after the verified anchor with valid adjacent cumulative-watermark deltas. Other time, counter or format errors still block the session.
- Recovery boundaries remain in private RangeProof metadata and do not change the wire contract. Later captures retain the boundary, validate old prefixes and preserve event identity on replay.
- An admitted complete-session head cannot be reinterpreted as a truncated range; a new lineage requires review. Neither complete nor ranged recovery may invent missing cumulative tokens.

Maintenance commands target only an explicitly independent state. The historical round did not recover real damaged sessions:

```text
node apps/sync-agent/dist/agent.mjs quarantine-status --state "<isolated acceptance state>"
node apps/sync-agent/dist/agent.mjs recover-session --state "<isolated acceptance state>" --source codex --session "<session ID>" --after "<verified anchor ISO time>"
```

`recover-session` requires a stopped Agent, an authorized source, a recoverable reason and a verified anchor. It cannot bypass complete-head protection and only stores policy; it does not start synchronization.

## Report semantics

| outcome | Meaning |
| --- | --- |
| `complete_success` | Accepted data passed strict validation and synchronized without isolation or blockage |
| `partial_success` | Healthy data progressed while historical isolation or another local blockage remained; partial coverage still applies when `sent=0` |
| `no_change` | Collection completed without isolation, blockage or new commits |
| `source_failed` | The source read failed, every session was isolated, or upload could not complete; a wholly damaged run-once exits nonzero |

Reports also return `sourceReports`, `quarantineNew` and `quarantineActive`, and persist `lastCollectionReport`. `SESSION_ISOLATED` is a local alert, not proof that an entire source is unavailable. New usage blocked by unverified rotation is `source_failed`, not “no change.”

`newTokens` is the delta from confirmed session totals; `uploadedTokens` covers the whole observed batch. Confirmed totals live in `lineage_tokens`. An old state without that value returns `newTokens=null` and `tokenDeltaKnown=false` until a later confirmation establishes the baseline. Historical batch totals are never reported again as new tokens.

## Historical verification boundary

The original policy tests covered mixed healthy/damaged sessions, wholly damaged input, repeated alerts and restarts, cross-date prefixes, ranged and parent recovery, old-head protection, healthy increments, invalid time/JSON/counters/protocol fields, retained audit, token deltas and unverified rotation. Contemporary Agent, loader/normalizer and typecheck suites also passed.

The contemporary real-local r5 acceptance is recorded in `docs/finish-task/2026-10-19-real-source-acceptance.md`. Its production-untouched, stopped-Agent and NO-GO statements are historical and must not be reused as current status.

## Auto-review usage and pricing policy (2026-10-20)

Auto-review usage is accepted but is not treated as a free model. Reliable classification requires an exact model identity or an exact session ID confirmed by the user. A private `autoReviewSessions` file stores the session list; real IDs are not hardcoded in the repository. Ordinary model names and counter resets are not purpose evidence.

Confirmed sessions use valid source times and measured `last_token_usage`; duplicate total+last snapshots are deduplicated. Missing independent usage, invalid time or invalid counters remain isolated. Measured deltas build a local monotonic cumulative sequence before normal protocol and receipt validation. Original cumulative prefixes are never assigned to dates. Ordinary Codex retains cumulative/reset checks and global `allowIncomplete` stays disabled.

The model is marked `codex-auto-review-unpriced`, with empty rates, `missingPricing=true` and `apiEquivalentCost=null`. An internal numeric cost placeholder is neither priced nor free, and an old imported price is not reliable for this purpose. The historical 454-record acceptance verified records, tokens, receipts and zero duplicate upload; two sessions with missing original openings stayed isolated.
