> **归档说明（2026-11-29）**：原文恢复自 `archive/design-system-v2-2026-11-21`（`8d921b5`）的 `docs/research/design-system-v2-baseline/01-style-and-token-audit.md`。
> 该实验未进入主线，后续 Web Frontend v2（`b485a05`）已取代其方向。本次仅回收文字报告，未恢复代码、截图、metrics JSON 或脚本。
> 正文中的路径、链接、截图引用与结论仅反映当时实验，不代表当前实现。

---

# 01 — Static Style & Token Audit (Stage 0 Baseline Freeze)

**Scope**: `apps/web/src` and `packages/{roadmap,dashboard,music}/src` (excluding `node_modules`, `.next`, and test files).
**Total non-test source files scanned**: 502 (`*.ts`, `*.tsx`, `*.css`, `*.mjs`, `*.js`).
**CSS files discovered**: 7 total.

---

## 1. Styling Layer Inventory

| File | Role | Layer / Scope | Key Contents |
| :--- | :--- | :--- | :--- |
| `apps/web/src/app/globals.css` | Entry stylesheet (198 lines) | Tailwind v4 `@import 'tailwindcss'`, `@source` directives, base resets, `.docs-code-block` Shiki bridge, custom overlay scrollbar | Imports `tokens.css` (L4), `theme.css` (L5), `motion.css` (L6), `layout.css` (L7); `@custom-variant dark (&:where(.dark, .dark *))` (L10) |
| `apps/web/src/styles/tokens.css` | Mixed primitive + derived semantic + layout tokens (55 lines) | `:root` (47 tokens) | Primitives (`--color-white`, `--color-black`, `--color-gray-*`), `color-mix()` derived surface/border/text tokens, `--radius-md/lg`, `--navbar-height`, `--z-feature-floating`, `--docs-*` layout dimensions |
| `apps/web/src/styles/theme.css` | Mode-switched semantic + feature tokens (282 lines) | `:root` (117), `.dark` (116), `html[data-eye-comfort-filter='warm']:not(.dark)` (41) | Core surfaces, navbar, shadows, scrollbar, `--roadmap-*`, `--badge-*`, `--callout-*` |
| `apps/web/src/styles/motion.css` | Motion tokens & audio bars (54 lines) | `:root` (3) + keyframes | `--duration-fast`, `--duration-base`, `--ease-standard`, `.navigation-pending`, `music-bar-1..3` with `prefers-reduced-motion: reduce` |
| `apps/web/src/styles/layout.css` | Page shell grids & breakpoints (229 lines) | Global classes + 4 media queries | `.app-shell`, `.page-shell-*`, fixed sidebars/rails (`z-index: 20`), breakpoints at `1800px`, `1680px`, `1480px`, `1023px` |
| `apps/web/src/features/settings/account/owner-login-success.module.css` | CSS Module (24 lines) | Scoped `.success`, `.check` | Keyframes `appear`, `draw` (300ms) with `prefers-reduced-motion: reduce` |
| `packages/dashboard/src/react/dashboard.css` | Package stylesheet (290 lines) | `.dashboard-*` classes + 1 local var | Segmented controls, refresh button/track, tables, trend chart, calendar, model matrix, import dialog, project picker (`@media max-width: 767px`) |

---

## 2. CSS Custom Property (`--*`) Inventory & Anomalies

**Summary Counts**:
- **Unique CSS custom properties defined in CSS files**: **171** (`tokens.css`: 47, `motion.css`: 3, `theme.css :root`: 117 with 2 overlapping `tokens.css`, `globals.css` `.docs-code-block`: 5, `dashboard.css`: 1).
- **Unique CSS custom properties referenced** via `var(--*)` or Tailwind `(--*)`: **168**.

### 2.1 Exact Conflicts & Load-Order Overwrites

