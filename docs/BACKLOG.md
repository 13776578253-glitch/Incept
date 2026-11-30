# Code Backlog

This is the canonical inventory of source-code TODOs and deliberate engineering follow-ups. Historical task records and broad product ideas without a current marker do not belong here.

## Working Rules

- Do not delete a TODO merely because it is old.
- A completed or superseded source TODO becomes an in-place `history: <what replaced it>` comment when its source file is cleaned.
- Multiple TODOs describing one capability are consolidated into one canonical item.
- `Active` means actionable work. `Deferred` means an intentional future direction. `Review` means the surface or compatibility contract needs a decision before code changes.
- A worktree records blocked or deliberately skipped source work here, not only in an AI summary.
- Code presence, production deployment, database migration and external-service acceptance are separate states.

## Active

### B-03 Nested Docs Outline

- Source: `apps/web/src/features/docs/importer/parsers/markdown-like/document/blocks/index.ts`.
- `#` creates a section and `##`–`####` already parse as body headings. The remaining TODO is mapping heading blocks into a nested `On this page` outline without changing section IDs or authoring syntax.
- Acceptance: nested outline order, anchors, empty states and existing section-level navigation remain stable.

### B-04 Markdown-like Checklist Expansion

- Source: `apps/web/src/features/docs/importer/parsers/markdown-like/document/state.ts`.
- Define multiline checklist item syntax and whether nested checklist items are supported. Do not change IDs independently of parser grammar.
- Acceptance: positive/negative fixtures, source-line diagnostics, stable IDs and bilingual authoring documentation.

### B-11 Collection Folder Depth Limit Only Warns

- Source: `apps/web/src/features/docs/importer/collection-directory.ts`.
- A folder deeper than three levels reports an issue, but scanning still recurses and builds deeper nodes.
- Decide whether the limit rejects the source or truncates safely; do not silently import a partial tree.

### B-12 Directory Import Requires An Overridden Position

- Source: `apps/web/src/features/docs/importer/validation.ts`.
- Directory sources require integer `meta.position`, which the numeric directory prefix then overrides.
- Remove the redundant requirement or document why it remains; cover files with and without explicit position.

### B-14 Cross-Locale Collection Replace Shares Node Keys

- Source: `packages/db/src/docs/import.ts`.
- `nodeKey` is shared across locales, so a single-locale `--replace` that shrinks the tree may deactivate nodes the other locale still needs.
- Acceptance: real bilingual content, single-locale shrink, rollback, folder labels and unchanged behavior for the other locale. This is the remaining B-06 acceptance risk, not a duplicate second feature.

### B-16 Music Player Remaining Controls

- Source: `packages/music/src/react/music-player/components/music-player-floating.tsx`.
- `nextRequested` and `previousRequested` still need player entry points. Seek is already wired to the expanded playlist slider; repeat is a Settings preference.
- Default speed is still a 1x lock rather than a stored default-speed preference.
- Do not describe controls as shipped until the real UI and browser behavior are accepted.

### B-18 Music Pipeline Follow-Ups

- Sources: `packages/music/src/cli/import.ts`, `packages/music/src/react/music-player/`, `packages/music/src/adapters/media-store.ts`.
- Mirror reuse reads each whole file for SHA-256; import time scales with library size.
- Tracks imported before duration persistence need a re-import to populate missing durations.
- Geometry hooks and the floating player's real playback, pointer capture, viewport measurement and navigation behavior still require browser-level acceptance; jsdom geometry is not real layout evidence.
- Core/db `node:test` and web/package Vitest runners are intentionally accepted; runner unification is not a required fix.

### B-21 Web Music Authoring Follow-Ups

- Sources: `packages/music/src/application/`, `packages/music/src/adapters/`, `packages/music/src/react/settings/`.
- Media reclamation requires `pnpm music:cleanup --apply` while no writer is active; that precondition is an operator promise, not a lock. Interrupted `.upload.tmp` files are not automatically reclaimed.
- Uploads have no resume, chunking or transcoding; the 128 MB cap remains hard.
- Each edit is an independent transaction with later-write-wins behavior and no stale-tab/concurrency guard.
- Track order is shared across libraries, with arrow controls only.
- The admin read returns every track and membership; paging or server-side filtering is needed past a few hundred rows.

### B-22 Music Metadata Recognition

- Sources: `packages/music/src/adapters/audio-inspection.ts`, `packages/music/src/cli/import.ts`.
- Improve recognition for missing artists and titles that glue performers to the track title. Candidate rules must be reviewable and opt-in because they change displayed metadata.
- NetEase imports already read container metadata correctly; older rows may need re-upload rather than a heuristic rewrite.
- Decide whether the currently unused title/artist PATCH fields remain part of the API after recognition improves.

### B-23 Same-Song Detection Beyond Exact Bytes

- Sources: `packages/music/src/adapters/prisma/upload.ts`, `packages/music/src/domain/manifest-builder.ts`, `packages/music/src/cli/import.ts`.
- Exact bytes deduplicate by content hash. Similar-title/duration hints deliberately do not merge rows.
- Add an audio-fingerprint strategy only with decode, storage and review surfaces.
- Fold byte-identical manifest entries into one key plus memberships, and consider a one-off scan of existing rows rather than upload-only hints.

### B-24 Merge Rows Confirmed To Be One Song

- Sources: `packages/music/src/adapters/prisma/upload.ts`, `packages/music/src/react/settings/`.
- Add a human-confirmed merge plan that preserves the keeper, unions memberships without duplicates, handles active state and leaves the removed row's file for cleanup.
- Keep duplicate detection in a browser-safe pure module rather than importing the Prisma-backed package barrel into client code.

