> **归档说明（2026-11-29）**：原文恢复自 `feature/sync-tray`（`d17bae4`）的 `docs/research/sync-tray-desktop-acceptance.md`。
> 主线 `8a357e0` 仅选择性导入审查后的 native client（不含 legacy sync code）；后续 `158aa82`、`b16ef0b`、`1143a68`、`e40c349`、`4f03bf3` 已继续演进。
> 旧截图、路径、命令与状态只代表当时，不作为当前实现或验收结论。

---

# Incept Sync Tray 桌面集成验收

日期：2026-10-17。工作树：`.worktrees/sync-tray`，分支 `feature/sync-tray`，基线
`350d878`（`wip/phase5-snapshot-20261017`）。Phase 5 工作树、Compose、Nginx、
数据库与迁移均未修改。

## 1. 交付物

| 项目 | 结果 |
| --- | --- |
| 源码 | `apps/sync-tray/`（C# / .NET Framework 4.8 / WinForms） |
| 可执行文件 | `InceptSync.exe`，51,200 字节 |
| 分发 ZIP | `apps/sync-tray/dist/package/incept-sync-tray-win-x64.zip`，67,788 字节 |
| SHA256 | `6e9e98471471d43329ca9838478705405adddee53a01621946023363cf85e593` |
| 包内结构 | `InceptSync.exe`、`agent/agent.mjs`、`agent/collect-worker.mjs`、`windows/*.ps1`、`README.md` |

目标机只需要 Node.js 24.15–24.x，不需要安装 .NET 运行时、不需要 npm。

## 2. 设计

托盘是薄壳：只执行固定 CLI 命令并读取 `status.json`，不实现采集、上传、鉴权或
定时。业务仍由原有 supervisor 与 daemon 负责。

- 单实例：命名互斥量 + 命名管道。第二次启动把 `show` 发给已运行实例后退出。
- 状态：`status.json` 由 daemon 每轮原子写入；托盘每秒读一次文件，不 spawn 子进程。
- 图标：运行时绘制五种状态（已连接、正在同步、已暂停、需要处理、未运行）。
- 渲染：菜单、退出弹窗、设置页都用 `WS_EX_LAYERED` + `UpdateLayeredWindow` 画 32bpp 位图，圆角是抗锯齿的，不再用窗口 Region 裁剪。
- 菜单：自绘卡片，支持浅色/深色主题与 150% 缩放，按 `AppliedDPI` 缩放。
- 弹窗：退出与设置使用同一套卡片样式，含悬停态、危险按钮、自定义复选框。
- 退出：弹窗区分“仅退出托盘”和“停止 Agent 并退出”，避免误杀上传进程。
- 高度：卡片高度按最后一行加 12px 内边距计算，不再在“退出”下方留大片空白。

启动规则：托盘启动时若 Agent 未运行则调用 `supervise`；已运行则直接接管；
用户手动停止后，轮询不会重新拉起。

## 3. Agent 兼容扩展（仅本分支，全部为增量）

| 变更 | 说明 |
| --- | --- |
| `apps/sync-agent/src/snapshot.ts` | 新增。原子写 `status.json`，最多每 5 秒一次，只含计数、时间戳、错误码，无凭据与回执 |
| `apps/sync-agent/src/cli.ts` | 新增 `pause` / `resume`；`status` 增加 `paused`；tick 在暂停时跳过自动与远程周期；退出时写 `running:false` |
| `apps/sync-agent/windows/Common.ps1` | `Get-AgentCli` 在 `../dist/agent.mjs` 不存在时回退到 `../agent/agent.mjs`，供托盘包目录复用现有脚本 |
| `status.json` 字段 | `version,running,pid,at,intervalMs,paused,activity,outbox,confirmedScopes,receiptCount,lastCollectedAt,lastReportAt,lastSuccessfulSyncAt,lastErrorCode,lastErrorAt,issues,heartbeat,remoteOnline` |

`state.db` 结构未变，暂停标记写入既有 `meta` 表。HTTPS 与 WSS 契约未改。

## 4. 验证结果

环境：Windows 11 26200，Node 24.21.0，.NET Framework 4.8.1，3840×2160 @150%。

