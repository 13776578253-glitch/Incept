# 模块 6 资料合并、去重拆分与暂存归档清单

**日期**：2026-11-18
**目标成品**：合集 `nlp-text-classification` 第 7 篇（`position: 7`，`documentKey: nlp-m6-rnn-lstm-and-bilstm`，`slug: rnn-lstm-and-bilstm`）
- 中文成品（`.docs.md`）：`.scratch/docs-renderer-qa/collection-zh/nlp-text-classification/07-rnn-lstm-and-bilstm.docs.md`
- 英文成品（`.docs.md`）：`.scratch/docs-renderer-qa/collection-en/nlp-text-classification/07-rnn-lstm-and-bilstm.docs.md`
- 成品标题（ZH）：`RNN、LSTM 与 BiLSTM：从顺序隐藏状态、门控记忆到双向序列分类`
- 成品标题（EN）：`RNN, LSTM, and BiLSTM: From Sequential Hidden States and Gated Memory to Bidirectional Classification`
- 站内双语路径：
  - `/zh/docs/series/nlp-text-classification/rnn-lstm-and-bilstm`
  - `/en/docs/series/nlp-text-classification/rnn-lstm-and-bilstm`

---

## 一、输入来源与承接边界

1. **模块 5 暂存债务（已全部承接兑现）**（[archive-m5.md](archive-m5.md#L83-L86)）
   - 系统解答了「TextCNN 固定局部窗口与全局最大池化丢失跨窗口顺序信息」的结构边界，完整推导出简单 RNN 隐藏状态递推、BPTT 梯度消失/爆炸及反例区分、LSTM 三门加法细胞状态、BiLSTM 位置对齐拼接与 `E3` 多标签分类及 `E2 vs E3` 公平对照。
2. **模块 6 v2 交接包（`NLP_Module6_RNN_LSTM_BiLSTM_Gemini_Handoff_2026-11-18_v2.zip` 解压至 `.scratch/docs-renderer-qa/m6-gemini-handoff-v2/`）**
   - 主体源文档：`NLP_RNN_LSTM_BiLSTM_图文处理稿.md`（1–1121 行，含 `6.1–6.5` 核心推导、`M6-01`–`M6-05` 误区修正、`29` 题首次验收 + `8` 题复查 = `37` 题次、6 道诊断自测题以及模块 7 交接提示词）。
   - 13 张正文配图（7 张清理与重绘 PNG `01..07` + 6 张 Codex Mermaid PNG `08..13`）全部并入公开发布教材；v2 重绘的 `07-textcnn-bilstm-fair-comparison.png` 已消除中间说明框遮挡并迁移「研究变量」「共同条件」至底部。

---

## 二、13 张配图映射表

| 原交接包路径 | 成品相对路径（中英文共用） | 正文小节位置 |
| --- | --- | --- |
| `assets/mermaid/08-rnn-to-attention-learning-path.png` | `./assets/rnn-lstm-and-bilstm/08-rnn-to-attention-learning-path.png` | 开篇导语 |
| `assets/mermaid/09-rnn-unrolled-hidden-states.png` | `./assets/rnn-lstm-and-bilstm/09-rnn-unrolled-hidden-states.png` | 1.2 |
| `assets/01-textcnn-rnn-information-flow.png` | `./assets/rnn-lstm-and-bilstm/01-textcnn-rnn-information-flow.png` | 1.2 |
| `assets/02-gradient-vanishing-and-explosion.png` | `./assets/rnn-lstm-and-bilstm/02-gradient-vanishing-and-explosion.png` | 2.2 |
| `assets/mermaid/10-rnn-backpropagation-through-time.png` | `./assets/rnn-lstm-and-bilstm/10-rnn-backpropagation-through-time.png` | 2.2 |
| `assets/mermaid/11-lstm-gated-state-update.png` | `./assets/rnn-lstm-and-bilstm/11-lstm-gated-state-update.png` | 3.2 |
| `assets/03-lstm-gates-and-cell-state.png` | `./assets/rnn-lstm-and-bilstm/03-lstm-gates-and-cell-state.png` | 3.2 |
| `assets/mermaid/12-bilstm-position-aligned-concatenation.png` | `./assets/rnn-lstm-and-bilstm/12-bilstm-position-aligned-concatenation.png` | 4.2 |
| `assets/04-bilstm-directions-and-endpoints.png` | `./assets/rnn-lstm-and-bilstm/04-bilstm-directions-and-endpoints.png` | 4.2 |
| `assets/05-sequence-aggregation.png` | `./assets/rnn-lstm-and-bilstm/05-sequence-aggregation.png` | 5.2 |
| `assets/mermaid/13-bilstm-training-and-inference.png` | `./assets/rnn-lstm-and-bilstm/13-bilstm-training-and-inference.png` | 5.3 |
| `assets/06-bilstm-multilabel-pipeline.png` | `./assets/rnn-lstm-and-bilstm/06-bilstm-multilabel-pipeline.png` | 5.3 |
| `assets/07-textcnn-bilstm-fair-comparison.png` | `./assets/rnn-lstm-and-bilstm/07-textcnn-bilstm-fair-comparison.png` | 5.4 |

---

## 三、去重链接边界

1. **站内链接承接前置章节，不重复展开**
   - 矩阵乘法、向量拼接维度与链式求导：链回 [数学与计算基础](/zh/docs/series/nlp-text-classification/ml-math-foundations)。
   - `Sigmoid`、多标签 `Multi-hot` 与 `Macro/Micro-F1` 评价口径：链回 [NLP 任务基础](/zh/docs/series/nlp-text-classification/nlp-task-foundations)（`#eq-m1-08`）。
   - `BCEWithLogitsLoss` 原始 Logit 接口与梯度裁剪/反向传播基础：链回 [神经网络与反向传播](/zh/docs/series/nlp-text-classification/neural-network-training)（`#eq-m3-11`、`#eq-m3-12`）。
   - 词向量矩阵查表与 `Padding` 策略：链回 [词嵌入与 Word2Vec](/zh/docs/series/nlp-text-classification/word-embeddings-and-word2vec)。
   - `TextCNN` 局部卷积窗口、全局最大池化信息边界以及 `E2` 基线接口：链回 [TextCNN 与 Embedding 对照](/zh/docs/series/nlp-text-classification/textcnn-and-embedding-comparison)（`#eq-m5-11`、`#eq-m5-15`、`#eq-m5-16`）。

---

## 四、已从公开发布稿移除、保留在本归档的内容（零丢失备份）

### 4.1 历史误区与 37 题次验收档案汇总（原第 7–8 章）

1. **五项历史误区修复状态**
   - `M6-01`（6.2 Q2 多选 B，混淆前向状态数值与反向梯度）：通过 `h_t = 0.5 h_{t-1} + 1`（`h_10 ≈ 1.998`，`∂h_10/∂h_0 ≈ 0.000977`）反例与 `R1=B / R2=C`（2/2）修复。
   - `M6-02`（6.4 Q2 漏选 D，正反方向参数独立性）：通过 `R1=ABD` 复查（1/1）修复。
   - `M6-03`（6.4 Q3 选 `20×64` 混淆特征维拼接与 Token 维拼接）：通过 `T=12, H=32 → 12×64`（`R2=B`，1/1）修复。
   - `M6-04`（6.4 Q5 错选正向任意 `h_t` + 反向 `h_1`）：通过 `R3=C`（`T=7` 选正向 `h_7` + 反向 `h_1`，1/1）及 6.5 Q4 迁移巩固修复。
   - `M6-05`（6.5 Q5 漏选 E 及首轮复查 R2 漏选 C，混淆编码架构研究自变量与共同控制条件）：通过最终单选复查 `R3=B`（1/1）修复。
2. **五小节首次验收与复查总表（37 题次）**
   - `6.1`（RNN 基础）：首次 `5/5`（`B / ABD / B / C / B`）→ 通过。
   - `6.2`（梯度问题）：首次 `4/5`（Q2 `ABCE` 漏误）→ 复查 `R1 B / R2 C` `2/2` → 通过。
   - `6.3`（LSTM 门控）：首次 `6/6`（`B / ACDE / A / A / C / A`）→ 通过。
   - `6.4`（BiLSTM）：首次 `3/6`（Q2 `ABE`、Q3 `B`、Q5 `C`）→ 复查 `R1 ABD / R2 B / R3 C` `3/3` → 通过。
   - `6.5`（E3 分类）：首次 `6/7`（Q5 `ABD`）→ 首轮复查 `1/2`（`R1 B / R2 ABE`）→ 二轮复查 `R3 B` `1/1` → 通过。
   - 合计首次 `24/29`，复查 `7/8`，全部 5 小节正式通过理解验收；完整题干、选项与逐题判分保留在交接源稿第 `8.2–8.7` 节。

### 4.2 课堂日后诊断题备份（原第 9.4 节，按系列规范不进公开发布附录）

1. 若输入词集合相同但顺序不同，RNN 最终状态一定不同吗？简答要点：结构允许不同，但权重取值（如 $W_h=0$）或非线性激活下不保证必定不同。
2. 某次训练早期状态范数很大，能否据此推断跨时间梯度很大？简答要点：不能，状态范数衡量前向激活，梯度衡量损失对状态的敏感度。
3. LSTM 遗忘门与输入门同时接近 1 时细胞状态如何变化？简答要点：旧细胞记忆的保留部分与当前候选记忆的写入部分线性相加累积。
4. `T=25, H=100` 时，逐 Token 拼接双向表示与两方向最终状态拼接的形状各是多少？简答要点：分别为 `[25, 200]` 与 `[200]`。
5. 序列最后一个原始位置，反向 LSTM 已经读过多少个 Token？简答要点：`1` 个（反向读取起点即原始序列末端 Token）。
6. 若对比 `E2` 与 `E3` 时同时更改数据划分版本，会造成什么归因问题？简答要点：数据条件与模型架构同时变化，指标波动无法单独归因于编码结构差异。

### 4.3 面向后续模块的暂存交接

1. **模块 7（Attention、Transformer 与预训练微调 — E4）**
   - 完整交接提示词已同步保存于 [handoff-m7.md](handoff-m7.md)。
   - 核心衔接问题：为什么 RNN/LSTM 沿时间步依次递推的信息路径依然存在并行瓶颈与步长上限？自注意力（Attention）如何把任意两个词之间的最大交互路径压短为常数步 `1` 跳，并引出 Transformer、`DistilBERT` 与 `ModernBERT-base` 微调对照（E4）。
2. **模块 8（系统评估、概率校准与误差分析）**
   - 承接 `E1–E5` 多种子显著性验证、真实 GoEmotions 验证集阈值校准与 `20 Newsgroups` 补充单标签实验比较。
