> 2026-11-29 链接勘误：当前未保留或位于私有临时区的历史证据链接已改为纯文本；原始路径仅用于历史定位。

> **归档说明（2026-11-29）**：原文恢复自 `archive/design-system-v2-2026-11-21`（`8d921b5`）的 `docs/research/design-system-v2-baseline/06-stage-0.5-verification-comparison.md`。
> 该实验未进入主线，后续 Web Frontend v2（`b485a05`）已取代其方向。本次仅回收文字报告，未恢复代码、截图、metrics JSON 或脚本。
> 正文中的路径、链接、截图引用与结论仅反映当时实验，不代表当前实现。

---

# Stage 0.5 Mobile & Responsive Verification Comparison (Before vs After)

- **Worktree / Branch**: `D:\Desktop\code\code\Incept\.worktrees\incept-design-v2` (`refactor/design-system-v2`)
- **Runner**: `scripts/verify-stage-0.5-mobile.mjs` (`--phase=before` @ `2026-11-13T16:00:55.500Z`, `--phase=after` @ `2026-11-13T16:28:09.802Z`)
- **Data Isolation**: PostgreSQL `?schema=design_baseline` with anonymized synthetic Docs, Series, Note, About, Roadmap, Music silent WAV fixtures, cleared `GITHUB_ACTIVITY_*`, and deterministic `/api/dashboard/usage*` payloads (zero real-DB PII)
- **7-Viewport Matrix**: `w320` (`320x568`), `w375` (`375x667`), `w390` (`390x844`), `w430` (`430x932`), `w768` (`768x1024`), `w1023` (`1023x900`), `w1024` (`1024x900`) across 8 routes (`56` checks per phase)

---

## 1. Summary Delta (Before vs After)

| Metric | Stage 0.5 Before | Stage 0.5 After | Status |
| :--- | :--- | :--- | :--- |
| Matrix checks (`8 routes × 7 viewports`) | `56` | `56` | Pass |
| Matrix HTTP `200` / console / page / `>=400` errors | `56/56` `200`, `0` errors | `56/56` `200`, `0` errors | Pass |
| Matrix anomalies (`overflow > 0` or `mains !== 1`) | `21` | `0` | Fixed |
| `/zh/about/activity` horizontal overflow (`320 / 375 / 390 / 430`) | `+312px / +257px / +242px / +202px` | `0px / 0px / 0px / 0px` | Fixed |
| Nested `<main>` landmarks (`zh-docs`, `zh-about`, `zh-about-activity`) | `mains = 2` (all `21` checks) | `mains = 1` (all `56` matrix checks) | Fixed |
| Captured PNG artifacts (`before/` / `after/`) | `37` non-empty PNGs | `37` non-empty PNGs | Verified |

---

## 2. Interactive & Breakpoint Verification Table

