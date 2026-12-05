# Owner 账号与锁死救援

本手册覆盖 Owner 单账号的初始化、Aegis TOTP 绑定、登录审批、锁死重置及本地开发免登。账号入口：`/[locale]/settings?section=account`。

## 1. 凭据速查与加密边界

| 凭据 | 格式 / 来源 | 用途与生命周期 |
| :--- | :--- | :--- |
| Owner 密码 | ≥ 8 字符（scrypt 哈希存库） | 第一登录因子与敏感操作再认证 |
| 一次性设置码 | 终端签发，`SETUP-` 开头 | 首次绑定 TOTP 授权，20 分钟有效、单次消费 |
| TOTP 种子 | 站点绑定页生成（32 位 Base32） | 填入验证器 **密钥** 字段（AES-256-GCM 存库） |
| 6 位动态码 | Aegis 计算（HMAC-SHA-1 / 6 位 / 30s） | TOTP 验证与 5 分钟敏感操作窗口 |
| 独立授权码 | 已登录设备或终端签发，`OWNER-` 开头 | 新/未知设备登录批准，绑定该次请求、10 分钟单次消费 |
| 一次性恢复码 | 绑定或重置后显示，`REC-` 开头 | 每批 8 个，手机丢失时替代 TOTP |

> **关键依赖**：站点恢复除 PostgreSQL 账号数据外，**必须同时保留原 `INCEPT_AUTH_ENCRYPTION_KEY`**，否则已加密 TOTP 种子无法解密。切勿把 `SETUP-` 设置码当成 Base32 密钥填入 Aegis。

## 2. 本机初始化与状态检查

```powershell
# 查看当前账号与 TOTP 绑定状态
pwsh -NoProfile -File .\scripts\auth\owner-local.ps1 -Action Check

# 在交互终端查看本地加密包中的初始密码与设置码（禁止管道/重定向）
pwsh -NoProfile -File .\scripts\auth\owner-local.ps1 -Action Show

# 设置码过期但尚未绑定 TOTP 时续发 20 分钟设置码
pwsh -NoProfile -File .\scripts\auth\owner-local.ps1 -Action Refresh

# 全新环境初始化或显式重置本地 Owner
pwsh -NoProfile -File .\scripts\auth\owner-local.ps1 -Action Prepare -ConfirmReset
```

Aegis 手动添加条目参数：类型 `TOTP`、算法 `SHA-1`、位数 `6`、周期 `30 秒`、密钥填站点绑定页的 32 位 Base32 种子。确认动态码后立即妥善保存 **8 个恢复码** 及 **Aegis 加密 JSON 备份**。

## 3. 新设备独立授权与会话窗口

- **固定期限**：Owner 会话 `7 天`（不因活跃延长）、可信设备 `30 天`、敏感操作近期认证窗口 `5 分钟`（弹窗提交当前密码 + 新 6 位 TOTP 开启）。
- **风险限流**：10 分钟内 5 次失败触发风控升级或 10 分钟限流；不要反复刷新重试。
- **终端批准新设备登录**（当没有另一台已登录设备时）：
  ```powershell
  pnpm auth:owner approve --challenge '<网页显示的登录请求编号>'
  ```

## 4. 故障与锁死救援

### 场景 A：有 Aegis 加密备份（换手机）
在新手机导入 Aegis 加密 JSON 备份、校准设备自动时间后正常登录。若旧手机遗失，登录后立即重绑 TOTP 使旧种子失效，并更新恢复码与备份。

### 场景 B：无 Aegis 备份，但有站点恢复码（`REC-`）
1. 输入用户名密码 → TOTP 步骤点「使用恢复码」输入未使用的一枚 `REC-…` → 完成独立授权登录（会撤销旧会话与设备）。
2. 在 5 分钟近期认证窗口内立即重绑新 TOTP 种子并保存新一批 8 个恢复码（恢复码登录不会自动换种子，必须重绑）。

### 场景 C：手机丢失且恢复码不可用，或忘记密码（受控终端重置）
本地在源码根目录执行，生产经 SSH 进入对应 release 容器/环境执行：

```powershell
pnpm auth:owner status
pnpm auth:owner reset --username owner --confirm
# 若重置后 20 分钟设置码过期，单独补发：
pnpm auth:owner setup-code
```

重置会撤销全部旧会话、可信设备、挑战与许可，清除旧 TOTP/恢复码并递增凭据版本，保留全部业务内容与 Pro 授权。

### 场景 D：紧急吊销全部 Owner 会话

```powershell
pnpm auth:revoke-owner-sessions
```

## 5. 本地开发免重复登录

仅在本地开发态生效（受 `NODE_ENV=development`、`INCEPT_DEV_AUTO_OWNER=1`、loopback 数据库与真实数据库会话四重硬锁保护，生产不可达，且不绕过 5 分钟敏感操作 TOTP 校验）：

```powershell
pnpm auth:dev-owner           # 生成 365 天本地开发会话并写入 .env.local
pnpm auth:dev-owner --status  # 查看状态
pnpm auth:dev-owner --revoke  # 撤销并清理
```

若点击退出登录想临时恢复自动注入，访问 `GET /api/dev/owner-login`。
