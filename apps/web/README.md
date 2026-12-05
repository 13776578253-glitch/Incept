# `apps/web`

`apps/web` 是 Incept 的 Next.js 16（App Router + React 19 + Tailwind CSS v4）Web 宿主应用，负责双语路由（`/[locale]/...`）、服务端权限校验、受控媒体与 API 路由，以及经 Mount System 装配各业务子包。

## 架构定位与边界

- **路由与导航边界**：前台主导航覆盖 `Docs`、`Notes`、`Roadmap`、`Dashboard`、`About`、`Settings`，内部写入与草稿确认面（`/api/internal/**`、`/[locale]/docs/import-preview/[draftId]`）全部在服务端执行 Owner 校验；详见 [Web 宿主契约 (`CONTRACT.md`)](CONTRACT.md)。
- **Mount System 与跨包装配**：`src/mount/` 统一管理全局浮层（音乐播放条等）与布局插槽；`@incept/ui`、`@incept/db`、`@incept/dashboard`、`@incept/music`、`@incept/roadmap` 一律通过 package `exports` 接入，禁止相对路径穿透 `packages/*`。
- **服务端与媒体边界**：`src/server/` 承接 Auth、Docs、Music、Roadmap、Operations、Sync RPC 等服务端装配；`/_docs-media/*` 与 `/_music-media/*` 通过 `next.config.ts` 重写至受控媒体 API 路由，对应本地默认镜像目录为仓库根目录 `.docs-media/`（`INCEPT_DOCS_MEDIA_DIR`）与 `.music-media/`（`INCEPT_MUSIC_MEDIA_DIR`）。
- **Next.js 16 开发注意事项**：改动 Web 代码前请同步阅读 [Next.js 16 指南 (`AGENTS.md`)](AGENTS.md)。

## 常用命令

从仓库根目录运行：

```powershell
pnpm dev                        # 构建 Dashboard Worker 并启动本地开发服务 (http://localhost:3000)
pnpm build                      # 生产构建（自动构建 Dashboard Worker + next build）
pnpm --filter web lint          # 运行 apps/web ESLint
pnpm --filter web typecheck     # 运行 apps/web 严格 TypeScript 校验
pnpm --filter web test          # 运行 apps/web Vitest 单元测试与组件测试
```

> 鉴权与 Sync 集成测试（PostgreSQL）需配置 `INCEPT_AUTH_TEST_DATABASE_URL` / `INCEPT_AGENT_TEST_DATABASE_URL`，未配置时对应集成测试文件会自动跳过。
