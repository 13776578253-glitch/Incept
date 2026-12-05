# Incept Windows Sync Agent

Windows 当前登录用户的便携 Node.js 应用。默认每 300 秒扫描一次，复用 `@incept/dashboard` 采集器，经 HTTPS 上传 v2 manifest 与分页数据，可选经 WSS 接收远程 `sync_now` 指令与采集模型性能样本。

## 构建与打包

需 Windows、Node.js `>=24.15.0 <25`、pnpm `10.30.3`（目标机运行发布包仅需 Node 24，无需 `npm install`）：

```powershell
node apps/sync/agent/tools/build.mjs            # 生成 dist/agent.mjs 与 dist/collect-worker.mjs
node apps/sync/agent/tools/package-windows.mjs  # 打包纯净发布 ZIP 并打印 SHA256
```

## 绑定与运行

在仓库根目录执行（使用解压 ZIP 时去掉 `apps/sync/agent/` 前缀）。绑定需先在 Settings → Token 同步设备登记设备并勾选来源，Token 经隐藏 stdin 写入 CurrentUser DPAPI，绝不写入 URL、参数、日志或 `config.json`：

```powershell
# 绑定（按需附加 -EnableRemote / -EnablePerformance / -HomeDirectory / -Since）
& .\apps\sync\agent\windows\Bind.ps1 -Endpoint 'https://your-domain' -EnableRemote

# 单次运行与状态查看（副机可传 --since 按会话最后活跃时间过滤，跳过切点之前已结束的历史会话；跨越切点的活跃会话会完整上传以保持序列与 RangeProof 完整性）
node apps/sync/agent/dist/agent.mjs run-once
node apps/sync/agent/dist/agent.mjs run-once --since 2026-12-01
node apps/sync/agent/dist/agent.mjs status

# 常驻运行与手动触发
& .\apps\sync\agent\windows\Start.ps1
node apps/sync/agent/dist/agent.mjs sync-now
& .\apps\sync\agent\windows\Stop.ps1
```

- 默认状态目录为 `%LOCALAPPDATA%\Incept\sync-agent`（可用 `-StateDirectory` / `--state` 指定仓库外目录，拒绝 Git 仓库与符号链接，Windows DACL 仅授权当前用户）。
- 凭据轮换对相同 endpoint/device/HOME/state 重跑 `Bind.ps1`；切换设备或 HOME 必须换新 state。
- 登录自启默认不安装，需显式确认：`Install.ps1 -ConfirmInstall` / `Uninstall.ps1 -ConfirmUninstall`（卸载保留 outbox 与凭据）。
- 性能采集开关（需先停 Agent）：`performance-enable` / `performance-disable`；独立使用 `performance-outbox.db`，服务端由 `INCEPT_PERFORMANCE_DEVICES` 授权。

## 持久性、审阅与托盘契约

- `state.db`（WAL + FULL 同步）保存不可变 outbox、分页记录（每页 ≤ 500 条 / 512 KiB）、`scope_anchor`（合并原 lineage/heads/tokens）与自增 `seq` committed receipt；仅经云端 GET 二次核验 committed receipt 后才推进锚点并清理 outbox。Agent 仅上传纯用量事实，不在本机加载定价目录。
- **旧版升级与回滚**：从旧版升级至 C1 表结构前必须先运行 `Stop.ps1` 停止旧 daemon 与托盘；`status` 保持纯只读不触发迁移，`run-once`/`Start.ps1` 持有实例锁后自动校验独占连接、`VACUUM INTO state.db.pre-c1-<timestamp>.bak` 备份、全表 SHA-256 内容比对并原子切换（需回滚时停 Agent 并用 `.bak` 还原）。
- 网络/5xx/429/401 均保留原批次与 outbox，绝不静默丢弃。历史删减、父版冲突、歧义修订或 v1 重叠进入 `review` 并阻止后继推进；需人工走 `export-review` → 服务端维护认领 → `resume-reviewed --confirm-reviewed` 恢复（完整运维流程见 [Sync 与参考计价运维](../../../docs/runbooks/sync-operations.md)，会话完整性规则见 [Dashboard 契约](../../../packages/dashboard/CONTRACT.md)）。
- 退出码：`0` 成功或重复启动，`1` 命令/配置失败，`2` 单轮结束仍有待传或审阅批次。
- 独立 Windows 托盘仅读取有界原子投影 `status.json` 并调用固定命令（`pause` / `resume` 持久化跳过定时与远程采集，显式 `sync-now` 仍可用），绝不读取账本或凭据。

## 测试

```powershell
node apps/sync/agent/tools/build.mjs
node --test apps/sync/agent/tests/*.test.mjs
node node_modules/typescript/bin/tsc --noEmit -p apps/sync/agent/tsconfig.json
```
