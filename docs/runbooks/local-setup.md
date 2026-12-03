# 本地环境搭建

本手册用于在原生 Windows（应用代码与 Next.js 运行在宿主机）+ Docker Desktop（PostgreSQL 16 运行在容器内）环境下完成首次启动。

## 前置条件

- Node.js `>= 24.15.0 < 25`（见 `.node-version`）
- pnpm `10.30.3`
- Docker Desktop（支持 Compose v2）

## 首次初始化步骤

### 1. 安装依赖

```powershell
pnpm install
```

### 2. 创建本地环境变量文件

```powershell
Copy-Item .env.docker.example .env.docker
Copy-Item apps/web/.env.example apps/web/.env.local
Copy-Item packages/db/.env.example packages/db/.env
```

按需在 `apps/web/.env.local` 补全私有配置（切勿提交到 Git）：

```env
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/incept?schema=public"

# 32 字节随机十六进制密钥（64 字符），用于加密存储 Owner TOTP 种子
INCEPT_AUTH_ENCRYPTION_KEY="<64位随机hex>"

# 独立于本仓库的外部内容与音频根目录
DOCS_CONTENT_ROOT="D:\\Incept-content"
MUSIC_CONTENT_ROOT="D:\\music-push"

# 可选：Owner 活动页 GitHub 贡献热力图
GITHUB_ACTIVITY_TOKEN=""
GITHUB_ACTIVITY_ACCOUNT=""
```

### 3. 启动 PostgreSQL 并执行迁移

```powershell
docker compose --env-file .env.docker up -d
docker compose ps
pnpm db:deploy
pnpm db:generate
```

### 4. 可选：写入本地示例数据与启动开发服务

```powershell
pnpm roadmap:seed
pnpm music:mock-audio
pnpm dev
```

`pnpm dev` 会先自动构建 `@incept/dashboard` 运行时 Worker，随后监听 `http://localhost:3000`（`/zh` 与 `/en` 自动重定向至 `/:locale/docs`）。

> 建议在浏览器中固定使用 `localhost:3000` 或 `127.0.0.1:3000` 之一，不要混用，以免会话 Cookie 隔离导致反复退回 Guest。

## 常用数据库容器命令

```powershell
docker compose --env-file .env.docker up -d    # 启动
docker compose --env-file .env.docker down     # 停止（保留数据卷）
docker compose logs postgres                   # 查看日志
# 谨慎：以下会清空本地 PostgreSQL 数据卷
docker compose --env-file .env.docker down -v
```