1. **`tokens.css` vs `theme.css` overwrite (`--color-row-bg`, `--color-row-hover-bg`)**:
   - `apps/web/src/styles/tokens.css:16-17` defines:
     - `--color-row-bg: color-mix(in srgb, var(--color-nav-item-hover) 62%, transparent);`
     - `--color-row-hover-bg: color-mix(in srgb, var(--color-nav-item-hover) 55%, transparent);`
   - `apps/web/src/app/globals.css:4-5` imports `tokens.css` **before** `theme.css`.
   - `apps/web/src/styles/theme.css:36-37` (`:root`), `156-157` (`.dark`), and `252-253` (`warm`) unconditionally overwrite both tokens with explicit `rgba(...)` values, making `tokens.css:16-17` dead code.
2. **Forward-reference dependency (`tokens.css` → `theme.css`)**:
   - `apps/web/src/styles/tokens.css:11-35` references `--color-text`, `--color-surface`, `--color-nav-item-hover`, `--color-border`, `--color-accent`, `--color-text-soft`, `--color-bg`, which are not declared until `theme.css` (imported on the next line).
3. **Roadmap fallback divergence in `packages/roadmap/src`**:
   - `packages/roadmap/src/react/roadmap-detail-modal.tsx:41` uses fallback `var(--roadmap-status-completed, #059669)`, whereas `apps/web/src/styles/theme.css:57` defines `--roadmap-status-completed: #10b981`.
   - `packages/roadmap/src/react/roadmap-chip.tsx:13,19,25,43,49,55` and `roadmap-detail-modal.tsx:40-116` supply hardcoded `rgba(...)` fallbacks (e.g., `rgba(245, 158, 11, 0.22)`, `rgba(99, 102, 241, 0.18)`) that diverge from `theme.css:61-82` (`0.18`, `0.16`).
4. **Cross-package token coupling (`packages/dashboard/src/react/dashboard.css`)**:
   - `dashboard.css` relies on Roadmap feature tokens (`--roadmap-border`, `--roadmap-lane-bg`, `--roadmap-card-bg`, `--roadmap-card-hover-bg`, `--roadmap-border-hover`, `--roadmap-modal-bg`, `--roadmap-divider`, `--roadmap-chip-bg`) as primary values with `--color-*` as fallbacks (e.g., `dashboard.css:19-21, 39-40, 56-58, 238-239`).

### 2.2 Undefined / Runtime-Injected Custom Properties

1. **Missing / Undefined Token (Bug)**:
   - `--badge-violet-icon`: referenced in `packages/music/src/react/settings/music-settings-panel.tsx:230` (`text-[var(--badge-violet-icon)]`), **not defined in any CSS file** (`theme.css` only defines `amber`, `sky`, `indigo`, `emerald`, `rose`).
2. **Dynamic Template Token**:
   - `var(--badge-${colors[section]}-dot)` in `packages/dashboard/src/react/components/section-placeholder.tsx:9` (resolves at runtime to `--badge-sky-dot`, `--badge-indigo-dot`, `--badge-emerald-dot`, `--badge-amber-dot`).
3. **JS-Injected Inline Custom Properties (Expected Runtime Variables)**:
   - `--matrix-columns`, `--matrix-rows`: read in `packages/dashboard/src/react/dashboard.css:203-204`, set via inline `style` in `packages/dashboard/src/react/sections/overview/model-heatmap.tsx:17`.
   - `--trend-color`: read in `packages/dashboard/src/react/dashboard.css:171`, set via inline `style` in `packages/dashboard/src/react/sections/overview/trend-chart.tsx:55`.
   - `--shiki-light`, `--shiki-light-bg`, `--shiki-dark`, `--shiki-dark-bg`, `--shiki-dark-font-style`, `--shiki-dark-font-weight`, `--shiki-warm`, `--shiki-warm-bg`, `--shiki-warm-font-style`, `--shiki-warm-font-weight`: read in `apps/web/src/app/globals.css:40-96`, set via inline `style` from `apps/web/src/features/docs/code-highlighting/highlight-code.ts:137-143` and `docs-highlighted-code-block.tsx:16-24`.

### 2.3 Defined but Unreferenced Tokens (18 Dead/Unused Candidates)

