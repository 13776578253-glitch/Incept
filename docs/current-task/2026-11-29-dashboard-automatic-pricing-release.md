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

实现提交后，从该提交的干净 `git archive` 构建 Linux/amd64 镜像，避免把未跟踪的 `.agents.zip`、日志或调研导出带入制品。服务器只加载镜像，不执行 install/build/dev。切换前生成一致备份，保留旧镜像、release 和私有 env；不启用新的自动计价 timer，不批准生产费率。最终镜像 ID、上传校验、服务切换和公网验收结果在完成后追加到本文档。
