> **归档说明（2026-11-29）**：原文恢复自 `archive/design-system-v2-2026-11-21`（`8d921b5`）的 `docs/research/design-system-v2-baseline/05-stage-0.5-mobile-responsive-fix-list.md`。
> 该实验未进入主线，后续 Web Frontend v2（`b485a05`）已取代其方向。本次仅回收文字报告，未恢复代码、截图、metrics JSON 或脚本。
> 正文中的路径、链接、截图引用与结论仅反映当时实验，不代表当前实现。

---

# Stage 0.5 Independent Mobile & Responsive Fix Checklist

> **Stage 0.5 Scope Boundary**: This checklist covers **ONLY** expanded mobile/tablet viewport probing, mobile layout adaptation, and fixing pre-existing responsive, overflow, layering, and touch-interaction defects discovered during Stage 0 baseline capture (`04-visual-baseline-screenshots.md`, `#18`) and Stage 0.5 read-only audits (`#26` CSS/layout, `#27` interactive/UX). It explicitly **excludes** any new theme system, Design Lab tokens, visual rebranding, or large-scale styling migration (reserved for Stage 1+).

---

## P0 — Critical / Blocking Defects

### P0-1. `/[locale]/about/activity` Horizontal Page Overflow on Mobile (`+242px`)
- **Severity**: `P0`
- **Affected Pages / Routes**: `/[locale]/about/activity` (`/zh/about/activity`, `/en/about/activity`)
- **Related Source Files**:
  - `apps/web/src/features/about/activity.tsx:80` (`ActivityCalendar` uses `min-w-[36rem]`)
  - `apps/web/src/features/about/activity.tsx:320-348` (`<section className="grid ...">` contains direct child `<div>` without `min-w-0`, wrapping `<div className="mt-6 overflow-x-auto ...">`)
- **Reproduction Steps**:
  1. Open `/zh/about/activity` at `390x844` (or `320x568`, `375x667`).
  2. Measure `document.documentElement.scrollWidth - window.innerWidth`.
  3. **Observed**: CSS Grid item default `min-width: auto` causes the parent column to expand to `36rem` (`576px`), producing `+242px` document horizontal overflow on `390px` viewports instead of scrolling inside `.overflow-x-auto`.
- **Measurable Acceptance Tests**:
  - **Playwright**: At `320x568`, `375x667`, `390x844`, and `430x932`, assert `document.documentElement.scrollWidth <= window.innerWidth` (`horizontalOverflowPx === 0`).
  - **Playwright**: Assert both GitHub and Blog calendar scroll containers (`overflow-x-auto`) stay constrained to container width (`el.clientWidth <= window.innerWidth`) while horizontally scrollable when content exceeds width (`el.scrollWidth > el.clientWidth`).

### P0-2. `SiteHeader` & `MobileSiteHeader` Dead Search Buttons, Unscrollable Drawer & Missing Menu Accessibility
- **Severity**: `P0`
- **Affected Pages / Routes**: All `[locale]` routes using `AppShell` / `SiteHeader`
- **Related Source Files**:
  - `apps/web/src/components/layouts/site-header.tsx:171, 277-291, 314-320`
  - `apps/web/src/components/layouts/site-header-mo.tsx:30-38`
- **Reproduction Steps**:
  1. On desktop (`>=1024px`) or inside the mobile drawer (`<768px`), click the Search `<button>` (`actions.search`). **Observed**: No `onClick` handler or command-palette modal exists; at `768px–1023px` the desktop search button disappears completely (`lg:inline-flex`).
  2. At `320x568` or `375x667` (or landscape mobile), tap the `Menu` button (`site-header.tsx:314-320`). **Observed**: `MobileSiteHeader` renders inside `fixed inset-x-0 top-0` `<header>` without `max-h` or `overflow-y-auto`, clipping lower nav groups and the theme toggle off-screen; menu toggle lacks `aria-expanded` / `aria-controls` and minimum touch-target sizing.
