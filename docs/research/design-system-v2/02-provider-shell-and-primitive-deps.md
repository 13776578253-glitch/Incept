> **归档说明（2026-11-29）**：原文恢复自 `archive/design-system-v2-2026-11-21`（`8d921b5`）的 `docs/research/design-system-v2-baseline/02-provider-shell-and-primitive-deps.md`。
> 该实验未进入主线，后续 Web Frontend v2（`b485a05`）已取代其方向。本次仅回收文字报告，未恢复代码、截图、metrics JSON 或脚本。
> 正文中的路径、链接、截图引用与结论仅反映当时实验，不代表当前实现。

---

# Stage 0 Baseline Freeze: Provider, Shell, Cross-Package & UI Primitive Dependencies

Scope: `D:\Desktop\code\code\Incept\.worktrees\incept-design-v2` (branch `refactor/design-system-v2`).
All file paths, symbol names, and line ranges below are directly verified from source.

---

## 1. Theme / Style Provider & Hook Chain

### 1.1 Provider Nesting Hierarchy

```text
Root HTML: apps/web/src/app/layout.tsx (AppLayout)
└── <html suppressHydrationWarning>
    └── <body>
        └── <AppProviders>                                  (apps/web/src/components/base/app-providers.tsx, 'use client')
            └── <ColorSchemeProvider>                       (apps/web/src/components/base/color-scheme-provider.tsx)
                └── <DocsCodePaletteProvider>               (apps/web/src/components/base/docs-code-palette-provider.tsx)
                    ├── <EyeComfortFilterProvider />        (apps/web/src/components/base/eye-comfort-filter-provider.tsx, returns null)
                    ├── <ScrollbarController />             (apps/web/src/components/base/scrollbar-controller.tsx, returns null)
                    └── renderProviderWrappers(mountManifest, 'provider-chain', children)
                        └── <MusicPlayerPreferencesProvider> (packages/music/src/react/preferences/music-player-preferences-provider.tsx, id: 'music.preferences', order: 0)
                            └── renderProviderWrappers(mountManifest, 'root-layout', children)  [called in AppLayout, wraps AppProviders? No — passed as children INTO AppProviders]
                                └── <MusicPlayerRuntimeMount> (packages/music/src/react/music-player/music-player-runtime-mount.tsx, id: 'music.runtime', order: 0)
                                    └── <MusicPlayerProvider> (packages/music/src/react/music-player/runtime/music-player-provider.tsx)
                                        └── LocaleLayout: apps/web/src/app/[locale]/layout.tsx
                                            └── <RootProvider locale={locale} messages={messages} timeZone={localeConfig.timeZone}>
                                                └── <NextIntlClientProvider> (apps/web/src/components/base/root-provider.tsx)
                                                    ├── <AppShell>{children}</AppShell>
                                                    ├── renderFloatingOverlays(mountManifest) -> <MusicFloatingOverlay />
                                                    └── renderLayoutSlot(mountManifest, 'shell-after') -> (currently empty)
```

> [!NOTE]
> In `apps/web/src/app/layout.tsx:10-13`, `renderProviderWrappers(mountManifest, 'root-layout', children)` is passed as `children` **inside** `<AppProviders>`, which internally wraps `children` in `renderProviderWrappers(mountManifest, 'provider-chain', children)`. Therefore `MusicPlayerPreferencesProvider` (`provider-chain`) is an ancestor of `MusicPlayerRuntimeMount` (`root-layout`), allowing `MusicPlayerRuntimeMount` to consume `useMusicPlayerPreferences()`.

### 1.2 Providers, Hooks, Storage Keys, Cookies & DOM Mutations

