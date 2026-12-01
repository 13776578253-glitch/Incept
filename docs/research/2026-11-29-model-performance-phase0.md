# Incept 模型性能监测 · Phase 0 调查与实施设计

调查日期 2026-11-29，用户时区 UTC+8。源码基线 `main` / `0d5cb8001923`。这是本机初步统计，重点是实际持久化的数据粒度、覆盖率和计时可信度，可与独立的开源源码调查交叉复核。配置版本、源文件仍在更新及 WAL 边界适用各分母。未发起推理请求，未控制在线 Agent，未访问生产数据库。本文只保留路径模式、字段名、时间范围、样本计数及必要的脱敏证据。

## 1. 结论与实施顺序

本机历史足以开展一版**有证据的性能监测**。首期按来源发布明确的来源计时定义，之后再把等价定义纳入同一指标。最值得优先做本机重放的是 Antigravity、Kimi Code、DeepSeek Harness 和 ZCode。Codex 回合 TTFT 可做单独的交互诊断。Claude Code、Codex 和 Gemini CLI 的逐请求遥测适合在后续选用正常工作流被动验证。CommandCode 的历史使用记录最多用于覆盖对账。

本轮没有获得可跨这些来源统一验证的**服务端真实生成 TPS**，也没有同时具备首末可见文本及精确可见 Token 计数的足够证据。首版可以发布经验证的来源首输出指标和端到端有效 TPS，同时保留来源标签。首块到流结束、step 到首块、回合到输出项的时间分别保留，供独立面板诊断。

## 2. 本机证据与能力矩阵

时间范围采用 UTC+8，可写来源以各扫描时点实际可见持久记录为准。JSONL 按完整行、SQLite 优先使用只读查询、压缩日志按物理帧解析，Protobuf 使用标签号及字段类型核对。表中的字段覆盖分母分别是已观察的 usage 行、完成回合、已关联/去重候选请求或已完成尝试。仅有字段结构或时序相关性的指标先入候选。

