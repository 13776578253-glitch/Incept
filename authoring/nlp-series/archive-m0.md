# NLP 学习路线 v3｜模块 0 瘦身与知识迁移归档（2026-11-15）

本文件为 Git 持久化归档，记录《模块 0｜数学与计算基础》（`documentKey: nlp-m0-ml-math-foundations`）按 `NLP_系统学习路线_v3_2026-11-15.md` 瘦身后的**完整知识映射表**与**被移出素材原文**，确保所有公式、推导、表格、代码示例与配图零丢失，供后续编写模块 1、2、3、8 时直接复用。

---

## 一、原始章节、公式与图片迁移映射表

### 1.1 章节与配图映射

| 原模块 0 内容 | 瘦身后归属 | 说明 |
| --- | --- | --- |
| 开场：规则 vs 参数化函数 + 图 `01-training-and-inference.png` | **模块 0（保留）** | 聚焦「特征 → 模型函数 → 预测」与训练/推理边界 |
| 1.1–1.3：样本/特征/标签/模型、一维梯度下降（原 `M0-01`~`M0-07`）、Loss/梯度/学习率分工 | **模块 0（保留）** | 一维梯度下降只保留最小手算示例 |
| 1.4：过拟合与数据划分直觉 | **模块 1（迁移）** | 与数据划分、泄漏同讲 |
| 1.4：学习率过大发散对比表 | **模块 2（迁移）** | 归入线性分类器优化与超参调优 |
| 1.4：高维鞍点与局部极小值（原 `M0-08`、`M0-09`） | **扩展知识（暂存）** | 不强制进入模块 2 主线 |
| 2.1–2.2：点积、偏置、矩阵批量计算 `XW+b`（原 `M0-10`~`M0-16`） | **模块 0（保留）** | 核心线性代数直觉 |
| 2.3：转置按特征汇总梯度的直觉 | **模块 0（保留一句话直觉）** | 完整 `X^T e` 矩阵手算迁入模块 2 |
| 2.3：MSE 批梯度矩阵手算与微调表（原 `M0-17`~`M0-23`） | **模块 2（迁移）** | 归入监督学习的损失最小化推导 |
| 2.4：NumPy 广播与高阶张量（原 `M0-24`~`M0-26`） | **模块 0（保留）** | 含 NumPy 广播代码示例 |
| 3.1–3.4：梯度向量、链式法则、两层网络反传手算（原 `M0-27`~`M0-40`）、图 `02`/`03`/`04`、PyTorch Autograd | **模块 3（迁移）** | 神经网络训练原理核心内容 |
| 4.1：Softmax 将 Logits 转为概率分布（原 `M0-41`~`M0-43`） | **模块 0（精简保留）** | 仅保留概率直觉与 `[2,1,0]` 归一化示例 |
| 4.1：Softmax 指数设计理由、数值稳定性（原 `M0-44`） | **模块 3（迁移）** | 归入神经网络输出层与数值计算 |
| 4.1：Softmax 概率校准（Calibration）边界 | **模块 8（迁移）** | 归入模型评价与概率校准 |
| 4.2–4.4：交叉熵 MLE、Softmax+CE 梯度 `P-Y` 与 `X^T(P-Y)`（原 `M0-45`~`M0-52`）、`nn.CrossEntropyLoss` | **模块 3（迁移）** | 归入分类损失与梯度训练机制 |
| 4.4：单标签 vs 多标签任务对比表 | **模块 1（任务对比）+ 模块 3（BCE 损失）** | 任务概念归模块 1，损失机制归模块 3 |
| 5. 横向贯通：端到端训练链路 + 图 `05-text-to-parameter-update.png` | **模块 3（迁移）** | 作为神经网络训练闭环总结 |
| 附录 B.4：NumPy Softmax/交叉熵与梯度代码 | **模块 3（迁移）** | 其余 B.1–B.3 保留在模块 0 |

### 1.2 全量 52 个公式编号对照表

