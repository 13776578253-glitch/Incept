# Sync 与参考计价运维

本手册覆盖生产环境 Dashboard Sync 的启停、紧急降级、密钥轮换、SQLite Schema 回退，以及版本化 API 参考计价的运行与空目录重建。

## 1. Sync 运行边界与单写者约束

- **单一 v2 写者**：在线仅允许一个 `app` 实例写入 `$DATA/sync/v2.db`（禁止 `--scale app=2`）；运行离线维护命令前必须先停止 `app` 与 `sync-gateway`。
- **Caddy 边缘规则**：公网仅将 `/api/sync/ws` 反代至内网 `sync-gateway:3101`；`/api/internal/sync*`、`/rpc*`、`/healthz*` 在 Caddy 层直接返回 `404`。
- **SQLite 一致备份**：禁止在 WAL 活跃时直接 `cp` `.db` 文件，必须使用 `scripts/ops/production-sync-backup.mjs`（走 SQLite backup API + `quick_check`）：
  ```sh
  sh deployment/compose.sh run --rm --no-deps --user 0 -v "$BACKUP:/backup" --entrypoint node app \
    scripts/ops/production-sync-backup.mjs --source /data/sync/v2.db --out /backup/v2.db
  ```
- **权威账本启动水位（`ledger-watermark.json`）**：容器启动前由 `scripts/ops/production-start.mjs` 调用 `validateAuthoritativeLedgerGate()` 只读校验与 `INCEPT_SYNC_DATABASE_FILE` 同目录的 `ledger-watermark.json`（缺失即以 `EXTERNAL_WATERMARK_MISSING` 拒启）。文件仅使用扁平键（`canonicalLedger`、`minRevision`、`anchorBatchId`、`anchorPayloadHash`、`minScopes`、`minTokens`、`minVisibleRecords`），通过 `node scripts/ops/ledger-watermark.mjs check|generate|advance [dbFile] [watermarkFile]` 维护。**严禁直接拷贝 `deployment/ledger-watermark.example.json` 至生产目录**；`minRevision` 严格单调，`minTokens`/`minVisibleRecords` 在合法 manifest 轮换或源端清理后可能回落，必要时核验后可省略或显式 `--force` 重建基线。

## 2. Sync 日常状态检查、维护与密钥轮换

```sh
# 在线只读状态检查
sh deployment/compose.sh --profile sync ps
sh deployment/compose.sh exec -T app node packages/dashboard/dist/sync-maintenance.mjs status

# 离线停写维护（仅在 app 停止时执行）
sh deployment/compose.sh --profile sync stop app sync-gateway
sh deployment/compose.sh run --rm --no-deps --entrypoint node app \
  packages/dashboard/dist/sync-maintenance.mjs maintain \
  --owner-confirm=I_AM_THE_OWNER --reason=OWNER_APPROVED_MAINTENANCE

# 一次性 V1 历史导入库迁移或离线比对（显式传入 --legacy=<absPath>，不再读取 INCEPT_DASHBOARD_IMPORTS_FILE）
sh deployment/compose.sh run --rm --no-deps --entrypoint node app \
  packages/dashboard/dist/sync-maintenance.mjs migrate-v1 \
  --legacy=/data/dashboard/dashboard-imports.db \
  --owner-confirm=I_AM_THE_OWNER --reason=OWNER_APPROVED_V1_MIGRATION
```

> 本地覆盖配置固定读取 `$INCEPT_DASHBOARD_HOME/overrides.json`（生产容器内即 `/data/dashboard/overrides.json`）；历史覆盖文件若曾位于自定义路径，升级前需迁至该路径。

**Gateway ↔ Web RPC 密钥轮换**（先停止 Windows Agent 并等待在途 Job 结束）：

```sh
docker run --rm --user 0 -v "$SECRET_DIR:/secrets" --entrypoint node "$RELEASE_IMAGE" \
  scripts/ops/sync-secret.mjs --confirm-owner --rotate --output=/secrets/sync-rpc.key --uid=1000 --gid=1000
sh deployment/compose.sh --profile sync up -d --force-recreate --wait app sync-gateway
sh deployment/compose.sh exec -T proxy caddy validate --config /etc/caddy/Caddyfile
sh deployment/compose.sh exec -T proxy caddy reload --config /etc/caddy/Caddyfile
```

## 3. Sync 紧急停写与恢复

生产环境默认运行在可信 V2 读路径（只要配置了 `INCEPT_SYNC_DATABASE_FILE`），仅由 `INCEPT_SYNC_ENABLED` 控制是否允许写入。遇到 OOM、反复 `memory.events.max`、长期 `SQLITE_BUSY` 或磁盘告警时，优先**紧急停写（保持只读 V2 快照服务）**，保留 PG 表、SQLite、回执与 Windows 本地 outbox：