| 项目 | 结果 |
| --- | --- |
| Agent 回归测试 | 15/15 通过（`node --test apps/sync-agent/tests/agent.test.mjs apps/sync-agent/tests/windows.test.mjs`） |
| 托盘 CLI 桥接（`--selftest`） | `status/pause/resume` 退出码 0，`pausedAfterPause=true`、`pausedAfterResume=false` |
| 单实例 | 第二次启动退出码 0，进程数保持 1，并通过命名管道唤出面板 |
| 接管已运行 Agent | Agent 先运行、托盘后启动，未产生第二个 supervisor |
| Agent 未运行时启动 | 托盘点亮后 6 秒内 `status.json` 变为 `running:true`，出现新的 daemon pid |
| 立即同步（点击菜单） | `lastCollectedAt` 从旧值更新为点击时刻 |
| 暂停（点击菜单） | `status.json` 的 `paused` 变为 `true`，重启 Agent 后仍保持 |
| 退出弹窗 | 取消后托盘继续运行；选择“停止 Agent 并退出”后托盘退出且 `running:false` |
| 打包目录脚本 | `windows/Start.ps1` 在 `agent/` 布局下启动成功，`Stop.ps1` 正常停止 |
| 控制台窗口 | 托盘进程无控制台；所有 node 进程 `MainWindowHandle=0` |
| 圆角与边框 | 分层窗口渲染，150% 下四角无锯齿；截图目视核对 |
| 悬停与点击 | 悬停高亮“设置”行；点击“立即同步”更新 `lastCollectedAt` |
| 卡片高度 | “退出 Incept Sync”下方只留 12px 内边距，无大片留白 |
| 设置弹窗 | 新卡片样式，含设备 ID、端点、状态目录、自启复选框 |
| 退出弹窗 | 新卡片样式，危险按钮与主按钮区分，`Esc` 取消 |

截图：`apps/sync-tray/docs/tray-connected.png`、`tray-paused.png`、`exit-dialog.png`、`tray-settings.png`。

## 5. 资源占用（空闲基准）

方法：`apps/sync-tray/tools/benchmark.ps1`，16 逻辑核，90 秒，每 3 秒采样一次。原始结果见 `apps/sync-tray/docs/benchmark-idle.json`。

| 进程 | 工作集均值 / 峰值 | 私有内存 | CPU（单核百分比） | 线程 / 句柄 |
| --- | --- | --- | --- | --- |
| `InceptSync.exe` | 42.7 MB / 43.8 MB | 23.8 MB | 0.10% | 9.9 / 336 |
| Agent daemon | 63.1 MB / 63.7 MB | 27.8 MB | 0.31% | 9.2 / 194 |

托盘按全部 16 核折算约 0.01%，Agent 约 0.02%。工作集包含 .NET Framework 与 GDI+ 的共享页，私有内存更能代表实际占用。

## 6. 分发方式

```
Incept Sync/
├── InceptSync.exe
├── agent/
│   ├── agent.mjs
│   └── collect-worker.mjs
├── windows/
│   └── Bind / Common / Install / Invoke-Agent / Start / Stop / Uninstall
└── README.md
```

托盘直接双击运行。登录自启由设置页的复选框触发，写入当前用户启动文件夹的快捷方式；
本轮没有自动注册任何登录项，也未改动既有 Agent 计划任务。

## 7. 与 Phase 5 合并时注意

1. 新增目录 `apps/sync-tray/`，与现有 workspace 无依赖关系；不加入 pnpm workspace
   也不需要更新锁文件。
2. Agent 的改动均为增量：新文件 `snapshot.ts`、`cli.ts` 的命令与字段、
   `Common.ps1` 的路径回退。旧版托盘不需要这些字段，新版托盘缺少字段时按离线处理。
3. `status.json` 与 `pause` 只是本地状态，不参与服务端契约，回滚时删除托盘即可；
   `paused` 标记可在 CLI 用 `resume` 清除。
4. 自启边界：Agent 的 `Install.ps1` 注册计划任务，托盘只用启动文件夹快捷方式，
   两者不会重复注册同一任务。
5. 若后续引入 Authenticode 签名，签名对象是 `InceptSync.exe` 与脚本；ZIP 哈希会变化。

## 8. 未完成与风险

- 未做代码签名，首次运行可能触发 SmartScreen。
- 设置页只读展示端点与设备 ID；更换设备仍走 `Bind.ps1`。
- 未展示远程 Job 的实时进度，只显示心跳与统计。
- 混合 DPI 多显示器只按登录 DPI 缩放，未做逐显示器重排。
- 构建依赖 Windows 自带的 `csc.exe`；若以后引入 .NET SDK，可改用
  `net8.0-windows` 自包含发布，源码不需要改写。