### B-25 Music Import-Boundary Lint

- Sources: `packages/music/tsconfig.src.json`, `docs/decisions/{en,zh}/music-package-boundaries.md`.
- Enforce layer imports mechanically: domain/ports stay pure, application does not bypass the allowed orchestration boundary, and host code uses package exports/assembly/stubs.
- Current compilation and review do not replace the deferred lint guard.

### B-26 Account Section Contribution Primitive

- Sources: `apps/web/src/features/settings/account/`, `apps/web/src/features/settings/page/settings-page-content.tsx`.
- Move the remaining special-cased account section onto `SettingsSectionContribution` with an owner-gated server loader.
- Remove the dedicated branch and reserved ID only after parity and authorization tests pass.

### B-27 New-Module Scaffold

- Sources: `packages/music/`, `apps/web/src/mount/`.
- Codify the layered exports, boundary tsconfigs, ports/assembly/registration seams and mount contribution wiring as a copyable scaffold.
- Do not scaffold a second copy with different boundary rules.

## Deferred

### B-07 Additional Code Palettes

- Source: `apps/web/src/features/docs/code-highlighting/palette.ts`.
- Current palettes and the eye-comfort override are sufficient. Add palettes only for a named UX need with matching light/dark Shiki themes.

### B-17 Unmanaged Collection Item Index

- Source: `packages/db/prisma/schema.prisma` (`DocsCollectionItem`).
- `docs_collection_items_collectionId_idx` exists in the database but is not declared in Prisma. Decide separately whether to drop it in a standalone migration or restore it to the schema; do not hide the change inside an unrelated migration.

### B-28 Roadmap Persistent Atlas Content

- Sources: `docs/decisions/{en,zh}/roadmap-integration-surface.md`, `apps/web/src/features/atlas/atlas-registry.ts`.
- Roadmap storage, project surfaces, owner writing, Settings import and current board UI are delivered. The remaining deferred capability is project-scoped persistent Atlas content and its authoring model; Atlas currently remains static.
- Preserve the package export, host assembly and controlled migration boundaries. Votes/comments and unrelated collaborative features are not implicitly reopened.
- Implementation history is in the September Roadmap records and the 2026-11-29 import/style completion records; it is not duplicated here.

### B-30 Roadmap Entry Audit Trail

- Source: `packages/roadmap/src/react/roadmap-detail-modal.tsx`.
- Deferred upgrade from the lightweight timestamp-derived activity feed to a transactional `RoadmapEntryActivity` event stream.
- Requires schema, atomic writes, a read port/endpoint and UI acceptance; defer until collaborative auditing is a real requirement.

### B-31 Pricing Adapter Consolidation

- Sources: `packages/dashboard/src/adapters/local/pricing-temporary.ts`, `pricing-commandcode.ts`, `pricing-schedule.ts`.
- Consolidate static fallback rates, CommandCode catalog discovery and peak/off-peak policy without changing the versioned Managed Billing recovery contract.
- Keep official API-equivalent USD separate from recorded, subscription and third-party costs.

### B-32 Model Quota Reset Cycle And Safe Probe Boundary

- Source: `apps/web/src/features/operations/`, Dashboard settings/domain.
- An initial quota-reset implementation arrived with `1ed1efc` and was removed with the independent Operations page in `27c573b`. It is not part of the current Server Operations modal.
- Future reset schedules belong to Dashboard with low-frequency Settings configuration. Evaluate whether any upstream quota probe is safe under account, ToS and credential constraints before implementation.
- Record the four-surface IA boundary in a decision if this work is activated.

## Review

### B-15 Article Tag Contract Placeholder

- Sources: `apps/web/src/features/docs/shared/types.ts`, `packages/db/src/docs/types.ts`, `apps/web/src/features/docs/home/components/docs-home-list-item.tsx`.
- Optional `tags?: string[]` exists without a data model, query or renderer. Decide whether to implement tags or remove the placeholder; the home row currently uses `eyebrow`.

### B-33 `music:check-*` Compatibility Aliases

- Source: root `package.json`.
- Formerly numbered B-28 in the Music follow-ups; B-28 remains Roadmap because existing decisions already use that reference.
- Decide whether `music:check-core` and `music:check-adapter` still earn their keep now that workspace tests are aggregated. Remove only after external documentation and workflows no longer depend on them.

## Closed Records And Corrections

These are pointers to completed work, not open backlog entries:

- B-01 mock Home: removed by `cbf4f09`; the locale root redirects to Docs until a separately approved Home design exists.
- B-05 structured blocks: tables, equations and inline math are implemented; see `docs/finish-task/2026-11-15-docs-contract-consolidation-and-handoff.md` and the Docs import completion record.
- B-06 collection import: directory preview/confirm and real replace flows are delivered; the remaining cross-locale risk is B-14.
- B-13 preview statuses: `renamed` and `removed` are implemented in `packages/db/src/docs/import.ts`; no open redundant-status TODO remains.
- B-09 Style Lab: retired; do not restore the route or generated examples.
- B-20 Music library management and B-29 arbitrary-value styling: closed in their September completion records.

## Execution Order

1. Confirm one item's current source and acceptance boundary.
2. Implement one item or review surface at a time and record actual verification.
3. Convert completed source TODOs to `history:` notes during source cleanup.
4. Archive the task record once its outcome is documented; transfer any remaining operational acceptance to `NEXT.md` or the active operations list.
