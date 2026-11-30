# Docs Markdown-like 写作语法

本文描述当前 `.docs.md` 写作契约。完整操作步骤见 `docs/runbooks/zh/docs-content-import.md`；导入器的双语实现说明以 `apps/web/src/features/docs/importer/docs-push/README.md` 为准。

## 输入与发布链路

```text
.docs.md + 内容根目录内媒体
  -> Markdown-like parser
  -> DocsImportArticleSource
  -> validation / import draft
  -> Owner Preview
  -> Confirm
  -> PostgreSQL
```

`.docs.md` 是写作输入，不是数据库结构或最终渲染模型。真实文章与原始媒体位于 Git 之外；创建草稿不等于发布，只有 Owner 确认才写入正式数据。

## 内容根目录与媒体

在 `apps/web/.env.local` 配置绝对的 `DOCS_CONTENT_ROOT`。源文件和本地媒体必须位于该根目录内：

```text
content-root/
  article.docs.md
  assets/cover.png
  shared/diagram.png
```

本地图片可使用相对路径，并可引用根目录内的共享媒体：

```md
![架构图](./assets/cover.png "可选说明")
```

- 支持 `avif`、`gif`、`jpeg`、`jpg`、`png`、`webp`
- 导入器校验路径和内容哈希，将本地媒体映射到 `/_docs-media/<hash>.<ext>`
- 普通导入复制新媒体到 Git 忽略的本地预览镜像；`--dry-run` 不写草稿、数据库或媒体
- `http://` / `https://` 图片保持外链；禁止 `file://` 和离开内容根目录的路径

## Frontmatter

必填字段为 `locale`、`slug`、`title`、`summary`。新文章建议始终提供稳定的 `documentKey`，中英文版本共用该身份。

| 字段 | 当前契约 |
| --- | --- |
| `documentKey` | 可选的小写连字符稳定身份，用于关联 locale 版本 |
| `locale` | `en` 或 `zh` |
| `routeType` | 默认 `singleArticle`；合集文章为 `collectionArticle` |
| `slug` | 当前 locale 的路由 slug |
| `title` / `summary` / `eyebrow` | 页面与列表元数据 |
| `publishedAt` | 可选；省略时使用导入时间，首次发布历史保留该值 |
| `kind` | `article` / `reference` / `note`；note 进入 `/{locale}/notes/{slug}` |
| `layoutMode` | 单文章默认 `contentOnly`，也可为 `sidebar`；合集固定 `sidebar` |
| `accessRole` | `guest` / `pro` / `private`，默认 `guest` |
| `isListed` | 单文章默认 `true`；`false` 创建不公开列出的 Docs 内容 |
| `seoTitle` / `seoDescription` | 可选搜索元数据 |

合集文章还需要 `collectionKey`、`collectionSlug`、`collectionTitle` 和整数 `position`。同一 `documentKey` 的 locale 版本必须保持合集身份和位置一致；同一合集及其中文章使用相同 `accessRole`。

目录批次中，带连续数字前缀的 `.docs.md` 成为文章节点，带数字前缀的目录成为 folder；同级从 `01` 开始连续编号，folder 最多三层。`assets` 等无编号目录不进入导航树。移动文件不改变 `documentKey`。

## 正文结构

`#` 创建 Docs section，`##`–`####` 创建当前 section 内的正文标题。内容必须位于 section 中。

```md
# 概述

## 背景

普通段落包含 [链接](https://example.com)、`inline code`、==高亮== 和 ~~删除文字~~。
```

| 写法 | 结果 |
| --- | --- |
| 普通文本 | 段落；连续非空行合并 |
| `{paragraph variant=lead spacing=relaxed} 文本` | 带层级和间距的段落 |
| `- item` / `1. item` | 无序或有序列表 |
| `- [ ] item` / `- [x] item` | 单层级 Checklist |
| `> quote` | 引用；连续引用行合并 |
| `:::callout ...` | 提示框 |
| 代码围栏 | 带语言、caption 和 variant 的代码块 |
| `---` / `--- {variant=spacious}` | 分割线 |
| `![alt](src "caption")` | 图片块 |
| `:::html ...` | 沙箱 HTML / Canvas / Three.js 可视化 |

### 段落与行内语法

段落 `variant` 支持 `default`、`lead`、`muted`；`spacing` 支持 `default`、`relaxed`。

行内支持普通文字、链接、inline code、`==mark==`、`~~delete~~` 和 `$…$` 行内公式。Bold 和 italic Markdown 语法不受支持，解析器会报告源行而不是猜测转换。

### Callout

```md
:::callout tone=tip variant=soft title="写作提示"
放置一段需要从正文节奏中突出的简短说明。
:::
```

`tone` 为 `note`、`tip`、`attention`、`warning`、`meta`；`variant` 为 `default`、`soft`、`context`。Callout 当前不是通用嵌套容器，不要假定其中支持任意块或行内语法。

### 代码

````md
```ts variant=compact caption="示例"
export const answer = 42;
```
````

代码围栏保留源文本；高亮、亮暗主题和护眼配色由 Docs 渲染器处理。

### 数学与表格

行内公式使用 `$…$`，可用于段落、列表、引用、正文标题和表格单元格。

展示公式以独立 `$$` 行开始和结束，可在关闭前使用 `\tag{M0-01}`。编号显示在公式右侧，并可通过 `#eq-m0-01` 链接。tag 允许字母、数字、点和连字符，在同一文章内忽略大小写保持唯一。

表格每行以 `|` 开始和结束，包含表头和每列至少三个连字符的分隔行。`:---`、`:---:`、`---:` 控制对齐；未显式指定的列居中。每个数据行必须具有相同列数，空单元格也保留分隔符。普通文本中的字面值竖线写成 `\|`；公式和 inline code 内的竖线留在单元格中。

### HTML 可视化

````md
:::html title="Orbiting Cube" height="420" caption="交互示例"
<!doctype html>
<html><body><canvas id="scene"></canvas></body></html>
:::
````

也可引用同目录或同级 `assets/` 内的 `.html` / `.htm`：

```md
:::html src="./scene.html" height="380" caption="本地可视化" :::
```

- 参数为 `title`、`height`、`caption`、`src`；height 为 120–1200 的整数，默认 380，可带 `px`
- 内联正文与 `src` 互斥，必须二选一且非空；UTF-8 最大 512 KB，`src` 不得离开内容根目录
- 使用 `<iframe sandbox="allow-scripts" loading="lazy" referrerPolicy="no-referrer">`，不启用 `allow-same-origin`
- 加载及主题变化时，宿主通过 `postMessage` 发送 `{ type: 'incept:theme', theme, accent }`

## 不支持的语法

解析器对以下语法给出带源行的错误，不做静默降级：

- `:::html` 之外的原始 HTML 标签
- Bold / italic Markdown
- 多行或嵌套 Checklist
- Heading attributes、list/checklist emphasis container、quote attribution
- 原生视频或第三方视频/embed；它们需要单独块契约

## 校验与确认

```powershell
pnpm docs:check-markdown-like
pnpm docs:check-media
pnpm docs:check-code-highlighting
pnpm docs:import --file <source> --dry-run
pnpm docs:import --dir <collection-directory> --dry-run
```

非 dry-run 目录导入会创建批次草稿并输出 Preview URL，仍不会直接发布。确认操作要求 Owner、有效草稿、同源和当前发布鉴权策略；普通 Owner 的合集确认不因旧文档而额外假定 TOTP。
