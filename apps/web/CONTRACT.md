# Web 宿主路由与导航边界 (`apps/web`)

## 宿主职责边界

`apps/web` 是 Next.js 16 App Router 宿主应用，负责国际化路由（`/[locale]/...`）、全局 Mount System 装配、服务端权限校验与业务页面组合：

- 业务子包（`@incept/music`、`@incept/roadmap`、`@incept/dashboard`、`@incept/ui`、`@incept/db`）只经 package `exports` 与宿主装配文件接入，禁止深层相对路径穿透。
- 根路径 `/:locale(en|zh)` 重定向至 `/:locale/docs`。
- `/workspace` 与 `/tools` 重定向至 `/atlas`；`/tools/playback` 重定向至 `/settings`。
- `/_docs-media/*` 与 `/_music-media/*` 经 `next.config.ts` 重写至受控媒体 API 路由。

## 前台导航与内部界面隔离

**硬规则：隐藏导航不是访问控制**——所有内部写入与管理面必须在服务端执行 Owner 校验（见 [账号与三层访问模型](../../docs/decisions/access-model.md)）。

### 前台主导航面
- `Docs`（`/:locale/docs`）与 `Notes`（`/:locale/notes`）：公开阅读主面，按 `guest` / `pro` / `private` 过滤。
- `Roadmap`（`/:locale/roadmap`）：跨项目路线图工作面，与图谱（Atlas）并列，不属于图谱子目录。
- `Dashboard`（`/:locale/dashboard`）：多源 AI 用量与参考计价展示面（Owner 额外可见远程刷新与管理控件）。
- `About`（`/:locale/about`）：站点说明（`/about/activity` 为 Owner 活动热力图）。
- `Settings`（`/:locale/settings`）：外观、语言、Pro 兑换及 Owner 门控分区（账号安全、同步设备、音乐管理、项目与导入）。

### 内部受控路由（禁止进入前台主导航）
- `/:locale/docs/import-preview/[draftId]` 与 `.../confirm`：仅通过 CLI 生成的草稿链接访问，Owner 门控。
- `/:locale/docs/archive`：按需直接访问，暂不挂主导航。
- `/api/internal/**`：全部为服务端受控写入或内部 RPC 接口（公网 Caddy 对 `/api/internal/sync*` 直接返回 `404`）。
- **已永久退役路由（禁止恢复）**：`/:locale/docs/style-lab`、`/:locale/docs/document-shells`、早期 mock Home 与独立 Operations mock 页。

### 占位页诚实规则
- 任何早于数据存储挂载的静态入口（如当前静态 `Atlas` 图谱子页），其卡片与页面必须明确标注尚未接入持久存储，不得宣称实时读取数据库或任务日志。
