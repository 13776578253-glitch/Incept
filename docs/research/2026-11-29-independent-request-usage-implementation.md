# 独立请求用量与会话隔离验收

本次实现沿用原有 V4 账本。独立请求使用单独的 scope 类型，通过真实来源及会话关联显示，普通 scope 的身份、顺序和计费成员位置继续沿用。完整证据通过现有 staging、outbox、事务提交和回执确认。服务端按设备开放写入，客户端另有启用时间，只接收启用时点之后的新请求。历史记录另走副本预演。

## 真实日志回放

| 范围 | 实测 | 当前处置 |
| --- | --- | --- |
| Codex 压缩 | 同一组 8 条，3,219,821 Token。确认逐请求用量已落盘，压缩前后累计值相同，后续普通增量与独立请求用量相符。 | 8 条的请求模型仍无可绑定证据，均报告 `REQUEST_MODEL_UNVERIFIED`。未来同一请求具备结构化模型证据后可进入独立 scope。 |
| CommandCode 原始并发样本 | 10 个关联的子运行，报告 181,374 Token。现存格式只持久化工具结果尾注。 | `SUBAGENT_USAGE_UNSTRUCTURED`。未用父会话模型给这批总量分配费用。 |
| CommandCode 本机历史扫描 | 发现 117 个可关联的子运行报告，文本合计 150,263,941 Token，含原始样本。这些数值是客户端汇报量。 | 未发现同时带原生请求 ID、实际模型和分项的子 Agent 持久化输出。 |
| Claude Code 与 Kimi Code | 分别复现一个坏会话和一个健康会话并行采集。 | 只隔离坏会话，健康会话仍生成上传候选。Owner 可查看脱敏会话标识与原因码。 |

CommandCode 提供公开的 mod 事件和持久化接口。本机安装包 1.93.5 的子 Agent 转发器仅向父事件流发送子工具进度，`subagent_stop` 仅汇报总数。父级 `model_request_end` 不能作为子请求证据。独立采集接收端已可验收，内置子 Agent 的发布端仍需要客户端支持，或由受支持的嵌入式 Harness 在子模型请求边界接入。 [CommandCode Mods 与事件定义](https://commandcode.ai/docs/mods)

## CommandCode 结构化记录的接入约定

接入方在对应的原始会话 JSONL 旁追加 `<session>.subagent-usage.jsonl`。第一行的 `format` 为 `commandcode-subagent-usage/1`，`sessionId` 为采集器使用的 `cc-<session>`。每个原生完成请求写一行 `type: request`，带 `launchId`、`runId`、`requestId`、实际 `model`、`timestampMs` 及互斥的五个 `tokens` 分项。请求身份需在重试重放与重复结果回收时保持稳定。抓取以追加记录为边界，文件与现有 V4 源证明共同校验。

全部请求持久化后写 `type: run-end`，包含 `launchId`、`runId`、`requestCount`。只有请求计数完整且可与文本汇报核对，才清掉该汇报的证据不足状态。程序通过既有本地采集读取该文件。外部生产者接入后需补做一次真实前台和后台子 Agent 的逐请求验证。

## 两个历史隔离会话的只读预演

对照生产脱敏快照 rev 4883 和本地 Wave 2 副本 rev 4491，全程只读。匹配先比较生产同会话的事件时间、模型与五桶，再在副本的当前记录和旧投影比对同源同时间及同模型向量。

| 会话哈希 | 可精确核对的生产用量 | 仍待核实的候选 |
| --- | ---: | ---: |
| `0005ba304723` | 261 条 / 44,089,456 Token | 792 条 / 148,226,576 Token |
| `297ad5a8d291` | 0 条 | 150 条 / 18,529,912 Token |

合计 942 条 / 166,756,488 Token 仍缺可提交的覆盖证明。这两个原始会话仍携带格式问题，尚无可批准的 rebase 候选；此次预演只产生对账结果。已匹配的 261 条保持原账，后续取得有效的原生记录边界或替代链证据，再为对应会话签出可复验的候选。

## 开启条件

服务端环境配置 `INCEPT_INDEPENDENT_USAGE_DEVICES` 以逗号分隔指定设备，默认留空。新版 Agent 绑定时加 `--independent-requests`，首次启用时间随设备配置持久化。先部署兼容读端，再用一台设备验证独立请求回执、诊断与影子计费差额。暂停写入时从服务端允许名单移除该设备，保留具备读取和维护能力的版本及已提交数据。

## 2026-11-30 补充：CommandCode 未分项子 Agent 读时叠加与 `~` 展示规范

针对 CommandCode 1.93.5 仅持久化 `<usage>total_tokens</usage>` 的现状，在不修改 V4 账本和托管计费表的前提下增加了只读叠加层：

- 采集器按 `tool_use.input.model` → 发起轮次父模型 → 同会话最近已知模型回溯归属，按 UTC+8 `(date, hour, model)` 聚合为 `reportedUsageBuckets`，复用 `device-integrity.json` 随完整性报告同步，并在本地与服务端读路径统一叠加（`applyReportedUsageOverlay`）。结构化 `.subagent-usage.jsonl` 覆盖后自动消账。
- 前端总用量、日历、趋势与 24 小时分布直接计入叠加量，Token 构成图在存在未分项时增加「未分项 / Unclassified」切片；受未分项影响的分项列（输入、输出、缓存读、缓存命中率、参考费用）统一使用轻量 `~` 前缀表示近似值（如 `~95.7%`、`~6.97B`、`~$1,302.52`），去掉参考费用卡片与成本柱状图多余的 `USD` 后缀，悬停展示具体未分项总量与次数；原本为 `—` 的缓存写与推理列保持 `—`。
- 诊断抽屉与 Sync Agent 采集分层（2026-11-30 同轮落地）：
  - **近期 30 天窗口**：Sync Agent 采集周期按最近 30 天窗口（`requestUsageGapAfterMs`）过滤 `REQUEST_MODEL_UNVERIFIED`、`REQUEST_COVERAGE_AMBIGUOUS` 与 `SUBAGENT_USAGE_UNSTRUCTURED` 诊断缺口，超过 30 天的陈旧历史缺口不再常驻展示；历史 CommandCode `reportedUsageBuckets` 不受 30 天截断影响，继续全量参与 `all` / `30d` 读时叠加；真正的 `REQUEST_EVIDENCE_CONFLICT` 始终保留告警。
  - **告警与已知日志说明分层**：顶栏诊断指示灯与抽屉「采集告警」仅统计真正的采集异常（`collectionIssues`、提交前隔离会话、`collectorSessionIssues` 与 `REQUEST_EVIDENCE_CONFLICT`），上述三类上游日志格式限制缺口移入灰色折叠区「已知日志说明 / 未结构化记录（近 30 天）」，平时顶栏保持绿灯「全部正常」，点开抽屉仍可展开查看明细。
  - **CommandCode 说明文案**：已读时叠加的 `SUBAGENT_USAGE_UNSTRUCTURED` 在诊断抽屉中标注为「已按近似量叠加展示（未入计费账本）」，不再以告警形式呈现。
