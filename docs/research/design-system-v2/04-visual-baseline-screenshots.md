> 2026-11-29 链接勘误：当前未保留或位于私有临时区的历史证据链接已改为纯文本；原始路径仅用于历史定位。

> **归档说明（2026-11-29）**：原文恢复自 `archive/design-system-v2-2026-11-21`（`8d921b5`）的 `docs/research/design-system-v2-baseline/04-visual-baseline-screenshots.md`。
> 该实验未进入主线，后续 Web Frontend v2（`b485a05`）已取代其方向。本次仅回收文字报告，未恢复代码、截图、metrics JSON 或脚本。
> 正文中的路径、链接、截图引用与结论仅反映当时实验，不代表当前实现。

---

# Visual & Interactive Baseline Screenshots (Stage 0 Freeze)

## 1. Capture Environment & Isolated Synthetic Methodology

- **Branch**: `refactor/design-system-v2`
- **Capture Script**: `scripts/capture-design-baseline.mjs`
- **Machine Metrics Log**: `docs/research/design-system-v2-baseline/screenshots/_metrics.json`
- **Captured Timestamp**: `2026-11-13T15:19:57.841Z` (`84` PNG screenshots total, `0` failed HTTP responses, `0` console/page errors)
- **Runtime**: Next.js `16.4.3` dev server (`next dev -p 3001`), Playwright `1.65.0`, Chromium `156.0.8078.4` (`headless: true`), with pre-capture route compile warmup so Next.js DevTools compiling indicators are absent from captured frames.
- **Database & Media Isolation (Zero `public` Schema Mutation, Zero PII)**:
  - `scripts/capture-design-baseline.mjs` creates/pushes an isolated PostgreSQL schema (`?schema=design_baseline`) and seeds deterministic anonymized showcase fixtures only inside `design_baseline` without touching `public`:
    - **Docs**: two bilingual standalone articles (`/zh/docs/baseline-architecture-overview`, `/zh/docs/baseline-token-guidelines`) and a two-chapter series (`/zh/docs/series/baseline-series/chapter-1-foundations`). A deterministic `640x320` placeholder PNG is written to a temporary `INCEPT_DOCS_MEDIA_DIR` and served cleanly (`200 OK`) via `/_docs-media/*.png`.
    - **Notes**: one synthetic bilingual note (`/zh/notes/baseline-design-note`) populating both `/zh/notes` and `/zh/notes/[slug]`.
    - **About & Writing Activity**: synthetic unlisted `about` article plus seeded `DocsPublicationEvent` rows populating the Writing Activity calendar.
    - **Roadmap & Atlas**: synthetic project `示例项目` (`Demo Project`) with a 4-column Roadmap board (`Reviewing` / `Planned` / `In Progress` / `Completed`) and a 3-column Capability Atlas board (`Planned` / `Evolving` / `Shipped`).
  - **Environment Isolation**: `INCEPT_DASHBOARD_HOME`, `INCEPT_DASHBOARD_CACHE_FILE`, and `INCEPT_DASHBOARD_IMPORTS_FILE` point to a fresh temporary directory with `INCEPT_SYNC_ENABLED=0`, and `GITHUB_ACTIVITY_TOKEN`, `GITHUB_ACTIVITY_ACCOUNT`, `GITHUB_ACTIVITY_REPOSITORY`, and `GITHUB_ACTIVITY_BOT_REPOSITORY` are cleared so SSR never reads local machine snapshots or external GitHub metrics.
  - **Client Route Fixtures (`page.route`)**:
    - `**/api/music/tracks` and `**/_music-media/**` serve deterministic synthetic tracks (`Ambient Signal 01`, `Ambient Signal 02`, `Surface Study 03` by `Incept Studio`) and a silent `audio/wav` buffer (`200 OK`), eliminating local audio `404` error trays.
    - `**/api/dashboard/usage*` supports two explicit states: a held request mode for archived `zh-dashboard-loading--*` skeleton captures and an immediate `200 OK` synthetic `TokenDashboardData` payload (`demo-model-alpha`, `demo-model-beta`, 14 daily points, 2 monthly points, `X-Incept-Dashboard-Role: guest`) for steady-state `zh-dashboard--*` captures.

### Theme Matrix Verification

