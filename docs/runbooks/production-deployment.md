# 单机生产发布、备份与恢复

生产拓扑：**Caddy（自动 TLS）→ 非 root 只读文件系统 Next.js → 私有 PostgreSQL 16**，按需通过 `sync` profile 挂载 `sync-gateway`、共享 SQLite、媒体与计价数据。

## 1. 安全与资源红线

- 宿主机仅开放 `80` / `443` 与受限 SSH；禁止公开 Next `3000`、PostgreSQL `5432`、Caddy Admin `2019` 或 Gateway RPC。
- 构建机离线构建 `linux/amd64` 镜像并交付制品；生产主机不执行 `pnpm install`、`next build` 或 `dev`。
- 禁止在生产运行 `migrate dev`、`migrate reset`、seed 或 `docker compose down -v`。
- env、密码、TOTP 密钥、`INCEPT_AUTH_ENCRYPTION_KEY`、备份密码与 SSH 私钥不得进入 Git 或普通日志。
- 2 GB 内存主机不同时运行两套完整应用。

## 2. 主机目录与私有配置

```sh
sudo useradd --system --create-home incept
sudo install -d -m 0755 /srv/incept/releases
sudo install -d -m 0700 /srv/incept/backups /srv/incept/monitor
sudo install -d -m 0700 -o 1000 -g 1000 /srv/incept/shared
sudo install -d -m 0700 -o 1000 -g 1000 /srv/incept/caddy/data /srv/incept/caddy/config
```

- `/srv/incept/current` 指向已审核的 release 目录；PostgreSQL volume、`shared`、Caddy 状态与 `/srv/incept/.env.production`（权限 `0600`）均独立于 release 目录。
- 从 `deployment/.env.production.example` 初始化 `/srv/incept/.env.production`，核对镜像 ID、真实域名、`INCEPT_CADDY_STATE_DIR=/srv/incept/caddy`、`INCEPT_AUTH_ENCRYPTION_KEY` 及 `INCEPT_BILLING_PRICING_ROOT=/data/dashboard/pricing`。修改配置只更新指定键，严禁整份覆盖旧 env。

## 3. 构建与交付

```sh
docker buildx build --platform linux/amd64 --load -t incept-release:<revision> .
docker image save -o incept-<revision>.tar incept-release:<revision>
```

将镜像 tar、对应 `deployment/`、`scripts/` 与发布 manifest 传至服务器；先验 SHA-256，`docker image load` 后再核对本地 Docker image ID。

## 4. 首次启动

```sh
cd /srv/incept/current
sh deployment/compose.sh config --quiet
sh deployment/compose.sh up -d --wait postgres
sh deployment/compose.sh --profile ops run --rm migrate
sh deployment/compose.sh up -d --wait --wait-timeout 120
```

核对 `/api/health/live`、`/api/health/ready`、HTTPS 证书、中英文页、Guest/Pro/Owner、媒体与同步配置。

## 5. 日常发布顺序

1. 核对提交、diff、migration 与回退兼容性；停止外部导入 CLI 及写入源，在维护窗口完成一致备份。
2. 保留旧镜像、旧 release 目录与私有 env 副本。
3. 停止 `app`（及启用时的 `sync-gateway`），再运行 `sh deployment/compose.sh --profile ops run --rm migrate`。
4. 更新镜像与 `/srv/incept/current`，启动服务并等待 healthy/ready：
   ```sh
   sh deployment/compose.sh up -d --wait --wait-timeout 120
   # 必要时强制 Caddy 重新解析容器地址
   sh deployment/compose.sh up -d --no-deps --force-recreate proxy
   ```
5. 完成 Guest/Pro/Owner、HTTPS、文章、媒体、同步、计费冒烟后恢复写入。

**回退原则**：Schema 向后兼容时可切回旧镜像/release 复验；Schema 不兼容时严禁仅降镜像——先停写保留现场，再向独立空环境恢复发布前备份。Sync SQLite Schema 回退见 [Sync 与参考计价运维](./sync-operations.md)。

## 6. 监控与定时任务

安装 `deployment/systemd/` 下的 `incept.service`、`incept-backup.{service,timer}`、`incept-monitor.{service,timer}`、`incept-offsite.service`、`incept-prune.{service,timer}`（启用参考计价时另装 `incept-pricing.{service,timer}`）。`daemon-reload` 前逐一核对 unit 路径与监控只读权限。探针覆盖 HTTPS readiness、磁盘、备份与离机回执、Sync 504/滞后、Docker/主机/网络/SSH；配置告警接收端后需实测 failure 与 recovered 闭环。

## 7. 备份、离机与本机副本

每日备份先停写锁定调度，产出 PostgreSQL custom dump、共享数据（SQLite 必须走 backup API，禁止在 WAL 活跃时直接 `cp`）、Caddy 状态、manifest 与 SHA-256 后恢复服务。离机由 Restic 加密上传至独立故障域。

```sh
# 服务端旧备份清理演练（默认保留 3 个已识别日备份；去掉 --dry-run 执行）
node scripts/ops/production-backup-prune.mjs --dir /srv/incept/backups --keep 3 --dry-run

# 服务端旧发布镜像与 release 目录清理演练（保留运行中与最新 2 版；去掉 --dry-run 执行）
sh deployment/prune-releases.sh --dry-run

# Windows 本机拉取最新原始备份并校验（去掉 --dry-run 执行）
node scripts/ops/production-backup-pull.mjs --dest 'D:\web-backup\incept' --max-gib 50 --min-keep 4 --dry-run

# 注册 Windows 每周日 11:00 自动拉取任务
pwsh -NoProfile -File .\scripts\ops\install-local-backup-task.ps1
```

## 8. 独立空环境灾备恢复

恢复目标必须是全新的空 PostgreSQL、空共享目录、空 Caddy 目录与独立 Compose project，严禁指向现网 volume：

```sh
cd <recovery-release>
docker compose --project-name <new-project> --env-file <recovery-env> -f deployment/compose.production.yml up -d --wait postgres
node scripts/ops/production-backup.mjs --env-file <recovery-env> --project <new-project> --restore <completed-backup> --confirm-empty-target
```

先起空 PostgreSQL（不要先 migrate，dump 已含 schema 与迁移历史）。恢复后逐项核验文章、Owner 账号（需配套原 `INCEPT_AUTH_ENCRYPTION_KEY`）、媒体、Sync 账本、计价发布与音频播放。
