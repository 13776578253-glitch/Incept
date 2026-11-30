# 模块 5 资料合并、去重拆分与暂存归档清单

**日期**：2026-11-17
**目标成品**：合集 `nlp-text-classification` 第 6 篇（`position: 6`，`documentKey: nlp-m5-textcnn-and-embedding-comparison`，`slug: textcnn-and-embedding-comparison`）
- 中文成品（`.docs.md`）：`.scratch/docs-renderer-qa/collection-zh/nlp-text-classification/06-textcnn-and-embedding-comparison.docs.md`
- 英文成品（`.docs.md`）：`.scratch/docs-renderer-qa/collection-en/nlp-text-classification/06-textcnn-and-embedding-comparison.docs.md`
- 成品标题（ZH）：`TextCNN 与 Embedding 对照：从局部卷积窗口、全局池化到公平消融实验`
- 成品标题（EN）：`TextCNN and Embedding Strategies: From Local Convolution Windows and Global Pooling to Fair Ablation Experiments`
- 站内双语路径：
  - `/zh/docs/series/nlp-text-classification/textcnn-and-embedding-comparison`
  - `/en/docs/series/nlp-text-classification/textcnn-and-embedding-comparison`

---

## 一、输入来源与承接边界

1. **模块 4 暂存债务（已全部承接兑现）**（[archive-m4.md](archive-m4.md#L88-L90)）
   - 承接 **E2（TextCNN + 随机可训练 Embedding）** 与 **E5（随机可训练 / Word2Vec 微调 / Word2Vec 冻结公平消融对照）** 完整理论讲解，系统展开滑动卷积窗口、共享核权重、多宽度通道拼接、逐通道全局最大池化、多标签训练与推理分叉、`OOV` 双词表冻结陷阱与实验控制边界。
2. **模块 5 交接包（`.scratch/docs-renderer-qa/m5-gemini-handoff/`）**
   - 主体源文档：`NLP_模块5_TextCNN与Embedding对照_完整学习归档_2026-11-17.md`（1–1061 行，含 `0.1–0.3`、`1.1–1.4`、`5.1–5.6`、图像与文本卷积拓展对照、`5.0-1`–`5.6-3` 公式、10 组高频误区及 6 节完整验收记录）。
   - 16 张正文教学配图（11 张清理后静态 PNG `01..11` + 5 张 Codex Mermaid 渲染 PNG `13..17`）全部并入公开发布教材；`12_acceptance_history.png`（验收分数总览图）归档至 [12-acceptance-history.png](assets/nlp-m5-archive/12-acceptance-history.png)。

---

## 二、17 张配图映射表

| 原交接包路径 | 成品 / 归档相对路径 | 用途位置 |
| --- | --- | --- |
| `assets/01_textcnn_full_pipeline.png` | `./assets/textcnn-and-embedding-comparison/01-textcnn-full-pipeline.png` | 开篇导语 |
| `assets/mermaid/13-textcnn-multilabel-pipeline.png` | `./assets/textcnn-and-embedding-comparison/13-textcnn-multilabel-pipeline.png` | 开篇导语 |
| `assets/02_word_order_and_convolution.png` | `./assets/textcnn-and-embedding-comparison/02-word-order-and-convolution.png` | 1.1 |
| `assets/mermaid/14-textcnn-gradient-flow.png` | `./assets/textcnn-and-embedding-comparison/14-textcnn-gradient-flow.png` | 1.2 |
| `assets/03_shared_kernel_sliding.png` | `./assets/textcnn-and-embedding-comparison/03-shared-kernel-sliding.png` | 3.2 |
| `assets/10_cnn_text_vs_image.png` | `./assets/textcnn-and-embedding-comparison/10-cnn-text-vs-image.png` | 3.3 |
| `assets/05_global_max_pooling.png` | `./assets/textcnn-and-embedding-comparison/05-global-max-pooling.png` | 4.1 |
| `assets/mermaid/15-textcnn-global-max-pooling.png` | `./assets/textcnn-and-embedding-comparison/15-textcnn-global-max-pooling.png` | 4.1 |
| `assets/04_multi_kernel_tensor_shapes.png` | `./assets/textcnn-and-embedding-comparison/04-multi-kernel-tensor-shapes.png` | 5.1 |
| `assets/06_multilabel_classification_head.png` | `./assets/textcnn-and-embedding-comparison/06-multilabel-classification-head.png` | 5.1 |
| `assets/07_training_vs_inference.png` | `./assets/textcnn-and-embedding-comparison/07-training-vs-inference.png` | 5.2 |
| `assets/mermaid/16-textcnn-training-and-inference.png` | `./assets/textcnn-and-embedding-comparison/16-textcnn-training-and-inference.png` | 5.2 |
| `assets/11_parameters_and_gradient.png` | `./assets/textcnn-and-embedding-comparison/11-parameters-and-gradient.png` | 5.2 |
| `assets/08_e2_e5_embedding_strategies.png` | `./assets/textcnn-and-embedding-comparison/08-e2-e5-embedding-strategies.png` | 6.1 |
| `assets/mermaid/17-textcnn-embedding-experiment.png` | `./assets/textcnn-and-embedding-comparison/17-textcnn-embedding-experiment.png` | 6.1 |
| `assets/09_fair_comparison_and_oov.png` | `./assets/textcnn-and-embedding-comparison/09-fair-comparison-and-oov.png` | 6.2 |
| `assets/12_acceptance_history.png` | `docs/current-task/assets/nlp-m5-archive/12-acceptance-history.png` | Git 归档 |

---

## 三、去重链接边界

1. **站内链接承接前置章节，不重复完整推导**
   - 向量点积与矩阵形状：链回 [数学与计算基础](/zh/docs/series/nlp-text-classification/ml-math-foundations)。
   - `Multi-hot` 标签、Sigmoid 曲线与 `Macro/Micro-F1`：链回 [NLP 任务基础](/zh/docs/series/nlp-text-classification/nlp-task-foundations)（`#eq-m1-07`、`#eq-m1-08`）。
   - 监督闭环与 `E1` 28 路 `LinearSVC`：链回 [监督学习与线性分类器](/zh/docs/series/nlp-text-classification/supervised-linear-classifiers)。
   - `BCE` 对数形式、Logit 梯度 $p-y$、`BCEWithLogitsLoss` 与 SGD 步进模板：链回 [神经网络与反向传播](/zh/docs/series/nlp-text-classification/neural-network-training)（`#eq-m3-11`、`#eq-m3-12`、`#eq-m3-22`）。
   - `Embedding` 查找表、Word2Vec 自监督机制、`OOV` 双词表与覆盖率计算：链回 [词嵌入与 Word2Vec](/zh/docs/series/nlp-text-classification/word-embeddings-and-word2vec)（`#eq-m4-01`、`#eq-m4-17`、`#eq-m4-18`、`#eq-m4-20`）。

---

## 四、已从公开发布稿移除、保留在本归档的内容（零丢失备份）

### 4.1 课堂交互边界与虚构教学数值说明（原 `0.1`、`10.3`）

- 本模块出现的词向量示例（如 $e_{\text{not}}=[1,0], e_{\text{happy}}=[0,1]$）、分类头手算权重、推理概率示例（`joy 0.86 / gratitude 0.91 / sadness 0.12 / admiration 0.67`）及示例 `Macro-F1`（随机可训练 `0.41`、Word2Vec 微调 `0.48`、Word2Vec 冻结 `0.43`）均为课堂教学构造的虚构演示数值；未在本学习对话中实际运行 EmotionLab 训练或记录实测工程指标。
- 上文局部矩阵计算严格采用深度学习框架常见的互相关（Cross-Correlation，卷积核沿窗口滑动不翻转）约定。
- `学习路线 v3` 文档中的历史 `status` 条目若仍显示 2026-11-15 旧状态，均以本轮 2026-11-17 验收终态（`Passed`）为准。

### 4.2 六小节完整学习验收历史与错题复查记录（原第十、十一章）

1. **全局汇总**（见附图 [12-acceptance-history.png](assets/nlp-m5-archive/12-acceptance-history.png)）
   - `5.1`（局部词序 / Bigram）：首测 `3/5`（漏选宽度 3 窗口与 Bigram TF-IDF）→ 复查 `ACD / ABD` **2/2** → Passed。
   - `5.2`（窗口数 / ReLU）：首测 `3/5`（错将 `7-3+1=5` 误判为 `3×2`，误将负值 ReLU 记为 `-1`）→ 复查 `1 B / 2 B` **2/2** + 冻结衔接 `ABD` + 平均 vs TextCNN `C` → Passed。
   - `5.3`（池化 → 分类头）：首测 `4/5`（漏选池化句子向量进入分类头）→ 复查 `1 AC / 2 B` **2/2** → Passed。
   - `5.4`（Sigmoid / BCE）：首测 `2/5`（错选 Softmax 用于多标签，漏选分类头参数可训练及 `BCEWithLogitsLoss` 直接收原始 Logit）→ 定向复查 `1 AC / 2 ABD / 3 ACD` **3/3** → Passed。
   - `5.5`（Embedding 公平对照）：首测 `1 ABD / 2 B / 3 ACD / 4 ABD / 5 C` **5/5** 全对 → Passed。
   - `5.6`（全链路综合与二次复查）：
     - 首轮八题 `6/8`（错题 4 漏选同峰值不同序列、错题 5 漏选推理 `Sigmoid + 阈值`）。
     - 第一轮复查 `1/2`（复查 1 `AC` 正确；复查 2 `AD` 再次漏选训练阶段 `BCEWithLogitsLoss` 直接接收原始 Logit）。
     - 最终单选定向确认：选择 **B**（训练 `Logit → BCEWithLogitsLoss`，推理 `Logit → Sigmoid → 阈值判断`），**1/1** 正确 → 模块 5 完整 **Passed**。

### 4.3 面向后续模块的暂存交接

1. **模块 6（RNN、LSTM 与 BiLSTM — E3）**
   - 完整提示词已同步保存于 [handoff-m6.txt](handoff-m6.txt)。
   - 核心衔接问题：为什么 TextCNN 的固定宽度局部窗口与全局最大池化无法保留长距离依赖与全局语序？RNN 怎样沿时间步递推隐藏状态、梯度消失/爆炸因何发生、LSTM 门控与 BiLSTM 双向编码如何构造句子表示接入 GoEmotions 28 标签头。
2. **模块 7（Transformer / DistilBERT / ModernBERT — E4）**
   - 承接 Self-Attention（Q/K/V）、全局位置交互长度开销以及与 CNN 局部先验的完整架构比较。
3. **模块 8（系统评估与误差分析）**
   - 承接 `E1–E5` 多种子训练方差、显著性检验与真实 EmotionLab 验证集阈值校准评估。