Themes were applied prior to navigation via `addInitScript` (`localStorage`) and context cookies matching [`color-scheme-provider.tsx`](../../../apps/web/src/components/base/color-scheme-provider.tsx), [`use-eye-comfort-filter.ts`](../../../apps/web/src/hooks/use-eye-comfort-filter.ts), and [`use-docs-code-palette.ts`](../../../apps/web/src/hooks/use-docs-code-palette.ts), and verified post-hydration from `getComputedStyle(document.body)`:

| Theme Key | `localStorage` & Cookie Setup | Verified `<html>` State | Verified `body` `backgroundColor` / `color` |
| --- | --- | --- | --- |
| `light` | `incept-color-scheme=light`, `incept-eye-comfort-filter=false`, `incept-code-palette=vscode` | `class=""`, `style.colorScheme="light"`, `data-eye-comfort-filter="off"` | `rgb(255, 255, 255)` / `rgb(23, 23, 23)` |
| `dark` | `incept-color-scheme=dark`, `incept-eye-comfort-filter=false`, `incept-code-palette=vscode` | `class="dark"`, `style.colorScheme="dark"`, `data-eye-comfort-filter="off"` | `rgb(5, 5, 5)` / `rgb(245, 245, 245)` |
| `warm` | `incept-color-scheme=light`, `incept-eye-comfort-filter=true`, `incept-code-palette=vscode` | `class=""`, `style.colorScheme="light"`, `data-eye-comfort-filter="warm"` | `rgb(255, 250, 240)` / `rgb(23, 23, 23)` |

### Viewports Tested

- **Desktop (`desktop`)**: `1440x900`
- **Mobile (`mobile`)**: `390x844`
- **Wide Desktop (`wide1920`)**: `1920x1080` (for `DocsReferenceShell` right outline rail above `@media (max-width: 1800px)`)

---

## 2. Route Coverage Summary

- **Primary `zh` routes (Light / Dark / Warm × Desktop / Mobile)**:
  - `/zh/docs` (`DocsHomeFeature`, `WorkspaceShell`)
  - `/zh/docs/baseline-architecture-overview` (discovered standalone article, `DocsReferenceShell`, also `wide1920`)
  - `/zh/docs/series/baseline-series/chapter-1-foundations` (discovered series article, `DocsReferenceShell`, also `wide1920`)
  - `/zh/notes` (`NotesHomeFeature`, `SimpleShell`) and `/zh/notes/baseline-design-note` (discovered note detail)
  - `/zh/roadmap` (`RoadmapSurface`, `WorkspaceShell`)
  - `/zh/dashboard` — **Steady State** (`TokenDashboardPage` populated with KPI cards and 14-day trend bars)
  - `/zh/dashboard` — **Archived Loading State** (`zh-dashboard-loading--*`, captured with `/api/dashboard/usage*` intentionally held pending)
  - `/zh/about` (`AboutFeature`)
  - `/zh/about/activity` (`AboutActivityFeature`)
  - `/zh/settings?section=appearance` (`SettingsShell`, `appearance` section)
- **Additional route / state checks**:
  - `/zh/docs/reference` (`light` / `desktop`): confirmed redirect to `/zh/docs`.
  - `/zh/roadmap?surface=atlas` (`light` / `desktop`): confirmed Planning surface (`规划图`).
  - `/zh/settings?section=music` (`light`, `dark`, `warm` / `desktop`): confirmed Music settings panel and hidden floating player (`MUSIC_HIDDEN_ROUTE_PREFIXES`).
  - `/en/docs` (`desktop`, `mobile`), `/en/roadmap` (`desktop`), `/en/settings?section=appearance` (`desktop`) in `light` mode.
  - `/zh/about` interactive Music Floating Player playlist spot-check (`zh-about-music-player--{light,dark,warm}--desktop.png`, verified `expandedMusicPlayer: true`).

---

## 3. Observed Layout, Theme, Contrast & Visual Findings

