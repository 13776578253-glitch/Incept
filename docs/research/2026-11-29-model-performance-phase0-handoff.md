# Incept 模型性能监测 · Phase 0 交接文档

**状态**：调查完成，等待实施。**日期**：2026-11-29，UTC+8。**基线**：`main` / `0d5cb8001923`。

**接收方**：执行代码改动的 Agent。本文自包含，不需要读对话记录。

**配套文档**（按顺序读）：

1. [`2026-11-29-model-performance-phase0.md`](./2026-11-29-model-performance-phase0.md) — 本机数据事实与整体设计
2. [`2026-11-29-model-performance-phase0-source-audit.md`](./2026-11-29-model-performance-phase0-source-audit.md) — 开源源码审计与本机交叉验证（**本次新增**）

---

## 一、做了什么

1. 克隆 10 个外部来源到项目目录之外（`D:\Desktop\code\code\_perf-research`），记录 SHA 与许可证。只读工作副本放到 `.scratch/perf-research/` 供并行审查代理读取。
2. 派发 5 路并行源码审计（Antigravity RPC / Antigravity SQLite+Protobuf / Codex OTel+JSONL / agent-speed 引擎与规范 / cc-otel / OpenCode+归属规则），全部逐文件逐行取证。
3. 用 Node 内置 `node:sqlite` 与 `node:zlib` 写 8 个只读复核脚本（`.scratch/perf-verify/`），把上游结论与本机真实日志逐项对照。
4. 交叉验证 Phase 0 报告的全部关键数字。

**没有做**（按约束）：未安装任何上游插件、未构建、未联网拉取、未修改任何 Harness 配置、未触碰生产、未写入任何源数据库。

## 二、还没有做什么

