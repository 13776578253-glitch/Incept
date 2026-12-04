# Music 模块契约 (`@incept/music`)

## 定位与分层边界

`@incept/music` 是进程内六边形架构 feature 包，宿主（`apps/web`）仅保留 mount 注册、API route re-export stub、路径装配与 `authorizeOwner` 注入：

- **纯净层（`core` / `domain` / `ports`）**：禁止依赖 React、Next 或 Node 内置模块；`core` 仅允许本目录相对导入（由 `core-purity.test.ts` 守卫）。
- **编排与适配层**：`application` 负责用例编排；`adapters` 实现 `MusicRepository`（Prisma）与媒体读写；`next` 导出 route handler 工厂；`react` 导出播放器与设置面板；`cli` 承接批量迁移与清理命令（根 `scripts/content/music-*.mjs` 仅做薄转发）。
- **Prisma 归属**：Schema、migration 与 Client 永久归属 `@incept/db`，包内不拆分数据库。
- **鉴权端口**：只接受单一门禁函数 `authorizeOwner(request): Promise<boolean>`，包内不感知会话、角色或同源细节；非 Owner 对写入路由一律返回 `404`。
- **路径注入**：`contentRoot`、`mirrorDirectory` 由宿主/CLI 显式注入，严禁在包内探测仓库根路径。
- **宿主兼容面（冻结）**：
  - 所有请求路径统一走导出常量 `musicEndpoints`，禁止组件散写 URL。
  - `localStorage` 键保持 `incept-music-player-preferences` 与 `incept-music-player:v1:floating-ui`。
  - 依赖宿主 CSS 变量 `--z-feature-floating` 与 `--navbar-height`；`music-player-floating.tsx` 允许有界引入 `next/navigation` 的 `usePathname`。
  - 扩展只允许通过 `ports`、`adapters`、mount manifest 与 `SettingsSectionContribution` 进入（服务端 loader 闭包留在 `apps/web/src/mount/server.ts`，不得进入客户端包图）。

## 网页创作与数据不变量

网页端（设置 → 音乐）是日常唯一写入路径，数据库与内容寻址镜像为当前真相：

- **一段内容一行**：`MusicTrack.contentHash` 具备唯一索引。同字节再次上传只复用已有行（同库返 `existing`、新库补归属返 `membership-added`、命中停用行返 `deactivated` 且不自动恢复）。相似标题/时长仅做疑似重复提示，绝不自动合并。
- **格式由字节决定**：逐文件原始字节流落盘（上限 128 MB，支持 `.mp3` / `.wav` / `.flac` / `.ncm`）。`.ncm` 在服务端静默解密，内嵌元数据优先于音频标签。落盘后按文件头 12 字节嗅探真实格式并以 `music-metadata` 校验出有效采样率，嗅探结果决定镜像扩展名与 MIME，拒绝伪装或无音频流的文件。
- **内容寻址镜像**：发布路径固定为 `/_music-media/<sha256>.<ext>`，数据库 `audioUrl` 永不存本机绝对路径。音乐按决策为公开内容。
- **停用与媒体回收分离**：
  - 删除默认停用（`isActive=false`），保留媒体；曲库停用前必须显式转移成员，**最后一个启用曲库禁止停用或删除**，保证每条活跃曲目至少属于一个活跃曲库。
  - 彻底删除曲目行需显式确认，且 **API 永不直接删除镜像文件**（防并发复用竞态）。无引用孤儿媒体统一由 `pnpm music:cleanup --apply` 在无写入者时回收（只碰内容寻址文件，不碰 `.upload.tmp`）。
- **播放器队列语义**：切换曲库通过适配层过滤后向 `core` 派发 `tracksLoaded`；目录/网络失败表现为适配层状态，不触发 `core` 的音频 `errored`。

## CLI 批量迁移与文件夹即曲库契约

`pnpm music:manifest` / `pnpm music:import` 仅用于换机、重建或大批量初始迁移：

- 扫描 `MUSIC_CONTENT_ROOT`，首级含音频的目录必须带数字前缀（如 `01-播客/`、`02-音乐/`），前缀仅决定新曲库初始顺序并从 key 与标题剥离；根目录散装文件归入 `default` 曲库。
- `music.json` 含顶层 `libraries` 时为权威模式（必须声明 `default`，未声明曲库停用，成员关系按清单重写；引用未声明曲库或曲目 `libraries: []` 为硬错误）。
- 磁盘上消失的文件保留在清单中而不自动移除，避免下次导入静默停用。改曲库文件夹名会改变文件路径并派生新 `trackKey`，仅改显示名应修改 `title`。