- **Measurable Acceptance Tests**:
  - **Vitest (Testing Library)**: Menu toggle sets `aria-expanded` (`false` -> `true`) and references drawer via `aria-controls`; search trigger either invokes a wired action/route/input focus or is intentionally disabled/hidden until Stage 1 search dialog implementation (never an unresponsive dead button).
  - **Playwright**: At `320x568` and `390x844`, open mobile menu and assert drawer height fits `<= 100dvh - navbarHeight` with `overflow-y: auto` when overflowing, and the bottom-most theme/language control is clickable (`scrollIntoViewIfNeeded()` + `click()` succeeds without clipping).

---

## P1 — High / Layout & Interaction Broken

### P1-1. Dashboard Model Matrix Sticky Column Overflow & Fixed-Height Control Clipping on Mobile
- **Severity**: `P1`
- **Affected Pages / Routes**: `/[locale]/dashboard` (with populated `models` & `daily` data)
- **Related Source Files**:
  - `packages/dashboard/src/react/dashboard.css:142, 203-210, 213-220`
  - `packages/dashboard/src/react/sections/overview/model-heatmap.tsx`
  - `packages/dashboard/src/react/sections/overview/model-distribution-panel.tsx:111`
- **Reproduction Steps**:
  1. Render `/zh/dashboard` in steady state (non-empty `TokenDashboardData`) at `320x568`, `375x667`, or `390x844`.
  2. Switch Overview analysis view to Model Matrix (`heatmap`). **Observed**: `.dashboard-matrix-header` / `.dashboard-matrix-row` lock column 1 (`rowheader`) at `240px` (`dashboard.css:204`), leaving almost zero visible viewport width for date columns on `320px–390px`.
  3. In `.dashboard-analysis-header`, `.dashboard-analysis-controls` wraps to 2+ lines at `320px–375px` while `@media (max-width: 767px)` fixes `height: 64px` (`dashboard.css:218`), clipping/overlapping wrapped segmented controls.
  4. In `ModelDistributionPanel`, the right-side metric `w-28 shrink-0 whitespace-nowrap` (`112px`, `model-distribution-panel.tsx:111`) crowds model names on `320px–375px`.
- **Measurable Acceptance Tests**:
  - **Playwright**: Render populated Dashboard fixture at `320x568` and `390x844`: assert `horizontalOverflowPx === 0`, `.dashboard-analysis-controls` children do not overlap (`rectA.bottom <= rectB.top` across wrapped rows) or clip (`scrollHeight <= clientHeight`), and matrix date cells retain measurable visible viewport width beside sticky `rowheader`.
  - **Vitest / CSS check**: Verify `@media (max-width: 767px)` uses fluid `min-height` / `height: auto` for `.dashboard-analysis-controls` and responsive first-column width (`<= 140px`) for `.dashboard-model-matrix`.

### P1-2. `MusicPlayerFloating` Mobile Bottom Bar Overlap, Unbounded Expanded Height & Sub-44px Touch Targets
- **Severity**: `P1`
- **Affected Pages / Routes**: All `[locale]` routes except `MUSIC_HIDDEN_ROUTE_PREFIXES` (`/settings`, `/docs/import-preview`)
- **Related Source Files**:
  - `packages/music/src/react/music-player/components/music-player-floating.tsx:208-217`
  - `packages/music/src/react/music-player/components/player-compact.tsx:138-160`
  - `packages/music/src/react/music-player/components/player-expanded.tsx:122-146`
  - `apps/web/src/styles/layout.css:5-8`
- **Reproduction Steps**:
  1. Open `/zh/docs`, `/zh/docs/[slug]`, or `/zh/about` at `390x844` or `320x568`. **Observed**: Fixed mobile bottom bar (`music-player-floating.tsx:208-216`) covers bottom prose/cards/links because `.app-main` has no bottom clearance while floating player is active. (In `zh-docs-article--light--mobile.png`, the compact bar + error banner directly occlude article lines.)
  2. Expand playlist (`PlayerExpanded`) on short viewports (`320x568` or `<= 600px` height) with multiple tracks. **Observed**: Panel has no `max-h` cap against `SiteHeader`.
  3. Inspect rate button (`py-0.5`) and list-toggle / close buttons (`h-7 w-7`, 28x28px): all fall well below 44x44px touch targets.
