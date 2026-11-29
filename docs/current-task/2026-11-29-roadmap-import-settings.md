# Roadmap 设置导入迁移与外层卡片底色

2026-11-29，UTC+8。本文记录提交前基线，后续外层视觉调整在独立 worktree 中进行，不修改 `roadmap-detail-modal.tsx`。

## 本轮范围

- 将路线图 JSON 导入从原工具栏迁移到「设置 → 项目与功能 → 数据导入」。
- 导入弹窗可选择目标项目、路线图或规划图以及本地 JSON 文件，继续复用 Owner、同源、字段校验、单事务和纯追加约束。
- 从项目看板进入设置时，通过 `returnTo` 预选对应项目和看板；改选项目时自动选择该项目已启用的表面。
- 原工具栏保留新建条目和项目切换，移除导入按钮、Toast 及不再使用的文案。
- 服务端支持以 `projectKey + surface` 解析目标看板，清单中的冲突声明仍会被拒绝。
- 默认浅色外层任务卡片从纯白调整为 `#fbfbfb`，只覆盖路线图表面，不改详情弹窗或其他模块卡片。

## 验证

- `@incept/roadmap`：76 项测试通过，类型检查通过。
- Web 相关测试：路线图页面、项目设置、设置搜索和站点头部共 24 项通过；合计 100 项相关测试通过。
- Web 类型检查通过，`git diff --check` 通过。
- 浏览器截图：`output/playwright/roadmap-import-settings.png`、`roadmap-import-dialog-mobile.png` 和 `roadmap-entry-card-tone.png`。
- 浏览器仅以模拟提交验证导入目标，没有写入现有项目数据，没有发布生产。
