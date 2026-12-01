# Incept 模型性能监测 · Phase 0 开源源码审计与本机交叉验证

审计日期 2026-11-29，时区 UTC+8。Incept 源码基线 `main` / `0d5cb8001923`。本文件与 [Phase 0 调查报告](./2026-11-29-model-performance-phase0.md) 配套：那份报告记录本机数据事实，本文件记录**外部开源源码事实**，以及用本机真实日志对两者做的独立交叉验证。

调查方式：10 个来源全部克隆到项目目录之外（`D:\Desktop\code\code\_perf-research`，约 200 MB），只读工作副本复制到仓库内被 gitignore 的 `.scratch/perf-research/` 供并行审查代理读取。审计完成后外部克隆（含 git 历史）已删除并回收 213.7 MB，**不含 `.git` 的工作副本保留在 `.scratch/perf-research/`（98.8 MB）**，供接手方直接核对本文的 `file:line` 引用。未执行任何上游安装脚本、未构建、未联网、未修改任何 Harness 配置、未触碰生产。本机复核脚本位于 `.scratch/perf-verify/`（同样被 gitignore）。

许可证是本轮最硬的约束，先列清楚，后文所有"可复用"判断都以此为前提。

| 仓库 | Commit SHA | 许可证 | 结论 |
| --- | --- | --- | --- |
| zoefix/agent-speed | `1f4ee5859c3a8556d90c6d17105464755caefa0c` | MIT | 可复用，需保留版权声明 |
| evenluo/agy-pulse | `2314ae7f09e95ea4dbccfb70a366ef16116588ec` | MIT | 可复用，需保留版权声明 |
| yuhuan-dev/antigravity-usage-monitor | `acf06dc6e5e0d3d391741c80a08fbd3434b8697c` | **GPL-3.0** | **仅可学习协议与字段号，代码不可复制** |
| xutianyi1999/codex-speed | `90224921a23b0e89e53687a98be171c43b1973f4` | MIT | 可复用 |
| young1lin/cc-otel | `6383ee8040e340cbc3ff79f7b76a29af70bda4b4` | MIT | 可复用 |
| kkky1/codex-observability | `bbd16dcb97294ae7c244e86975c9b1f61aa836c7` | MIT | 可复用 |
| segfawlt/agy-stats | `7a759e885c6884458741b850b52eccc60b139520` | **无许可证** | **无授权，仅可作为反面证据** |
| sblattj/agentic-coding-harness | `257a59957edec0e5fd06c5427852845daac275c1` | MIT | 可复用 |
| Howardzhangdqs/opencode-throughput | `0497a162496637c4c274757b11b2f53c586cdbe2` | MIT | 可复用 |
| pszemraj gist `codex_speed.py` | `f6664c843674b5c7d7b4b89027a7958b5c36ec2b` | **无许可证** | **无授权，仅可作为反面证据** |

## 1. 结论

1. **GetCascadeTrajectoryGeneratorMetadata 在本机这条链路上不可用。** 唯一调用它的是 agy-pulse，且它只读取宿主注入的环境变量 `ANTIGRAVITY_LS_ADDRESS` / `ANTIGRAVITY_CSRF_TOKEN`。侧车进程之外无法拿到这两个值。本机可用的等价证据是**SQLite 里同一份 protobuf**，而且 Incept 已经在读它。
2. **Antigravity 的 TTFT 与流耗时是真实测量，不是估算。** 我用两套独立编码做了交叉验证：`gen_metadata` 的 chat 字段 11/12（Duration）与 `steps.metadata` 的字段 1/6/7/8（Timestamp）。49,925 对里 49,846 对差 <2 ms，平均差 0.38 ms，最大 15.6 ms。这排除了"字段 11 是某种推导值"的可能。
3. **但 Antigravity 的 `output / streaming_duration` 不能直接当 TPS 发布。** 49,914 个样本里有 30,214 个（60.5%）算出来超过 1000 Tokens/s，p50 约 1532。原因是 `streaming_duration` 只覆盖解码末段，不包含首块前的批量生成。这个比值只能作为质量诊断。
4. **DeepSeek Harness 的正确分母是 `step/start`，不是首个内容块。** 用 `step/start.time → 最后一个 stream 事件` 算，4,090 个样本的 TPS 是 p50 25.6、p90 135.9、**超过 1000 的为 0**。Phase 0 报告里"43 条超过 1000 Tokens/s"是改用首内容→末内容区间的产物，那个区间会漏掉首块前的准备与批量段。
5. **Kimi 有一个报告没记录的字段：`llmServerDecodeMs`。** 305 个 step.end 全部带这个值，它是纯服务端解码毫秒数。`llmStreamDurationMs − llmServerDecodeMs` 的中位差只有 6 ms、最大 133 ms。用它做分母比"首块到解码结束"更干净。
6. **Codex 的回合耗时绝不能当请求分母。** 本机 628 个完成回合的 `duration_ms` p50 是 5.5 秒，**p90 是 556 秒**。同一批数据里 5,368 个 `token_usage_record` 的 `response_id` 100% 唯一、164 个回合含多请求。回合与请求是数量级不同的两个量。
7. **四个项目存在可复现的错误做法，必须避开。** agy-stats 的 `avg_ttft = avg_dur * 0.28` 是纯造数；opencode-throughput 在没有文本块时静默把整个 `latency` 当分母且不标记；cc-otel 的 `AVG(ttft_ms)` 把零值算进分母导致延迟被低估；agy-stats 还跨 root 不去重、且以读写模式打开别人的 SQLite。
8. **Incept 现有 Antigravity 解码器已具备 80% 的接线。** `metadata.ts` 已正确解析 `ModelUsageStats` 全部字段、`steps` 关联（`integers(metadata, 2)`）、模型身份链；`protobuf.ts` 已有 `timestamp()`。**缺的只有 `duration()` 和把字段 11/12 与 step 时间戳带出来。**

## 2. 证据分级

本文所有结论标注三级：

- **Confirmed**：在上游源码或本机数据中直接读到，附文件行号或可复现脚本。
- **Probable**：由代码强推，但没有直接运行验证。
- **Unknown**：当前证据不足，列入第 8 节待验证清单。

## 3. Antigravity：RPC 协议与 SQLite 解码

### 3.1 传输协议（Confirmed）

两个项目都用 **Connect 风格 JSON over 普通 HTTP**，没有 gRPC 帧、没有 unix socket、没有 stdin。

```
POST http://<host>:<port>/exa.language_server_pb.LanguageServerService/<Method>
Content-Type: application/json
x-codeium-csrf-token: <token>
body: <JSON>
```

- agy-pulse：`sidecars/context-monitor/metrics.mjs:107-133`（请求发出与超时），`:490-500`（方法名）。
- antigravity-usage-monitor：`sidecars/panel/backend/ls-rpc.mjs:215-225`（`postLsRpcOnce`）。