- `apps/web/src/styles/theme.css`: `--badge-rose-icon` (`L103, L223`), `--color-pill-active-border` (`L32, L152, L248`), `--roadmap-border-subtle` (`L48, L168, L264`), `--roadmap-card-hover-border` (`L53, L173, L269`).
- `apps/web/src/styles/tokens.css`: `--color-surface-subtle` (`L14`), `--color-surface-muted` (`L15`), `--color-border-muted` (`L20`), `--color-border-input` (`L21`), `--color-border-table-head` (`L22`), `--color-border-faint` (`L25`), `--color-border-focus` (`L27`), `--settings-nav-active-bg` (`L12`), `--settings-nav-active-border` (`L11`), `--shadow-segmented-pill` (`L35`), `--docs-right-rail-edge-padding` (`L39`), `--color-gray-100` (`L49`).
- `apps/web/src/styles/motion.css`: `--duration-base` (`L3`), `--ease-standard` (`L4`).

### 2.4 Mode Coverage Gaps (`:root` vs `.dark` vs `warm`)

- **`.dark` (`theme.css:121-238`)**: Defines **116** of 117 `:root` tokens. Only `--callout-default-bg` (`L118`) is omitted (inherits `:root` `color-mix()` using `--color-nav-item-active`). Note: `--roadmap-border`, `--roadmap-border-subtle`, `--roadmap-border-hover`, `--roadmap-type-*-border`, and `--roadmap-priority-*-border` are overridden to `transparent` in `.dark` (`L167-202`).
- **`html[data-eye-comfort-filter='warm']:not(.dark)` (`theme.css:240-282`)**: Defines only **41** of 117 `:root` tokens (**76 tokens un-overridden**):
  - **Missing core semantic tokens**: `--color-text`, `--color-text-soft`, `--color-text-muted`, `--color-accent`, `--color-border`, `--color-navbar-border`, `--color-nav-item*`, `--color-nav-muted`, `--color-nav-dropdown-border`, `--color-nav-dropdown-description`, `--color-nav-search-border`, `--color-nav-search-hover-border`, `--color-nav-search-placeholder`, `--color-nav-create-*`, `--shadow-*` (all 5 shadows).
  - **Missing feature tokens**: All `--roadmap-status-*` (5), `--roadmap-type-*` (12), `--badge-*` (25), `--callout-*` (11).

---

## 3. Hardcoded Colors, Z-Index, Outliers & Shiki Mapping

### 3.1 Hardcoded Colors in TS/TSX & Package CSS

- **Hex literals in TS/TSX**: **114** occurrences across 12 files:
  - `apps/web/src/features/about/activity.tsx:15-18, 22-25` (8 hex pairs for GitHub/warm contribution calendar).
  - `apps/web/src/features/docs/home/components/docs-home-add-card.tsx:10, 35, 43, 51` (15 hex values for card gradient/text/button).
  - `apps/web/src/features/docs/shared/renderers/blocks/docs-paragraph-block.tsx:38, 49` (8 hex values for `<mark>` highlight and inline `<code>`).
  - `apps/web/src/features/docs/shared/renderers/blocks/docs-code-block.tsx:60` (`#9a9a9a`, `#f6f6f6`, `#333333`).
  - `apps/web/src/features/docs/shared/renderers/blocks/docs-checklist-block.tsx:12` (`#4d9dff`).
  - `apps/web/src/features/docs/article/docs-import-success-toast.tsx:51` (`#101713`).
  - `apps/web/src/features/docs/code-highlighting/highlight-code.ts:141-142` (`#111827`, `#ffffff` fallback).
  - `apps/web/src/features/settings/account/owner-account-panel.tsx:16, 362` (`#3b82f6` focus ring, `#5ba4cf` / `#4a93be` primary CTA), `password-input.tsx:30` (`#5ba4cf`), `recovery-codes-dialog.tsx:63` (`#5ba4cf` / `#4a93be`).
  - `packages/roadmap/src/react/roadmap-detail-modal.tsx:499, 537, 553, 608, 611, 635-636, 668, 713, 734, 751, 760, 779, 1000, 1053` (focus `#3b82f6`, CTA `#5ba4cf`/`#4a93be`, error `#b91c1c`, SVG `#10b981`/`#ffffff`, plus `var(--roadmap-*, #hex)` fallbacks in `icons.tsx:158-162`, `roadmap-chip.tsx:10-52`, `roadmap-toolbar.tsx:234, 273`, `surface-navigation.tsx:127, 141`).
  - `packages/roadmap/src/react/roadmap-toolbar.tsx:189-190` (`#101713`, `#181012` dark toast bg).
