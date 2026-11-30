> **归档说明（2026-11-29）**：原文恢复自 `archive/design-system-v2-2026-11-21`（`8d921b5`）的 `docs/research/design-system-v2-baseline/03-behavioral-contracts-and-risks.md`。
> 该实验未进入主线，后续 Web Frontend v2（`b485a05`）已取代其方向。本次仅回收文字报告，未恢复代码、截图、metrics JSON 或脚本。
> 正文中的路径、链接、截图引用与结论仅反映当时实验，不代表当前实现。

---

# Behavioral Contracts, Test Baseline & Regression Risk Audit (Stage 0)

- **Worktree**: `D:\Desktop\code\code\Incept\.worktrees\incept-design-v2` (branch `refactor/design-system-v2`)
- **Scope Audited**: `apps/web/src`, `packages/roadmap/src`, `packages/dashboard/src`, `packages/music/src`, and `scripts/*.test.mjs`
- **Purpose**: Freeze all routing, authentication, keyboard/focus, responsive layout, scrollbar, interactive feature, i18n, and test baseline contracts before Design System v2 migration begins.

---

## 1. Routing, Redirects, Auth Gating & Query Parameter Contracts

### 1.1 Locale Routing, Redirects & Media Rewrites

| Contract | Source | Exact Rule / Behavior |
|---|---|---|
| Supported locales & timezone | `apps/web/src/i18n/config/locales.ts:1-7`, `apps/web/src/i18n/request.ts:12-23` | `locales = ['en', 'zh']`, `defaultLocale = 'zh'`, `timeZone = 'Asia/Shanghai'`. Invalid locale triggers `notFound()`. |
| Middleware matching | `apps/web/src/proxy.ts:1-8` | Uses `next-intl/middleware`; excludes `/api`, `/_next`, `/_vercel`, and paths with file extensions (`.*\..*`). |
| Locale root redirect | `apps/web/next.config.ts:9-13` | `/:locale(en\|zh)` -> `/:locale/docs` (`permanent: false`). |
| Media & favicon rewrites | `apps/web/next.config.ts:14-20` | `beforeFiles`: `/favicon.ico` -> `/icon.svg`, `/_docs-media/:fileName` -> `/api/docs/media/:fileName`, `/_music-media/:fileName` -> `/api/music/media/:fileName`. Must remain functional regardless of UI/asset refactors. |
| Legacy Docs routes | `apps/web/src/app/[locale]/docs/archive/page.tsx:10`, `apps/web/src/app/[locale]/docs/reference/page.tsx:10` | Both immediately `redirect('/${locale}/docs')`. |
| Playback route redirect | `apps/web/src/app/[locale]/tools/playback/page.tsx:13` | Redirects `/[locale]/tools/playback` -> `/[locale]/settings?section=music`. |
| Pro invitation link redemption | `apps/web/src/app/[locale]/settings/access/[credential]/route.ts:28-68` | `GET` hashes credential; requires active `grant.type === 'invitation'`. If `viewer.role === 'guest'`, redeems single invitation, sets Pro session cookie via `writeProSessionCookie`, and issues `303` redirect to `/${locale}/docs` (`Cache-Control: no-store`, `Referrer-Policy: no-referrer`); invalid/exhausted grants return `404`. |

### 1.2 Auth / Role Gating & `returnTo` Preservation

- **Viewer resolution**: `getCurrentViewer()` (`apps/web/src/server/auth/viewer.ts:21-52`) resolves cookie token -> hashed lookup -> `{ role: 'owner' | 'pro' | 'guest' }`.
- **Owner-only route guard**: `requireOwner()` (`apps/web/src/server/auth/guards.ts:6-14`) calls `notFound()` whenever `viewer.role !== 'owner'`. Enforced on `apps/web/src/app/[locale]/docs/import-preview/layout.tsx` and Owner APIs/actions.
- **Docs role hierarchy**: `canAccessDocsArticle()` (`apps/web/src/server/docs/access.ts:25-36`) orders `guest (0) < pro (1) < private (2)`. Collection sidebars (`filterCollectionNavigation()`, `access.ts:38-55`) strip unauthorized nodes and empty folders before passing models to client components.
- **Settings sections gating**: `getSettingsPageData()` / `loadSettingsSectionContributionData()` (`apps/web/src/mount/registry.ts`) hide `docs` and `projects` sections from non-Owner viewers (`settings-renderer.test.tsx:12-16` asserts Owner order `['appearance', 'language', 'account', 'docs', 'projects', 'music']` and excludes `docs` for non-Owner).
- **Header `returnTo` injection & back navigation**:
  - `SiteHeader` (`apps/web/src/components/layouts/site-header.tsx:142-150`) sets the Settings link to `/${language}/settings?returnTo=${encodeURIComponent(currentHref)}` when navigating from outside Settings (preserving query string), and preserves current query params if already on `/${language}/settings`.
  - `SettingsPageContent` (`apps/web/src/features/settings/page/settings-page-content.tsx:121-126`) back button navigates via `router.replace(returnPath)` if valid, else `router.replace('/${language}')`.
  - `OwnerAccountPanel` (`apps/web/src/features/settings/account/owner-account-panel.tsx:147-156`) `finishSignIn()` validates `searchParams.get('returnTo')` against same-origin, single leading `/`, no `\\` or control chars, and regex `/^\/(?:zh|en)(?:\/(?:docs|roadmap|dashboard|about|settings)(?:\/|$)|\/?$)/` before calling `router.replace(...)` + `router.refresh()`.

### 1.3 Query Parameters & Modal Deep Links

