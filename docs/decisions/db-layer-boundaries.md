# 数据库分层边界

本契约定义 `packages/db` 与上层业务包、Web 路由、UI 之间的严格读写边界。

## 核心所有权

- **唯一事实源**：`packages/db/prisma/schema.prisma` 与 `packages/db/prisma/migrations/` 永久归属 `@incept/db`；业务包不拆分独立 Prisma schema 或双轨迁移历史。
- **角色隔离（生产）**：DDL 迁移仅由 `incept_migrator` 执行；在线应用进程使用受限 `incept_app` 角色，禁止应用运行时执行 DDL。
- **同步扩展数据**：Dashboard Sync v2 与模型性能遥测的独立 SQLite 属于 `@incept/dashboard` 端口之后，不与 PostgreSQL 混写事务。

## 六层数据流职责

```text
DB Layer (packages/db/prisma + client)
  -> Query / Repository Layer (packages/db/src/* 或包内 Prisma Adapter)
  -> Mapper Layer (apps/web/src/server/*/mappers.ts)
  -> Access & Loader Layer (apps/web/src/server/*/{access,loaders}.ts)
  -> Route Layer (apps/web/src/app/**)
  -> UI Layer (apps/web/src/features/** 或 packages/*/src/react)
```

1. **DB Layer**：维护 schema、migration、seed 与 Prisma client 生命周期。
2. **Query / Repository Layer**：使用显式 `select` 返回稳定 DB DTO；`bodyJson`、`sidebarJson` 等 JSON 字段在离开数据层前必须完成最小结构校验，畸形数据快速失败。
3. **Mapper Layer**：将 DB DTO 翻译为页面模型，隔离表结构演进对 UI 的冲击。
4. **Access / Loader Layer**：执行服务端权限判定、数据组装与 `notFound` 决策。
5. **Route Layer**：保持轻量，仅解析参数、调用 loader 并将页面模型传给 UI。
6. **UI Layer**：仅消费页面模型，负责视觉与交互。

## 禁止的跨层行为

- **DB / Query Layer 禁止**：从 `apps/web` 导入、返回 React 专用展示结构、耦合路由导航逻辑。
- **Mapper Layer 禁止**：直接发起 Prisma 查询、执行写入、承担路由分支。
- **Route Layer 禁止**：手写原始 Prisma 查询、在路由内重塑 DB 行、复制 loader 权限逻辑。
- **UI Layer 禁止**：导入 Prisma、导入 DB DTO 类型、依赖底层表名或 migration 假设。

## 变更实操规则

1. 所有 PostgreSQL 结构变更必须从 `schema.prisma` 起步并配套生成 migration。
2. 跨工作区必须通过 `@incept/db`（及子导出 `./docs`、`./access`、`./owner`、`./agent`）导入，禁止相对路径穿透。
