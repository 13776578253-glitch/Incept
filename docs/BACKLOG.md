# Code Backlog

本文件仅记录当前未完成的源码级 TODO 与待裁定技术项。

## 维护规则

- 完成后**直接删除对应条目**，不再在源码中保留 `history:` 墓碑注释。
- `Active` 表示待办实现；`Deferred` 表示有意延后；`Review` 表示动代码前需先拍板取舍。
- 不要把已完结任务流水账或泛泛产品畅想写入本文件。

## Active

### B-03 Nested Docs Outline
- Source: `apps/web/src/features/docs/importer/parsers/markdown-like/document/blocks/index.ts`
- `#` 创建 section，`##`–`####` 已解析为正文标题；剩余待办是将正文标题映射到嵌套的 `On this page` 大纲，且不破坏现有 section ID 与语法。

### B-04 Markdown-like Checklist Expansion
- Source: `apps/web/src/features/docs/importer/parsers/markdown-like/document/state.ts`
- 决定是否支持多行/嵌套 checklist 语法，并补齐正反用例、行号报错与契约文档。

### B-11 Collection Folder Depth Limit Only Warns
- Source: `apps/web/src/features/docs/importer/collection-directory.ts`
- 超过三层的目录目前只报 warning 仍继续递归；需裁定直接拒绝或安全截断，禁止静默导入残缺目录树。

### B-12 Directory Import Requires An Overridden Position
- Source: `apps/web/src/features/docs/importer/validation.ts`
- 目录导入要求显式整数 `meta.position`，但数字目录前缀随后会覆盖它；需移除冗余校验或明确保留原因。

### B-14 Cross-Locale Collection Replace Shares Node Keys
- Source: `packages/db/src/docs/import.ts`
- `nodeKey` 跨语言共享，单语种 `--replace` 缩减目录树时可能误停用另一语种仍需使用的节点。

### B-16 Music Player Remaining Controls
- Source: `packages/music/src/react/music-player/components/music-player-floating.tsx`
- `nextRequested` / `previousRequested` 缺少 UI 入口；默认倍速仍锁定 1x 而非读取偏好。

### B-18 Music Pipeline Follow-Ups
- Sources: `packages/music/src/cli/import.ts`, `packages/music/src/react/music-player/`, `packages/music/src/adapters/media-store.ts`
- 镜像复用每次全文件重算 SHA-256，导入耗时随曲库规模增长；悬浮播放器真实几何/拖拽仍需浏览器级验收。

### B-21 Web Music Authoring Follow-Ups
- Sources: `packages/music/src/application/`, `packages/music/src/adapters/`, `packages/music/src/react/settings/`
- `pnpm music:cleanup --apply` 依赖操作者保证无并发写入者且不清理中断的 `.upload.tmp`；编辑为后写胜出无并发锁；管理读无分页（数百首以上需分页）。

### B-22 Music Metadata Recognition
- Sources: `packages/music/src/adapters/audio-inspection.ts`, `packages/music/src/cli/import.ts`
- 改进缺失歌手及标题粘连歌手的识别（需可审核、opt-in），并决定未使用的 title/artist PATCH 字段是否保留。

### B-23 Same-Song Detection Beyond Exact Bytes
- Sources: `packages/music/src/adapters/prisma/upload.ts`, `packages/music/src/domain/manifest-builder.ts`
- 目前仅按字节哈希去重，相似标题/时长仅提示不合并；若需音频指纹或清单同字节折叠需另立设计。

### B-24 Merge Rows Confirmed To Be One Song
- Sources: `packages/music/src/adapters/prisma/upload.ts`, `packages/music/src/react/settings/`
- 人工确认合并曲目行（保留主行、合并曲库归属、孤儿媒体留给 `music:cleanup`），重复检测逻辑保持纯前端安全模块。

### B-25 Music Import-Boundary Lint
- Sources: `packages/music/tsconfig.src.json`, [packages/music/CONTRACT.md](../packages/music/CONTRACT.md)
- 以 ESLint 机械强制 `domain/ports` 纯净度、分层导入及宿主仅走 exports 接入。

### B-26 Account Section Contribution Primitive
- Sources: `apps/web/src/features/settings/account/`, `apps/web/src/features/settings/page/settings-page-content.tsx`
- 将设置页剩余特判的 account 分区迁入 `SettingsSectionContribution` 统一原语。

### B-27 New-Module Scaffold
- Sources: `packages/music/`, `apps/web/src/mount/`
- 沉淀标准 feature 包分层与挂载脚手架。

## Deferred

### B-07 Additional Code Palettes
- Source: `apps/web/src/features/docs/code-highlighting/palette.ts`
- 仅在明确 UX 需求下新增成对亮/暗 Shiki 配色方案。

### B-17 Unmanaged Collection Item Index
- Source: `packages/db/prisma/schema.prisma` (`DocsCollectionItem`)
- 数据库中存在未在 Prisma 声明的 `docs_collection_items_collectionId_idx`，需在独立迁移中决定删除或补声明。

### B-28 Roadmap Persistent Atlas Content
- Sources: [packages/roadmap/CONTRACT.md](../packages/roadmap/CONTRACT.md), `apps/web/src/features/atlas/atlas-registry.ts`
- 目前 Atlas 仍为静态目录；按项目持久化的 Atlas 内容与著述模型延后决策。

### B-30 Roadmap Entry Audit Trail
- Source: `packages/roadmap/src/react/roadmap-detail-modal.tsx`
- 是否将轻量时间戳活动流升级为独立 `RoadmapEntryActivity` 审计表，延后至真正需要协作审计时。

### B-31 Pricing Adapter Consolidation
- Sources: `packages/dashboard/src/adapters/local/pricing-commandcode.ts`, `pricing-schedule.ts`
- 在不改变版本化计价恢复契约的前提下，收敛 CommandCode 目录发现与峰谷策略（`pricing-temporary.ts` 已随服务端权威计价收口移除）。

### B-32 Model Quota Reset Cycle And Safe Probe Boundary
- Source: `apps/web/src/features/operations/`, Dashboard settings/domain
- 若未来恢复额度重置周期，应归属 Dashboard 低频设置，并先评估上游探测的账号/ToS 安全边界。

## Review

### B-15 Article Tag Contract Placeholder
- Sources: `apps/web/src/features/docs/shared/types.ts`, `packages/db/src/docs/types.ts`
- `tags?: string[]` 占位字段尚无表结构、查询与渲染，需决定落地或直接删除。

### B-33 `music:check-*` Compatibility Aliases
- Source: `package.json`
- 评估根脚本 `music:check-core` / `music:check-adapter` 在统一 `pnpm test` 下是否仍有保留价值。