### 3.2 `GetCascadeTrajectoryGeneratorMetadata`（Confirmed）

只在 agy-pulse 出现，`sidecars/context-monitor/metrics.mjs:490-500`：

```js
const rpcMeta = conversationId
  ? await callLsRpc('GetCascadeTrajectoryGeneratorMetadata',
      { cascadeId: conversationId, includeMessages: false }, rpcTimeoutMs)
  : null;
```

响应读取路径：`rpcMeta.generatorMetadata[]` → `.chatModel`（`metrics.mjs:502`）。`stepIndices[]` 用于把 RPC 行关联回 transcript 回合（`:525`）。

**在 antigravity-usage-monitor 中不存在**：全仓 grep 零命中；它允许的远程方法是固定白名单（`ls-rpc.mjs:26-32`），用的是 `GetCascadeTrajectory`：

```js
trajRes = await callLsRpc('GetCascadeTrajectory', { cascadeId: conv.cascadeId }, rpcTimeoutMs, endpoint);
```

响应：`trajectory.steps[]` + `trajectory.generatorMetadata[]`（`local-scanner.mjs:3710-3736`）。

**对本项目的含义**：RPC 需要宿主注入的 CSRF 与环境地址，Incept 的常驻 Agent 拿不到，因此 **RPC 不是可用路径**。SQLite 是同一份数据的持久化副本，而且已经在本机 415 个库里。

### 3.3 端点发现（Confirmed，仅供理解，不建议采用）

- agy-pulse：**只读环境变量**，无探测。`if (!lsAddr || !csrfToken) return null;`（`metrics.mjs:108-110`）。
- antigravity-usage-monitor：四级回退——`~/.gemini/<product>/daemon/hub_*.json`（`ls-discovery.mjs:187-209`）→ 进程命令行 `--hub_port` / `--csrf_token`（`:50-63`）→ Linux `/proc/net/tcp` + `ss -H -lntp`（`:81-182`）→ `GetUserStatus` 握手验证（`:385-404`）。

### 3.4 Protobuf 字段号（Confirmed by 本机实测）

我用独立手写解码器读本机 415 个库（406 Desktop + 9 CLI）验证，字段号与两个上游实现一致：

**`gen_metadata.data` 根部（`CortexStepGeneratorMetadata`）**

| 字段 | wire | 含义 | 本机验证 |
| --- | --- | --- | --- |
| 1 | 2 | `chat_model` 子消息 | 50,005/50,005 全部存在 |
| 2 | 0 或 2 | `step_indices` 重复 uint32（打包与未打包都出现） | 49,926 条有链接，79 条无 |
| 3 | 2 | `planner_config` | 上游 `cli-sqlite-reader.mjs:1252-1276` |

**`chat_model`（`ChatModelMetadata`）**

| 字段 | wire | 含义 | 本机验证 |
| --- | --- | --- | --- |
| 4 | 2 | `ModelUsageStats` | 49,919 条正输出 |
| 9 | 2 | `ChatStartMetadata`（其字段 4 是 Timestamp） | Incept 现有 `metadata.ts:33` 已用 |
| **11** | 2 | **`time_to_first_token`（google.protobuf.Duration）** | 49,925 正，99.84% |
| **12** | 2 | **`streaming_duration`（google.protobuf.Duration）** | 49,920 正，99.83% |
| 14 | 0 | `retry_count` | **915 个 > 0，max 8** |
| 17 | 2 | `retry_info`（子消息字段 3 = error 字符串） | 1,037 条带 error |
| 19 / 21 | 2 | `response_model` / `model_display_name` | Incept 已用 |
| 20 | 2 | `map<string,string>`，含 `model_enum` | Incept 已用 |

**`ModelUsageStats`**：1 模型枚举、2 input、3 total_output、4 cache_write、5 cache_read、7 message_id、9 reasoning、10 visible_output、11 response_id、12 provider_msg_id。与 Incept `metadata.ts:12-20` 完全一致。

**`steps.metadata` 根部（`CortexStepMetadata`）**：1 `created_at`、6 `viewable_at`、7 `finished_generating_at`、8 `completed_at`（均为 Timestamp）。

> **重要澄清**：字段 1/6/7/8 在 **steps 根部**，不在 chat 子消息里。我的第一版脚本误读 chat 字段 1，得到 0 个有效时间戳；改到 steps 根部后立刻对上 49,925 对。上游 `cli-sqlite-reader.mjs` 也是按 steps 根部解析的。

### 3.5 Duration 与 Timestamp 解码（Confirmed）

两个上游实现都手写 varint，无 protobuf 库：

- `Duration`：字段 1 seconds（int64）、字段 2 nanos（int32），拼成 `seconds + nanos/1e9`。见 `proto-wire.mjs:167-191`（antigravity-usage-monitor，GPL）与 `agy-stats:1155-1167`（仅 Timestamp，没有 Duration）。
- `Timestamp`：同字段号，但校验 `0 < seconds <= 253402300799`，输出 epoch ms。
- **都没有 zigzag 解码**。`proto-wire.mjs` 与 Incept `protobuf.ts` 都只用 `asIntN` 重解释，说明这套 schema 只用 int32/int64/uint32，没有 sint。

Incept 的 `protobuf.ts:56-59` 已有 `timestamp()`：`seconds * 1000 + floor(min(nanos, 999999999) / 1e6)`。**缺 `duration()`**。

### 3.6 交叉验证结果（本机实测，Confirmed）

脚本 `.scratch/perf-verify/verify-antigravity2.mjs`，只读 `mode=ro`。

| 指标 | 数值 |
| --- | --- |
| 会话库 | 415（Desktop 406 + CLI 9），0 个不可读 |
| `gen_metadata` 行 | 50,005 |
| `steps.metadata` 行 | 117,153 |
| TTFT 为正值 | 49,925（99.84%） |
| 流时长为正值 | 49,920（99.83%） |
| 两者都为正 | 49,920 |
| 有 step 链接 | 49,926；无 79；多 step 46,571 |
| TTFT vs `viewable_at − created_at` | 配对数 49,925，<2 ms 的 **49,846**，最大差 **15.612 ms**，平均差 **0.3805 ms** |
| 流耗时 vs `finished_generating_at − viewable_at` | 配对数 49,920，<2 ms 的 **49,813**，最大差 **49.949 ms**，平均差 **0.3785 ms** |
| TTFT p50 | **5.335 s** |
| 流时长 p50 | **0.108 s** |
| `output / stream` > 1000 | **30,214 / 49,914**，p50 **1532.3**，p90 **8620.0** |
| 重试（字段 14 > 0） | **915**，max 8 |
| 生成时间跨度 | 2026-09-24 → 2026-11-29 |

这组数字与 Phase 0 报告逐项吻合（报告为 49,894/49,889，本机已增长 31 行；30,212 与 p50 1534 / p90 8627 属同一分布）。

### 3.7 `agy-stats` 的造数证据（Confirmed，反面教材）

