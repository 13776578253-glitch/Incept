# Sync SQLite schema 回退演练

本手册处理生产 `sync/v4.db` 已升级到 schema 3、而目标镜像只支持写 schema 2 的失败发布。

## 规则

不要只回退镜像。Schema-2 代码可以在 `status` 中读取 schema-3 数据库，但写入会以 `SCHEMA_VERSION_MISMATCH` 失败关闭。代码回退必须选择兼容镜像，或恢复 schema-2 数据库备份。

## 已验证演练（2026-10-28，隔离副本）

- Schema-2 备份：`/srv/incept/backups/phase0b-repair-20261028T061500Z/v4.db`，revision 869、schema 2。
- 旧镜像 `sha256:9f0d…`：
  - schema-2 副本的 `status` 和 `maintain` 通过，并完成 checkpoint。
  - schema-3 副本的 `status` 为只读可用；`maintain` 拒绝写入。
- 当时当前镜像 `sha256:51e38a56…`：可将 schema-2 副本迁到 schema 3，revision 不变，并可读取生产 schema 3。

## 回退步骤

1. 停止 `app` 和 `sync-gateway`，保留 PostgreSQL 和 Caddy。
2. 如果需要保留写入，先对最终 schema-3 状态做一致备份。
3. 使用 SQLite backup API 恢复最近 schema-2 的 `v4.db` 及其 WAL/SHM，不能只复制活跃 `.db`。
4. 在私有 env 中固定上一兼容应用镜像，将 `current` 指回对应 release，再启动 app/gateway/proxy。
5. 验证 `/api/health/ready`、`sync-maintenance status`、`/api/dashboard/usage?range=7d` 和幂等 `maintain`。
6. 如果验证失败，停止旧镜像并恢复 schema-3 备份；不要让两个镜像同时写同一个文件。

## 后续兼容

使用 expand/contract：先发布可读写 schema 2 和 3 的版本，再迁移，回退窗口结束后才删除 schema 2 支持。不要在首次 schema-3 发布的同一版本中叠加破坏性 schema 变更。
