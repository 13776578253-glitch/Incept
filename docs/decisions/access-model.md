# 账号与三层访问模型

本契约约束横跨 `packages/db`、`apps/web` 及各内容域的访问身份与权限边界。

## 内容分级与角色映射

| 内容级别 | 可见读者 | 公开列表与搜索 |
| :--- | :--- | :--- |
| `guest` | 所有人 | 可见 |
| `pro` | 有效临时授权持有者与 Owner | 对 Guest 隐藏 |
| `private` | 仅 Owner | 不对非 Owner 暴露 |

访问者角色与内容级别解耦：

```text
guest -> guest
pro   -> guest + pro
owner -> guest + pro + private + 内部写入与管理操作
```

- 全站关闭开放注册；`owner` 是唯一站点所有者（`OwnerAccount`），不是多人管理角色。
- `User` 表仅用于内容作者归属（如导入器创建的 `system` 用户），**不是**认证身份。
- 阅读权限不等同于操作权限：发布、归档、导入、凭据与同步管理必须额外执行服务端 Owner 授权与同源校验。

## 认证与临时授权模型

```mermaid
flowchart TD
  A["个人邀请链接 (哈希 bearer)"] -->|绑定| B["invited Principal"]
  A -->|按设备兑换| C["pro Session"]
  B -->|身份| C

  D["共享访问码 (哈希可复用码)"] -->|每次兑换创建| E["anonymous Principal"]
  D -->|创建| F["pro Session"]
  E -->|身份| F

  G["Owner 账号密码 + TOTP"] -->|创建| H["owner Session"]

  B -->|撤销即失效| A & C
  D -->|撤销即失效| F
```

- **Owner 认证**：单账号密码（scrypt）+ TOTP（AES-256-GCM 加密存储，密钥为 `INCEPT_AUTH_ENCRYPTION_KEY`）+ 8 个一次性恢复码 + 受信任设备与限流风控。旧 `OWNER_ACCESS_SECRET` 已退役。
- **Pro 授权**：`AccessGrant` 只存 token/code 哈希；`AccessPrincipal` 为可撤销身份；`AccessSession` 为浏览器绑定会话。只有 Principal 与 Grant 均有效时，`pro` 会话才生效；撤销任一方立即使全部关联会话失效。

## 安全边界红线

- 认证与分级检查**必须在服务端执行**（通过 `getCurrentViewer()` 与各域 loader），严禁仅靠隐藏导航或边缘中间件兜底。
- 受保护的 Owner 路由（`/[locale]/docs/import-preview/**`、所有 `/api/internal/**` 及写入接口）对非 Owner 一律返回 `404` 或要求重新认证。
- 涉及凭据、授权、设备管理的敏感写入必须校验近期 TOTP 认证窗口（5 分钟）与同源请求。
- 账号初始化、锁死救援与本地免登配置见 [Owner 账号与锁死救援](../runbooks/owner-account-recovery.md)。
