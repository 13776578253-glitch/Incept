# Dashboard 官方 API USD 自动补价实施设计（历史设计与验收）

> 2026-11-29 从 `plans/` 移入研究区。实现和生产结果见 `../finish-task/2026-11-29-dashboard-automatic-pricing-release.md`；稳定规则见 `../decisions/zh/dashboard-api-equivalent-billing.md`；当前操作见 `../runbooks/zh/dashboard-reference-pricing.md`。下文是设计时点与本地验收证据，不作为后续实时状态。

2026-11-28，UTC+8。源码审计基线为 `main` 的 `46fc495`。按评审意见收敛为可离线重建的计费投影。

## 目标与范围

Dashboard 继续按官方标准 API USD 费率估算。以已提交的 V4 用量为输入，依次完成缺价发现、精确匹配、来源核验、费率发布和历史费用回填。原始模型、用量、事件身份和 V4 revision 由同一份账本快照提供。新费率体现的是 API 等效参考费用。订阅费用、第三方账单、多币种和汇率换算属于后续业务。

**计费数据库、明细索引、汇总、checkpoint 和发现缓存都是可重建产物。** 固定 V4 快照、已发布的费率目录、模型映射及必要计价证据，再用发布清单固定规则版本和 `asOf`，空目录中可离线生成相同的费用结果。运行中的 V4 可用任一所选已发布规则在当前快照上重算。保留旧规则和证据即可回退费率。

**规则变更默认全量重建影子投影。** 补价前后只有适用范围内的计价结果变化。日常 V4 同步继续复用现有增量刷新。费率变更路径保持单一路径，先量化生产开销，局部复用只有在实测收益明确时才纳入后续优化。

## 一、源码审计

| 环节 | 已确认的实现 | 本次衔接 |
| --- | --- | --- |
| 模型识别 | `resolveModelIdentity` 服务于展示聚合，包含厂商推断、前缀处理和推理强度别名。典型差异是展示将 DeepSeek 归到 `deepseek-v4.1-flash`，计价通过映射走 `deepseek-flash`。现有 `kimi-k3-1` 和 WorkBuddy 路由仍有指向旧 K3 的规则。 | 共享有明确证据的身份规则。计价使用独立的已审费率键，模型归组和推理强度不写回原始事件。 |
| 计价映射 | `estimateLedgerUsage` 按 `(source, 原始模型名)` 精确取 channel mapping，动作是映射、排除或静默缺缓存写入。随后用规范键或原名取费率。库内有 62 条默认规则。 | 保留已有规则的优先级和语义。统一解析结果供完整重算、Managed Billing 和价格发现共用。 |
| 费率读取 | 默认目录含 28 个模型、36 条版本。SQLite 以模型和生效时间判重和检查重叠，支持关闭前一版本、缓存写入 TTL、长上下文价和时段表。旧本地 `loadLocalPricingMap` 是另一条读取链路，会合并本机覆盖和导入费率。 | 自动费率只进官方 API USD 的 Managed Billing 发布链路。现有本机读取、采集和 Agent 的上传基准继续读取其各自配置。 |
| 计费分项 | `estimateUsage` 使用十进制定点计算，缺单价的非零分项保留未定价。类型支持 `cacheWriteTtl` 与日粒度时间，现有 `TransferEvent` 无这两项。缺 TTL 时当前估算器使用 5 分钟，已有测试固定了该历史策略。 | 已审核目录按历史约定重放。新增费率用经核验的单次 TTL、分档写入量或明确的默认 TTL 证据，差价档位未知时标明原因。 |
| 完整重算与审批 | `publish-usage-rates`、`build-usage-billing`、`review-usage-billing-read`、`publish-usage-billing-read` 已能产出费率版本、逐成员明细、四窗口和审核摘要。再读取旧审核批次时会对当前 sidecar 的目录 digest 做一致性校验。 | 复用费率校验、逐条估算和四窗口审批。把恢复所需的费率、映射、人工例外从旧 sidecar 导出为版本文件，sidecar 可从这些输入重建。 |
| Managed Billing | checkpoint 绑定 V4 文件身份、单调 revision 和包含 catalog、mappings、identity 等的 approval hash。常规刷新通过 scope generation 和 `sync_changes` 追账，跳过未变的 observation。空 checkpoint 的现行初始化要求 V4 与旧审批 revision 和 ledger 精确相同，并从审批 sidecar 读取 run 与身份表。 | 把「批准规则」与「一次计算的 V4 水位」分开。新建 checkpoint 从当前 V4 和已发布规则独立计算，每次读写仍校验规则版本和投影水位。日常增量读取缺失或不兼容的缓存时退回重建。 |
| Dashboard 读取 | Owner 路由读本地发布件和 checkpoint，以当前 V4 revision 判断追赶状态。前端缓存以刷新周期和账本水位为主，同 revision 发布新费率时缺独立的缓存失效维度。诊断清单已有缺价区。 | 从同一发布指针读整套文件，增加独立的计费发布版本作为前端失效水位。Owner 使用原抽屉管理候选和预授权。定价发现采用独立后台任务。 |

