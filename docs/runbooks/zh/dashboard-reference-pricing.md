# Dashboard 官方参考计价运行与恢复

本手册对应 2026-11-29 落地的版本化 Managed Billing。计价规则见 `docs/decisions/zh/dashboard-api-equivalent-billing.md`，首次生产验收见 `docs/finish-task/2026-11-29-dashboard-automatic-pricing-release.md`。

## 运行边界

- 官方 API USD 费用是参考估算，不是订阅实付或渠道账单。
- V4、已发布规则、映射和必要人工证据是恢复输入；计费 SQLite、checkpoint、缓存和临时影子目录可以重建。
- 自动发现不等于自动发布。没有版本化 Owner 预授权时，候选只进入人工确认。
- 费率读取、发现、同步和 Dashboard GET 使用本地持久数据；上游网页失败时继续提供最近一次成功发布。

## 生产配置与调度

设置 `INCEPT_BILLING_PRICING_ROOT=/data/dashboard/pricing`，宿主机对应目录由部署配置持久化。首次从旧审核件迁移时，同时准备原 `--publication`、`--catalog-sidecar` 和 V4 一致副本，用维护 bundle 的 `pricing-bootstrap` 建立首版；不得从不可信网页直接生成生产规则。

安装 `deployment/incept-pricing.service` 和 `incept-pricing.timer`。计时器启动后运行一次，成功后按部署配置周期触发；任务与备份共用互斥锁。每轮检查 service 结果、failureCount、活跃 release 和 generation，不能只看 timer 为 active。

## 候选、审批和发布

1. `pricing-run` 读取当前规则、缺价分组和人工决定，获取并核验候选。相同证据语义复用同一候选，抓取时间变化不产生新费率。
2. `pricing-policy` 设置或撤销 Owner 预授权。策略声明可信来源、型号范围、允许动作和有效期；撤销后相关候选回到人工确认。
3. 只有新增可见缺价覆盖，且其他成员金额、排除状态和费率版本不变，才允许已授权自动补价。没有 `policy.json` 时不存在自动发布预授权。
4. 其他费率变化先执行 `pricing-publish --preview`，核对同快照逐成员差异，再由 Owner 携带对应 `--review-digest` 发布。
5. 回退执行 `pricing-rollback --release=<id>`。回退是在当前 V4 上用所选旧规则生成新投影，不是覆盖或删除历史账本。

Owner 确认接口沿用同源和敏感操作校验。界面保留当前可用费用直到新 generation 就绪，并拒绝迟到的旧响应。

## 备份

备份必须包含：

- `active.json` 和完整 `releases/` 清单
- 费率、映射、人工证据、审批决定和策略
- 每个发布引用的算法 bundle 及哈希
- 对应 V4 一致备份和必要快照标识

上游缓存、计费 SQLite、checkpoint 和影子临时文件不作为唯一恢复副本。

## 空目录恢复

1. 在隔离环境准备归档中的规则、证据、算法和 V4 副本，屏蔽外网。
2. 从 `active.json` 取得发布 ID，再从 `releases/<id>.json` 取得算法和 `asOf`。
3. 执行：

```text
node <pricing-root>/algorithms/<algorithm>.mjs pricing-rebuild --root=<pricing-root> --source=<V4 副本绝对路径> --as-of=<asOf>
```

4. 对比逐成员金额、费率版本、事件身份、日汇总和四窗口，再一次性切换新 generation。
5. 历史报表重放使用对应历史 V4；恢复当前服务可使用当前 V4 和当前统计时点。不要用其他版本的算法代替清单固定算法。

恢复验收还应覆盖旧 Agent/新服务器兼容、重复运行幂等、回退到旧规则，以及公开 SSR/轮询在同一 generation 下的一致性。
