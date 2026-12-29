# 旅行手账档案馆（Travel Journal Archive）

基于单实例 **MapLibre GL JS 3D 卫星地球** 与 **Supabase PostgreSQL / Auth / Storage** 构建的个人旅行档案馆。以地球经纬度作为空间索引，承载共享地球封面、动态旅行画廊、相纸挂卡、旅程轨迹、暖纸地点档案抽屉、4 类正文块手记阅读、Special Journal 闪回播放器，以及受 RLS 与管理员白名单保护的内容管理后台。

> 文档核对：2026-12-30。功能、迁移与依赖核对基于 2026-12-26 的代码提交 `ce1a4a6`；本次只更新 README，不改变代码状态。依赖实际解析版本以 `package-lock.json` 为准。仓库不能证明线上部署、Supabase 配置或云端数据状态，相关状态以对应平台为准。

---

## 一、线上地址与分支

- **正式生产站（`main` 分支）**：https://travel-journal-archive.netlify.app
- **开发预览站（`dev` 分支）**：https://dev-preview--travel-journal-archive.netlify.app
- **GitHub 仓库**：https://github.com/Paradoxovski/travel-journal-archive
- **当前分支与标签**：
  - `main`：已验收稳定版本；截至文档核对时已包含最新代码并与 `dev` 对齐，不再停留在 Phase 3 标签。
  - `dev`：日常开发与集成分支；截至文档核对时与 `main` 对齐。
  - 历史阶段标签保留：`v1.1.1-phase-0`、`v1.1.1-phase-1`、`v1.1.1-phase-2`、`v1.1.1-phase-3`。
  - 分支约定：独立工作使用 `feature/<主题>` 或 `fix/<主题>`；`main` 仅在用户明确验收并授权后更新。

---

## 二、核心功能

### 公开浏览端

