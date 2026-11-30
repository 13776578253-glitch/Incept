# NLP 系列教程写作、校验与发布总规范（模块 0–1 复盘沉淀）

> 适用范围：`nlp-text-classification` 合集后续模块（模块 2、模块 3 及之后各篇）
>
> 沉淀依据：截至 2026-11-16 模块 0 与模块 1 审校、渲染排错、权限调整与上线发布全部约定

---

## 一、核心原则与内容边界

1. **以最新 NLP 学习路线 v3 为权威基线**：严格遵守各模块职责边界，保持**理论学习正文**与**独立工程实验项目（如超参搜索、完整训练脚手架）**分离。
2. **禁止跨模块完整重复推导**：
   - 前置模块已讲透的基础概念与公式，后续模块只用 1–2 句简短回顾 + 站内超链接承接，避免 Wiki 内容膨胀与维护双份推导。
   - 属于后续模块的推导若从原始草稿切出，必须先完整归档到 Git 跟踪文档，并建立「原始章节/公式编号 → 目标模块」映射表，确保**内容零丢失**。
   - 进行中的模块工作记录与已完成的拆分/暂存归档都放在本目录 `authoring/nlp-series/`，对应图片放在 `authoring/nlp-series/assets/`；本规范位于 `authoring/nlp-series/playbook-zh.md`。
   - 临时文件可放在 `.scratch/`，但最终归档素材与规范必须留在 Git 跟踪的 `authoring/` 目录。
3. **教学表达顺序（模块 0/1 审校定型）**：
   - 先用生活化直觉与小例子提出问题，再做具体数字手算示例，最后再抽象出数学公式与术语定义；禁止开篇直接堆砌未解释的抽象概念和成串公式。
   - 去除「模块 N：」前缀与聊天记录口吻，文章标题直接使用正式主题名称；正文各节只解决一个清晰问题并自然引出下一节；统一采用正式、简练的教材叙述语气（避免「有同学追问」「请牢牢记住」「切勿误认为」「仅用于演练」等口语或防御性表述，避免生硬的「并不等于」「而不是」句式）。
   - **禁止每篇机械重复 `# 开场：...` / `# Opening: ...`**：开篇一级标题应放在最前并随文章主题自然命名（例如 `# 概述：...`、`# 核心问题与全篇脉络`、`# 引言：...` 或直接切入主题的导语标题，英文版做对应自然翻译），避免千篇一律的模板前缀。
4. **固定正文 + 三附录结构**：
   - 每篇正文之后固定附三个附录：**附录 A（记号与公式索引）**、**附录 B（`高频易错点` / `Appendix B: Common Pitfalls`，基础篇可用最小代码对照）**、**附录 C（核心术语表）**；禁止在附录 B 标题中追加「与面试追问排查」或 `and Interview Checkpoints`。
   - **不再生成附录 D（自检练习与参考答案）**（模块 1 发布前已明确取消）。

---

## 二、标准工作流（四步走）

### 第一步：边界切分与素材归档
- 对照 v3 学习路线检查原始学习档案/草稿。进行中的模块工作记录输出（或更新）到 `authoring/nlp-series/`，例如当前 [模块 7 交接记录](handoff-m7.md)。
- 模块完成后，将拆分映射与暂存素材定稿到 `authoring/nlp-series/archive-mX.md`，相关图片放入 `authoring/nlp-series/assets/`；稳定规范继续维护在本目录。
- 前序模块 0–6 的拆分与暂存素材归档均已移动到 `authoring/nlp-series/` 根目录，图片均已移动到 `authoring/nlp-series/assets/`。核对前序归档是否有需要在本模块承接的暂存素材，历史承接记录包括：
  - 模块 2 曾承接（来自模块 1 归档 [archive-m1.md](archive-m1.md)）：SVM 与线性分类器直觉（`SVM-1`～`SVM-7`：决策边界、最大间隔、支持向量、软间隔 hinge、正则化系数 $C$、`LinearSVC` 与片段 C）。
  - 模块 3 曾承接（来自 [archive-m0.md](archive-m0.md) 与 [archive-m1.md](archive-m1.md) 归档）：两层网络、链式法则、反向传播、通用交叉熵、精确 `BCE`、`BCEWithLogitsLoss` 数值稳定性、`pos_weight` 加权公式与算例（`1.6-2`～`1.6-6`）。
  - 模块 8 待承接：系统概率校准检验。
  - 扩展阅读暂存（不强制进主线）：高维鞍点与局部最优。

