# Git 历史处置登记（2026-11-29）

## 口径与实查方法

本登记以仓库现有 Git refs 为准。`main`、`origin/main` 均为 `0d5cb80`；`origin/HEAD` 指向 `origin/main`。实查使用 `git branch -a -vv --no-abbrev`、`git for-each-ref refs/tags`、`git merge-base --is-ancestor <ref> main`、`git ls-tree`，并对指定提交使用 stable `git patch-id`。带 tag 对象的引用先剥离到提交再判断祖先关系。

- **merged**：ref 指向的提交可由 `main` 到达；对 tag 而言，这只说明提交进入主线历史，不代表现今生产环境仍运行该版本。
- **patch-equivalent**：提交未进入主线祖先链，但补丁与主线提交等价。
- **selectively imported**：仅部分内容、补丁或结果进入主线，不能据此整体合并原分支。
- **superseded**：后续方向已取代该实验或快照；保留 ref 不等于继续采用。
- **git-only**：证据只由相应 Git ref 保留且不可由 `main` 到达；不据此推断代码是否以其他形式被覆盖，也不推断生产状态。
- **unresolved**：Git 证据不能确定目标系统或生产操作的最终状态，需要独立核实。

## 本地与远端分支

| Ref | 实查位置 | 处置 | 证据与边界 |
| --- | --- | --- | --- |
| `main` | `0d5cb80` | merged | 当前基线。 |
| `origin/main`、`origin/HEAD` | `0d5cb80` | merged | 与本地 `main` 一致；`origin/HEAD` 只是远端默认分支指针。 |
| `backup/main-pre-rebuild-2026-11-13` | `2415125` | selectively imported | 不是 `main` 祖先。`ef52f02` 与主线 `171954d` patch-id 相同；`ceb324b` 的 DBML、导航等资料由 `3a5d614` 选择性保留，但公开生产审计未随该提交保留。其余差异不构成整体合并依据。 |
| `integrate/2026-11-13-docs-and-hotfix` | `31bd9ce` | selectively imported | 不是 `main` 祖先。cgroup memory admission 修复 `93ce520` 已由主线 merge `1bc7142` 纳入；文档仅选择性保存。不得整体合并此保存分支。 |
| `preserve/local-docs-2026-11-12` | `1f30dfb` | selectively imported / superseded | 不是 `main` 祖先。文档按主线后续提交选择性保留；其中包含的旧 operations mock 不作为当前实现来源。不得整体合并此保存分支。 |
| `feature/operations-console` | `5b2a142` | superseded | 旧 mock operations console 未进入主线；当前真实运维界面由后续 `2134d20` 等主线工作取代。 |
| `feature/sync-tray` | `d17bae4` | selectively imported | `8a357e0` 只导入审查后的 native client，明确不带 legacy sync code，分支本身未合并。`158aa82`、`b16ef0b`、`1143a68`、`e40c349`、`4f03bf3` 随后继续演进。仅回收指定文字文档。 |
| `codex/consolidate-v4-20261020`、`origin/codex/consolidate-v4-20261020` | `42d248b` | superseded | 不是 `main` 祖先。`selectCaptureMode` 在该提交存在，而 `main` 无此符号；当前采用更保守的校验与受控 rebase，不能回灌旧整合方案。 |
| `codex/production-readiness`、`origin/codex/production-readiness` | `9223d7e` | selectively imported | 不是 `main` 祖先，但其 `/.tmp/` 临时构建目录忽略结果已存在于 `main:.gitignore`。无需为同一规则合并分支。 |
| `fix/sync-codex-lineage-recovery`、`origin/fix/sync-codex-lineage-recovery` | `3f1b8d7` | selectively imported / unresolved | 分支含 `c2560b8`、`3f1b8d7`，不是 `main` 祖先；独有 handoff 仅回收到 `docs/research/`。与主线 `5e531ca` 的对照只支持“部分代码语义已覆盖”，不能证明目标生产 rebase 的最终状态；该状态未核实。 |
| `origin/perf/navigation-responsive` | `c9b39d3` | patch-equivalent | 不是 `main` 祖先，但 `c9b39d3` 与主线 `085c0ed` 的 stable patch-id 均为 `d6dc6a24d5650cf12d0f986d18cb5ac38e053c09`。无需再次应用。 |

`backup/*`、`preserve/*`、`integrate/*` 都是保存或整合证据，不得因为其中部分结果已在主线而整体合并。

## Tags

下表覆盖当前全部 26 个相关 tag。短哈希为 tag ref 的对象；annotated tag 的 merged 判断针对其剥离后的提交。