| Parameter | Route(s) | Contract |
|---|---|---|
| `?section=` | `/[locale]/settings` | Selects desktop active Settings tab (`appearance`, `language`, `account`, `docs`, `projects`, `music`); ignored structurally on `< 1024px` where all visible sections render stacked (`settings-page-content.tsx:150-186`). |
| `?returnTo=` | `/[locale]/settings` | Preserves origin route+query across Settings navigation and Owner sign-in completion (`site-header.tsx:146-150`, `owner-account-panel.tsx:148-155`). |
| `?project=`, `?surface=`, `?rd=` | `/[locale]/roadmap` | Selects project key, surface (`roadmap` vs `atlas`), and board key (`?rd=` legacy compatibility) (`apps/web/src/app/[locale]/roadmap/page.tsx:12`). |
| `?imported=` | `/[locale]/docs/[slug]`, `/[locale]/docs/series/...` | Triggers `DocsImportSuccessToast`; auto-dismissed after `4200ms` and stripped from URL via `router.replace(..., { scroll: false })` preserving other query params (`docs-import-success-toast.tsx:32-40`). |
| Locale switch query preservation | Any route | `useLanguage().setLanguage()` (`apps/web/src/hooks/use-language.ts:40-43`) preserves `searchParams.toString()` across `/zh/... <-> /en/...` via `router.replace(...)`. |
| **Modal / Drawer Deep Links (`?open=`, etc.)** | Docs, Roadmap, Dashboard, Music | **None currently exist.** `RoadmapDetailModal` (`roadmap-board.tsx:168`), `ImportDialog`, and `MusicPlayerFloating` state live exclusively in client React state / `localStorage`. Any DS v2 refactoring must NOT assume or collide with `?open=` URL params unless explicitly designed later. |

---

## 2. Keyboard Shortcuts, Focus Management & Accessibility Contracts

| Surface | Trigger / Key | Behavioral Contract | Source |
|---|---|---|---|
| Docs Home real-time search | `/` (`window` `keydown`) | Focuses search `<input type="search">`, `preventDefault()`, only when `event.target.tagName` is NOT `INPUT`, `TEXTAREA`, or `SELECT`. | `apps/web/src/features/docs/home/components/docs-home-toolbar.tsx:18-31` |
| **Global Header search button (Gap / Trap)** | Click / `/` | `SiteHeader` (`site-header.tsx:277-291`) and `MobileSiteHeader` (`site-header-mo.tsx:33-38`) render a visual `<button>` with a `<kbd>/</kbd>` hint **without any `onClick` handler or global search dialog**. DS v2 must not break `/` on Docs Home nor misrepresent this button as wired unless implemented. | `site-header.tsx:277-291`, `site-header-mo.tsx:33-38` |
| Roadmap Detail Modal | `Escape`, `ArrowUp`, `ArrowDown` | `document` `keydown` listener: `Escape` closes open inline selector (`openSelector`: `'board' \| 'tags'`) first; second `Escape` calls `onClose()`. `ArrowUp`/`ArrowDown` cycle `prevEntry`/`nextEntry` when target is NOT `INPUT`, `TEXTAREA`, or `isContentEditable`. Rendered via `createPortal(..., document.body)`. Does **not** lock body scroll. | `packages/roadmap/src/react/roadmap-detail-modal.tsx:257-282` |
| Dashboard `ImportDialog` | Native `<dialog>.showModal()` + `Escape` | Locks both `document.documentElement` and `document.body` (`overflow: 'hidden'`, `overscrollBehavior: 'none'`) and restores previous inline values on unmount. Moves focus to `<h2 tabIndex={-1}>` (`preventScroll: true`). `onCancel` prevents Escape closing while `state.busy` is true. | `packages/dashboard/src/react/imports/import-dialog.tsx:14-26` |
| Owner Reauth Modal (`OwnerAccountPanel`) | Native `<dialog>.showModal()` | Locks `document.body.style.overflow = 'hidden'`, focuses first form `<input>`, restores `document.body.style.overflow` and returns focus to `previousFocus` on close (`preventScroll: true`). | `apps/web/src/features/settings/account/owner-account-panel.tsx:125-138` |
| Recovery Codes Modal (`RecoveryCodesDialog`) | Native `<dialog>.showModal()` + `Escape` blocked | Locks `document.body.style.overflow = 'hidden'`, focuses Continue button, restores overflow & focus on unmount. Explicitly blocks Escape dismissal via `onCancel={event => event.preventDefault()}` so user must explicitly acknowledge saving codes. | `apps/web/src/features/settings/account/recovery-codes-dialog.tsx:14-40` |
| Dashboard `ProjectPicker` | `popover="manual"`, `ArrowUp/Down`, `Home/End`, `Escape` | Uses native top-layer `panel.showPopover?.()` / `hidePopover?.()` + dynamic viewport geometry positioning to escape dialog/scroller overflow clipping; focuses search input on open; traps `Escape` with `stopPropagation()` so outer `ImportDialog` is not closed; cycles `[role="option"]` with arrow keys; closes on outside `pointerdown` or `onBlur`. | `packages/dashboard/src/react/imports/project-picker.tsx:15-84` |
| Custom Dropdowns (`CustomSelect`, `DocsSelect`, `MusicSelect`, `MusicMultiSelect`) | `ArrowUp`/`ArrowDown`, `Escape`, outside press | `CustomSelect` (`custom-select.tsx:31-96`) keeps a synchronized `<select className="sr-only" tabIndex={-1}>` for form/test semantics and returns focus to trigger on `Escape`. `DocsSelect` (`docs-select.tsx:35-80`) and `MusicSelect` (`music-select.tsx:37-83`) cycle selection + open on `ArrowDown`/`ArrowUp` and restore button focus on `Escape`. `MusicMultiSelect` (`music-multi-select.tsx:41-62`) closes on `pointerdown` outside or `Escape` with focus restore. | `custom-select.tsx`, `docs-select.tsx`, `music-select.tsx`, `music-multi-select.tsx` |
| Music `MusicDeleteMenu` | Right-click context + `Escape` / `scroll` | Clamped fixed viewport coordinates (`x`, `y`); closes immediately on outside `pointerdown`, `Escape`, or `window` `scroll` (`capture: true`) so floating menu never detaches from scrolled row. | `packages/music/src/react/settings/music-delete-menu.tsx:22-78` |
| Dashboard `UsageCalendar` | ARIA `role="grid"`, roving `tabIndex`, `Arrow*` | Single `tabIndex={0}` on `focusKey` (selected date or first active date in month); `ArrowLeft`/`ArrowRight` (`±1`) and `ArrowUp`/`ArrowDown` (`±7`) skip disabled out-of-month/empty cells. | `packages/dashboard/src/react/sections/overview/usage-calendar.tsx:46-75` |
| Dashboard `ExpandRowsButton` | Collapse scroll & focus recovery | On collapse, if card `bounds.top < 96` and `!preservePagePosition`, schedules `window.scrollTo({ top, behavior: 'instant' })` in `useLayoutEffect` and focuses parent `h3` (`tabIndex = -1`, `preventScroll: true`) so user isn't stranded mid-page. | `packages/dashboard/src/react/components/expand-rows-button.tsx:15-40` |

