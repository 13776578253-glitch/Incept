# NLP 模块 7：新对话交接提示词

按照《NLP 系统学习路线 v3（2026-11-15）》，我们从新对话正式开始**模块 7：Attention、Transformer 与预训练微调（E4）**。

**学习项目与任务**：能工智人学习；EmotionLab / GoEmotions simplified，28 标签多标签情绪分类（27 类情绪 + Neutral）。

**完成进度**：模块 0–6 已完成系统理论学习。模块 6（6.1–6.5）全部通过理解验收，归档于《NLP_RNN_LSTM_BiLSTM_图文处理稿.md》。模块 6 已掌握：RNN 的 Token 顺序递推与隐藏状态、TextCNN 的局部窗口和池化局限；长距离依赖、BPTT、梯度消失/爆炸以及隐藏状态与梯度区别；LSTM 三门、细胞状态与隐藏状态、加法更新；BiLSTM 正反向参数独立、特征维度拼接、两个方向最终隐藏状态索引；Final States/Mean/Max Pooling、Padding、E3 的 Embedding → BiLSTM → 序列聚合 → 28 Logit、BCEWithLogitsLoss 与 Sigmoid+阈值。历史误区 M6-01～M6-05 均通过复查。

**固定实验基线**：E1 TF-IDF + OvR LinearSVC；E2 TextCNN；E3 BiLSTM；E4 DistilBERT 微调、ModernBERT-base 对照（large 可选）；E5 TextCNN Embedding 三组对照（随机可训练 / Word2Vec 预训练微调 / Word2Vec 预训练冻结）。20 Newsgroups 仅作为末尾补充基准。

**严格边界**：本学习对话只讨论直觉、原理、必要数学、最小手算、误区与理解验收。代码、真实训练、前后端与工程报告由独立 EmotionLab 项目负责；学习阶段无硬期限。

**固定教学结构**：核心问题 → 直觉 → 必要数学 → 最小示例 → 误区 → 理解检查 → 归档要点。每次只推进一个小节；理解验收以选择题为主，可包含多选、反例和条件陷阱，重视概念边界和推理能力；错误采用针对性讲解与复查，通过后才进入下一节。

**现在从 7.1 开始**：为什么 RNN/LSTM 的顺序递推还不够？Attention 想解决什么问题？先建立注意力的直觉、信息路径变化和最小必要数学；完整 Transformer、多头机制、位置编码、预训练/微调在后续小节学习。

模块 7 结束后，继续生成大型 Markdown 完整归档，包含编号公式、Mermaid/PNG 可视化、历史误区、逐次验收与下一模块交接提示词。