源码索引见 [模型身份](../../packages/dashboard/src/domain/model-registry.ts)、[计价选择](../../packages/dashboard/src/sync/billing-usage-estimate.ts)、[费率版本](../../packages/dashboard/src/adapters/local/usage-rate-catalog.ts)、[完整重算](../../packages/dashboard/src/sync/usage-billing-maintenance.ts)、[发布校验](../../packages/dashboard/src/sync/usage-billing-publication.ts)、[Managed Billing](../../packages/dashboard/src/sync/managed-billing.ts) 和 [运行时读取](../../packages/dashboard/src/adapters/runtime/billing-publication.ts)。

### 已验证基线

- Dashboard 的模型身份、计费、费率策略和诊断抽屉测试通过，4 个文件共 24 项。Web 的 Owner 计费读取路由通过，4 项。
- 在本机的 104,704 成员、1,150 scopes、revision 4487 演练副本上，用当前 `updateManagedBilling` 和原配套的审批映射重建 checkpoint。单次初始化 15.591 秒，峰值 RSS 约 105.5 MiB，生成的 checkpoint 约 126.3 MiB。同输入无变更刷新 0.271 秒，峰值 RSS 约 80.8 MiB，重算 0 条。计价目录 sidecar 约 308.1 MiB。
- 省略该演练发布件的配套映射时，当前代码在新 state 上实际返回 `MANAGED_BILLING_RULES_CHANGED`。补回该审批 run 记录的映射后，完整四窗口验证通过。上述时间是 Windows 单次基线，增量补价和 Linux 资源开销在实施验收中另外测量。
- 追加冷重建核查。把同一发布件的 31 条费率版本和原映射导出为 JSON，从空目录、revision 4487 的 V4 副本及原 `asOf` 口径开始，用现有身份回填和完整估算代码重建。**104,704 条计费明细摘要和四窗口与旧结果完全一致**，目录摘要一致，本机耗时 21.047 秒。该副本的身份锚点全部由账本生成，人工裁决重放另列验收。用同一旧审批在 revision 4488 且没有旧 checkpoint 的环境调用现行 Managed Billing，实测仍报 `MANAGED_BILLING_BOOTSTRAP_REQUIRED`。

## 二、统一计价模型解析

解析输入包含来源、原始模型 ID、已有可信厂商提示及事件时间。输出包含解析状态、官方模型 ID、计价键、推理强度、价格档位、规则 ID、规则版本和证据。价格档位若因原始键缺少信息而存在多种解释，返回待确认。

匹配顺序按下列规则固化。