- **共享单实例地球封面与开场**：进入档案馆前即可拖拽旋转 3D 地球；点击进入后复用同一 MapLibre 实例，不重复创建地图。开场包含加载进度与封面标题揭示，并遵守 `prefers-reduced-motion`；带有效浏览快照返回或直链回退进入时跳过封面。
- **动态旅行画廊（旅图橱窗）**：聚合已发布手记正文图、闪回图、手记封面与地点真实封面，去重后按真实媒体展示。默认收起为「旅图画廊」书签与真实缩略图轮播（移动端为右上星空区的 98×80 预览卡，进入行政区域时自动下移避让面包屑）；展开后为自适应宽度的连续流动杂志画报，支持暂停 / 继续、拖动暂停浏览、滚轮或上下滑动换图、点击照片定位、桌面拖拽调宽与双击约 80% 伪全屏。带 `locationId` 的照片会飞往真实地球坐标并打开地点档案；无定位照片进入静赏预览，不伪造坐标。橱窗与静赏预览均接入真实点赞状态与计数。
- **地图渲染与资源调度**：MapLibre GL JS `6.23.0` 封装于 `src/features/map/`。使用 `instant-sat://` 自定义底图协议与 `clouds://` 程序化球面云层；常驻 Z0–Z2 全球低层级卫星垫底层，Z3+ 使用 320 条 / 40 MiB 的 LRU 缓存，并带 10 分钟 TTL、多等待者取消隔离、超时重试与低内存设备门控。常规设备在普通路由切换间保留未过期会话缓存；进入地图前还会在空闲时预热共享 MapLibre Worker（`saveData` 或低内存设备跳过）。P0–P5 分级预加载调度器负责去重、并发控制、交互让位与失败退避。移动端（≤768px）另有适配：`pixelRatio` 上限 `1.5`、地图内部瓦片缓存上限 `384`（桌面 `1.75` / `1024`），并使用更广的专属相机缩放（封面 Z3.15、全球复位 Z1.65；桌面封面 Z3.75、全球复位 Z2.55）。
- **球面交互与图层**：支持 3D Globe / 2D Mercator 切换、地球慢速自转（遵守 `prefers-reduced-motion`）、当前中心视角复位、球面照片挂卡 / 极简点模式切换、路网与地名标注（Z9+）、旅程轨迹虚线与程序化云层开关。3D 地形与山体阴影默认关闭，用户开启后按需探测公开 DEM 并在 Z4.2+ 显示。
- **四态行政区域导航**：按 `WORLD → CHINA_OVERVIEW → PROVINCE_DETAIL` / `REGION_DETAIL` 逐级探索。世界层展示中国、欧洲与非欧洲多地点国家的区域合并卡，非欧洲单地点国家直接展示地点卡；进入中国总览后按省级显示挂卡，省详情以及欧洲 / 国家详情内展示该区域内全部真实地点。可点击合并卡进入，也会在放大或缩小时依据带滞回的动态阈值自动进入下一级或逐级退回；进入省详情或区域详情后不再自动继续下钻。左上角提供面包屑与返回上一级，左下角提供缩放读数、放大 / 缩小与「地球」全局复位；`Esc` 可跳出当前区域。中国省级归属优先使用数据库 `province` 字段，缺失时以离线省级边界按 WGS-84 坐标匹配回退（只影响展示归属，不改写数据库与坐标）。边界数据位于 `public/geo/`，为 Natural Earth Public Domain 数据集（34 个中国省级单元、234 个世界国家 / 地区单元）。
- **挂卡避让与地点档案抽屉**：已取消按屏幕距离的空间聚类，区域详情内每个真实地点均为独立挂卡；区域合并挂卡仅表示行政区域，显示「N 处」，单地点挂卡显示已发布手记数「N 篇」。正面可见卡不因拥挤被静默隐藏或降级；Marker 锚点保持真实经纬度，仅相纸卡本体在限定半径内局部避让（桌面 ≤180px、移动端 ≤86px，WORLD 态不偏移），并结合球面景深、地球背面隐藏与禁交互（进出带迟滞）、UI 面板遮挡柔化和视口边界约束。右侧暖纸地点档案抽屉支持自由调宽 / 双击约 80% 伪全屏，覆盖照片 Hero、地点档案与关联手记全文；手记全文内联展示，复用 `BlockRenderer`、图片点赞、评论区，并保留「全屏阅读」入口与「返回旅图画廊」。
- **检索、时间探索与无 WebGL 降级**：主菜单分为「探索 / 时间 / 地图工具」三个分段，另有「关于档案馆」弹层；提供跨地点、国家 / 地区、旅程、手记与年份的实时搜索，支持年份、国家与特殊记忆筛选，并按年月分组时间线。WebGL 不可用或初始化失败时切换到纸质 `ArchivalDirectory`，提供独立的搜索、年份与特殊记忆筛选，不阻断内容浏览。
- **公开账号与互动**：访客可通过 Supabase Auth 注册 / 登录并设置显示名称；地图档案页进入后右上角显示用户头像入口，手记阅读页顶栏也有内联入口，管理员可从同一账户菜单进入 `/admin`。已登录用户可发表评论（最多 1000 字，可删除自己的评论）、为手记图片与旅图画廊照片点赞 / 取消点赞；未登录时点赞会唤起登录 / 注册面板；浏览者可公开读取已发布手记的评论与点赞计数。地图页用户栏会为画廊、地点档案等面板自动避让，主动打开账户面板时临时恢复入口可点击。
- **多形态手记阅读与 Special Journal 闪回**：手记正文使用 4 类可排序的 JSONB 块：`heading`（2 / 3 级标题）、`text`、`image` 与 `dual_image`；支持图片灯箱、阅读进度、返回地图快照、评论、图片点赞及闪回重播。`flashback_config` 是手记级播放配置（`slow` / `cinema` / `fast` 与逐图取景），不是正文块类型；只有 `node_type = 'special'` 且存在可播放图片时才自动触发（减弱动态偏好下不自动播放）。正式闪回全屏铺图，只保留左上标题与右上幕数 / 跳过，失败或无图时自动跳过且不阻塞阅读；编辑器可逐图调整 1–3 倍放大与横纵取景并全屏预览。
- **状态快照与直链回退**：阅读前保存 UUID 级 `MapBrowsingSnapshot`（含投影、图层、搜索与抽屉状态）；无快照或快照无效时按「主地点 → 首个关联地点 → 默认全球视角」三级回退。相机运行时由 `MapController` 管理；`useBrowsingStore` 只保留 UUID 级跨页状态与一次性内存快照。

### 管理员后台（`/admin/*`）