---

## 3. Responsive Layout, Breakpoints, Z-Index, Scrollbar & Motion Contracts

### 3.1 Breakpoints & Shell Grid Behavior

| Breakpoint | Rule / Scope | Exact Behavior | Source |
|---|---|---|---|
| `max-width: 1800px` | `.page-shell-docs-reference` | Hides `.page-shell-docs-reference-aside` (right rail TOC); collapses 3-column layout to centered 2 columns (`--docs-sidebar-width` `248px` + `minmax(0, --docs-content-width)` `760px`), including `[data-layout-mode='contentOnly']`. | `apps/web/src/styles/layout.css:147-161`, `tokens.css:36-40` |
| `max-width: 1680px` | `.page-shell-docs-import-preview` | Hides `.page-shell-docs-reference-aside`; switches to 2 centered columns (`248px` + `760px`). | `apps/web/src/styles/layout.css:163-172` |
| `max-width: 1480px` | `.page-shell-docs-import-preview` | Collapses to 1 column (`minmax(0, 1fr)`, padding `28px 20px 72px`); hides fixed `.page-shell-docs-reference-sidebar` and reveals `.import-preview-mobile-review` (`display: block !important`) inline above content. | `apps/web/src/styles/layout.css:174-192` |
| `xl` (`1280px`) | `SiteHeader` | Switches header container from flex to 3-column CSS grid (`minmax(14rem,1fr)_auto_minmax(26rem,1fr)`). | `apps/web/src/components/layouts/site-header.tsx:172` |
| `lg` (`1024px`) vs `max-width: 1023px` | Settings & Document shells | `layout.css` (`<= 1023px`) collapses `.page-shell-document`, `.page-shell-docs-reference`, and `.page-shell-settings` to 1 column and hides fixed sidebars/asides (`layout.css:194-229`). Complementarily, `SettingsPageContent` (`settings-page-content.tsx:150-186`) uses Tailwind `hidden lg:block` (`>= 1024px` renders single `?section=` panel) and `lg:hidden` (`< 1024px` renders **all** visible sections stacked). **Migration risk**: any DS v2 change must keep the CSS breakpoint (`max-width: 1023px`) and JS/Tailwind `lg` (`1024px`) switch aligned so neither a double-sidebar nor an empty body state occurs at `1024px`. | `layout.css:194-229`, `settings-page-content.tsx:150-186` |
| `md` (`768px`) / `max-width: 767px` | `SiteHeader`, `RoadmapBoard`, `MusicPlayerFloating` | `SiteHeader`: hides desktop `<nav>` & Settings/Theme icons `< 768px`, shows `MobileSiteHeader` toggle (`site-header.tsx:181,296,309,317`, `site-header-mo.tsx:30`). `RoadmapBoard`: `< 768px` renders horizontal pill lane switcher (`md:hidden`) and shows 1 active lane at a time; `>= 768px` switches to horizontal snap grid (`roadmap-board.tsx:117,150`). `MusicPlayerFloating`: `usePlayerViewport` matches `(max-width: 767px)` (`use-player-viewport.ts:7`) to disable `orb` mode (coerced to `compact`) and disable dragging (`music-player-floating.tsx:50-62`). | `site-header.tsx`, `roadmap-board.tsx`, `use-player-viewport.ts`, `music-player-floating.tsx` |

### 3.2 Z-Index Layering, Fixed Header & Overlay Scrollbar

- **Layering tokens**: `--navbar-height: 64px` (`tokens.css:7`), `--z-feature-floating: 45` (`tokens.css:9`: comment documents fixed sidebars = `20`, Toasts = `40`, floating player = `45`, `SiteHeader` = `50`). `DocsImportSuccessToast` (`docs-import-success-toast.tsx:50`) and `MusicDeleteMenu` (`music-delete-menu.tsx:90`) both sit at `z-40`; `SiteHeader` and its dropdown (`site-header.tsx:171,222`) sit at `z-50`. **Current divergence**: `RoadmapToolbar` toast (`packages/roadmap/src/react/roadmap-toolbar.tsx:185`) sits at `z-50` instead of `z-40`, tying `SiteHeader` and sitting above `MusicPlayerFloating` (`45`).
- **ChatGPT-style overlay scrollbar**:
  - Global CSS (`apps/web/src/app/globals.css:107-161`) hides default scrollbars (`scrollbar-color: transparent transparent`, `8px` width, hidden `::-webkit-scrollbar-button` and `::-webkit-scrollbar-corner`), revealing thumbs when `html[data-scrolling='true']` or `html[data-scrollbar-hover='true']` or direct thumb `:hover`/`:active`.
  - `ScrollbarController` (`apps/web/src/components/base/scrollbar-controller.tsx:10-81`) sets `document.documentElement.dataset.scrolling = 'true'` for `1000ms` on `scroll` (`capture: true`), keeps it locked while dragging within `window.innerWidth - clientX <= 24`, and toggles `dataset.scrollbarHover = 'true'` within `24px` of the right viewport edge.
  - Scoped `.docs-code-scrollbar` (`globals.css:163-197`, `6px` height) reveals only on `:hover` / `:focus-within`.