`agy-stats:2872-2877`：

```python
use_durs = sorted(measured_durs) if measured_durs else sorted(durs)
avg_dur = sum(use_durs) / max(1, len(use_durs)) if use_durs else 0
avg_ttft = avg_dur * 0.28
```

三层问题叠加：

1. `0.28` 在 10,458 行里只出现这一次（另一处是同值 CSS 透明度），没有任何数据输入。
2. `avg_dur` 默认来自 `agy-stats:1936-1956` 的 `out/80 * 1000`，钳制到 [450, 90000] ms —— 即"假设 80 Tokens/s"。
3. 唯一标 `durMeasured = True` 的路径是工具调用后的日志行间隔（`:1762-1767`），只覆盖带工具的子集。

产物 `avgTtft` 写进 JSON 的 `overall`（`:3011-3015`），**无 estimated 标记，且 UI 不消费**。任何人按名字读 `overall.avgTtft` 都会拿到一个纯造的数。

其他缺陷：`totalCacheWriteTokens` 硬编码为 0（`:3003-3007`）而 `cache_write` 实际计入 `total`（`:1212`）；跨 root 不去重（`:1373-1374`）；`syn:` 兜底键让 `gen_metadata` 与 `steps` 的同一条生成无法互认（`:1348`）；`conversation_summaries.db` 以**读写**模式打开（`:1536`），且没有 `PRAGMA busy_timeout`，WAL 被占用时静默跳过整个库（`:1449-1450`）。

## 4. Kimi Code：原生计时字段

### 4.1 事件结构（本机实测，Confirmed）

`~/.kimi-code/sessions/**/agents/*/wire.jsonl`，本机 5 个文件、3,461 行、0 行解析失败。计时不在顶层事件上，而是嵌在 `context.append_loop_event.event` 里：

```json
{"type":"context.append_loop_event","agentId":"main","time":1795923955210,
 "event":{"type":"step.end","uuid":"95fc…","turnId":"0","step":1,
   "usage":{"inputOther":1847,"output":613,"inputCacheRead":12544,"inputCacheCreation":0},
   "llmFirstTokenLatencyMs":1716,"llmStreamDurationMs":11539,
   "llmRequestBuildMs":9,"llmServerFirstTokenMs":1707,"llmServerDecodeMs":11521,
   "llmClientConsumeMs":18,"llmClientBlockedMs":435,
   "messageId":"chatcmpl-…","providerFinishReason":"completed"}}
```

用量另有一条 `usage.record`：`{model, usageScope: "turn"|"prediction", usage:{4 桶}, time}`。

### 4.2 本机验证（Confirmed）

| 指标 | 数值 |
| --- | --- |
| `step.end` 事件 | **305**，305 个四个计时字段全为正 |
| `usage.record` | **309**（turn 305 + prediction 4） |
| 用量 ↔ step 按 (agentId, 四桶) 匹配 | **305 匹配，双向 0 残留** |
| 模型 | `kimi-code/k3.1-pro` 157、`kimi-code/k3.1-pro-highspeed` 152 |
| `llmStreamDurationMs − llmServerDecodeMs` | 305 对，中位 **6 ms**，最大 **133 ms** |
| agent 分布 | main 3,058 行、agent-0 205、agent-1 187（子 Agent 可按 `agentId` 分离） |
| `turn.ended` | 20，其中 19 有 `durationMs` |

样本（与 Phase 0 报告同一事件）：

| 字段 | 值 | 含义 |
| --- | --- | --- |
| `llmFirstTokenLatencyMs` | 1,716 | `generate` 启动 → 首个 decoder part |
| `llmServerFirstTokenMs` | 1,707 | `sendStream` 前 → 同一 part |
| `llmStreamDurationMs` | 11,539 | 首个 part → 解码完毕 |
| **`llmServerDecodeMs`** | **11,521** | **服务端纯解码** |
| `llmClientConsumeMs` | 18 | 客户端消费 |
| `llmClientBlockedMs` | 435 | 客户端阻塞 |
| 输出 | 613 | 含推理，未拆分 |

**新结论**：`llmServerDecodeMs` 是本轮发现的最干净的 TPS 分母——它是服务端解码时长，不含客户端消费与阻塞。`613 / 11.521 = 53.2 Tokens/s`，与用 `llmStreamDurationMs` 得到的 `53.1` 只差 0.1，说明这两个区间的差异在实践中很小，但语义上前者更明确。

### 4.3 归属要点

- `usageScope: "turn"` 是回合累计，**不等于单请求**；必须与 `step.end` 四桶匹配后才能得到逐请求样本。
- `prediction` 域的 4 条（补全类）没有对应 step，单列。
- 输出含推理与工具参数，日志无逐类计数。`Highspeed` 由 `model` 字符串本身区分，`thinkingEffort` 需从 `profile.bind` / `config.update` 继承。

## 5. DeepSeek Harness：帧解码与分母选择

### 5.1 格式（本机实测，Confirmed）

71 个 `.zstd` 文件，**58,568 个独立帧全部成功解压，113,423 行，0 失败**。文件是**多帧拼接**，需按 magic `28 b5 2f fd` 切分，不能整体解压。

两种记录格式共存：19 个文件含 `sourceEventSeqs` / `surfaceOp`，52 个不含。Phase 0 报告称"52 个 v4 和 19 个 legacy"，与我这次的分组方向相反，列入待核实项——**不影响任何指标结论**，因为两种格式的关键字段路径一致。

### 5.2 真实字段路径（Confirmed）

```json
{"type":"assistant/message","time":1792562752907,
 "data":{"turn":2,"step":23,
   "message":{"role":"assistant","content":[…],"id":"b6938d46-…",
     "source":{"kind":"model","provider":"magpie",
       "model":"workbuddy-ai/deepseek-v4.1-flash",
       "replayState":{"response":{"responseModel":"deepseek-v4.1-flash","responseId":"6c74f3ec…"}}}},
   "usage":{"inputTokens":317,"outputTokens":34,"totalTokens":112735,"cacheReadTokens":112384},
   "stream":[{"type":"chunk","time":…},{"type":"reasoning-chunks","time0":…,"dt":[…]},…]}}
```

计时来源：`step/start` 的 `time`、`assistant/chunk` 的 `time`、`text-chunks`/`reasoning-chunks`/`tool-call-chunks` 的 `time0 + 累加 dt[]`。

### 5.3 本机验证（Confirmed）

| 指标 | 数值 |
| --- | --- |
| 帧 / 行 | 58,568 / 113,423 |
| `step/start` / `step/end` | 8,633 / 8,632 |
| `llm/retry` | 780 |
| `assistant/message` | 8,585，全部带 usage，全部正输出 |
| 全局按 `message.id` 去重 | 6,791 唯一，1,794 重复 |
| 有独立推理 Token | **0** |
| Provider 分布（按消息） | command-code 4,261、deepseek-account 2,163、magpie 1,774、deepseek-official 387 |
| 时间范围 | 2026-09-23 → 2026-11-10 |