- **鉴权与路由守卫**：基于 Supabase Auth、`private.admin_users` 白名单与 `public.is_current_user_admin()` RPC 探测；后台路由懒加载并由 `AdminRouteGuard` 保护。真正的安全边界是数据库 `GRANT` / RLS / 受控 RPC 与 Storage Policies，而不是前端隐藏入口。
- **概览与使用引导**：概览展示已发布 / 草稿 / 已归档手记、旅程、地点、媒体总数、最近更新与待授权提醒，并提供常用入口。后台提供「后台使用引导」Spotlight 交互式导览，可随步骤自动切换页面。
- **旅程、地点与手记管理**：旅程与地点支持新增 / 编辑 / 删除；旅程站点通过 `admin_reorder_trip_stops` 单事务 RPC 排序，手记块通过 `admin_reorder_journal_blocks` 排序。地点可按国家 / 地区分组，支持地名检索（ArcGIS 主源，Photon / Nominatim 兜底，返回 WGS-84 候选坐标并分别填充 `province` / `city` / `region` 等结构化字段）；表单提供可选的「省 / 一级行政区」与「城市 / 二级行政区」字段，并对真实封面回退。手记列表按主地点国家 / 地区分组，新建 / 编辑时可从已有作者建议中补全姓名与昵称；支持 `draft` / `published` / `archived` 状态与 `permission_status = 'pending'` 禁发布约束。
- **4 块手记编辑器与崩溃恢复**：与公开阅读页共用 `BlockRenderer` 做实时预览，4 类块均可增删、排序与编辑；桌面滚动、移动端标签切换会跟随当前块。手记级 `FlashbackConfigPanel` 支持逐图放大 / 取景与全屏实时预览，保存至 `flashback_config`。基于 IndexedDB 的本地崩溃快照按手记隔离，包含 `beforeunload` / `pagehide` / `visibilitychange` 紧急落盘、差异去重与云端更新时间比较；只有云端保存全部成功后才清理快照，失败时保留恢复现场。
- **去 EXIF 上传与媒体库**：支持拖拽 / 多选批量上传（2 并发，右侧可拉出的进度橱窗），浏览器端按 EXIF 朝向重绘并去除元数据，输出展示图（最长边 1600）与缩略图（最长边 400）双规格 WebP，不支持 WebP 时回退 JPEG；单张原图限制 20 MB。媒体库支持多级嵌套文件夹、创建子文件夹、重命名、移动、批量选择 / 批量移动 / 删除文件夹、按「包含子文件夹照片」筛选，以及将照片移动到其他文件夹；删除文件夹只影响分组关系，不删除照片或 Storage 对象。
- **安全删图状态机**：删图走「前置 IndexedDB 状态机（`prepared` / `db_deleted` / `unknown`）→ `public.admin_delete_media_checked(uuid)` 数据库检查并删除 → 确认后清理 Storage」流程。数据库会检查旅程 / 地点 / 手记封面、正文块与闪回的全部媒体引用，有引用时以 `23503` 拒绝；超时或结果不确定时不盲删 Storage，保留路径供重试。

---

## 三、技术栈与系统架构

| 层级 | 技术选型（锁文件实际解析版本） |
| :--- | :--- |
| 前端框架 | React `19.3.1` + React DOM `19.3.1`；Vite `6.4.6`；TypeScript `5.9.3` strict |
| 地图引擎 | MapLibre GL JS `6.23.0`（`package.json` 精确锁定；仅 `src/features/map/` 直接依赖） |
| 样式体系 | CSS Modules + 全局 Design Tokens（暗夜黑曜石 HUD × 画廊相纸 × 暖纸阅读），无 UI 框架 |
| 状态与路由 | Zustand `5.1.0` + React Router DOM `7.18.8` |
| 后端与存储 | Supabase PostgreSQL 17 / Auth / Storage（`journal-media` 桶）+ `@supabase/supabase-js` `2.120.1` |
| 部署与 CI/CD | GitHub Actions（Node 22）+ 固定版 `netlify-cli@27.31.0`（`dev` → Draft Preview，`main` → Production） |