1. 已审核的排除与静默策略优先。人工覆盖限定来源、原始键、可选证据条件与生效区间，后续可用新版本撤销。旧版 `channel mappings` 的显式映射作为兼容规则导入。
2. 精确匹配官方模型 ID 或已验证的供应商命名空间。优先匹配完整 ID，保留 `-highspeed`、批量和其他影响价格的变种。首期自动发布只接受标准实时参考价及官方明确定价的 Highspeed。
3. 厂商规则按官方型号族声明允许去掉的推理强度。以 Claude 或 Kimi 的已知强度标记为例，`high` 在明确的型号族规则下可作推理元数据。Kimi 的 `-highspeed` 始终保留独立费率键。未知前缀、内部 Worker 名、`latest` 等浮动别名进入人工确认。展示层的推断结果可提供候选线索，计价采用可追溯的精确规则。
4. 解析器区分「模型已识别但无费率」「有多个可用型号」「事件发生时无有效费率」「缺计量分项」和「策略排除」。记录原始键作为对账维度。价格发布只关心参考费率对应的型号和档位，允许同一官方模型跨采集来源使用统一 USD 参考价。

首次迁移采用兼容模式。当前每个已定价、未定价和排除成员的解析结果与旧版逐条比较，差异必须有显式变更项。此前的 WorkBuddy K3 映射继续按原证据处理，用一条精确的来源级新规则绑定 `claudeCode:k3.1-pro`，并记录为何选择标准款。解析器规则自身纳入新发布件摘要。

### 缓存写入与长上下文

- 补充的计量证据随费率版本保存，按 observation 及事件计数指纹绑定。5 分钟和 1 小时分项可分别估算，已知两档计数之和须等于账本的缓存写入总量。TTL 未知时按已确认的 5 分钟参考价估算，标记 `default-5m` 并在诊断中显示受影响记录数。费率分项本身缺失时继续报告缺价。计量证据和规则版本纳入候选摘要。
- 保留 `estimateUsage` 的定点计算、DeepSeek 现有生效区间、UTC 峰谷和节假日规则。长上下文以单事件的官方阈值和适用全量分项为准。逐事件输入跨阈值时正确切价，按天汇总且无法验证请求阈值的记录保留歧义。

## 三、自动发现、证据和预授权

1. 独立周期任务读取现有计费明细的缺价分组，按来源和原始模型键汇总首末发生时间、条数和 Tokens。计费投影缺失时优先离线重建。排除项和缺逐请求计量证据走本机诊断。
2. 先加载缓存的 Models.dev 目录查找模型和候选价，再由厂商白名单适配器拉取公开价表。首期覆盖 Moonshot 国际 USD 标准实时价及 Highspeed。通用目录负责发现，官方数据负责验证模型 ID、币种、单位、分项以及适用档位。两源字段不一致则进入审阅。
3. 记录来源 URL、厂商和渠道标识、抓取时间、原文与规范化内容摘要、匹配规则和证据、USD/百万 Tokens 分项、含时区的生效区间及其依据。抓取时间、模型发布日期与费率生效时间各自保存。缺少可核验的历史生效依据时，历史回填需要 Owner 指定区间和理由。
4. 上游请求在独立任务执行，使用固定域名、超时、响应大小上限、条件请求、限流和退避。抓取记录可重复追加；同内容同证据语义的候选复用同一 ID，`fetchedAt` 变化不产生新费率版本。网络失败保留最近成功的来源缓存和现行发布件。采集、同步、Dashboard GET 均使用本地数据。
5. Owner 保存版本化预授权文件，声明可信来源、允许的模型档位、自动补价范围和有效期。第一版自动发布限于将缺价成员变为有价，需要官方 USD、精确型号和完整分项。已有费率变化、渠道别名歧义和生效日期待定进入人工确认。工作进程记录实际执行者和 Owner 策略版本，发布前在同一写入锁下复核授权仍然有效。

持久化继续用版本目录与小型文件。首次实现只保留一个独立计价周期任务，进程持锁完成一次运行。Owner 的确认和策略修改落盘为规则或证据，候选页面的状态由当前缺价、证据和发布件推导。任务中断后丢弃未完成的输出，下一轮从输入重新算。