- **Reduced motion**:
  - `apps/web/src/styles/motion.css:48-54` disables `.animate-music-bar-{1,2,3}` under `@media (prefers-reduced-motion: reduce)`.
  - `OwnerLoginCompletion` (`owner-login-completion.tsx:15-23`) checks `window.matchMedia('(prefers-reduced-motion: reduce)').matches` and collapses the `320ms` per-step timer chain (`LOGIN_STEP_ANIMATION_MS = 320`, `LOGIN_SUCCESS_HOLD_MS = 400`) to `0ms`.

---

## 4. Core Feature Interactive Contracts

### 4.1 Docs & Notes

- **Docs Home**: Real-time client filtering across title/summary/tags + filter tabs (All / Collections / Standalone) + Grid/List view toggle + `/` focus shortcut (`DocsHomeFeature`, `DocsHomeToolbar`, `docs-home-feature.test.tsx`).
- **Docs Article & Series**:
  - `DocsArticleRightRail` (`docs-article-right-rail.tsx:28-157`) computes active heading using `scrollY + 132` (`scroll-mt-28` on `DocsHeadingBlock`, `docs-heading-block.tsx:24`), snaps to final section within `4px` of document bottom, monitors overflow of `.docs-right-rail-scroll` (`max-h-[calc(40vh-2rem)]`) via `ResizeObserver` to toggle the bottom fade overlay, and smoothly auto-scrolls the TOC keeping `32px` clearance above the bottom fade.
  - `DocsImportSuccessToast` (`docs-import-success-toast.tsx:27-59`) syncs `isVisible` with `?imported=`, auto-hides after `4200ms`, and deletes `imported` from URL without scrolling.
  - `DocsHighlightedCodeBlock` & `useDocsCodePalette`: Shiki highlights with `vscode` | `github` | `vitesse` (`DEFAULT_PALETTE = 'vscode'`), persisted in **both** `localStorage` (`incept-code-palette`) and `1y` cookie `incept-code-palette`, plus `<html data-code-palette="...">` (`use-docs-code-palette.ts:14-35`). **Important**: `DocsHighlightedCodeBlock` merges default-colored plain tokens into raw text nodes and preserves `--shiki-dark`, `--shiki-warm`, and `--shiki-dark-font-style` CSS variables (`docs-highlighted-code-block.test.tsx:19-83`, `globals.css`). Copy button and block renderers (`DocsCalloutBlock`, `DocsChecklistBlock`, `DocsHeadingBlock`) rely on semantic CSS vars (`--callout-*`, `--color-text-completed`, `--color-text-strikethrough`).
- **Import Preview** (`/[locale]/docs/import-preview/[draftId]`): Strictly Owner-gated (`requireOwner()`). Desktop `> 1480px` shows fixed review sidebar; `<= 1480px` switches to inline `.import-preview-mobile-review` (`layout.css:174-192`).
- **Notes**: Shares Docs block renderers and reading language resolution under `/[locale]/notes` and `/[locale]/notes/[slug]`.

### 4.2 Roadmap

- **Multi-project / multi-surface routing**: Driven by `?project=`, `?surface=` (`roadmap` vs `atlas`, suffix `-atlas` in `resolve-selection.ts:3`), and legacy `?rd=`.
- **Board & Mobile/Desktop Modes** (`packages/roadmap/src/react/roadmap-board.tsx:55-187`): Desktop renders horizontal multi-lane grid (`RoadmapLane` with 10-item initial limit + `Load more`); `< 768px` renders segmented lane pills (`aria-pressed`) showing one lane at a time.
- **Owner-only Create / Edit / Delete**: Non-Owner sees read-only board (no `+`, no Import, no Edit/Undo/Delete). Empty first stage column injects `+` in `RoadmapToolbar` (`roadmap-surface.tsx:25`). Creating an entry starts as an in-memory `draft:` entry (`roadmap-board.tsx:76-92`) — no network request until explicit Save (`POST`).
- **Detail Modal Contracts** (`roadmap-detail-modal.tsx:131-430`):
  - Bilingual split rule: edits split on first `' / '`; single-language text mirrors both `zh` and `en` to satisfy strict bilingual pair invariants (`roadmap/src/domain/types.ts`).
  - Optimistic Board / Tags updates (`PATCH`) with rollback + error banner (`chrome.saveFailed`) on failure.
  - Undo stage steps back 1 column (fallback order `completed -> active -> unstarted -> reviewing`, `roadmap-board.tsx:24`).
  - Similar entry suggestion (`findSimilarEntry`, `domain/similar.ts`) hidden completely (`null`) if below keyword threshold.

### 4.3 Dashboard

- **Telemetry Overview & Sections**: Time window selector (`use-dashboard-window`), deferred sections, expandable model/session tables (`ExpandRowsButton` with collapse scroll-restore & `h3` focus recovery), and `UsageCalendar` (`overview-presentation.test.tsx`, `expandable-tables.test.tsx`).
- **CSS Token Coupling Note**: `dashboard.css` references `--roadmap-*` CSS variables alongside `--color-*` and `--badge-*` tokens (e.g. `import-dialog.tsx` uses `--badge-rose-dot`, `--color-row-bg`). Renaming `--roadmap-*` or `--badge-*` in DS v2 without updating `dashboard.css` and `packages/dashboard/src/react/**` will break Dashboard borders/backgrounds.
- **Import Flow (`ImportDialog`)**: File upload -> preview + duplicate/conflict inspection -> `ProjectPicker` (`popover="manual"` search/select) -> `Revalidate` if dirty -> inline `ImportReauthentication` if Owner reauth required -> `Commit` receipt.

### 4.4 About & About Activity

- `/[locale]/about` loads unlisted Docs content (`getUnlistedDocsArticlePage` in `server/docs/access.ts:83-102`) cleanly isolated from public `/docs` listings.
- `/[locale]/about/activity` tracks GitHub scopes (`account`, `repository`, `1002bot` defined in `messages/zh/about.json:16-20`), rolling 52-week vs calendar year switches, blog writing/publishing activity summary, and graceful `empty` / `unavailable` / `loading` states (`public-access.test.tsx`).

