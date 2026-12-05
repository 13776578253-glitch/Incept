<div align="center">

<img src="apps/web/src/app/icon.svg" alt="Incept" width="56" height="56" />

# Incept

**个人知识发布、工程规划与多源 AI 用量观测系统**

基于 pnpm Monorepo 构建的私有化内容与个人工程中枢：支持中英双语、三层访问控制、离线 Markdown-like 发布流水线、跨项目路线图、六边形架构背景音乐，以及从 Windows 桌面直达云端的 AI Token 同步体系

[核心模块](#核心模块) · [系统架构](#系统架构) · [本地开发](#本地开发) · [常用命令](#常用命令) · [生产部署与运维](#生产部署与运维) · [文档索引](#文档索引)

<p>
  <img alt="Next.js 16.4" src="https://img.shields.io/badge/Next.js-16.4-000000?style=flat-square&logo=next.js&logoColor=white" />
  <img alt="React 19.2" src="https://img.shields.io/badge/React-19.2-20232A?style=flat-square&logo=react&logoColor=61DAFB" />
  <img alt="TypeScript 5.9" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white" />
  <img alt="Tailwind CSS v4" src="https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" />
  <img alt="Prisma & PostgreSQL 16" src="https://img.shields.io/badge/PostgreSQL_16-Prisma_6-2D3748?style=flat-square&logo=prisma&logoColor=white" />
  <img alt="Node.js 24.15+" src="https://img.shields.io/badge/Node.js-24.15+-339933?style=flat-square&logo=node.js&logoColor=white" />
  <img alt="pnpm 10.30.3" src="https://img.shields.io/badge/pnpm-10.30.3-F69220?style=flat-square&logo=pnpm&logoColor=white" />
</p>

</div>

---

## 核心模块

### Docs & Notes 知识发布引擎
- **内容与代码仓库解耦**：正文与媒体文件存放于独立的外部目录（`DOCS_CONTENT_ROOT`），使用自定义 `.docs.md` Markdown-like 语法编写，不污染代码库。
- **两阶段受控发布**：CLI 导入器先完成语法校验、媒体哈希去重与草稿（Draft）生成；必须由 Owner 在受保护的预览页（`/docs/import-preview/[draftId]`）人工核验后，才以单事务写入 PostgreSQL。
- **多形态阅读体验**：原生区分 `article`（长文）、`reference`（参考资料）与 `note`（随笔），支持系列合集（Series / Collections）嵌套目录、Shiki 语法高亮、KaTeX 数学公式与受控媒体路由（`/_docs-media`）。

### Dashboard 与多端 AI 用量同步体系
- **9 类 AI 编程数据源聚合**：基于自研原生采集器，按日/月/模型维度统计 Token 吞吐、缓存命中率、请求分布与模型性能，覆盖 **Claude Code、Codex、Gemini CLI、Kimi Code、Antigravity、OpenCode、Command Code、ZCode、DeepSeek Harness**。
- **版本化 API 等效参考计价**：通过可审核的计价目录（`INCEPT_BILLING_PRICING_ROOT`）估算各模型按公开单价折算的 API 等效成本，支持峰谷与缓存读写阶梯计费。
- **Windows 本地到云端端到端同步**：由 `apps/sync/agent`（定时/按需采集 + SQLite 不可变 outbox 与 lineage 回执）、`apps/sync/tray`（.NET 4.8 原生 Windows 托盘，极低内存占用）和 `apps/sync/gateway`（WSS 出站长连接 + HMAC 私有 RPC）组成，支持在网页端发起远程 `Refresh now` 并实时追踪任务状态。

### Roadmap 跨项目规划看板
- **人写集成视图**：由 `@incept/roadmap` 独立承接领域模型与展示层，覆盖 `Reviewing / Unstarted / Active / Completed / Canceled` 五阶段状态列，支持跨项目筛选与中英双语字段严格对等（`titleEn`/`titleZh`、`summaryEn`/`summaryZh`）。
- **防覆盖安全导入**：在 Owner 设置页提供单事务 JSON 导入流水线，遵循纯追加与强校验原则；Owner 登录后支持直接编辑与状态流转，访客侧保持轻量只读体验。

### Ambient Music 背景音乐系统
- **六边形架构边界**：`@incept/music` 将核心领域、端口适配器、应用用例、React 播放器与 CLI 工具完全隔离，不耦合宿主应用。
- **文件夹即曲库**：直接扫描外部音频目录（`MUSIC_CONTENT_ROOT`）派生曲库清单并镜像分发（`/_music-media`），经站点 Mount System 注入全局持久化悬浮播放条。
- **零素材本地开发**：提供 `pnpm music:mock-audio`，无需真实音频文件即可在本地跑通完整链路。

### 账号安全、主题与运维观测
- **单 Owner + 三层内容权限**：内容严格按 `guest` / `pro` / `private` 分级。全站关闭开放注册，Owner 采用单账号密码 + TOTP 双因子认证 + 一次性恢复码 + 受信任设备与限流防御（`INCEPT_AUTH_ENCRYPTION_KEY`）；受信任读者通过可随时吊销的个人邀请链接或共享兑换码获得临时 `pro` 会话。
- **内置设计系统与外观定制**：`@incept/ui` 基于 `@base-ui/react` 沉淀 Design Tokens 与基础原语，支持浅色/深色主题、多组现代强调色预设、自定义 HEX 主题色及莫兰迪图表色板。
- **主机运维与活动遥测**：顶栏内置三层服务器运维状态浮层与 Owner 详情弹窗（24h 主机资源、Docker、网络、访问与 SSH 探针），`/about/activity` 同步展示 GitHub 贡献热力图。

---

## 系统架构

```mermaid
flowchart TB
    subgraph Clients["客户端与桌面端"]
        Browser["Web Browser<br/>zh / en · Guest / Pro / Owner"]
        Tray["apps/sync/tray<br/>Windows 托盘 (.NET 4.8)"]
        Agent["apps/sync/agent<br/>便携 Node 24 采集与 Outbox"]
        Tray -- "status.json / Named Pipe" --> Agent
    end

    subgraph Edge["生产边缘与服务层"]
        Caddy["Caddy<br/>TLS 自动签发与反向代理"]
        Web["apps/web<br/>Next.js 16 App Router"]
        Gateway["apps/sync/gateway<br/>WSS 长连接与 HMAC RPC"]
        Caddy -- "HTTPS" --> Web
        Caddy -- "/api/sync/ws" --> Gateway
        Web <-- "Internal HMAC RPC" --> Gateway
    end

    subgraph Packages["Monorepo 共享包"]
        UI["@incept/ui"]
        DB["@incept/db"]
        Music["@incept/music"]
        Roadmap["@incept/roadmap"]
        Dashboard["@incept/dashboard"]
    end

    subgraph Storage["持久化与内容源"]
        PG[("PostgreSQL 16")]
        SQLite[("SQLite<br/>Sync v2 / Performance")]
        Content[("外部内容源<br/>DOCS / MUSIC ROOT")]
    end

    Browser -- "HTTPS" --> Caddy
    Agent -- "HTTPS Upload" --> Caddy
    Agent -. "WSS Outbound" .-> Caddy

    Web --> UI & DB & Music & Roadmap & Dashboard
    Music --> DB & UI
    Roadmap --> DB
    Agent --> Dashboard

    DB --> PG
    Dashboard --> SQLite
    Web -.-> Content
```

### 工作区结构

| 路径 | 包名 / 类型 | 职责说明 |
| :--- | :--- | :--- |
| `apps/web` | `web` | Next.js 16 主应用、双语路由（`[locale]`）、API 路由、Mount System 与 Owner 控制台 |
| `apps/sync/agent` | `@incept/sync-agent` | Windows 便携采集守护进程，负责定时扫描、WAL SQLite outbox 与加密凭据存储（DPAPI） |
| `apps/sync/gateway` | `@incept/sync-gateway` | 独立 Node 24 WSS 网关，维护在线设备连接并桥接 Web 远程 `sync_now` 任务 |
| `apps/sync/tray` | Windows 原生托盘 | 零 .NET SDK 依赖的 Windows 系统托盘客户端（`InceptSync.exe`），可视化管理本机 Agent |
| `packages/db` | `@incept/db` | Prisma 6 Schema、迁移脚本以及 `docs` / `access` / `owner` / `agent` 数据访问边界 |
| `packages/ui` | `@incept/ui` | 基于 `@base-ui/react` 的 Design Tokens 与共享 UI 原语 |
| `packages/dashboard` | `@incept/dashboard` | AI 用量采集 Worker、Sync v2 视图、参考计价与性能遥测模块 |
| `packages/music` | `@incept/music` | 六边形架构音乐引擎、播放组件与曲库导入 CLI |
| `packages/roadmap` | `@incept/roadmap` | 路线图领域模型、双语校验与看板 React 组件 |
| `deployment/` | 运维编排 | Caddy + Docker Compose 生产编排、线上入口脚本、`validation/` 验收与 `systemd/` 服务/定时器模板 |
| `scripts/` | 工程脚本 | 按 `content/`、`auth/`、`ops/`、`dev/` 分组的导入校验、鉴权 CLI、生产运维与 Worktree 工具 |
| `docs/` | 项目文档 | 单语中文运维手册（`runbooks/`）、跨包架构决策（`decisions/`）与未完成待办（`BACKLOG.md`） |

---

## 本地开发

### 环境要求

| 工具 | 版本要求 | 说明 |
| :--- | :--- | :--- |
| **Node.js** | `>= 24.15.0 < 25` | 见 `.node-version` 与 `package.json` |
| **pnpm** | `10.30.3` | 通过 `packageManager` 锁定 |
| **Docker** | Compose v2 | 用于运行本地 PostgreSQL 16 容器 |

### 快速启动

1. **安装依赖**

```powershell
pnpm install
```

2. **初始化环境变量文件**

```powershell
Copy-Item .env.docker.example .env.docker
Copy-Item apps/web/.env.example apps/web/.env.local
Copy-Item packages/db/.env.example packages/db/.env
```

按需编辑 `apps/web/.env.local`，核心配置项如下：

```env
# PostgreSQL 连接串（默认与 docker-compose.yml 一致）
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/incept?schema=public"

# Owner 凭据加密密钥（64 位随机十六进制字符，切勿提交到 Git）
INCEPT_AUTH_ENCRYPTION_KEY="your_64_hex_char_random_key"

# 外部内容与音频目录（独立于本仓库）
DOCS_CONTENT_ROOT="D:\\Incept-content"
MUSIC_CONTENT_ROOT="D:\\music-push"

# 可选：Owner 活动页 GitHub 贡献热力图
GITHUB_ACTIVITY_TOKEN=""
GITHUB_ACTIVITY_ACCOUNT=""
```

> [!TIP]
> 早期版本使用的 `OWNER_ACCESS_SECRET` 已退役；当前 Owner 登录采用 PostgreSQL 中的单账号密码 + TOTP，并通过 `INCEPT_AUTH_ENCRYPTION_KEY` 加密存储凭据材料。

3. **启动本地 PostgreSQL 并执行迁移**

```powershell
docker compose --env-file .env.docker up -d
pnpm db:deploy
pnpm db:generate
```

4. **初始化开发示例数据（可选）**

```powershell
pnpm roadmap:seed
pnpm music:mock-audio
```

5. **启动开发服务器**

```powershell
pnpm dev
```

`pnpm dev` 会先自动构建 `@incept/dashboard` 的运行时 Worker，随后在 `http://localhost:3000` 启动 Next.js 开发服务。

### 主要页面路由

访问 `/zh` 或 `/en` 会自动重定向至对应语言的 `/docs` 入口：

| 路由 | 说明 | 访问级别 |
| :--- | :--- | :--- |
| `/:locale/docs` | Docs 知识库首页、长文、系列合集与参考资料（`/docs/reference`） | Guest / Pro / Owner |
| `/:locale/notes` | 随笔与短笔记流 | Guest / Pro / Owner |
| `/:locale/roadmap` | 跨项目路线图看板 | Guest（只读）/ Owner（编辑） |
| `/:locale/dashboard` | AI Token 消耗、参考计价与模型性能仪表盘 | Guest / Owner（完整管理与远程刷新） |
| `/:locale/about` | 站点说明与 GitHub 活动热力图（`/about/activity`） | Guest / Owner |
| `/:locale/settings` | 主题外观、语言、Pro 兑换、Owner 安全、同步设备与 Roadmap 导入 | Guest / Pro / Owner |

---

## 常用命令

### 构建、校验与测试

```powershell
pnpm dev                     # 启动本地开发服务（自动构建 Dashboard Worker）
pnpm build                   # 构建生产版本 Web 应用
pnpm lint                    # 运行 Web ESLint 与全仓跨包边界检查
pnpm typecheck               # 全工作区与 scripts 的严格 TypeScript 类型检查
pnpm test                    # 运行所有 workspace 单元测试与集成测试
pnpm test:ops                # 运行生产运维脚本测试（Node test runner）
```

> [!NOTE]
> PostgreSQL 鉴权集成测试需要设置环境变量 `INCEPT_AUTH_TEST_DATABASE_URL`，未配置时相关用例会自动跳过。

### 数据库管理

```powershell
pnpm db:deploy               # 应用所有待执行的 Prisma Migration
pnpm db:migrate              # 开发环境创建并应用新的 Migration
pnpm db:generate             # 重新生成 Prisma Client
pnpm db:studio               # 启动 Prisma Studio 可视化浏览数据库
```

### 内容发布与质量检查

```powershell
# Docs：试运行校验（不写库）与创建导入草稿
pnpm docs:import --file 2026-10-15/article.docs.md --dry-run
pnpm docs:import --file 2026-10-15/article.docs.md

# Docs：语法、媒体、代码高亮与仓库内链接检查
pnpm docs:check-markdown-like
pnpm docs:check-media
pnpm docs:check-code-highlighting
pnpm docs:check-links:tracked

# Music：派生清单、元数据入库、本地模拟音频与清理
pnpm music:manifest
pnpm music:import
pnpm music:mock-audio
pnpm music:cleanup
```

### 权限与账号管理

```powershell
pnpm auth:owner                  # 初始化或管理 Owner 账号密码与 TOTP
pnpm auth:grant --help           # 签发或管理 Pro 个人邀请链接与共享兑换码
pnpm auth:dev-owner              # 本地开发快速签发 Owner 会话
pnpm auth:revoke-owner-sessions  # 吊销当前全部活跃的 Owner 登录会话
```

### Sync 组件构建（Windows）

```powershell
node packages/dashboard/tools/build-runtime.mjs   # 构建 Dashboard 运行时 Worker
node apps/sync/agent/tools/build.mjs              # 构建便携版 Sync Agent
node apps/sync/agent/tools/package-windows.mjs    # 打包 Windows Agent 发布 ZIP
node apps/sync/gateway/tools/build.mjs            # 构建 WSS Sync Gateway
powershell -File apps/sync/tray/tools/build.ps1   # 构建 Windows 托盘程序 InceptSync.exe
node apps/sync/tray/tools/package.mjs             # 打包 Windows 托盘发布 ZIP
```

### Multi-AI 并行工作树（Worktrees）

为多 Agent 并行开发提供隔离分支与独立 PostgreSQL Schema：

```powershell
pnpm wt:new <feature-name>   # 派生隔离工作树与独立 Schema
pnpm wt:adopt <branch>       # 接管已有分支为独立工作树
pnpm wt:status               # 查看当前所有活跃工作树状态
pnpm wt:remove <name>        # 清理已合并的工作树与资源
```

---

## 生产部署与运维

生产环境采用单机隔离拓扑：**Caddy（自动 TLS）→ 非 root 只读文件系统 Next.js 容器 → 私有 PostgreSQL 16**，按需通过 Docker Compose `sync` profile 挂载 `sync-gateway`：

- **离线制品交付**：在构建机打包 `linux/amd64` 镜像并核对 SHA-256，生产主机不执行 `pnpm install` 或 `next build`。
- **最小暴露面**：仅开放 `80` / `443` 与受限 SSH；Next.js（3000）、PostgreSQL（5432）、Caddy Admin（2019）及 Gateway RPC 均仅限容器内网通信。
- **自动化运维闭环**：`deployment/systemd/` 提供完整的 `systemd` 服务与定时器，覆盖每日一致备份（`incept-backup`）、Restic 异地加密离机（`incept-offsite`）、主机/HTTPS/同步探针告警（`incept-monitor`）、参考计价刷新（`incept-pricing`），以及 Windows 本机定期拉取校验脚本（`scripts/ops/production-backup-pull.mjs`）。

完整发布、回滚与空环境灾备演练流程请参阅 [单机生产发布、备份与恢复](docs/runbooks/production-deployment.md)。

---

## 文档索引

仓库文档采用**最小作用域就近放置**原则（单语中文）：全局决策与灾备手册留在 `docs/`，单域设计不变量就近放在对应模块的 `CONTRACT.md` 中。

### 全局入口与规范
- [仓库开发规范 (`AGENTS.md`)](AGENTS.md) — 编码风格、跨包边界、`CONTRACT.md` 检索规则与 AI 协作红线
- [源码待办清单 (`docs/BACKLOG.md`)](docs/BACKLOG.md) — 仅记录未完成的源码级 TODO，完成即删除

### 全局架构决策（`docs/decisions/`）
- [账号与三层访问模型](docs/decisions/access-model.md) — Guest / Pro / Owner 权限与 Principal / Grant / Session 边界
- [数据库分层边界](docs/decisions/db-layer-boundaries.md) — Prisma Schema 所有权、查询/映射/路由/UI 分层禁令

### 灾备与运行手册（`docs/runbooks/`）
- [本地环境搭建](docs/runbooks/local-setup.md) — Docker PostgreSQL 与环境变量初始化
- [单机生产发布、备份与恢复](docs/runbooks/production-deployment.md) — Caddy 拓扑、日常发布、离机备份与空环境恢复
- [Owner 账号与锁死救援](docs/runbooks/owner-account-recovery.md) — 初始化、Aegis TOTP、恢复码与重置流程
- [Sync 与参考计价运维](docs/runbooks/sync-operations.md) — Sync 启停降级、SQLite Schema 回退与参考计价重建

### 模块就近契约（`CONTRACT.md` 与组件说明）
- [Web 路由与导航边界 (`apps/web/CONTRACT.md`)](apps/web/CONTRACT.md)
- [Docs 写作与阅读契约 (`apps/web/src/features/docs/CONTRACT.md`)](apps/web/src/features/docs/CONTRACT.md)
- [Dashboard 计价与完整性契约 (`packages/dashboard/CONTRACT.md`)](packages/dashboard/CONTRACT.md)
- [Music 包边界与曲库契约 (`packages/music/CONTRACT.md`)](packages/music/CONTRACT.md)
- [Roadmap 看板与导入契约 (`packages/roadmap/CONTRACT.md`)](packages/roadmap/CONTRACT.md)
- [Sync Agent](apps/sync/agent/README.md) · [Sync Gateway](apps/sync/gateway/README.md) · [Sync Tray](apps/sync/tray/README.md)
