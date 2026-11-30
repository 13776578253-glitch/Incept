> **归档说明（2026-11-29）**：原文恢复自 `archive/design-system-v2-2026-11-21`（`8d921b5`）的 `docs/research/design-system-v2-lab/02-stage-1b-lab-infrastructure-and-isolation.md`。
> 该实验未进入主线，后续 Web Frontend v2（`b485a05`）已取代其方向。本次仅回收文字报告，未恢复代码、截图、metrics JSON 或脚本。
> 正文中的路径、链接、截图引用与结论仅反映当时实验，不代表当前实现。

---

# Stage 1B：Incept Design Lab 隔离基建与技术验证报告

**分支**：`refactor/design-system-v2`
**工作树**：`D:\Desktop\code\code\Incept\.worktrees\incept-design-v2`
**阶段范围**：仅构建 Design Lab 基建、四层 Token 控制器、独立 iframe 预览文档、Docs 与 Dashboard 最小可用预览（Default Light / Dark Soft / Dark OLED），以及 6 项隔离机制实证，不迁移生产页面。

---

## 1. 架构设计与交付清单

### 1.1 路由与访问门禁（仅限开发环境）

- **实验工作台路由**：`apps/web/src/app/[locale]/design-lab/page.tsx`
  - 严格检测 `process.env.NODE_ENV !== 'development'` 即调用 `notFound()`。
  - 默认展示 **Stage 1B 隔离基建与预览**（`Stage1BLabView`），并可通过顶部标签一键切换至 **Stage 1A 四套候选配色卡**（`Stage1APaletteShowcase`）。
- **独立 iframe 预览路由**：
  - `apps/web/src/app/design-lab-preview/[locale]/layout.tsx`
  - `apps/web/src/app/design-lab-preview/[locale]/docs/page.tsx`
  - `apps/web/src/app/design-lab-preview/[locale]/dashboard/page.tsx`
  - 同样在 `layout.tsx` 与两个 `page.tsx` 内置 `process.env.NODE_ENV !== 'development'` -> `notFound()` 与 `hasLocale(...)` 校验，仅提供 `NextIntlClientProvider` 与 `LabIframeThemeBridge`，彻底剥离 `[locale]/layout.tsx` 中的生产 `SiteHeader` 与 `FloatingOverlay`（音乐浮窗）。
- **实时主题桥接协议**：
  - 初始 URL Query（`?variant=...&accent=...&scope=...`）由 `parseLabThemeConfig` 解析。
  - iframe 挂载后 `LabIframeThemeBridge` 发送 `incept-design-lab:frame-ready` 握手消息至宿主工作台，宿主立即回传最新 `incept-design-lab:theme-update`，避免切换 Docs / Dashboard / Split 视图时发生水合竞态与整页重载闪烁。

### 1.2 四类 Token 分层与作用域注入

`apps/web/src/features/design-lab/tokens/lab-theme-controller.ts` 基于 Stage 1A 配色体系定义单向映射链：

1. **01 · Primitive Tokens**：`--lab-primitive-bg`、`--lab-primitive-surface`、`--lab-primitive-surface-card`、`--lab-primitive-text`、`--lab-primitive-accent`、`--lab-radius-{sm,md,lg,xl}`、`--lab-font-{sans,mono}`。
2. **02 · Semantic Tokens**：`--color-bg`、`--color-surface`、`--color-surface-card`、`--color-text`、`--color-text-muted`、`--color-text-soft`、`--color-border`、`--color-accent`、`--color-sidebar-accent` 与 5 组语义徽章 `--badge-*`。
3. **03 · Component Tokens**：`--color-navbar-bg`、`--color-pill-active-bg`、`--lab-shadow-{xs,sm,md,lg,modal}`、`--lab-gradient-{ambient,surface-sheen,accent-wash,divider-fade,scroll-scrim}`。
4. **04 · Feature Tokens**：`--callout-*`、`--roadmap-*`、`--lab-shiki-{bg,fg,keyword,string,accent,comment}`；同时 `LabIframeThemeBridge` 通过 `ResizeObserver` 将帧内顶部状态条高度动态写入 `--navbar-height`，保证 Docs 固定侧边栏与大纲不与状态条重叠。