| Tag | Ref 对象 | 处置 | 说明 |
| --- | --- | --- | --- |
| `archive/design-system-v2-2026-11-21` | `8d921b5` | superseded | 实验未进入主线；后续 Web Frontend v2 经 `b485a05` 合入并取代其方向。只回收指定八份文字报告。 |
| `snapshot-2026-10-17` | `7021583` | git-only / superseded | Phase 0–4 与 operations prototype 拆分前快照，不是 `main` 祖先；只作历史快照。 |
| `style-exploration-latest` | `b611b04` | superseded | 设置页样式探索未进入主线，后续 Web Frontend v2 取代该方向。 |
| `style-optimization-saved` | `a62bbd1` | superseded | 保存的样式实验，不是 `main` 祖先；不得把 tag 名称中的 saved 解释为已合并。 |
| `style-optimization-saved-worktree` | `b373175` | superseded | 与 `style-optimization-saved` 的 tip tree 均为 `181b61c3ed9f8d42fd34b8442f4c001b991bd08d`，但提交链不同；仍是已被后续方向取代的快照。 |
| `phase5-release-20261017` | `d87cbc6` | merged | 剥离后的 release source/build 提交可由 `main` 到达。 |
| `phase5-release-20261017-evidence` | `5e501ef` | git-only | 剥离后的 evidence 提交不可由 `main` 到达；保留为 Git 证据，不推断当前生产状态。 |
| `phase5-caddy-release-20261018` | `03e4bce` | merged | 剥离后的 source/build 提交可由 `main` 到达。 |
| `phase5-caddy-release-20261018-evidence` | `bcb5f9b` | merged | 剥离后的 manifest/WSS evidence 提交可由 `main` 到达。 |
| `phase5-caddy-release-20261018-r2` | `15c8401` | merged | 剥离后的 r2 修复提交可由 `main` 到达。 |
| `phase5-caddy-release-20261018-r2-evidence` | `e66d0cf` | git-only | 剥离后的 production evidence 提交不可由 `main` 到达；不得写成当前已验证。 |
| `phase5-sync-hotfix-20261018` | `7566c0f` | merged | 剥离后的 hotfix 提交可由 `main` 到达。 |
| `phase5-sync-hotfix-20261018-e2e` | `d4835fa` | git-only | 隔离 WSS evidence 仅由该 tag 历史保留。 |
| `phase5-sync-hotfix-20261018-evidence` | `baf125b` | git-only | hotfix evidence 与 adoption precheck 不可由 `main` 到达；precheck 不等于已采纳。 |
| `phase5-sync-hotfix-20261018-r2` | `7cac100` | git-only / superseded | annotated tag 剥离到 `b732076`，不可由 `main` 到达；其 `packages/dashboard/tools/phase5/maintenance.ts` 路径在 `main` 已不存在。保留证据，不回灌旧工具。 |
| `sync-2026-10-28-roadmap` | `dfdcd23` | merged | 剥离后的提交可由 `main` 到达。 |
| `sync-2026-10-29-dashboard-read` | `c84e8ee` | merged | 剥离后的提交可由 `main` 到达。 |
| `sync-2026-10-29-envelope` | `5128774` | merged | 剥离后的提交可由 `main` 到达。 |
| `trusted-sync-mvp-20261018` | `ad7b8c1` | merged | 剥离后的提交可由 `main` 到达。 |
| `trusted-sync-mvp-20261018-r2` | `8f74914` | merged | 剥离后的提交可由 `main` 到达。 |
| `trusted-sync-mvp-20261018-r3` | `7cb24eb` | merged | 剥离后的提交可由 `main` 到达。 |
| `trusted-sync-mvp-20261018-r4` | `7e6edde` | merged | 剥离后的提交可由 `main` 到达。 |
| `trusted-sync-mvp-20261018-r5` | `12559dc` | merged | 剥离后的提交可由 `main` 到达。 |
| `trusted-sync-mvp-20261018-r6` | `59553b5` | merged | 剥离后的提交可由 `main` 到达。 |
| `trusted-sync-mvp-20261018-r7` | `e05b8af` | merged | 剥离后的提交可由 `main` 到达。 |
| `trusted-sync-mvp-20261018-r8` | `f402cfd` | merged | 剥离后的提交可由 `main` 到达。 |

## 未核实事项

- Codex 目标生产 rebase 的最终状态未核实。本登记不写成“已完成”，也不写成“未完成”；历史 handoff 只代表其记录时点。
- Git-only evidence 不能替代生产环境核验；merged 也只描述 Git 可达性。
- 历史文档内的截图、绝对路径、命令、相对链接和状态描述均只代表原始 ref 的记录时点。