### 第二步：先出中文审校稿（含 Mermaid 源码）
- 先输出可读的中文 `.md` 审校草稿，并在需要图示处嵌入 Mermaid 源码。
- 交由用户审阅并用外部工具（Codex/GPT Mermaid 预览组件）统一渲染为 **1280px 宽、浅橙圆角风格**的 PNG 配图，避免文字挤压、箭头遮挡或渲染器不识别问题。

### 第三步：合图 + 双语成品编写 + 强调二次标注
1. 将配图放入：
   - `.scratch/docs-renderer-qa/collection-zh/nlp-text-classification/assets/<slug>/`
   - `.scratch/docs-renderer-qa/collection-en/nlp-text-classification/assets/<slug>/`
2. 编写中英文正式 `.docs.md`（放在合集根目录，扁平命名如 `03-<slug>.docs.md`），替换 Mermaid 代码块为 `./assets/<slug>/01-*.png` 图片引用。
3. **强制执行「强调二次标注」**：
   - 正文写完并清理全部不支持语法后，单独跑一轮全篇 `==...==` 审计，删掉所有列表/表格/标题/随机词高亮，确保中英文高亮逐条 1:1 对称。
   - 在回复中一并输出本轮强调标注清单，便于快速人工复核。

### 第四步：本地校验 + 服务端预览（禁止擅自推代码）
1. 本地用项目内 `parseMarkdownLikeDocument`、`toMarkdownLikeDocsImportSource`、`resolveDocsImportPreviewLinks` 与 `KaTeX` 跑全量语法、锚点、图片、链接与双语对称检查，确认全部为 `0` 错误后删除临时检查脚本。
2. 通过 SSH/SCP 上传 `.scratch/docs-renderer-qa/collection-zh` 与 `collection-en` 至服务器，执行服务端脚本：
   - 先跑 `--dir nlp-text-classification --replace --dry-run` 校验零错误零警告；
   - 再跑 `--dir nlp-text-classification --replace` 生成最新双语 Import Preview URL（不主动覆盖正式文章）；
   - 运行完成后立即清理服务器临时目录（`/tmp/nlp-docs-import`、`/srv/incept/shared/tmp-nlp-import`）。
3. **部署约束**：除非用户明确要求部署上线，否则**不得擅自执行 `git push` 或重建/推送线上 Docker 应用容器**。

---

## 三、Incept `.docs.md` 渲染器硬约束清单

以下规则均根据项目源码（`apps/web/src/features/docs/importer/` 与 `shared/renderers/`）及线上预览实测总结，编写时必须一次到位：

