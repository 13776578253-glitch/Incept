# Server Operations 面板、主机探针与入口演进

2026-11-29，UTC+8。本文依据主线提交补记 Operations 从早期原型到当前顶部入口的演进，避免把不同阶段的同名实现混为一谈。

## 历史边界

- `feature/operations-console` 的 `5b2a142` 是 10 月公开 mock 原型，曾按 Owner 决定排除在 Phase 5 生产制品之外；它不是当前真实运维功能，不应恢复。
- `1ed1efc feat(web): add owner server operations console and model quota reset tracker` 在 11 月 28 日实现了 Owner 独立 Operations 页面、真实概览接口和模型额度重置管理。
- `27c573b feat(ops,web): implement three-tier header ops popover, owner modal, and 24h host telemetry` 随后删除独立页面、内部 overview/quota-reset 路由和额度重置实现，改为顶部三级入口与 Owner 弹窗。当前状态以这次替换为准。

## 当前交付范围

- `27c573b`：顶部状态入口、Owner 详情弹窗、24 小时主机遥测和 Docker 监测基础。
- `9862d6b`：2×2 运维趋势、网络/访问/SSH 探针、主题与交互完善。
- `2134d20`：将 Server Operations 面板和主机遥测探针整合进主线。

当前实现集中在 `apps/web/src/features/operations/`、`apps/web/src/server/operations/`、`apps/web/src/app/api/operations/status/` 及 `scripts/production-monitor-*.mjs`。读取接口和 Owner 写入边界应以当前源码为准，而不是早期 mock 或独立页面交接。

## 额度重置边界

模型订阅额度重置不再属于 Server Operations。后续若要实现，应放在 Dashboard 领域，并通过 Settings 中的低频配置维护；上游探针必须单独评估账号安全、服务条款和凭据泄露风险。该 deferred 设计登记为 `BACKLOG B-32`。

## 验证和发布边界

本文只证明上述提交及测试文件存在于主线，没有补记未保存的测试计数或生产验收。上述提交晚于最新有完整生产验收记录的 `6691f60`，是否已部署需要另行核验。