Phase 0 报告的"3,498 个去重候选"用的是"排除 seed + 同格式内按 message.id"口径，我的 6,791 是全局 message.id 去重、未排除 seed。两者分母不同，不矛盾。

### 5.4 分母选择的决定性证据（Confirmed）

同一批数据，两种分母：

| 分母 | 样本 | p50 | p90 | >1000 Tokens/s |
| --- | ---: | ---: | ---: | ---: |
| `step/start.time → 最后一个 stream 事件` | 4,090 | **25.6** | **135.9** | **0** |
| 首内容 → 末内容（Phase 0 报告口径） | 3,496 | — | — | **43** |

**结论**：`step/start` 是正确边界。它包含请求构造与发送前准备，与 Kimi 的 `llmServerFirstTokenMs` 语义接近；改用首内容会把准备段与批量段排除，制造出物理上不可能的速率。这条必须写进指标定义。

## 6. ZCode：字段一致性最高的来源

### 6.1 本机验证（Confirmed）

`~/.zcode/cli/db/db.sqlite` 的 `model_usage` 表，48 行。

| 指标 | 数值 |
| --- | --- |
| 总尝试 | **48** |
| `status='completed'` / `'error'` | **41 / 7**（注意：值是 `completed`，不是 `success`） |
| `started_at`、`completed_at`、`duration_ms` | 48/48，且 `|completed−started−duration| ≤ 1ms` 48/48 |
| 首个 Token 为正 | **38 / 41 = 92.7%** |
| 首 Token 时序有效（`started ≤ first < completed`） | 38/38，且与 `time_to_first_token_ms` 差 ≤1 ms 38/38 |
| `reasoning_tokens > 0` | **0** |
| `variant` 存在 | 48/48 |
| `(logical_request_id, attempt_index)` 唯一 | 48/48，0 重复 |
| 时间范围 | 2026-09-28 → 2026-10-23 |
| WAL | 0 字节 |

ZCode 是唯一同时具备**原生首 Token 时间戳 + 原生 Duration + 逐尝试主键**的来源，字段自洽性最好。但它只有 41 个成功样本，且都在两个月前，只能作为口径校准基准，不能作为活跃数据源。

## 7. Codex：回合与请求的量化分离

### 7.1 本机验证（Confirmed）

`~/.codex/sessions`：67 个明文 `.jsonl`、334 个 `.jsonl.zst`（与本轮 Phase 0 的 66/381 相比已增长）。

关键修正：`task_started` / `task_complete` / `token_count` **不是顶层类型**，而是 `type:"event_msg"` 下的 `payload.type`。

| 指标 | 数值 |
| --- | --- |
| 行 / 解析失败 | 44,541 / 0 |
| `event_msg` 分布 | `item_completed` 11,544、`token_count` 5,419、`task_started` 643、`thread_settings_applied` 635、`task_complete` **628**、`turn_aborted` 21、`thread_goal_updated` 2 |
| `task_complete` 带 `duration_ms` | **628 / 628 = 100%** |
| `task_complete` 带 `time_to_first_token_ms` | **618 / 628 = 98.4%** |
| 匹配到 `task_started` | 628 |
| `token_usage_record` | **5,368** |
| `response_id` 唯一 | **5,368 / 5,368，0 重复** |
| 正输出 / 正推理 / 正缓存读 | 5,368 / 3,831 / 5,334 |
| 带用量的回合 | **582** |
| 含多请求的回合 | **164** |
| `turn_context` 带 model / effort | 664 / 664 |
| 模型分布 | `codex-auto-review` 420、`gpt-6.2-sol` 143、`gpt-6.1-sol` 81、`gpt-6.1-terra` 20 |
| **`task_complete.duration_ms` p50** | **5,532 ms** |
| **`task_complete.duration_ms` p90** | **556,692 ms（9.3 分钟）** |
| `time_to_first_token_ms` p50 / p90 | 3,031 / 8,427 ms |

### 7.2 结论

`p90` 回合耗时 556 秒而 TTFT p90 只有 8.4 秒，说明**回合时间的绝大部分是工具执行与模型往返排队**。任何把 `duration_ms` 当作"请求耗时"再除以输出 Token 的做法都会系统性低估一个数量级。Codex 这条链路只能发布 `turn_*` 指标，并且必须带标签。

### 7.3 OTel 侧（源码，Confirmed）

`codex-speed/src/metrics.rs:10-12` 定义了三个常量：

```rust
pub const TTFT: &str = "codex.responses_api_engine_service_ttft.duration_ms";
pub const TBT: &str = "codex.responses_api_engine_service_tbt.duration_ms";
const TOKEN_USAGE: &str = "codex.turn.token_usage";
```

`metrics.rs:176-187` 接受 9 个指标名，属性只读 `model`、`token_type`、`success`。**TBT 是厂商直方图，`decode_tps = 1000 × count / sum` 是池化倒数，不是逐 Token 测量**（`store.rs:160-164`）。流标识 `stream` 是 SHA-256 摘要（`metrics.rs:285-294`），**故意不可逆**，所以 codex-speed 无法把计时关联到任何具体请求。

`cc-otel` 走的是另一条路：OTLP **Logs**（`internal/receiver/codex_parser.go`），逐请求重建 TTFT：

```go
// codex_parser.go:153-168
func codexRequestStartNanos(observedNanos, reportedDurationMs int64) int64 {
	if observedNanos <= 0 { return 0 }
	if reportedDurationMs <= 0 { return observedNanos }
	if reportedDurationMs > observedNanos/int64(time.Millisecond) { return observedNanos }
	return observedNanos - reportedDurationMs*int64(time.Millisecond)
}
```

即 `start = observed(api_request) − duration_ms`，`TTFT = observed(response.created) − start`。逻辑成立，但依赖 `response.created` 事件，本机 `logs_2.sqlite` 里逐请求的 `codex.sse_event` 与 `ttft_ms` 均为零 —— **本机这条路径当前无数据**。

## 8. Claude Code：请求组可建，计时不可得

### 8.1 本机验证（Confirmed）

5 个 `.jsonl`、3,705 行、0 失败。

| 指标 | 数值 |
| --- | --- |
| `assistant` 片段 | **1,132** |
| 带 usage / 带 `requestRef` / 正输出 | 1,132 / 1,132 / 1,132 |
| `api-request` 记录 | **440** |
| `requestRef` 唯一 ID / `api-request` 唯一 ID / 可解析交集 | **440 / 440 / 440** |
| `thinkingDurationMs` | 408 |
| thinking Tokens 为正 | 1,132 |
| 模型 / effort | 全部 `k3.1-pro` / 全部 `high` |
| 时间范围 | 2026-11-27 → 2026-11-29 |