### 4.5 Settings

- **Appearance**: Theme segmented control (`light`/`dark`/`system`), Eye-comfort warm mode toggle (`incept-eye-comfort-filter` `localStorage` -> `<html data-eye-comfort-filter="warm|off">`, `use-eye-comfort-filter.ts:6-29`), and Code Palette segmented control. **Critical coupling**: when `eyeComfortFilterEnabled` is `true`, `appearance-code-palette` MUST become non-interactive (`disabled`) and display `disabledHint` explaining Rosé Pine Dawn override while preserving stored user selection (`appearance-schema.ts:41,88`, `settings-renderer.tsx:256-260`).
- **Language**: Two independent segmented controls (`LanguageSettingsPanel`, `language-settings-panel.tsx:14-44`): Interface language (`useLanguage().setLanguage` -> `router.replace`) and Document reading language (`writeBrowserDocumentLanguage` cookie `incept-document-language` + `router.refresh()`).
- **Account**:
  - Guest -> 3-step Owner login flow (Password -> TOTP -> Trusted/Risk Approval + `OwnerLoginCompletion` animated/reduced-motion step progression) + Pro code redemption.
  - Owner -> Identity/Reauth `<dialog>`, `RecoveryCodesDialog` (Escape blocked until "Saved, continue"), Pro grant issuance (`single` invitation / `shared` multi-browser group sharing, default `6h` shared / `7d` single), and immediate grant revocation.
- **Owner Docs, Projects & Music**: Owner-only Docs inventory table (`docs-library-table.test.tsx`), Project Surfaces CRUD (`project-surfaces-panel.tsx`: blocks disabling both `roadmap` and `atlas` surfaces, guards deletion if boards exist), and Music Settings (`music-settings-panel.tsx`, `music-admin-panel.tsx`).

### 4.6 Music Floating Player

- **Runtime & Audio Ownership**: `MusicPlayerRuntimeMount` gates track catalog loading on `isPreferenceReady && playerEnabled`, auto-clears `selectedLibrary` to `null` if deleted/renamed (`music-player-runtime-mount.tsx:26-42`), and mounts a single `<audio>` owner inside `MusicPlayerProvider` (`music-player-provider.tsx:213-229`) that pauses and strips `src` when disabled/unmounted.
- **Route Hiding Policy**: `createMusicPlayerRoutePolicy` (`player-route-policy.ts:23-33`) strips locale prefix and hides floating UI when matching `MUSIC_HIDDEN_ROUTE_PREFIXES = ['/settings', '/docs/import-preview']` — **critically, it only hides UI (`return null` at `music-player-floating.tsx:96-98`) without pausing audio**.
- **Positioning, Drag & Hydration Guard** (`use-floating-position.ts:26-100`, `music-player-floating.tsx:50-62`):
  - Storage key `incept-music-player:v1:floating-ui` (`edge: 'right'`, `offsetRatio: 1`, `mode: 'compact'`).
  - `edgeMargin = 20px`, `navbarGap = 12px`, `dragThresholdPixels = 4px`.
  - Interactive children mark `data-player-interactive` so clicks/range drags work without triggering container drag; post-drag clicks (`> 4px`) are suppressed; initial render stays `visibility: hidden` until viewport & preferences hydrate to prevent top-left flash.
- **Preferences & Cross-Tab Sync**: `MusicPlayerPreferencesProvider` (`music-player-preferences-provider.tsx:38-47`) stores `incept-music-player-preferences` (`playerEnabled: true`, `playbackRateLocked: true`, `rememberPlacement: true`, `playbackMode: 'off'`, `selectedLibrary: null`) and syncs via `window` `storage` event.
- **Known UI Scope Gap**: `music-player-floating.tsx:118-119` notes `nextRequested`/`previousRequested` exist in core but have no floating UI buttons yet (`seekRequested` and `repeatModeRequested` are wired).

---

## 5. Internationalization (i18n) & Copy Formatting Contracts

- **Dual-language split**: UI locale comes from URL route `/zh/...` or `/en/...` (`next-intl`), while document reading language can diverge independently via cookie `incept-document-language` (`use-language.ts:33`, `language-settings-panel.tsx:18`, `reading-language.test.ts`).
- **Chinese UI punctuation rule (`AGENTS.md`)**: Frontend Chinese UI copy omits Chinese full stops (`。`) unless explicitly requested.
- **Audited baseline violations / exceptions of `。` in UI strings**:
  - `apps/web/src/messages/zh/docs.json:8,24` (`home.description`, `home.filter.empty`)
  - `packages/dashboard/src/messages/zh.json:7,283` (`projectHint`, `incompleteHistory`)
  - `apps/web/src/features/settings/account/recovery-codes-dialog.tsx:46,57`
  - `apps/web/src/features/settings/projects/project-surfaces-panel.tsx:261,273,275,289,291,327,329,441`
  - *(All other audited `navigation.json`, `about.json`, `notes.json`, `roadmap.json`, `appearance-schema.ts`, `language-settings-panel.tsx`, `owner-login-completion.tsx`, and `player-copy.ts` strings cleanly omit `。`.)*

---

## 6. Test Suite Classification & Coverage Gaps

### 6.1 Observed Test Baseline Execution (2026-11-13)

