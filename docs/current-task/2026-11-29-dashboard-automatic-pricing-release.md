# Dashboard 自动参考计价、费率交互与 Kimi 厂商发布记录

2026-11-29，UTC+8。工作分支为 `feat/dashboard-automatic-pricing`，实现基点为 `46fc495`。

## 本轮范围

- 接续工作区中尚未提交的官方 API USD 自动补价实现，包括版本化规则、离线重建、Owner 候选确认、独立调度入口和备份恢复输入。
- 收敛诊断抽屉中的费率候选 UI：轻量顶部确认按钮、自定义 UTC 日历弹层、固定外层高度、手机防裁切、键盘焦点循环及分层 Escape 行为。
- 为 `k3.1-pro` 和 `kimi-k3.1-pro-highspeed` 增加 `kimi` 厂商分类及 `Kimi` 徽标。旧 K3 与 K3.1 的 canonical pricing identity 保持分离。
- 对历史快照中持久化的 `provider: other` 在模型表读取边界重新推导，不要求删除快照或等待新增用量。

## 本地验证

- `pnpm typecheck`：通过。
- `pnpm lint`：0 errors；仓库既有 8 个 warnings。
- `pnpm test`：通过。Dashboard 443 passed / 2 skipped；Web 221 passed / 55 skipped；Music 200 passed；Roadmap 77 passed；UI 12 passed；Sync Agent 116 passed；Sync Gateway 2 passed。
- `pnpm test:ops`：168 passed / 1 skipped，0 failed。
- 真实浏览器 E2E 使用 `http://127.0.0.1:3000/zh/dashboard` 和隔离本地测试账本：
  - 历史快照中的两条 K3.1 模型均显示 `Kimi`，不再显示 `Other`。
  - `GET /api/dashboard/billing/pricing` 返回 200 和 2 条候选。
  - 自定义日历可展开，原生 `input[type=date]` 数量为 0；抽屉高度在展开详情和日历前后均为 540px。
  - 360px 亮色与桌面暗色均检查通过，手机日历未被裁切。
  - 第一次 Escape 只关闭日历，第二次关闭抽屉并恢复触发按钮焦点。
  - 确认费率按预期进入 Owner 428 重验证；未在浏览器中批准真实费率。
- 截图保存在被 Git 忽略的 `output/playwright/pricing-takeover/`。

## 生产前置检查

目标主机由用户明确授权检查：`root@43.155.136.83`。发布前只读检查显示：

- `current -> /srv/incept/releases/20261128-46fc495`。
- App、Sync Gateway、PostgreSQL、Caddy 均 healthy，内部 ready 为 200。
- 根文件系统剩余约 18GB，存在离机备份回执。

## 发布边界与后续记录

实现提交后，从该提交的干净 `git archive` 构建 Linux/amd64 镜像，避免把未跟踪的 `.agents.zip`、日志或调研导出带入制品。服务器只加载镜像，不执行 install/build/dev。切换前生成一致备份，保留旧镜像、release 和私有 env；不写入自动发布预授权，不批准生产费率。最终镜像 ID、上传校验、服务切换和公网验收结果在完成后追加到本文档。

## 候选制品

- 实现提交：`126d53fdb927b960e6989866dd44b3ff356291d6`。
- `docker buildx build --platform linux/amd64 --load` 成功，Dockerfile 内的 typecheck、Lint、workspace tests、ops tests 和 Next production build 均通过。
- 镜像标签：`incept-v4-release:20261129-126d53f`。
- 镜像 ID：`sha256:f5023fa32648ce9354e3f07b4bab497bb9db2be07f5a7987ab8cc869ab4c7a5e`，平台为 `linux/amd64`，镜像内 Node 为 `v24.21.0`。
- 镜像归档：`incept-126d53f.tar`，467,294,208 bytes，SHA-256 `99ea6da1d399c8a858b503ef4061b2e61cae28c47680d4b915d6a68da5a06b15`。
- 部署归档：`release-126d53f.tar.gz`，108,523 bytes，SHA-256 `d507257342f41bfe046ced3c994ea5b8a6c9b20a2003e748fd1a4276cf6f5219`。
- 本次没有 Prisma migration。
- 生产 `INCEPT_BILLING_PRICING_ROOT` 按用户后续要求配置为 `/data/dashboard/pricing`，宿主机对应 `/srv/incept/shared/dashboard/pricing`。从现有已审核 r4520 规则 bootstrap；发现任务可以启用，但不写入自动发布预授权，不自动改变现有费率。

