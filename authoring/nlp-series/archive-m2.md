# 模块 2 资料合并、去重拆分与暂存归档清单

**日期**：2026-11-16
**目标成品**：合集 `nlp-text-classification` 第 3 篇（`position: 3`，`documentKey: nlp-m2-supervised-linear-classifiers`，`slug: supervised-linear-classifiers`）
- 中文审校初稿：`.scratch/docs-renderer-qa/drafts/03-supervised-linear-classifiers.md`
- 成品标题（ZH）：`监督学习与线性分类器：从梯度优化、最大间隔 SVM 到多标签 OvR 基线`
- 成品标题（EN，待定稿后翻译）：`Supervised Learning and Linear Classifiers: From Gradient Optimization and Maximum-Margin SVM to Multi-Label OvR Baselines`
- 后续站内双语路径：
  - `/zh/docs/series/nlp-text-classification/supervised-linear-classifiers`
  - `/en/docs/series/nlp-text-classification/supervised-linear-classifiers`

---

## 一、输入来源总览

1. **模块 0 暂存债务**（[archive-m0.md](archive-m0.md#L72-L160)）
   - 学习率过大导致发散的数值验证（$\eta=3$ 四步发散表与「优化发散 vs 过拟合」边界对照）
   - 批量均方误差（MSE）损失函数与矩阵批梯度完整推导 $\nabla_w L(w) = \frac{2}{N} X^T e$（兑现模块 0 中「为什么需要 $X^T$ 汇总特征误差留待模块 2」的承诺）
   - 手算三样本二维特征实例 $X \in \mathbb{R}^{3\times 2}$ 与列特征敏度对照表，以及「单步梯度大 $\neq$ 特征永久重要」警示
2. **模块 1 暂存债务**（[archive-m1.md](archive-m1.md#L29-L139)）
   - 原 `SVM-1`～`SVM-7` 全部内容：体育新闻二维例 $x=[0.3, 0.8]$、Joy 情绪权重例（`happy=0.8, sad=0.1, excited=0.6`）、四样本距决策边界远近分析表（`A=+0.8, B=+0.5, C=-0.6, D=-0.8` 触发「分数接近 0 比正负更重要」直觉）
   - 最大间隔宽度公式 $\operatorname{Margin} = \frac{2}{\lVert w \rVert_2}$、支持向量角色、软间隔目标与惩罚系数 $C$
   - 具体泛化对照数据（`C` 过大 Train 99% / Val 73% vs 适中 Train 91% / Val 88%）、`LinearSVC` 默认损失函数 `squared_hinge` 说明
   - Code Snippet C：`Pipeline([('tfidf', TfidfVectorizer), ('clf', LinearSVC)])` 与多标签包装扩展
3. **用户上传模块 2 学习归档包**（`.scratch/docs-renderer-qa/m2-source-archive/NLP_模块2_学习归档/`）
   - 主体源文档：`NLP_模块2_监督学习与线性分类器_完整学习档案.md`（1–1196 行，涵盖 `2.1–2.7`、`M2-E01`–`M2-E13`、公式 `(2.1)–(2.41)`、Q1–Q18 / A1–A18 自检题、知识卡片 YAML、实验 E2–E5 矩阵）
   - 原始配图 10 张：其中 `01`–`08` 为清晰的 matplotlib 教学曲线/示意图；`09`、`10` 为原始聊天截屏

---

## 二、配图处置与新 Mermaid 规划

| 原文件 | 类型与内容 | 处置结论 | 目标路径 |
| --- | --- | --- | --- |
| `assets/01_线性分类器加权求和示意.png` | 特征加权求和示意图 | 保留复用 | `.scratch/docs-renderer-qa/drafts/assets/supervised-linear-classifiers/01-linear-classifier-weighted-sum.png` |
| `assets/02_损失函数曲线与导数斜率.png` | 损失函数曲线与切线斜率 | 保留复用 | `.scratch/docs-renderer-qa/drafts/assets/supervised-linear-classifiers/02-loss-curve-and-derivative.png` |
| `assets/03_学习率步长对比.png` | 过小/合适/过大三种学习率轨迹 | 保留复用 | `.scratch/docs-renderer-qa/drafts/assets/supervised-linear-classifiers/03-learning-rate-step-comparison.png` |
| `assets/04_二维特征与多条决策边界.png` | 二维线性可分点与多条合法直线 | 保留复用 | `.scratch/docs-renderer-qa/drafts/assets/supervised-linear-classifiers/04-2d-decision-boundaries.png` |
| `assets/05_硬间隔与支持向量.png` | 硬间隔最大街道与支持向量 | 保留复用 | `.scratch/docs-renderer-qa/drafts/assets/supervised-linear-classifiers/05-hard-margin-support-vectors.png` |
| `assets/06_Hinge与Squared_Hinge曲线.png` | 0-1 / Hinge / Squared Hinge / Log Loss 对比 | 保留复用 | `.scratch/docs-renderer-qa/drafts/assets/supervised-linear-classifiers/06-hinge-vs-squared-hinge.png` |
| `assets/07_C参数与目标权衡曲线.png` | 惩罚参数 C 与间隔/违规惩罚权衡 | 保留复用 | `.scratch/docs-renderer-qa/drafts/assets/supervised-linear-classifiers/07-c-parameter-objective-tradeoff.png` |
| `assets/08_OvR28个打分器与阈值输出示意.png` | 28 维 Raw Score / Sigmoid / 阈值对照条形图 | 保留复用 | `.scratch/docs-renderer-qa/drafts/assets/supervised-linear-classifiers/08-ovr-scores-and-thresholds.png` |
| `assets/09_惩罚参数C过大过小对比图.png` | 原始聊天截屏 | 归档不进正文；重绘为 Mermaid `10` | [09-raw-chat-c-parameter-comparison.png](assets/nlp-m2-archive/09-raw-chat-c-parameter-comparison.png) |
| `assets/10_E1训练流水线流程图.png` | 原始聊天截屏 | 归档不进正文；重绘为 Mermaid `12` | [10-raw-chat-e1-training-flow.png](assets/nlp-m2-archive/10-raw-chat-e1-training-flow.png) |
| 新增 Mermaid 1 | 监督学习闭环与可学参数边界 | 初稿提供源码，待渲染为 1280px 浅橙 PNG | 目标：`./assets/supervised-linear-classifiers/09-supervised-learning-loop.png` |
| 新增 Mermaid 2 | 小 C 与大 C 偏差-方差权衡图（替代原 09 截屏） | 初稿提供源码，待渲染为 1280px 浅橙 PNG | 目标：`./assets/supervised-linear-classifiers/10-c-parameter-bias-variance-map.png` |
| 新增 Mermaid 3 | 单文本向量并行进入 28 个 OvR LinearSVC 打分与调阈 | 初稿提供源码，待渲染为 1280px 浅橙 PNG | 目标：`./assets/supervised-linear-classifiers/11-ovr-28-linearsvc-scoring.png` |
| 新增 Mermaid 4 | E1 Train / Val / Test 冻结流水线（替代原 10 截屏） | 初稿提供源码，待渲染为 1280px 浅橙 PNG | 目标：`./assets/supervised-linear-classifiers/12-e1-train-val-test-pipeline.png` |
| 新增 Mermaid 5 | E1 在线推理流水线 | 初稿提供源码，待渲染为 1280px 浅橙 PNG | 目标：`./assets/supervised-linear-classifiers/13-e1-inference-pipeline.png` |

---

## 三、公式编号与去重边界（模块 0 / 模块 1 / 模块 2）

1. **只链接、不重复展开的前序知识点**
   - 向量点积与线性分数定义：$s = x \cdot w + b$、直线 $w_1 x_1 + w_2 x_2 + b = 0$、参数符号 $\hat y = f_\theta(x)$、一维梯度下降模板 $w_{t+1} = w_t - \eta \frac{dL}{dw}$ 与 Softmax → 链回 [数学与计算基础](/zh/docs/series/nlp-text-classification/ml-math-foundations)（`#eq-m0-03`、`#eq-m0-04`、`#eq-m0-05`、`#eq-m0-06`、`#eq-m0-18`、`#eq-m0-21`）。
   - TF-IDF 公式、L2 归一化、Multi-hot 向量、Sigmoid 定义与三参考点、阈值公式 $\widehat y_k = \mathbf{1}[p_k \ge t_k]$、Macro/Micro-F1 与类别不平衡三环节 → 链回 [NLP 任务基础](/zh/docs/series/nlp-text-classification/nlp-task-foundations)（`#eq-m1-05`、`#eq-m1-07`、`#eq-m1-08`、`#eq-m1-10`、`#eq-m1-15`、`#eq-m1-16`）。
2. **并入模块 2 正文的内容与映射**
   - 第 1 章：监督学习闭环、切线斜率与 $\eta=3$ 梯度发散四步表 + 发散/过拟合区分、批量 MSE 损失到矩阵梯度 $\nabla_w L = \frac{2}{N}X^T e$ 完整推导 + 3×2 手算例 + 列特征敏度与「单步梯度大小不等于永久重要性」。
   - 第 2 章：超平面几何（体育新闻 $x=[0.3, 0.8]$、Joy 三词例、四样本分数表、`A=+0.8..D=-0.8` 距边界几何距离 $r=\frac{|w^T x + b|}{\lVert w \rVert_2}$）、线性不可分与 XOR 代数不可能证明及否定/反讽语言对应。
   - 第 3 章：逻辑回归与二元交叉熵（含 $y\in\{0,1\}$ 与间隔符号 $\tilde y \in \{-1, +1\}$ 等价形式）、Hinge 与 Squared Hinge 损失及分象限分析、`LinearSVC` 默认 `squared_hinge` 且不输出校准概率。
   - 第 4 章：硬间隔 $2/\lVert w \rVert_2$ 最大化与 $\frac{1}{2}\lVert w \rVert_2^2$ 等价转化、支持向量定义、松弛变量 $\xi_i$ 与软间隔目标、超参数 $C$ 权衡（Train 99%/Val 73% vs Train 91%/Val 88%）、L2 正则对高维稀疏 TF-IDF 的抑制机理。
   - 第 5 章：OvR 多标签展开（28 类、$28(d+1)=280{,}028$ 参数规模）、`Neutral` 显式标签列而非其余全零兜底、分标签 `decision_function` 与验证集逐标签调阈。
   - 第 6 章：E1（`TfidfVectorizer` + `LinearSVC` 多标签 Pipeline）工程流程与防泄漏实现代码、LR vs LinearSVC 选型对照表、向模块 3–8 的平滑过渡。
   - 附录 A/B/C：公式索引 `M2-01`–`M2-23`、高频易错点排查 `M2-E01`–`M2-E12`、术语与 scikit-learn 接口速查表。

---

## 四、已从公开发布稿移除、保留在本归档的内容（零丢失备份）

### 4.1 原「模块 2：监督学习、线性分类器与 SVM」自检题库（Q1–Q18 & A1–A18）

按系列发布规范，公开正文仅保留附录 A/B/C，不附附录 D 问答自检块。以下 18 题与答案完整备份于此：

1. Q1：为什么同样从 `(x, y)` 出发，线性模型和后面神经网络都能叫「监督学习」？
   - A1：监督学习的定义看输入信号（特征 $x$ 与人工/真实标签 $y$）及参数由损失推动更新的机制，而非模型内部是单层线性还是多层非线性。
2. Q2：若当前某权重所在位置斜率 $\frac{dL}{dw} = -4$，学习率 $\eta = 0.05$，按梯度下降走一步后权重如何变化？为什么加正数而不是减正数？
   - A2：$\Delta w = -0.05 \times (-4) = +0.2$，权重增大 `0.2`。斜率为负代表增大 $w$ 时损失向下走，因此要向正方向更新。
3. Q3：既然有正规方程闭式解 $(X^T X)^{-1} X^T y$，为什么高维 NLP 仍常用迭代梯度下降？
   - A3：当词表特征 $d=10{,}000+$ 时求逆时间复杂度 $O(d^3)$ 过高、且无法统一处理 Hinge / Log Loss 等非二次损失或小批次在线更新。
4. Q4：为什么批量 MSE 矩阵梯度是 $\frac{2}{N} X^T (Xw - y)$，必须出现 $X^T$？
   - A4：$Xw-y$ 维度是 $(N, 1)$（每行代表样本残差），我们需要得到 $(D, 1)$ 的特征参数梯度，只有通过 $X^T \in \mathbb{R}^{D \times N}$ 左乘才能把同特征在全部样本上的加权误差聚合起来。
5. Q5：第 1 个样本算出来分步某词梯度特别大，能不能直接说明该词比另一个词更重要？
   - A5：不能。单步梯度还受当前参数所处起点、学习阶段与局部残差影响；步梯度接近 0 时也可能只是参数恰好已到极值点。
6. Q6：二维点 $x=[0.3, 0.8]$、权重 $w=[2, 4]$、偏置 $b=-3$，原始分数 $z$ 和到分界线距离 $r$ 各是多少？
   - A6：$z = 2\times 0.3 + 4\times 0.8 - 3 = 0.8$；$\lVert w \rVert_2 = \sqrt{4+16} = \sqrt{20} \approx 4.472$，$r = 0.8/\sqrt{20} \approx 0.179$。
7. Q7：如果一条评论在某个二分类 SVM 中得出 `decision_function = +0.02`，我们最应该担心什么？
   - A7：该样本几乎贴着决策超平面（$z \approx 0$），稍有同义词替换或特征微调就会翻面为负类，说明模型在此点附近置信度极低。
8. Q8：为什么把权重 $w$ 和偏置 $b$ 同时乘以 `10`，分类正负完全不变，几何间隔 $r$ 也不变，但最大间隔推导要先固定功能间隔为 1？
   - A8：超平面方程 $10 w^T x + 10 b = 0$ 与 $w^T x + b = 0$ 是同一条直线，不归一化尺度的话函数间隔 $\tilde y(w^T x + b)$ 可以靠放大 $(w,b)$ 无穷增长；固定最近支持向量处为 1 后，最大化间隔才能唯一等价为最小化 $\lVert w \rVert_2$。
9. Q9：什么是支持向量（Support Vectors）？删掉训练集里一个远离边界的普通正确样本，硬间隔边界会怎么动？
   - A9：距离超平面最近、正好贴在两条虚线边界上（$\tilde y_i(w^T x_i + b)=1$）的样本点。删掉非支持向量不会移动最优超平面。
10. Q10：为什么用逻辑回归（Log Loss）或线性 SVM 的 Hinge Loss 替代简单均方误差来做二分类？
    - A10：均方误差会惩罚「非常正确、距离超平面很远」的样本，且搭配 Sigmoid 时两端饱和区梯度接近 0，训练极易停滞；Log Loss 与 Hinge 都对正确高置信样本放松/零惩罚。
11. Q11：`scikit-learn` 的 `LinearSVC` 默认使用 `hinge` 还是 `squared_hinge`？两者对轻度越界与严重分错的惩罚有何区别？
    - A11：默认 `loss='squared_hinge'`。标准 Hinge 在违规侧呈线性斜率，Squared Hinge 呈平方增长，既处处可微便于坐标下降/牛顿类优化，也对严重分错给与更高二次惩罚。
12. Q12：什么叫软间隔中的松弛变量 $\xi_i$？满足 $\xi_i = 0$、$0 < \xi_i < 1$、$\xi_i \ge 1$ 各对应什么样本状态？
    - A12：$\xi_i = 0$ 在间隔外正确分类；$0 < \xi_i < 1$ 仍分在超平面正确一侧但闯入安全缓冲带内部；$\xi_i = 1$ 正好踩中边界；$\xi_i > 1$ 则彻底被分错。
13. Q13：在验证集看到 `C=100` 时 Train F1=0.99、Val F1=0.73，而 `C=0.5` 时 Train F1=0.91、Val F1=0.88，该怎么调？为什么？
    - A13：优先选 `C=0.5` 并在其附近继续细致搜索（如 `0.2, 0.5, 1.0`）。`C=100` 属于典型过拟合（拼命迁就训练集偶发词与噪声点导致窄边界泛化坍塌）。
14. Q14：为什么线性分类器理论上绝对学不会二元 XOR 异或问题？在 NLP 里它对应什么现实难点？
    - A14：线性边界满足可加性矛盾，四个异或点无法用任何单一超平面分开；在 NLP 文本中，纯一元词袋 + 线性分类器也极难捕捉「not + good」词序反转、上下文否定与双重反讽的非线性组合语义（引入 `ngram_range=(1,2)` 只能局部缓解，根本突破依赖非线性模型）。
15. Q15：若词表大小 $d=10{,}000$，对 GoEmotions 28 个标签做 OvR 线性分类器一共包含多少个独立可训练标量参数？
    - A15：$28 \times (10{,}000 + 1) = 280{,}028$（每类 `10,000` 个词权重加 `1` 个偏置）。
16. Q16：GoEmotions 多标签中 `Neutral` 是不是「只要前面 27 种情绪都判为 0，系统自动输出 Neutral」？
    - A16：不是。`Neutral` 在官方标签列里占独立一列，有自己的 `y_Neutral = 1` 标注样本与专属分类器（如第 28 个 `LinearSVC`）；当然模型推理阶段若所有阈值都没触发也可能出现全零预测，工程中需要显式区分模型架构与后处理策略。
17. Q17：能否拿 Test 集去搜索每类最佳阈值 $t_j$ 然后直接汇报 Test Macro-F1？为什么？
    - A17：绝对不能。在 Test 上调阈值属于显式验证泄漏，会导致泛化估计虚高；一切模型超参 $C$ 与 28 个逐标签阈值 $t_j$ 都必须在 Validation 集上锁定后，再在 Test 集一次性盲测。
18. Q18：在稀疏 TF-IDF 特征基线上，为什么 `LinearSVC` 常比 `SVC(kernel='rbf')` 跑得快得多？
    - A18：`LinearSVC` 基于 `liblinear` 针对高维稀疏线性问题直接做原始/坐标下降优化，复杂度随非零特征与样本线性增长；`SVC` 依赖核矩阵计算，在大规模高维文本上时间/内存开销急剧上升。

### 4.2 原学习档案附带的知识卡片与后续实验规划备忘（留档待后续专题衔接）

- **结构化知识卡片 Schema（原档 1030–1060 行）**：含 `M2_监督学习与参数空间`、`M2_批量矩阵梯度`、`M2_线性超平面与XOR`、`M2_软间隔SVM与惩罚C`、`M2_OvR多标签基线` 五张元数据卡片（`module: M2`, `level: core`, `prerequisites: M0, M1`），归档备查。
- **暂缓并明确交由后续模块处理的专题**：
  - **模块 3（神经网络、MLP、反向传播与交叉熵）**：超越 XOR 的隐藏层与激活函数、多标签 `BCEWithLogitsLoss` 与 `pos_weight` 类别加权、链式法则反向传播、`SGD / Momentum / AdamW` 优化器与学习率调度。
  - **模块 4–7 & EmotionLab 实验矩阵 E2–E5**：密集词嵌入与 `nn.Embedding`、CNN / BiLSTM 序列结构、Transformer / BERT 微调基线 `E2–E5` 对比。
  - **模块 8（评估、校准与实验方法论）**：`Platt Scaling` / `CalibratedClassifierCV` 概率校准系统剖析、`class_weight='balanced'` 在高不平衡多标签下的消融收益、以及 `E1` 完整误差拆解与实验报告规范。