- **纯前端 SPA**：没有自建业务后端或 Edge Functions；浏览器经官方 Supabase 客户端访问 PostgREST / Auth / Storage，权限由数据库 GRANT、RLS、受控 RPC 与 Storage Policies 强制，不依赖前端隐藏按钮。
- **地图边界**：只有 `src/features/map/` 直接依赖 MapLibre；`MapCanvas` 对外暴露命令式 `MapCanvasHandle`，React 页面不直接 `new Map()`。`MapController` 管理相机、图层、预加载与 Marker，禁止逐帧把相机写入 Zustand。
- **数据边界**：公开读取统一经 `PublicArchiveRepository` / `archiveRepository`，活动实现为 `supabaseArchiveRepository`；Mock 仅用于显式测试 / 参考。`useAuthStore` 只存派生登录态，不复制 Supabase Session；IndexedDB 仅用于编辑器崩溃恢复与删图清理恢复。

### 目录概览

```text
src/
├── app/                # 路由、全局样式与基础入口
├── components/         # 通用壳层组件（PaperDrawerShell / GlassMenuButton / StampBadge 等）
├── features/
│   ├── account/        # 公开用户栏、圆形头像与登录注册事件
│   ├── admin/          # 后台公共样式、路由守卫、分组、作者建议、后台引导与表单组件
│   ├── archive/        # 无 WebGL 档案目录与纯函数检索引擎 archiveSearch.ts
│   ├── cover/          # 共享单实例 3D 地球封面与开场加载
│   ├── editor/         # 4 块编辑器、闪回配置面板与 IndexedDB 崩溃恢复
│   ├── engagement/     # 公开评论、图片点赞按钮与真实点赞状态 Hook
│   ├── flashback/      # Special Journal 闪回播放器、节奏与取景计算
│   ├── gallery/        # 动态旅行画廊（旅图橱窗）、轮播与响应式画报排版
│   ├── journals/       # BlockRenderer（含灯箱）、JournalMetaHeader 与展开转场
│   ├── locations/      # 地点档案抽屉、内联全手记与全文列表
│   ├── map/            # MapLibre 封装（协议 / 缓存 / P0–P5 调度 / 预热 / 四态区域导航 / 离线边界 / 局部避让 / 路线 / 挂卡）
│   ├── media/          # 去 EXIF 双规格图片处理、批量上传与安全删图状态机
│   └── navigation/     # 液态玻璃主菜单（搜索 / 时间线 / 地图工具 / 关于）
├── hooks/              # useMediaQuery / useReducedMotion / useResizableWindow
├── lib/                # ArchiveRepository 抽象（Supabase / Mock）、geocoder、storage、db 类型
├── pages/              # MapPage、JournalReaderPage 及 /admin/* 管理页面
├── stores/             # useBrowsingStore / useAuthStore / useTransitionStore
├── types/              # domain / blocks / snapshot / map 契约类型
└── utils/              # 错误格式化、slug、UUID 等小工具
scripts/
├── backup-archive.mjs        # 只读备份 7 张业务表、restore-data.sql 与媒体文件（范围有限，见下文）
├── check-orphan-storage.mjs  # 只读比对 public.media 与 storage.objects 体检脚本
└── serve-local-preview.cmd   # Windows 本地开发预览启动器
supabase/migrations/    # 10 份有序数据库迁移 SQL
public/geo/             # Natural Earth Public Domain 离线边界数据（中国省级 / 世界国家）
docs/
├── baseline/v1.1.1/    # 只读 V1.1.1 正式技术基准（历史设计资料，不应当作当前进度）
├── reference/          # 历史 HTML 样板归档
├── delivery/           # 交付手册、备份恢复说明、AI 开发记录与地图专项报告
└── COLLABORATION_HANDOFF_TEMPLATE.md  # 协作交接模板
```

---

## 四、数据库结构与 Migration

项目共包含 **10 份有序 Migration**（位于 `supabase/migrations/`）：