**440/440 精确 1:1** —— `requestRef → api-request.id` 是本机最强的请求分组证据之一。但日志里**没有请求发出时刻、首 Token 时刻、流结束时刻**。`thinkingDurationMs` 只覆盖思考阶段。

### 8.2 cc-otel 侧（源码，Confirmed）

- Claude 路径把 `duration_ms` 与 `ttft_ms` **原样复制**（`internal/receiver/receiver.go:294-295`），不做任何重算。
- TTFT 回填是**只填零**（`repository.go:638`：`WHERE request_id = ? AND ttft_ms = 0`），三层回退：`request_id` → `(session, prompt, model)` + 最近 → `(session, model)` ±120 秒。
- **`first_content_ms` 全仓零命中**。
- **`attempt` 从不解析**：`internal/receiver/*.go` 里 `"attempt"` 零命中，仅 `docs/otel-events.md:198` 有文字描述。重试在数据模型中不可见。
- Claude 路径**不写 `reasoning_tokens`**（`receiver.go:279-315` 没有该字段），四类 Token 分列存储。
- **没有分位数**：`internal/**/*.go` 里 `percentile|p50|p95|p99|median` 零命中，只有 `AVG`/`MIN`/`MAX`。
- `AVG(ttft_ms)` 与 `AVG(duration_ms)` 共用 `WHERE duration_ms > 0` 过滤（`repository.go:1602-1621`），零 TTFT 行会进入分母，**系统性低估平均 TTFT**。

## 9. 统一速度引擎：agent-speed

这是本组里唯一有正式指标规范的项目：`spec/METRICS.md`（约 4,500 行，387 KB）是规范性文件，且有 Python 参考实现（`spec/tools/reference.py`）与跨语言 dump 比对（`compare_dumps.py`）。C++/Swift/C# 三套实现要求逐字节一致。

### 9.1 核心公式（Confirmed，`spec/METRICS.md:204-219` + `engine.cpp:97-102`）

```
有效区间: startMs != null, endMs >= startMs, endMs - startMs <= 15 min
最短时长: 若 endMs - startMs < 500 ms，则 startMs' = endMs - 500
speed = output / ((endMs - startMs') / 1000)      // 端到端，含 TTFT
```

原文关键句：*"this is end-to-end output speed and includes time to first token"*。`firstMs − startMs` 是首内容延迟，**不计入速度区间**。

### 9.2 其他公式（Confirmed）

| 指标 | 公式 | 位置 |
| --- | --- | --- |
| recentSpeed | `Σoutput / Σduration`，取最新 ≤3 个已测响应，窗口 10 分钟 | `engine.cpp:35-45` |
| live rate | 实测 `output·overlap(3s, [s,e])/(e−s)`；估算 `estSpeed·overlap/1000` | `engine.cpp:126-149` |
| 性能分 | `1000 × exp(Σ wᵢ·ln rᵢ / Σ wᵢ)`，权重 `{.30,.20,.15,.10,.10,.10,.05}` | `perf.cpp:12-13,125-148` |
| 分量比 | `T/50`、`5000/max(L,250)`、`N/3`、`R/20`、`H/0.95`、`400/U`、`S/0.95` | `perf.cpp:19-30` |
| 首内容 L | `median(firstMs − startMs)`，偶数取中间两值均值，`n<3` 无分 | `perf.cpp:71-76,224` |
| 池化历史 L | 64 个对数桶，桶心 `100·2^((k+0.5)/4)` | `perf_history.cpp:64` |

### 9.3 去重（Confirmed，`dedupe.hpp:10-18` + `METRICS.md:221-229`）

```cpp
static constexpr std::size_t kCapacity = 65536;   // FIFO 淘汰
// 首次写入者获胜，后见同键直接忽略
```

- **跨源优先级 = 启动读取顺序**（`METRICS.md:2564-2565`）：文件按 mtime 升序，同 mtime 按路径序数；每个文件读完再读下一个。**不是按来源优先级**。
- 历史侧改用 FNV-1a-64 哈希账本（`history.cpp:68-75`），分 `settled_` / `current_` 两层，控制内存。
- **复制历史检测**（`METRICS.md:226-229`）：Codex 里时间戳早于 `fileCreatedMs − 2000` 的行视为 fork/子 Agent 复制来的历史，整行忽略。另有 v2 序号规则（`subagent_history_start_ordinal`）处理"重写时间戳"的分页子 Agent。

### 9.4 缺失值语义（Confirmed）

`std::optional` 贯穿到 UI 的 `–`（en dash），**从不显示 0**。原因码机器可读：`enum class Reason { None, NotRecorded, FewSamples }`（`perf.hpp:23`）。规范原文：*"Unknown is never zero."*（`DESIGN.md:3164`）

### 9.5 能力矩阵（Confirmed，`perf.cpp:103-123`）

22 个来源中，**只有 7 个能提供首内容延迟**（Codex、Claude Code、Claude Desktop、WorkBuddy/CodeBuddy、Devin、OpenBitFun）；工具调用分量也是 7 个；推理与输出分离 21/22（仅 DeepSeek 不分）；缓存分量 21/22（仅 Hermes 缺失）。

### 9.6 明确不值得移植的部分

- 22 个逐格式解析器（约 1.5 万行，逆向自版本敏感的私有格式，几个月就会失效）。
- Antigravity 的 protobuf-in-SQLite 解码，含 `kMaxSkimBytes = 64 MiB` 的超大 blob skim 路径。
- 三平台并行实现（同一套 400 行算术维护三份，是 fixture 套件存在的原因）。
- 计费/配额表、角色动画/看板层、LAN/WebSocket 中继。

## 10. 其余三个来源

### 10.1 opencode-throughput（MIT，Confirmed）

一个 `tool` + 一个 `event` 处理器，订阅 4 个字面量：`message.updated`、`message.part.updated`、`message.removed`、`session.error`（`src/plugins/throughput.ts:259-373`）。

```ts
// :285-290
const latencyMs = completed - created
const firstPart = firstPartTime.get(msgID)
const ttftMs = firstPart ? firstPart - created : null
const genTimeMs = firstPart ? completed - firstPart : latencyMs
const tps = genTimeMs > 0 && outputTokens > 0 ? (outputTokens / genTimeMs) * 1000 : null
```

首 Token 判定：`part.type === "text" && part.time.start`（`:377-380`），工具块不算。

缺陷（全部 Confirmed）：无文本块时**静默回退**到整个 `latencyMs` 作分母，且 `LogEntry` 没有 `basis` 字段；无去重（重放会写第二条）；无子 Agent 归属（`sessionID` 存了但从不读）；失败与重试样本计入统计；`updateStats` 与 `msgCreatedTime` 是死代码；测试直接读写真实的 `~/.opencode/throughput.jsonl`。

### 10.2 agentic-coding-harness（MIT，Confirmed）

定位是编排与 A/B 计量，不是遥测产品（`README.md:3,31-40`）。延迟子系统只有 259 行 `src/core/latency.ts`，覆盖约 6/15 个适配器。

