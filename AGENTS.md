# Repository Guidelines

## 项目结构与模块组织

Incept 基于 pnpm Monorepo、Next.js 16、React 19、TypeScript 5.9、Prisma 6 与 PostgreSQL 16 构建：

- `apps/web/src/`：App Router 双语路由、业务切片（`features/`）、服务端逻辑（`server/`）、挂载注册表（`mount/`）与静态资源（`apps/web/public/`）。
- `apps/sync-{agent,gateway,tray}/`：Windows 便携采集 Agent、WSS 远程网关与原生 .NET 4.8 系统托盘。
- `packages/`：共享包 `db`（Schema / Migrations / Client）、`ui`、`music`、`roadmap`、`dashboard`。
- `scripts/`：按职责分为 `content/`（内容导入校验）、`auth/`（鉴权 CLI）、`ops/`（生产运维备份监控）与 `dev/`（`worktree.mjs`、`check-workspace-boundaries.mjs` 等，详见 `node scripts/dev/worktree.mjs --help` 或 `pnpm wt:*`）。
- `deployment/`：Caddy + Docker Compose 生产编排、根路径线上入口脚本、`validation/` 验收套件与 `systemd/` 宿主机服务/定时器模板。
- `docs/`：单语中文，仅存放跨包全局架构决策（`decisions/`）、可独立执行的灾备运维手册（`runbooks/`）与未完成源码待办（`BACKLOG.md`）。
- `authoring/`：Git 跟踪的非产品材料（文章写作归档），不纳入 `docs/` 体系。

## 文档与上下文检索规则（最小作用域就近放置）

- **单域优先**：改动任何 `packages/*` 或 `apps/*` 子域前，先读取该域的 `CONTRACT.md`（若有），**不要跨读无关域的契约**。
- **全局兜底**：仅在涉及跨包权限、数据层边界或生产部署/灾备时，读取 `docs/decisions/` 与 `docs/runbooks/`。
- **契约编写原则**：`CONTRACT.md` 只记录设计意图、硬不变量与外部格式契约，不写阶段流水账或实现复述；篇幅由域复杂度与内聚性自然决定，不强行按行数截断拆分。
- **数据库唯一事实源**：以 `packages/db/prisma/schema.prisma` 与 `packages/db/prisma/migrations/` 为准，不提交冗余 DBML 快照。
- **本地忽略目录约定**：
  - `.scratch/`：一次性验证脚本、临时日志与草稿证据，用完即清，绝不提交进 Git 或从文档建立相对链接。
  - `output/`：仅存放本地构建出的生产发布包与校验清单，用完归档或清理，不混入测试垃圾。

## 构建、测试与常用命令

环境要求：Node.js `>= 24.15.0 < 25`、pnpm `10.30.3`。

- `pnpm install`：安装工作区依赖。
- `pnpm dev` / `pnpm build`：开发启动与生产构建（自动构建 Dashboard 运行时 Worker）。
- `pnpm lint` / `pnpm typecheck`：Web ESLint 与全仓严格 TypeScript 校验。
- `pnpm test` / `pnpm test:ops`：全工作区 Vitest/Node 测试与运维脚本测试。
- `pnpm --filter @incept/<pkg> test`：单独测试指定包。
- `pnpm db:generate` / `pnpm db:migrate` / `pnpm db:deploy`：Prisma Client 生成与迁移。
- `pnpm docs:check-links` / `pnpm docs:check-links:tracked`：校验全仓 `README.md`、`AGENTS.md`、`CONTRACT.md` 与 `docs/` 的本地链接。

## 编码规范与 AI 协作红线

- **风格约定**：2 空格缩进、单引号、分号、边界显式类型；组件/类型 PascalCase、函数/变量 camelCase、文件 kebab-case。保持前端中英文案对等；**前端中文 UI 文案默认省略句号（。）**。改动 Web 前先读 `apps/web/AGENTS.md` 与已安装的 Next.js 指南。
- **跨包边界红线**：保持 domain 规则独立于 adapter 和 UI；跨工作区导入必须走 package `exports`，**严禁 `../../../packages/...` 相对路径穿透**。
- **反劣化与精简检查表（AI Hygiene Checklist）**：
  - 严禁把多条控制流/嵌套逻辑压缩成单行超长代码（伪 minify）；保持正常换行与小函数拆分。
  - 严禁向 `docs/` 提交 AI 任务流水账、benchmark 大 JSON、原始 `.log` 或自动生成的 HTML/SVG/PNG 产物。
  - 严禁在源码中保留 `history:` 墓碑注释；`docs/BACKLOG.md` 中已完成条目直接删除。
  - 新增环境变量必须归口并说明用途，不随意叠加临时灰度开关。

## 测试与提交规范

- 使用 Vitest（React 组件测试配 Testing Library + jsdom），命名 `*.test.ts` / `*.test.tsx`，就近放置或放于 `__tests__/`。
- PostgreSQL 鉴权集成测试需要 `INCEPT_AUTH_TEST_DATABASE_URL`，跳过时需如实汇报。
- 提交遵循历史前缀：`feat(web): ...`、`fix(ops): ...`、`refactor(dashboard): ...`、`docs: ...`、`chore: ...`。
- 提交前检查 `git diff --cached --name-status`、`git diff --cached --check`，并跑对应测试、typecheck 与文档链接检查。严禁提交密钥与本地导出文件。