## 首版部署与 Owner 确认

- `20261129-126d53f` 已部署，App、Gateway、PostgreSQL、Caddy 均 healthy，内部 ready=200。发布前离机备份快照为 `a0f23df92dc296abbbc490e09b61a9a011f71fcd8d74a53b827f66c1de962fb9`。
- `INCEPT_BILLING_PRICING_ROOT=/data/dashboard/pricing` 已写入且唯一，Compose 配置检查通过。现有 `owner-r4520.json` 和 `catalog-r4520.db` bootstrap 产生 release `dc7855190cca698b8c623d86f8d9351b0581d1178911bd115e1f392838818dac`、generation 1。
- 同 revision 对账的事件身份差异为 0；67 条差异仅为 `cache_write_basis: null -> default-5m`，金额、状态、费率版本、原因及 canonical model 不变。后台 revision 后续正常推进。
- `incept-pricing.timer` 已安装启用，首次发现 `failureCount=0`。`policy.json` 不存在，不启用自动发布预授权。
- 用户通过实际 pricing 模块明确确认 `k3.1-pro -> kimi-k3.1-pro`，候选 ID 为 `9f68fce7a3b98a2b001c57ba721569f2f6c5f3cb8fc37b27d690afc0700734df`，生效起点为 `2026-10-25T00:00:00Z`，决定时间为 `2026-11-28T17:55:04.824Z`。
- 正式发布生成 release `69481d6580ecabcae4a64108df0ccc758a04ef317af82dbeebfa0e55211e8349`、generation 2：107,489 个成员中 227 条完成缺价填补，`otherChanges=0`、`identityChanges=0`。
- generation 1 和 generation 2 均通过本机一致备份及 manifest pricing 字段验证；generation 2 的备份时间为 `2026-11-28T18:00:44.224Z`。
- 后续提交 `15d334c9c562fb764a09cfa4cbc6abc238b46a55` 将 K3.1 的显示名和 canonical identity 收敛为 `kimi-k3.1-pro`，旧 `kimi-k3` 保持独立。完整 Dashboard 测试为 443 passed / 2 skipped，workspace typecheck 通过。

## 公开计价一致性修复

- 生产验收发现 generation 2 账本中的 `k3.1-pro` 已为 `estimated`，但 Guest 页面仍显示 `kimi-k3.1-pro 未定价`。根因是 Managed Billing 只参与 Owner 浏览器对账，Guest/Pro SSR 和公开 Usage API 仍读取旧快照，形成双口径。
- 服务端公开投影现在先复用同一 Billing release 对账，再经过现有 `publicDashboardSummary` allowlist 脱敏。SSR 与后续公共轮询共用该路径，不返回原始 Billing breakdown、Owner 项目路径、会话或诊断详情。
- 对账同步更新模型/来源费用与占比、日/月费用、总费用、费用峰值、 priced/unpriced Token 覆盖率、模型覆盖率及未定价清单，不再只修改模型行。计费读取失败时回退到脱敏旧快照，不使公开页面整体失败。
- `pricingGeneration` 纳入公开 ETag；相同快照在 release 切换后不会继续返回旧 304，SSR initial validator 与下一次公共 poll 保持一致。
- 新增 `public-billing.test.ts` 覆盖 Guest/Pro 脱敏、K3.1 已计价投影、总价/日/月/诊断一致性、故障降级、SSR/轮询同口径及 generation 缓存失效。
- 修复后完整验证：Dashboard 448 passed / 2 skipped；Web 221 passed / 55 skipped；Music 200 passed；Roadmap 77 passed；UI 12 passed；Sync Agent 116 passed；Sync Gateway 2 passed；ops 168 passed / 1 skipped。workspace typecheck 通过，ESLint 0 errors、8 个既有 warnings。

## 第三版制品