- **Measurable Acceptance Tests**:
  - **Playwright**: At `320x568` and `390x844`, scroll to bottom of `/zh/docs` and `/zh/docs/[slug]` and assert bottom-most interactive link/footer text is not occluded by `[data-music-player]` / floating bar bounding box.
  - **Playwright**: Expand playlist at `320x568` with >= 10 tracks; assert expanded card `top >= navbarBottom` and fits within `window.innerHeight`.
  - **Playwright / Vitest**: Assert touch-action controls in mobile `PlayerCompact` / `PlayerExpanded` have >= `36px`–`44px` hit box (`getBoundingClientRect()`).

### P1-3. `DocsReferenceShell` Hides Series Sidebar & Article Outline Below `1024px` With No Mobile Fallback
- **Severity**: `P1`
- **Affected Pages / Routes**: `/[locale]/docs/[slug]`, `/[locale]/docs/series/[collectionSlug]/[articleSlug]`, `/[locale]/notes/[slug]`
- **Related Source Files**:
  - `apps/web/src/styles/layout.css:49-79, 147-161, 199-214`
  - `apps/web/src/features/docs/article/docs-article-feature.tsx:26-45`
  - `apps/web/src/features/docs/shared/components/docs-article-sidebar.tsx`
  - `apps/web/src/features/docs/shared/components/docs-article-right-rail.tsx`
- **Reproduction Steps**:
  1. Open a standalone doc or series doc at `390x844` or `768x1024` (and `1024px–1800px` for outline right rail).
  2. **Observed**: At `<= 1023px`, `.page-shell-docs-reference-sidebar` and `.page-shell-docs-reference-aside` are `display: none` (`layout.css:206-209`) with no mobile/tablet drawer or outline toggle, leaving series chapter navigation and article heading outline unreachable. (Between `1024px` and `1800px`, `.page-shell-docs-reference-aside` is also hidden via `layout.css:147-155` without an inline/popover fallback.)
- **Measurable Acceptance Tests**:
  - **Playwright**: At `390x844` and `768x1024` on `/zh/docs/series/...`, verify a visible outline/chapter toggle opens an accessible navigation drawer/popover containing the series links and outline anchors, and closes on `Escape` or link selection.

### P1-4. `DocsArticleBody` Top Back/Reading-Meta Row Squeezes & Wraps Mid-Phrase on Mobile
- **Severity**: `P1`
- **Affected Pages / Routes**: `/[locale]/docs/[slug]`, `/[locale]/docs/series/[collectionSlug]/[articleSlug]`, `/[locale]/notes/[slug]`
- **Related Source Files**:
  - `apps/web/src/features/docs/shared/components/docs-article-body.tsx:45-59`
- **Reproduction Steps**:
  1. Open `/zh/docs/[slug]` at `390x844` or `320x568` (observed directly in `zh-docs-article--light--mobile.png`).
  2. **Observed**: Parent `<div className="mb-5 flex items-center justify-between gap-4">` lacks wrapping/alignment rules, causing `← 返回文章列表` to wrap the trailing character `表` onto line 2 and `全文 1929 字 · 预计 7 分钟阅读` to wrap `读` onto line 2.
- **Measurable Acceptance Tests**:
  - **Playwright**: At `320x568` and `390x844`, assert `backToList` link and `readingMeta` wrap cleanly as intact groups (`flex-wrap` or stacked rows) without mid-phrase orphan character wrapping and with vertical separation if wrapped.

### P1-5. `SettingsShell` Breakpoint Mismatch (`1023px` CSS vs `1024px` Tailwind `lg`) & Missing Tablet/Mobile Section Jump Nav
- **Severity**: `P1`
- **Affected Pages / Routes**: `/[locale]/settings`
- **Related Source Files**:
  - `apps/web/src/styles/layout.css:216-228`
  - `apps/web/src/features/settings/page/settings-page-content.tsx:150-186`
