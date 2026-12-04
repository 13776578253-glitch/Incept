# Incept Sync Gateway

独立 Node 24 服务，承载已认证 Windows Sync Agent 的 WSS 出站连接，向设备下发 `sync_now(jobId)` 并向 Web 提供在线状态与踢线 RPC。Job 持久存于 PostgreSQL；连接表仅表达当前活跃 socket，不从历史 `lastSeen` 推断在线。

## 构建与运行

```powershell
node packages/dashboard/tools/build-runtime.mjs
node apps/sync-agent/tools/build.mjs
node apps/sync-gateway/tools/build.mjs
```

生产环境通过 Docker Compose `sync` profile 启动（当 `INCEPT_SYNC_REMOTE_ENABLED=1` 时由 `deployment/compose.sh` 自动启用），无宿主机公开端口，仅经 Caddy 的 `/api/sync/ws` 暴露公网 WSS；Web `/api/internal/sync*`、Gateway `/rpc/*` 与 `/healthz*` 在 Caddy 层直接返回 `404`。运维、密钥轮换与紧急降级见 [Sync 与参考计价运维](../../docs/runbooks/sync-operations.md)。

## 关键环境变量

| 变量 | 用途 |
| :--- | :--- |
| `INCEPT_SYNC_ENABLED` | 启用 Agent HTTPS 上传入口（`1`） |
| `INCEPT_SYNC_REMOTE_ENABLED` | 启用 Owner 远程 Job、设备在线态与内部 HMAC RPC（`1`） |
| `INCEPT_SYNC_DATABASE_FILE` | Sync v2 SQLite 绝对路径（默认 `/data/sync/v2.db`） |
| `INCEPT_SYNC_READ_MODE` | `v1 \| v2`（`v2` 配合 `INCEPT_SYNC_TRUSTED_MODE=1` 在停写时仍可读已发布快照） |
| `INCEPT_SYNC_RPC_KEY` | Web 与 Gateway 共享的只读随机密钥（≥ 32 字节 hex，与 Device Token 独立） |
| `INCEPT_SYNC_GATEWAY_INTERNAL_URL` | Web 访问 Gateway 的容器内网地址 |
| `INCEPT_SYNC_WEB_INTERNAL_URL` | Gateway 反向回调 Web 鉴权的内网地址 |
| `INCEPT_GATEWAY_HOST` / `PORT` | 监听地址（默认 `127.0.0.1:3101`，容器网显式设为 `0.0.0.0`） |
| `INCEPT_SYNC_POLL_MS` | 云端页面轮询间隔（`300000`–`600000`，默认 `300000`） |

## 协议与安全边界

- **连接鉴权**：设备 Token 仅经 TLS 首个受限 `auth` 消息发送，由 Gateway 经 HMAC 私有 RPC 回调 Web 验签。默认 30 秒心跳、5 秒首次认证超时、单消息 ≤ 4 KiB、上限 100 连接、发送缓冲 ≤ 16 KiB；未授权、凭据轮换/吊销或非白名单消息立即断连。
- **内部 RPC**：Web ↔ Gateway 双向请求均绑定方法、路径、body digest、时间戳与随机 nonce 的 HMAC，30 秒时间窗 + 有界重放缓存。
- **远程刷新语义**：在线 Job TTL 180 秒，同设备在途任务合并、12 次/分钟限额；离线 Job 立即终止。服务端仅在核验 committed receipt、lineage 摘要与新 revision 后才标记成功。

## 本地隔离联调与测试

`compose.isolated.yml` 为本地独立联调样例，禁止混入生产 `.env` 或修改生产编排：

```powershell
pnpm --filter @incept/sync-gateway test
pnpm --filter @incept/sync-gateway typecheck
```
