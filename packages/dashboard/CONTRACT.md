# Dashboard 模块契约 (`@incept/dashboard`)

## 定位与多源聚合边界

`@incept/dashboard` 承接多源 AI 编程工具的 Token 用量聚合、API 等效参考计价、Sync v2 账本读写与模型性能遥测。

- **数据源覆盖**：Claude Code、Codex、Gemini CLI、Kimi Code、Antigravity、OpenCode、Command Code、ZCode、DeepSeek Harness。
- **运行时边界**：采集、同步、参考计价与性能遥测通过 esbuild 打包为独立运行时 Worker（`dashboard-usage-worker` / `dashboard-sync-worker` / `dashboard-billing-worker` / `dashboard-performance-worker`），并经 package `exports`（`./sync`、`./sync/wire`、`./sync/rpc`、`./capture`、`./usage`、`./domain`、`./adapters`、`./adapters/billing`、`./react`、`./next`、`./performance`、`./endpoints`）向宿主与 Agent 暴露，禁止外部相对路径穿透 `src/`。离线维护、冷基线导入与自动定价发现收敛在 `src/maintenance/`，与在线写路径 `src/sync/` 和读/计价发布路径 `src/usage/` 物理隔离。
- **读写一致性与停写解耦**：在线仅支持 `v2` 可信快照读（或离线/本地 `v1`），已退役 `shadow` 双算与手工跨机导入。`INCEPT_SYNC_ENABLED=0` 仅停止写入与远程 RPC，当 `INCEPT_SYNC_TRUSTED_MODE=1` 且 `INCEPT_SYNC_READ_MODE=v2` 时仍继续只读提供已发布的可信 v2 快照。若前置投影未对齐则返回 `SYNC_PROJECTION_UNAVAILABLE` 并保留旧展示。

## 官方 API 等效参考计价契约

1. **统一 USD 参考口径**：主费用按模型提供方官方 API Token 刊例折算为 USD 参考估算。仅有 CNY 刊例时，必须随费率版本保存原价、汇率来源、汇率日期与换算值。订阅、折扣、第三方实付及按次费用不与 API 等效成本混算。
2. **规范模型与时间选价**：按渠道与原始模型映射至规范计价键，每条明细保留原始来源、原始模型、规范模型与费率版本；展示归组不回写原始事件。来源自带的 `recordedCost` 仅作审计，未知币种不得当 USD 汇总。
3. **未定价与排除透明**：无法确定费率/分项/时段时保留用量与原因、费用留空；分别统计「已估算」「未估算」「政策排除」Token（覆盖率 = `已估算 / (已估算 + 未估算)`）。
4. **缓存、长上下文与峰谷须有证据**：缓存写入只计费一次（5m 默认值须显式标记）；长上下文须有单次请求阈值证据；峰谷规则须保存 UTC 偏移、日历与版本。
5. **可重建与保守自动补价**：账本、完整费率目录、映射、人工证据、算法版本与冻结 `asOf` 是唯一恢复输入，SQLite 计费明细/索引/缓存均可离线重建。规则变化走影子全量对账后原子切换；无版本化 Owner 预授权（`policy.json`）时不自动发布。
6. **公开与 Owner 同口径（统一 ViewStamp）**：Agent 端仅上传纯用量事实，不做本地定价；官方 USD 成本仅在服务端经 `usage/publication.ts` 对齐 `dataRevision` 后挂载（跨 revision 拒绝拼接），客户端不做二次 Token 权重估算。SSR 与 `/api/dashboard/usage` 共用 `loadDashboardView` 与同一 `ViewStamp` / ETag 校验器，Guest/Pro 在计价后再按白名单脱敏，严禁泄露原始明细、项目、会话或 Owner 诊断。

## 会话完整性、隔离与审阅策略

核心原则：**健康数据严格同步，损坏证据局部隔离，报告如实反映覆盖范围**。全局 `allowIncomplete` 永不启用，Agent 固定走严格记录路径。

- **会话级隔离**：Codex 等采集器发现 `OPENING_PREFIX_MISSING`、`OPENING_USAGE_UNCERTAIN`、`INVALID_TIMESTAMP`、`INVALID_COUNTER`、`MALFORMED_RECORD` 时，仅隔离受损会话并持久化至 `session_isolations` 表（同一 `source + sessionId + reason` 只新增一次告警），不将缺失开头的累计前缀伪造为日期事件，也不用文件 mtime 替代非法原始时间。
- **单调恢复与旧 Head 保护**：
  - 完整健康的会话可在后续采集自动准入并保留隔离审计历史。
  - 尚无完整历史 head 的隔离会话，可经显式 `recover-session --after <已核实锚点>` 限定仅接纳锚点之后的合法相邻差值，边界保存在私有 RangeProof，严禁补造缺失 Token。
  - **已接纳完整会话的 head 不可被改解释为截断范围**；历史删减、父版冲突、歧义修订或 v1 重叠必须进入 `review`，保留旧 generation，禁止任何绕过栅栏的“清空重试”。
- **Auto-review 政策**：可靠分类仅来自精确模型标识或私有 `autoReviewSessions` 清单（仓库不硬编码真实会话 ID）。已确认会话使用 `last_token_usage` 实测差值并统一记为 `codex-auto-review-unpriced`（`missingPricing=true`），不按免费定价。
- **报告与差值语义**：
  - `outcome`：`complete_success` / `partial_success`（存在历史隔离或局部阻塞，即便本轮 `sent=0`）/ `no_change` / `source_failed`（来源级失败或全部会话隔离）。
  - `newTokens` 为相对 `scope_anchor` 已确认总量的增量，`uploadedTokens` 为整批观测量，不将历史整批 Token 重复记为本轮新增。