| Workspace / Runner | Command | Observed Result | Skipped / Environment Notes |
|---|---|---|---|
| `apps/web` (Vitest + jsdom) | `pnpm --filter web test` | **1 failed, 32 passed, 5 skipped (38 files); 140 passed, 1 failed, 55 skipped (196 tests)** | `owner-security.test.ts` timed out (`5000ms`) under parallel suite load during initial run, then **passed 5/5 in `956ms`** when run isolated (`pnpm vitest run src/server/auth/__tests__/owner-security.test.ts`). Skipped: `owner-db.integration.test.ts` (28 skipped, needs `INCEPT_AUTH_TEST_DATABASE_URL`), `integration.test.ts` (15), `remote.integration.test.ts` (7), `agent.integration.test.ts` (4), `fullsite.integration.test.ts` (1). |
| `@incept/roadmap` (Vitest + node/jsdom) | `pnpm --filter @incept/roadmap test` | **7/7 files passed, 76/76 tests passed** | Clean baseline pass. |
| `@incept/music` (Vitest + node:test) | `pnpm --filter @incept/music test` | **24/24 Vitest files passed (195/195 tests); `test:core` 73/73 passed** | `src/__tests__/cli-smoke.test.ts` is excluded from default `test` script (`test:cli`). |
| `@incept/dashboard` (Vitest + node/jsdom) | `pnpm --filter @incept/dashboard test` | **1 failed, 50 passed, 1 skipped (52 files); 347 passed, 1 failed, 2 skipped (350 tests)** | Pre-existing baseline failure reproduced isolated (`709ms`): `src/__tests__/snapshots.test.ts:61` (`expected [ true ] to deeply equal [ false, true ]`). Skipped: `recovery-sandbox-e2e.test.ts` (2 skipped). Note `pretest` builds runtime workers via `node tools/build-runtime.mjs`. |
| Production Ops (`node --test`) | `pnpm run test:ops` | **144 passed, 14 failed, 1 skipped (159 tests)** | All 14 failures (`production-navigation-timing.test.mjs`, `production-v4-proxy.test.mjs`) failed with `connect EACCES 127.0.0.1` due to Windows sandbox loopback restriction (`BypassSandbox: false`). |

### 6.2 Test Inventory by Layer (138 Test Files Total)

- **`apps/web` (38 test files)**:
  - *UI / React Component (13)*: `docs-home-feature.test.tsx`, `navigation-link.test.tsx`, `docs-highlighted-code-block.test.tsx`, `roadmap-page.test.tsx`, `account-authentication.test.tsx` (14 tests covering login steps, reduced motion, grant sharing, reauth dialog Escape + focus restore, recovery codes modal), `account-settings-panel.test.tsx`, `owner-login-completion.test.tsx`, `owner-security-panel.test.tsx`, `docs-library-table.test.tsx`, `language-settings-panel.test.tsx`, `project-surfaces-panel.test.tsx`, `settings-renderer.test.tsx`, `mount-registry.test.tsx`.
  - *Server / Auth / Docs / Media / Roadmap / Sync Unit & Integration (25)*: `public-access.test.tsx`, `owner-db.integration.test.ts`, `owner-login-controller.test.ts`, `owner-security.test.ts`, `sensitive-action.test.ts`, `sensitive-imports.test.ts`, `session-cookie.test.ts`, `request-origin.test.ts`, `reading-language.test.ts`, `reference-redirect.test.ts`, `file-response.test.ts`, `upload-slot.test.ts`, `assembly-auth.test.ts`, `resolve-selection.test.ts`, `docs.test.ts`, and 10 `server/sync/__tests__/*.test.ts`.
- **`packages/roadmap` (7 test files)**: `similar.test.ts`, `validate.test.ts`, `roadmap-repository.test.ts`, `roadmap-writer.test.ts`, `fixtures.test.ts`, `roadmap-routes.test.ts`, `roadmap-board.test.tsx` (20 tests).
- **`packages/dashboard` (52 test files)**:
  - *React / UI (12)*: `dashboard-collapse.test.tsx`, `dashboard-page.test.tsx`, `dashboard-revision-refresh.test.tsx`, `dashboard-visibility.test.tsx`, `expandable-tables.test.tsx`, `import-dialog.test.tsx`, `overview-presentation.test.tsx`, `refresh.test.tsx`, `remote-refresh.test.tsx`, `remote-toolbar.test.tsx`, `sessions-table.test.tsx`, `trend-shares.test.tsx`.
  - *Sync / Ledger / Normalization / Pricing / Routes (40)*.
- **`packages/music` (29 test files: 4 `core`, 11 `react`, 14 top-level/server including `cli-smoke.test.ts`)**:
  - *Core state machine (`node:test`)*: 4 files (`73` tests).
  - *React / Adapter / Hooks / Settings (11)*: `music-source.test.ts`, `player-library-switcher.test.tsx`, `player-seek.test.tsx`, `use-music-track-catalog.test.tsx`, `music-player-provider.test.tsx`, `music-player-runtime-mount.test.tsx`, `music-player-preferences-provider.test.tsx`, `music-admin-panel.test.tsx`, `music-settings-panel.test.tsx`, `music-upload-filter.test.ts`, `music-upload-zone.test.tsx`.
  - *Domain / Upload / Route / CLI (14)*: `audio-inspection.test.ts`, `cli-smoke.test.ts`, `core-purity.test.ts`, `import-runner.test.ts`, `library-consistency.test.ts`, `manifest-builder.test.ts`, `media-store-upload.test.ts`, `music-import-plan.test.ts`, `music-keys.test.ts`, `music-manage.test.ts`, `music-upload-plan.test.ts`, `ncm-decode.test.ts`, `track-item-route.test.ts`, `tracks-route.test.ts`.
- **`scripts` (12 `.test.mjs` files)**: `owner-local.test.mjs` + 11 `production-*.test.mjs`.

### 6.3 Critical Behavioral & UI Test Coverage Gaps

