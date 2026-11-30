# Dashboard 官方 API 等效成本契约

自 2026-11-14 起生效；2026-11-29 补充版本化自动补价和公开投影规则。历史重放金额不属于本决策，保留在 `docs/research/2026-11-14-dashboard-billing-contract.md`。

1. **统一 USD 参考成本。** Dashboard 主要费用按模型提供方官方 API Token 费率估算，优先采用官方 USD 刊例。仅存在 CNY 刊例时，必须随费率版本保存原价、汇率来源、汇率日期和换算值。订阅、账户折扣、第三方实付与按次工具费用保持各自口径，不与 API 等效成本混算。
2. **按规范模型和事件时间选价。** 渠道与原始模型键用于识别来源；特殊前缀通过显式、可审计规则映射到规范计价键。每条明细保留原始来源、原始模型、规范模型和实际费率版本。展示身份可以归组，但不回写原始事件。
3. **历史原额只用于审计。** 保留来源 `recordedCost` 及未知币种状态；主要费用只汇总 USD 估算，不把未知币种金额当作美元。
4. **保留未定价原因。** 规范模型、有效费率、计量分项或时段不能确定时，保留用量和原因，费用留空。分别报告已估算、未估算和政策排除 Token；覆盖率为已估算 Token ÷（已估算 + 未估算），分母为零时显示空值。内部审核路由可计入总用量，但列入计价范围外。
5. **缓存、长上下文和时段必须有证据。** 缓存写入只计费一次；5 分钟默认值必须显式标记。长上下文按单次请求阈值和适用分项切价，日汇总缺少阈值证据时保留歧义。峰谷规则保存 UTC 偏移、日历和版本。
6. **费率发布可重建。** 已提交 V4、完整费率目录、映射、必要人工证据、规则版本和冻结 `asOf` 是唯一恢复输入。SQLite 明细、索引、checkpoint、发现缓存和聚合缓存均为可重建产物。
7. **规则变化走影子全量重建。** 在同一账本快照上比较旧新规则，核对事件身份、五类 Token、影响范围、金额和四窗口，再原子切换活跃发布清单。日常账本推进继续使用既有增量路径。
8. **自动补价默认保守。** 发现任务先查通用目录，再由厂商公开价表核验。只有官方 USD、精确型号、完整分项和有效 Owner 预授权同时满足时才可自动发布；既有价格变化、别名歧义和未知生效日期进入人工确认。
9. **Owner 决策版本化。** 人工映射、生效日期、缓存计量证据、审批和预授权均保存为版本化记录。写入需要 Owner、同源和当前敏感操作策略；发布进程在写入锁内复核父版本与授权。
10. **公开与 Owner 使用同一计价口径。** Guest/Pro SSR 和公共轮询先复用同一 Billing release 对账，再经公开字段白名单脱敏。公开发布代次必须参与缓存/ETag 失效；不得暴露原始 Billing 明细、项目、会话或 Owner 诊断。

## 当前入口

- 运行、备份和恢复：`docs/runbooks/zh/dashboard-reference-pricing.md`
- 费率与映射实现：`packages/dashboard/src/adapters/local/usage-rate-catalog.ts`、`packages/dashboard/src/sync/usage-billing-channel-mappings.json`
- 发布与公开投影：`packages/dashboard/src/sync/billing-release.ts`、`packages/dashboard/src/domain/public-summary.ts`
- 首次生产发布和公开一致性验收：`docs/finish-task/2026-11-29-dashboard-automatic-pricing-release.md`