- **Hardcoded `rgb`/`rgba`/`hsl` in TS/TSX**: **37** occurrences:
  - 36 `rgba(...)` fallbacks in `packages/roadmap/src/react/roadmap-chip.tsx:12-55` (13) and `roadmap-detail-modal.tsx:40-116` (23).
  - 1 dynamic `hsl(...)` generator in `packages/dashboard/src/react/sections/overview/trend-series.ts:44`.
- **Hardcoded colors in `packages/dashboard/src/react/dashboard.css`**:
  - `#5ba4cf` / `#4a93be` / `white` (`L255-256` `.dashboard-import-button.is-primary`).
  - Inline SVG stroke `%238b93a1` (`L77` `select.dashboard-refresh-button`).
  - `rgba(15, 23, 42, ...)` / `rgb(15 23 42 / ...)` shadows (`L42, L63, L251`), `rgb(0 0 0 / ...)` backdrop/shadows (`L241, L244-245, L279`).
- **Tailwind Named Palette Utilities**: **14** occurrences (`border-emerald-*`, `text-emerald-*`, `border-rose-*`, `text-rose-*`, `from-rose-400`, `to-amber-50` in `docs-import-success-toast.tsx:51-52`, `roadmap-toolbar.tsx:189-198`, `roadmap-detail-modal.tsx:996`).
- **Tailwind `black`/`white` Utilities**: **41** occurrences (e.g., `bg-black/45`, `dark:bg-black/72`, `bg-white/96`, `border-black/[0.06]`, `dark:border-white/[0.08]`, `text-white`, `ring-black/20`, `dark:ring-white/20` across `docs-home-card.tsx`, `docs-home-add-card.tsx`, `owner-account-panel.tsx`, `recovery-codes-dialog.tsx`, `roadmap-detail-modal.tsx`, `player-compact.tsx`, `player-expanded.tsx`, `player-orb.tsx`).

### 3.2 Hardcoded `z-index` Inventory (28 occurrences)

Only Music floating player uses a token (`--z-feature-floating: 45` in `tokens.css:9`, used in `music-player-floating.tsx:210, 227`). All other 26 layers are hardcoded:
- `z-50`: `site-header.tsx:171, 222`, `roadmap-detail-modal.tsx:455`, `roadmap-toolbar.tsx:185`, `dashboard.css:279` (`.dashboard-project-picker-menu`).
- `z-40`: `docs-import-success-toast.tsx:50`, `custom-select.tsx:120`, `music-delete-menu.tsx:90`.
- `z-30`: `docs-select.tsx:111`, `roadmap-detail-modal.tsx:856, 945`, `music-multi-select.tsx:104`, `music-select.tsx:111`.
- `z-20`: `layout.css:55, 69, 139`, `surface-navigation.tsx:132`, `roadmap-toolbar.tsx:253`.
- `z-10`: `docs-code-block.tsx:28`, `player-compact.tsx:83, 88`.
- `z-index: 1..3`: `dashboard.css:130, 135, 207, 249, 273`.

### 3.3 Arbitrary Radius, Typography & Sizing Outliers