```ts
// latency.ts:155-158, 234-239
const gen = ms - call.firstOutputMs;
if (out !== null && out > 0 && gen > 0) { genTokens += out; genMs += gen; }
outputTokensPerSec: haveGen ? genTokens / (genMs / 1000) : null,
tpotMs: haveGen ? genMs / genTokens : null,
```

即 `Σtokens / Σ(post-TTFT ms)` —— **比值之和，不是比值均值**，正确。

值得借鉴的工程纪律：

- 每个解析边界都有 zod schema。
- `provenance: 'estimated'` 的区间**完全排除**在 TTFT/时长/吞吐之外（`latency.ts:142,146`）。
- `usage-availability.ts:3-8`：*"NEVER FABRICATE … print `n/a` — not `0`, and not `$0.0000`"*。
- Claude 子 Agent 按 `parent_tool_use_id` 分 lane，各自独立计时。
- 模型标签按**成本主导**选择，不按首/末（`claude.ts:429-445`），避免 haiku 探针抢走主模型标签。
- 并发模型调用时，首个输出归属**最后一个未关闭的调用**（`latency.ts:210-215`）——这是已知的归属歧义，文档里明说了。

### 10.3 codex-observability（MIT，Confirmed）与 pszemraj gist（无许可证）

- codex-observability：只读 JSONL，`task_complete.time_to_first_token_ms` 是**回合级**。它捕获 `turn_id` 但 `ensure_turn` **忽略该参数**（`core.py:449-456`），所以回合并未按 ID 关联。**完全不处理 `token_usage_record`**，逐请求用量对它不可见。
- pszemraj gist：本组里唯一清晰区分 `effective_tps`（含等待）与 `stream_tps`（不含等待）的实现，且以 `token_usage_record.response_id` 关闭响应窗口。有 `COLLAPSED_SPAN_MS = 50` 的折叠跨度清洗（>50% 跨度 <50 ms 则整个文件丢弃流计时）。**无许可证，不可复制**。

## 11. 横切结论：归属规则

| 议题 | 证据与结论 |
| --- | --- |
| **并发请求** | 只有 agent-speed 的 live rate 明确按时间重叠积分，且按来源/Agent 可加，子集求和恒等。其余实现要么只做逐请求（opencode-throughput），要么做池化比值（agentic-coding-harness、cc-otel）。**没有实现同时给出并区分"逐请求速率"与"系统吞吐"**。 |
| **子 Agent** | agent-speed：子 Agent 是独立 Agent，带 `parentId`，时间用**区间并集**避免重复计数（`perf.cpp:55-69`）。agentic-coding-harness：Claude 按 lane 分离，Prime 忽略父级 `child_usage_attributed` 防重。Kimi 本机实测可按 `agentId` 直接分离（main 3,058 / agent-0 205 / agent-1 187）。 |
| **重试** | agent-speed：重试在区间内，**故意降低**测得速度而非隐藏（`METRICS.md:492-493`）；只读被接受的那次尝试（`:1124-1125`）。cc-otel：`attempt` 不解析，重试是独立行，聚合按尝试计数。Codex 字段 14 在本机 915 条 >0。 |
| **工具调用** | 一致做法是**排除**：cc-otel 明确工具时长不进模型调用时长（`docs/otel-events.md:290`）；agent-speed 在 15 分钟上限内保留（工具在前会拉伸区间，这是已知代价）；agentic-coding-harness 承认"工具落在调用内时吞吐是下界"。 |
| **缓存** | 所有实现都不把缓存读放进输出分母。分歧在"input 是否已含 cache"：Codex 含，Claude 需加 `cache_creation + cache_read`。cc-otel 用单一 `UncachedInput()` 做饱和减法并三处共用（`db/tokens.go:5-19`），这是好做法。 |
| **推理 Token** | 本机证据：Codex 3,831/5,368 有独立推理计数；Claude 1,132/1,132 有 thinking 子字段；Antigravity 有 `reasoning`(9) 与 `visible_output`(10)；Kimi/DSH/ZCode **无独立推理计数**。**任何跨源"输出 TPS"必须先声明分子是否含推理**，否则不可比。 |
| **Fast/Normal 档** | **没有任何一个项目把服务档位建成独立维度**。agent-speed 只有 Claude 的 `fast` 布尔；Kimi 靠 `model` 字符串后缀 `-highspeed`；DSH 的 `deepseek-v4.1-flash-fast` / `-ultrafast` 在模型名里；agentic-coding-harness 的 `service_tier` 只出现在脱敏白名单里，不进任何 schema。**这是普遍空白，也是 Incept 可以做得更好的地方。** |
| **时钟域** | agent-speed 全程用 wall-clock epoch ms（`rfc3339.hpp:9-11`），单调钟只用于 omp 的 `message.duration` 与报告调度；远程主机有显式偏移校正 `δ = now_remote − (t_send+t_receive)/2`（`remote_clock.hpp:9-11`），**时长从不平移**。Kimi 的 `llm*Ms` 是客户端单调钟。两者不可互减。 |

## 12. 三种采集策略的覆盖率、精度与开销

| 维度 | 历史回溯（本地持久日志） | 被动增量采集 | 原生 OTel |
| --- | --- | --- | --- |
| 可计时请求比例 | Antigravity 99.8%（两套独立编码）；Kimi 100%（305/305）；ZCode 92.7% 首 Token，100% 时长；Codex 回合级 98.4%；Claude 0%（无计时字段）；CommandCode 0% | 同左，向前增量 | 取决于客户端是否开启；本机当前为 0 |
| 真实可观测的时间点 | 客户端可见：请求发出（部分来源）、首块、末块、完成 | 同左 + 在线状态 | 服务端侧首块与逐 Token 间隔（若厂商导出） |
| 精度上限 | 毫秒；Antigravity 有 nanos 但 step 与 gen 之间有 0.38 ms 平均偏差 | 同左 | 取决于直方图桶宽（codex-speed 的 p95 要求 n≥20） |
| 主要失准来源 | 分块缓冲、批量生成、镜像记录、复制历史、WAL 未提交 | 同左 + 游标竞争 | 直方图聚合丢失请求身份；厂商边界定义不透明 |
| 每 1000 样本开销 | Antigravity：415 库全扫约数十秒级、纯 CPU + 只读 IO；JSONL 尾读近似常数 | 追加读，近常数 | 极低（网络上报），但需客户端重启与配置变更 |

**结论**：历史回溯的覆盖率已经足够支撑首版；原生 OTel 在本机当前没有可用数据，且 codex-speed 的直方图路径丢失请求身份。首版应以**历史回溯 + 被动增量**为主，OTel 作为后续可选增强。

## 13. Incept 现有链路与最小侵入点

### 13.1 已具备（无需改动）

