# 单机生产发布、备份与恢复

当前支持拓扑是 **Caddy → 非 root Next.js → 私有 PostgreSQL**，另有 Sync Gateway、共享 SQLite、媒体、草稿和计价数据。Nginx/Certbot 首发路径已被 Caddy 取代；历史证据见 `docs/finish-task/2026-10-14-final-caddy-release-readiness.md`，不要再按旧 Nginx 步骤签发证书或重载代理。

## 1. 固定边界

- 生产主机只开放 80/443 和受限制 SSH；不发布 Next 3000、PostgreSQL 5432 或 Caddy 2019。
- 应用容器使用非 root 用户、只读根文件系统；只有明确持久目录和缓存可写。
- 本机或 CI 的 Linux 环境构建 linux/amd64 镜像。服务器只校验并加载制品，不执行 install、build 或 dev。
- 不在生产运行 `migrate dev`、`migrate reset`、seed 或测试清理；禁止 `docker compose down -v`。
- env、密码、TOTP 密钥、备份密码和 SSH 私钥不得进入 Git、聊天或普通日志。
- 2 GB 主机不并行运行两套完整应用，也不在服务器执行完整 Next 构建。

## 2. 主机和目录

安装 Docker Engine、Compose v2、Node 24.x、GNU tar、util-linux 及运维脚本所需工具。生产 Node 保持仓库支持的 24.x；构建和运行时使用发布清单中的确切版本。

```sh
sudo useradd --system --create-home incept
sudo install -d -m 0755 /srv/incept/releases
sudo install -d -m 0700 /srv/incept/backups /srv/incept/monitor
sudo install -d -m 0700 -o 1000 -g 1000 /srv/incept/shared
sudo install -d -m 0700 -o 1000 -g 1000 /srv/incept/caddy/data /srv/incept/caddy/config
```

`/srv/incept/current` 指向已审核 release。PostgreSQL volume、`shared`、Caddy 状态和私有 env 独立于版本目录，回滚应用不会自动回滚这些数据。

从 `deployment/.env.production.example` 创建 `/srv/incept/.env.production`，权限 0600。至少确认：

- 确切应用镜像 ID、真实域名、共享目录和数据库配置
- `INCEPT_PROXY=caddy`
- `INCEPT_CADDY_STATE_DIR=/srv/incept/caddy`
- 使用版本化参考计价时，`INCEPT_BILLING_PRICING_ROOT=/data/dashboard/pricing`

不要为“修正配置”整份覆盖旧 env；先保留私有备份并只修改审核过的键。

## 3. 构建与交付

```sh
docker buildx build --platform linux/amd64 --load -t incept-v4-release:<revision> .
docker image save -o incept-<revision>.tar incept-v4-release:<revision>
```

交付镜像、对应 `deployment/`、必要 `scripts/` 和发布 manifest。manifest 记录提交、平台、镜像 ID、部署包哈希、迁移、上一版本和恢复路径。传输后核对 SHA-256，`docker image load` 后再核对镜像 ID；registry manifest digest 与本地 Docker image ID 不是同一标识。

## 4. 首次启动与 Caddy

确认 DNS 指向主机、80/443 可达且没有其他 Nginx/Certbot 任务占用证书或端口。Caddy 自动申请和续期，`data` 与 `config` 必须持久化。

```sh
cd /srv/incept/current
sh deployment/compose.sh config --quiet
sh deployment/compose.sh up -d --wait postgres
sh deployment/compose.sh --profile ops run --rm migrate
sh deployment/compose.sh up -d --wait --wait-timeout 120
```

检查 `/api/health/live`、`/api/health/ready`、真实 HTTPS、中英文页面、Guest/Pro/Owner、媒体和同步配置。初始空库只由迁移工具建表；已有 volume 不会因 env 变化重新初始化或轮换密码。

## 5. 日常发布顺序

1. 审核确切提交、diff、migration 和回退兼容性。
2. 停止外部导入 CLI 和其他写入者，停写并在维护窗口执行一致备份。
3. 保留旧镜像、release 和私有 env 备份。
4. 明确停止 app，再执行审核过的 `migrate deploy`；数据库容器重建可能中断旧应用连接。
5. 更新镜像和 `current`，启动 app、sync-gateway 和 Caddy，等待 healthy/ready。
6. 必要时 `sh deployment/compose.sh up -d --no-deps --force-recreate proxy`，让 Caddy 重新解析应用地址。
7. 完成 Guest/Pro/Owner、HTTPS、真实文章、媒体、同步、计费和移动端冒烟后恢复写入。

