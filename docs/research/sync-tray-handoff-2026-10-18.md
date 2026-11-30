> **归档说明（2026-11-29）**：原文恢复自 `feature/sync-tray`（`d17bae4`）的 `docs/research/sync-tray-handoff-2026-10-18.md`。
> 主线 `8a357e0` 仅选择性导入审查后的 native client（不含 legacy sync code）；后续 `158aa82`、`b16ef0b`、`1143a68`、`e40c349`、`4f03bf3` 已继续演进。
> 旧截图、路径、命令与状态只代表当时，不作为当前实现或验收结论。

---

# Incept Sync Tray 交接文档

日期：2026-10-18
交接对象：下一轮 UI / 体验优化的执行者
工作树：`D:\Desktop\code\code\Incept\.worktrees\sync-tray`
分支：`feature/sync-tray`（HEAD `8bcb59b`，工作区干净）

---

## 0. 一句话现状

`apps/sync-tray` 已经是一个可用的 Windows 托盘客户端：双击 `InceptSync.exe` 常驻托盘，
左/右键弹出状态卡片，可查看状态、立即同步、打开 Dashboard、暂停/恢复、看日志、进设置、退出；
退出与设置都是自绘卡片。已构建、已打包、已做 90 秒空闲基准。下一轮主要是视觉打磨、
DPI/主题、签名与更完整的交互，不需要重做架构。

---

## 1. 先读什么

按顺序：

1. `apps/sync-tray/README.md` —— 用户视角的安装、菜单、退出、构建说明。
2. `docs/research/sync-tray-desktop-acceptance.md` —— 本轮验收、接口增量、合并注意。
3. 本文第 3～6 节 —— 代码地图、构建命令、验证方式。
4. `apps/sync-tray/docs/*.png` —— 当前真实截图（连接态、暂停态、退出弹窗、设置页）。

关键代码入口：

| 文件 | 作用 |
| --- | --- |
| `apps/sync-tray/src/Program.cs` | 入口、单实例互斥量、`--selftest` / `--dialog` 测试钩子 |
| `apps/sync-tray/src/TrayContext.cs` | 托盘生命周期、NotifyIcon、状态轮询、菜单动作、命名管道 |
| `apps/sync-tray/src/LayeredCard.cs` | 分层窗口基类，抗锯齿圆角、命中测试、拖动、`UpdateLayeredWindow` |
| `apps/sync-tray/src/StatusPopup.cs` | 状态卡片布局与绘制、悬停、点击动作 |
| `apps/sync-tray/src/ExitDialog.cs` | 退出弹窗（仅退出托盘 / 停止 Agent 并退出 / 取消） |
| `apps/sync-tray/src/SettingsForm.cs` | 设置卡片（只读信息、自启复选框、打开状态目录） |
| `apps/sync-tray/src/AgentClient.cs` | 调 Node CLI、启动 supervisor、读 config、登录自启快捷方式 |
| `apps/sync-tray/src/StatusSnapshot.cs` | 解析 `status.json`，推导五种状态、相对时间 |
| `apps/sync-tray/src/IconFactory.cs` | 运行时绘制五种托盘图标 + 调色板 |
| `apps/sync-tray/src/Dpi.cs` | 用注册表 `AppliedDPI` 求缩放（WinForms 的 `DeviceDpi` 在 net48 下恒为 96） |
| `apps/sync-tray/src/Json.cs` | 无依赖 JSON 读写 |

Agent 侧增量：

| 文件 | 改动 |
| --- | --- |
| `apps/sync-agent/src/snapshot.ts` | 新增。原子写 `status.json`，最多 5 秒一次 |
| `apps/sync-agent/src/cli.ts` | 新增 `pause/resume`；`status` 增加 `paused`；暂停门控；退出写 `running:false` |
| `apps/sync-agent/windows/Common.ps1` | `Get-AgentCli` 支持打包布局 `../agent/agent.mjs` |

---

## 2. 仓库与分支状态

