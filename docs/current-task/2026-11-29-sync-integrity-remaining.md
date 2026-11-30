# Sync 完整性剩余核验

2026-11-29，UTC+8。本文只保留当前仍需核验的工作；完整设计参考 `docs/plans/2026-11-28-p2-sync-integrity-and-codex-recovery-plan.md`，已合入实现见 `docs/finish-task/2026-11-28-sync-reliability-and-operations.md`。

## 已有代码事实

- `4f03bf3` 已覆盖同路径指纹漂移、提交前完整性上报、Tray/Dashboard/监控可见性。
- `46fc495` 已清理过期隔离并收敛过滤。
- `e6c961d` 与 `b8c5d1a` 已完成 Kimi Code 采集和投影测试；它们晚于 `6691f60`，生产部署状态未记录。

## 当前待核实

- [ ] 对 11 月 1 日分支交接中的目标 Codex 会话核对服务端 rebase 和客户端 head 是否最终闭环。历史交接已回收至 `docs/research/2026-11-01-sync-recovery-handoff.md`，不得仅凭后续代码推断完成。
- [ ] 对 P0-A/P0-C 的定向扩查、隔离副本预演和生产回补逐项核对真实证据；未核实前保持待办。
- [ ] 核对 Claude Code `thinking_tokens`、`cost-state` 内部调用差额及其余模型映射事项。
- [ ] 将后续 Kimi、远程刷新和 Operations 提交纳入有明确迁移与健康检查的发布记录。