- `packages/dashboard/src/adapters/local/collectors/antigravity/metadata.ts`
  - `usage()` 已解析 `ModelUsageStats` 全部 6 个字段（1/2/3/4/5/9/10/11/12/7）。
  - `generation()` 已用 `integers(metadata, 2)` 取 step 索引，已解析 chat 19/21/20 模型身份链。
  - `step()` 已解析 `metadata` 根部的 8/1 时间戳与 `info`(24) 的模型。
- `antigravity/protobuf.ts` 已有 `fields` / `message` / `messages` / `integer` / `integers` / `string` / `timestamp`。
- `antigravity/events.ts` 已建立 generation → step 的区间关联（`previousStep..lastStep`）、跨行 `linked` 集合与 `deduplicateRequests` 的 `Math.max` 合并。
- `adapters/local/types.ts` 的 `RawUsageEvent` 是唯一的用量形状，含 `usageInterval`。

### 13.2 只缺三处

1. **`duration()` 解码器**：与 `timestamp()` 同构，返回秒（float）或微秒整数。
2. **把 chat 字段 11/12 带出来**：`NativeRow` 增加 `ttftMicros?` / `streamMicros?`。
3. **把 step 的 1/6/7/8 带出来**：`step()` 已取 8/1，补 6/7 即可在 gen 缺字段 11/12 时回退。

这三处都是**纯增量**：不改变现有 `RawUsageEvent` 形状，不影响用量账本，不改 V4 协议。

### 13.3 建议的模块边界

```
packages/dashboard/src/performance/
  domain/
    observation.ts     // PerformanceObservationV1（见 §14）
    metrics.ts         // 定义名、边界语义、公式、拒绝原因
    percentiles.ts     // nearest-rank，固定定义
  adapters/
    antigravity.ts     // gen 11/12 + steps 1/6/7/8
    kimi.ts            // step.end llm*Ms + usage.record 匹配
    deepseek.ts        // step/start → 末 stream；多帧 zstd
    zcode.ts           // model_usage 原生三时间戳
    codex.ts           // 回合级，强制 turn_* 前缀
    claude.ts          // 请求组 + 覆盖率，不产速率
  store.ts             // 独立 SQLite，独立性能游标
  query.ts             // 范围/桶/分组
```

关键约束：**不从 `performance/` 反向 import `adapters/local/collectors/`**，只复用无状态的纯函数（protobuf 解码、SQLite 只读打开、zstd 帧切分）。这样性能解析失败永远不会改变用量任务状态。

## 14. 指标口径（按本机证据定稿）

每条样本 = 一次实际模型调用尝试。字段与边界如下。

### 14.1 各来源可发布的指标

| 来源 | 指标名 | 公式 | 样本 | 发布级别 |
| --- | --- | --- | ---: | --- |
| Antigravity | `source_reported_ttft` | `chat.ttft`（Duration 秒 → ms） | 49,925 | **主列** |
| Antigravity | `source_reported_stream_duration` | `chat.streaming_duration` | 49,920 | 诊断列 |
| Antigravity | `step_visible_latency` | `steps[first].viewable_at − created_at` | 49,846 与原生重合 | 交叉校验/回退 |
| Antigravity | `generation_tps_candidate` | `outputTokens / streaming_duration` | 49,914 | **仅诊断，禁止主列**（60.5% 超 1000） |
| Kimi | `client_first_part_latency` | `llmFirstTokenLatencyMs` | 305 | 主列 |
| Kimi | `client_send_to_first_part` | `llmServerFirstTokenMs` | 305 | 主列 |
| Kimi | `server_decode_tps` | `output / (llmServerDecodeMs/1000)` | 305 | **主列（最干净分母）** |
| Kimi | `client_stream_tps` | `output / (llmStreamDurationMs/1000)` | 305 | 对照列 |
| DeepSeek | `step_effective_tps` | `outputTokens / (最后 stream 事件 − step/start)` | 4,090 | **主列**（p50 25.6 / p90 135.9 / 0 越界） |
| DeepSeek | `step_effective_latency` | 同上分母 | 4,090 | 主列 |
| ZCode | `source_reported_ttft` | `time_to_first_token_ms` | 38 | 主列（小样本，需 n≥10 门槛） |
| ZCode | `attempt_effective_tps` | `output_tokens / (duration_ms/1000)` | 41 | 主列 |
| Codex | `turn_ttft` | `task_complete.time_to_first_token_ms` | 618 | 主列，**必须显示「回合级」** |
| Codex | `turn_duration` | `task_complete.duration_ms` | 628 | **仅诊断**（p90 556 s） |
| Codex | `request_count_per_turn` | `count(token_usage_record)` per `turn_id` | 582 | 分布指标 |
| Claude | `request_group_count` | `requestRef → api-request` | 440 | 覆盖率，**不产速率** |

### 14.2 样本对象

```ts
type PerformanceObservationV1 = {
  schemaVersion: 1;
  source: string;                  // 'antigravity' | 'kimi-code' | 'deepseek-harness' | 'zcode' | 'codex' | 'claude'
  parserVersion: string;
  evidence: { boundaryProfile: string; originHash: string };
  identity: {
    attemptKey: string;            // 本机命名空间内的稳定键
    strength: 'source-native-attempt' | 'source-native-request' | 'local-only';
    logicalRequestKey?: string;    // Antigravity: gen idx; Kimi: step uuid; DSH: turn:step
  };
  model: { requestedRaw?: string; responseRaw?: string; providerRoute?: string;
           reasoningEffort?: string; serviceTier?: string; purpose: string };
  clock: 'client-monotonic' | 'client-wall' | 'server-reported';
  attribution: { basis: 'attempt_start' | 'source_step' | 'attempt_completion'; utcMs: number };
  intervals: Array<{ definition: string; micros: number }>;
  tokens: { output?: number; outputIncludesReasoning?: boolean; visibleText?: number;
            reasoning?: number; cacheRead?: number; cacheWrite?: number };
  outcome: 'completed' | 'error' | 'cancelled' | 'unknown';
  flags: string[];                  // 'mirror', 'retry_n', 'copied_history', 'subagent'
};
```

**强制规则**（来自本轮证据）：

- `tokens.outputIncludesReasoning` **必填**。Codex/Claude/Antigravity 为 true，Kimi/DSH/ZCode 为 true 但无拆分，DSH 明确 false（无推理字段）。
- `serviceTier` 从 `model` 字符串与配置继承解析（Kimi `-highspeed`、DSH `-fast`/`-ultrafast`、Claude `message.usage.speed`），**不合并进模型名**。
- 镜像/重试行必须打 `flags: ['mirror']` 或 `['retry_n']`，不参与主分布。
- 复制历史行（fork/子 Agent 复制父记录）必须整体丢弃，检测规则见 §9.3。

### 14.3 聚合规则