- **Reproduction Steps**:
  1. Open `/zh/settings?section=music` at `390x844`, `768x1024`, and `1023x900`.
  2. **Observed**: CSS hides `.page-shell-settings-sidebar` at `max-width: 1023px` (`layout.css:222-224`) while `SettingsPageContent` switches single-section (`hidden lg:block`) vs stacked-all (`lg:hidden`) at Tailwind `lg` (`1024px`). On `<1024px`, all sections stack vertically with no sticky/pill section jump nav, ignoring `?section=music` scroll/focus targeting.
- **Measurable Acceptance Tests**:
  - **Playwright**: Test boundary widths `1023x900` and `1024x900` to confirm no dual-rendered or missing navigation state; at `390x844` and `768x1024`, assert `?section=music` either renders compact section jump tabs or scrolls/focuses the requested section cleanly.

### P1-6. `RoadmapDetailModal` Missing Mobile Prev/Next Navigation & Background Scroll Leak
- **Severity**: `P1`
- **Affected Pages / Routes**: `/[locale]/roadmap`, `/[locale]/roadmap?surface=atlas`
- **Related Source Files**:
  - `packages/roadmap/src/react/roadmap-detail-modal.tsx:444-500`
- **Reproduction Steps**:
  1. Open `/zh/roadmap` at `390x844` or `768x1024` and tap any card to open `RoadmapDetailModal`.
  2. **Observed**: (a) The Prev/Next/`+` floating rail uses `hidden ... lg:flex` (`roadmap-detail-modal.tsx:467`), leaving mobile/tablet touch users without visible Prev/Next controls. (b) Portal backdrop does not lock `document.body` scroll, allowing touch-drag/wheel on backdrop or modal bounds to scroll the underlying board.
- **Measurable Acceptance Tests**:
  - **Vitest / Playwright**: When modal opens, `document.body` scroll is locked (`overflow: hidden` or equivalent) and restored cleanly on `Escape`/close.
  - **Playwright**: At `390x844` and `768x1024`, Prev/Next entry controls are visible and switch active entry inside the modal without horizontal overflow.

### P1-7. `DashboardImportDialog` Mobile Fixed Close Button Collision
- **Severity**: `P1`
- **Affected Pages / Routes**: `/[locale]/dashboard` (owner import modal)
- **Related Source Files**:
  - `packages/dashboard/src/react/dashboard.css:267-275`
- **Reproduction Steps**:
  1. Open Dashboard Import dialog as owner at `390x844` or `320x568` and scroll dialog content.
  2. **Observed**: `.dashboard-import-close` is `position: fixed; top: calc(var(--navbar-height, 64px) + 36px); right: 36px` (`dashboard.css:273`) while `.dashboard-import-main > header` only reserves `padding-right: 24px` (`dashboard.css:274`), allowing header text and scrolled body content to overlap behind/under the close button.
- **Measurable Acceptance Tests**:
  - **Playwright**: At `320x568` and `390x844`, open ImportDialog and verify close button bounding box does not intersect header title text initially or after scrolling `.dashboard-import-dialog`.

---

## P2 — Medium / Polish, Consistency & Edge Cases

### P2-1. `/[locale]/notes` Unhelpful Empty State Canvas
- **Severity**: `P2`
- **Affected Pages / Routes**: `/[locale]/notes` (when 0 published notes exist, observed in Stage 0 `zh-notes--*` screenshots)
- **Related Source Files**:
  - `apps/web/src/features/notes/index.tsx:20-35`
- **Reproduction Steps**:
  1. Visit `/zh/notes` when `page.groups.length === 0`.
  2. **Observed**: Only `<h1 className="sr-only">` renders inside an empty `<div>`, leaving the entire viewport visually blank above the fold.
- **Measurable Acceptance Tests**:
  - **Vitest / Playwright**: When `page.groups` is empty, render a localized empty-state message/card (preserving no-`。` Chinese UI copy convention) on both desktop and mobile (`390x844`).