见 [source-audit 第 16 节](./2026-11-29-model-performance-phase0-source-audit.md#16-待验证问题清单) 的 10 项待验证问题。**这些问题不阻塞实施**，可以在实现过程中一并解决。

## 三、核心结论（实施必须以此为准）

### 3.1 可行性与边界

| 来源 | 能发布什么 | 样本量 | 关键约束 |
| --- | --- | ---: | --- |
| Antigravity | 来源首块延迟、流耗时 | 49,925 / 49,920 | `output/stream` **禁止**当 TPS（60.5% 超 1000） |
| Kimi Code | 首块延迟、**服务端解码 TPS** | 305 | 必须用 `llmServerDecodeMs` 作分母 |
| DeepSeek Harness | 端到端 TPS、首内容延迟 | 4,090 | 分母必须是 `step/start` |
| ZCode | 首块延迟、端到端 TPS | 38 / 41 | 小样本，需 `n≥10` 门槛 |
| Codex | **回合级** TTFT、回合耗时 | 618 / 628 | 必须显示「回合级」，禁止当请求级 |
| Claude Code | 请求组覆盖率 | 440 | **不产速率**，缺计时字段 |
| CommandCode | 仅覆盖率 | 12,045 | 无计时字段 |

### 3.2 四类已验证的正确做法

1. **`Σtokens / Σseconds`，不是「单请求 TPS 的均值」。** agent-speed 全程如此；agentic-coding-harness 的 `latency.ts:234-239` 也如此。
2. **缺失值输出 `—`，绝不输出 `0`。** agent-speed 用 `std::optional` 贯穿到 UI；agentic-coding-harness 有 `usage-availability.ts:3-8` 的 NEVER FABRICATE 规则。原因码需机器可读：`notRecorded` / `fewSamples` / `invalidInterval`。
3. **估算值必须与实测值分离并打标。** agent-speed 的 `estimatedShare`；agentic-coding-harness 的 `provenance: 'estimated'` 完全排除在指标之外。
4. **去重键必须稳定，跨源优先级必须显式。** agent-speed 用 65,536 条 FIFO 集合，首次写入者获胜，优先级 = 启动读取顺序（mtime 升序）。

### 3.3 四类必须避开的错误（均有可复现证据）

| 反模式 | 出处 | 后果 |
| --- | --- | --- |
| `avg_ttft = avg_dur * 0.28` 纯造数 | `agy-stats:2876` | 输出一个看起来像测量的假指标 |
| 无首块时静默回退到整个 latency 作分母，且无 basis 字段 | `opencode-throughput:285-290` | 两个语义不同的数混在同一字段 |
| `AVG(ttft_ms)` 把零值算进分母 | `cc-otel repository.go:1602-1621` | 延迟被系统性低估 |
| 以读写模式打开别人的 SQLite、无 `busy_timeout` | `agy-stats:1536` | 可能影响正在运行的客户端；WAL 占用时静默丢库 |

### 3.4 三处需要立刻记住的口径细节

1. **Antigravity 的 `steps` 时间字段在 protobuf 根部**（1/6/7/8），不在 `chat_model` 子消息里。误读会得到 0 个时间戳。
2. **ZCode 的 `status` 字面量是 `completed`，不是 `success`。** 写错会得到 0 样本。
3. **Codex 的 `task_started`/`task_complete`/`token_count` 不是顶层 type**，而是 `type:"event_msg"` 下的 `payload.type`。

## 四、实施任务（按顺序）

### T1 · Antigravity 时长解码（最小改动，先做这个）

**目标**：把 chat 字段 11/12 与 steps 字段 6/7 带出来。

**改动点**（全部是纯增量，不改现有形状）：

- `packages/dashboard/src/adapters/local/collectors/antigravity/protobuf.ts`
  - 新增 `duration(data: Field[]): number | undefined`，与现有 `timestamp()` 同构：
    `seconds = integer(data,1)`, `nanos = integer(data,2)`, 返回 `seconds * 1e6 + floor(nanos/1000)` 微秒（整数，避免浮点）。
- `packages/dashboard/src/adapters/local/collectors/antigravity/metadata.ts`
  - `NativeRow` 增加可选字段：`ttftMicros?: number`、`streamMicros?: number`、`viewableAtMs?: number`、`finishedGeneratingAtMs?: number`。
  - `generation()`：`ttftMicros = duration(message(chat, 11))`、`streamMicros = duration(message(chat, 12))`。
  - `step()`：补充 `viewableAtMs = timestamp(message(metadata, 6))`、`finishedGeneratingAtMs = timestamp(message(metadata, 7))`。**注意是 `metadata` 根部，不是 `info`。**

**不要改**：`usage()`、`events()`、`RawUsageEvent`、`events.ts` 的关联逻辑。

**验收**（必须用真实数据跑）：

- 本机 415 个库、50,005 条 `gen_metadata`。
- TTFT 正值应得 **49,925**（±50，因为仍在增长）。
- 流耗时正值应得 **49,920**（±50）。
- 抽 100 条交叉校验：`|ttftMicros/1000 − (viewableAtMs − createdAtMs)| < 2ms` 的比例应 > 99%。

**参考**：`.scratch/perf-verify/verify-antigravity2.mjs` 已实现同样的解码，可直接对照。

### T2 · 性能样本契约与存储

新建 `packages/dashboard/src/performance/`，形状见 [source-audit 第 14.2 节](./2026-11-29-model-performance-phase0-source-audit.md#142-样本对象)。

**必须包含的字段**：`tokens.outputIncludesReasoning`（必填）、`serviceTier`（独立字段，不合并进模型名）、`flags`（`mirror`/`retry_n`/`copied_history`/`subagent`）。

**存储**：独立 SQLite，独立 WAL，独立 `performanceRevision`。**不复用 V4 协议**，不改用量账本。

### T3 · 四个适配器

按 §3.1 的表格逐个实现。每个适配器的验收标准：

- 用本机真实日志重放，输出样本数与 §3.1 的「样本量」一致（允许因新增而略高）。
- 拒绝样本必须有原因码，且拒绝数 + 接受数 = 扫描总数。
- 每个适配器单独写一个 `*.test.ts`，用脱敏夹具覆盖：缺字段、零值、负值、逆序、镜像、重试、复制历史。

### T4 · 聚合与查询

- 分位数：**nearest-rank**，固定定义，写在 `metrics.ts` 里并导出。
- 窗口合并：只能用原始分布，**禁止平均日分位**。
- 门槛：`n≥10` 出中位数，`n≥30` 出 p90，否则只出 `n` 与原因。
- 输出：`—` 而非 `0`。

### T5 · 面板接线（最后做）

- 独立性能面板：新页面。
- 现有 Dashboard 模型用量表：按 `canonicalModelId` 左连接同窗口性能摘要。**没有性能样本时用量数据必须照常显示。**

## 五、验收标准

| 项 | 标准 |
| --- | --- |
| 类型检查 | `pnpm typecheck` 退出码 0 |
| Lint | `pnpm lint` 无新增错误 |
| 测试 | `pnpm test` 全绿；新增适配器测试覆盖率 ≥ 80% |
| Antigravity 重放 | TTFT 正值 49,925±50、流耗时 49,920±50；交叉校验 >99% 在 2 ms 内 |
| 小样本保护 | ZCode（38 样本）默认不显示 p90 |
| 缺失值 | 任何无样本的分组显示 `—`，不显示 `0` |
| 回归 | 现有 Dashboard 用量表在性能模块关闭时行为完全不变 |
| 隔离 | 性能解析失败不影响用量采集任务状态 |

## 六、绝对不要做的事

1. **不要复制 GPL-3.0 代码**（`antigravity-usage-monitor` 全仓）。字段号与协议是事实，可以独立重实现；代码、注释、函数分解都是受版权保护的表达。
2. **不要复制无许可证代码**（`agy-stats`、pszemraj gist）。无授权即默认版权保留。
3. **不要采用 `avg_ttft = avg_dur * 0.28` 或任何类似的推导常数。**
4. **不要把 Antigravity 的 `output/streaming_duration` 放进主 TPS 列。**
5. **不要把 Codex 回合耗时当请求分母。**
6. **不要跨源合并不同口径的速率**（含推理 vs 不含推理、含工具 vs 不含工具）。
7. **不要平均分位数。**
8. **不要用 `success` 匹配 ZCode 的 `status`。**
9. **不要在 `chat_model` 子消息里找 steps 的 1/6/7/8 字段。**
10. **不要修改 `RawUsageEvent` 的形状或 V4 协议。**
11. **不要把生成的 HTML/SVG 或一次性脚本写进 `docs/`**——只能在 `.scratch/`。
12. **不要执行 `git push`、部署或 Docker 操作。**

## 七、复现与自检命令

```powershell
# 环境
node --version      # 需 >= 22.5，项目要求 24.15+
pnpm --version      # 10.30.3

# 本机数据复核（全部只读）
node .scratch/perf-verify/verify-antigravity2.mjs
node .scratch/perf-verify/verify-kimi2.mjs
node .scratch/perf-verify/verify-dsh2.mjs
node .scratch/perf-verify/verify-zcode.mjs
node .scratch/perf-verify/verify-codex2.mjs
node .scratch/perf-verify/verify-claude.mjs

# 代码质量
pnpm typecheck
pnpm lint
pnpm test
git diff --check
```

## 八、关键文件索引

**要改的**：

- `packages/dashboard/src/adapters/local/collectors/antigravity/protobuf.ts` — 加 `duration()`
- `packages/dashboard/src/adapters/local/collectors/antigravity/metadata.ts` — 带出字段 11/12/6/7
- `packages/dashboard/src/performance/**` — 新建

**只读参考**：

- `packages/dashboard/src/adapters/local/collectors/antigravity/events.ts` — 现有关联逻辑
- `packages/dashboard/src/adapters/local/types.ts:25-59` — `RawUsageEvent` 形状
- `packages/dashboard/src/adapters/local/sqlite.ts` — 只读 SQLite 入口
- `apps/sync-agent/src/collect-worker.ts` — 采集入口

**审计证据**：

- `.scratch/perf-verify/*.mjs` — 8 个复核脚本
- `.scratch/perf-research/<repo>/` — 10 个只读源码副本

## 九、责任划分

| 范围 | 负责方 |
| --- | --- |
| T1–T4 代码实现与自测 | 接收方 Agent |
| 架构决策、口径争议 | 主 Agent / 用户拍板 |
| 生产部署与线上验收 | 用户本人 |
| 上游许可证合规审查 | 主 Agent |

## 十、遗留问题拆解

| 编号 | 问题 | 影响 | 建议处理 |
| --- | --- | --- | --- |
| Q1 | DSH v4/legacy 分组方向与报告相反 | 仅影响文档描述 | T3 时顺带确认 |
| Q2 | DSH `assistant/attempt`(608) 与 `llm/retry`(780) 关系不明 | 可能影响主分布是否含失败尝试 | T3 前必须确认 |
| Q3 | Kimi `llmServerDecodeMs` 是否含首块生成 | 影响 TPS 分子分母是否对齐 | T3 前确认，读安装包 `generate.ts` |
| Q4 | Antigravity 60.5% 越界成因 | 决定能否有第二个 TPS 候选 | 可延后，不影响主列 |
| Q5 | Antigravity 多 step 生成的 TTFT 归属 | 已确认与首个 step 吻合 | 可延后 |
| Q6 | Codex 334 个 `.jsonl.zst` 未纳入 | 覆盖率可能偏低 | 可延后，先发布明文 |
| Q7 | Codex OTel 本机无数据 | 原生遥测路径暂不可用 | 可延后 |
| Q8 | CommandCode 无计时字段 | 只能做覆盖率 | 保持现状 |
| Q9 | OpenCode WAL 一致性 | 211 vs 215 | 可延后 |
| Q10 | `~/.aiusage/cache.db` 缺失 | 索引回退不可用 | 可延后 |

**Q2 与 Q3 是唯一可能改变指标定义的项**，其余都不阻塞首版。
