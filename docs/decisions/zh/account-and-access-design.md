# 账号与访问设计

> 2026-10-27 更新：早期主密钥登录已退役。当前 Owner 使用单账号密码 + TOTP；`INCEPT_AUTH_ENCRYPTION_KEY` 是凭据加密密钥，旧 `OWNER_ACCESS_SECRET` 不再使用。

## 状态

数据库模型、Principal 身份层、Owner 服务端认证、Pro 凭据签发/兑换及 Docs/Notes 访问检查均已实现。Owner 登录使用单账号密码 + TOTP；设置页提供共享码兑换、当前访问状态和退出。

## 目标

将本地优先的个人博客扩展为单 Owner、受控读者访问的网站，同时保持公开阅读简单。

## 内容访问

| 内容级别 | 读者 | 公开列表和搜索 |
| --- | --- | --- |
| `guest` | 所有人 | 可见 |
| `pro` | 有效临时授权持有者和 Owner | 对 Guest 隐藏 |
| `private` | 仅 Owner | 不对非 Owner 暴露 |

访问者身份与内容级别保持分离：

```text
guest viewer -> guest 内容
pro viewer   -> guest + pro 内容
owner        -> guest + pro + private 内容，以及内部操作
```

`owner` 是部署方控制的唯一站点所有者，不是多人管理角色。发布、归档、凭据操作和内部工具还需要服务端授权，不能把阅读权限等同于操作权限。

## 临时访问

两类授权都会创建 `pro` 会话，但身份语义不同：

1. **个人邀请链接**：每位受邀者使用一个随机 bearer 链接，绑定一个持久 `invited` Principal，可在多个设备兑换。撤销 Principal 会使该用户的会话和专属邀请授权失效。
2. **共享访问码**：面向一组受信任读者的长期共享码。每次确认兑换创建独立 `anonymous` Principal 和会话。撤销共享授权会使由它产生的所有会话失效，但保留审计历史。

授权记录只保存 token/code 哈希。撤销授权会使其所有活跃会话失效。

Bearer 链接被转发后不能证明现实身份。Principal 是访问身份，不是已验证用户账号；这符合初版个人站点边界。

### Principal、Grant 与 Session

```mermaid
flowchart TD
  A["邀请授权\n哈希 bearer 凭据"] -->|绑定| B["invited Principal"]
  A -->|按设备兑换| C["pro Session"]
  B -->|身份| C

  D["共享码授权\n哈希可复用码"] -->|新浏览器兑换| E["anonymous Principal"]
  D -->|创建| F["pro Session"]
  E -->|身份| F

  G["Owner 账号 + TOTP"] -->|创建| H["owner Session\n无 Principal 或 Grant"]

  B -->|撤销并使失效| A
  B -->|撤销并使失效| C
  D -->|撤销并使失效| F
```

## 安全边界

认证必须在服务端执行，不能只靠隐藏导航或边缘中间件。

受保护的 Owner 区域包括：

- `/[locale]/settings` 中 Owner 安全和管理部分
- `/[locale]/docs/import-preview/**`
- 导入预览确认及所有后续写入路由

内部受保护操作采用 not found 或要求认证的语义。Owner 使用 `OwnerAccount` 密码与 TOTP/恢复码、多因素认证、数据库中的随机会话令牌和安全 HttpOnly Cookie。可通过专门管理界面和 CLI 撤销 Owner 会话。

## 已实现数据模型

`User` 表服务内容所有权，导入器创建 `system` 用户；它不是认证身份。

Owner 身份是单个 `OwnerAccount`，使用密码 + TOTP；`INCEPT_AUTH_ENCRYPTION_KEY` 加密 Owner 凭据材料。数据库还包含 `AccessPrincipal`、`AccessGrant` 和 `AccessSession`。Grant 是哈希凭据，Principal 是可撤销访问身份，Session 是浏览器/设备绑定。只有 Principal 和 Grant 都保持有效时，Pro 会话才有效。

Docs 使用 `guest / pro / private`。应用代码通过 `getCurrentViewer()` 解析访问者，Docs/Notes 加载器分别执行内容访问级别检查。

## 暂缓决策

- 当 CLI 不再足够时，再定义 Grant 和 Principal 的浏览器管理界面。
- 需要按资源选择性分享时，再引入 `AccessEntitlement` 和 `restricted` 内容级别。