| Probe | Before (`_mobile-probe-metrics.json`) | After (`_mobile-probe-metrics.json`) | Outcome |
| :--- | :--- | :--- | :--- |
| **1. Mobile Nav Drawer** (`/zh/docs` @ `320x568`) | `ariaExpanded`: `null -> null`; toggle size `32x24px`; `drawerOverflowY: visible`; `drawerScrollHeight/ClientHeight: 583/583`; `drawerBottom: 648 > 568` | `ariaExpanded`: `"false" -> "true"`; toggle size `48x36px`; `drawerOverflowY: auto`; `drawerScrollHeight/ClientHeight: 583/503`; `drawerBottom: 568` | Fixed (scrollable within `100dvh`) |
| **2a. Docs Series Mobile Toggle** (`390x844`) | `hasMobileOutlineOrSeriesToggle: false`; no `<1024px` series/outline access | `hasMobileOutlineOrSeriesToggle: true` (`"专栏目录"`); `drawerOpened: true`; `drawerClosedCleanly: true` | Fixed |
| **2b. Docs Series Tablet Toggle** (`768x1024`) | `hasMobileOutlineOrSeriesToggle: false` (`desktopSidebarVisible: false`, `desktopOutlineAsideVisible: false`) | `hasMobileOutlineOrSeriesToggle: true` (`"专栏目录"`); `drawerOpened: true`; `drawerClosedCleanly: true` | Fixed |
| **3a. Dashboard Controls & Matrix** (`320x568`) | `.dashboard-analysis-controls` fixed `64px`; distribution metric `112px`; `rowHeaderWidth: 240px` > viewport `232px` -> **`visibleDateColumnsWidth: 0px`** | Controls fluid `85px` (`controlsClipped: false`); distribution metric `80px`; `rowHeaderWidth: 120px` -> **`visibleDateColumnsWidth: 112px`** | Fixed |
| **3b. Dashboard Controls & Matrix** (`390x844`) | Distribution metric `112px`; `rowHeaderWidth: 240px` -> `visibleDateColumnsWidth: 62px` | Distribution metric `80px`; `rowHeaderWidth: 120px` -> **`visibleDateColumnsWidth: 182px`** | Fixed |
| **4a. Music Floating Dock Clearance** (`/zh/docs` @ `390x844`) | `lastContentLinkBottomAtScrollEnd: 764` (`playerTop: 778`) | `lastContentLinkBottomAtScrollEnd: 676` (`102px` clearance above `playerTop: 778`) | Fixed (`padding-bottom: 5.5rem`) |
| **4b. Music Bar Touch Targets** (`390x844`) | Play `40x40`, Speed `28x21`, Expand `28x28` (`sub36px: 2`, `sub44px: 3`) | Play `40x40`, Speed `32x36`, Expand `36x36` (`sub36px: 1`, `sub44px: 3`) | Improved (`36px+` height on all controls) |
| **4c. Music Expanded Playlist** (`/zh/about` @ `320x568`) | `expandedPanelRect`: `top: 177, height: 391` (`headerBottom: 65`, no header overlap) | `expandedPanelRect`: `top: 169, height: 399` (`headerBottom: 65`, `overlapsSiteHeader: false`) | Pass |
| **5. Roadmap Detail Modal** (`390x844`) | `bodyOverflow: visible`; `prevVisibleOnMobile: false`; `nextVisibleOnMobile: false`; no Close `X` (`closedViaButton` n/a) | `bodyOverflow: hidden`, `htmlOverflow: hidden`, `windowScrollYAfterWheel: 0`; `prevVisibleOnMobile: true`, `nextVisibleOnMobile: true`, `closeButtonVisibleOnMobile: true`, `closedViaButton: true`; restores to `visible` / `auto` | Fixed |
| **6a. Settings Seam & Jump Nav** (`390x844`, `?section=music`) | `musicHeadingTop: 1961` (`musicHeadingVisibleInInitialViewport: false`); no mobile jump nav in viewport | `musicHeadingTop: 84` (`musicHeadingVisibleInInitialViewport: true`); `hasMobileSectionJumpNav: true`; jump click keeps heading visible (`362px`) | Fixed |
| **6b. Settings Seam & Jump Nav** (`1023x900`, `?section=music`) | `musicHeadingTop: 1734` (`musicHeadingVisibleInInitialViewport: false`); `mismatchGap: false` | `musicHeadingTop: 331` (`musicHeadingVisibleInInitialViewport: true`); `hasMobileSectionJumpNav: true`; jump click keeps heading visible (`485px`) | Fixed |
| **6c. Settings Seam** (`1024x900`, `?section=music`) | `sidebarVisible: true`, `singlePanelVisible: true`, `stackedPanelVisible: false`, `musicHeadingTop: 252` | `sidebarVisible: true`, `singlePanelVisible: true`, `stackedPanelVisible: false`, `hasMobileSectionJumpNav: false`, `musicHeadingTop: 252` | Pass |
| **7. Select / Listbox Bounds** (`320x568` on `/zh/roadmap`) | *(Observed during initial AFTER run)* Project listbox `right-0` extended offscreen left (`left: -24, right: 144`, `overflowsViewport: true`) | `left: 24, right: 192`, `overflowsViewport: false`, `documentOverflowPx: 0` | Fixed (`menuAlign` dynamic) |
| **8. Notes Empty State** (`390x844` on `/zh/notes`) | *(Added for AFTER verification)* | `httpStatus: 200`, `mains: 1`, `overflow: 0px`, renders `"最近随笔暂无已发布的随笔条目"` | Verified |

