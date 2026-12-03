# Docs 与 Notes 模块契约 (`apps/web/src/features/docs`)

## 发布链路与两阶段审核不变量

```text
DOCS_CONTENT_ROOT (.docs.md + 相对媒体)
  -> Markdown-like parser -> 校验与媒体哈希去重 -> 本地 Draft
  -> Owner Preview (/[locale]/docs/import-preview/[draftId])
  -> Owner Confirm (单事务写入 PostgreSQL)
```

- 真实文章与原始媒体始终位于 Git 仓库之外（由 `DOCS_CONTENT_ROOT` 指定）。
- CLI 导入仅生成草稿，**绝不直接发布**；`--dry-run` 不写草稿、数据库或媒体。只有 Owner 在受保护预览页确认后才写入正式数据。
- 本地媒体支持 `avif` / `gif` / `jpeg` / `jpg` / `png` / `webp`，经内容哈希映射至 `/_docs-media/<hash>.<ext>`；外链仅允许 `http://` / `https://`，禁止 `file://` 与逃逸出内容根目录的相对路径。

## 路由与集合语义

- **单文章**：`/{locale}/docs/[slug]`（`kind=note` 走 `/{locale}/notes/[slug]`），不显示左侧集合栏。
- **系列合集**：`/{locale}/docs/series/[collectionSlug]/[articleSlug]`，左侧边栏为集合内文章树，右侧边栏为当前文章 section 目录（两者职责不可混淆）。
- **首页展示**：首页同时列出集合与单文章；每个集合在首页只出现一次（点击进入首篇，不展开子文章），仅以图标区分集合与单文章。
- **访问分级**：同一集合及其下所有文章共享集合级 `accessRole`（`guest` / `pro` / `private`）；`/{locale}/docs/style-lab` 已永久退役，禁止恢复。

## `.docs.md` Frontmatter 与目录批次契约

必填字段：`locale`（`en` / `zh`）、`slug`、`title`、`summary`。跨语言同一篇文章共用小写连字符 `documentKey`。

| 字段 | 契约 |
| :--- | :--- |
| `routeType` | 默认 `singleArticle`；合集文章为 `collectionArticle` |
| `kind` | `article` / `reference` / `note` |
| `layoutMode` | 单文章默认 `contentOnly`（可选 `sidebar`）；合集固定 `sidebar` |
| `accessRole` | `guest`（默认） / `pro` / `private` |
| `isListed` | 单文章默认 `true`；`false` 不进公开列表 |
| `publishedAt` / `eyebrow` / `seoTitle` / `seoDescription` | 可选；`publishedAt` 省略时取导入时间并保留首次发布历史 |
| 合集必填 | `collectionKey`、`collectionSlug`、`collectionTitle`、整数 `position`（同 `documentKey` 跨语言须一致） |

目录批次导入（`--dir`）：带连续数字前缀（同级从 `01` 递增）的 `.docs.md` 为文章节点、目录为 folder（最多 3 层），无编号目录（如 `assets`）不进导航树；移动文件不改变 `documentKey`。

## Block v1 阅读与语法边界

正文层次严格锁定为 `page -> sections[] -> blocks[]`：`#` 创建页面级 section（不落为 block），`##`–`####` 为 section 内正文 `heading` block，所有内容必须位于 section 内。

- **已批准的 Block 类型**：`heading`、`paragraph`（`variant: default|lead|muted`、`spacing: default|relaxed`）、`list`、`checklist`（单层）、`callout`（`tone: note|tip|attention|warning|meta`，`variant: default|soft|context`，不支持任意嵌套）、`quote`、`divider`、`code`（保留源码，由 Shiki 渲染高亮）、`image`（独立块，不入行内）、`table`（`|` 首尾对齐，未指定默认居中，字面竖线 `\|`）、`equation`（独立 `$$` 行，`\tag{...}` 唯一编号并锚定 `#eq-...`）、`html`（`:::html` 沙箱可视化）。
- **已批准的 Paragraph Inline**：`text`、`link`、`inlineCode`、`==mark==`、`~~delete~~`、`$...$` 行内公式。
- **HTML 沙箱红线**：`:::html` 支持内联或内容根目录内 `src`（互斥、UTF-8 ≤ 512 KB、`height` 120–1200 默认 380），固定 `<iframe sandbox="allow-scripts" loading="lazy" referrerPolicy="no-referrer">`，**严禁启用 `allow-same-origin`**；宿主通过 `postMessage({ type: 'incept:theme', theme, accent })` 同步主题。
- **明确拒绝（带源行报错，不做静默降级）**：`:::html` 外的原始 HTML、Bold/Italic Markdown 语法、多行或嵌套 Checklist、原生视频/第三方 embed。
- **职责分层**：`block-system/` 定义 schema/preset/catalog，`shared/renderers/` 负责块渲染，`shared/components/` 拼装页面壳层。