| 可恢复资料 | 保存位置 | 重建需要的内容 |
| --- | --- | --- |
| V4 已提交用量 | 现有 V4 账本及其一致备份 | 提供原始记录、可见成员、五类 Token、时间和账本事件 ID。 |
| 官方费率、模型映射和执行口径 | 独立于计费数据库的已发布版本目录 | 完整费率区间、映射、排除规则及算法版本。每版引用对应应用制品或算法实现，支持精确历史重放。 |
| 必要计价及身份例外证据 | 随规则版本备份的证据文件 | 保存确认过的缓存 TTL、人工映射或生效日期裁决，以及实际影响计费或报表身份的已审核例外。证据以稳定账本标识和内容指纹绑定。已有的人工身份裁决从 `usage_conflict_resolutions` 和经人工改写的锚点审计导出；V4 可确定推导的锚点、冲突和历史索引重建时生成。 |
| 发布身份和 Owner 决策 | 已发布清单与版本化策略文件 | 保存父发布、规则摘要、可重放的 revision、`asOf`、审批与证据摘要。重建金额时用到冻结的规则和时点；策略用于后续自动发布决策。 |

上游目录缓存、未确认候选、临时输出、过程日志和数据库中间表可从原始输入再生成。发布后的证据保留在版本文件中，任务进度采用最近一次运行日志和现有发布结果呈现。