| 原编号 | 瘦身后模块 0 新编号 / 迁移目标 | 原公式内容 |
| --- | --- | --- |
| `M0-01` ~ `M0-07` | **保留在模块 0**（编号不变：`M0-01` ~ `M0-07`） | 模型函数、一权重模型、MSE、简化损失、一维梯度、梯度下降、`η=1` 特例 |
| `M0-08` ~ `M0-09` | **迁移 → 扩展知识** | 鞍点 $w_1^2-w_2^2$、保留局部极小值 $f(w_1)+w_2^2$ |
| `M0-10` ~ `M0-16` | **保留在模块 0**（重编为 `M0-08` ~ `M0-14`） | 点积与偏置、二维边界、样本矩阵与多分类 logits `S=XW+b` |
| `M0-17` ~ `M0-23` | **迁移 → 模块 2** | 批量 MSE 损失、$\nabla_w L=\frac{2}{N}X^Te$ 及三样本数值矩阵手算 |
| `M0-24` ~ `M0-26` | **保留在模块 0**（重编为 `M0-15` ~ `M0-17`） | 广播形状 $(3,2)+(2,)\to(3,2)$、批量偏置广播、3D 张量形状 |
| `M0-27` ~ `M0-40` | **迁移 → 模块 3** | 梯度向量、链式法则、两层网络前向/反向传播手算、零梯度特例 |
| `M0-41` ~ `M0-43` | **保留在模块 0**（重编为 `M0-18` ~ `M0-20`） | Logits `[2,1,0]`、Softmax 归一化公式及输出概率 |
| `M0-44` | **迁移 → 模块 3** | Softmax 减去最大值的数值稳定形式 |
| `M0-45` ~ `M0-52` | **迁移 → 模块 3** | 多分类交叉熵、One-hot 交叉熵、$\partial L/\partial s_i=p_i-y_i$、`S=XW+b` Batch CE 权重/偏置梯度 |

### 1.3 已归档的迁移配图（Git 跟踪路径）

- [02-forward-backpropagation-overview.png](./assets/nlp-m0-staged/02-forward-backpropagation-overview.png) → 迁往 **模块 3**
- [03-two-layer-forward-pass.png](./assets/nlp-m0-staged/03-two-layer-forward-pass.png) → 迁往 **模块 3**
- [04-two-layer-gradient-flow.png](./assets/nlp-m0-staged/04-two-layer-gradient-flow.png) → 迁往 **模块 3**
- [05-text-to-parameter-update.png](./assets/nlp-m0-staged/05-text-to-parameter-update.png) → 迁往 **模块 3**

---

## 二、暂存素材：迁往模块 1（NLP 任务基础）

### 单标签与多标签任务对比

| 维度 | 单标签多分类（如 20 Newsgroups 基准） | 多标签分类（如 GoEmotions 主线） |
| --- | --- | --- |
| 典型目标 | 每个样本在 $K$ 类中选 1 类 | 每个样本可同时具有多个标签 |
| 标签形式 | 类别索引或 One-hot | Multi-hot 向量 |
| 输出处理 | Softmax | 对每个标签独立使用 Sigmoid |
| 常用损失 | Cross-Entropy | Binary Cross-Entropy（如 `BCEWithLogitsLoss`） |
| 推理方式 | 通常选最高分 `argmax` | 各标签按验证集阈值分别判断 |

### 泛化与过拟合直觉

泛化考验的是模型在未见数据上的表现，这也是后续文本分类必须严格切分训练、验证与测试集的原因。不过「参数多」并不必然等于「一定会过拟合」：100 条样本配 100 万参数确实风险极高，但如果模型经过大规模预训练（如 DistilBERT），参数里已经承载了通用语言表示，再在小数据集上微调时依然可能泛化良好。

---

## 三、暂存素材：迁往模块 2（监督学习与线性分类器 · E1）

### 学习率过大与优化发散对比

把学习率调大到 $\eta=3$，从 $w=0$ 出发：

| 次数 | $w$ | $L$ |
| ---: | ---: | ---: |
| 0 | 0 | 0.5 |
| 1 | 3 | 2 |
| 2 | -3 | 8 |
| 3 | 9 | 32 |
| 4 | -15 | 128 |

| 现象 | 训练集损失 | 未见数据表现 | 核心原因 |
| --- | --- | --- | --- |
| 优化发散 | 震荡或持续上升 | 通常较差 | 步长或更新规则不稳 |
| 过拟合 | 持续下降 | 逐渐变差 | 死记训练集特有噪声，泛化不足 |

### MSE 批梯度矩阵手算（原 `M0-17`~`M0-23`）

$$
L=\frac1N\sum_{i=1}^N (\hat y_i-y_i)^2
\tag{原 M0-17}
$$

记误差向量 $e=\hat y-y$，线性模型的权重梯度为：

$$
\boxed{\nabla_w L=\frac2N X^T e}
\tag{原 M0-18}
$$

数值示例：