```sh
# 1. 在 /srv/incept/.env.production 中仅修改这两个键：
#    INCEPT_SYNC_ENABLED=0
#    INCEPT_SYNC_REMOTE_ENABLED=0
# 2. 停止 sync-gateway 并重建 app
sh deployment/compose.sh --profile sync stop sync-gateway
sh deployment/compose.sh up -d --force-recreate --wait app proxy
sh deployment/compose.sh exec -T proxy caddy validate --config /etc/caddy/Caddyfile
sh deployment/compose.sh exec -T proxy caddy reload --config /etc/caddy/Caddyfile

# 恢复正常 V2 写入：先校验账本水位，再将 INCEPT_SYNC_ENABLED=1（按需 INCEPT_SYNC_REMOTE_ENABLED=1）
sh deployment/compose.sh exec -T app node scripts/ops/ledger-watermark.mjs check
sh deployment/compose.sh --profile sync up -d --force-recreate --wait app sync-gateway proxy
```

停写期间 `app` 仍保持只读 V2 投影通道开启（对账本零写入），容器重启、缓存缺失或跨 UTC+8 午夜均可自动重算四窗口快照，且启动时仍强制校验账本完整性与水位。仅修改上述开关并按需回退批准镜像，禁止整份旧 env 覆盖生产配置。

**多设备授权与副机一次性增量补传**：`INCEPT_SYNC_DEVICE_ALLOWLIST` 支持逗号分隔的多个设备 UUID（如副机注册后追加其 UUID）。副机仅需补传某时间点之后的用量时，可使用 `Bind.ps1 -Since 2026-12-01` 或 `node dist/agent.mjs run-once --since 2026-12-01`，传完即退出而无需常驻后台。

## 4. Sync SQLite Schema 回退

若生产数据库已升级至 schema 3 而需退回仅支持写 schema 2 的旧镜像，**严禁只降镜像**（旧代码可读 `status`，但写入会以 `SCHEMA_VERSION_MISMATCH` 失败关闭）：

1. 停止 `app` 与 `sync-gateway`（保留 PostgreSQL 与 Caddy）。
2. 先用 `production-sync-backup.mjs` 对当前 schema-3 状态做一致备份。
3. 使用 SQLite backup API 恢复最近一份 schema-2 备份（含一致 WAL/SHM 状态）。
4. 锁定上一兼容镜像、切回对应 release 后启动服务，验证 `/api/health/ready`、`sync-maintenance status` 与 `/api/dashboard/usage?range=7d`。
5. 未来 schema 演进遵循 expand/contract，不与破坏性变更同版发布。

### Windows Agent C1 状态库升级与回滚

旧版 Agent（含 `lineage` / `heads` / `scope_tokens`）升级至 C1（`scope_anchor` + `receipts.seq`）时：

1. **先停旧进程**：运行 `Stop.ps1` 并退出系统托盘，确认旧 daemon 已释放 `state.db`（否则迁移将以 `C1_MIGRATION_BUSY_STOP_AGENT` 拒绝，绝不在有并发写者时改库；`status` / `pause` 等只读或控制命令也不会隐式触发迁移）。
2. **启动新版单实例**：运行 `run-once` 或 `Start.ps1`。Agent 持实例锁与 `state.db.c1.lock` 后自动执行 `PRAGMA locking_mode=EXCLUSIVE` → `wal_checkpoint(TRUNCATE)` → `VACUUM INTO state.db.pre-c1-<timestamp>.bak` → 全表内容 SHA-256 校验 → 原子替换。
3. **回滚**：停止新版 Agent，用同目录的 `state.db.pre-c1-<timestamp>.bak` 覆盖 `state.db`（清理残留 `-wal`/`-shm`），切回旧版发布包并验证 `status`。

## 5. 版本化参考计价运维与空目录重建

计价规则与口径见 [Dashboard 契约](../../packages/dashboard/CONTRACT.md)。生产通过 `INCEPT_BILLING_PRICING_ROOT=/data/dashboard/pricing` 持久化，并由 `incept-pricing.{service,timer}` 定时触发（与备份共用互斥锁）。

- **日常命令（由维护 bundle 执行）**：
  - `pricing-run`：拉取并核验缺价候选；无 `policy.json` 预授权时全部进入人工确认。
  - `pricing-policy`：设置或撤销 Owner 预授权策略。
  - `pricing-publish --preview` → Owner 携带 `--review-digest` 原子发布新 generation。
  - `pricing-rollback --release=<id>`：在当前账本上按指定旧规则生成新投影，不删改历史账本。
- **必须备份的恢复输入**：`active.json`、完整 `releases/` 清单、费率/映射/人工证据/策略、各发布引用的算法 bundle 及哈希、对应账本一致副本。（计费 SQLite、checkpoint、上游缓存均可重建。）
- **无外网空目录重建**：
  1. 在隔离环境准备好归档的规则、证据、算法与账本副本；从 `active.json` 和 `releases/<id>.json` 读取发布 ID、算法名与冻结 `asOf`。
  2. 执行：
     ```sh
     node <pricing-root>/algorithms/<algorithm>.mjs pricing-rebuild \
       --root=<pricing-root> --source=<账本副本绝对路径> --as-of=<asOf>
     ```
  3. 核对逐成员金额、费率版本、日汇总、四窗口及公开 SSR/轮询一致性后，原子切换 generation。
