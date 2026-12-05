# Incept Sync Tray

Windows 原生系统托盘客户端（.NET Framework 4.8，无需额外安装 .NET SDK/运行时），用于可视化查看和控制已绑定的 Incept Sync Agent。托盘只读取 `status.json` 并调用固定 Agent 命令，不重复实现采集、上传、鉴权或定时逻辑。

## 目标环境与快速启动

- Windows 10 1803+ / Windows 11 x64，且 `PATH` 中具备 Node.js `24.15–24.x`（需先完成 `windows\Bind.ps1` 绑定）。

```powershell
Expand-Archive .\incept-sync-tray-win-x64.zip -DestinationPath C:\Incept
cd "C:\Incept\Incept Sync"

# 首次使用绑定设备（Token 走隐藏输入）
.\windows\Bind.ps1 -Endpoint 'https://your-domain' -EnableRemote

# 启动托盘（若 Agent 未运行则自动以 supervisor 拉起；已运行则直接接管显示）
.\InceptSync.exe
```

## 托盘能力与交互

- **状态卡片**：锚定托盘图标左上方展开（支持实时状态、上次同步/间隔/待传批次、立即同步、暂停/恢复、打开 Dashboard、查看 `agent.log`）。图标四态：正常运行（绿）、上传中（黄 8 帧动画）、已暂停（黄）、未运行（灰），异常叠加红点角标。
- **设置面板**：只读展示设备 ID、端点、状态目录与服务端下发的 `allowedSources`（编辑来源跳转 Dashboard 账户设置，修改后需点击「重启 Agent」生效）；支持外观（跟随系统/浅色/深色）、语言（中文/English，保存在 `tray-settings.json`）及当前用户级登录自启（同时维护 Startup 快捷方式与 `HKCU\...\Run\InceptSync`，均带 `--no-show`，无需管理员权限，启动日志写入 `tray.log`）。
- **退出选项**：「仅退出托盘」（Agent 后台继续运行）或「停止 Agent 并退出」（保留 outbox 与凭据）。卸载前先取消登录自启再删除目录即可。

## 安全边界与已知限制

- 托盘不读取、不显示、不传递设备 Token；仅调用固定子命令（`status / sync-now / pause / resume / stop / supervise`），无任意 Shell 入口，不监听网络端口。
- 未做 Authenticode 签名，首次运行可能出现 SmartScreen 提示；不实时展示远程 Job 进度，仅显示 Agent 心跳与统计。

## 构建与测试

```powershell
node apps/sync/agent/tools/build.mjs           # 前置：构建 Agent 产物
powershell -File apps/sync/tray/tools/build.ps1
powershell -File apps/sync/tray/tools/test.ps1 # 运行原生回归测试
node apps/sync/tray/tools/package.mjs          # 生成 dist/package/*.zip
```