### P2-2. Docs Fixed Sidebar Drift Above `1800px` & `100vh` Mobile Browser Bar Jump
- **Severity**: `P2`
- **Affected Pages / Routes**: `/[locale]/docs/[slug]`, `/[locale]/docs/series/...`, `/[locale]/settings`, shell containers
- **Related Source Files**:
  - `apps/web/src/styles/layout.css:2, 6, 21, 53, 120, 147, 194`
  - `apps/web/src/app/globals.css:33`
  - `apps/web/src/features/settings/page/settings-page-content.tsx:130`
  - `apps/web/src/features/docs/shared/components/docs-article-sidebar.tsx:88`
  - `apps/web/src/features/docs/importer/components/import-preview-feature.tsx:30`
- **Reproduction Steps**:
  1. On `1920x1080` (`>1800px`), open a series article: `.page-shell-docs-reference` centers via `margin: 0 auto` (`max-width: var(--docs-shell-max-width)`), while `.page-shell-docs-reference-sidebar` pins to `left: 24px` (`layout.css:53`), drifting away from the shell column.
  2. On mobile browsers with dynamic address bars, `100vh` rules clip or jump vertically vs `100dvh`.
- **Measurable Acceptance Tests**:
  - **Playwright**: At `1920x1080`, sidebar left edge aligns consistently with the docs shell coordinate system without colliding with column 2; mobile shell uses `100dvh` / `min-h-dvh`.

### P2-3. `z-index` Stacking Tie (`z-50` / `z-40`) Across Header, Modals, Pickers & Toasts
- **Severity**: `P2`
- **Affected Pages / Routes**: All routes (overlays, modals, toasts)
- **Related Source Files**:
  - `apps/web/src/components/layouts/site-header.tsx:171, 222` (`z-50`)
  - `packages/roadmap/src/react/roadmap-detail-modal.tsx:455` (`z-50`)
  - `packages/roadmap/src/react/roadmap-toolbar.tsx:185` (`z-50`)
  - `packages/dashboard/src/react/dashboard.css:279` (`z-50`)
  - `apps/web/src/features/docs/article/docs-import-success-toast.tsx:50` (`z-40`)
- **Reproduction Steps**:
  1. Trigger `DocsImportSuccessToast` (`z-40`) alongside `SiteHeader` (`z-50`) or open `RoadmapDetailModal` (`z-50`) with a header dropdown open.
  2. **Observed**: Modals, toasts, and navbar share `z-50` (DOM order wins arbitrarily) while import toast is below navbar (`z-40`).
- **Measurable Acceptance Tests**:
  - **CSS / Playwright**: Establish deterministic z-index tiers (header < dropdown/toast < modal < popover/top-layer) and verify `RoadmapDetailModal` + toasts stack above `SiteHeader`.