| 工作树 | 分支 | HEAD | 说明 |
| --- | --- | --- | --- |
| 主检出 | `codex/production-readiness` | `1a44da2` | 不含 sync-agent / sync-tray 源码 |
| `.worktrees/sync-agent-phase5` | `wip/phase5-snapshot-20261017` | `350d878` | Phase 5 快照，干净；**只读参考，不要改** |
| `.worktrees/sync-tray` | `feature/sync-tray` | `8bcb59b` | 本轮工作，干净 |

本分支提交：

```
8bcb59b docs(sync-tray): record idle benchmark sample
816e715 style(sync-tray): render cards and dialogs on layered windows
e64d6d5 feat(sync-tray): add native Windows tray client for the sync agent
350d878 wip: snapshot phase 5 worktree before clean release   ← 基线
```

约束（沿用上一轮任务书）：

- 不修改 Phase 5 的生产部署、Compose、Nginx、数据库与迁移。
- 不合并、不 cherry-pick 到 Phase 5 或 main；完成后停在 `feature/sync-tray`。
- 不注册系统登录任务；自启只能由用户在设置页显式勾选。
- `apps/sync-tray` 有意不加 `package.json`：它没有 Node 依赖，加了会牵动 pnpm 锁文件。
  构建用 `tools/build.ps1` 与 `tools/package.mjs` 直接调用。

---

## 3. 这段对话做了什么（决策简史）

1. **解释 ZIP 工具**：确认 `package-windows.mjs` 的白名单打包、失败即停、SHA256 交付指纹；
   当时 ZIP 45,281 字节 / `bd13c46…` 属于 Phase 5 的 Agent ZIP，不是托盘 ZIP。
2. **解释三个 app 的分工**：`web` 是业务与数据面，`sync-agent` 是 Windows 采集端点，
   `sync-gateway` 只做 WSS 控制面；分开是权限、故障域、内存预算与鉴权归属的需要；
   放在 `apps/` 下是 pnpm workspace 的可部署单元，共享 `packages/dashboard` 契约。
3. **托盘选型**：对比 PowerShell + WinForms、C# WinForms、Tauri 2、Electron、仅计划任务。
   结论是 C# WinForms；由于本机没有 .NET SDK，最终用 Windows 自带 `csc.exe` 编译
   `net48`（目标机零运行时安装，exe 约 50 KB），没有走 self-contained .NET 8。
4. **实现托盘**：单实例、命名管道唤出、状态文件、五种图标、退出语义、打包布局。
5. **样式重构**：从窗口 Region 圆角改为分层窗口抗锯齿渲染；去掉“退出”下方多余留白；
   退出弹窗与设置页重做为同款卡片；字号与间距整体上调。
6. **基准**：90 秒空闲采样，得到本文第 7 节的数字。

---

## 4. 架构与数据流

```
Windows 登录 / 用户双击
        │
        ▼
InceptSync.exe (net48, 无控制台)
  ├─ NotifyIcon 五态图标
  ├─ 命名互斥量 + 命名管道（第二次启动 → 发 "show" → 退出）
  ├─ 每秒读 status.json（不 spawn 子进程）
  └─ 动作：spawn 固定 CLI（status / sync-now / pause / resume / stop / supervise）
        │
        ▼
node agent.mjs supervise --state <dir>   ← 托盘在 Agent 未运行时拉起
        │
        ▼
daemon ── 每轮原子写 status.json ──► 托盘读取
   └── state.db（outbox / lineage / meta，托盘从不打开）
```

约定：

- 托盘**不**读 `state.db`、**不**读 Token、**不**解析上传数据。
- `status.json` 字段：`version, running, pid, at, intervalMs, paused, activity, outbox[],
  confirmedScopes, receiptCount, lastCollectedAt, lastReportAt, lastSuccessfulSyncAt,
  lastErrorCode, lastErrorAt, issues, heartbeat, remoteOnline, lastRemoteJob`。
- 离线判定：`running=false` 或 `now - at > 15s`。
- 暂停：`meta.paused=true`；跳过定时与远程 Job 周期；手动“立即同步”仍执行；重启后保持。

---

## 5. 代码地图与实现要点

### 5.1 分层窗口（本轮重点）

