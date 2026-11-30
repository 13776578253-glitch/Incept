# Dashboard Cold Baseline、费率目录与 Codex 身份收尾

2026-11-26，UTC+8。本文补记 Web Frontend v2 合并前后一组 Dashboard/Sync 实现的承接关系。

## 提交范围

- `354d5ba`：完善 Dashboard 空状态和加载占位，保持旧快照与加载状态的明确边界。
- `47d32fd`：新增 Cold Baseline reconciler 与 Wave 1 V4 ingester，支持可重复的离线核对和受控回补。
- `fe7a5f7`：统一 JSON 费率目录、渠道映射和诊断界面。
- `5e531ca`：保留 Codex 文件的主 `session_meta` 身份，并支持 superseded scope 的采集状态处理。

前置模型映射、每日对账与 Antigravity 会话隔离见 `0147fc4` 及 `docs/research/antigravity-model-identity-and-token-accounting-audit.md`。Cold Baseline 的原始交办清单曾是 `docs/plans/2026-11-26-wave2-codex-isolation-remediation-checklist.md`；计划退役后由本文和后续同步收尾记录承接成果。

## 边界

- 这些提交证明实现及相应测试文件进入主线，不证明所有隔离会话均已在生产完成回补。
- 11 月 1 日 Codex 分支交接中的目标 rebase 仍需单独核实，不能由 `5e531ca` 或 Cold Baseline 工具的存在推断完成。
- 本文是后补的文档索引，没有重新执行当时的测试或生产操作。