- **Arbitrary radii**: `rounded-[14px]` (33), `rounded-[12px]` (16), `rounded-[10px]` (14), `rounded-[6px]` (8), `rounded-[8px]` (7), `rounded-[7px]` (7), `rounded-[9px]` (7), `rounded-[16px]` (5), `rounded-[0.8rem]` (4), `rounded-[4px]` (3), `rounded-[11px]` (2), `rounded-[2px]` (2), `rounded-[15px]` variants (4), `rounded-[5px]` (1), `rounded-[0.75rem]` (1), `rounded-[1rem]` (1), `rounded-[0.34rem]` (1), `rounded-[0.28rem]` (1). Meanwhile `--radius-md` (`14px`) and `--radius-lg` (`20px`) in `tokens.css:5-6` are only referenced 3 times each.
- **Arbitrary font sizes**: Heavy proliferation of ad-hoc `rem`/`px` sizes outside Tailwind's default scale, led by `text-[0.8125rem]` (57), `text-[0.72rem]` (48), `text-[0.7rem]` (41), `text-[0.75rem]` (30), `text-[0.78rem]` (29), `text-[0.68rem]` (27), `text-[0.82rem]` (23), `text-[0.9375rem]` (22), `text-[0.8rem]` (21), `text-[0.74rem]` (19), `text-[0.95rem]` (17), `text-[0.76rem]` (16), `text-[0.73rem]` (14), `text-[0.84rem]` (14).

### 3.4 Shiki / Code Highlighting Theme Mappings

- **Palette config** (`apps/web/src/features/docs/code-highlighting/palette.ts:16-39`):
  - `vscode`: `{ light: 'light-plus', dark: 'dark-plus', warm: 'rose-pine-dawn' }`
  - `github`: `{ light: 'github-light', dark: 'github-dark', warm: 'rose-pine-dawn' }`
  - `vitesse`: `{ light: 'vitesse-light', dark: 'vitesse-dark', warm: 'rose-pine-dawn' }`
- **Highlighter** (`apps/web/src/features/docs/code-highlighting/highlight-code.ts:69-84, 124-143`): Preloads all 7 Shiki themes; emits `--shiki-light` / `--shiki-light-bg` on the container (fallback `#111827` / `#ffffff`) and per-token `--shiki-dark*` / `--shiki-warm*` inline CSS variables.
- **CSS bridge** (`apps/web/src/app/globals.css:39-97`): Maps `--shiki-light*`, `--shiki-dark*`, and `--shiki-warm*` to `--docs-code-border`, `--docs-code-toolbar-text`, `--docs-code-toolbar-hover`, `--docs-code-toolbar-hover-text`, and `--docs-code-toolbar-divider` using `color-mix()`.

---

## 4. Mapping to Future 4-Layer Token Architecture

| Target Layer | Current State & Migration Action |
| :--- | :--- |
| **01 Primitive** | Consolidate `--color-white/black/gray-*` (`tokens.css:47-54`), primary CTA `#5ba4cf`/`#4a93be` (repeated in `owner-account-panel.tsx`, `recovery-codes-dialog.tsx`, `roadmap-detail-modal.tsx`, `dashboard.css`), focus blue `#3b82f6`, and shared neutral/semantic ramps. Remove dead `--color-gray-100`. |
| **02 Semantic** | Merge `theme.css` + `tokens.css` derived `color-mix()` tokens into one deterministic load order; eliminate `--color-row-bg` / `--color-row-hover-bg` overwrite; complete `warm` mode overrides for `--color-text*`, `--color-border*`, `--shadow-*`, `--badge-*`, `--callout-*`; formalize `--z-*` scale (`base`, `sticky`, `sidebar`, `dropdown`, `popover`, `toast`, `floating`, `header`, `modal`) and `--radius-*` / `--text-*` scales. |
| **03 Component** | Tokenize `.docs-code-block` (`globals.css:39-97`), `.dashboard-*` (`dashboard.css`), toasts (`docs-import-success-toast.tsx`, `roadmap-toolbar.tsx`), modals/backdrops (`bg-black/45`, `dark:bg-black/72`), and primary buttons (`#5ba4cf`) into shared component tokens without cross-domain `--roadmap-*` leakage into Dashboard. |
| **04 Feature** | Keep domain-scoped namespaces: `--roadmap-*` (aligning `roadmap-chip.tsx` / `roadmap-detail-modal.tsx` fallbacks with CSS), `--badge-violet-icon` (add missing definition for Music settings), `--docs-*` layout/prose/callout tokens, `--activity-heatmap-*` (tokenize `activity.tsx` hex pairs), and `--shiki-*` bridge. |