- 图表默认 `p50` / `p90` / `n`，**nearest-rank** 固定定义。窗口合并**不可平均日分位**，只能用原始分布或同口径可合并分布。
- `Σtokens / Σseconds` 与单请求 TPS 中位数**分开标注**。
- 缺失值输出 `—`，不输出 `0`。原因码：`notRecorded` / `fewSamples` / `invalidInterval`。
- 门槛：`n ≥ 10` 显示中位数，`n ≥ 30` 显示 p90。
- 分桶按 `attribution.utcMs` 的 UTC+8 自然日，周一为首日。

## 15. 与 Phase 0 报告的差异

| 项目 | Phase 0 报告 | 本轮复核 | 说明 |
| --- | --- | --- | --- |
| Antigravity `gen_metadata` 行数 | 49,974 | **50,005** | 报告后有新增 |
| Antigravity TTFT 正值 | 49,894（99.84%） | **49,925（99.84%）** | 比例一致 |
| Antigravity 重试 | 915 | **915** | 精确一致 |
| TTFT 交叉校验 | <2 ms 49,815 / 最大 15.612 ms | **49,846 / 最大 15.612 ms** | 最大差一致 |
| 流耗时交叉校验 | <2 ms 49,782 / 最大 49.949 ms | **49,813 / 最大 49.949 ms** | 最大差一致 |
| Kimi 文件数 / 用量数 | 2 文件 / 154 | **5 文件 / 309** | 报告后新增会话 |
| Kimi `llmServerDecodeMs` | 未记录 | **305 全部存在** | **新增可用字段** |
| DSH 帧 / 行 | 58,568 / 113,423 | **58,568 / 113,423** | 精确一致 |
| DSH 超 1000 Tokens/s | 43 条（首内容→末内容口径） | **0 条**（step/start 口径） | **分母定义差异，结论改为 step/start** |
| DSH v4/legacy 分组 | 52 v4 / 19 legacy | 19 含 `surfaceOp` / 52 不含 | **待核实分组方向** |
| Codex 明文文件 / 压缩 | 66 / 381 | **67 / 334** | 持续变化 |
| Codex 回合 TTFT 覆盖 | 569/578 = 98.4% | **618/628 = 98.4%** | 比例一致 |
| Codex `response_id` 唯一 | 5,031 / 5,031 | **5,368 / 5,368** | 精确一致 |
| ZCode 首 Token 覆盖 | 38/41 = 92.7% | **38/41 = 92.7%** | 精确一致 |
| Claude assistant / api-request | 1,132 / 440 | **1,132 / 440，440/440 可解析** | 精确一致 |
| CommandCode 时间差上限 | 约 67 小时 | **67.16 小时** | 精确一致 |

**没有发现报告中的数字被证伪。** 唯一实质修正是 DSH 的分母口径，以及 ZCode 的 `status` 字面量是 `completed` 而不是 `success`（若后续脚本沿用错误字面量会得到 0 样本）。

## 16. 待验证问题清单

按优先级排列，均可在本机只读完成。可直接交给后续 Agent。

1. **DSH v4/legacy 分组方向**：`sourceEventSeqs`/`surfaceOp` 究竟是 v4 还是 legacy？读 `packages/dashboard/src/adapters/local/collectors/deepseek-harness.ts` 的版本判定逻辑，与 19/52 的实测分布对齐。
2. **DSH `assistant/attempt`(608) 与 `llm/retry`(780) 的关系**：一次逻辑请求最多几次尝试？现有主分布是否已排除失败尝试？
3. **Kimi `llmServerDecodeMs` 的语义边界**：它是否包含首块生成？用 `llmStreamDurationMs − llmServerDecodeMs` 的 6 ms 中位差反推，两者几乎重合，说明前者可能已包含首块。需要读安装包内 `packages/core/src/llm/generate.ts` 的打点顺序确认。
4. **Antigravity `output/streaming_duration` 超 1000 的成因**：60.5% 越界是因为 `streaming_duration` 只覆盖末段，还是因为 `output_tokens` 含缓存/批量？用 `thinking_output_tokens` 与 `response_output_tokens` 分组重算 p50 比值。
5. **Antigravity 多 step 生成的 TTFT 归属**：46,571 个 generation 关联多 step。字段 11 对应第一个 step 还是聚合？已确认与首个 step 的 `viewable_at−created_at` 差 <2 ms，但需确认 `steps` 索引最小值是否总是首个。
6. **Codex `.jsonl.zst` 解密**：本机 334 个压缩文件未纳入本轮。`spec/METRICS.md:2606-2608` 称"一个文件是一个 zstd 流"，需实测是否符合，以及压缩后是否保留 `task_complete`。
7. **Codex OTel 是否有历史窗口**：`logs_2.sqlite` 31,699 条里逐请求 `sse_event` 为零，需确认是版本未开启还是字段名不同。
8. **CommandCode 缺计时字段的根因**：125~129 个文件、12,045 条用量，`timestamp` 与 `meta.createdAt` 差达 67 小时，说明记录的是消息时间。需确认是否存在任何流事件或 SDK 边界可补。
9. **OpenCode 主库 + WAL 一致性**：主库 211 条 vs 含 WAL 215 条。需确认长期采集应使用何种只读事务。
10. **`~/.aiusage/cache.db` 缺失**：索引回退路径当前无数据，需确认这是预期状态还是配置问题。

## 17. 复现方式

```powershell
# 上游源码：审计时克隆到项目外，完成后已删除。
# 工作副本保留在 .scratch/perf-research/<name>（无 .git，98.8 MB），可直接读 file:line。
# 需要完整历史时重新克隆：
# git clone <repo> <anywhere-outside-the-repo>
# git -C <anywhere-outside-the-repo> rev-parse HEAD   # 对照本文第 1 节的 SHA

# 本机复核（全部只读，输出仅在 .scratch）
node .scratch/perf-verify/verify-antigravity2.mjs     # 415 库、50,005 生成、交叉校验
node .scratch/perf-verify/verify-ag-retry.mjs          # 915 重试
node .scratch/perf-verify/verify-kimi2.mjs             # 305 step.end 全字段匹配
node .scratch/perf-verify/verify-dsh2.mjs              # 58,568 帧、step/start 分母
node .scratch/perf-verify/verify-zcode.mjs             # 48 尝试、38 首 Token
node .scratch/perf-verify/verify-codex2.mjs            # 628 回合、5,368 请求
node .scratch/perf-verify/verify-claude.mjs            # 1,132 片段、440 请求组
node .scratch/perf-verify/verify-codex-cc.mjs          # 兼核 CommandCode
```

所有脚本使用 `node:sqlite` 的 `readOnly: true`，不写任何源库；JSONL 一律只读打开。`node:sqlite` 需 Node ≥ 22.5，本项目要求 24.15+，满足。

`.scratch/perf-research/` 与 `.scratch/perf-verify/` 均在 `.gitignore` 第 75 行的 `/.scratch/` 之下，不入库。项目外的 `_perf-research` 已删除（回收 213.7 MB）；`.scratch/perf-research/` 的只读工作副本保留，供接手方核对引用，确认无需再核对后可自行删除。