- 修复提交：`e93a50624a7e8a96e98f11d36c824f660f62348d`。
- 从该提交的干净 `git archive` 构建，未包含 `.agents.zip`、`debug.log` 或未跟踪调研导出。Dockerfile 内 typecheck、Lint、完整测试、ops 测试及 Next production build 均通过。
- 镜像标签：`incept-v4-release:20261129-e93a506`；镜像 ID：`sha256:5318f48177fdd9473851473bfe8fc4b423d98ceaf7e2609a53921c1bb2346f61`；平台 `linux/amd64`，Node `v24.21.0`。
- 镜像归档：`incept-e93a506.tar`，467,516,416 bytes，SHA-256 `79605e0b53d63038f8bc98c52b882d4cd65f102a6687759dba2bb1f8a316b763`。
- 部署归档：`release-e93a506.tar.gz`，108,523 bytes，SHA-256 `3c35ffdf0015880440c9420aa0afcb428f93daf00fbf49a97470a233fa274e39`。
- 本版没有 Prisma migration，不改变已激活 pricing release，不写入 `policy.json`。发布脚本要求当前版本仍为 `20261129-15d334c`，并在切换前运行生产备份、保留私有 env 备份和旧镜像。
- 用户明确允许生产发布后，六个制品完成校验、镜像加载、发布前备份和切换。`current -> /srv/incept/releases/20261129-e93a506`，App 镜像 ID 与上述制品一致；App、Gateway、PostgreSQL、Caddy 均 healthy，ready=200，25 个 migration 无待执行项。
- 首次验收脚本只在 `docker cp` 阶段因容器只读 rootfs 退出，服务切换已经完成；改用标准输入执行同一脚本后验收成功，没有修改容器只读配置或重复部署。
- generation 2 账本 `k3.1-pro -> kimi-k3.1-pro` 为 `estimated`，346 条、89,639,064 Tokens，SQLite quick_check=ok。公开 API 的 K3.1 费用为 `$21.3647632`、`missingPricing=false`；总价 `$1235.049918113` 与模型和日费用求和一致，`unpricedTokens=0`、未定价清单为空。Guest projects/sessions 均为 0，不暴露 Billing breakdown。
- 真实 Guest 浏览器显示总价 `$1,235.12`，K3.1 行显示 `Kimi`、`kimi-k3.1-pro`、`$21.44` 且没有未定价徽标；公共 HTTPS API 同 ETag 条件请求返回 304。pricing timer 为 active/waiting，最近 service Result=success，`policy.json` 仍不存在。
- 浏览器收尾检查发现内部排除的 `codex-auto-review` 仍有旧缺价徽标；后续 `6691f60` 统一 workbench 排除规则，费用保持 `—` 但不显示缺价警告。最终 Dashboard 449 passed / 2 skipped，完整 workspace、ops、typecheck 通过。

## 最终收尾制品

- 收尾提交：`6691f60f476e031a1cacd452e645b4739db26ef8`。
- 镜像标签：`incept-v4-release:20261129-6691f60`；镜像 ID：`sha256:081d79bc129a1fd63aa48c030ba0b1d7409f1c01b11d221f76bb335a5a74ff9c`；平台 `linux/amd64`。
- 镜像归档：467,524,608 bytes，SHA-256 `3509dec0d18eec94ac93b807757197077dda5f4548ade58b8caf5d27c5a68c47`；部署归档：108,523 bytes，SHA-256 `9c0339e3b52187bf6885cf98dcf313ee25e4c1242bec094e7db75374efbc2b8c`。
- 从该提交的干净 `git archive` 构建，Dockerfile 内完整验证和生产构建通过。发布前置版本固定为 `20261129-e93a506`，切换前再次执行生产备份，验收脚本通过标准输入运行以兼容只读 rootfs。
- 用户明确授权 `6691f60` 发布后，最终切换成功：`current -> /srv/incept/releases/20261129-6691f60`，App 镜像为 `sha256:081d79bc129a1fd63aa48c030ba0b1d7409f1c01b11d221f76bb335a5a74ff9c`。四容器 healthy、ready=200，无待执行 migration。
- 最终账本 generation 2 的 K3.1 为 `estimated`，426 条、104,154,996 Tokens，quick_check=ok。公开 API K3.1 费用 `$24.6061072`、`missingPricing=false`；总价 `$1238.291262113` 与模型和日费用求和一致，未定价 Token 和清单均为 0。Guest 仍无项目、会话或原始 Billing breakdown。
- 最终公共 HTTPS API 同 ETag 条件请求返回 304。真实 Guest 浏览器总价为 `$1,238.38`，K3.1 行显示 `$24.69` 且无未定价徽标；`codex-auto-review` 仅显示 `—`，不再显示缺价警告。验收截图为 `output/playwright/public-pricing-6691f60.png`。
- pricing timer 保持 active/waiting，最近 service Result=success，`policy.json` 不存在；本轮没有启用自动改价预授权。