### 1.3 固定双语样本与隔离适配器

- `apps/web/src/features/design-lab/fixtures/stage-1b-fixtures.ts`：
  - `getLabDocsArticleFixture(locale)`：提供固定 `zh` / `en` Docs 文档模型（折叠侧边目录、右侧大纲、段落行内代码/高亮、Callout、Quote、Checklist 与真实 TypeScript 代码块），全部中文前端文案严格不含中文句号（`。`）。
  - `getLabDashboardFixture(locale, range)`：提供确定性脱敏 30 天 / 7 天 `TokenDashboardData` 合成数据（示例项目名与合成指标，无任何真实数据库或用户隐私字段）。
- `apps/web/src/features/design-lab/components/lab-dashboard-preview-client.tsx`：
  - 挂载真实 `@incept/dashboard/react` 导出的 `TokenDashboardFeature`（`initialStatus="live"`, `canImport={false}`, `canViewDetails={true}`），并在客户端仅对 `/api/dashboard/usage` 请求做内存态确定性拦截，确保切换 `7d` / `30d` / `all` 或点击刷新时不访问真实 API 或数据库。

---

## 2. 六项隔离机制实测结果

以下数据来自真实 Chromium Headless Playwright 验证结果（`docs/research/design-system-v2-lab/stage-1b-verification.json`）：

| 机制 | 问题根因 | Stage 1B 解决方案 | 实测验证结果 |
| --- | --- | --- | --- |
| **1. `.dark` 根类隔离** | `theme.css` 与组件广泛匹配 `.dark ...`，当宿主处于 `html.dark` 时，后代容器 `div` 无法在同文档中消除祖先 `.dark` | 采用 `/design-lab-preview/[locale]/*` 独立 iframe，每个预览帧拥有独立 `<html>` 根，由 `applyLabThemeToDocument` 按变体极性切换 `.dark` | 强制开启宿主 `html.dark = true` 时，iframe `Default Light` 保持 `html.dark = false`、`data-lab-variant = "default-light"` |
| **2. Tailwind v4 `@custom-variant dark`** | `globals.css` 定义 `@custom-variant dark (&:where(.dark, .dark *))`，任何 `dark:*` 工具类都会被祖先 `.dark` 激活 | 提供实时 `LabPortalProbe` 里的 `dark:bg-slate-900` 探针，明确将含 `dark:*` 真实业务组件划归 iframe 边界 | 宿主开启 `.dark` 时：容器探针背景变为 `lab(7.78673 1.82346 -15.0537)`（深色），iframe 探针保持 `lab(96.286 -0.852466 -2.46847)`（浅色） |
| **3. 全局 CSS 与 `position: fixed`** | `layout.css` 将 `.page-shell-docs-reference-sidebar` / `aside` 固定定位至视口坐标，内联容器无法截断 `fixed` 逃逸 | `DocsArticleFeature` 完整运行于 iframe 视口内，且帧内 `ResizeObserver` 自动校准 `--navbar-height` | Docs 三栏阅读在 iframe 内完整锚定；桌面端 `1440px` 与移动端 `390px` 宿主与预览帧横向溢出均为 `0px` |
| **4. `Portal (document.body)`** | `RoadmapDetailModal` 等组件通过 `createPortal(..., document.body)` 挂载，逃逸外层容器内联 CSS 变量 | iframe 拥有独立 `document.body`；容器内仅做对照暴露，真实业务弹窗在 iframe 边界内完整保留令牌 | 宿主亮/暗切换下，容器内 Portal 背景直接跌回宿主变量（`0.0549...`）；iframe 内 `Default Dark OLED` Portal 对话框稳定继承 `rgb(20, 23, 31)` |
| **5. Shiki 代码高亮** | `DocsHighlightedCodeBlock` 为 async 服务端组件，输出 `--shiki-light` / `--shiki-dark` 并依赖 `.dark .docs-code-token` | iframe 内直接运行服务端 Shiki，并用 `html[data-lab-variant='default-dark-oled'] .docs-code-block` 区分 OLED 代码块表面 | 三变体实测 `<pre>` / token 计算值明显区分：<br>Light: `pre rgb(255,255,255)` / token `rgb(175,0,219)`<br>Dark Soft: `pre rgb(30,30,30)` / token `rgb(197,134,192)`<br>Dark OLED: `pre rgb(12,14,19)` |
| **6. Providers 与存储覆盖** | `app/layout.tsx` 全局包裹 `AppProviders`（`ColorSchemeProvider`、`EyeComfortFilterProvider`、`MusicPlayerProvider`），会读取同源 `localStorage` 并在水合后覆写 `<html>` 与发起 `/api/music/tracks` 请求 | `design-lab-preview` 避开 `[locale]/layout.tsx`（无重复顶栏与浮窗），并用 `MutationObserver` 阻断 `ColorSchemeProvider` / `EyeComfortFilterProvider` 对 iframe `<html>` 的覆写 | 注入 `localStorage['incept-color-scheme'] = 'dark'` 与 `incept-eye-comfort-filter = 'true'` 重载后，`Default Light` 预览帧依然保持 `html.dark = false` 与 `data-eye-comfort-filter = "off"`，且 `hasSiteHeader = false`、`hasFloatingDock = false` |