外部参考见 [Models.dev API](https://github.com/anomalyco/models.dev#api)、[Moonshot 目录原始条目](https://raw.githubusercontent.com/anomalyco/models.dev/dev/providers/moonshotai/models/kimi-k3.1-pro.toml)、[Kimi 官方 USD 价表](https://www.kimi.ai/resources/kimi-k3-1-pro-pricing?trk=public_post_comment-text) 和 [缓存计量说明](https://platform.kimi.ai/docs/guide/context-caching)。

## 四、影子重建、发布与恢复

### 迁移流程

1. **导出旧版可恢复输入。** 从现用 sidecar 导出完整费率区间、匹配规则和人工裁决。冻结公式版本并核对原目录、映射和关键证据摘要。旧 sidecar 继续服务和留档，首次迁移在空目录用导出的文件重建。
2. **冻结并重建。** 对 V4 建立只读一致快照，记录 revision、逻辑 ledger digest、`asOf`。用新规则从零生成候选计费 SQLite。重建函数可用于首次发布、费率变更、回退及缓存丢失。输入包括 V4、完整规则版本和必要证据，执行中只读取本地文件。
3. **证明差额。** 在同一快照和 `asOf` 下比较旧、新规则。沿用现有的原始事件指纹、定点计算、四窗口及日/模型/来源聚合。保留影响条数、进出缺价范围、费用差和摘要。费率补价只改变匹配模型和有效区间内的计价字段。相同规则与证据的任务复跑复用现有发布结果。
4. **切换。** 持久化并校验候选制品，再原子替换唯一活跃发布清单。独立单写入任务串行完成发布和回退。Owner 接口记录决定，进程锁内校验父发布和策略有效性。运行中的 V4 若已推进，使用现有本地同步增量功能更新该版本的派生 state，界面显示实际计费水位。账本被替换、发生回退或已处理数据超出已授权范围时重新读取快照验证。
5. **恢复与回退。** 计费数据库、WAL 和 checkpoint 都缺失时，从当前活跃规则版本与 V4 重建。费率回退选择上一已发布的规则，在当前 V4 上生成新投影，再用同一个活跃清单切换。上一计费结果作为可选历史证据保留，回退结果可在没有它的环境生成。原活跃版本的完整文件在新版本通过校验前继续服务。

### 发布件和跨版本兼容

- 不可变规则清单记录版本、父版本、规则和证据摘要、Owner 决策，以及验证时的 V4 revision、逻辑 digest 和 `asOf`。活跃清单与规则和证据一起备份。派生数据库保存到独立缓存目录，按清单引用查找。初次启动兼容旧 env 指定的 v2 发布件。
- 精确重现历史报表使用对应 V4 快照、规则版本与固定 `asOf`。用当前 V4 搭配旧规则重算得到当前账本的旧口径费用，用于费率回退。
- 投影记录本次计算使用的规则摘要和账本水位。V4 文件身份继续用于检测换库和缓存失效，历史快照可搬迁并通过逻辑 digest 验证。常规刷新沿用 `billing_scopes` 与 `billing_checkpoint`，新规则发布和灾难恢复共用全量路径。
- 当前 Managed Billing 要求 V4 无活跃 legacy 批次。首期沿用此运行边界。有活跃 legacy 的历史环境继续通过现有受审完整重算，并在验收中覆盖其输入读取。

## 五、Owner 入口与文件清单

诊断抽屉显示当前发布件、缺价候选、匹配结果、官方证据和价格分项。Owner 在界面确认缺价别名和历史生效时间，写入操作通过同源检查和敏感操作验证。发现重试、自动策略、其他价格变动预览与回退走维护 CLI。计价 API 返回发布 ID 与 generation，Owner 浏览器从本地 API 定期读取，切换后拒绝迟到的旧 generation，同时保留已就绪的图表直到新费用可用。

| 区域 | 预计修改 | 新增及复用 |
| --- | --- | --- |
| 身份和计价 | `packages/dashboard/src/domain/model-registry.ts`、`domain/usage-billing.ts`、`sync/billing-usage-estimate.ts`、`sync/usage-billing-channel-mappings.ts` | 新增 `sync/billing-model-resolver.ts`，复用精确映射、官方证据和定点引擎。 |
| 来源与版本文件 | `packages/dashboard/src/adapters/local/usage-rate-catalog.ts`、`sync/maintenance.ts` | 新增缺价扫描、Models.dev/Moonshot 适配器和按摘要去重的证据文件。默认参考目录继续作为 bootstrap 输入。 |
| 重建、发布、回退 | `packages/dashboard/src/sync/managed-billing.ts`、`sync/managed-billing-breakdown.ts`、`sync/usage-billing-publication.ts`、`sync/usage-billing-maintenance.ts`、`adapters/runtime/billing-publication.ts`、`domain/usage-billing-read.ts` | 复用 V4 读事务、定点估算、日/模型统计、维护 CLI、四窗口审核和现有发布验证。新增一个离线重建入口和规则清单解析，两者供恢复、补价发布与回退共用。 |
| Owner 界面和接口 | `packages/dashboard/src/react/sections/workbench/diagnostics-drawer.tsx`、`react/hooks/use-billing-preview.ts`、`messages/zh.json`、`messages/en.json` | 新增 `apps/web/src/app/api/dashboard/billing/pricing/route.ts` 和按需加载的候选详情。沿用 `requireSyncOwner`、`withSensitiveOwnerAction`、同源检查和审计。读接口查询本地派生结果与证据，写接口保存决策。 |
| 构建、调度与验证 | `packages/dashboard/tools/build-sync-maintenance.mjs`、`deployment/compose.production.yml` | 沿用维护 CLI bundle，新增独立的计价任务部署入口与 systemd timer。价格任务与现有本地 billing refresh 分开限流；复用磁盘和内存压力检查。补测试并记录受影响数据集与每步开销。 |

实施前重读 [Web 工作区说明](../../apps/web/AGENTS.md) 和已安装 Next.js 对应的 Route Handler 文档。旧 `TransferEvent`、同步合约、采集器原始记录与 V4 读写入口保持当前协议。

## 六、验收矩阵

| 场景 | 输入与验收条件 |
| --- | --- |
| Kimi 全链路 | 从已入账的 `claudeCode:k3.1-pro`（26,185 Tokens）发现候选。人工确认一个窄范围的标准款别名规则，再对固定的公开价冻结样本开启 Owner 预授权，验证候选获取、审核、发布、历史回填、Owner 读取与回退。精确官方 ID 的夹具同时覆盖无需别名确认的自动匹配。Moonshot Standard 版单条应得 $0.023058，Highspeed 夹具应得 $0.042788。检查两个官方 ID 独立，旧 K3 按原证据匹配。官方生效起点缺证据时，先覆盖待审状态，再覆盖已审批的历史区间。 |
| 推理强度与变种 | Kimi `low/high/max` 和现有 Claude/Gemini 已证实的强度别名按规则归并，模型原名仍保留。Highspeed、未知前缀、内部 Worker、Batch 标记各自按规则处理。 |
| 缓存写入、峰谷和长上下文 | 核对 Kimi 5m、1h、混合档及带标记的 5m 默认估算，缓存写入 Token 只收费一次。DeepSeek 核对切价边界、峰谷、周末和节假日。长上下文覆盖阈值前一位、恰好、后一位和日粒度歧义。 |
| 空目录离线重建 | 在隔离环境中只提供 V4、一套已发布费率与映射、必要证据和冻结的 `asOf`。屏蔽外网，旧计费数据库、WAL、索引、checkpoint、任务与下载缓存均不提供。按成员、费用分项、费率版本和四窗口对账。额外覆盖含历史 TTL、人工绑定及冲突裁决的夹具。 |
| 同快照完整性和日常增量 | 比较旧、新规则在同一快照的重建结果。V4 revision、逻辑 digest、原始事件身份、原始模型、事件计数、五类 Tokens 逐成员相同。影响范围以外的金额、状态和费率版本一致。固定规则下追加或回滚 V4 后，现有常规增量结果等于当前快照的全量重建。 |
| 幂等与来源变更 | 同内容运行两次只得到一个费率版本，不重复发布；相同输入从零重建的结果摘要一致。价格网页排版、ETag 或抓取时间变化不产生新费率。缺字段、错误币种、单位错配、歧义和来源冲突保留候选待审。 |
| 故障与重启 | 模拟超时、429、5xx、解析失败、磁盘与内存压力、候选写入失败、切换前后崩溃。已有结果持续可读，重启从完整输入重建未完成的影子投影。 |
| 并发、旧版本与回退 | 重算期间提交、修订及回滚 V4 generation，候选从已验证水位追赶；并发发布时由单写入锁和父版本校验防止覆盖；撤销策略后候选转人工确认；从空缓存选择旧规则，在最新 V4 上恢复旧口径。 |
| Owner 权限和交互 | 测试未登录、Pro、过期 Owner、跨源及恶意价格 URL 请求的拒绝行为。普通 Owner 查阅候选，具敏感操作凭证的 Owner 完成确认或策略管理。同一 V4 revision 切换费率时刷新费用，旧费用保留至新响应可用。验证移动端、键盘、读屏反馈和中英标签。 |
| 资源对比 | 在 Linux 镜像、V4 副本和固定 `asOf` 下测全量影子发布与空目录恢复。记录总耗时、影响成员数、峰值 RSS 和产物开销。费率版本的发布、回退与恢复统一走全量路径。 |

## 实施顺序和生产门槛

1. 导出可恢复规则和证据，完成统一解析器、空目录离线重建和旧口径逐条验证。
2. 接入独立发现任务和 Owner 候选预览，以 Kimi 完成首次确认与自动匹配验证。
3. 实现版本化审批、单写入发布、回退与故障恢复。在生产副本完成 Kimi 自动补价和完整验收矩阵。
4. Linux 完整构建、生产尺寸影子重算和空目录恢复通过后，先部署兼容旧发布件的运行时，再启用首个预授权并切换计价规则。保留旧规则、证据及同期对账结果。

## 七、运行与恢复

- 生产通过 `INCEPT_BILLING_PRICING_ROOT=/data/dashboard/pricing` 启用版本目录。准备旧 `--publication`、`--catalog-sidecar` 和原 V4，以 `pricing-bootstrap` 建立首版。同步计费读取在首版存在前沿用原发布件。
- 部署入口是 `deployment/incept-pricing.timer` 和对应 service。启动后 5 分钟运行，任务结束后每 15 分钟再次触发，附加最多 30 秒抖动。任务与备份共用互斥锁。发现失败按 15、30、60、120 分钟退避。成功响应缓存 6 小时，过期后带 ETag 请求。每轮每个适配器最多处理 32 个缺价模型分组，重复官方费率合并成一次全量影子发布。
- `pricing-policy` 支持设置或撤销 Owner 预授权。确认别名写入受审决定，`pricing-run` 读取当前规则、缺价分组与确认决定后尝试补价。自动发布以同一 V4 快照的逐成员差异为准。只有新增可见缺价覆盖、且其余成员的金额、排除状态和费率版本均一致时才切换。其他费率变更先用 `pricing-publish --preview` 获取比较摘要，再经 Owner 携带 `--review-digest` 发布。回退使用 `pricing-rollback --release=<id>`。
- 生产备份把活跃清单、完整版本、证据、审批决定、策略和哈希校验的算法 bundle 纳入归档。恢复验证发布 ID、generation 及对应算法文件。计费 SQLite、checkpoint、上游缓存和影子临时文件在恢复时重新生成。
- 常规刷新使用该发布归档的算法制品，Worker 写入该 generation 的独立 SQLite。跨构建发布用旧制品重算旧价，回退用所选旧版本的制品生成新投影。
- 离线恢复时从归档的 `active.json` 读发布 ID，从 `releases/<id>.json` 读 `algorithm` 和 `asOf`。在隔离 V4 副本执行 `node <pricing-root>/algorithms/<algorithm>.mjs pricing-rebuild --root=<pricing-root> --source=<V4 路径> --as-of=<asOf>`，对比逐成员金额和各窗口。历史重放使用相应原 V4 快照，恢复当前服务时可使用当前 V4 及当前统计时点。新的 generation 在重建完成后一次切换。

## 八、本地验收记录

- 实际获取 Models.dev 目录和 Kimi 官方页面，通过适配器核对 Standard、Highspeed 两套 USD 分项。合成账本中的 26,185 Tokens 别名样本经人工确认后为 $0.023058，Highspeed 样本为 $0.042788。自动发布测试覆盖型号精确匹配、推理强度归并、失败退避、重复执行、发布中断及并发提交。
- 禁网 Linux 容器以 384 MiB 内存限额，从 V4 revision 4487 的 104,704 条计费成员恢复旧口径。用测试费率影子补价 481 条，其他成员和事件身份差异为零。从归档提取规则、审批与算法制品后，在空计费目录恢复，逐成员和日汇总双向对账一致，四窗口一致。回退用前一制品重算并恢复旧口径。归档约 218 KiB，每个持久化派生 SQLite 约 87.3 MiB。
- Owner 候选沿用既有诊断抽屉的行布局、主题色和圆角，费率明细使用 Dashboard 等宽数值，重新验证复用导入流程的现有表单。用本地候选和模拟验证响应，在暗色桌面和 360px 亮色移动端核对展开、日期输入、验证和已确认状态。

| 操作 | 耗时 | 进程峰值 RSS | 演练输出目录峰值增量 |
| --- | ---: | ---: | ---: |
| 首次重建旧口径 | 8.85 秒 | 170.9 MiB | 365.7 MiB |
| 双全量影子比较与发布 | 13.19 秒 | 135.1 MiB | 446.5 MiB |
| 空目录离线恢复 | 8.04 秒 | 114.5 MiB | 380.5 MiB |
| 回退到旧规则与算法 | 15.02 秒 | 125.0 MiB | 458.5 MiB |