| 来源与证据分母 | 开始、首输出、末输出、完成 | 输出、推理、模型及关联证据 | 历史可用性与未来被动增量 |
| --- | --- | --- | --- |
| **Antigravity Desktop / CLI**，`~/.gemini/{antigravity,antigravity-cli}/conversations/**/*.db`，414 库（Desktop 405、CLI 9），`gen_metadata.data` 49,974 条，`steps.metadata` 117,043 条 | 安装包 `language_server.exe` 内置 `CortexStepGeneratorMetadata.chat_model` → `ChatModelMetadata` 中，字段 11 `time_to_first_token`、12 `streaming_duration` 均为 `google.protobuf.Duration`。正值分别为 **49,894/49,974（99.84%）**、**49,889/49,974（99.83%）**。已与 step 的 `viewable_at`、`finished_generating_at` 交叉核对。另有 `completed_at` 表示 step 完成。 | 字段 4 是 `ModelUsageStats`，本机有正输出 49,888 条，均带响应和消息 ID，单会话内未见重复主响应 ID。有原生模型 ID 和 slug，后者可带 high/medium/low 与 tiered。主 usage 与 retry/step 镜像须分开，强度由明确别名或原生字段归类。 | 可回溯客户端 step 首次可见方向的来源 TTFT。按首个关联 step 的观测日期覆盖 2026-09-24 至 11-29，有关联 step 的 generation 49,895 条。流耗时可观测，生成 TPS 仍需校准。SQLite 增量游标以已确认的行更新边界为准。 [Antigravity 采集器](../../packages/dashboard/src/adapters/local/collectors/antigravity.ts) · [Protobuf 元数据解析](../../packages/dashboard/src/adapters/local/collectors/antigravity/metadata.ts) |
| **Kimi Code Desktop / CLI**，`~/.kimi-code/sessions/**/agents/*/wire.jsonl`，2 文件 154 个原生 usage，2026-11-29 | 原生 `step.end` `llmFirstTokenLatencyMs` 从 `generate` 启动到首个 decoder part，`llmServerFirstTokenMs` 从 `sendStream` 前到同一 part，均为客户端单调时钟取整至毫秒。`llmStreamDurationMs` 从首 part 到解码完毕。逐请求末文本和绝对请求开始未验证。 | 153 个 `turn` usage 与同 agent 对应 step 末事件的四桶用量一一匹配，153 个正首块/流耗时。另 1 个 `prediction` 没有关联 step。2 条 `k3.1-pro`、152 条 Highspeed。`high` 由会话及配置更新继承。输出可能包含推理和工具参数，未见逐类计数证据。 | 现存 wire 可回填客户端首个 decoder part 延迟。对已确认同一成功调用，允许验证「发送到解码结束」端到端有效 TPS。两端共用文件，按原生 step 去重。 [Kimi 会话模型](https://www.kimi.com/code/docs/en/kimi-code-desktop/project-and-session-management.html) · [Incept Kimi 采集](../../packages/dashboard/src/adapters/local/collectors/kimi-code.ts) |
| **DeepSeek Harness**，`~/.dsh/sessions/**`，71 个压缩文件逐帧解码，52 个 v4 和 19 个 legacy，2026-09-23 至 11-10 | v4 流内有 `chunk.time`、内容 `time0/dt[]`，legacy 可通过 `seq0`、`time0`、`dt[]` 与 `sourceEventSeqs` 重建。3498 个去重候选全有可关联的 step 起点和首内容时间，3496 个有正首末内容跨度。`step/start` 在构造请求和发送前，完成消息/末内容边界分开。 | 8585 个带用量的 `assistant/message`，排除 seed 并按 `message.id` 初步去重为 v4 **2753**、legacy **745**。均有正总输出，3498 条均未见独立 `reasoningTokens`。有响应来源模型和路由，努力档可按同模型的 request header 或切换事件关联。 | 可回放 `step_first_content`，延迟包含准备及可能的重试。按输入源定版本，按确认帧增量。首末包含接收及缓冲行为，输出/首末跨度在 43 条中超过 1000 Tokens/s。保留为质量诊断，核查分块及尝试边界后再定义可发布速率。 [上游 Trajectory 的 timing 定义](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-trajectory/README.md#the-timing-overview) · [流解码说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/llm-streaming.md) · [Incept Harness 采集](../../packages/dashboard/src/adapters/local/collectors/deepseek-harness.ts) |
| **ZCode**，`~/.zcode/cli/db/db.sqlite` 的 `model_usage`，48 次尝试，2026-09-28 至 10-23 | `started_at`、`completed_at`、`duration_ms` 48/48，与起止差相符。41 次成功中 38 次有顺序有效的 `first_token_at` 和 `time_to_first_token_ms`，误差均在 1ms 内。末可见文本未知。 | 41 个完成均有正输出，另 7 个错误。`(logical_request_id, attempt_index)` 48 对均唯一，均有 `variant`。有 `provider_id`、`model_id`、`assistant_message_id`。`reasoning_tokens` 未见正值，厂商是否单独记账待确认。 | 成功样本端到端候选 41/41，首 Token 候选 **38/41＝92.7%**。数据库字段一致性已验证，首事件是否可见以及失败重试边界仍需按客户端实现核对。主库扫描时 WAL 0 字节。 [Incept ZCode 采集](../../packages/dashboard/src/adapters/local/collectors/zcode.ts) |
| **Codex**，`~/.codex/sessions` 与归档；66 个明文 JSONL，另有 381 个 zstd 文件 | 明文 578 个 `task_complete` 全有 `duration_ms`，569 个有 `time_to_first_token_ms`（98.4%），572 个匹配 `task_started`。这些边界属于整个回合。日志数据库 `logs_2.sqlite` 31,699 条日志中，逐请求的 `codex.sse_event` 和 `ttft_ms` 均为零。 | 5031 条 `token_usage_record` 的 `(thread_id,response_id)` 各自唯一，并带 `turn_id`、输出和推理 Token。533 个完成回合关联请求级用量，其中 156 个有多请求。模型/努力档取原生请求事件，`turn_context` 或 `state_5.sqlite.threads` 只作语义明确的回合/会话回退。auto-review 按用途独立。 | 11-08 至 11-29 明文回合计时可回溯。按 mtime 区间抽查 40/381 压缩文件，发现 367 个完成回合，其中 315 个有回合首 Token 字段。历史可发布回合诊断，逐请求须验证独立遥测和同 response 键。 [Codex 轮次协议](https://github.com/openai/codex/blob/main/codex-rs/docs/protocol_v1.md) · [官方逐请求首条输出项遥测](https://github.com/openai/codex/pull/30883) · [Incept Codex 采集](../../packages/dashboard/src/adapters/local/collectors/codex.ts) |
| **Claude Code 与第三方 Provider**，`~/.claude/projects/**/*.jsonl`，5 文件、1132 个 assistant 片段、440 个 `api-request`，2026-11-27 至 11-29 | 通过 `(session, assistant.requestRef → api-request.id)` 建立 440 个请求组。请求标记和 assistant 持久时间戳可排序，现缺请求发出、首 token、末 token 与可靠请求完成边界的历史证据。408 条有 `thinkingDurationMs`，覆盖思考阶段。 | 样本为第三方 `k3.1-pro`，记录有 `requestedModel=k3.1-pro[1m]`、`effort=high`。1132/1132 个 assistant 片段有正 `output_tokens_details.thinking_tokens`。同一请求的多个内容块不得重复累计 usage，输出范围须与 Provider 约定核对。 | 现有历史可回溯请求、路由和用量，时差候选只留诊断。未来可用官方 `api_request` 的计时，支持时再接 `llm_request` span 的 `ttft_ms` / `first_content_ms`。标准 span 的 duration 可能含重试，第三方需补验请求关联。 [Claude Code 官方监测](https://code.claude.com/docs/en/monitoring-usage) · [Incept Claude 采集](../../packages/dashboard/src/adapters/local/collectors/claude.ts) |
| **CommandCode**，`~/.commandcode/projects/**/*.jsonl`，实测 125 文件、11947 条带模型与 usage；2026-09-10 至 11-27 | `timestamp` 和 `message.meta.createdAt` 全部可用，699 相等、11248 后者更早，差值最长约 67 小时。记录是消息时间，缺少首末流事件及可靠的请求开始/完成。 | 均有 `id`、`message.meta.messageId`、`usage.outputTokens`、模型，11213 条有 effort，usage 没有独立推理 Token。消息身份和请求身份待验证。 | 当前历史仅支持模型/路由分母验证。未来待官方请求遥测或在已授权 SDK 边界导出计时，文件增量本身无法补出缺失字段。 [Incept CommandCode 采集](../../packages/dashboard/src/adapters/local/collectors/commandcode.ts) |
| **OpenCode**，`~/.local/share/opencode/opencode.db`，主库 211 条 assistant 用量消息；2026-09-08 至 09-23 | `time.created` 211，`time.completed` 210，实际样本未见首响应字段。开始和完成目前是消息对象生命周期证据。活跃 WAL 约 4.0 MiB，主库全量只是当时可读取下界。 | assistant 消息 ID、`modelID`、`providerID`、output/reasoning 可用于匹配。需校验同一消息是否含多个 sampling step。 | 历史暂单列消息计时候选。新版本上游有 `firstToken` 记录路径，未来按实装版本回放验证，且要安全读取 WAL 后再报覆盖率。 [OpenCode 上游实现](https://github.com/anomalyco/opencode/blob/dev/packages/core/src/session/message-updater.ts) · [Incept OpenCode 读取](../../packages/dashboard/src/adapters/local/collectors/opencode.ts) |
| **Gemini CLI**，`~/.gemini/tmp/**/chats/*.json`，2 文件 25 条消息内 6 条带用量；2026-03-19 | 6 条均有消息时间及 ID，持久日志未验证请求边界或首末 Token 时间。 | 明确模型，`output`、`thoughts` 为独立字段。现有样本的遥测未开启；会话消息 ID 尚无与实际 attempt 一一对应证据。 | 本机历史仅用量。官方 `gemini_cli.api_response` 包含 duration、输出和思考 Token，可作后续被动端到端候选，需验证 `prompt_id` 的粒度及多 attempt。 [Gemini CLI telemetry](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/telemetry.md) · [Incept Gemini 采集](../../packages/dashboard/src/adapters/local/collectors/gemini.ts) |
| **aiusage / ccusage / V1–V4**，派生或传输来源 | 本机 `~/.aiusage/cache.db` 不存在。当前 ccusage 回退包含日级数据，存储和传输未保存逐请求首末边界。 | 用量和费用投影可比对覆盖。仓库存留的隔离 V4 排演副本全量只读查询 113,018 个 `sync_observations`，未找到本报告核验的首 Token、生成时长和请求生命周期字段。本机 V1 一个持久化批次亦无这些字段。 | 历史性能回补回到原始设备数据。已导入历史的可用性取决于原生日志仍可访问，不能按现有 V4 覆盖推断性能覆盖。 [索引回退](../../packages/dashboard/src/adapters/local/collectors/aiusage.ts) · [本地聚合装载](../../packages/dashboard/src/adapters/local/loader.ts) · [V4 契约](../../packages/dashboard/src/adapters/local/imports/sync/contract.ts) |

### 2.1 可复核的实际记录

- Antigravity 安装版 `2.36.0` 的 `CortexStepMetadata` 描述器将字段 1、6、7、8、22、32 分别定义为 `created_at`、`viewable_at`、`finished_generating_at`、`completed_at`、`last_completed_chunk_at`、`started_at`。这些 Timestamp 和生成 Duration 均以 seconds+nanos 保存，Incept 现有用量解析将时间点截为毫秒。以生成记录关联的第一个 step 做交叉校验，**49,815/49,894** 个正 TTFT 与 `viewable_at - created_at` 的差小于 2ms，最大差 15.612ms。**49,782/49,889** 个正流时长与 `finished_generating_at - viewable_at` 的差小于 2ms，最大差 49.949ms。单 step 脱敏样本的原生 TTFT 为 **5.428810 秒**、流时长 **8.018481 秒**，step 对应区间 **5429ms / 8019ms**，总输出 **864**、思考 **14**。46,543 个 generation 关联多 step，`completed_at` 只证实 step 完成。 [现有 Antigravity 事件装配](../../packages/dashboard/src/adapters/local/collectors/antigravity/events.ts)
- Antigravity 原生正值 p50 为 **5.334 秒（TTFT）**、**0.108 秒（流时长）**。49,883 行同时有正输出及正流时长，其中 30,212 行的 `output / stream` 原始比值达到 1000 Tokens/s，p50 约 1534，p90 约 8627。915 个 generation 报告重试，当前只将主 duration 与主计量配对。真实生成 TPS 要先验证缓冲、可见范围和重试。原生字段 `output_tokens`、`thinking_output_tokens`、`response_output_tokens` 应分别保留，不能重复相加。 [现有 Antigravity Token 解码](../../packages/dashboard/src/adapters/local/collectors/antigravity/metadata.ts)
- Kimi 安装产物的内嵌 `packages/core/src/llm/generate.ts` 显示 `performance.now()` 顺序为 `startedAt`、`sentAt`、`firstPartAt`、`endedAt`。一个样本为 613 个输出 Token，三个原生计时分别 1716、1707、11539 毫秒（启动到首 part、发送到首 part、首 part 到解码完毕）。后两个区间共享 `firstPartAt`，通过同一次尝试校验后可相加得到发送到解码结束，两个四舍五入间隔的累计误差至多 1ms。原始 `usage.record` 到 `step.end` 最长相隔 **94.151 秒**，中间有四组工具调用和结果，当次模型原生首块与流时长分别 **5.824 秒、1.711 秒**。匹配以 agent、step UUID 和对应的用量桶为准，38 条跨越九行以上。当前 `kimiCodeEvidence()` 保留用量证据，回填需要原始 wire。 [Kimi collector](../../packages/dashboard/src/adapters/local/collectors/kimi-code.ts)
- DeepSeek 逐帧解压实测 **58,568 帧、113,423 行**。legacy 展开 **1,241,981** 个压缩内容成员后，745 个去重候选均可恢复首末内容，v4 有两个首末相同。Provider 路由分布为 `magpie/workbuddy-ai` 750、`magpie/workbuddy` 413、`deepseek-account` 792、`command-code` 1541、`deepseek-official` 2。`max` 3393、`high` 2、未知 103 来自状态关联，与 usage 的 Token 类别分离。 [官方 Agent 请求边界](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent-loop/src/agent.ts) · [仓库多帧解码](../../packages/dashboard/src/adapters/local/collectors/harness-zstd.ts)
- Codex 的逐请求遥测 PR 用映射流开始到首个 `response.output_item.added`。首条可以是空的隐藏推理 item，HTTP 连接和响应头等待在计时外。若未来收到此事件，应建立 `codex_mapped_stream_first_item` 定义。本机 SQLite 有 47 条 `codex_http_client::request` 的 duration 与 thread/turn 字段，没有 `response_id` 或 `request_id`，无法与 5031 条用量稳定配对。额外扫描最近 11 个明文文件中的 1166 条请求用量，`token_usage_record` 自身无模型、Provider 或努力档。接入时也要验证原生身份能否连接模型元数据。 [OpenAI Codex PR #30883](https://github.com/openai/codex/pull/30883)
- Claude 的第三方样本虽没有标准 `requestId`，`requestRef` 能在同一日志内精准关联。官方 `claude_code.api_request` 文档描述 duration、输出 Token、模型、effort 和请求 ID；标准 `claude_code.llm_request` span 在支持版本可能给 `ttft_ms`、`first_content_ms` 和 `attempt`，不可把成功尝试的首 content 时长和含重试的 duration 混为同一个解码区间。 [Claude Code API 事件与 spans](https://code.claude.com/docs/en/monitoring-usage)
- OpenCode 和 ZCode 标准只读打开在本机权限环境下遇到 WAL/SHM 限制，采用 `mode=ro&immutable=1` 盘点主库，显式标记 WAL 覆盖边界。实际长期采集应使用可读取已存在 WAL 的只读事务，或对数据库成套一致快照再查询。 [仓库只读 SQLite 入口](../../packages/dashboard/src/adapters/local/sqlite.ts)

### 2.2 样本读取与覆盖校验

复核 SQLite 时先确认表和列，再只投影计时与计数。例如 ZCode 可按 `status` 汇总 `COUNT(*)`、`SUM(completed_at > started_at)`、`SUM(first_token_at >= started_at AND first_token_at < completed_at)`，对最后一个集合再验证 `abs((first_token_at - started_at) - time_to_first_token_ms) <= 1`。查询 `(logical_request_id, attempt_index)` 重复组数，报告 WAL 是否纳入。

Antigravity 以 `(本机库, gen_metadata.idx)` 记录 generation 分母，解析 `chat_model` 的 `Duration` 后将关联步骤索引连接到 `steps.idx`。用主用量中的响应、消息和提供端锚点验证重试与镜像，再统计数值类别。DeepSeek 分 v4 与 legacy 日志格式，分别检查内嵌 stream 的内容时间和按事件序列展开的 legacy delta，确认非 seed、原生消息键唯一后统计。Codex 压缩抽样单列。所有覆盖输出均只含计数、非敏感枚举与计时区间。

### 2.3 适合与开源源码调查对照的问题

| 核对点 | 本机统计能验证的现象 | 核对源码时需回答的边界 |
| --- | --- | --- |
| 采样单位 | Codex 一个回合有多个 response。Antigravity 一个 generation 可关联多个 step。Claude 一次请求落多条 assistant 片段。 | 哪个 ID 对应一次真实尝试，哪个对应重试组、父回合、记录镜像或最后定稿。 |
| 首输出定义 | Antigravity 原生值贴合 step 可见时间，Kimi 计时结束在首个 decoder part，DeepSeek 记录的是可还原的内容到达时间。 | 哪些事件算首块，是否包含推理和工具，是否含空 item、重试及客户端缓冲。 |
| 输出范围 | DeepSeek 的原始 usage 未拆 reasoning。Kimi 有总输出。Claude 此第三方渠道有独立 thinking 子字段。 | 每个 Provider 的输出是包含或排除 reasoning 与工具参数，何时有同步的文本 Token 计数及首批 Token 数。 |
| 时间与写入 | Kimi usage 至 step 末事件可间隔 94.151 秒。ZCode 的原生 TTFT 与两时刻差一致。 | 找到打时间戳的调用点及钟域，区分服务阶段、真实到达、UI 可见、对话完成和异步写日志。 |
| 历史和增量 | OpenCode 主库可见下界与未读 WAL，Codex 压缩样本率均已标记。 | 当前版本的数据库/归档策略，稳定更新游标、重放幂等、删除或端内压缩对覆盖的影响。 |

## 3. 现有 Incept 链路

| 层 | 当前行为 | 在性能模块中的用法 |
| --- | --- | --- |
| 原生采集 | 各原生日志解析器把来源数据压成 `RawUsageEvent`，统一保存一个用量时间点和五类 Token。Codex 可附带相邻累计点之间的 `usageInterval`，它描述用量可能发生的区间。aiusage 在未被原生覆盖的会话或文件补位。 | 复用文件定位、只读读取、时间解析及脱敏规则。每个性能适配器直接读取原生凭证，独立返回模型请求观察。用量点、累计差分区间、快照 `checkedAt`、文件 mtime、导入时间和会话活动跨度均保留原有语义。 [本地事件形状](../../packages/dashboard/src/adapters/local/types.ts) · [原生与索引回退](../../packages/dashboard/src/adapters/local/collectors/agents.ts) |
| Agent | `collect-worker` 调用 `captureHome`，按来源和会话做稳定采样、前缀证明及 lineage。Agent 按来源采集，维护 head、outbox、回执、会话隔离和历史封存。 | 复用常驻进程生命周期、设置和授权基础设施及读取辅助函数。性能适配器独立 worker、游标、缓存和重试，避免用量会话挡住性能样本，也避免性能解析错误改变用量任务状态。 [采集入口](../../apps/sync-agent/src/collect-worker.ts) · [采样与来源证明](../../packages/dashboard/src/agent/capture.ts) · [Agent 持久状态](../../apps/sync-agent/src/state.ts) |
| 同步与存储 | 用量采用按 scope 的 SQLite V4 观察、实体、版本、回执和审阅。Web 的 Owner、设备、权限及手动任务在 PostgreSQL，可信投影从已提交的 V4 可见成员读取。 | 复用设备认证、限流、分页、收据及入库幂等的实现经验。性能使用单独协议和库。用量阶段、提交和回退继续使用原协议。性能可以按可靠锚点提供 Owner 诊断关联，关联失败仍可采集和统计。 [V4 存储](../../packages/dashboard/src/adapters/local/imports/sync/store.ts) · [投影读取](../../packages/dashboard/src/adapters/local/imports/sync/read.ts) · [远程任务入口](../../apps/web/src/server/sync/remote.ts) |
| 模型身份 | `resolveModelIdentity` 生成展示用 `canonicalModelId`、显示名、厂商及部分推理强度。Managed Billing 的 `(channel, model)` 映射可覆盖或排除费率归属，属于单独口径。 | 复用展示识别以及现有别名版本。分别存原始请求模型、实返模型、提供端点、真实服务档位、推理强度及证据。性能分组保留真实路由差异。单价、账单排除和审批变化不影响性能样本。 [身份注册表](../../packages/dashboard/src/domain/model-registry.ts) · [计费渠道映射](../../packages/dashboard/src/sync/usage-billing-channel-mappings.ts) · [用量归并](../../packages/dashboard/src/adapters/local/aggregation/accumulate.ts) |
| Dashboard | v2 可信投影一次读取账本生成 `7d`、`14d`、`30d`、`all` 快照。单日目前从日汇总挑选。生成与读取通过快照合并、版本校验和后台再验证。Owner 与公共读取分流，Guest 走字段白名单。 | 复用日期选择、模型标识、周期调度、旧值保留和角色投影模式。性能的范围和生成版本独立，费率及用量快照失败不阻塞性能，性能失败也不影响现有页面。 [日期窗口](../../packages/dashboard/src/domain/window.ts) · [多窗投影](../../packages/dashboard/src/sync/projection.ts) · [快照](../../packages/dashboard/src/adapters/runtime/snapshot-store.ts) · [角色投影](../../packages/dashboard/src/domain/public-summary.ts) |

## 4. 统一口径

### 4.1 样本粒度和计时边界

基本样本是一条**实际模型调用尝试**。一个聊天回合可能有多次推理、重试、工具续跑和子 Agent。分别登记 `logicalRequestKey`、`attemptKey` 和调用用途，默认模型性能统计以成功、已定稿、可证明的实际尝试为单位。网络错误、取消、有证据的重试和工具调用另外计数。`auto_review`、主 Agent、子 Agent、标题/摘要等目的独立；缺乏用途证据时进 `unknown`，默认模型性能入口可按用途筛选。

每个时间点同时记录**观察位置**、**时钟**、**精度**和**定义版本**。客户端可观测发送是 `attemptSent`，服务端收到为 `serverReceived`。`firstGenerated`、`firstOutputChunk`、`firstVisibleTextChunk` 是三个不同边界。末事件分别保留 `lastGenerated`、`lastVisibleTextChunk`、`attemptCompleted`。来源只提供可信 duration 时可记录原始间隔及其边界语义，不回算伪绝对时间。跨机器 wall clock 与进程 monotonic 时间不互减，分段断流、自动重试、挂起恢复及日志入盘延迟须明确标记。

| 指标 | 公式及入选条件 | 对外口径 |
| --- | --- | --- |
| 服务端生成 TPS | 同一次实际尝试中，`(generatedTokens - tokensInFirstGeneratedObservation) / (lastGenerated - firstGenerated)`。服务端原生 decode 计数与 decode 时长等价时也可接入。须同一生成段，分子包含的推理、工具参数和拒答与观测区间一致。 | `generation_tps`，只接受带生成边界证据的样本。每请求速率，和并发系统总吞吐分开。 |
| 客户端可见输出 TPS | `(visibleTextTokens - firstVisibleChunkTokens) / (lastVisibleTextChunk - firstVisibleTextChunk)`。需要可信的可见文本 Token 数、首批 Token 数，以及同一次尝试内所有有效文本增量结束时间。 | `visible_output_tps`。只知首个 chunk 时刻却未知其 Token 数，留空，避免首批多 Token 造成系统性偏高。终止尾包、签名、工具参数及推理内容不进入可见文本计数。 |
| 端到端有效 TPS | 来源定义一致的 `outputTokens / (attemptCompleted - attemptSent)`。按实际来源输出范围分组，如模型总输出（包含推理）或仅可见文本。 | `effective_tps`。包含服务等待、网络、推理等整次请求时间。只知消息生命周期时，最多单列 `client_step_effective_tps`，附边界标签，工具时间是否包含由来源证据决定。 |
| TTFT / 首块时间 | `server_first_token` 用 `firstGenerated - serverReceived` 且定义须确认。`client_first_output_chunk` 用 `firstOutputChunk - attemptSent`，`client_first_visible_text` 用 `firstVisibleTextChunk - attemptSent`。原生报告的独立计时用与其语义对应的名称。 | 默认界面显式显示端点，例如「首块延迟 · 客户端」或「首个可见文本 · 客户端」。藏在终止字段的耗时用符合证据的定义，单独保留 `source_reported_ttft` 候选。 |

单位为 Tokens/s 和毫秒。分母须为正且有足够时钟精度，单个分块还不足以量出生成阶段。心跳、HTTP headers、角色或空事件、首次收到 usage、工具本地完成、用户输入时间都不作为首 Token。OpenTelemetry 定义的首输出块可包含推理和工具参数，且其逻辑调用 starting point 可能包括鉴权、失败尝试和退避。Incept 的逐尝试口径要单独打标。NVIDIA 对首块包含多个 Token 的修正支持将首块真实计数单独入库。Claude/OpenAI 的流事件也明确区分文本 delta、推理/工具、usage 和完成信号。 [OpenTelemetry 首块定义](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/registry/attributes/gen-ai.md) · [NVIDIA AIPerf 指标参考](https://docs.nvidia.com/aiperf/dev/reference/ai-perf-metrics-reference) · [OpenAI Responses 流事件](https://developers.openai.com/api/reference/resources/responses/streaming-events) · [Claude Messages 流事件](https://platform.claude.com/docs/en/build-with-claude/streaming)

### 4.2 分组与覆盖率

- 统计键最少包含 `canonicalModelId`、`source`、`providerRoute`、`variant`、`reasoningEffort`、`purpose`、`metricDefinition` 和输出 Token 语义。模型相同而 Provider、第三方线路、高速/标准档或推理强度不同时，默认保留明细。只有语义、观察点、Token 口径相同，才可明确合并一个跨来源样本分布。请求模型和响应模型不同保留两者，性能优先归入有证据的实际响应模型，未知留未知。长上下文和缓存状态先作为可选分层，避免把样本切太碎。
- 图表以样本级 `p50`、`p90`、样本数为默认，采用固定 nearest-rank 定义。窗口合并按原始分布或具有同口径的可合并分布计算，不能平均每日分位数，也不能平均模型分位数。若展示 `Σtokens/Σseconds`，与单请求 TPS 中位数独立标注。
- 每项指标分别给出 `eligibleAttempts / observedAttempts`（同范围、同分组可确认尝试数为分母）及拒绝原因。只有消息、日合计或使用量行的来源展示已扫描记录分母和字段检测率，不称为真实请求覆盖率。输出窗口以时钟可信的 `attemptSent` 日期归桶，只有可信完成日期的候选单列 `completion_day`，不悄悄改到同一图表。自然日遵循 Dashboard 的现有 UTC+8 口径，周一开始，自定义日期用本地日界的半开区间 `[from 00:00, next-day(to) 00:00)`。
- 初始产品门槛建议默认主列 `n≥10` 显示中位数、`n≥30` 显示 p90，低样本只显示样本数和原因。无匹配显示 `—`。真实弱网样本保留，用分位数和诊断解释；仅拒绝乱序、错误钟域、字段越界、不成对、输出语义冲突等无效样本。

## 5. 性能数据、独立存储和同步

```ts
type PerformanceObservationV1 = {
  schemaVersion: 1;
  source: string;
  harnessVersion?: string;
  parserVersion: string;
  evidence: { adapter: string; formatVersion: string; boundaryProfile: string; originHash: string };
  identity: {
    attemptKey: string;
    strength: 'global-provider-request' | 'stable-source-attempt' | 'local-only';
    logicalRequestKey?: string;
    usageAnchor?: { kind: string; hash: string };
  };
  model: {
    requestedRaw?: string; responseRaw?: string; providerRoute?: string;
    reasoningEffort?: string; serviceTier?: string; purpose: string;
  };
  startedAtUtcMs?: number;
  completedAtUtcMs?: number;
  attribution: { basis: 'attempt_start' | 'attempt_completion' | 'source_step'; utcMs: number };
  clock: { domain: 'client-monotonic' | 'client-wall' | 'server-reported'; resolutionUs?: number };
  intervals: Array<{ definition: string; micros: number; resolutionUs?: number }>;
  tokens: {
    output?: number; outputScope?: string; visibleText?: number; reasoning?: number;
    generated?: number; firstVisibleChunk?: number; firstGeneratedObservation?: number;
  };
  outcome: 'completed' | 'error' | 'cancelled' | 'interrupted' | 'unknown';
  flags: string[];
};
```

缺失和观测到的 `0` 分开。一个区间仅由同一请求、同一计时层的两个边界或供应商明示计时构成。`boundaryProfile` 固定端点、数值单位、首块类别及输出语义，迭代时升级版本；若一条记录含多个时钟域，为每个区间保留钟域。数据库保存规范化、去标识化字段及证据版本。原始提示词、输出内容、文件路径、API key、Cookie、完整 URL/header、自由文本错误和本机原始请求 ID 均不进入性能服务。模型和线路标识做长度检查和白名单归类，识别不出的值可在本机诊断。

### 5.1 关联和冲突处理

1. 使用接收方确认作用域后的强请求键。优先已验证全局唯一的提供端实际尝试 ID，在端侧按提供方与线路命名空间生成摘要，服务端再按 Owner 命名空间保护。其次使用已验证的来源原生请求 ID，作用域含本地记录源实例；重试以原生 attempt 编号或独立 attempt ID 区分。跨端共享同一日志来源可用已证明稳定的原生会话/step/请求组键；物理偏移量与接收时刻只作证据。
2. 请求键弱或只能靠附近时间、模型、Token 总数猜配时保留本机候选，不跨设备去重，不汇入公开分布。同一任务有镜像/分叉时按原生稳定 ID 和已证实的分叉继承边界去重，强 ID 不足时记录冲突。aiusage 二次索引、V4 及 TransferBundle 同一批导出均不额外作为独立性能样本。
3. 单一采样端对相同 `(owner, attemptKey, evidenceProfile)` 的精确重放无副作用。合法补全采用同一个 `observation_id` 的稳定内容比较和单调完整度；同强键对应不同模型、数值或边界冲突时进入性能诊断并排除争议样本。不得通过拼接两台机器或多次尝试的首尾制造新样本。性能库提交和用量账本 lineage 各自运行。

### 5.2 增量采集与后台任务

```mermaid
flowchart LR
  L[原生日志与受支持的遥测] --> A[只读性能适配器]
  A --> S[本机性能 SQLite]
  S --> U[独立授权与同步端点]
  U --> P[服务端性能 SQLite]
  P --> Q[统一查询与聚合]
  Q --> D[Dashboard 模型用量表]
  Q --> R[独立模型性能面板]
```

- JSONL 维护源版本、文件指纹及已提交完整行的字节偏移。文件追加继续尾读，截断和重写从最近可信边界重放，以稳定身份幂等。内存只保留有限正在配对的请求，超时缺失入覆盖原因。压缩文件按确认的帧边界解析，多帧、半帧、热冷归档冲突和复制去重分别验证。
- SQLite 走只读事务，版本确认后按可靠更新水位加稳定主键翻页，留有限回看以吸收迟到和变更；若只有创建时间，保留轻量 overlap + 重新检查未完成 ID。Protobuf 用来源版本白名单和大小边界，版本切换通过兼容性测试。所有源按预算分页，完成后在同一个本机写事务提交性能行和游标。观察加载失败保留上一个成功游标。文件 watcher 只提示工作，定时扫尾补漏。
- 建议本机低优先级合并触发，约 60 秒扫描一次。前台查看复用已发布聚合，无需再发起模型调用。离线设备在独立性能库保留待传数据，常驻进程约 5 分钟批量上传。前期仅在明确启用的 Owner 和设备上开放。失败退避建议 30 秒起步、最高 15 分钟带抖动。采用批次幂等键和回执校验，落盘后的回执才推进上传游标。支持批次重试、单设备暂停和逐源禁用。旧 Agent、新旧服务器混跑时，性能 capability 缺失就跳过该端点。
- 被动采集的顺序是原生持久记录、官方本地遥测、经使用方授权的 SDK 流事件。首次接入遥测时验证版本、字段白名单及本机 sink，关闭提示词和输出内容采集选项。当前报告未开启外部遥测，也未改变客户端连接方式。
- 服务端性能库使用自己的 SQLite WAL、事务、索引与 `performanceRevision`。每个 ingest 事务写入样本、必要冲突记录及收据，递增独立 revision。首期保持一份规范化样本表、必要的拒绝计数表和可重建缓存。索引以 `(owner, day, canonical-model/route, definition)` 查询形状为准，原始模型与证据版本不回写到 V4。备份保留已脱敏样本、身份/算法版本及可追溯的历史规则；聚合缓存可丢弃重建。本机日志轮转后，已保存的早期性能证据仍能重算。
- 缓存冷启动或发生聚合失败时继续提供上一有效性能生成。聚合读取同一 SQLite 事务快照，缓存键包含 `performanceRevision`、定义版本、模型映射版本、角色及过滤器归一化键。发布前做 generation 一致性检查，旧结果不得覆盖新结果。查询最先使用按范围精确扫描和有界缓存，先不实现定向历史重算、分布多级预聚合。默认按分钟合并写入带来的刷新请求，至少每 5 分钟检查受影响窗口，可另设每日校验/清理任务。周、月和自定义窗口共用同一分布算法。只有压测达到增长阈值后，才升级到日分布物化，仍由规范化样本重建。
- 时间和计数权重控制。每批按观测数量和体积限流，服务端并行写入与聚合的资源配额独立；大历史回填在单独任务中限速。建议在首轮基准同时测 10 万及 100 万样本，记录冷/热查询、CPU、RSS、I/O、WAL 体积及上传暂停恢复。若每样本连索引估算 0.5–1 KiB，5 万月样本约 25–50 MiB，实测前作为容量假设使用。

## 6. Dashboard 与独立性能面板

独立查询服务返回统一摘要和序列。建议 `GET /api/dashboard/performance?from=2026-11-01&to=2026-11-29&bucket=day&metric=...`，支持按 canonical model、源、归类 Provider、档位和用途过滤。单日、近 7/30 天以及自定义范围在调用端统一展开为 `from/to`，`bucket=week|month` 使用自然桶，并标记部分首尾桶。接口字段包括 `schemaVersion`、`performanceRevision`、`metricDefinitions`、`asOf`、`window`、模型行和时间序列，以及每指标 `sampleCount`、分母、`p50`、`p90` 和不可用原因。大窗限长或分页，Owner 诊断与一般摘要使用不同响应白名单。

- Dashboard 模型用量表按现有 `canonicalModelId` 左连接同一窗口的性能摘要。已有预设用量窗复用原响应，自定义用量窗若完全包含于最新的已发布日快照，可用其 `daily[].modelBreakdowns` 汇总表中能精确相加的 Token 字段。若快照覆盖、角色或维度不足，提供同一投影规则下的只读模型用量查询接受 `from/to`。历史费用和其余非可加列仍用现有独立投影，避免将邻近预设的费用填给自定义窗口。
- 每个使用周期都可看各模型有效 TPS 和首块延迟适用时的值，展开处交代计时定义、Provider、有效样本及覆盖。同模型有多种不兼容计时定义时，模型行显示已选定义或提示展开选择。没有性能样本时，用量数据仍按现有逻辑加载。日期切换或筛选并发时，由查询键与请求取消防止旧响应覆盖，沿用已有旧快照保留方式。首期 Owner 开关启用后在同一范围看见两处一致的数值。
- 独立性能面板复用同一查询服务和前端读取组件，呈现按日、周、月趋势，允许按来源、渠道、档位及计时定义看分布。无样本用「缺少首块时间」「历史仅有用量」「Provider 不明确」等具体原因。Owner 可看来源扫描和拒绝统计，默认不把请求级数据放进 Pro/Guest，后续公开性能摘要需单独启用。
- 响应按照角色与版本区分 cache/ETag，允许按条件读取。性能状态刷新独立于 Agent 的手动上传按钮和 Dashboard 用量刷新。首期 UI 复用现有 `CompositionAndModels`、日期控件、图表和诊断样式，列与独立页都只显示查询结果。

## 7. 实施阶段和验收矩阵

| 阶段 | 预计修改或新增位置 | 验收条件 |
| --- | --- | --- |
| 1 · 数据契约及本机只读原型 | `packages/dashboard/src/performance/domain/{observation,metrics,coverage}.ts`、`performance/adapters/`、`performance/maintenance.ts`，复用 `adapters/local/collectors/` 的纯文件/解码工具。 | 用已脱敏源夹具和本机只读重放验证原生字段。以 source/metric/role 输出有效样本和拒绝原因。首块多 Token、单块、空块、仅 usage、工具插入、缺推理 Token、首尾逆序、终止尾包、时钟不同均有断言。每接一个 adapter 明确允许的指标，成熟度不够的留在候选。 |
| 2 · 日常增量及多设备 | `apps/sync-agent/src/performance/` 和 Agent 装配；`packages/dashboard/src/performance/{store,ingest}/`；`apps/web/src/app/api/dashboard/performance/ingest/route.ts` 或独立鉴权路径，部署单独数据卷。 | 独立保存、游标事务及幂等。回放全量和增量逐指标完全对账；重复上传、断线、重启、并发、两设备镜像和明确多次重试都无重复样本。规模验收期间锁定同一个脱敏输入，使用独立轨迹检查 V4 revision、事件集合、Token 及计费投影一致。 |
| 3 · 统一聚合和面板 | `packages/dashboard/src/performance/query/`；`apps/web/src/app/api/dashboard/performance/route.ts`；`packages/dashboard/src/react/hooks/use-model-performance.ts`、`react/sections/workbench/composition-and-models.tsx`、独立性能页面与 `messages/{en,zh}.json`。 | UTC+8 跨日、跨月、周一、自定义范围、进行中的部分桶和不同模型 Provider 全部验算。对同一窗，两入口样本数、p50/p90、覆盖和状态一致。模拟断网、旧响应、角色降级、历史空窗和 SSR；默认 Dashboard 用量正常渲染。 |
| 4 · 影子上线与回退演练 | 运维配置、可独立的发布开关、备份/恢复机制与只读质量监控。 | 默认关闭后影子写入，观察至少一个完整周。旧 Agent 和现有生产同步兼容。备份恢复可保留规范化样本，派生缓存从零达到相同结果。发布回退开关后 Dashboard 立即恢复原读取链路，无须回退用量账本。 |

首轮性能预算建议在 2 vCPU 环境测量，常用窗热查询 p95 ≤150 ms、冷查询 p95 ≤500 ms，试运行 Agent 用量周期 p95 的相对劣化 ≤10%。若目标硬件或数据分布差异较大，以同机基线与相同样本的差值重新设阈值。验收以频数、精度、边界和确定性为先，各阶段不追求提前全量启用。
