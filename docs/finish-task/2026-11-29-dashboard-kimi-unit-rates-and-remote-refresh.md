# Dashboard Kimi 采集、公开单价与远程刷新收尾

2026-11-29，UTC+8。本文依据主线提交补记 `6691f60` 计价发布记录之后的实现，不回填当时未执行的验证或发布结果。

## 提交范围

- `2e5e18e fix(dashboard): display published model unit rates`
- `e6c961d feat(dashboard): collect Kimi Code usage and expand model rows inline`
- `b8c5d1a test(dashboard): verify inline details and Kimi projection`
- `d980d0e fix(dashboard): refine remote refresh toolbar and diagnostics UX`
- `0d5cb80 fix(dashboard): schedule follow-up polling for active remote jobs discovered on mount`

## 实现结果

- Dashboard 模型行可以展示当前已发布费率目录中的模型单价，公开投影继续经过既有字段白名单和脱敏边界。
- 新增 Kimi Code Desktop / CLI 用量采集器，读取本机会话持久记录并接入既有 Agent、V4 和投影链路；来源身份加入 `kimiCode`。
- 模型表支持行内展开详情，Kimi 投影及行内行为有对应回归测试。
- 远程刷新工具栏、诊断抽屉、状态文案和刷新交互完成一轮收敛；保留活跃任务状态、错误和已有快照的处理。
- 页面挂载时发现仍在运行的远程任务，会继续安排后续轮询，而不是停留在没有后续更新的活跃状态。

## 数据库和发布边界

- `e6c961d` 新增 Prisma migration `20261129010000_kimi_code_source`。后续发布需要按正常迁移门禁执行，不能把代码合入等同于数据库已迁移。
- 这些提交均位于主线 `0d5cb80`，且晚于最新有完整生产验收记录的 `6691f60`。
- 本轮只补记 Git 中已存在的实现和测试文件，没有重新运行测试、执行生产迁移或宣称上述后续提交已经发布。