---

## 3. 最小依赖调整与 UI 重构前置观察

严格遵循“Stage 1 仅做隔离探索、不直接进行大规模重构”原则：

1. **已实施的唯一非 Lab 文件改动（最小边界）**：
   - `apps/web/src/proxy.ts`：在 `config.matcher` 负向前瞻中补充 `design-lab-preview`，避免 `next-intl` 中间件对 `/design-lab-preview/[locale]/*` 发起语言前缀重定向。该路径在生产构建中仍直接返回 `notFound()`，对现有页面零影响。
2. **对后续 UI 重构 / Stage 1C 的前置建议（暂未改动生产包）**：
   - **Root `AppProviders` 作用域**：`app/layout.tsx` 中的 `MusicPlayerProvider` 会在无数据库环境下对 `/api/music/tracks` 发起请求（Stage 1B 验证脚本沿用 Stage 1A 做法在 Playwright 中做了路由 Mock）。后续重整样式系统与 Shell 时，可评估按路由分组隔离非核心 Provider。
   - **Dashboard 子模块导出粒度**：`@incept/dashboard/react` 当前仅导出整页级 `TokenDashboardFeature`（内部附带 `DeferredSection` 动态懒加载与 60s 轮询 Hook）。若后续 UI 重构希望在单卡/局部区域精准对比组件，可最小化额外导出 `OverviewMetrics` / `UsageAnalysisPanel` 或为 `TokenDashboardFeature` 增加 `disablePolling` 可选开关。
   - **Tailwind v4 `dark:` 向语义变量收敛**：全站迁移至四层 Token 时，需逐步将零散硬编码的 `dark:bg-*` / `dark:text-*` 替换为 `semantic / component / feature` CSS 变量，届时容器级与主题切换即可无缝支持四大家族与多强调色范围。

---

## 4. 自动化验证记录

- **TypeScript 全仓检查**：`pnpm typecheck` 通过（Exit 0）。
- **ESLint 静态检查**：`pnpm lint` 通过（0 errors）。
- **Vitest 单元与路由门禁测试**：
  - `stage-1a-palette-showcase.test.tsx`：4 passed
  - `stage-1b-isolation.test.tsx`：6 passed（含 `NODE_ENV=production` 门禁 `notFound()`、四层 Token 应用、`zh`/`en` 样本与无 `。` 校验、工作台控件与容器 Portal 交互）
- **Playwright 端到端隔离与多视口验证**（`scripts/verify-stage-1b-isolation.mjs`）：
  - `0 consoleErrors`、`0 pageErrors`
  - 6 张实测截图归档于 `docs/research/design-system-v2-lab/screenshots/stage-1b/`
  - 结构化指标归档于 `docs/research/design-system-v2-lab/stage-1b-verification.json`