---

## 3. Visual Inspection & Remaining Minor Notes

Direct inspection of `before/` vs `after/` PNG pairs confirms:
1. **Activity Calendar Containment (`zh-about-activity--w320.png`)**: Before showed the GitHub activity container stretching to `632px` (`+312px` off-screen); After renders centered `"GitHub 活动暂不可用"` cleanly inside the `320px` card frame while keeping contribution grids horizontally scrollable inside their own card containers.
2. **Docs Series Reading Header & Mobile Drawers (`zh-docs-series--w320.png`, `interactive--docs-series--w390.png`, `w768.png`)**: Before wrapped single trailing Chinese characters (`← 返回文章` / `列表` and `预计 1` / `分钟阅读`) at `320px` and omitted chapter/outline navigation below `1024px`. After keeps each meta group intact on its own line at `320px` and surfaces `"专栏目录 >"` and `"本页目录 >"` pills below `1024px`.
3. **Dashboard Heatmap Matrix (`interactive--dashboard-matrix--w320.png`, `w390.png`)**: Before allocated `240px` to the sticky model column, leaving `0px` for date bars at `320px` and only `~2` narrow columns at `390px`. After shrinks the sticky column to `120px` on mobile, cleanly showing `10-30`, `10-31`, `11-01`, and scrollable columns alongside truncated model labels.
4. **Roadmap Mobile Modal (`interactive--roadmap-modal--w390.png`)**: After shows the unified mobile top control strip (`Prev` / `Next` on the left, `×` Close on the right), locks both `<html>` and `<body>` scroll (`windowScrollYAfterWheel === 0`), and keeps desktop `<1024px` vs `>=1024px` separation intact.
5. **Settings Auto-Scroll & Mobile Nav (`interactive--settings-music--w390.png`, `w1023.png`)**: Before dropped `390px` and `1023px` visitors at `"主题"` (`y = 0`) with `"音乐"` `1734–1961px` down the page; After renders the horizontal mobile jump bar and scrolls `"音乐"` into the initial viewport on load.

**Remaining low-severity notes (safe for Stage 1 polish, non-blocking for Stage 0.5)**:
- In `interactive--nav-drawer--w320.png`, the minimized `"N"` floating music orb remains visible at the bottom-left while the mobile nav drawer is open (`z-index` layering); scrolling inside `overflow-y: auto` still reaches `"关于"` and the theme toggle.
- In `MusicPlayerFloating` mobile compact bar (`390x844`), `"1x"` speed pill width (`32x36px`) and Play (`40x40px`) / Expand (`36x36px`) remain below WCAG `44x44px` target guidelines, and the `"Design Focu..."` pill edge in `interactive--music-expanded--w320.png` indicates horizontal scrolling inside the library switcher at `scrollLeft = 0`.
- Guest runtime probing on `/zh/settings?section=music` renders `0` listbox triggers (`DocsSelect` / `MusicSelect` panels require owner auth); their option-truncation fixes were verified via Vitest and ESLint.

---

## 4. Reproducibility & Screenshot Index

Re-run either phase against the isolated `?schema=design_baseline` database outside sandbox:

```bash
node scripts/verify-stage-0.5-mobile.mjs --phase=before
node scripts/verify-stage-0.5-mobile.mjs --phase=after
```