$$
X=\begin{bmatrix}
1&0\\0&1\\1&1
\end{bmatrix},\quad
y=\begin{bmatrix}1\\0\\1\end{bmatrix},\quad
w=\begin{bmatrix}0\\0\end{bmatrix},\quad b=0
\tag{原 M0-19}
$$

初始平均损失 $L=2/3\approx0.6667$，误差向量为：

$$
e=\hat y-y=\begin{bmatrix}-1\\0\\-1\end{bmatrix}
\tag{原 M0-20}
$$

转置后相乘：

$$
X^T e=
\begin{bmatrix}1&0&1\\0&1&1\end{bmatrix}
\begin{bmatrix}-1\\0\\-1\end{bmatrix}
=
\begin{bmatrix}-2\\-1\end{bmatrix}
\tag{原 M0-21}
$$

权重梯度与偏置梯度：

$$
\nabla_w L=\frac23\begin{bmatrix}-2\\-1\end{bmatrix}
=\begin{bmatrix}-4/3\\-2/3\end{bmatrix}
\tag{原 M0-22}
$$

$$
\frac{\partial L}{\partial b}=\frac2N\sum_{i=1}^N e_i
=\frac23(-1+0-1)=-\frac43
\tag{原 M0-23}
$$

取学习率 $\eta=0.1$ 同步更新，得到 $w_1=0.1333\ldots$、$w_2=0.0667\ldots$、$b=0.1333\ldots$。

局部微调灵敏度对照表：

| 参数变化（其余固定为 0） | 三条样本的预测 | 新平均损失 | 相比初始变化 |
| --- | --- | ---: | --- |
| 不改变 | $[0,0,0]$ | $0.6667$ | — |
| 只将 $w_1$ 增加到 $0.1$ | $[0.1,0,0.1]$ | $0.5400$ | 下降 $0.1267$ |
| 只将 $w_2$ 增加到 $0.1$ | $[0,0.1,0.1]$ | $0.6067$ | 下降 $0.0600$ |
| 只将 $b$ 增加到 $0.1$ | $[0.1,0.1,0.1]$ | $0.5433$ | 下降 $0.1233$ |

> 梯度绝对值大 ≠ 特征永远更重要：偏导数只描述当前参数位置附近的局部变化率，它还受特征量纲、尺度以及特征间相关性影响。

---

## 四、暂存素材：迁往模块 3（神经网络的训练原理）

### 4.1 梯度向量、链式法则与两层网络反向传播（原 `M0-27`~`M0-40`，配图 `02`/`03`/`04`）

$$
\nabla L=\begin{bmatrix}
\partial L/\partial w_1\\
\partial L/\partial w_2
\end{bmatrix}
\tag{原 M0-27}
$$

$$
z=2x+1,\qquad y=z^2
\tag{原 M0-28}
$$

$$
\frac{dy}{dx}=\frac{dy}{dz}\cdot\frac{dz}{dx}
\tag{原 M0-29}
$$

两层线性模型（注意此处为演示链式法则，未加非线性激活函数）：

$$
h=wx+b_1,\qquad
\hat y=vh+b_2,\qquad
L=\frac12(\hat y-y)^2
\tag{原 M0-30}
$$

取 $x=2, y=3, w=1, v=0.5, b_1=b_2=0$：

$$
h=1\times2+0=2,\qquad
\hat y=0.5\times2+0=1,\qquad
L=\frac12(1-3)^2=2
\tag{原 M0-31}
$$

反向求导：

$$
\frac{\partial L}{\partial\hat y}=\hat y-y=-2
\tag{原 M0-32}
$$

$$
\frac{\partial L}{\partial v}
=\frac{\partial L}{\partial\hat y}
\frac{\partial\hat y}{\partial v}
=(-2)\times h=-4
\tag{原 M0-33}
$$

$$
\frac{\partial L}{\partial w}
=\frac{\partial L}{\partial\hat y}
\frac{\partial\hat y}{\partial h}
\frac{\partial h}{\partial w}
=(-2)\times0.5\times2=-2
\tag{原 M0-34}
$$

$$
\frac{\partial L}{\partial b_2}=-2,
\qquad
\frac{\partial L}{\partial b_1}=(-2)\times0.5=-1
\tag{原 M0-35}
$$

取 $\eta=0.1$ 更新：