### P2-4. `ProjectPicker` Touch Blur Race, Nested `<main>` Landmarks & `whitespace-nowrap` Select Options
- **Severity**: `P2`
- **Affected Pages / Routes**: `/[locale]/dashboard` (import modal), `/[locale]/about`, `/[locale]/about/activity`, `/[locale]/settings`
- **Related Source Files**:
  - `packages/dashboard/src/react/imports/project-picker.tsx:50-52` (`onBlur` closes menu when touch sets `relatedTarget === null`)
  - `apps/web/src/features/about/index.tsx:16` & `apps/web/src/features/about/activity.tsx:294` (nested `<main>` inside `AppShell`'s `<main>`)
  - `apps/web/src/features/settings/docs/components/docs-select.tsx:128`, `packages/music/src/react/settings/music-select.tsx:127`, `music-multi-select.tsx:119` (`whitespace-nowrap` on narrow `320px` options)
- **Reproduction Steps**:
  1. On touch viewport (`hasTouch: true` in Playwright), open `ProjectPicker` and tap an option; `onBlur` with `relatedTarget === null` races option click.
  2. Inspect accessibility landmark tree on `/zh/about` and `/zh/about/activity`: two nested `<main>` elements exist.
  3. Open select menus at `320px` width with long option labels: `whitespace-nowrap` clips/overflows instead of truncating.
- **Measurable Acceptance Tests**:
  - **Vitest (Testing Library) / Playwright**: Touch-enabled tap selects `ProjectPicker` option reliably; `/[locale]/about` and `/[locale]/about/activity` expose exactly one `<main>` landmark; select options truncate cleanly within viewport width at `320px`.

---

## Expanded Mobile & Tablet Probing Matrix (Post-Stage 0 Commit)

Run `capture-design-baseline.mjs` (plus interactive mobile checks) across these target viewports after Stage 0 commits and again to verify Stage 0.5 fixes:

| Viewport | Class / Breakpoint Target | Primary Checks |
|---|---|---|
| `320x568` | Small phone (iPhone SE) | Horizontal overflow (`<=0px`), mobile header menu scrollability, `DocsArticleBody` meta row wrapping, Dashboard matrix & wrapped analysis controls, select truncation, ImportDialog close button |
| `375x667` | Compact phone (iPhone 8 / SE3) | Mobile nav drawer height + bottom theme toggle reachability, Music player compact/expanded max-height, `ProjectPicker` touch tap |
| `390x844` | Modern phone (baseline mobile) | All Stage 0 routes + `/notes` empty state + `/about/activity` overflow = `0px` + bottom music bar non-occlusion |
| `430x932` | Large phone (Pro Max) | Mobile player bar proportions, Roadmap single-column cards & modal Prev/Next visibility |
| `768x1024` | Tablet portrait (`md` boundary) | Desktop inline header without search (`lg:inline-flex` hidden!), Settings stacked mode jump nav, Docs sidebar/outline fallback drawer, Roadmap modal Prev/Next |
| `1023x900` | CSS `@media (max-width: 1023px)` seam | Verify exact match with JS `lg:` (`1024px`) on Settings sidebar/content & Docs shells (no missing/duplicate panels) |
| `1024x900` | Tablet landscape / small desktop (`lg`) | Settings two-column switch, Docs shell transition, Roadmap modal side rail (`lg:flex`) |

---

## Empirical Stage 0.5-Before Probe Findings (#50)

Recorded from `docs/research/design-system-v2-baseline/stage-0.5/before/_mobile-probe-metrics.json` (56 matrix checks, 0 console/page/HTTP errors) and BEFORE visual inspection:

1. **Duplicate `<main>` Landmarks (`mainLandmarkCount: 2`)**: Confirmed across all 7 viewports on `/zh/docs` in addition to `/zh/about` and `/zh/about/activity` (`/zh/docs/series/...`, `/zh/notes`, `/zh/roadmap`, `/zh/dashboard`, `/zh/settings` = `1`).
2. **`/zh/about/activity` Mobile Overflow Progression**: Measured `+312px` at `320px`, `+257px` at `375px`, `+242px` at `390px`, and `+202px` at `430px` (`0px` at `768px+`); at `320x568`, even the unavailable placeholder container stretched to `632px`.
3. **`ModelHeatmap` Zero Visible Date Columns at `320px`**: `.dashboard-model-matrix` sticky `rowHeaderWidth = 240px` exceeded `.dashboard-analysis-viewport` (`232px` at `320x568`), yielding `visibleDateColumnsWidth = 0px` at `320px` and `62px` (~2 columns) at `390px`. At `320px`, `zh-dashboard--w320.png` also showed timestamp `"数据更新: 2026-11-13 23:59"` wrapping onto 2 lines and KPI `"Cache ..."` detail truncation.
4. **Music Player Library Chip Clipping & Minimized Orb Collision**: On `PlayerExpanded` at `320x568`, library filter tabs (`PlayerLibrarySwitcher`) clipped `"Design Focu..."`; minimized `N` orb overlapped `"仪表盘"`/`"关于"` in `320px` mobile nav drawer (`scrollHeight: 583px > 568px`) and `"文档语言"` label on `Settings` at `1023px`.
5. **`RoadmapDetailModal` Missing Mobile Close (`X`) Control**: On `<1024px` (`390x844`), in addition to hidden Prev/Next (`hidden lg:flex`) and `bodyOverflow: "visible"`, the modal card provided no visible Close (`X`) button, forcing touch users to tap the narrow backdrop strip.