Schema 向后兼容时，可切回旧镜像/release 并复验。Schema 不兼容时不能仅降镜像：停写、保存故障现场，并向独立空环境恢复发布前备份。回退可能丢失备份后写入，必须保留并核对这些数据。

Sync schema 2/3 的特殊回退见 `docs/runbooks/zh/sync-schema-rollback.md`。

## 6. 监控与真实告警

安装 `deployment/incept.service`、`incept-backup.{service,timer}`、`incept-monitor.{service,timer}`、`incept-offsite.service`；使用参考计价时另装 `incept-pricing.{service,timer}`。执行 daemon-reload 前先核对 unit 内容和路径。

从对应 example 创建私有 monitor/backup 配置，按当前模板设置权限。监控账号只获得必要的只读/遍历 ACL，不开放共享目录写权限。

当前探针按部署配置覆盖：

- HTTPS readiness、磁盘、原始备份和已验证离机回执
- 同步 504、快照滞后、采集完整性和隔离状态
- Docker/主机资源、网络、访问和 SSH 探针

日志或 timer active 不等于告警送达。必须配置真实 HTTPS 接收端，人为触发受控故障，确认接收方获得 failure 和 recovered，并验证 `state.json` 幂等恢复。投递失败不能被记为成功。

## 7. 原始备份、离机与本机副本

每日备份先锁定调度并停写，生成 PostgreSQL custom dump、共享数据、Caddy 状态、完整 manifest 和 SHA-256，再恢复服务。SQLite 必须走一致备份机制，不能在 WAL 活跃时只复制单个 `.db`。

离机流程使用独立加密凭据和另一故障域。Restic 上传后执行校验和保留策略；只有已成功离机且经过恢复抽检的旧包才可清理。当前服务端保留策略由 `production-backup-prune.mjs` 执行，默认保留三个已识别日备份：

```sh
node scripts/production-backup-prune.mjs --dir /srv/incept/backups --keep 3 --dry-run
```

本机可通过 SSH 拉取最新原始备份并逐文件校验：

```sh
node scripts/production-backup-pull.mjs --dest 'D:\web-backup\incept' --max-gib 50 --min-keep 4 --dry-run
```

真实运行使用同一参数去掉 `--dry-run`。Windows 周任务入口为：

```powershell
pwsh -NoProfile -File .\scripts\install-local-backup-task.ps1
```

该脚本默认每周日 11:00、当前用户交互登录时运行，目的地和保留参数可通过命名参数调整。安装任务不等于已有成功副本；必须检查 `latest-pull-status.json` 和实际文件哈希。

## 8. 独立空环境恢复

恢复目标是另一套空 PostgreSQL、空共享目录、空 Caddy 目录和独立 Compose project，禁止连接现有生产 volume：

```sh
cd <recovery release>
docker compose --project-name <new-project> --env-file <recovery-env> -f deployment/compose.production.yml up -d --wait postgres
node scripts/production-backup.mjs --env-file <recovery-env> --project <new-project> --restore <completed-backup> --confirm-empty-target
```

先起 PostgreSQL，不要先 migrate；dump 已包含 schema 和迁移历史。恢复命令强制校验和及空目标。数据库和文件跨介质恢复不是一个原子事务，失败时保留现场并换新的空目标重试。

核验文章、账号、会话、草稿、媒体、同步账本、计价发布和可播放音频，记录真实 RTO/RPO。加密离机副本先恢复到新的私有目录并验证 manifest，再执行上述流程；恢复密码和 SSH 配置必须能脱离原主机取得。

## 9. 计价运行

参考计价的候选、Owner 审批、timer、版本备份、空目录恢复和回退统一见 `docs/runbooks/zh/dashboard-reference-pricing.md`。没有 `policy.json` 不得宣称存在自动发布预授权；公开页面与 Owner 页面必须核对同一 pricing generation。

## 10. 证据要求

发布记录至少包含提交、镜像 ID、制品哈希、迁移结果、健康检查、角色验收、备份/回退位置和未执行事项。本地测试、镜像构建、Git 祖先关系、公网 ready 和生产业务验收是不同证据，不得互相替代。