1. `20260101000100_schema_and_default_privileges.sql`：创建 `private` schema，收敛默认权限。
2. `20260101000200_admin_users_and_helpers.sql`：`private.admin_users` 白名单、`private.is_admin()`、`public.is_current_user_admin()` 与 `private.is_valid_media_items_array()`。
3. `20260101000300_core_tables_and_checks.sql`：7 张公开业务表（`media`、`trips`、`locations`、`trip_stops`、`journals`、`journal_locations`、`journal_blocks`）及约束 / 索引。
4. `20260101000400_jsonb_media_ref_triggers.sql`：JSONB 媒体引用一致性校验触发器与路径不可变保护。
5. `20260101000500_grants_and_rls.sql`：表级最小权限 `GRANT/REVOKE` 与全表 RLS 策略。
6. `20260101000600_public_views_and_delete_rpc.sql`：公开视图（`public_journals`、`location_map_cards`）、双层删图 RPC 与 `DEFERRABLE` 单事务重排 RPC。
7. `20260101000700_storage_policies.sql`：`journal-media` 桶公开读与仅管理员写 / 删策略。
8. `20260101000800_media_folders.sql`：新增媒体文件夹表及 `media.folder_id`。
9. `20260101000900_media_folders_nesting.sql`：文件夹嵌套层级、层级约束与安全移动支持。
10. `20260101001000_public_engagement.sql`：新增 `journal_comments`、`media_likes` 及公开读取 / 本人写入删除 / 管理员删除的 RLS；**已应用于目标 Supabase 生产项目（详见下方迁移状态）**。

**当前结构概览：** 10 张 `public` 业务 / 互动表（7 张原业务表 + `media_folders` + `journal_comments` + `media_likes`）、私有 `private.admin_users` 白名单、2 个 `security_invoker=true` 的公开视图（`public_journals`、`location_map_cards`）。状态字段使用 text + CHECK，无 Postgres enum；公开内容匿名只读，管理员写入通过 `private.is_admin()` 白名单策略校验。

**地点省 / 市字段的兼容说明：** 当前代码的公开读取与后台地点表单已使用可选的 `locations.province` / `locations.city` 字段，地理编码候选会填充对应的一级与二级行政区；若目标数据库缺少这两列，公开读取与后台保存会按旧列清单自动降级，不阻断地图或管理后台。仓库现有 `supabase/migrations/` 仍为 `0001`–`0010`，**没有**新增 `0011` 迁移文件；因此不能默认生产库已经存在这两列或对应视图列，实际库结构须经授权只读核对。

**已应用迁移状态（2026-12-24 核对）：** 目标 Supabase 项目 `hmtqagnzubtxyebbzfnn` 的远程迁移记录包含 `0001` 至 `0010`；`20260101001000_public_engagement.sql` 已应用，生产库中 `public.journal_comments` 与 `public.media_likes` 已创建，两表的字段、约束、索引、RLS、策略与授权均已直接查询验证，且该迁移未修改此前数据库对象。**这是数据库迁移状态记录，不等于线上部署状态；公开账号、评论、点赞前端已在当前代码实现，线上实际可用性仍以部署版本、Auth 设置与平台状态为准。**

---

## 五、本地开发与部署

### 1. 环境要求与变量

使用 **Node.js 22 + npm**（仓库使用 `package-lock.json`，lockfile v3），不要用 pnpm / yarn，也不随意升级或重生成锁文件。Node 22 也是 GitHub Actions 与 `netlify.toml` 指定版本。

复制 `.env.example` 为 `.env.local`，填入公开配置（**严禁写入 Supabase secret / service_role 等密钥**）：

```dotenv
VITE_SUPABASE_URL=<your-supabase-url>
VITE_SUPABASE_PUBLISHABLE_KEY=<your-publishable-key>
VITE_MEDIA_BUCKET=journal-media
```

### 2. 常用命令

```bash
npm ci                 # 按锁文件安装依赖
npm run dev            # 启动本地开发服务器
npm run typecheck      # TypeScript 严格类型检查
npm run build          # 类型检查 + Vite 生产构建
npm run preview        # 本地预览生产构建产物
```

Windows 也可运行 `scripts\serve-local-preview.cmd [端口]` 一键启动本地 Vite 开发服务器（默认 `5173`，仅监听 `127.0.0.1`）。当前 `package.json` **没有** `test` 或 lint 脚本；CI 执行的是 `npm ci` → `npm run typecheck` → `npm run build`。

### 3. 部署工作流