$$
\begin{aligned}
w_{\text{new}}&=1-0.1(-2)=1.2\\
v_{\text{new}}&=0.5-0.1(-4)=0.9\\
b_{1,\text{new}}&=0-0.1(-1)=0.1\\
b_{2,\text{new}}&=0-0.1(-2)=0.2
\end{aligned}
\tag{原 M0-36}
$$

重算前向传播：

$$
h_{\text{new}}=1.2\times2+0.1=2.5
\tag{原 M0-37}
$$

$$
\hat y_{\text{new}}=0.9\times2.5+0.2=2.45,
\qquad
L_{\text{new}}=\frac12(2.45-3)^2=0.15125
\tag{原 M0-38}
$$

零梯度特例：

$$
h=wx,\qquad\hat y=vh
\tag{原 M0-39}
$$

$$
\frac{\partial L}{\partial w}
=\frac{\partial L}{\partial\hat y}\cdot v\cdot x
\tag{原 M0-40}
$$

### 4.2 PyTorch Autograd 训练接口

```python
optimizer.zero_grad()        # 清空上一次累计的梯度
prediction = model(X)       # 前向传播
loss = loss_fn(prediction, y)
loss.backward()             # 自动微分：求梯度
optimizer.step()            # 优化器：更新参数
```

### 4.3 Softmax 数值稳定、交叉熵与梯度推导（原 `M0-44`~`M0-52`，配图 `05`）

$$
p_i=\frac{e^{s_i-c}}{\sum_j e^{s_j-c}}
\quad\text{其中通常令 }c=\max_j s_j
\tag{原 M0-44}
$$

$$
\boxed{L=-\sum_{i=1}^{K}y_i\ln(p_i)}
\tag{原 M0-45}
$$

$$
\boxed{L=-\ln(p_{\text{正确类别}})}
\tag{原 M0-46}
$$

| 模型给正确类别的概率 | 对应 Loss（约数） |
| ---: | ---: |
| 0.99 | 0.010 |
| 0.90 | 0.105 |
| 0.50 | 0.693 |
| 0.10 | 2.303 |
| 0.01 | 4.605 |

$$
\boxed{\frac{\partial L}{\partial s_i}=p_i-y_i}
\tag{原 M0-47}
$$

$$
p\approx[0.665,0.245,0.090],\quad y=[1,0,0]
\tag{原 M0-48}
$$

$$
\nabla_s L\approx[-0.335,\ 0.245,\ 0.090]
\tag{原 M0-49}
$$

$$
S=XW+b
\tag{原 M0-50}
$$

$$
\boxed{\nabla_WL=\frac1N X^T(P-Y)}
\tag{原 M0-51}
$$

$$
\boxed{\nabla_bL=\frac1N\sum_{i=1}^{N}(P_i-Y_i)}
\tag{原 M0-52}
$$

```python
import torch
from torch import nn

logits = torch.tensor([[2.0, 1.0, 0.0]])  # (1, 3)
target = torch.tensor([0])                # 正确类的索引
loss = nn.CrossEntropyLoss()(logits, target)
print(loss.item())                         # 约 0.4076
```

```python
import numpy as np

logits = np.array([2.0, 1.0, 0.0])
target = 0

shifted = logits - np.max(logits)  # 数值稳定
exp_scores = np.exp(shifted)
probs = exp_scores / np.sum(exp_scores)
loss = -np.log(probs[target])

grad_logits = probs.copy()
grad_logits[target] -= 1

print("probs:", probs)         # 约 [0.6652, 0.2447, 0.0900]
print("loss:", loss)           # 约 0.4076
print("grad:", grad_logits)   # 约 [-0.3348, 0.2447, 0.0900]
```

---

## 五、暂存素材：迁往模块 8（评价、实验设计与复现）

### 概率校准（Calibration）边界

Softmax 产出的只是「形式上和为 1 的合法分布」。模型输出 0.90 并不自动代表现实中有 90% 的准确率——概率与实际频率是否一致，属于概率校准（Calibration）要解决的问题。

---

## 六、暂存扩展知识（不强制进入主线）

### 高维鞍点与局部极小值（原 `M0-08`、`M0-09`）

- 鞍点（Saddle Point）：在部分方向像谷底、在另一部分方向像山顶。

$$
L(w_1,w_2)=w_1^2-w_2^2
\tag{原 M0-08}
$$

- 真正的局部最小值：周围所有微小方向都不会让损失下降，简单增加维度仍可能保留它。

$$
L(w_1,w_2)=f(w_1)+w_2^2
\tag{原 M0-09}
$$
