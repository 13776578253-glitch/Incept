# Roadmap 模块契约 (`@incept/roadmap`)

## 定位与硬红线

1. **人写跨项目集成面（反自动派生红线）**：路线图记录高度抽象、跨项目的人工规划，**绝不从 `docs/BACKLOG.md` 或任何仓库文档自动派生条目**。
2. **完整双语对等**：所有文本字段（`title`、`summary`、`detail`、`links[].label`）必须以 `{ en, zh }` 成对提供，校验拒绝缺失任一语种的输入。
3. **存储与分层边界**：沿用进程内 feature 包分层（`domain` / `ports` 禁 React、Next、Node；Prisma schema 与 client 归属 `@incept/db`，包内拥有 `RoadmapRepository` 端口与 Prisma adapter）。示例 fixture 只允许存在于 `src/testing/`，禁止将业务内容硬编码进 `messages` JSON 或常量。
4. **访问与表面边界**：
   - 公开页对非 Owner 访客隐藏全部写控件（`Editor`、`Backlog +`、下拉改态、`Undo`/`Delete`、导入入口）。
   - 写入接口（`/api/internal/roadmap/**`）必须经过服务端 Owner 鉴权与同源校验，非 Owner 返回 `404`。
   - 路线图与图谱（Atlas）是并列项目表面，受项目持久化字段 `roadmapEnabled` / `atlasEnabled` 控制；`?locked=<surface>` 仅为提示参数，不是权限真源。每个项目当前对应单一路线图工作面，路线图不属于图谱目录。
5. **轻量活动流**：不新增状态审计表，直接基于条目 `createdAt` / `updatedAt` 驱动右侧日期与活动时间线。

## JSON 导入契约（纯追加、目标绑定）

入口：`设置 → 项目与功能 → 数据导入`（原生 `.json` 文件上传，单事务写入 `POST /api/internal/roadmap/import?projectKey=...&surface=...`）。

### 核心不变量
- **纯追加、绝不覆盖**：若条目显式声明的 `key` 在数据库中已存在，或单次清单内 `key` 重复，事务全量回滚并报错。未提供 `key` 时按英文标题自动生成防碰撞 slug。
- **目标强绑定**：顶层或条目中若显式声明 `projectKey` / `surface` / `roadmapKey`，必须与弹窗选中的目标严格一致，否则拒收；省略时自动绑定所选目标。
- **弹窗内联反馈**：成功条数与失败原因直接展示在导入弹窗内，失败时保留当前目标便于修正重试。

### 字段与枚举规范

| 层级 | 字段 | 必填 | 约束 |
| :--- | :--- | :---: | :--- |
| 顶层 | `entries` | 是 | 非空数组 |
| 顶层 | `projectKey` / `surface` / `roadmapKey` | 否 | `surface` 仅限 `"roadmap" \| "atlas"`；提供时须与目标一致 |
| 条目 | `title` / `summary` | 是 | `LocalizedText`（`{ "en": "非空", "zh": "非空" }`） |
| 条目 | `status` | 是 | 必须命中目标看板已定义的列状态（见下表） |
| 条目 | `type` | 是 | `"feature" \| "improvement" \| "maintenance"` |
| 条目 | `priority` | 是 | `"high" \| "middle" \| "low" \| "none"` |
| 条目 | `key` | 否 | 小写字母/数字/连字符；已存在即拒绝 |
| 条目 | `detail` | 否 | `LocalizedText` |
| 条目 | `order` | 否 | 数字；缺省取当前列最大位置 `+ 10` |
| 条目 | `links` | 否 | `Array<{ label: LocalizedText, href: string }>` |

### 标准看板列状态

- **Roadmap**：`reviewing`（Backlog） / `unstarted`（Next up） / `active`（In Progress） / `completed`（Done） / `canceled`（Canceled，按板定义）
- **Planning Board（Atlas）**：`unstarted`（Planned） / `active`（Building） / `completed`（Shipped）

### 弹窗单框编辑规则
- Owner 在详情弹窗编辑时，`Title` 按 ` / ` 拆分双语；`Summary` / `Detail` 更新当前语种并在另一语种为空时以当前文本兜底，确保始终满足双语对等不变量。