| Layer / Symbol | File | Storage / Cookie Keys | `<html>` / `<body>` Attributes & Classes | Timing & FOUC Behavior |
| :--- | :--- | :--- | :--- | :--- |
| `AppLayout` | `apps/web/src/app/layout.tsx:6-17` | — | `<html suppressHydrationWarning>`, `<body>` (no theme/lang attrs on SSR) | **FOUC risk**: Server renders bare `<html>` with no `.dark`, `data-eye-comfort-filter`, or inline blocking `<script>` in `<head>`. |
| `ColorSchemeProvider` / `useColorScheme` | `apps/web/src/components/base/color-scheme-provider.tsx:19-86`, `apps/web/src/hooks/use-color-scheme.ts:5-7` | `localStorage`: `'incept-color-scheme'` (`'light' \| 'dark' \| 'system'`, default `'system'`)<br>`cookie`: `'incept-color-scheme'` (`Path=/; SameSite=Lax; Max-Age=31536000`, written only in `setColorScheme`) | `document.documentElement.classList.toggle('dark', resolved === 'dark')`<br>`document.documentElement.style.colorScheme = resolved` | **FOUC / Flash**: Server never reads `incept-color-scheme` cookie. Initial SSR + hydration render with `mounted === false` (`useMounted()` via `useSyncExternalStore`). `.dark` and `style.colorScheme` are only applied inside `useEffect` (`color-scheme-provider.tsx:47-62`). Dark-mode users see a light flash before `useEffect` runs. |
| `EyeComfortFilterProvider` / `useEyeComfortFilter` | `apps/web/src/components/base/eye-comfort-filter-provider.tsx:6-10`, `apps/web/src/hooks/use-eye-comfort-filter.ts:6-36` | `localStorage`: `'incept-eye-comfort-filter'` (`'true'` / `'false'`)<br>No cookie. | `document.documentElement.setAttribute('data-eye-comfort-filter', enabled ? 'warm' : 'off')` | **FOUC / Flash**: No cookie and no SSR read. Attribute is absent on SSR and only set in `useEffect` after `useMounted()` becomes `true` (`use-eye-comfort-filter.ts:21-23`). Warm-mode users flash default light theme first. |
| `DocsCodePaletteProvider` / `useDocsCodePalette` | `apps/web/src/components/base/docs-code-palette-provider.tsx:11-29`, `apps/web/src/hooks/use-docs-code-palette.ts:14-42`, `apps/web/src/features/docs/code-highlighting/palette.ts:12-14` | `localStorage`: `'incept-code-palette'` (`'vscode' \| 'github' \| 'vitesse'`, default `'vscode'`)<br>`cookie`: `'incept-code-palette'` (`Path=/; Max-Age=31536000; SameSite=Lax`) | `document.documentElement.setAttribute('data-code-palette', palette)` | **Hybrid SSR + CSR**: Server reads `incept-code-palette` cookie in `getDocsCodePalette()` (`apps/web/src/server/docs/code-palette.ts:9-12`) for Shiki SSR highlighting. Client `useDocsCodePalette` sets `data-code-palette` on `<html>` in `useEffect` after `useMounted()`. |
| `ScrollbarController` | `apps/web/src/components/base/scrollbar-controller.tsx:10-82` | None | `document.documentElement.dataset.scrolling = 'true'` (1000ms idle timeout)<br>`document.documentElement.dataset.scrollbarHover = 'true'` (pointer within 24px of right edge) | Client-only `useEffect` attaching `scroll` (capture), `mousemove`, `mouseleave`, `pointerdown`, `pointerup` listeners; cleans up `data-scrolling` and `data-scrollbar-hover` on unmount. |
| `RootProvider` / `useLanguage` / `documentLanguage` | `apps/web/src/components/base/root-provider.tsx:13-24`, `apps/web/src/hooks/use-language.ts:22-51`, `apps/web/src/features/docs/language/preference.ts:3-14`, `apps/web/src/server/docs/reading-language.ts:9-12` | `cookie`: `'incept-document-language'` (`'zh' \| 'en'`, `Path=/; Max-Age=31536000; SameSite=Lax`) | None on `<html>` (note: `<html>` has no `lang={locale}` attribute in `layout.tsx` or `[locale]/layout.tsx`) | `RootProvider` wraps `NextIntlClientProvider` with server-resolved `locale`, `messages`, `timeZone` (`'Asia/Shanghai'`). `getDocumentLanguage()` reads `incept-document-language` cookie on SSR; `useLanguage().setLanguage()` seeds it if unset and navigates via `router.replace()`. |
| `MusicPlayerPreferencesProvider` | `packages/music/src/react/preferences/music-player-preferences-provider.tsx:38-176` | `localStorage`: `'incept-music-player-preferences'` (JSON: `playerEnabled`, `playbackRateLocked`, `rememberPlacement`, `playbackMode`, `selectedLibrary`) | None | **Safe CSR gating**: `isReady` initializes to `false` on SSR and first client render, hydrated in `useEffect` (`lines 107-115`) with `storage` event sync across tabs. |
| `useFloatingPosition` | `packages/music/src/react/music-player/hooks/use-floating-position.ts:26` | `localStorage`: `'incept-music-player:v1:floating-ui'` (JSON: `edge`, `offsetRatio`, `mode`) | None | Hydrated client-side when floating player mounts (`isReady && playerEnabled`). |