- `LayeredCard : Form`，`CreateParams` 加 `WS_EX_LAYERED | WS_EX_TOOLWINDOW`，`TopMost=true`。
- `Render()` 画到 `Format32bppPArgb` 位图 → `GetHbitmap` → `UpdateLayeredWindow(..., ULW_ALPHA)`。
- `WM_NCHITTEST`：圆角外返回 `HTTRANSPARENT`，标题区返回 `HTCAPTION`（可拖动），其余 `HTCLIENT`。
- 文本用 `TextRenderer` + `AntiAliasGridFit`（分层位图上不用 ClearType，避免彩边）。
- 悬停只重画一次；`OnLocationChanged` 也重画以保证 `UpdateLayeredWindow` 位置同步。
- 尺寸单位是“逻辑像素 × S”，`S = AppliedDPI / 96`；弹出卡片 360×430 逻辑像素，圆角 16。

### 5.2 状态卡片

- 布局常量在 `StatusPopup` 顶部（`WidthUnits/HeightUnits/Pad`）。
- 高度按最后一行 + 12px 内边距，避免旧版“退出”下方大片空白。
- 行高 38，信息行 28；悬停圆角 9。
- 状态颜色：已连接 `#34D399`、同步中 `#60A5FA`、暂停 `#FBBF24`、需要处理 `#F87171`、离线 `#94A3B8`。

### 5.3 退出与设置

- 退出弹窗 440×210：`仅退出托盘`（次级）/ `停止 Agent 并退出`（危险红）/ `取消`（主按钮）。
  `Esc` = 取消；`Choice` 字段返回给 `TrayContext.Quit()`。
- 设置 520×430：设备 ID、端点、状态目录、同步间隔只读；自启复选框写当前用户启动文件夹
  快捷方式；`打开状态目录`；`完成`。
- 两者都用 `ShowDialog()`；设置从托盘打开，退出弹窗从菜单打开。

### 5.4 单实例与唤出

- 互斥量：`Local\incept-sync-tray-<hash>-mutex`。
- 管道名：`incept-sync-tray-` + `SHA256(lower(stateDirectory))` 前 8 字节十六进制。
- 第二次启动：`Pipe.Notify` 写一行 `show` 后退出（退出码 0）。

### 5.5 测试钩子（保留，方便下一轮自动化）

| 参数 | 作用 |
| --- | --- |
| `--state <dir>` | 指定状态目录 |
| `--agent-dir <dir>` | 指定含 `agent.mjs` 的目录（默认 `<exe>\agent`） |
| `--show` | 启动后直接显示面板 |
| `--no-agent-start` | 不自动拉起 Agent |
| `--dialog exit|settings` | 启动后直接显示对应弹窗（截图用） |
| `--selftest <json>` | 无 UI 跑 status/pause/resume/sync-now 并写 JSON |
| `INCEPT_TRAY_DEBUG=1` | 弹面板时把 bounds / DPI / 屏幕信息追加到 `%TEMP%\incept-tray-debug.log` |

---

## 6. 构建、打包、运行、测试

### 6.1 环境事实（本机）

- Windows 11 26200，3840×2160 @150%，Node 24.21.0，pnpm 10.30.3。
- **没有 .NET SDK**；有 .NET Framework 4.8.1 与 `csc.exe` 4.0.30319。
- 因此 Tray 用 `csc` 编译 `net48`，exe 约 51 KB；不要引入需要 SDK 的构建步骤，除非先装 SDK。

### 6.2 命令

```powershell
# 托盘（输出 apps/sync-tray/dist/InceptSync.exe）
powershell -NoProfile -ExecutionPolicy Bypass -File apps/sync-tray/tools/build.ps1

# 打包（要求 apps/sync-agent/dist/agent.mjs 已存在）
node apps/sync-tray/tools/package.mjs
# → apps/sync-tray/dist/package/incept-sync-tray-win-x64.zip

# 基准
powershell -File apps/sync-tray/tools/benchmark.ps1 -StateDirectory <dir> -Seconds 90

# 托盘自检
apps/sync-tray/dist/InceptSync.exe --selftest out.json --state <dir> --agent-dir apps/sync-agent/dist
```

### 6.3 Agent 构建的坑

`apps/sync-tray` 工作树没有 `node_modules`。当前 `apps/sync-agent/dist` 是从本分支源码
用 Phase 5 工作树的 esbuild 打包出来的（见 `.scratch/build-agent.mjs`，未提交）。
下一轮如果要改 Agent：

