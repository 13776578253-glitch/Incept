> 2026-11-29 链接勘误：当前未保留或位于私有临时区的历史证据链接已改为纯文本；原始路径仅用于历史定位。

> **归档说明（2026-11-29）**：原文恢复自 `archive/design-system-v2-2026-11-21`（`8d921b5`）的 `docs/research/design-system-v2-lab/01-stage-1a-palette-and-token-spec.md`。
> 该实验未进入主线，后续 Web Frontend v2（`b485a05`）已取代其方向。本次仅回收文字报告，未恢复代码、截图、metrics JSON 或脚本。
> 正文中的路径、链接、截图引用与结论仅反映当时实验，不代表当前实现。

---

# Stage 1A · Incept 配色体系、柔和表面与四层 Token 设计方案

- **工作树 / 分支**：`D:\Desktop\code\code\Incept\.worktrees\incept-design-v2`（`refactor/design-system-v2`）
- **交互预览路由**：`/[locale]/design-lab`（仅 `NODE_ENV === 'development'` 可访问，生产环境直接 `notFound()`）
- **目标**：先于任何生产页迁移前，确立「柔和低眩光」的四套主题色彩体系、阴影与渐层过渡规律、四层 Token 职责划分，并通过单界面真实组件预览完成视觉对齐

---

## 1. 设计准则：柔和平衡、不刺眼、不过度对比

1. **去纯黑纯白硬反差**（除显式选择 `Default Dark OLED` 底布 `#060709` 外，其余全部采用瓷白、暖棉纸、石板墨黑、鸢尾灰等低眩光画布与柔亮字体，Dark OLED 正文保持 `#EAEEF5` 而非 `#FFFFFF`）。
2. **主题同源透明阴影**：抛弃生硬统一黑色阴影；浅色使用对应家族中性/暖褐/粉灰底色 `RGB` 透明扩散（如 Slate `30,41,59`、Warm `78,58,34`、Catppuccin `76,79,105`、Rosé Pine `87,82,121`），暗色辅以 `inset 0 1px 0 rgba(..., 0.05)` 顶部微高光交代卡片边界。
3. **平滑渐层过渡（Gradient Transitions）**：全部表面晕染控制在 `6%–14%` 低饱和透明度内，配合 `58%` 处归零的径向环境光、两端渐隐分隔线（`Hairline Divider Fade`）与窄屏滚动末端渐隐遮罩（`Scroll Edge Scrim`）。
4. **中文界面禁用中文全角句号 `。`**：遵循仓库规范，Design Lab 前端中英文对照词条保持对等但中文前端展示文案省略句号。

---

## 2. 四套主题家族总览

| 家族 | 定位 | 含括变体（Stage 1A/1C） | 代表色板（Canvas · Recessed · Accent · Ink/Dark · Deep） |
| :--- | :--- | :--- | :--- |
| **Default Neutral** | 中性基准，延续既有极简克制结构 | `Light` · `Dark Soft` · `Dark OLED` | `#FAFBFD` · `#EAEFF5` · `#46566E` · `#13161C` · `#060709` |
| **Warm Paper** | 长文阅读与夜间柔和护眼 | `Warm Paper (Light)` · `Warm Sepia Night (Dark)` | `#FCF8F0` · `#EFE6D5` · `#BEA076` · `#5E4D3B` · `#1A1714` |
| **Catppuccin** | 低对比柔和粉彩多色体系 | `Latte (Light)` · `Mocha (Dark)`（`Frappé/Macchiato` 预留） | `#EFF1F5` · `#BCC0CC` · `#6177E0` · `#26263A` · `#181825` |
| **Rosé Pine** | 低饱和玫瑰灰调编辑杂志风 | `Dawn (Light)` · `Rosé Pine (Dark)`（`Moon` 保留可选扩展） | `#FAF4ED` · `#D8D1CE` · `#C07370` · `#312E48` · `#191724` |

### 2.1 强调色预设（Soft Accent Presets）与作用范围（Accent Scope）

提供 7 组经降饱和与明暗双分枝校准的柔和强调色：`Theme Default (随主题默认)`、`Mist Blue (柔雾蓝)`、`Soft Cobalt (静谧钴蓝)`、`Iris Violet (鸢尾紫)`、`Dusty Rose (干枯玫瑰)`、`Sage Mint (鼠尾草绿)`、`Soft Amber (暖麦琥珀)`。

