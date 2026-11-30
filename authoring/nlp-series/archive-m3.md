# 模块 3 资料合并、去重拆分与暂存归档清单

**日期**：2026-11-16
**目标成品**：合集 `nlp-text-classification` 第 4 篇（`position: 4`，`documentKey: nlp-m3-neural-network-training`，`slug: neural-network-training`）
- 中文成品（`.docs.md`）：`.scratch/docs-renderer-qa/collection-zh/nlp-text-classification/04-neural-network-training.docs.md`
- 英文成品（`.docs.md`）：`.scratch/docs-renderer-qa/collection-en/nlp-text-classification/04-neural-network-training.docs.md`
- 成品标题（ZH）：`神经网络与反向传播：从非线性激活、交叉熵到多标签 GoEmotions 训练`
- 成品标题（EN）：`Neural Networks and Backpropagation: From Nonlinear Activations and Cross-Entropy to Multi-Label GoEmotions Training`
- 站内双语路径：
  - `/zh/docs/series/nlp-text-classification/neural-network-training`
  - `/en/docs/series/nlp-text-classification/neural-network-training`

---

## 一、输入来源与承接范围总览

1. **模块 0 暂存债务（已全部兑现）**（[archive-m0.md](archive-m0.md#L163-L394)）
   - 两层线性-链式模型梯度手算与显式偏置梯度（原 `M0-27`–`M0-40`：$\nabla L$、链式法则 $y=z^2(2x+1)$、$h=wx+b_1,\hat y=vh+b_2$ 算得 $L_{\text{new}}=0.15125$ 及零梯度直觉）→ 并入第 4 章链式法则与反向传播手算
   - PyTorch Autograd 训练五步接口（`zero_grad` / 前向 / loss / `backward` / `step`）→ 并入第 6 章工程对照与附录代码骨架
   - Softmax 数值稳定平移 $c=\max_j s_j$、通用多分类交叉熵 $L=-\sum y_i \ln p_i$、Logit 梯度 $p_i - y_i$ 与矩阵批梯度 $\frac{1}{N}X^T(P-Y)$（原 `M0-44`–`M0-52`）→ 并入第 3 章（与二元交叉熵统一对照）
   - 高维鞍点与局部极小值扩展边界（原 `M0-08`、`M0-09`：$w_1^2 - w_2^2$ 与 $f(w_1)+w_2^2$）→ 并入第 5 章优化扩展说明
2. **模块 1 暂存债务（已全部兑现）**（[archive-m1.md](archive-m1.md#L142-L194)）
   - 原 `1.6-2`、`1.6-3`：BCE 对数表（`0.9 -> 0.105`、`0.5 -> 0.693`、`0.1 -> 2.303`）及 `BCEWithLogitsLoss` 数值稳定性
   - 原 `1.6-4`～`1.6-6`：正类加权 BCE 数值例（$y=1, p=0.2, w_+=5 \Rightarrow L=5\times 1.609\approx 8.047$）、`pos_weight = N_neg / N_pos` 只用训练集统计且需验证集验收的边界提示
3. **模块 3 交接包（`.scratch/docs-renderer-qa/m3-gemini-handoff/`）**
   - 主稿 `NLP_模块3_神经网络训练原理_完整学习归档_修订版.md`（1–793 行，含 `3.1–3.7`、`F3-01`–`F3-19`、`2 -> 2 -> 2` 前向手算、同损失不同梯度对照、ReLU/Sigmoid、计算图、两权重链式法则、SGD/Mini-batch/Adam、Batch/Step/Epoch、二次损失 $\eta$ 稳定性 $0 < \eta < 2$、加权 BCE 精确梯度公式 $\alpha(p-1)$ vs $p$、与 `E1` 对比表）
   - 配图处置：`01–08` 教学 PNG 与 `10–15` Mermaid PNG 共 14 张直接合入正文；`09_Embedding_查表预习.png` 属模块 4 预习内容，移入 Git 暂存目录待模块 4 启用

---

## 二、配图处置映射（14 张入正文 + 1 张移入模块 4 归档）

| 交接包原文件 | 用途与正文节次 | 处置结论 | 成品资源路径（中英文共用相对路径） |
| --- | --- | --- | --- |
| `assets/mermaid/10-nlp-learning-roadmap.png` | 开场：NLP 学习全路线定位 | 保留入正文 | `./assets/neural-network-training/10-nlp-learning-roadmap.png` |
| `assets/PNG/01_神经元与非线性.png` | 1.1 单神经元与激活 | 保留入正文 | `./assets/neural-network-training/01-neuron-and-nonlinearity.png` |
| `assets/PNG/02_XOR_线性与非线性.png` | 1.2 XOR 隐空间变换 | 保留入正文 | `./assets/neural-network-training/02-xor-linear-vs-nonlinear.png` |
| `assets/mermaid/11-neural-network-forward-pass.png` | 2.1 前向传播到多标签 Logit | 保留入正文 | `./assets/neural-network-training/11-neural-network-forward-pass.png` |
| `assets/mermaid/12-forward-and-backward-computation-graph.png` | 2.3 计算图与反向梯度接口 | 保留入正文 | `./assets/neural-network-training/12-forward-and-backward-computation-graph.png` |
| `assets/mermaid/13-neural-network-training-loop.png` | 2.4 一轮训练四步闭环 | 保留入正文 | `./assets/neural-network-training/13-neural-network-training-loop.png` |
| `assets/PNG/03_前向反向与参数更新.png` | 2.4 训练步骤分工对照 | 保留入正文 | `./assets/neural-network-training/03-forward-backward-update.png` |
| `assets/PNG/05_同损失不同梯度.png` | 3.1 同一 Loss 值不同梯度方向 | 保留入正文 | `./assets/neural-network-training/05-same-loss-opposite-gradients.png` |
| `assets/PNG/04_BCE_损失曲线.png` | 3.2 BCE 两类真实标签损失曲线 | 保留入正文 | `./assets/neural-network-training/04-bce-loss-curves.png` |
| `assets/PNG/06_链式法则反向传播.png` | 4.2 两层网络链式法则回传 | 保留入正文 | `./assets/neural-network-training/06-chain-rule-backprop.png` |
| `assets/mermaid/14-mini-batches-and-epochs.png` | 5.3 Batch、Step、Epoch 周期 | 保留入正文 | `./assets/neural-network-training/14-mini-batches-and-epochs.png` |
| `assets/PNG/07_学习率影响.png` | 5.4 三种学习率收敛与发散曲线 | 保留入正文 | `./assets/neural-network-training/07-learning-rate-trajectories.png` |
| `assets/PNG/08_pos_weight_类别不平衡.png` | 6.2 `pos_weight=19` 平衡累计损失 | 保留入正文 | `./assets/neural-network-training/08-pos-weight-class-imbalance.png` |
| `assets/mermaid/15-goemotions-neural-training-and-inference.png` | 7.1 GoEmotions 28 标签训练与推理 | 保留入正文 | `./assets/neural-network-training/15-goemotions-neural-training-and-inference.png` |
| `assets/PNG/09_Embedding_查表预习.png` | 原第 14 章模块 4 预习 | 移交模块 4 暂存 | [09-embedding-lookup-preview.png](assets/nlp-m3-archive/09-embedding-lookup-preview.png) |

---

## 三、去重链接与正文结构对照（M3-01 ～ M3-26）

1. **只链回、不重复展开的前置知识**
   - 一维梯度下降通式与基础点积：链回 [数学与计算基础](/zh/docs/series/nlp-text-classification/ml-math-foundations)（`#eq-m0-04`、`#eq-m0-18`、`#eq-m0-21`）。
   - Sigmoid 公式与三参考点、Multi-hot 标签、阈值判定、Macro/Micro-F1、Accuracy 少数类陷阱：链回 [NLP 任务基础](/zh/docs/series/nlp-text-classification/nlp-task-foundations)（`#eq-m1-07`、`#eq-m1-08`、`#eq-m1-10`、`#eq-m1-15`、`#eq-m1-16`、`#eq-m1-18`）。
   - 矩阵批梯度 $X^T e$ 推导、线性超平面与 XOR 代数不可分证明、E1 `LinearSVC` OvR 架构：链回 [监督学习与线性分类器](/zh/docs/series/nlp-text-classification/supervised-linear-classifiers)（`#eq-m2-04`、`#eq-m2-08`、`#eq-m2-11`、`#eq-m2-12`）。

---

## 四、已从公开发布稿移除、保留在本归档的内容（零丢失备份）

### 4.1 交接包第 10 章学习理解轨迹与纠错记录（不进公开教材正文）

- **3.1 Q1–Q3**：单神经元与线性核关系、多层纯线性折叠为仿射、ReLU 分段边界（全部通过）。
- **3.2**：ReLU / Sigmoid 两题主动跳过作答，由终局综合验收覆盖。
- **3.3 补讲纠错**：初答「知道 Loss 就能直接算新权重」→ 通过 $A(x=2,w=0.2)$ vs $B(x=-2,w=-0.2)$ 同一 Loss (`0.18`) 反例纠正为「Loss 标量不带方向，必须计算梯度再用优化器更新」。
- **3.4 梯度漏项**：$x=2, y=1, p=0.2$ 初答梯度 `-0.8` 遗漏乘特征 `x=2`，强化为 $\frac{\partial L}{\partial w} = (p-y)x = -1.6$。
- **3.5 隐藏层梯度追问**：已示范 $\frac{\partial L}{\partial h} = -0.5 \times 2 = -1$。
- **终局 Q3 数据边界**：修正「向测试集真值学习」为「仅在训练集梯度更新、验证集选方案与调阈、测试集留作最终一次盲测」。

### 4.2 交接包第 13 章自测卡 15 题与参考答案（按系列规范不生成附录 D，全量备份在此）

1. 单个神经元与线性分类器的关系是什么？
   - 都以加权求和 $w^T x + b$ 为核心；神经元在后方常接激活函数并组成多层网络。
2. 为什么 100 层纯线性变换不能构造 XOR 的非线性决策边界？
   - 仿射复合仍是仿射（$(W_L \cdots W_1)x + b'$），XOR 原始平面线性不可分。
3. ReLU 与 Sigmoid 的用途分别是什么？
   - ReLU 主要放在隐藏层提供分段非线性；Sigmoid 将实数压入 $(0, 1)$，用于二分类或多标签独立输出概率。
4. 前向传播和反向传播分别输出什么信息？
   - 前向算隐藏表示、Logit 与预测；反向沿计算图算各参数梯度。
5. 如果一个 Loss 值是 2.3，我们是否已经知道每个参数的更新方向？还差什么？
   - 不够；还要各参数梯度以及优化器的步长更新规则。
6. 用一句话解释计算图。
   - 描述神经网络中各运算节点与中间变量依赖方向的有向图。
7. 给定 $x=2, y=1, p=0.2$，未加权 BCE 对 $w$ 的梯度为何不是 `-0.8`？
   - `-0.8` 只是对 Logit $z$ 的梯度 $p-y$，传给权重还要再乘上游导数 $x=2$ 得 `-1.6`。
8. 为什么两个模型 Loss 相同，参数更新方向可能相反？
   - Loss 仅衡量误差总幅度，导数 $\partial L / \partial w$ 取决于局部参数与特征符号。
9. 如何解释 $\frac{\partial L}{\partial w_1} = \frac{\partial L}{\partial z}\frac{\partial z}{\partial h}\frac{\partial h}{\partial w_1}$？
   - 前层权重通过中间节点影响最终 Loss，链式法则将沿途导数逐段相乘（多分支则求和）。
10. SGD、Mini-batch SGD 和 Adam 的直觉区别是什么？
    - 经典 SGD 每次取 1 条、Mini-batch 取一小批兼顾并行与估计；Adam 结合一阶、二阶历史梯度矩自适应调整每维步长。
11. 学习率太大可能有什么现象？
    - 在最优点两侧剧烈震荡、越过谷底导致损失不降反升甚至发散。
12. 100 正、900 负，若取 $\alpha = 9$，哪类样本损失被放大？
    - 正样本；$900 / 100 = 9$。
13. GoEmotions 的 28 个标签为什么使用独立 Sigmoid 而非要求总和为 1？
    - 同一句话可同时带有多种情绪，逐标签独立打分不互斥。
14. `BCEWithLogitsLoss` 为何直接接收 Logit？
    - 将 Sigmoid 与对数损失合并计算（Log-Sum-Exp 技巧），避免先求极小/极大概率再取对数的数值下溢或溢出。
15. 为什么测试集真实标签不应进入权重训练或模型选择？
    - 避免评估污染与过拟合，保证最终泛化分数可信。

### 4.3 暂存交接给模块 4（词嵌入与 Word2Vec）的预习内容与图片

- 对应图片：[09-embedding-lookup-preview.png](assets/nlp-m3-archive/09-embedding-lookup-preview.png)
- 原第 14 章导学示例：4 词词表 `0: cat, 1: dog, 2: car, 3: apple` 与 $4\times 3$ 示例矩阵 $E$（查表取 `E[1] = [0.7, 0.8, 0.1]`，展示矩阵尺寸「词表大小 $\times$ Embedding 维度」及随机初始化下语义相近词不会天然靠近，待模块 4 正式从 4.1 重讲并验收两道遗留题：100 维如何表示 10,000 词、随机初始为何 `cat/dog` 不比 `cat/car` 近）。