1. **Zero automated tests** for global shell & navigation Chrome: `SiteHeader` (`?returnTo=` injection, `180ms` hover delay, `pathname` drawer reset), `MobileSiteHeader`, and `ScrollbarController` (`data-scrolling`, `data-scrollbar-hover`).
2. **Zero automated tests** for Docs Reading UI interactions: `DocsArticleRightRail` (`132px` scroll-spy, `ResizeObserver` bottom fade, `32px` clearance auto-scroll), `DocsImportSuccessToast` (`4200ms` `?imported` deletion), `DocsCodeBlock` clipboard copy button, and `ImportPreview` (`1480px`/`1680px` mobile review swap).
3. **Zero automated tests** for `MusicPlayerFloating` layout/interaction (`PlayerOrb`, `PlayerCompact`, `PlayerExpanded`, `useFloatingPosition` `4px` drag threshold, `data-player-interactive`, pre-hydration `visibility: hidden`, mobile `< 768px` dock, and `MUSIC_HIDDEN_ROUTE_PREFIXES` hiding UI while audio keeps playing).
4. **Zero automated UI tests** for `/[locale]/about`, `/[locale]/about/activity` UI interactions, `/[locale]/notes`, and `SettingsPageContent` responsive `< 1024px` stacked vs `>= 1024px` `?section=` behavior.
5. **No visual/E2E or media-query verification** across Light / Dark / Warm (`data-eye-comfort-filter='warm'`) modes or breakpoints (`1800px`, `1680px`, `1480px`, `1023px`, `767px`).

---

## 7. Migration Acceptance Criteria ("Do Not Break" Checklist)

1. **[AC-01] Locale & Legacy Redirects**: `/zh` and `/en` redirect to `/:locale/docs`; `/[locale]/docs/archive`, `/[locale]/docs/reference` redirect to `/[locale]/docs`; `/[locale]/tools/playback` redirects to `/[locale]/settings?section=music`; `/_docs-media/*`, `/_music-media/*`, and `/favicon.ico` rewrites stay intact.
2. **[AC-02] Role & Route Isolation**: `requireOwner()` continues returning `notFound()` on `/[locale]/docs/import-preview/*`; Guest/Pro viewers never receive Owner settings sections (`docs`, `projects`) or unauthorized Docs collection nodes; `/[locale]/settings/access/[credential]` continues redeeming single invitations with `303` redirect to `/[locale]/docs`.
3. **[AC-03] `returnTo` & Query Preservation**: Navigating to Settings from any page appends `?returnTo=<path+query>`; Settings Back button and `finishSignIn()` honor validated same-origin `returnTo`; `useLanguage().setLanguage()` preserves current query string across locale switches; `DocsImportSuccessToast` removes only `imported` after `4200ms`.
4. **[AC-04] Roadmap URL State**: `?project=`, `?surface=` (`roadmap` vs `atlas`), and legacy `?rd=` resolve the exact active project/board without stale client state.
5. **[AC-05] Docs `/` Shortcut & TOC**: Pressing `/` outside inputs on Docs Home focuses the search field; `DocsArticleRightRail` accurately tracks headings (`scrollY + 132`, bottom snap `4px`), shows/hides bottom gradient fade via `ResizeObserver`, and scrolls active item clear of the `32px` fade zone.
6. **[AC-06] Docs Code Highlighting & Copy**: Shiki code blocks preserve 3 palettes (`vscode`, `github`, `vitesse`), `localStorage` + `1y` cookie `incept-code-palette`, copy interaction, and `--shiki-dark`/`--shiki-warm` inline variables.
7. **[AC-07] Eye-Comfort Warm Coupling**: Setting `eyeComfortFilterEnabled = true` (`<html data-eye-comfort-filter="warm">`) disables `appearance-code-palette` controls, renders `disabledHint`, and preserves user's saved palette for when warm mode is turned off.
8. **[AC-08] Modal & Top-Layer Focus / Scroll Contracts**:
   - `RoadmapDetailModal`: `Escape` closes inline popover before modal; `ArrowUp`/`ArrowDown` navigate entries outside editors.
   - `ImportDialog`: locks both `html` & `body` scroll, moves focus to heading, blocks Escape while `busy`.
   - `ProjectPicker`: renders via `popover="manual"` escaping dialog clipping, handles `Arrow*/Home/End`, traps `Escape` without closing `ImportDialog`.
   - `RecoveryCodesDialog`: locks `body` scroll, focuses Continue button, blocks Escape (`onCancel` prevented).
   - `OwnerAccountPanel` reauth dialog: locks `body` scroll, restores focus on unmount.
9. **[AC-09] Dashboard Calendar & Table Scroll Safety**: `UsageCalendar` keeps roving `tabIndex` ARIA grid keyboard navigation; `ExpandRowsButton` restores scroll position above `96px` header clearance and focuses section `h3` on collapse.
10. **[AC-10] Responsive Shell Breakpoints**: `1800px` & `1680px` right-rail collapse, `1480px` import-preview mobile review swap, `1023px` / `lg (1024px)` Settings stacked vs sidebar transition without gaps/double rendering, and `767px` Roadmap lane-picker & Music mobile dock switch all function cleanly without horizontal overflow.
11. **[AC-11] Header, Z-Index & Scrollbar Mechanics**: `SiteHeader` (`z-50`, `64px`) sits cleanly above floating player (`--z-feature-floating: 45`), toasts/context menus (`z-40`), and sidebars; `ScrollbarController` toggles `data-scrolling` (`1000ms`) and `data-scrollbar-hover` (`<= 24px` right edge) without layout shift (`scrollbar-gutter: stable`).
12. **[AC-12] Music Floating Player Persistence & Route Policy**: Hides visually on `/settings` and `/docs/import-preview` without stopping `<audio>` playback; disables `orb` + drag `< 768px`; gates initial paint behind hydration (`visibility: hidden`); enforces `4px` drag threshold and `data-player-interactive` opt-out; clears deleted `selectedLibrary` after catalog ready; preserves cross-tab preference sync.
13. **[AC-13] Reduced Motion & Language Split**: `prefers-reduced-motion: reduce` stops music equalizer bars and completes `OwnerLoginCompletion` steps immediately; `incept-document-language` operates independently from UI locale (`/zh` vs `/en`).
14. **[AC-14] Verification Gate**: All non-DB Vitest suites (`apps/web`, `@incept/roadmap`, `@incept/music`, and `@incept/dashboard` excluding pre-existing `snapshots.test.ts` baseline or after fixing it), `pnpm --filter @incept/music test:core`, `pnpm lint`, `pnpm typecheck`, and `pnpm build` pass cleanly after DS v2 changes.

---