---

## 2. Route-to-Shell Mapping, Media Rewrites & Mount Manifest

### 2.1 `[locale]` Routes & Page Shells

All routes under `apps/web/src/app/[locale]/**` sit inside `LocaleLayout` (`apps/web/src/app/[locale]/layout.tsx:12-39`), which renders `<AppShell>{children}</AppShell>` (providing `<div className="app-shell"><SiteHeader /><main className="app-main">...</main></div>`).

| Route (`apps/web/src/app/[locale]/...`) | Page / Layout File | Inner Shell / Container | Notes |
| :--- | :--- | :--- | :--- |
| `/[locale]` | `apps/web/next.config.ts:11` | Redirect (`307`) | Redirects `/:locale(en\|zh)` -> `/:locale/docs` |
| `/[locale]/docs` | `docs/page.tsx:21-25` | `WorkspaceShell` (`.page-shell-workspace`) | Wraps `<DocsHomeFeature />` |
| `/[locale]/docs/[slug]` | `docs/[slug]/page.tsx:29-35` | `DocsReferenceShell` (via `DocsArticleFeature`, `docs-article-feature.tsx:26-45`) | `layoutMode={page.layoutMode}` (`sidebar` or `single` / `reading`), optional `DocsArticleSidebar`, `DocsArticleRightRail`, `DocsImportSuccessToast` |
| `/[locale]/docs/series/[collectionSlug]/[articleSlug]` | `docs/series/[collectionSlug]/[articleSlug]/page.tsx:34-40` | `DocsReferenceShell` (via `DocsArticleFeature`) | Same as above with `backToListHref` |
| `/[locale]/docs/archive` | `docs/archive/page.tsx:4-11` | Redirect | Redirects to `/${locale}/docs` |
| `/[locale]/docs/reference` | `docs/reference/page.tsx:4-11` | Redirect | Redirects to `/${locale}/docs` |
| `/[locale]/docs/import-preview/[draftId]` | `docs/import-preview/layout.tsx:4-12` + `docs/import-preview/[draftId]/page.tsx:22-28` | `DocsReferenceShell` (via `ImportPreviewFeature`, `import-preview-feature.tsx:20-55`) | Owner-gated in `layout.tsx` via `requireOwner()`. Overrides `--docs-sidebar-width: 520px`, `--docs-shell-max-width: 1820px`, adds `.page-shell-docs-import-preview`. |
| `/[locale]/docs/import-preview/[draftId]/confirm` | `docs/import-preview/[draftId]/confirm/route.ts` | Route Handler (no shell) | POST confirm endpoint |
| `/[locale]/notes` | `notes/page.tsx:20-24` | `SimpleShell` (`.page-shell-simple`) | Wraps `<NotesHomeFeature />` |
| `/[locale]/notes/[slug]` | `notes/[slug]/page.tsx:28-33` | `DocsReferenceShell` (via `DocsArticleFeature`) | Reuses `DocsArticleFeature` |
| `/[locale]/roadmap` | `roadmap/page.tsx:15-178` + `roadmap/error.tsx:6-10` | `WorkspaceShell` (`.page-shell-workspace`) | Wraps `<RoadmapSurface />` (or `<RoadmapEmptyState />`). `error.tsx` renders `<RoadmapError />` without `WorkspaceShell`. |
| `/[locale]/dashboard` | `dashboard/page.tsx:11-15` | `WorkspaceShell` (`.page-shell-workspace`) | Wraps `<TokenDashboardPage />` from `@incept/dashboard/next` |
| `/[locale]/about` | `about/page.tsx:17` | Bare `<main>` inside `AboutFeature` (`apps/web/src/features/about/index.tsx:16-76`) | Does **not** use `SimpleShell` / `WorkspaceShell`; uses `<main className="mx-auto w-full max-w-[var(--docs-shell-max-width)] ...">` (nested `<main>` inside `AppShell`'s `<main className="app-main">`). |
| `/[locale]/about/activity` | `about/activity/page.tsx:20-27` | Bare `<main>` inside `AboutActivityFeature` (`apps/web/src/features/about/activity.tsx:294-411`) | Uses `<main className="mx-auto w-full max-w-[1060px] ...">` (also nested `<main>` inside `AppShell`). |
| `/[locale]/settings` | `settings/page.tsx:30-40` | `SettingsShell` (`.page-shell-settings`) | Receives `sidebar={<SettingsPageSidebar />}` and `<SettingsPageContent />` |
| `/[locale]/settings/access/[credential]` | `settings/access/[credential]/route.ts` | Route Handler (no shell) | Access credential route |
| `/[locale]/tools/playback` | `tools/playback/page.tsx:6-14` | Redirect | Redirects to `/${locale}/settings?section=music` |

### 2.2 Media Rewrites (`apps/web/next.config.ts:14-20`)

In `beforeFiles`:
- `/favicon.ico` -> `/icon.svg`
- `/_docs-media/:fileName` -> `/api/docs/media/:fileName`
- `/_music-media/:fileName` -> `/api/music/media/:fileName`

### 2.3 Mount Manifest Slots & Overlays

Defined in `apps/web/src/mount/registry.ts:17-20` and `apps/web/src/mount/music.ts:14-47`:
- **Provider wrappers**:
  - `depth: 'provider-chain'`, `order: 0`: `music.preferences` -> `MusicPlayerPreferencesProvider` (`apps/web/src/components/base/app-providers.tsx:18`)
  - `depth: 'root-layout'`, `order: 0`: `music.runtime` -> `MusicPlayerRuntimeMount` (`apps/web/src/app/layout.tsx:12`)
- **Floating overlays** (`renderFloatingOverlays(mountManifest)` in `apps/web/src/app/[locale]/layout.tsx:35`):
  - `id: 'music.floating'`, `order: 0`: `MusicFloatingOverlay` (`apps/web/src/mount/music-components.tsx:19-29`), which passes `locale`, `locales: localeConfig.locales`, and `MUSIC_HIDDEN_ROUTE_PREFIXES = ['/settings', '/docs/import-preview']` (`music-components.tsx:13-16`) to `MusicPlayerFloatingMount`.
  - `createMusicPlayerRoutePolicy` (`packages/music/src/react/music-player/adapter/player-route-policy.ts:23-33`) strips the locale prefix (`toLocaleFreePath`) and hides the floating UI (without pausing audio) when `localeFreePath === prefix || localeFreePath.startsWith(`${prefix}/`)`.
- **Layout slots**: `renderLayoutSlot(mountManifest, 'shell-after')` in `apps/web/src/app/[locale]/layout.tsx:36` (no contributions registered currently).
- **Settings sections**: `id: 'music'`, `visibility: 'public'`, `order: 0`, `panel: MusicSettingsSectionPanelHost` (`apps/web/src/mount/music.ts:39-47`), paired with `settingsSectionServerLoaders` (`apps/web/src/mount/server.ts:7-9`, owner-gated in `loadSettingsSectionContributionData`).

---

## 3. `@source` Scanning, `transpilePackages` & Cross-Package Imports

### 3.1 Tailwind v4 `@source` & CSS Boundaries

In `apps/web/src/app/globals.css:1-8`:
- `@import 'tailwindcss';`
- `@source '../../../../packages/roadmap/src';` (scoped to `src/`)
- `@source '../../../../packages/dashboard/src';` (scoped to `src/`)
- `@source '../../../../packages/music';` (**unscoped** to `packages/music` root rather than `packages/music/src`)
- Host stylesheets imported in order: `../styles/tokens.css`, `../styles/theme.css`, `../styles/motion.css`, `../styles/layout.css`
- Feature package CSS: `packages/dashboard/src/react/token-dashboard-feature.tsx:3` directly executes `import './dashboard.css';` (CSS side-effect import inside a `'use client'` component).

### 3.2 `transpilePackages` (`apps/web/next.config.ts:27`)

```ts
transpilePackages: ['@incept/db', '@incept/music', '@incept/roadmap', '@incept/dashboard']
```

### 3.3 Cross-Package Import Graph

- **Host (`apps/web`) -> `@incept/dashboard`**:
  - `apps/web/src/app/[locale]/dashboard/page.tsx`: `@incept/dashboard/next` (`TokenDashboardPage`), `@incept/dashboard/adapters` (`trustedDashboardEnabled`)
  - `apps/web/src/app/api/dashboard/**`: `@incept/dashboard/next` (`dashboardUsageGet`, `dashboardImportsGet`, `dashboardImportPreviewPost`, `dashboardImportCommitPost`), `@incept/dashboard/adapters`
  - `apps/web/src/i18n/loaders/get-messages.ts`: `@incept/dashboard/messages/zh`, `@incept/dashboard/messages/en`
  - `apps/web/src/server/sync/__tests__/**`: `@incept/dashboard/sync` (`SyncExecutor`, `SyncTransportError`)
- **Host (`apps/web`) -> `@incept/roadmap`**:
  - `apps/web/src/app/[locale]/roadmap/page.tsx`, `error.tsx`: `@incept/roadmap/react` (`RoadmapChrome`, `RoadmapError`)
  - `apps/web/src/features/roadmap/components/roadmap-surface.tsx`, `surface-navigation.tsx`: `@incept/roadmap/domain`, `@incept/roadmap/ports`, `@incept/roadmap/react` (`RoadmapBoard`, `RoadmapToolbar`, `IconChevronDown`, `IconProjectTag`)
  - `apps/web/src/server/roadmap/assembly.ts`, `resolve-selection.ts`: `@incept/roadmap/next`, `@incept/roadmap/adapters`, `@incept/roadmap/ports`, `@incept/roadmap/domain`
- **Host (`apps/web`) -> `@incept/music`**:
  - `apps/web/src/mount/music.ts`, `music-components.tsx`: `@incept/music/application` (`MusicAdminData`), `@incept/music/react` (`MusicPlayerPreferencesProvider`, `MusicPlayerRuntimeMount`, `MusicPlayerFloatingMount`, `MusicSettingsPanel`, label helpers)
  - `apps/web/src/mount/server.ts`: `@incept/music/application` (`readMusicAdminData`)
  - `apps/web/src/server/music/assembly.ts`: `@incept/music/next`, `@incept/music/adapters`, `@incept/music/ports`
  - `apps/web/src/test/setup.ts`: `@incept/music/testing/setup`
- **Package-to-Package**: `@incept/music`, `@incept/roadmap`, and `@incept/dashboard` do **not** import each other or `@/components/*` from `apps/web`; `@incept/music` and `@incept/roadmap` depend on `@incept/db`. Because there is no shared `@incept/ui` package, each package duplicates UI primitives locally and relies on host CSS variables (`--color-*`, `--badge-*`, `--shadow-*`) with inline fallbacks.

---

## 4. Inventory of Duplicated / Fragmented UI Primitives

### 4.1 Custom Select / Dropdowns (8 implementations)

| Component | File & Line Range | Prop Shape | Behavior & Styling Differences |
| :--- | :--- | :--- | :--- |
| `CustomSelect` | `apps/web/src/features/settings/account/custom-select.tsx:10-162` | `{ id, value, onChange, options: SelectOption[], disabled?, className? }` | Renders hidden `<select className="sr-only">` for form/test compatibility; `mousedown` outside close; `ArrowDown`/`ArrowUp` cycles value without opening/moving focus inside menu; check icon (`✓` SVG). |
| `DocsSelect` | `apps/web/src/features/settings/docs/components/docs-select.tsx:10-150` | `{ value, options: DocsSelectOption[], ariaLabel, dotColor?, onChange, className? }` | No hidden `<select>`; `pointerdown` outside close; `role="listbox"` + `role="option"` with `aria-controls`; optional leading `dotColor` in trigger; sky dot indicator on selected option. |
| `MusicSelect` | `packages/music/src/react/settings/music-select.tsx:10-149` | `{ value, options: MusicSelectOption[], ariaLabel, disabled?, onChange, className?, buttonClassName? }` | Near-identical copy of `DocsSelect`, but hardcodes `var(--badge-sky-dot)` in trigger and adds `buttonClassName` prop. |
| `MusicMultiSelect` | `packages/music/src/react/settings/music-multi-select.tsx:14-146` | `{ values: string[], options: MusicMultiSelectOption[], ariaLabel, placeholder, disabled?, onToggle, className?, buttonClassName? }` | Pill-shaped trigger (`rounded-full`), `aria-multiselectable="true"`, stays open on toggle, renders `✓` glyph (`var(--badge-sky-icon)`), supports per-option `disabled` and `title`. |
| `ProjectPicker` | `packages/dashboard/src/react/imports/project-picker.tsx:5-85` | `{ value, options, label, searchLabel, emptyLabel, disabled, onChange }` | Uses native Popover API (`popover="manual"`, `showPopover()`/`hidePopover()`) with `useLayoutEffect` viewport clamping, embedded search `<input>`, `Home`/`End`/`Arrow` keyboard navigation, and `dashboard-project-picker-*` CSS classes. |
| `RoadmapToolbar` project menu | `packages/roadmap/src/react/roadmap-toolbar.tsx:224-282` | Inline inside `RoadmapToolbar` (`projects`, `currentProjectKey`, `hrefs`) | Navigation `<a href>` items inside `<ul role="listbox">`, `mousedown` outside close, `--roadmap-*` tokens. |
| `ProjectSelector` | `apps/web/src/features/roadmap/components/surface-navigation.tsx:81-163` | `{ projects, currentProject, locale, pathname, label, activeSurface? }` | Duplicates `RoadmapToolbar`'s project dropdown on the host side using `NavigationLink`. |
| `RoadmapDetailModal` Type/Tags pickers | `packages/roadmap/src/react/roadmap-detail-modal.tsx:815-986` | Inline `openSelector === 'type' \| 'tags'` | Pill triggers styled via `typeSelectorStyles` / `prioritySelectorStyles` with `--roadmap-*` vars + hex fallbacks. |

### 4.2 Segmented Controls & Pill Tabs (6 implementations)

| Component | File & Line Range | Prop Shape | Behavior & Styling Differences |
| :--- | :--- | :--- | :--- |
| `SettingsSegmentedControl` (host) | `apps/web/src/features/settings/shared/settings-renderer.tsx:23-60` | `{ options: SettingsOption[], selected: string, onSelect: (id: string) => void, isInteractive?: boolean }` | No `role="group"` or `aria-pressed`; `px-3.5 py-1.5 text-[0.78rem]`, active uses `bg-[var(--color-bg)] shadow-[var(--shadow-card-sm)]`. |
| `SettingsSegmentedControl` (music) | `packages/music/src/react/settings/music-settings-panel.tsx:97-134` | `{ options: Array<{ id: string; label: string }>, selected: string, onSelect, isInteractive?: boolean }` | Direct copy of host `SettingsSegmentedControl` with `px-3` instead of `px-3.5`. |
| Inline language segmented control | `apps/web/src/features/settings/language/language-settings-panel.tsx:38-43` | Inline `<div role="group">` | Adds `role="group"`, `aria-pressed`, and `focus-visible:ring-2`. |
| `.dashboard-segmented` | `packages/dashboard/src/react/components/dashboard-toolbar.tsx:46-53` | Inline `<div className="dashboard-segmented" role="group">` | Styled via `dashboard.css` classes, uses `aria-pressed` + `data-active`. |
| `RoadmapSwitcher` & `SurfaceNavigation` | `packages/roadmap/src/react/roadmap-switcher.tsx:12-45`, `apps/web/src/features/roadmap/components/surface-navigation.tsx:37-76` | Link-based `<nav>` pill groups | `rounded-full border bg-[var(--roadmap-lane-bg)] p-1` container with `<a>` / `<Link>` items and `aria-current`. |
| `PlayerLibrarySwitcher` | `packages/music/src/react/music-player/components/player-library-switcher.tsx:15-62` | `{ copy, libraries, selected, onSelect }` | Horizontally scrollable `role="group"` chips with `aria-pressed`, `data-player-interactive`, and `var(--badge-sky-dot)` active indicator. |

### 4.3 Toasts / Floating Notifications (2 implementations)

| Component | File & Line Range | Prop Shape | Behavior & Styling Differences |
| :--- | :--- | :--- | :--- |
| `DocsImportSuccessToast` | `apps/web/src/features/docs/article/docs-import-success-toast.tsx:12-64` | `{ visible: boolean }` | Fixed top-right (`top-[calc(var(--navbar-height)+1rem)] z-40`), 4200ms auto-dismiss, cleans `?imported` query param via `router.replace`, hardcoded `border-emerald-200/70 dark:bg-[#101713]/96`. |
| `RoadmapToolbar` toast | `packages/roadmap/src/react/roadmap-toolbar.tsx:45-63, 184-220` | Internal `toast` state (`type: 'success' \| 'error'`) | Top-right fixed (`top-[calc(var(--navbar-height,64px)+1rem)] z-50`), supports `success` (4200ms) & `error` (6000ms) with manual `✕` dismiss button; uses hardcoded `shadow-[0_16px_40px_rgba(15,23,42,0.08)]` and Tailwind/hex colors (`border-emerald-200/70 bg-white/96 dark:bg-[#101713]/96`, `border-rose-200/70 dark:bg-[#181012]/96`, `text-emerald-700`/`text-rose-700`). |

### 4.4 Badges & Status Pills (5 implementations)

| Component | File & Line Range | Prop Shape | Styling |
| :--- | :--- | :--- | :--- |
| `ProviderBadge` | `packages/dashboard/src/react/components/provider-badge.tsx:5-95` | `{ provider: ModelProviderFamily }` | `rounded-full border px-2 py-0.5 text-[0.64rem]` with leading dot, maps 9 providers to `--badge-*-{bg,border,fg,dot}` / `--surface-chip-*`. |
| `CredibilityPill` | `packages/dashboard/src/react/components/credibility-pill.tsx:5-47` | `{ label: string; tone: 'sky' \| 'indigo' \| 'emerald' \| 'rose' }` | `rounded-md border px-1.5 py-0.5 text-[0.64rem]`, no dot, `--badge-*-{bg,border,fg}`. |
| `RoadmapChip` | `packages/roadmap/src/react/roadmap-chip.tsx:64-107` | `{ kind: 'type', entryType?, label } \| { kind: 'priority', priority, label }` | `rounded-full border px-2.5 py-0.5 text-[0.74rem]`, icon or dot + text, `--roadmap-*` vars with hex fallbacks. |
| `SettingsStaticControl` (`status`) | `apps/web/src/features/settings/shared/settings-renderer.tsx:68-90` | `row.controlType === 'status'` | `rounded-full border px-3 text-[0.78rem] shadow-[var(--shadow-card-sm)]`, `--badge-amber-*` / `--badge-emerald-*`. |
| `DocsSettingsPanel` count badge | `apps/web/src/features/settings/docs/docs-settings-panel.tsx:19-22` | Inline `<span>` | `rounded-full border border-[var(--surface-chip-border)] bg-[var(--surface-chip-bg)]` with `--badge-indigo-dot`. |

### 4.5 Buttons, Boolean Toggles & Context Menus

- **Boolean toggles**: `SettingsBooleanToggle` is duplicated identically between `apps/web/src/features/settings/shared/settings-renderer.tsx:133-166` and `packages/music/src/react/settings/music-settings-panel.tsx:136-172` (music adds optional `ariaLabel`).
- **Action buttons**: No shared `<Button>` primitive exists. Host settings/dialogs use inline Tailwind classes (e.g. `bg-[#5ba4cf]` primary in `recovery-codes-dialog.tsx:63` and `roadmap-detail-modal.tsx:1053`), Dashboard uses `.dashboard-import-button` / `.dashboard-refresh-button` / `.dashboard-expand-button` (`dashboard-toolbar.tsx:76-82`, `expand-rows-button.tsx:44`), and Music uses inline pill buttons + `MusicDeleteMenu` (`packages/music/src/react/settings/music-delete-menu.tsx:33-131`) with two-step confirm.

### 4.6 Callouts & Alert Boxes

- `DocsCalloutBlock` (`apps/web/src/features/docs/shared/renderers/blocks/docs-callout-block.tsx:4-37`): `{ tone, title, text, variant?: 'default' | 'soft' | 'context' }` using `--callout-*` CSS variables.
- Inline error/status callouts in `RecoveryCodesDialog` (`recovery-codes-dialog.tsx:57`, `--badge-rose-*`) and `ImportDialog` (`import-dialog.tsx:40-44`, `--badge-rose-dot` / `--color-row-bg`).

### 4.7 Modals / Dialogs (3 implementations)

| Component | File & Line Range | Mechanism & Accessibility | Scroll Lock & Styling |
| :--- | :--- | :--- | :--- |
| `RecoveryCodesDialog` | `apps/web/src/features/settings/account/recovery-codes-dialog.tsx:5-69` | Native `<dialog>` + `.showModal()`, `onCancel` prevented, focuses `continueButton` on mount, restores `previousFocus`. | Locks `document.body.style.overflow = 'hidden'`; uses `--roadmap-border`/`--roadmap-modal-bg` fallback tokens (!). |
| `ImportDialog` | `packages/dashboard/src/react/imports/import-dialog.tsx:10-58` | Native `<dialog>` + `.showModal()`, `onCancel` blocked while `state.busy`, focuses heading `h2`. | Locks `overflow = 'hidden'` and `overscrollBehavior = 'none'` on both `<html>` and `<body>`; styled via `.dashboard-import-dialog` in `dashboard.css`. |
| `RoadmapDetailModal` | `packages/roadmap/src/react/roadmap-detail-modal.tsx:22-1067` | `createPortal(..., document.body)` custom fixed overlay (not `<dialog>`). | Custom backdrop/escape handling, `--roadmap-modal-bg` / `--roadmap-border` tokens. |

### 4.8 Settings Rows & Group Cards (3 implementations)

- `SettingsRowView` & `SettingsRows` (`apps/web/src/features/settings/shared/settings-renderer.tsx:239-392`): `rounded-2xl bg-[color:var(--color-row-bg)] p-4 sm:p-5`, `divide-y divide-[var(--color-nav-dropdown-border)]`, `md:grid-cols-[minmax(0,1fr)_auto]`.
- `PreferenceRow` & inline card (`packages/music/src/react/settings/music-settings-panel.tsx:174-284`): Duplicates `SettingsRowView` and group card markup; note line 230 references `text-[var(--badge-violet-icon)]`.
- Inline rows in `LanguageSettingsPanel` (`apps/web/src/features/settings/language/language-settings-panel.tsx:22-46`): Duplicates the same `rounded-2xl bg-[color:var(--color-row-bg)]` card and `grid` row layout with slightly different spacing (`py-4`, `h4` at `0.9375rem`).