| 语法/元素 | 允许方式 | 严禁写法（已知坑） |
| --- | --- | --- |
| 文档目录与 Frontmatter | 本系列约定在合集根目录平铺 `01-*.docs.md`, `02-*.docs.md`；用 `position: 1, 2...` 排序；`routeType: collectionArticle`、`kind: article`、`accessRole: private` | 本系列内使用嵌套多级文件夹；随意改已有 `documentKey` 或 `slug` |
| 文本强调 | 使用 `==高亮文本==`（仅限正文普通段落） | 使用 `**粗体**`、`*斜体*` 或任何 HTML 标签（如 `<details>`） |
| 有序/无序列表与引用（`1.` / `-` / `>`） | 纯文字条目，或包含 `$...$` 的简短数学列表 | 在任何列表/引用中使用 `==...==`（无 `$` 时解析器直接按纯文本输出 `==` 与 `` ` `` 原符！含 `code` 或超链接的要点直接改写为正文段落） |
| `:::callout` 提示框 | 仅放纯文本说明与直觉总结 | 在内写入 `$...$`、`$$...$$`、`` `code` ``、`==...==`、`[link](url)` 或 `- ` 列表 |
| `==...==` 高亮内部 | 纯文字短语 | 内部嵌套 `$...$`、`` `code` `` 或反斜杠 `\`（解析器不对 `==` 内部递归） |
| 数学公式 | `$$ ... \tag{Mx-yy} $$` 独立成块；行内 `$tex$` 贴紧两端字符 | 把展示公式塞进 callout；`$ ` 与 ` $` 留空格导致不识别 |
| 跨篇与公式链接 | 统一使用带语言前缀的站内路径：`[中文标题](/zh/docs/series/nlp-text-classification/<slug>)`、`[公式 M0-03](/zh/docs/series/nlp-text-classification/<slug>#eq-m0-03)`（英文对应 `/en/docs/series/...`） | 写 `./<slug>` 相对路径（在 `/import-preview/<draftId>` 下会解析错路由；用站内完整路径可由 `resolveDocsImportPreviewLinks` 在合集草稿内自动转为 `?article=<slug>#eq-...`） |

`nlp-text-classification` 选择扁平目录是本系列的内容组织约定，不是 Incept 导入器不支持嵌套合集。

---

## 四、强调标记（`==...==`）二次标注规则

每次成稿后执行二次审计时，逐条核对以下三条：

1. **位置白名单**：`==...==` 只准出现在**正文普通段落（Paragraph）**；列表（`1.` / `-`）、表格（`|...|`）、`:::callout`、引用（`>`）、标题（`#`–`####`）内保持 **`0` 处**。
2. **两类合法语义**（宁缺毋滥）：
   - **① 核心术语首次定义**：仅在某概念第一次正式下定义时标出（例如 `==词袋表示（Bag of Words, BoW）==`），后文复现不再重复标；前置模块已定义的术语（如模块 0 的 `Softmax`）不再标。
   - **② 关键直觉/结论锚点句**：每大节最多 `0–1` 句完整独立的机制对比或结论句（全篇通常控制在 4–6 句）。
3. **禁止标记的对象**：单个数字/百分比（如 `83%`）、普通动词（如 `忽略`）、残缺短语、表格单元格字段、重复强调的同一术语。

---

## 五、双语对称与上线前检查 Checklist

- [ ] **Git 归档**：进行中的模块工作记录位于 `authoring/nlp-series/`；已完成的超纲/后置素材、拆分映射表与暂存素材位于同目录，图片位于 `authoring/nlp-series/assets/`，无内容丢失；稳定规范为本目录的 `playbook-zh.md` / `playbook-en.md`。
- [ ] **Frontmatter**：`documentKey`、`slug`、`collectionKey`、`collectionSlug`、`position`、`accessRole: private` 中英文完全一致，标题不含「模块 X」前缀。
- [ ] **结构 1:1 对称**：中英文的 `sections`、`headings`、`tables`、编号公式数量与 `#eq-mx-yy` 编号、`codeBlocks`、`callouts`、`images` 路径与顺序、`==...==` 高亮数量（`paragraphMarkCount`）完全对齐。
- [ ] **零渲染瑕疵**：`issues = 0`、`katexFail = 0`、`missingImages = 0`、`mermaid = 0`、`badCallouts = 0`、`badMarks = 0`、`nonParagraphMarks = 0`、`rawListLeaks = 0`、`relativeCrossArticleLinks = 0`、`bold/italic/html = 0`。
- [ ] **双阶段预览**：服务端 `--replace --dry-run` 与 `--replace` 均输出 `Errors: 0, Warnings: 0`，图片复用或上传正常，服务端临时目录已删除，Preview URL 已提交站长在 Owner 会话中验收确认。