### 3.1 Mobile Horizontal Overflow (`+242px`) on `/zh/about/activity`
- **Evidence**: `zh-about-activity--light--mobile.png`, `zh-about-activity--dark--mobile.png`, `zh-about-activity--warm--mobile.png`; `_metrics.json` reports `scrollWidth: 632` vs `innerWidth: 390` (`horizontalOverflowPx: 242`) across all 3 themes.
- **Visual & Source Cause**: Even when GitHub Activity renders its fallback panel (`GitHub 活动暂不可用`) and Writing Activity renders its seeded amber grid, the `390px` layout expands to `632px` and clips past the viewport edge. In [`apps/web/src/features/about/activity.tsx`](../../../apps/web/src/features/about/activity.tsx#L80), `ActivityCalendar` sets `min-w-[36rem]`, while the parent grid column at lines `320-321` lacks `min-w-0` to constrain the scrollable container.

### 3.2 Dashboard Steady State vs Archived Loading State (`zh-dashboard` & `zh-dashboard-loading`)
- **Steady-State Evidence**: `zh-dashboard--light--desktop.png`, `zh-dashboard--dark--desktop.png`, `zh-dashboard--warm--desktop.png`, `zh-dashboard--light--mobile.png`, `zh-dashboard--dark--mobile.png`, `zh-dashboard--warm--mobile.png`.
  - All 6 steady-state captures show `skeletonCount: 0` and `trendBarCount: 14`, rendering all 4 Overview KPI cards (`22.54M`, `28 会话`, `63.64%`, `$88.66`), `数据更新` timestamp, and the 14-bar `用量分析视图` trend chart cleanly in Light, Dark, and Warm modes.
  - **Strict-Mode Discovery**: Under `next dev` React Strict Mode when SSR has no local snapshot (`initialStatus === 'empty'`), [`use-dashboard-window.ts`](../../../packages/dashboard/src/react/hooks/use-dashboard-window.ts#L60) flips `refreshOnMount.current = false` on the first mount, Strict Mode cleanup aborts that fetch, and the second mount schedules a `60s` timer instead of retrying; clicking `立即刷新` (`.dashboard-refresh-button`) triggers steady state immediately.
- **Archived Loading Baseline**: `zh-dashboard-loading--light--desktop.png`, `zh-dashboard-loading--dark--desktop.png`, `zh-dashboard-loading--warm--desktop.png`, `zh-dashboard-loading--light--mobile.png`, `zh-dashboard-loading--dark--mobile.png`, `zh-dashboard-loading--warm--mobile.png` preserve the 4-card skeleton placeholder state cleanly for loading-transition regression reference.

### 3.3 Warm Mode Partial Styling & Cool-Tone Clashes
- **`DocsHomeAddCard` (`/zh/docs`, `/en/docs`)**: In `zh-docs--warm--desktop.png`, the `添加文档` card stays cool blue-gray against `#fffaf0` (`rgb(255, 250, 240)`) because [`docs-home-add-card.tsx`](../../../apps/web/src/features/docs/home/components/docs-home-add-card.tsx#L35) hardcodes cool slate gradients (`from-[#c6ced8] via-[#cad2dc] to-[#d4d4d9]`) with only `dark:` variants.
- **Roadmap Badges (`/zh/roadmap`)**: In `zh-roadmap--warm--desktop.png`, `--roadmap-lane-bg`, `--roadmap-card-bg`, and `--roadmap-priority-*` adapt to warm paper tones ([`theme.css`](../../../apps/web/src/styles/theme.css#L257-L281)), while `--roadmap-type-*` (`Feature Request`, `Improvement`, `Maintenance`) retain cool sky/indigo/blue light-mode tints.
- **Activity Heatmap Empty Cells (`/zh/about/activity`)**: In `zh-about-activity--warm--desktop.png`, empty cells and the `Less` legend swatch render hardcoded cool gray `bg-[#ebedf0]` ([`activity.tsx`](../../../apps/web/src/features/about/activity.tsx#L15)) over warm `#faf3e6` cards.
- **Settings Warm Code Palette Lock (`/zh/settings?section=appearance`)**: In `zh-settings-appearance--warm--desktop.png`, enabling eye-comfort mode correctly dims the `代码块配色` segmented control and shows the Rosé Pine Dawn lock notice.

### 3.4 `DocsReferenceShell` Breakpoints & Mobile Layout Behavior
- **`1440x900` vs `1920x1080` (`wide1920`)**: In `zh-docs-article--light--desktop.png` (`1440x900`), the right outline rail (`本页目录`) is hidden below `1800px` ([`layout.css`](../../../apps/web/src/styles/layout.css#L147-L155)). At `1920x1080` (`zh-docs-article--light--wide1920.png` and `zh-docs-series--dark--wide1920.png`), the fixed right TOC rail renders beside the article/series column.
- **Mobile (`390x844`) Docs & Series**: Below `1024px`, fixed series sidebars and outline rails hide cleanly (`zh-docs-article--light--mobile.png`) with `0px` horizontal overflow.

### 3.5 Floating Music Player Expanded Playlist & Mobile Overlay Collision
- **Expanded Playlist Spot-Check**: `zh-about-music-player--light--desktop.png`, `zh-about-music-player--dark--desktop.png`, and `zh-about-music-player--warm--desktop.png` verify `expandedMusicPlayer: true` in compact-bar mode by clicking `展开播放列表` (`Expand playlist`), rendering the 3-track synthetic queue (`列表 (3)`, `Synthetic Ambient`, `Design Focus`) cleanly without error banners.
- **Mobile Bottom Overlay Collision**: At `390x844` (e.g., `zh-dashboard--light--mobile.png`, `zh-docs-article--light--mobile.png`, `zh-about-activity--light--mobile.png`), the fixed bottom `PlayerCompact` bar spans nearly the full viewport width, overlapping bottom page text and colliding visually with the bottom-left Next.js DevTools `N` badge.

### 3.6 Cross-Cutting Shell & i18n Checks
- **Scrollbar Gutter & Header**: `scrollbar-gutter: stable` ([`globals.css`](../../../apps/web/src/app/globals.css#L28)) reserves `10px` on `<html>` across `1440px`, `390px`, and `1920px`. `SiteHeader` consistently measures `65px` tall.
- **Dark Mode Segmented Pill Contrast**: In `zh-roadmap--dark--desktop.png`, the active `路线图` pill (`--color-pill-active-bg`) still sits at subtle contrast against its dark recessed track (`--surface-recessed-bg`).
- **Notes List & Detail**: With synthetic note data seeded, `zh-notes--light--desktop.png` and `zh-note-detail--light--desktop.png` render cleanly (`0px` overflow); empty-state handling (`0` notes rendering `<h1 className="sr-only">` alone in `apps/web/src/features/notes/index.tsx:22`) remains tracked in Stage 0.5.

---

## 4. Screenshot Index (84 Files)

| File | Route Path | Theme | Viewport | HTTP | Body `background` | H-Overflow | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| zh-docs--light--desktop.png | /zh/docs | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-docs--dark--desktop.png | /zh/docs | dark | desktop (1440x900) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-docs--warm--desktop.png | /zh/docs | warm | desktop (1440x900) | 200 | rgb(255, 250, 240) | 0 | — |
| zh-docs--light--mobile.png | /zh/docs | light | mobile (390x844) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-docs--dark--mobile.png | /zh/docs | dark | mobile (390x844) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-docs--warm--mobile.png | /zh/docs | warm | mobile (390x844) | 200 | rgb(255, 250, 240) | 0 | — |
| en-docs--light--desktop.png | /en/docs | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | — |
| en-docs--light--mobile.png | /en/docs | light | mobile (390x844) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-docs-article--light--desktop.png | /zh/docs/baseline-architecture-overview | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-docs-article--dark--desktop.png | /zh/docs/baseline-architecture-overview | dark | desktop (1440x900) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-docs-article--warm--desktop.png | /zh/docs/baseline-architecture-overview | warm | desktop (1440x900) | 200 | rgb(255, 250, 240) | 0 | — |
| zh-docs-article--light--mobile.png | /zh/docs/baseline-architecture-overview | light | mobile (390x844) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-docs-article--dark--mobile.png | /zh/docs/baseline-architecture-overview | dark | mobile (390x844) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-docs-article--warm--mobile.png | /zh/docs/baseline-architecture-overview | warm | mobile (390x844) | 200 | rgb(255, 250, 240) | 0 | — |
| zh-docs-article--light--wide1920.png | /zh/docs/baseline-architecture-overview | light | wide1920 (1920x1080) | 200 | rgb(255, 255, 255) | 0 | Wide viewport (right TOC rail visible) |
| zh-docs-article--dark--wide1920.png | /zh/docs/baseline-architecture-overview | dark | wide1920 (1920x1080) | 200 | rgb(5, 5, 5) | 0 | Wide viewport (right TOC rail visible) |
| zh-docs-article--warm--wide1920.png | /zh/docs/baseline-architecture-overview | warm | wide1920 (1920x1080) | 200 | rgb(255, 250, 240) | 0 | Wide viewport (right TOC rail visible) |
| zh-docs-series--light--desktop.png | /zh/docs/series/baseline-series/chapter-1-foundations | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-docs-series--dark--desktop.png | /zh/docs/series/baseline-series/chapter-1-foundations | dark | desktop (1440x900) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-docs-series--warm--desktop.png | /zh/docs/series/baseline-series/chapter-1-foundations | warm | desktop (1440x900) | 200 | rgb(255, 250, 240) | 0 | — |
| zh-docs-series--light--mobile.png | /zh/docs/series/baseline-series/chapter-1-foundations | light | mobile (390x844) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-docs-series--dark--mobile.png | /zh/docs/series/baseline-series/chapter-1-foundations | dark | mobile (390x844) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-docs-series--warm--mobile.png | /zh/docs/series/baseline-series/chapter-1-foundations | warm | mobile (390x844) | 200 | rgb(255, 250, 240) | 0 | — |
| zh-docs-series--light--wide1920.png | /zh/docs/series/baseline-series/chapter-1-foundations | light | wide1920 (1920x1080) | 200 | rgb(255, 255, 255) | 0 | Wide viewport (right TOC rail visible) |
| zh-docs-series--dark--wide1920.png | /zh/docs/series/baseline-series/chapter-1-foundations | dark | wide1920 (1920x1080) | 200 | rgb(5, 5, 5) | 0 | Wide viewport (right TOC rail visible) |
| zh-docs-series--warm--wide1920.png | /zh/docs/series/baseline-series/chapter-1-foundations | warm | wide1920 (1920x1080) | 200 | rgb(255, 250, 240) | 0 | Wide viewport (right TOC rail visible) |
| zh-docs-reference--light--desktop.png | /zh/docs/reference | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-notes--light--desktop.png | /zh/notes | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-notes--dark--desktop.png | /zh/notes | dark | desktop (1440x900) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-notes--warm--desktop.png | /zh/notes | warm | desktop (1440x900) | 200 | rgb(255, 250, 240) | 0 | — |
| zh-notes--light--mobile.png | /zh/notes | light | mobile (390x844) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-notes--dark--mobile.png | /zh/notes | dark | mobile (390x844) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-notes--warm--mobile.png | /zh/notes | warm | mobile (390x844) | 200 | rgb(255, 250, 240) | 0 | — |
| zh-note-detail--light--desktop.png | /zh/notes/baseline-design-note | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-note-detail--dark--desktop.png | /zh/notes/baseline-design-note | dark | desktop (1440x900) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-note-detail--warm--desktop.png | /zh/notes/baseline-design-note | warm | desktop (1440x900) | 200 | rgb(255, 250, 240) | 0 | — |
| zh-note-detail--light--mobile.png | /zh/notes/baseline-design-note | light | mobile (390x844) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-note-detail--dark--mobile.png | /zh/notes/baseline-design-note | dark | mobile (390x844) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-note-detail--warm--mobile.png | /zh/notes/baseline-design-note | warm | mobile (390x844) | 200 | rgb(255, 250, 240) | 0 | — |
| zh-roadmap--light--desktop.png | /zh/roadmap | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-roadmap--dark--desktop.png | /zh/roadmap | dark | desktop (1440x900) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-roadmap--warm--desktop.png | /zh/roadmap | warm | desktop (1440x900) | 200 | rgb(255, 250, 240) | 0 | — |
| zh-roadmap--light--mobile.png | /zh/roadmap | light | mobile (390x844) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-roadmap--dark--mobile.png | /zh/roadmap | dark | mobile (390x844) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-roadmap--warm--mobile.png | /zh/roadmap | warm | mobile (390x844) | 200 | rgb(255, 250, 240) | 0 | — |
| zh-roadmap-atlas--light--desktop.png | /zh/roadmap?surface=atlas | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | — |
| en-roadmap--light--desktop.png | /en/roadmap | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-dashboard-loading--light--desktop.png | /zh/dashboard | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | Archived Loading State (skeleton) |
| zh-dashboard-loading--dark--desktop.png | /zh/dashboard | dark | desktop (1440x900) | 200 | rgb(5, 5, 5) | 0 | Archived Loading State (skeleton) |
| zh-dashboard-loading--warm--desktop.png | /zh/dashboard | warm | desktop (1440x900) | 200 | rgb(255, 250, 240) | 0 | Archived Loading State (skeleton) |
| zh-dashboard-loading--light--mobile.png | /zh/dashboard | light | mobile (390x844) | 200 | rgb(255, 255, 255) | 0 | Archived Loading State (skeleton) |
| zh-dashboard-loading--dark--mobile.png | /zh/dashboard | dark | mobile (390x844) | 200 | rgb(5, 5, 5) | 0 | Archived Loading State (skeleton) |
| zh-dashboard-loading--warm--mobile.png | /zh/dashboard | warm | mobile (390x844) | 200 | rgb(255, 250, 240) | 0 | Archived Loading State (skeleton) |
| zh-dashboard--light--desktop.png | /zh/dashboard | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | Steady State (skeleton=0, bars=14) |
| zh-dashboard--dark--desktop.png | /zh/dashboard | dark | desktop (1440x900) | 200 | rgb(5, 5, 5) | 0 | Steady State (skeleton=0, bars=14) |
| zh-dashboard--warm--desktop.png | /zh/dashboard | warm | desktop (1440x900) | 200 | rgb(255, 250, 240) | 0 | Steady State (skeleton=0, bars=14) |
| zh-dashboard--light--mobile.png | /zh/dashboard | light | mobile (390x844) | 200 | rgb(255, 255, 255) | 0 | Steady State (skeleton=0, bars=14) |
| zh-dashboard--dark--mobile.png | /zh/dashboard | dark | mobile (390x844) | 200 | rgb(5, 5, 5) | 0 | Steady State (skeleton=0, bars=14) |
| zh-dashboard--warm--mobile.png | /zh/dashboard | warm | mobile (390x844) | 200 | rgb(255, 250, 240) | 0 | Steady State (skeleton=0, bars=14) |
| zh-about--light--desktop.png | /zh/about | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-about--dark--desktop.png | /zh/about | dark | desktop (1440x900) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-about--warm--desktop.png | /zh/about | warm | desktop (1440x900) | 200 | rgb(255, 250, 240) | 0 | — |
| zh-about--light--mobile.png | /zh/about | light | mobile (390x844) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-about--dark--mobile.png | /zh/about | dark | mobile (390x844) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-about--warm--mobile.png | /zh/about | warm | mobile (390x844) | 200 | rgb(255, 250, 240) | 0 | — |
| zh-about-activity--light--desktop.png | /zh/about/activity | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-about-activity--dark--desktop.png | /zh/about/activity | dark | desktop (1440x900) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-about-activity--warm--desktop.png | /zh/about/activity | warm | desktop (1440x900) | 200 | rgb(255, 250, 240) | 0 | — |
| zh-about-activity--light--mobile.png | /zh/about/activity | light | mobile (390x844) | 200 | rgb(255, 255, 255) | 242px | — |
| zh-about-activity--dark--mobile.png | /zh/about/activity | dark | mobile (390x844) | 200 | rgb(5, 5, 5) | 242px | — |
| zh-about-activity--warm--mobile.png | /zh/about/activity | warm | mobile (390x844) | 200 | rgb(255, 250, 240) | 242px | — |
| zh-settings-appearance--light--desktop.png | /zh/settings?section=appearance | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-settings-appearance--dark--desktop.png | /zh/settings?section=appearance | dark | desktop (1440x900) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-settings-appearance--warm--desktop.png | /zh/settings?section=appearance | warm | desktop (1440x900) | 200 | rgb(255, 250, 240) | 0 | — |
| zh-settings-appearance--light--mobile.png | /zh/settings?section=appearance | light | mobile (390x844) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-settings-appearance--dark--mobile.png | /zh/settings?section=appearance | dark | mobile (390x844) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-settings-appearance--warm--mobile.png | /zh/settings?section=appearance | warm | mobile (390x844) | 200 | rgb(255, 250, 240) | 0 | — |
| en-settings-appearance--light--desktop.png | /en/settings?section=appearance | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-settings-music--light--desktop.png | /zh/settings?section=music | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | — |
| zh-settings-music--dark--desktop.png | /zh/settings?section=music | dark | desktop (1440x900) | 200 | rgb(5, 5, 5) | 0 | — |
| zh-settings-music--warm--desktop.png | /zh/settings?section=music | warm | desktop (1440x900) | 200 | rgb(255, 250, 240) | 0 | — |
| zh-about-music-player--light--desktop.png | /zh/about | light | desktop (1440x900) | 200 | rgb(255, 255, 255) | 0 | Music playlist expanded (true) |
| zh-about-music-player--dark--desktop.png | /zh/about | dark | desktop (1440x900) | 200 | rgb(5, 5, 5) | 0 | Music playlist expanded (true) |
| zh-about-music-player--warm--desktop.png | /zh/about | warm | desktop (1440x900) | 200 | rgb(255, 250, 240) | 0 | Music playlist expanded (true) |