### Matrix & Interactive Screenshot Index (`before/` vs `after/`)

| Artifact Name | Route / Scenario | Viewport | Before | After |
| :--- | :--- | :--- | :--- | :--- |
| `zh-docs--w320.png` | `/zh/docs` | `320x568` | before | after |
| `zh-docs--w390.png` | `/zh/docs` | `390x844` | before | after |
| `zh-docs--w768.png` | `/zh/docs` | `768x1024` | before | after |
| `zh-docs-series--w320.png` | `/zh/docs/series/...` | `320x568` | before | after |
| `zh-docs-series--w390.png` | `/zh/docs/series/...` | `390x844` | before | after |
| `zh-docs-series--w768.png` | `/zh/docs/series/...` | `768x1024` | before | after |
| `zh-docs-series--w1023.png` | `/zh/docs/series/...` | `1023x900` | before | after |
| `zh-docs-series--w1024.png` | `/zh/docs/series/...` | `1024x900` | before | after |
| `zh-notes--w390.png` | `/zh/notes` | `390x844` | before | after |
| `zh-roadmap--w320.png` | `/zh/roadmap` | `320x568` | before | after |
| `zh-roadmap--w390.png` | `/zh/roadmap` | `390x844` | before | after |
| `zh-roadmap--w768.png` | `/zh/roadmap` | `768x1024` | before | after |
| `zh-dashboard--w320.png` | `/zh/dashboard` | `320x568` | before | after |
| `zh-dashboard--w390.png` | `/zh/dashboard` | `390x844` | before | after |
| `zh-dashboard--w768.png` | `/zh/dashboard` | `768x1024` | before | after |
| `zh-about--w390.png` | `/zh/about` | `390x844` | before | after |
| `zh-about-activity--w320.png` | `/zh/about/activity` | `320x568` | before | after |
| `zh-about-activity--w375.png` | `/zh/about/activity` | `375x667` | before | after |
| `zh-about-activity--w390.png` | `/zh/about/activity` | `390x844` | before | after |
| `zh-about-activity--w430.png` | `/zh/about/activity` | `430x932` | before | after |
| `zh-about-activity--w768.png` | `/zh/about/activity` | `768x1024` | before | after |
| `zh-settings-music--w320.png` | `/zh/settings?section=music` | `320x568` | before | after |
| `zh-settings-music--w390.png` | `/zh/settings?section=music` | `390x844` | before | after |
| `zh-settings-music--w768.png` | `/zh/settings?section=music` | `768x1024` | before | after |
| `zh-settings-music--w1023.png` | `/zh/settings?section=music` | `1023x900` | before | after |
| `zh-settings-music--w1024.png` | `/zh/settings?section=music` | `1024x900` | before | after |
| `interactive--nav-drawer--w320.png` | Mobile nav drawer open | `320x568` | before | after |
| `interactive--docs-series--w390.png` | Docs series mobile toggle | `390x844` | before | after |
| `interactive--docs-series--w768.png` | Docs series tablet toggle | `768x1024` | before | after |
| `interactive--dashboard-matrix--w320.png` | Dashboard ModelHeatmap | `320x568` | before | after |
| `interactive--dashboard-matrix--w390.png` | Dashboard ModelHeatmap | `390x844` | before | after |
| `interactive--music-bottom--w390.png` | Music dock scroll clearance | `390x844` | before | after |
| `interactive--music-expanded--w320.png` | Music expanded playlist | `320x568` | before | after |
| `interactive--roadmap-modal--w390.png` | Roadmap detail modal | `390x844` | before | after |
| `interactive--settings-music--w390.png` | Settings `?section=music` | `390x844` | before | after |
| `interactive--settings-music--w1023.png` | Settings `?section=music` | `1023x900` | before | after |
| `interactive--settings-music--w1024.png` | Settings `?section=music` | `1024x900` | before | after |

Metrics JSON payloads:
- before metrics
- after metrics
