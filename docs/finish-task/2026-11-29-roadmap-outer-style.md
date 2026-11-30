# Roadmap 看板外层视觉优化

2026-11-29，UTC+8。工作分支为 `feature/roadmap-outer-style`，基点为 `330d430`。

## 范围

- 只调整看板外层：任务卡片、标签、列、看板切换和项目选择控件。
- 不修改 `packages/roadmap/src/react/roadmap-detail-modal.tsx`，不改变卡片展开后的详情样式。
- 不改变导入、创建、编辑、删除、项目导航、API 或数据库。

## 实现

- 卡片标题、副标题、摘要、标签和链接改用全局 `--text-*` 字号，11px 与 16px 全局字号均可实际驱动卡片排版。
- 新增 Roadmap 表面作用域内的副标题、摘要、元数据和中性标签颜色令牌，默认浅色下提高正文对比度，同时适配六套主题。
- 普通类型与优先级标签改为中性小圆角标签，保留图标、色点和文字；高优先级继续使用明确彩色。
- 卡片使用共享圆角、边框和阴影令牌；看板切换与项目选择改为共享分段控件风格。
- 桌面四列统一为等高结构，长列保持内部滚动；移动端保留吸顶阶段切换和单列布局。

## 验证

- `@incept/roadmap`：76 项测试通过，类型检查通过。
- Web 路线图页面与站点头部：15 项测试通过；Web 类型检查通过。
- 使用 `3004` 和隔离 Edge 实例完成真实浏览器检查，没有点击卡片或提交任何表单，没有写入项目数据。
- 默认浅色、默认暗色、暖纸、Latte、Mocha、Rosé Pine Dawn、Rosé Pine 均完成截图检查，桌面四列高度一致且无页面横向溢出。
- 390×844 移动布局无页面横向溢出；11px 和 16px 全局字号实测卡片标题分别为 11px 和 16px。
- 截图保存在被 Git 忽略的 `output/playwright/roadmap-outer-*.png`，计算样式记录在被 Git 忽略的 `.scratch/roadmap-outer-metrics.json`。

## 完整检查

- `pnpm typecheck`：通过。
- `pnpm lint`：0 errors，7 条既有 warnings。
- Web 全套：222 passed / 55 skipped。
- 其他已执行套件：Dashboard 455 passed / 2 skipped，Roadmap 76 passed，Music 200 passed，UI 12 passed，Sync Gateway 2 passed。
- `pnpm build`：生产构建通过，17 条既有 Turbopack 动态文件访问 warnings。
- 汇总 `pnpm test` 仅在 Sync Agent 的 `tests/windows.test.mjs` 失败：115 passed / 1 failed。原因是本机 PowerShell 执行策略拒绝未签名 `Install.ps1`，与本次 Roadmap 外层样式无关；未修改该套件或放宽系统安全设置。

## 视觉反馈纠偏

- 对照 `ops-billing-ui` 中 Gemini 的运维弹窗实现，采用外壳、卡片、导航和胶囊各自不同的圆角层级，而不是统一缩小圆角。
- 卡片使用 13px 圆角，桌面列使用 16px 圆角；标签、看板切换、项目选择和新建入口恢复全圆角。
- 激活看板、项目选择和新建入口使用全局 `--color-accent-soft` 与 `--color-accent-border`，类型与优先级恢复柔和语义色，不再把普通标签全部中性化。
- 保留提高后的正文对比度、全局字号响应和桌面等高列，详情弹窗仍未修改。
- 使用 Kimi Code Desktop 内置浏览器复查默认桌面与 390×844 移动端，确认圆角、语义标签和强调色实际生效。
- 纠偏后 Roadmap 76 项测试与类型检查通过；Web 全套按既有环境参数 `pnpm --filter web exec vitest run --testTimeout=15000` 运行，222 passed / 55 skipped。
- 纠偏后 `pnpm lint` 和 `pnpm build` 再次通过。默认 5000ms 下外观设置用例曾因本机耗时 5099ms 超时，采用仓库既有 15000ms 验收参数后完整通过，无断言失败。
- 新截图保存为 `output/playwright/roadmap-outer-soft-default.png` 和 `roadmap-outer-soft-mobile.png`。

## 最终中性色纠偏

- 后续主线提交 `371292b` 将 Roadmap/Planning 表面切换、看板切换、项目选择和新建入口统一改为中性边框与背景，不再使用上一节的 `accent-soft` / `accent-border` 激活样式。
- 圆角、正文对比度、语义标签、等高列和移动端行为保持不变。本文归档时的最终视觉状态以 `371292b` 为准。
- 本次仅补记 Git 中的最终差异，没有重新执行截图或测试，也没有新增生产发布证据。
