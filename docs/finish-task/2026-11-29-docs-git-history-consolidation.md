# Docs 全量整理与 Git 历史证据回收

2026-11-29，UTC+8。本文记录文档结构、当前状态勘误和 Git 历史证据回收；没有合并或删除分支，没有执行生产发布或迁移。

## 完成范围

- 回溯主线、所有本地/远端分支、worktree 和 26 个 tag。`main` / `origin/main` 基线为 `0d5cb80`。
- 新增 `docs/research/git-history-disposition-2026-11-29.md`，区分 merged、patch-equivalent、selectively imported、superseded、git-only 和 unresolved。
- 回收 Sync Tray 两份交接/验收文档、Codex 11 月 1 日恢复交接和 Design System v2 的八份文字报告；未恢复旧代码、截图、metrics 或实验脚本。
- Codex 源交接含历史损坏字节。源 ref 保留原始字节；仓库中的可读 UTF-8 副本用 U+FFFD 标示无效序列，并在归档头披露。
- 新增 Dashboard/Kimi/远程刷新、Server Operations、同步可靠性、Cold Baseline、备份与 Docs 后续五份完成记录。
- `current-task/` 只保留 NLP 模块 7、生产运维和同步剩余核验；`plans/` 只保留同步完整性参考计划。
- 完成任务的成果进入 `finish-task/`；调查、历史演练、验证日志和 Git-only 证据进入 `research/`。无独立承接价值的已执行旧计划按既有规则移除，Git 历史仍可查。

## 当前事实源

- `NEXT.md` 只列生产核验、Docs、NLP 模块 7 和模型性能评审。
- `BACKLOG.md` 移除已关闭事项和历史流水，保留 Active/Deferred/Review；B-13 已关闭，B-14 保留跨语言风险，Music 兼容命令改用 B-33 以消除与 Roadmap B-28 的编号冲突。
- `INDEX.md` 登记当前计划、研究/性能/审计目录、双语规则和新的 DBML 快照。
- `READAI.md` 区分历史正文追加勘误与现行文档持续更新，归档不再按 20 条阈值触发。

## 稳定文档与数据库快照

- 生产部署中英文手册均改为 Caddy-first，覆盖当前监控、真实告警、Restic、本机备份拉取、独立恢复和回退。
- 新增双语参考计价运行恢复手册、API 等效成本决策和会话完整性决策。
- 修正 Markdown-like 当前能力并补英文版；补齐账号访问、Owner/Aegis、本地材料、NLP Playbook 和 Sync 手册双语。
- Docs 导入手册记录当前 `renamed`/`removed`、普通确认鉴权和 B-14 边界。
- 新增 `docs/history/dbml/2026-11-29-current-database-schema.dbml`。它由 Prisma schema 与 26 个迁移目录对账，包含 Docs 策展、Kimi 来源及旧快照漏掉的 AgentDevice/SyncJob；不是实时生产数据库证明。

## 链接治理

- 可定位到当前仓库的本机绝对链接已改为相对路径。
- 已删除或位于 `.scratch`、`output`、旧 worktree 的历史证据链接保留为纯文本，并注明当前未保留。
- 新增 `scripts/docs-link-check.mjs` 和 `pnpm docs:check-links`，检查断链、file://、Windows 绝对路径和私有/生成证据链接。
- 最终通过：270 份 Markdown、776 个本地链接。

## 验证

- `pnpm docs:check-links`：通过。
- `pnpm docs:check-markdown-like`：通过。
- `pnpm docs:check-media`：通过。
- `git diff HEAD --check`：通过。
- 新增链接脚本 `node --check`、package/catalog JSON 解析：通过。
- DBML 结构检查：Prisma 30 个映射模型对应 DBML 30 张表，30 条外键、12 个枚举；无缺失或额外表。
- 双语检查：现行 decisions/runbooks 的中英文文件集合一致，无 flat 单语手册；两份历史决策指针不视为正文缺口。
- `pnpm docs:check-code-highlighting`：既有失败，期望 `#000000`，实际 `#24292e`。本次未修改相关源码或检查脚本，未将其冒充通过，也未扩展任务去修复。

## 仍未核实

- 最新有完整生产验收记录的版本仍是 `6691f60`；后续 Kimi、Operations、Roadmap 和远程刷新提交不因位于 main 就自动视为已发布。
- Codex 11 月 1 日目标生产 rebase 的最终状态未核实，继续由当前同步任务跟踪。
- 真实告警 failure/recovered 送达、目标 Windows Agent/Tray 版本和后续自动备份回执仍需现场验收。
- 用户原有的 `docs/research/2026-11-29-model-performance-phase0.md` 保持未跟踪且内容未修改。
