# 备份增强、Docs 元数据编辑与同步鉴权后续

2026-11-27，UTC+8。本文补记两个在后续模态框和运维收尾之前落地的主线提交。

## `8d7e743`：离机备份和本机副本

- 增强 Restic 离机备份的去重、保留和失败处理。
- 增加服务端三备份队列及 `scripts/production-backup-prune.mjs`。
- 新增 `scripts/production-backup-pull.mjs` 和 `scripts/install-local-backup-task.ps1`，支持将已验证离机副本定期拉取到本机。
- 相关自动化覆盖位于 `scripts/production-backup-{prune,pull}.test.mjs` 和 `production-offsite.test.mjs`。

上述能力是代码和运维入口，不等于所有目标机均已安装定时任务；实际安装、接收路径和恢复验收应在生产运维清单中单独记录。

## `d128e3c`：Docs 元数据和同步刷新

- 新增 Docs 标题、角色等元数据的 Owner 编辑接口与设置页入口。
- 新增 `packages/db/src/docs/metadata.ts`，并补充路由和界面回归测试。
- 同步刷新取消额外 TOTP 门槛，保留当前源码中的 Owner 会话、同源和其他安全校验；不能用本记录推断其他敏感操作也取消近期验证。

后续 `ac6a37d` 将部分行内编辑体验替换为模态框并加入本地开发 Owner 会话，见 `docs/finish-task/2026-11-27-docs-settings-dev-owner-and-sync-recovery.md`。本文不重复其验证记录，也不声明额外生产发布。