- **Global（全局生效）**：主按钮、活跃胶囊 Tab、链接装饰、输入框焦点环与侧栏选中项同时采用强调色（`--color-accent`）。
- **Sidebar Only（仅侧栏生效）**：全站全局按钮/主交互维持主题克制中性色，仅将强调色注入侧栏高亮与导航指示器（`--color-sidebar-accent`）。

---

## 3. 阴影层级与渐变过渡表

| 层级 / 过渡类型 | CSS 变量名 | 用途 |
| :--- | :--- | :--- |
| **Elevation `xs`** | `--lab-shadow-xs` / `--shadow-pill-active` | 分段控制激活项、微型胶囊标签 |
| **Elevation `sm`** | `--lab-shadow-sm` / `--shadow-card-sm` | 标准内容卡片（Docs、Roadmap Card、Dashboard KPI Card） |
| **Elevation `md`** | `--lab-shadow-md` / `--shadow-card-hover` | 卡片 Hover 上浮反馈与重点面板 |
| **Elevation `lg`** | `--lab-shadow-lg` / `--shadow-toast` | Music 悬浮播放器、Toast、下拉 Popover |
| **Elevation `modal`** | `--lab-shadow-modal` / `--shadow-nav-dropdown` | Roadmap 详情模态窗、Import 弹窗、顶部下拉面板 |
| **Ambient Wash** | `--lab-gradient-ambient` | 画布顶部 6%–14% 双极柔光晕染，平稳归零进底色 |
| **Surface Sheen** | `--lab-gradient-surface-sheen` | 卡片与浅层表面的 `155deg` 微光过渡 |
| **Soft Accent Wash** | `--lab-gradient-accent-wash` | 强调态面板从强调色 14%/22% 向副色与卡片底的平滑渐变 |
| **Divider Fade** | `--lab-gradient-divider-fade` | 两端透明渐隐的 1px 分隔线，消除生硬横线感 |
| **Scroll Scrim** | `--lab-gradient-scroll-scrim` | 移动端横向滚动容器末尾的渐隐收口遮罩 |

---

## 4. 四层 Token 职责架构

1. **01 · Primitive Tokens（基础原值层）**：位于主题家族定义（如 palette-families.ts），存放具体六位色值、圆角、字体栈、阴影 RGB 基色与渐层百分比参数。任何业务组件严禁直接消费原值。
2. **02 · Semantic Tokens（视觉语义层）**：统一抽象 `--color-bg`、`--color-surface`、`--color-surface-card`、`--surface-recessed-bg`、`--color-text`、`--color-text-muted`、`--color-text-soft`、`--color-border`、`--color-accent`、`--color-sidebar-accent`、`--lab-shadow-*` 与 `--lab-gradient-*`。
3. **03 · Component Tokens（组件视觉层）**：服务通用控件与跨包复用元素，如 `--color-pill-active-*`、`--color-nav-*`、`--badge-{sky,amber,indigo,emerald,rose}-*`（同时被 Dashboard `CredibilityPill` 与 Settings 状态胶囊消费）。
4. **04 · Feature Tokens（领域专用层）**：承接各业务模块既有变量接口（零重写兼容），包括 Docs `--callout-*` / `--lab-shiki-*`、Roadmap `--roadmap-*`、Dashboard 热力图与模型色带等。

---

## 5. Stage 1A 检验方式与后续阶段边界

- **Stage 1A（当前待确认）**：完成四套主题完整配色卡、阴影与渐变过渡规范，并在 `/zh/design-lab`、`/en/design-lab` 单界面内挂载真实项目组件（`@incept/roadmap/react` 的 `RoadmapCard` / `RoadmapChip`、Docs `DocsCalloutBlock` / `DocsQuoteBlock`、Settings 控件与 Dashboard 指标卡样式）形成亮暗及 4 主题横评展示。
- **Stage 1B（技术验证，需确认 Stage 1A 后推进）**：重点验证 `html.dark` 与容器级局部 `.dark` 的 Tailwind v4 冲突隔离、Portal 挂载节点（Modal / Dropdown / Toast）令牌继承、Shiki 服务端代码块多主题渲染、Provider 上下文边界，以及 Docs 阅读全页 + `TokenDashboardFeature` 最小可用预览适配器（必要时采用 iframe 强隔离）。
- **Stage 1C（全量视觉探索）**：在已验证的隔离基建上扩展全 5 个真实页面模块对比（Docs / Roadmap / Dashboard / Settings / Music）与移动端/桌面端全量对比截屏。
