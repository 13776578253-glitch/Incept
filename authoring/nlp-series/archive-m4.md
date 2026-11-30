# 模块 4 资料合并、去重拆分与暂存归档清单

**日期**：2026-11-16
**目标成品**：合集 `nlp-text-classification` 第 5 篇（`position: 5`，`documentKey: nlp-m4-word-embeddings-and-word2vec`，`slug: word-embeddings-and-word2vec`）
- 中文成品（`.docs.md`）：`.scratch/docs-renderer-qa/collection-zh/nlp-text-classification/05-word-embeddings-and-word2vec.docs.md`
- 英文成品（`.docs.md`）：`.scratch/docs-renderer-qa/collection-en/nlp-text-classification/05-word-embeddings-and-word2vec.docs.md`
- 成品标题（ZH）：`词嵌入与 Word2Vec：从离散查表、上下文自监督到冻结与微调`
- 成品标题（EN）：`Word Embeddings and Word2Vec: From Dense Lookup and Context Self-Supervision to Freezing and Fine-Tuning`
- 站内双语路径：
  - `/zh/docs/series/nlp-text-classification/word-embeddings-and-word2vec`
  - `/en/docs/series/nlp-text-classification/word-embeddings-and-word2vec`

---

## 一、输入来源与承接边界

1. **模块 3 暂存债务（已全部承接兑现）**（[archive-m3.md](archive-m3.md#L127-L130)）
   - 预习图 [09-embedding-lookup-preview.png](assets/nlp-m3-archive/09-embedding-lookup-preview.png) 的四词查表骨架（`cat, dog, car, apple`）及两道遗留自检题：「为什么 100 维就能区分 10,000 个词而不必一词一维」「为什么随机初始化下 `cat` 与 `dog` 不会天然比 `car` 更接近」，已在第 1.1–1.2 节系统展开与解答。
2. **模块 4 交接包（`.scratch/docs-renderer-qa/m4-gemini-handoff/`）**
   - 主体源文档：`NLP_模块4_Embedding与Word2Vec_完整归档_2026-11-16.md`（1–931 行，含 `4.1–4.6`、第 `7` 章现代 LLM 训练概念映射、`F4.1-1`–`F4.6-2`、`C4-01`–`C4-10`、`R1–R4`）
   - 20 张配图（13 张清理后静态 PNG + 7 张 Codex Mermaid 渲染 PNG）全部并入正文对应小节。

---

## 二、20 张配图映射表

| 原交接包路径 | 成品相对路径（中英文共用） | 正文小节位置 |
| --- | --- | --- |
| `assets/mermaid/14-embedding-knowledge-map.png` | `./assets/word-embeddings-and-word2vec/14-embedding-knowledge-map.png` | 开场 |
| `assets/11_module4_map.png` | `./assets/word-embeddings-and-word2vec/11-module4-map.png` | 开场 |
| `assets/01_onehot_vs_embedding.png` | `./assets/word-embeddings-and-word2vec/01-onehot-vs-embedding.png` | 1.1 |
| `assets/13_embedding_geometry.png` | `./assets/word-embeddings-and-word2vec/13-embedding-geometry.png` | 1.1 |
| `assets/02_embedding_matrix_lookup.png` | `./assets/word-embeddings-and-word2vec/02-embedding-matrix-lookup.png` | 1.2 |
| `assets/mermaid/15-embedding-gradient-update.png` | `./assets/word-embeddings-and-word2vec/15-embedding-gradient-update.png` | 2.1 |
| `assets/03_embedding_gradient.png` | `./assets/word-embeddings-and-word2vec/03-embedding-gradient.png` | 2.2 |
| `assets/04_context_window.png` | `./assets/word-embeddings-and-word2vec/04-context-window.png` | 3.2 |
| `assets/05_cooccurrence_matrix.png` | `./assets/word-embeddings-and-word2vec/05-cooccurrence-matrix.png` | 3.2 |
| `assets/mermaid/16-context-prediction-training.png` | `./assets/word-embeddings-and-word2vec/16-context-prediction-training.png` | 3.2 |
| `assets/mermaid/17-cbow-vs-skipgram-objectives.png` | `./assets/word-embeddings-and-word2vec/17-cbow-vs-skipgram-objectives.png` | 4.1 |
| `assets/06_cbow_vs_skipgram.png` | `./assets/word-embeddings-and-word2vec/06-cbow-vs-skipgram.png` | 4.1 |
| `assets/07_cbow_skipgram_training.png` | `./assets/word-embeddings-and-word2vec/07-cbow-skipgram-training.png` | 4.1 |
| `assets/08_pretrain_freeze_finetune.png` | `./assets/word-embeddings-and-word2vec/08-pretrain-freeze-finetune.png` | 5.1 |
| `assets/mermaid/18-embedding-initialization-and-training.png` | `./assets/word-embeddings-and-word2vec/18-embedding-initialization-and-training.png` | 5.1 |
| `assets/09_vocab_overlap.png` | `./assets/word-embeddings-and-word2vec/09-vocab-overlap.png` | 6.1 |
| `assets/mermaid/19-oov-and-pretrained-coverage.png` | `./assets/word-embeddings-and-word2vec/19-oov-and-pretrained-coverage.png` | 6.1 |
| `assets/10_oov_resolution.png` | `./assets/word-embeddings-and-word2vec/10-oov-resolution.png` | 6.1 |
| `assets/mermaid/20-llm-pretraining-and-posttraining.png` | `./assets/word-embeddings-and-word2vec/20-llm-pretraining-and-posttraining.png` | 7.1 |
| `assets/12_llm_pre_posttraining.png` | `./assets/word-embeddings-and-word2vec/12-llm-pre-posttraining.png` | 7.2 |

---

## 三、去重链接边界

1. **站内链接承接前置章节，不重复完整推导**
   - 欧氏距离、点积与矩阵形状：链回 [数学与计算基础](/zh/docs/series/nlp-text-classification/ml-math-foundations)。
   - Token ID、词表划分与 OOV 数据隔离：链回 [NLP 任务基础](/zh/docs/series/nlp-text-classification/nlp-task-foundations)。
   - 线性分类分数与监督更新：链回 [监督学习与线性分类器](/zh/docs/series/nlp-text-classification/supervised-linear-classifiers)。
   - 链式法则、BCE 对 Logit 梯度 $p-y$ 与 SGD 更新模板：链回 [神经网络与反向传播](/zh/docs/series/nlp-text-classification/neural-network-training)（`#eq-m3-12`、`#eq-m3-22`）。

---

## 四、已从公开发布稿移除、保留在本归档的内容（零丢失备份）

### 4.1 对话验收纠错与习惯记录（原第 4.x.6、第 8 章）

- **C4-01**：「128 维可以映射所有单词」→ 纠正为 `10,000` 个词占 `10,000` 行，每词 `128` 维特征向量（`128` 列）。
- **C4-02**：`One-hot` 乘矩阵 `E` 按列相乘等价于直接取出 `1` 所在行。
- **C4-03**：`Loss` 标量误差 vs 梯度导数方向（承接前篇）。
- **C4-04**：语料共现统计向量不随单次预测错误改动，被反向传播修改的是 `Embedding` 参数表。
- **C4-05 / C4-06**：静态词嵌入同 ID 在同一权重状态查表得同一行；「静态」指映射不随上下文实时改变，而非训练时永久冻结。
- **C4-07**：`Word2Vec` 不消费人工情绪标签，监督信号来自上下文共现自构造。
- **C4-08**：预训练+冻结与预训练+微调可以从完全相同的初始权重 $E_0$ 起步。
- **C4-09**：下游词表有 `sad` 而 Word2Vec 缺失时，保留独立 Token ID 并随机初始化（非映射 `<UNK>`）。
- **C4-10**：窗口为 2 时，`The little cat drinks fresh milk` 中 `cat` 左侧第二词 `The` 在窗口内。
- **教学偏好**：第 4.4 节后确认后续验收以选择题/反例判断/条件辨析为主，减少重复机械笔答。

### 4.2 原第 7.3 节未核验商业模型对话背景记录

- 原文第 7.3 节提到用户在对话中曾以假想商业产品（`GPT-6 Astra / Sol`）定价与排名讨论「共享预训练检查点后训练分叉」「同家族不同规模」「教师—学生蒸馏」三种假设，并明确标示「未对外部产品内部参数、血缘和商业定价做事实核查，不沉淀为真实模型档案」。公开发布教材已将这三种通用架构假设完整提炼至第 7.2 节，商业型号猜想名称留档于此，不混入技术正文。

### 4.3 原第 11 章综合自测选择题（R1–R4，按系列规范不带附录 D）

1. **R1（多选）** 关于 Embedding：`V=5000, d=64` 则矩阵有 5000 行 64 列（A）；同批两次出现的 Token 梯度可累积到同一参数行（C）。答案：**AC**。
2. **R2（多选）** 关于 Word2Vec：CBOW 用上下文预测中心词（A）；Skip-gram 用中心词预测上下文（B）；上下文共现规律提供自监督训练信号（D）。答案：**ABD**。
3. **R3（多选）** 关于 E5：预训练+微调与预训练+冻结可共享同一初始 $E_0$（A）；冻结 Embedding 时分类层仍可学习（B）。答案：**AB**。
4. **R4（多选）** 关于 OOV：下游有 ID 但 Word2Vec 无向量时保留 ID 并独立初始化（A）；过度文本规范化可能损失情绪强度（C）；常规评估仅用训练集建词表并固定映射验证与测试（D）。答案：**ACD**。

### 4.4 下一步交接（模块 5：TextCNN 与 Embedding 对照）

- `模块5_新对话交接提示词.txt` 保留在 `.scratch/docs-renderer-qa/m4-gemini-handoff/`，后续专题衔接 **E2（TextCNN + 随机 Embedding）** 与 **E5（随机 / Word2Vec 微调 / Word2Vec 冻结公平消融对照）**，重点讲解卷积滑动窗口、多尺寸卷积核捕获局部 n-gram 与池化汇聚。