## 8. High-Risk Regression Matrix

| Risk ID | Area | Failure Mode During DS v2 Refactor | Affected Files | Detection / Verification |
|---|---|---|---|---|
| **RISK-01** | Settings Breakpoint Split | Changing `.page-shell-settings` (`<= 1023px`) independently of `SettingsPageContent` (`lg:block`/`lg:hidden` at `1024px`) causes missing content or duplicate forms at `1024px` | `apps/web/src/styles/layout.css:216-228`, `apps/web/src/features/settings/page/settings-page-content.tsx:150-186` | Manual/Playwright viewport check at `1023px` and `1024px` |
| **RISK-02** | Warm Mode & Shiki Overrides | Replacing `globals.css` / `theme.css` selectors breaks `html[data-eye-comfort-filter='warm']:not(.dark)` token specificity or `.docs-code-token` `!important` shiki variables; or UI refactor removes `disabledHint` / interactive lock when warm mode is on | `apps/web/src/app/globals.css:39-97`, `apps/web/src/styles/theme.css:240-282`, `apps/web/src/features/settings/shared/settings-renderer.tsx` | `docs-highlighted-code-block.test.tsx`, `settings-renderer.test.tsx`, visual Warm mode audit |
| **RISK-03** | Dashboard -> Roadmap Token Coupling | Refactoring `--roadmap-*` variables breaks `dashboard.css` / `ImportDialog` / `RecoveryCodesDialog` borders and surfaces | `packages/dashboard/src/react/**`, `apps/web/src/features/settings/account/recovery-codes-dialog.tsx:40,51` | Dashboard & Settings visual review + CSS variable audit |
| **RISK-04** | Z-Index Stack Collisions | Introducing new DS v2 portals/popovers/modals with arbitrary `z-*` clips `SiteHeader` dropdown (`z-50`), `MusicPlayerFloating` (`45`), `DocsImportSuccessToast` (`z-40`), `RoadmapToolbar` toast (`z-50`), or `MusicDeleteMenu` (`z-40`) | `tokens.css:9`, `site-header.tsx:171,222`, `music-player-floating.tsx`, `docs-import-success-toast.tsx:50`, `roadmap-toolbar.tsx:185`, `music-delete-menu.tsx:90` | Interactive overlay overlap test across Docs/Roadmap toasts + Music player + Header dropdown |
| **RISK-05** | `ProjectPicker` Top-Layer & Escape | Replacing `<div popover="manual">` with a standard overflow-clipped menu or dropping `stopPropagation()` on `Escape` traps picker inside `ImportDialog` or closes the parent dialog prematurely | `packages/dashboard/src/react/imports/project-picker.tsx:29-54` | `import-dialog.test.tsx` + keyboard Escape test inside open picker |
| **RISK-06** | `MusicPlayerFloating` Drag vs Controls | Moving/wrapping buttons without preserving `data-player-interactive` or `4px` `onClickCapture` drag guard causes seek sliders / play buttons to drag the shell or accidentally toggle playback after drag | `packages/music/src/react/music-player/hooks/use-floating-position.ts:37`, `components/music-player-floating.tsx`, `player-library-switcher.tsx:39` | Dedicated component/E2E drag + seek + button-click regression test (currently untested) |
| **RISK-07** | Custom Select Fragmentation | Consolidating 4+ select implementations (`CustomSelect`, `DocsSelect`, `MusicSelect`, `MusicMultiSelect`) drops `CustomSelect`'s `sr-only` `<select>` needed by forms/tests, or loses Escape focus-return / `pointerdown` close | `custom-select.tsx:58-71`, `docs-select.tsx`, `music-select.tsx`, `music-multi-select.tsx` | `account-authentication.test.tsx`, `music-admin-panel.test.tsx`, `docs-library-table.test.tsx` |
| **RISK-08** | Scroll-Lock & Scroll-Restore Drift | Replacing native `<dialog>` or `useLayoutEffect` scroll locks leaves `documentElement.style.overflow = 'hidden'` stuck after route transition, or breaks `ExpandRowsButton` `96px` header offset restore | `import-dialog.tsx:15-24`, `owner-account-panel.tsx:125-138`, `recovery-codes-dialog.tsx:14-26`, `expand-rows-button.tsx:19-39` | `expandable-tables.test.tsx`, `account-authentication.test.tsx` |
| **RISK-09** | Scrollbar Controller Regressions | Moving scroll container away from `window` to an inner `div` or removing `scrollbar-gutter: stable` disables `ScrollbarController` edge detection or triggers horizontal layout shift | `globals.css:107-161`, `scrollbar-controller.tsx:27-65` | Desktop wheel/hover test within `24px` of viewport right edge |
| **RISK-10** | Unwired Header Search Affordance | Restyling `SiteHeader` search pill (`<kbd>/</kbd>`) into a fake input or colliding with `DocsHomeToolbar`'s `window` `/` listener breaks Docs search shortcut or creates keyboard conflicts | `site-header.tsx:277-291`, `docs-home-toolbar.tsx:18-31` | `docs-home-feature.test.tsx` + manual `/` press test on `/docs` vs `/roadmap` |
| **RISK-11** | Music Route Policy & Lifecycle | Lifting `MusicPlayerFloating` outside locale layout or resetting `MusicPlayerProvider` on route change breaks continuous audio playback across `/settings` / `/docs/import-preview` transitions | `apps/web/src/mount/music.ts`, `player-route-policy.ts`, `music-player-floating.tsx:96-98` | `mount-registry.test.tsx` + manual playback test navigating `/docs -> /settings -> /docs` |
| **RISK-12** | Chinese Copy Punctuation Drift | Refactoring/extracting shared Settings/Dialog components reintroduces `。` in Chinese UI strings or diverges zh/en bilingual pairs (`Roadmap` ` / ` split) | `apps/web/src/messages/zh/*.json`, `packages/*/src`, `roadmap-detail-modal.tsx:131` | String grep for `\u3002` in `src/` UI files + `roadmap-board.test.tsx` |