```powershell
pnpm install                     # 或从 phase5 工作树借用 esbuild
node apps/sync-agent/tools/build.mjs
```

`dist/` 被 gitignore，不进提交。

### 6.4 测试

```powershell
node --test apps/sync-agent/tests/agent.test.mjs apps/sync-agent/tests/windows.test.mjs
```

需要 esbuild 解析 `test-fixtures`。本轮用 junction 把
`packages/dashboard/node_modules` 指向 Phase 5 工作树才跑起来；正式环境 `pnpm install` 后直接跑。
结果：**15/15 通过**。

C# 侧没有单元测试工程（无 SDK），验证靠 `--selftest`、脚本化 UI 点击与截图。

### 6.5 测试状态目录

`%TEMP%\incept-tray-test\state` 是合成状态：假端点 `http://127.0.0.1:9`、
合成 DPAPI Token、合成 HOME。**不要**指向真实状态目录做测试。

---

## 7. 已验证的基线与数字

| 项目 | 结果 |
| --- | --- |
| Agent 回归 | 15/15 通过 |
| 托盘 CLI 桥接 | `status/pause/resume/sync-now` 全部退出码 0 |
| 单实例 | 第二次启动退出码 0，进程数保持 1，并唤出面板 |
| 接管已运行 Agent | 未产生第二个 supervisor |
| Agent 未运行时启动 | 6 秒内 `running:true`，出现新 daemon pid |
| 点击“立即同步” | `lastCollectedAt` 更新为点击时刻 |
| 暂停 | `paused=true`，Agent 重启后仍保持 |
| 退出语义 | 取消保留；停止并退出后 `running:false` |
| 打包脚本 | `windows/Start.ps1`、`Stop.ps1` 在 `agent/` 布局下可用 |
| 控制台 | 托盘无控制台；node 进程 `MainWindowHandle=0` |

空闲基准（90s，3s 采样，16 逻辑核）：

| 进程 | 工作集均值/峰值 | 私有内存 | CPU 单核 | 线程/句柄 |
| --- | --- | --- | --- | --- |
| `InceptSync.exe` | 42.7 / 43.8 MB | 23.8 MB | 0.10% | 9.9 / 336 |
| Agent daemon | 63.1 / 63.7 MB | 27.8 MB | 0.31% | 9.2 / 194 |

原始数据：`apps/sync-tray/docs/benchmark-idle.json`。

---

## 8. 已知问题与下一轮优先级

### P0（建议先做）

1. **首次显示的前台/激活**：管道触发 `Show()` 时，第一次点击有时只激活窗口不触发条目
   （自动化里稳定复现；真实点托盘图标一般没事）。建议在 `ShowCard()` 里
   `SetForegroundWindow` + 必要时 `AllowSetForegroundWindow`，或改为在 `NotifyIcon.MouseClick`
   的处理链里同步显示，并加一条 UI 测试。
2. **逐显示器 DPI**：现在只按登录 `AppliedDPI` 缩放；跨 100%/150% 双屏移动后不会重算。
   建议处理 `WM_DPICHANGED`，用 `GetDpiForWindow` 重新计算并重建字体/位图。
3. **浅色主题回归**：`Palette` 有浅色分支，但只在深色下截图验证；需要浅色模式与
   主题切换（`WM_SETTINGCHANGE` / `AppsUseLightTheme`）的截图与对比度检查。
4. **长跑泄漏**：句柄 336、GDI 对象未单独统计。建议 8 小时 soak，记录 GDI/USER 句柄、
   私有内存、工作集；确认分层位图与字体都正确释放。

### P1（体验打磨）

5. **视觉细节**：参考 Docker Desktop 的分组标题、区块分隔与更克制的图标；可加 120ms
   淡入/位移动画、轻微阴影（画进位图，不要用系统阴影）。当前无动画。
6. **设置页**：备注文案换行不自然；无滚动；同步间隔只读。若要可编辑，需要给 Agent 的
   `config.json` 增加 `intervalMs`（兼容扩展）并做校验。