- `.github/workflows/netlify-build-hooks.yml` 在 `push` 到 `dev` 或 `main` 时运行于 GitHub 托管 `ubuntu-latest`：`actions/checkout@v4` → Node 22 → `npm ci` → `npm run typecheck` → `npm run build` → 检查 `dist/index.html` → 使用固定版 `npx --no-install netlify deploy --no-build --dir=dist` 部署 Actions 产物。
- `dev` → `deploy-dev-preview`（Draft Preview，别名 `dev-preview`）；`main` → `deploy-main-production`（`--prod` 正式部署）。推送 `main` 会触发生产发布，只有明确验收并授权后才能推送。
- `netlify.toml` 设置 `ignore = "exit 0"` 跳过 Netlify 原生重复构建，`/assets/*` 长期不可变缓存、`/index.html` 禁止缓存、SPA `/* → /index.html 200` 回退；`NODE_VERSION = "22"`。
- 构建时 `VITE_SUPABASE_URL` 与 `VITE_SUPABASE_PUBLISHABLE_KEY` 取自 GitHub Actions `vars.VITE_* || secrets.VITE_*`；`VITE_MEDIA_BUCKET` 只取 `vars.VITE_MEDIA_BUCKET || 'journal-media'`。`NETLIFY_AUTH_TOKEN` 与 `NETLIFY_SITE_ID` 只在部署步骤由 Actions secrets 注入，前端不会获得这些值。

---

## 六、数据备份、体检与文档导航

- **运维脚本**：
  - `node scripts/backup-archive.mjs --source=cloud`：按脚本内固定列清单导出 7 张原公开业务表 JSON、`restore-data.sql`、`manifest.json` 与 `journal-media` 媒体文件到被 `.gitignore` 忽略的 `backups/`。脚本需要本机可用的 Supabase CLI，可用 `--supabase-bin=<路径>` 或环境变量 `SUPABASE_CLI_PATH` 指定。
  - `node scripts/check-orphan-storage.mjs --source=cloud`：只读比对 `public.media` 与 `storage.objects`，列出孤立 / 缺失文件，不删除任何对象。
- **备份范围限制**：当前脚本仅覆盖 7 张原业务表，**不包含** `media_folders`、`journal_comments`、`media_likes`、`auth.users` 或 `private.admin_users`；其固定列清单也尚未覆盖后来新增的全部列。因此不能把旧版「全量恢复已实测」外推到当前结构或公开互动数据；恢复说明仅作历史参考，执行前须按当前迁移与实际表结构重新核对。
- **交付与专项文档**（部分历史交付文档的迁移数量、阶段状态与依赖版本可能滞后，当前事实以本 README、源码与迁移为准）：
  - [数据备份与恢复指南](./docs/delivery/BACKUP_AND_RECOVERY.md)
  - [管理员操作手册](./docs/delivery/ADMIN_GUIDE.md)
  - [AI 辅助开发过程记录](./docs/delivery/AI_DEVELOPMENT_LOG.md)
  - [课程演示与答辩材料包](./docs/delivery/DEMO_AND_DEFENSE_KIT.md)
  - [地图渲染性能审查记录](./docs/delivery/MAP_RENDERING_PERF_REVIEW.md)
  - [MapLibre 6.23.0 升级与日期变更线专项报告](./docs/delivery/MAPLIBRE6_ANTIMERIDIAN_REPORT.md)
  - [全局地图资源预热与生命周期优化记录](./docs/delivery/MAP_RESOURCE_PREWARM_LIFECYCLE.md)
  - [协作交接模板](./docs/COLLABORATION_HANDOFF_TEMPLATE.md)
  - [设计样板归档说明](./docs/reference/prototypes/README.md)

---

## 七、说明

- 公开端的旅图画廊、公开账号与互动、内联手记全文、地图 6.23.0 升级、全局预热、四态行政区域导航、离线边界与移动端适配等均已进入本次核对时的 `dev` / `main` 代码基线；视觉与空间感专项仍可能有后续打磨，不将本 README 当作未实施事项清单。
- 仓库不能证明线上状态：GitHub Actions / Netlify 的真实部署结果、生产环境变量、Supabase 线上 Auth 配置及云端数据应以对应平台为准。仓库中已有迁移或代码也不代表本次已实际部署或已对生产配置做操作。
- 本文档不包含任何密钥或真实本地 `.env.local` 值；历史基准 `docs/baseline/v1.1.1/` 与部分交付文档可能保留旧版本号、旧迁移数量或“待实施”描述，不得当作最新进度。