7. **错误与日志**：`最近错误` 目前只显示代码；可点击跳日志并高亮对应行。
8. **远程 Job 进度**：`status.json` 已带 `lastRemoteJob`，可在卡片显示“远程刷新中/完成”，
   不必新增协议。
9. **可访问性**：键盘导航（上下 + Enter）、Esc、屏幕阅读器名称、高对比度配色。
10. **通知**：进入“需要处理”已弹气球提示；可加“同步完成”的可选提示与开关。

### P2（产品化）

11. **签名与版本**：Authenticode 签名、exe 版本资源与图标（现在 exe 用默认图标，
    托盘图标是运行时画的）、ZIP 文件名带版本。
12. **安装器**：MSIX 或 Inno Setup，进“应用和功能”，避免 SmartScreen 首次提示。
13. **英文界面**：当前全中文；若要国际化，先抽字符串表。
14. **自启方式**：现在是启动文件夹快捷方式；如需计划任务，需与 Agent 的 `Install.ps1`
    命名空间区分，避免重复注册。

---

## 9. 陷阱与调试手册

- **DPI**：`Control.DeviceDpi` 在 net48 上返回 96；`GetDpiForWindow` 返回 144。
  统一用 `Dpi.Scale()`（注册表 `AppliedDPI`）。所有坐标/字号都要乘 `S`。
- **分层窗口**：不能用普通 `OnPaint`；必须在 `Render()` 里整张重画。圆角外的点击靠
  `WM_NCHITTEST` 返回 `HTTRANSPARENT`；拖动靠 `HTCAPTION`。忘记 `TopMost` 会让卡片被前台窗口盖住。
- **文本**：分层位图上用 `TextRenderingHint.AntiAliasGridFit`；ClearType 会产生彩边。
- **管道**：名称由“状态目录小写 + SHA256 前 8 字节”生成；目录变了管道就变。
- **状态文件**：`status.json` 由 daemon 写；托盘只读。`at` 超过 15 秒即判离线。
  手动测试时不要用真实状态目录。
- **构建锁**：托盘运行时 `csc` 无法覆盖 `InceptSync.exe`；先 `Stop-Process InceptSync`。
- **截图**：必须在 DPI 感知的 PowerShell 里 `CopyFromScreen`（`SetProcessDpiAwarenessContext(-4)`），
  否则坐标会被虚拟化，截不到面板。虚拟屏原点是 `(0,-404)`（本机）。
- **不要**在 `packages/dashboard` 下留 junction；本轮测试用的 junction 已删除，需要时再建。
- **不要**修改 Phase 5 工作树；它是只读参考。

---

## 10. 交付物

| 项目 | 位置 |
| --- | --- |
| 分发包 | `apps/sync-tray/dist/package/incept-sync-tray-win-x64.zip`（67,788 字节） |
| SHA256 | `6e9e98471471d43329ca9838478705405adddee53a01621946023363cf85e593` |
| EXE | 51,200 字节，`apps/sync-tray/dist/InceptSync.exe` |
| 截图 | `apps/sync-tray/docs/tray-connected.png`、`tray-paused.png`、`exit-dialog.png`、`tray-settings.png` |
| 验收 | `docs/research/sync-tray-desktop-acceptance.md` |
| 基准原始值 | `apps/sync-tray/docs/benchmark-idle.json` |

注意：`dist/` 与 `.scratch/` 被 gitignore；ZIP 与 exe 需要本地重新构建才会出现。

---

## 11. 下一轮 Definition of Done（建议）

1. 圆角、阴影、动画在 100%/125%/150%/200% 下截图无锯齿、无错位。
2. 浅色/深色主题都可读，切换即时生效。
3. 首次显示即可用键盘/鼠标操作，无“第一次点击只激活”的现象。
4. 8 小时 soak：私有内存增长 < 10%，GDI/USER 句柄不持续增长。
5. 新增/修改行为有对应的脚本化验证（至少 `--selftest` 或 UI 自动化）。
6. `git diff --check` 干净；Phase 5 工作树仍未修改；不合并到 main。

---

*上一轮对话与验收记录见 `docs/research/sync-tray-desktop-acceptance.md`；本文只覆盖交接所需的最小上下文。*
