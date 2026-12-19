# 旅行手账档案馆（Travel Journal Archive）V1.1.1 · 完整工程拆解蓝图（ENGINEERING_BREAKDOWN V1.1.1）

> **文档状态**：V1.1.1 完整工程拆解终审校订版（已完成 ChatGPT 审查意见收敛并同步其余 V1.1.1 基准文档，待 ChatGPT 复审确认；**不是阶段 0 启动指令，未执行任何业务代码修改、SQL 执行或部署操作**）  
> **更新日期**：2026-12-19  
> **最终技术实现基准文档**：`旅行手账档案馆_项目方案_V1.1.1_技术校订版.md`、`TECHNICAL_DECISIONS_V1.1.1.md`、`DATABASE_SCHEMA_V1.1.1.md`、`ENGINEERING_BREAKDOWN_V1.1.1.md`  
> **历史准备文档说明**：`ENGINEERING_BREAKDOWN_PREP_V1.1.1.md` 是早期准备阶段历史文档，其部分技术内容已被后续 V1.1.1 最终技术校订取代。它可以作为准备阶段操作记录参考，但不再作为最终技术实现基准。工程实施与技术验收以本轮四份最终修订文档为准。  
> **样板源码核查**：已实际读取工作区中的 `travel_archive_globe_v1_1_1_demo.html`（共 2,288 行，950,406 字节；与本地目录中的 `v1_1_1_8_new2.html` 字节一致）

---

## 0. 现有 HTML 样板（`travel_archive_globe_v1_1_1_demo.html`）源码审计

在正式拆解前，已对 `travel_archive_globe_v1_1_1_demo.html` 源码进行逐段核查，将其实现清晰划分为「可直接复用」「必须重构」与「仅供视觉参考」三类：

| 类别 | 样板具体实现（源码位置） | 工程处理结论 |
| :--- | :--- | :--- |
| **可直接复用（逻辑与参数）** | ① `maplibre-gl@5.16.0` 核心地图配置（L1250–L1345：`globe` 投影、`sky` 大气层插值、`pixelRatio: Math.min(dpr, 1.75)`、`fadeDuration: 60`、`maxTileCacheSize: 512`、Esri 三图层与 `World_Transportation` `minzoom: 9`）<br>② 球面点积背面深度计算（L1165–L1229：`scheduleDepthUpdate` rAF 节流 + `[-0.12, 0.16]` smoothstep 过渡 + `dot < 0.02` 标记 `is-farside` 与 `z-index` 分层）<br>③ 四层 Marker DOM 锚点契约（L1446–L1598：裸 `root` div、`inner` 动画层、`anchor: 'bottom'` + `offset: [0, 4]`、`opacityWhenCovered: '1'`）<br>④ 标准 XYZ 经纬度转瓦片坐标 `lngLatToTile`（L1114–L1123）与 `prefers-reduced-motion` 无障碍守卫（L1389） | 抽离为纯 TypeScript 模块置于 `src/features/map/`，保留已验证的数学公式与 `MapOptions` 参数 |
| **必须重构（样板捷径不可入生产）** | ① **Z0–Z2 Base64 瓦片内联**（L1105 `getEmbeddedTileBytes` 将约 900KB 低层级瓦片硬编码在 HTML/JS 中）：违反 TD-01，必须改为经授权的静态切片资源目录按需加载<br>② **协议注册缺少单次守卫与 HMR 销毁**（L1101–L1112 直接调用 `addProtocol`，未做重复注册守卫、未做 Vite HMR `dispose` 与严格模式清理）<br>③ **硬编码日本单旅程聚合与轨迹**（L1519–L1567 写死 `japanTripId`、`JAPAN_CLUSTER_LNGLAT`、`JAPAN_ROUTE_GEOJSON`）：必须改为基于 `locations` 坐标与 `trip_stops` 的通用数据驱动聚合与动态 GeoJSON 路线<br>④ **启动时全量预热所有地点瓦片**（L1156–L1163 `warmDestinationTiles` 对全部地点发 Z6–Z7 预热）：地点增多时会引发带宽与内存膨胀，必须改为视口可见优先 + 悬停/按压按需预热<br>⑤ **全局 `state` 与命令式 `innerHTML` 操作**（L1030–L2288）：必须拆分为 React 组件、独立 `MapController`、受控 Store 与数据访问层<br>⑥ **`maxParallelImageRequests: 24` 误放于 `new maplibregl.Map(...)` 参数中**（L1264）：正式版不得写入 `MapOptions`，必须改为调用全局 API `maplibregl.setMaxParallelImageRequests(24)`（阶段 0 对照 `maplibre-gl@5.16.0` `.d.ts` 核验） | 在阶段 0 工程化落地时彻底重写架构，严禁直接把样板脚本搬进 React 组件 |
| **仅供视觉参考** | 暖米白纸感底色（`#faf6ee`）、邮戳标签、YBCA 液态玻璃主菜单（三横线变 `×`）、桌面左侧抽屉 vs 移动端 58% Bottom Sheet、堆叠拍立得相纸阴影、特殊记忆暖金边框与 `★` 徽章、`flashbackZoom` 关键帧动画 | 统一采用 **CSS Modules + 全局 Design Tokens**（`tokens.css` + `global.css` + `*.module.css`）在 React 组件中重新实现，不引入 Tailwind，不复用样板的模拟手机边框切换器（`viewport-stage`） |

---

## 1. 第一部分：整体工程架构

### 1.1 系统总体架构图

```mermaid
flowchart TB
    subgraph Client["前端表现层 (React + Vite + TypeScript strict)"]
        PublicUI["公开页面与组件<br/>MapPage / 地点抽屉 / 手记阅读页 / BlockRenderer / 闪回 / 无WebGL目录"]
        AdminUI["管理后台与编辑器<br/>/admin/* / 4类Block编辑器 / 闪回配置 / 媒体库"]
    end

    subgraph MapLayer["地图核心层 (Map Core · 非 React 强耦合)"]
        MapCtrl["MapController (MapLibre 5.16.0)<br/>Globe/Mercator · 相机快照 · 自转 · 图层"]
        Protocol["instant-sat:// 协议层<br/>Z0-Z2合规底图 · Z3-Z18 FIFO缓存/去重 · AbortController"]
        MarkerMgr["Marker 与聚合管理器<br/>四层DOM · 球面点积背面检测 · 动态聚合 · 旅程轨迹"]
    end

    subgraph StateLayer["状态管理与本地恢复层"]
        Stores["全局轻量 Store (Zustand)<br/>浏览状态快照(UUID) · 管理员认证派生状态 · 全局 UI"]
        IDB["IndexedDB 本地恢复层<br/>编辑器崩溃快照 + 待清理 Storage 路径"]
    end

    subgraph MediaLayer["媒体预处理层 (浏览器端)"]
        ImgProc["EXIF 朝向修正 · EXIF/GPS 剥离<br/>展示图(~1600px) & 缩略图(200-480px) 压缩"]
    end

    subgraph DataLayer["数据访问层 (src/lib/*)"]
        SupaClient["Supabase Client 封装<br/>公开视图查询 · 后台 CRUD · 受控删图 RPC"]
        StorageLib["Storage API 封装<br/>上传 · 删除 · resolveMediaUrl(path)"]
        MockAdapter["PublicArchiveRepository 接口<br/>MockRepository (阶段0) / SupabaseRepository (阶段1+)"]
    end

    subgraph Supabase["Supabase 后端服务层"]
        PG["PostgreSQL 15+ (8张核心表)<br/>RLS · JSONB CHECK · FOR KEY SHARE触发器 · admin_delete_media_checked"]
        Auth["Supabase Auth<br/>管理员登录 / JWT 会话"]
        Storage["Supabase Storage<br/>Public Bucket: journal-media"]
    end

    subgraph Deploy["部署与网络层"]
        Netlify["Netlify Free 静态托管 (.netlify.app)<br/>SPA Redirect · 可选 200 Rewrite 反代"]
        Esri["Esri 卫星/边界/道路瓦片服务"]
    end

    PublicUI --> MapCtrl
    PublicUI --> Stores
    PublicUI --> DataLayer
    AdminUI --> Stores
    AdminUI --> IDB
    AdminUI --> ImgProc
    AdminUI --> DataLayer
    ImgProc --> StorageLib

    MapCtrl --> Protocol
    MapCtrl --> MarkerMgr
    Protocol --> Esri

    SupaClient --> PG
    SupaClient --> Auth
    StorageLib --> Storage
    Netlify -. 托管静态资源 .-> Client
```

### 1.2 六大核心架构问题解答

1. **前端、地图引擎、数据库、认证、文件存储、部署之间如何连接？**
   - **部署层**：Netlify Free 构建并托管 React + Vite 静态产物（`dist/`），配置 SPA 路由回退（`/* /index.html 200`）；国内网络若经准备阶段实测确认需要兜底，再按需启用 Netlify `200` Rewrite 反代（本地同步配等价 Vite `server.proxy`），不引入 Edge Functions。
   - **前端 ↔ 地图引擎**：React 仅挂载一个稳定 `<div ref>` 容器并通过 `MapController` 命令式桥接 `maplibre-gl@5.16.0`；地图瓦片通过 `instant-sat://` 协议读取 Z0–Z2 静态底图或直连 Esri 卫星/标注/道路瓦片。
   - **前端 ↔ Supabase**：配合 Supabase 新版 API Key 体系，新项目浏览器端默认仅持有 `VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY` 与 `VITE_MEDIA_BUCKET`（`publishable key` 为前端公开密钥；`secret key` 及过渡期旧版 `service_role` key 仅限可信服务端或运维脚本，永不进入前端或 GitHub）。数据库侧仍使用 `anon` 与 `authenticated` PostgreSQL 角色，RLS 权限模型不变。前端通过 `src/lib/archive/` 与 `src/lib/supabase/` 访问 PostgREST（只读公开视图、经 RLS 保护的业务表、`public.is_current_user_admin()`、`public.admin_delete_media_checked()` 与 `public.admin_reorder_*()`）、Auth 与 Storage；`private` Schema 始终不对外暴露。

2. **用户打开网站后，各主要模块如何协作？**
   - 入口路由命中 `MapPage` → 先执行 `checkWebGLSupport()`。
   - **支持 WebGL**：挂载 `MapCanvas` → 注册 `instant-sat://` 单例协议 → 初始化 MapLibre Globe（瞬时渲染 Z0–Z2 低层级底图） → 数据访问层并行拉取已发布旅程（`trips` + `trip_stops`）与地点挂卡聚合视图（`public.location_map_cards`） → `MarkerManager` 按当前缩放级别执行空间聚合与四层 DOM 挂载 → 开启 rAF 节流背面深度检测与可选自转。
   - **不支持 WebGL**：跳过 MapLibre 初始化，直接渲染 `ArchivalDirectory` 基础档案目录，复用同一套旅程/地点数据查询与抽屉/阅读页组件。

3. **一篇手记从管理员创建、上传图片、编辑正文、发布，到访客浏览的完整数据流是什么？**
   - **认证**：管理员访问 `/admin/login`，通过 Supabase Auth 登录，前端 `authApi.ts` 调用公开包装函数 `public.is_current_user_admin()`（`SECURITY INVOKER`，内部转调 `private.is_admin()`）探测管理员身份，后端 RLS 仍直接以 `private.is_admin()` 强制拦截（前端菜单与路由守卫仅作体验引导，`private` Schema 不对外暴露）。
   - **上传图片**：在媒体库或编辑器选择本地图片 → `MediaProcessor` 在浏览器完成 EXIF 朝向修正、EXIF/GPS 剥离与双规格压缩（展示图 ~1600px、缩略图 200–480px） → `StorageAPI` 上传至 `journal-media` → 写入 `public.media` 相对路径（`storage_path`、`thumb_path`）。
   - **编辑与草稿**：在 4 块编辑器编排 `heading`/`text`/`image`/`dual_image` 与手记级 `flashback_config` → 实时写入 IndexedDB 崩溃快照 → 保存时写入 `public.journals`（默认 `status = 'draft'`、`permission_status = 'pending'`）、`journal_locations` 与 `journal_blocks`（数据库层执行 NULL 安全 `CHECK` 与 `FOR KEY SHARE` 媒体存在性触发器）。
   - **发布**：管理员明确选择 `permission_status` 为 `self` 或 `authorized` 后将 `status` 改为 `published`（若仍为 `pending`，同表 `CHECK` 直接抛出 `23514` 拦截）。
   - **访客浏览**：访客无需登录，经 `public.location_map_cards` 看到更新后的地点挂卡与篇数/星标，点击后经 `public.public_journals`（自动掩蔽草稿旅程的 `public_trip_id`）与 `journal_blocks` + `resolveMediaUrl()` 渲染纸感阅读页。

4. **用户从地图进入地点档案、阅读手记、闪回播放，再返回地图时，各模块如何协作？**
   - 点击球面地点挂卡 → `useBrowsingStore` 记录 `selectedLocationId`（UUID）与 `drawerOpen: true`，`MapController` 暂停自转并平滑 `flyTo` → `LocationDrawer` 拉取该地点的已发布手记列表。
   - 点击某篇手记 → 立即调用 `MapController.captureSnapshot()` 联合 `useBrowsingStore` 持久化完整 `MapBrowsingSnapshot`（含相机、投影、`selectedTripId`、`selectedLocationId`、图层、自转与抽屉状态） → 若 `journal.node_type === 'special'` 且 `flashback_config.items` 非空，先启动 `FlashbackOverlay`（受 `prefers-reduced-motion`、跳过、`Esc` 控制；若 `flashback_config` 为空、`items` 为空或图片加载/播放失败，必须立即跳过闪回直达阅读页，绝不阻塞阅读），结束后进入 `JournalReaderPage`；普通手记直达 `JournalReaderPage`。
   - 返回地图 → 切回 `MapPage` → 读取暂存的 `MapBrowsingSnapshot` → 一次性恢复投影、相机位置、旅程筛选、图层可见性、自转开关与地点抽屉选中态。

5. **无 WebGL 环境下，如何进入基础档案目录并继续完整阅读？**
   - `checkWebGLSupport()` 返回 `false`（或 MapLibre 抛出 WebGL 上下文初始化异常）时，`MapPage` 切换至 `ArchivalDirectory` 视图，不加载任何 WebGL/Leaflet 引擎。
   - 阶段 0–1 提供已发布旅程切换、全部有已发布手记的地点卡片列表（含代表图与篇数/特殊星标），点击地点直接复用 `LocationDrawer` 与 `JournalReaderPage` 完成完整阅读，零致命报错；阶段 4 在该目录上复用同一搜索/日期/分类过滤逻辑。

6. **哪些模块直接依赖 Supabase，哪些模块可以使用本地假数据独立开发？**
   - **可先用本地假数据独立开发（阶段 0）**：`MapCore`、`MapPage`、`MainMenu`、`LocationDrawer`、`ArchivalDirectory`、`BlockRenderer`（只读）、`FlashbackOverlay`、`useBrowsingStore`。只要遵守统一的 `src/types/domain.ts` 与 `PublicArchiveRepository` 接口，阶段 1 切换 Supabase 时无需改动 UI 与地图代码。
   - **直接依赖 Supabase（阶段 1–3）**：`src/lib/supabase/*`、`src/lib/storage/*`、管理员认证与路由守卫（`/admin/*`）、所有后台 CRUD 与受控删图 RPC、真实图片上传管线。

---

## 2. 第二部分：完整项目目录结构

```text
travel-journal-archive/
├── public/
│   ├── tiles/z0-z2/{z}/{x}/{y}.webp # 经许可核实后的 Z0–Z2 标准 XYZ 合规静态底图（严禁放未授权 Esri 瓦片）
│   ├── fallback-cover.webp          # 档案馆纸感默认占位封面图
│   └── _redirects                   # Netlify SPA 路由回退（/* /index.html 200）
├── supabase/
│   ├── config.toml                  # Supabase CLI 本地开发与测试配置
│   ├── migrations/                  # 按严格依赖顺序编号的 SQL 迁移脚本（详见第 5 节）
│   │   ├── 20260101000100_schema_and_default_privileges.sql
│   │   ├── 20260101000200_admin_users_and_helpers.sql
│   │   ├── 20260101000300_core_tables_and_checks.sql
│   │   ├── 20260101000400_jsonb_media_ref_triggers.sql
│   │   ├── 20260101000500_grants_and_rls.sql
│   │   ├── 20260101000600_public_views_and_delete_rpc.sql
│   │   └── 20260101000700_storage_policies.sql
│   ├── seed.sql                     # 仅限本地开发 reset 的测试夹具与演示数据（含模拟管理员）
│   └── tests/
│       └── database/
│           └── 01_rls_admin_integrity.test.sql  # 44 项 pgTAP 权限与完整性测试（待阶段 1 执行）
├── src/
│   ├── app/
│   │   ├── App.tsx                  # 根组件、Auth 会话监听与错误边界
│   │   ├── router.tsx               # React Router 路由表（公开路由 + /admin 守卫路由）
│   │   └── styles/                  # 统一采用 CSS Modules + 全局 Design Tokens（各组件就近配 *.module.css）
│   │       ├── tokens.css           # 冷暖视觉变量（深空背景、#faf6ee 纸感、暖金色等）
│   │       └── global.css           # 全局排版、无障碍 reduced-motion 与 MapLibre 局部样式覆盖
│   ├── pages/
│   │   ├── MapPage.tsx              # 公开主入口：协调 MapCanvas / 无 WebGL 目录 / 抽屉 / 菜单
│   │   ├── JournalReaderPage.tsx    # 全屏纸感手记阅读页（含返回地图快照恢复与重播闪回）
│   │   └── admin/
│   │       ├── AdminLoginPage.tsx   # /admin/login
│   │       ├── AdminDashboardPage.tsx # /admin 概览与状态统计
│   │       ├── AdminTripsPage.tsx   # /admin/trips 旅程与 trip_stops 排序管理
│   │       ├── AdminLocationsPage.tsx # /admin/locations 地点与坐标/封面管理
│   │       ├── AdminJournalsPage.tsx  # /admin/journals 手记列表、编辑入口与发布流
│   │       └── AdminMediaPage.tsx   # /admin/media 媒体上传、列表与安全删除
│   ├── components/                  # 跨模块纯 UI 基础组件（不含任何 Supabase 或 MapLibre 依赖）
│   │   ├── GlassMenuButton.tsx      # YBCA 三横线变 × 悬浮按钮
│   │   ├── PaperDrawerShell.tsx     # 桌面左侧抽屉 / 移动端 Bottom Sheet 统一容器
│   │   ├── StampBadge.tsx           # 邮戳与特殊记忆 ★ 徽章
│   │   ├── ConfirmDialog.tsx        # 后台危险操作确认框
│   │   └── ErrorNotice.tsx          # 统一错误与空状态提示
│   ├── features/
│   │   ├── map/                     # Map Core 独立子系统（唯一允许 import maplibre-gl 的目录）
│   │   │   ├── MapCanvas.tsx        # 极薄 React 包装组件（只负责 ref 挂载与事件转发）
│   │   │   ├── mapController.ts     # MapLibre 5.16.0 实例、投影、相机、快照、自转与销毁
│   │   │   ├── instantSatProtocol.ts # instant-sat:// 单例协议、Z0-Z2、Z3-Z18 FIFO 缓存与去重
│   │   │   ├── markerManager.ts     # 四层 Marker DOM 创建、复用、选中态同步与销毁
│   │   │   ├── hemisphereDepth.ts   # rAF 节流球面点积背面深度计算与正面优先交互
│   │   │   ├── clusterEngine.ts     # 数据驱动远景地点空间聚合（N 处 vs N 篇 + ★）
│   │   │   ├── routeLayer.ts        # 按 trip_stops.stop_order 动态生成旅程 GeoJSON 虚线
│   │   │   ├── tilePrewarm.ts       # lngLatToTile 与悬停/按压 Z6–Z7 按需预热
│   │   │   ├── styleConfig.ts       # Esri 卫星/边界/道路图层定义与版权归属配置
│   │   │   └── webglCheck.ts        # WebGL 能力探测
│   │   ├── navigation/
│   │   │   └── MainMenu.tsx         # Liquid Glass 主菜单面板（与地图引擎解耦，分阶段渲染各功能组）
│   │   ├── archive/
│   │   │   └── ArchivalDirectory.tsx # 独立无 WebGL 降级档案目录（与地图引擎解耦，阶段 0-1 基础版 + 阶段 4 筛选）
│   │   ├── locations/
│   │   │   ├── LocationDrawer.tsx   # 双区地点档案抽屉（上半地点档案 + 下半手记列表）
│   │   │   └── LocationJournalList.tsx # 按 travel_date DESC 展示关联手记
│   │   ├── journals/
│   │   │   ├── BlockRenderer.tsx    # 只读 4 类正文块渲染器（阶段 1 公开阅读与阶段 3 预览复用）
│   │   │   └── JournalMetaHeader.tsx # 手记标题、日期、署名（display_author_label）、关联地点
│   │   ├── flashback/
│   │   │   └── FlashbackOverlay.tsx # 手记级闪回播放器（slow/cinema/fast、跳过、Esc、无障碍）
│   │   ├── admin/
│   │   │   ├── AdminLayout.tsx      # 后台侧栏与桌面端编辑提示壳层
│   │   │   ├── AdminRouteGuard.tsx  # 仅作体验守卫：核验登录会话与 public.is_current_user_admin()
│   │   │   ├── TripStopsEditor.tsx  # trip_stops 有序站点维护（允许同城重复经过）
│   │   │   └── JournalLocationsPicker.tsx # 多地点关联与唯一主地点选择
│   │   ├── editor/
│   │   │   ├── JournalEditor.tsx    # 手记元数据 + 4 块编辑 + 实时预览分栏主容器
│   │   │   ├── BlockListEditor.tsx  # 4 类 Block 增删、上下排序与字段校验
│   │   │   ├── FlashbackConfigPanel.tsx # 手记级 flashback_config 独立配置面板
│   │   │   ├── blockAdapters.ts     # DB JSONB <-> 编辑器内存状态双向转换与提交前校验
│   │   │   └── crashRecoveryIdb.ts  # IndexedDB 按 journal_id 读写崩溃恢复快照
│   │   └── media/
│   │       ├── imageProcessor.ts    # 浏览器端 EXIF 朝向修正、剥离隐私与双规格缩放压缩
│   │       ├── useMediaUpload.ts    # 上传状态机（预处理 → Storage → public.media 入库 + ObjectURL 释放）
│   │       ├── useMediaDelete.ts    # DB 先删（RPC）→ Storage 后删状态机与失败重试
│   │       ├── pendingStorageCleanupIdb.ts # 前置 IndexedDB 删图恢复状态机（prepared / db_deleted / unknown）
│   │       └── MediaPickerModal.tsx # 供封面、正文块与闪回共用的媒体库选择弹窗
│   ├── lib/
│   │   ├── archive/                 # 公开档案馆数据访问接口与双实现（阶段 0 → 阶段 1 无缝切换）
│   │   │   ├── publicArchiveRepository.ts   # PublicArchiveRepository 统一只读接口契约
│   │   │   ├── mockArchiveRepository.ts     # MockRepository（阶段 0 本地同构假数据实现）
│   │   │   ├── supabaseArchiveRepository.ts # SupabaseRepository（阶段 1+ 云端公开视图实现）
│   │   │   └── index.ts                     # 按环境/阶段导出当前激活的 archiveRepository
│   │   ├── supabase/
│   │   │   ├── client.ts            # Supabase Client 单例初始化（仅用 VITE_SUPABASE_PUBLISHABLE_KEY）
│   │   │   ├── adminApi.ts          # 管理员 CRUD + admin_delete_media_checked / admin_reorder_* RPC
│   │   │   └── authApi.ts           # 登录、登出、会话监听与 public.is_current_user_admin() 探测
│   │   ├── storage/
│   │   │   └── mediaStorage.ts      # uploadPair / removeObjects / resolveMediaUrl(relativePath)
│   │   └── db/
│   │       └── database.types.ts    # Supabase CLI 生成或手工对齐的 8 表 + 2 视图 + RPC 类型定义
│   ├── stores/
│   │   ├── useBrowsingStore.ts      # 跨页地图浏览状态与 MapBrowsingSnapshot（统一 UUID）
│   │   └── useAuthStore.ts          # 仅存派生认证状态（authStatus / userId / isAdmin），不存第二份 Session
│   ├── hooks/
│   │   ├── useMediaQuery.ts         # 桌面/移动端响应式断点监听
│   │   └── useReducedMotion.ts      # prefers-reduced-motion 监听
│   ├── types/
│   │   ├── domain.ts                # LocationCard、PublicJournal、TripWithStops 等业务模型
│   │   ├── blocks.ts                # 4 类 Block 与 FlashbackConfig 严格联合类型
│   │   └── snapshot.ts              # MapBrowsingSnapshot UUID 契约类型
│   └── utils/
│       ├── slug.ts                  # slug 校验与生成辅助
│       ├── date.ts                  # 日期格式化
│       └── errorFormat.ts           # PostgreSQL SQLSTATE (23514/23503/42501) 转友好中文提示
├── .env.example                     # 仅声明 VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY / VITE_MEDIA_BUCKET，明示严禁放 secret key / service_role
├── index.html
├── netlify.toml                     # 构建命令、publish 目录与可选注释版 Rewrite 模板
├── package.json                     # 核心依赖：react / react-dom / react-router-dom / zustand / @supabase/supabase-js / "maplibre-gl": "5.16.0"
├── tsconfig.json                    # "strict": true
└── vite.config.ts                   # 直连配置 + 可选等价 server.proxy
```

### 2.1 模块边界、样式方案与核心依赖清单

- **样式方案统一**：全项目统一采用 **CSS Modules + 全局 Design Tokens**（`src/app/styles/tokens.css`、`global.css` 与各组件就近的 `*.module.css`），不引入 Tailwind CSS，避免双样式体系混用。
- **核心运行依赖（`package.json` `dependencies`）**：仅锁定 `react`、`react-dom`、`react-router-dom`、`zustand`、`@supabase/supabase-js`、`"maplibre-gl": "5.16.0"`（精确版本，无 `^`/`~`）；其他第三方库仅在阶段开发确有不可替代需求并经审查后方可新增。

- **保持独立的模块**：`src/features/map/`（纯地图核心，不含菜单与无 WebGL 目录）、`src/features/navigation/`（`MainMenu`）、`src/features/archive/`（`ArchivalDirectory`）、`src/lib/archive/`（`PublicArchiveRepository` 接口与 Mock/Supabase 双实现）、`src/features/media/imageProcessor.ts`（纯浏览器图片处理）、`src/features/editor/crashRecoveryIdb.ts` 与 `src/features/media/pendingStorageCleanupIdb.ts`（纯 IndexedDB 封装）、`src/components/`（纯展示 UI）。
- **核心复用组件**：`BlockRenderer.tsx`（阶段 1 阅读页与阶段 3 编辑器预览共用）、`MediaPickerModal.tsx`（封面、正文块、闪回配置共用）、`LocationDrawer.tsx`（3D 地球与无 WebGL 目录共用）。
- **禁止互相直接依赖（防循环依赖）**：
  - `src/components/*` **禁止** import `src/features/*` 或 `src/lib/*`。
  - `src/features/map/*` **禁止** import `src/lib/supabase/*`（地图所需地点与轨迹数据全部由 `MapPage` 通过 props / 命令式方法传入）。
  - `src/pages/*` **禁止**直接 `import maplibre-gl` 或直接拼装 `supabase.from(...)` 复杂联表查询，必须分别通过 `MapCanvas` 和 `src/lib/supabase/*` 封装函数调用。
  - `src/features/editor/*` **禁止**直接操作 `storage.objects`，必须调用 `src/features/media/` 提供的上传与选择能力。

---

## 3. 第三部分：页面、组件与路由拆解

### 3.1 公开区域路由与组件树

| 路由 | 页面组件 | 组合子组件 | 数据来源边界 |
| :--- | :--- | :--- | :--- |
| `/` | `MapPage` | `MapCanvas`（或 `features/archive/ArchivalDirectory`）、`features/navigation/MainMenu`、`LocationDrawer`（内含 `LocationJournalList`）、`FlashbackOverlay` | `MapPage` 统一通过 `src/lib/archive` 的 `PublicArchiveRepository`（阶段 0 为 `MockRepository`，阶段 1+ 切换 `SupabaseRepository`）拉取已发布 `trips` 与 `location_map_cards`，向下以 props 传入 `MapCanvas` / `ArchivalDirectory` / `MainMenu`；`LocationDrawer` 收到 `selectedLocationId` 后按需拉取该地点的 `public_journals` 列表 |
| `/journals/:slug` | `JournalReaderPage` | `JournalMetaHeader`、`BlockRenderer`、`FlashbackOverlay`（重播入口） | `JournalReaderPage` 根据路由 `:slug` 通过 `PublicArchiveRepository` 拉取手记详情（`public_journals`）、关联地点与按 `sort_order ASC` 排序的 `journal_blocks`；不依赖 URL 之外的隐式地图状态，支持直接刷新或外链打开 |

**关键交互与布局规则**：
- **状态保存与恢复（含直链无快照三级回退）**：从 `LocationDrawer` 点击手记跳往 `/journals/:slug` 前，调用 `MapController.captureSnapshot()` 写入 `useBrowsingStore.snapshot`；点击阅读页「返回地图」回到 `/` 时，`MapPage` 读取 `snapshot` 恢复投影、相机、旅程筛选、图层、自转与抽屉状态。若用户直接从分享链接打开 `/journals/:slug`（内存中无 `MapBrowsingSnapshot`），点击「返回地图」严格按三级回退定位：**① 聚焦该手记主地点（`is_primary = true`） → ② 若无主地点则聚焦第一个关联地点（按 `sort_order ASC, location_id ASC`） → ③ 若无任何关联地点则回到默认全球视图**。
- **特殊记忆闪回无阻塞兜底**：进入特殊手记触发 `FlashbackOverlay` 时，若 `flashback_config` 为空、`items` 为空数组，或闪回图片全部/关键加载失败与播放异常，必须立即跳过闪回并直接展示 `JournalReaderPage` 正文，绝不卡死或阻塞阅读。
- **桌面端 vs 移动端差异**：
  - 桌面端：`MainMenu` 位于右上角；`LocationDrawer` 为左侧浮层卡片（约 348–380px 宽）；支持全部编辑后台功能。
  - 移动端：`MainMenu` 移至右下角并在底部抽屉展开时自动避让；`LocationDrawer` 变为底部上滑 Bottom Sheet（约 58% 高度）；后台编辑器明确提示「复杂手记编辑请使用桌面端」。

### 3.2 管理后台路由与权限真相

| 路由 | 页面组件 | 核心职责 |
| :--- | :--- | :--- |
| `/admin/login` | `AdminLoginPage` | 邮箱密码登录（Supabase Auth），登录成功后调用公开包装函数 `public.is_current_user_admin()`，非管理员立即登出并提示无权进入 |
| `/admin` | `AdminDashboardPage` | 草稿/已发布手记数、待授权（`pending`）手记提醒、旅程/地点/媒体统计概览 |
| `/admin/trips` | `AdminTripsPage` | 旅程 CRUD（默认 `status = 'draft'`）、`TripStopsEditor` 维护 `stop_order`（允许同城重复经过） |
| `/admin/locations` | `AdminLocationsPage` | 地点 CRUD、WGS-84 经纬度校验、邮戳与 `cover_media_id` 选择 |
| `/admin/journals` | `AdminJournalsPage` | 手记列表、草稿/发布/归档状态切换、`permission_status` 必选校验、进入 `JournalEditor` |
| `/admin/media` | `AdminMediaPage` | 图片上传（经 `imageProcessor`）、媒体库浏览、引用提示与 DB 先删后删 Storage 安全删除 |

> **权限边界铁律**：主菜单隐藏「管理后台」入口与 `AdminRouteGuard`（只调用 `public.is_current_user_admin()`）**仅属于前端体验逻辑，绝不是安全边界**。`private` Schema 保持不对外暴露；真正的写入保护完全由 PostgreSQL RLS（继续使用 `private.is_admin()`）、撤销 `authenticated` 对 `public.media` 直接 `DELETE`、双层受控删图 RPC（`public.admin_delete_media_checked()` → `private.admin_delete_media_checked_internal()`）以及 Storage Policies 在后端强制执行。

### 3.3 四类 Block 编辑器拆解（阶段 3）

- **组件组成**：`JournalEditor`（左右分栏或编辑/预览切换） = 手记基础表单（标题、slug、日期、归属旅程、多地点与唯一主地点、作者与 `author_display_mode`、`permission_status`） + `BlockListEditor`（管理 `heading` / `text` / `image` / `dual_image`） + `FlashbackConfigPanel`（仅 `node_type = 'special'` 时激活，独立于正文块） + 复用只读 `BlockRenderer` 实现所见即所得实时预览。
- **状态转换与排序**：
  - 加载时由 `blockAdapters.fromDbBlocks()` 将 `journal_blocks[]` 转为带前端临时 `_clientKey` 的数组；新增、删除、上移、下移仅更新内存数组顺序，并同步写入 IndexedDB 崩溃快照。
  - 保存与安全重排：由 `blockAdapters.toDbPayload()` 做前端结构预校验（拦截空 `heading.text`、空 `text.content`、不足 2 张图的 `dual_image`）后提交数据库。涉及 `journal_blocks(journal_id, sort_order)` 或 `trip_stops(trip_id, stop_order)` 顺序调整时，**严禁前端并发/逐条发送多条 `UPDATE` 直接覆写 `sort_order` / `stop_order`**（会撞唯一约束 `23505`），必须统一调用单事务重排 RPC（`public.admin_reorder_journal_blocks()` / `public.admin_reorder_trip_stops()`，`SECURITY INVOKER` 受 RLS 保护：先锁父记录阻断并发新增，再按稳定顺序锁子记录，通过 `DEFERRABLE INITIALLY IMMEDIATE` 唯一约束临时 `DEFERRED` + 单次 `UPDATE` 写入 `1..N` + 返回前 `IMMEDIATE` 校验，不再使用负偏移临时值）；数据库层仍由 NULL 安全 `CHECK` 与 `FOR KEY SHARE` 触发器兜底，遇到 `23514` / `23503` 时通过 `errorFormat.ts` 高亮定位到具体 Block 并保留编辑内容不丢失。

---

## 4. 第四部分：地图核心（Map Core）工程拆解

### 4.1 十五项核心能力模块拆解

1. **初始化与销毁（`mapController.ts`）**：封装 `MapController` 类管理 `maplibregl.Map` 生命周期；在创建地图前通过全局 API `maplibregl.setMaxParallelImageRequests(24)` 设置并发图片请求上限（**严禁把 `maxParallelImageRequests` 传入 `new Map(MapOptions)`**，阶段 0 对照 `maplibre-gl@5.16.0` `.d.ts` 核验），并将 `pixelRatio`、`maxTileCacheSize`、`fadeDuration` 保留在 `MapOptions` 正确位置；`destroy()` 时注销全部监听器、取消 `spinRaf` 与 `depthRaf`、销毁所有 Marker 并调用 `map.remove()`。
2. **Globe / Mercator 投影切换**：通过 `setProjection({ type })` 切换；切换至 Mercator 时自动暂停自转并复位背面虚化样式。
3. **Esri 底图与标注（`styleConfig.ts`）**：`World_Imagery`（经 `instant-sat://`）、`World_Boundaries_and_Places`（全层级地名）、`World_Transportation`（`minzoom: 9`），保留 Esri / Earthstar Geographics 版权声明。
4. **`instant-sat://` 单例协议（`instantSatProtocol.ts`）**：模块级 `isProtocolRegistered` 守卫防止重复注册。
5. **HMR / StrictMode 生命周期保护**：开发期监听 `import.meta.hot?.dispose(...)` 安全卸载协议与清理缓存；React StrictMode 二次挂载时确保前一个 `MapController` 完整 `destroy()` 且协议单例不被重复注册报错。
6. **AbortController 透传**：`addProtocol` 回调接收 MapLibre 传入的 `abortController.signal` 并透传至 `fetch()`；若同一瓦片 key 存在并发请求去重（`inflight`），需注意单个调用方 abort 不得误杀其他正在等待同一瓦片的调用方（仅在无等待者时中止底层请求或对单次请求分离 signal 监听）。
7. **Z0–Z2 低层级底图加载（标准 XYZ 坐标系）**：明确约定 Z0–Z2 静态瓦片统一采用标准 **XYZ（Slippy Map，`y` 自北向南，非 TMS）** 坐标系，与 `lngLatToTile()` 计算结果及目录结构 `public/tiles/z0-z2/{z}/{x}/{y}.webp`、`instant-sat://{z}/{x}/{y}` 保持完全一致；仅在向下游 Esri ArcGIS REST 发起请求时映射为 `/tile/{z}/{y}/{x}`。严禁内联 Base64 进主包。
8. **Z3–Z18 双上限内存缓存（条目数 + 总字节）与请求去重**：维护 `Map<string, ArrayBuffer>` 并实时累计 `totalBytes += buf.byteLength`，同时强制**最大条目数上限**（如 256–384 条）与**总字节预算上限**（如 32–48 MB，具体值阶段 4 实测微调）；写入新瓦片时只要任一上限超出即循环按 FIFO 淘汰最早条目并扣减 `totalBytes`；并发同 key 共享 Promise 去重并保留 `AbortController` 等待者计数隔离。
9. **悬停预热与 `pixelRatio` 管理（`tilePrewarm.ts`）**：初始化封顶 `Math.min(window.devicePixelRatio || 1, 1.75)`；仅在 Marker `mouseenter` / `pointerdown` 时预热该地点 Z6–Z7（radius=1），取消样板中启动全量预热所有地点的逻辑。
10. **四层 Marker DOM（`markerManager.ts`）**：严格遵守 `Marker Root（裸 div，严禁改 position/transform） → Inner Wrapper（hover 抬起、缩放、虚化、阴影） → Photo Card → Anchor Dot`。
11. **球面点积背面检测（`hemisphereDepth.ts`）**：`map.on('move')` 仅触发 `scheduleDepthUpdate()`（rAF 节流），用球面余弦点积计算前后半球过渡，正面 `z-index` 始终高于背面，高密度时优先聚合、必要时关闭背面指针事件。
12. **数据驱动地点聚合与角标（`clusterEngine.ts`）**：取代样板硬编码日本聚合；在低缩放级别按屏幕像素距离或空间网格对可见地点聚类，多地点聚落显示「`N 处`」，单地点多篇显示「`N 篇`」，含特殊记忆手记叠加暖金边框与 `★`。
13. **旅程轨迹（`routeLayer.ts`）**：按所选 `selectedTripId`（或全球已发布旅程）读取 `trip_stops` 关联 `locations` 坐标按 `stop_order ASC` 生成 GeoJSON `LineString` 更新 `route-line` 数据源。配合更新后的 `locations_select_public_or_admin` RLS（放行被已发布旅程 `trip_stops` 引用的地点坐标读取），即使途经地点尚无已发布手记也能完整渲染轨迹，且该地点不会因此进入 `public.location_map_cards` 挂卡。
14. **相机状态快照与恢复**：`captureSnapshot()` 读取 `getCenter/getZoom/getPitch/getBearing` 与 Store 状态；`restoreSnapshot()` 在 `style.load` 就绪后用 `jumpTo` 无闪烁恢复。
15. **自转与图层开关**：自转遵守 `prefers-reduced-motion` 并在用户 `dragstart/mousedown/touchstart/wheel` 时立即暂停；图层开关通过 `setLayoutProperty(..., 'visibility', ...)` 切换，绝不重建样式。

### 4.2 Map Core 内部依赖关系图与防坑约束

```mermaid
flowchart LR
    MapPage["MapPage (React)"] --> MapCanvas["MapCanvas.tsx"]
    MapCanvas --> MapCtrl["mapController.ts"]
    MapCtrl --> WebGL["webglCheck.ts"]
    MapCtrl --> Style["styleConfig.ts"]
    MapCtrl --> Protocol["instantSatProtocol.ts"]
    MapCtrl --> Route["routeLayer.ts"]
    MapCtrl --> MarkerMgr["markerManager.ts"]
    MarkerMgr --> Cluster["clusterEngine.ts"]
    MarkerMgr --> Depth["hemisphereDepth.ts"]
    MarkerMgr --> Prewarm["tilePrewarm.ts"]
    Prewarm --> Protocol
```

**五大防坑硬约束**：
1. React 仅在 `MapCanvas` 挂载时创建一次 `MapController`，后续 props 变化通过 `syncLocations()` / `syncLayers()` / `syncTrip()` 命令式更新，**绝不因状态变化重新 `new Map()`**。
2. Marker `root` 元素严禁挂载任何修改 `transform` / `position` 的 CSS 类。
3. `instant-sat://` 由 `instantSatProtocol.ts` 单例守卫，StrictMode 下绝不重复注册。
4. Map Core 只接收纯领域数组（`LocationCard[]`、`TripRoute[]`），**零 Supabase 依赖**。
5. 缓存严格设上限并淘汰，预热仅限交互触发，避免缩放平移时内存膨胀。

**Map Core 推荐实现顺序**：`webglCheck` → `instantSatProtocol` + `styleConfig` → `mapController`（基础球体与销毁） → `markerManager`（四层 DOM）+ `hemisphereDepth` → `clusterEngine` + `routeLayer` → `tilePrewarm` → 快照恢复与自转。

---

## 5. 第五部分：数据访问与数据库工程拆解

### 5.1 Supabase 数据访问层设计

- **客户端初始化（`src/lib/supabase/client.ts`）**：配合 Supabase 新版 API Key 体系，读取 `VITE_SUPABASE_URL` 与 `VITE_SUPABASE_PUBLISHABLE_KEY`（兼容过渡期说明见第 9.2 节）；若启用 Netlify Rewrite 反代，允许通过 `VITE_SUPABASE_URL` 切换至反代前缀，代码零分支。
- **环境变量边界（`.env.example` vs `.env.local`）**：仅声明 `VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY`、`VITE_MEDIA_BUCKET=journal-media`；`secret key`（对应旧体系 `service_role`，具备 `BYPASSRLS` 但不等同于 `postgres` 超级用户且不可绕过对象 `GRANT/REVOKE`）与 `postgres` 数据库直连密码严禁出现于任何 `VITE_*` 变量或 Git 仓库。数据库侧 RLS 仍使用 `anon` / `authenticated` 角色不变。
- **仓库抽象与查询封装**：
  - `src/lib/archive/`：定义 `PublicArchiveRepository` 接口，阶段 0 注入 `MockRepository`（`mockArchiveRepository.ts`），阶段 1 起切换为 `SupabaseRepository`（`supabaseArchiveRepository.ts`，统一查 `public.location_map_cards`、`public.public_journals`、`public.trips` 含 `trip_stops` 与 `public.journal_blocks`，并做错误归一化）。
  - `src/lib/supabase/authApi.ts`：登录、登出、监听会话，并通过 `supabase.rpc('is_current_user_admin')`（即 `public.is_current_user_admin()`）探测管理员身份，**严禁直接调用 `private.is_admin()`**。
  - `src/lib/supabase/adminApi.ts`：后台 CRUD 业务表；删图强制调用 `supabase.rpc('admin_delete_media_checked', { p_media_id })`（由外层 `SECURITY INVOKER` 转发至内层 `private.admin_delete_media_checked_internal()`）；正文块与旅程站点排序强制调用 `admin_reorder_journal_blocks` / `admin_reorder_trip_stops`。
- **相对路径转换（`resolveMediaUrl(relativePath)`）**：数据库中 `storage_path` 与 `thumb_path` 恒为相对路径，运行时由 `supabase.storage.from(BUCKET).getPublicUrl(relativePath).data.publicUrl` 统一拼装，路径空时回退 `/fallback-cover.webp`。

### 5.2 按真实依赖调整的 Database Migration 执行顺序

> **关键依赖修正**：因 `public.journals` 与 `public.journal_blocks` 的建表 `CHECK` 约束直接调用 `private.is_valid_media_items_array(jsonb)`，**校验函数必须在建表（或添加 CHECK）之前创建**，因此将校验函数前置于 Migration 0002。

| 序号 | 迁移文件建议命名 | 核心内容 | 强前置依赖 |
| :---: | :--- | :--- | :--- |
| 1 | `0001_schema_and_default_privileges.sql` | 创建 `private` Schema；撤销 `public`/`private` 的 `CREATE`（保留 `public` `USAGE`）；对 `postgres` 执行全局函数默认权限撤销及 `public`/`private` Schema 级默认权限撤销（`service_role` 采最小权限策略，不修改 Supabase 内部 Schema；准备/阶段 1 须以 `\ddp`/`\dp` 实测核对有效权限） | 无（最先执行，覆盖 `postgres` 创建的未来项目对象） |
| 2 | `0002_admin_users_and_helpers.sql` | 创建 `private.admin_users`（开 RLS、`REVOKE ALL`）；创建 `private.is_admin()`（`SECURITY DEFINER`、`OWNER TO postgres`）；创建公开包装函数 `public.is_current_user_admin()`（`SECURITY INVOKER`，仅授 `authenticated`）；创建 `private.is_valid_media_items_array(jsonb)`（`IMMUTABLE`、`SECURITY INVOKER`） | 依赖 0001 |
| 3 | `0003_core_tables_and_checks.sql` | 按外键顺序建 7 张 `public.*` 表（含 `uq_trip_stops_trip_order`、`uq_journal_blocks_journal_order` 两项 `DEFERRABLE INITIALLY IMMEDIATE` 唯一约束、同表发布 `CHECK`、NULL 安全 JSONB `CHECK`、部分唯一索引 `uq_journal_primary_location`）及 7 个不与 PK/UNIQUE 重复的业务查询与封面扫描索引 | 依赖 0002（`CHECK` 调用 `is_valid_media_items_array`） |
| 4 | `0004_jsonb_media_ref_triggers.sql` | 创建顺序显式校验的 `SECURITY INVOKER` 触发器函数 `validate_journal_block_media_refs()`、`validate_journal_flashback_media_refs()`（`FOR KEY SHARE` 按 `id ASC` 加锁）以及 `private.prevent_media_path_mutation()`（禁止创建后修改 `media.storage_path` / `thumb_path`）并绑定触发器 | 依赖 0003 |
| 5 | `0005_grants_and_rls.sql` | 全表 `REVOKE ALL`；授予 `anon`/`authenticated` `SELECT`；对 `public.media` **仅授予 `INSERT, UPDATE`（撤销 `DELETE`）**，其余 6 表授予 `INSERT, UPDATE, DELETE`；全表开启 RLS（其中 `locations_select_public_or_admin` 放行已发布手记地点及已发布旅程 `trip_stops` 途经地点，继续使用 `private.is_admin()`） | 依赖 0002（`is_admin()`）、0003 |
| 6 | `0006_public_views_and_delete_rpc.sql` | 创建 `public.public_journals` 与 `public.location_map_cards`（`WITH (security_invoker = true)`）并授 `SELECT`；创建双层受控删图 RPC：内层 `private.admin_delete_media_checked_internal(uuid)`（`SECURITY DEFINER`、`OWNER TO postgres`，本项目自建业务函数仅有的 2 个 `SECURITY DEFINER` 之一）+ 外层 `public.admin_delete_media_checked(uuid)`（`SECURITY INVOKER`）；创建先锁父行再延迟唯一约束的单事务重排 RPC `public.admin_reorder_journal_blocks()` 与 `public.admin_reorder_trip_stops()`（`SECURITY INVOKER`，仅授 `authenticated`） | 依赖 0003、0005 |
| 7 | `0007_storage_policies.sql` | 配置 `journal-media` Public Bucket 的 `storage.objects` 管理员 `SELECT/INSERT/UPDATE/DELETE` 策略 | 依赖 0002（`is_admin()`） |
| — | `supabase/seed.sql`（仅本地） | 本地开发 `supabase db reset` 自动填充测试账号、管理员记录与演示数据 | 仅本地环境，生产不运行 |
| — | `supabase/tests/database/01_rls_admin_integrity.test.sql` | 44 项 `pgTAP` 自动化测试脚本（`supabase test db` 运行） | 依赖 0001–0007 |

**迁移工程治理规范**：
- **不可变迁移文件**：已提交并应用到远端的历史迁移文件禁止篡改，新增修改通过新的时间戳迁移文件推进；函数/视图更新使用 `CREATE OR REPLACE`，触发器使用 `DROP TRIGGER IF EXISTS ...; CREATE TRIGGER ...`。
- **本地与正式环境差异**：本地用 `supabase db reset` + `seed.sql` 快速重建；正式环境仅执行 `supabase db push` 推送 `migrations/`，管理员账号在生产 Supabase Auth 注册后，由 `postgres` 手工插入一条 `private.admin_users` 记录。

### 5.3 阶段 1 数据库验收清单（全部为待执行验证，尚未实测）

- [ ] **44 项 `pgTAP` 测试全通过**（`supabase test db`）：覆盖 `anon`/普通 `authenticated` 只读与 RLS 写拦截（验证普通 `authenticated` `UPDATE` 影响 0 行且数据未变，区分 RLS 行过滤与 `42501` 对象/函数权限拒绝）、公开旅程无手记途经地点可读坐标但不进入 `location_map_cards`、未发布旅程无手记地点不可读、`public.is_current_user_admin()` 权限与返回值、`private.admin_users` 禁直查、同表 `pending` 发布拦截、管理员直接 `DELETE public.media` 被 `42501` 拒绝、`media.storage_path` / `thumb_path` 不可篡改、`admin_reorder_journal_blocks` 与 `admin_reorder_trip_stops` 权限/正常互换/异常输入保序、双层删图 RPC 拒绝三类引用（`23503`）及 7 项 NULL 安全 JSONB 结构拦截（`23514`）。
- [ ] **有效权限实测核对（`\ddp` / `\dp`）**：迁移完成后实际查询默认权限与对象权限，确认 `anon`、`authenticated`、`service_role` 符合最小权限预期，且 `DEFERRABLE` 重排 RPC 在 `SET search_path = ''` 下正常执行 `SET CONSTRAINTS`。
- [ ] **`READ COMMITTED` 双会话并发锁竞争验收（`psql` Session A + B，4 项场景均须独立实测）**：两会话均须先执行 `SHOW transaction_isolation;` 并留存输出为 `read committed`，分别实测：① 删图 `FOR UPDATE` 先获锁 vs 并发写 JSONB `FOR KEY SHARE`；② 写 JSONB `FOR KEY SHARE` 先获锁 vs 并发删图 `FOR UPDATE`；③ **测试 A：`admin_reorder_journal_blocks()` 锁 `journals` 父行阻断并发 `INSERT public.journal_blocks`**；④ **测试 B：`admin_reorder_trip_stops()` 锁 `trips` 父行阻断并发 `INSERT public.trip_stops`**（A 提交后观察 B 解除等待、无孤儿且排序唯一性有效；若与预期不符须如实记录，不得宣称通过）。
- [ ] **Storage Policies 实测**：验证公开 URL 可直连读图，匿名与普通登录用户均无法上传、覆盖、删除或列举 `journal-media`。

---

## 6. 第六部分：图片上传、媒体处理与删除工程

### 6.1 图片上传管线（浏览器端预处理 + Storage + 入库）

1. **文件初检**：校验 MIME（`image/jpeg`、`image/png`、`image/webp`）与原图大小上限（如 20MB）。
2. **EXIF 朝向修正与隐私剥离（`imageProcessor.ts`）**：使用 `createImageBitmap(file, { imageOrientation: 'from-image' })`（含降级检测）绘制至离屏 Canvas，再导出 WebP/JPEG `Blob`——Canvas 重绘天然剥离全部 EXIF / GPS 拍摄定位信息（`exif_stripped = true`）。
3. **双规格缩放**：生成展示图（长边上限 ~1600px）与地图缩略图（长边 200–480px），记录最终 `width`、`height`、`size_bytes`。
4. **不可变路径生成**：以新 UUID 生成全局唯一相对路径（如 `media/<uuid>.webp` 与 `thumbs/<uuid>.webp`），**创建后永不覆盖修改路径**（避免 CDN/浏览器缓存撕裂与并发删改冲突）。
5. **Storage 上传与数据库入库**：先上传展示图与缩略图至 `journal-media`，再写入 `public.media` 元数据。
6. **失败回滚与内存释放**：
   - 若缩略图上传失败，尝试清理已上传的展示图并报错；
   - 若 Storage 上传成功但 `public.media` 入库失败，尝试调用 Storage `remove()` 回滚已传文件（回滚失败则记录路径提示定期清理）；
   - 预览用的 `URL.createObjectURL()` 必须在上传完成或组件卸载时统一调用 `URL.revokeObjectURL()` 释放。

### 6.2 图片删除管线（前置 IndexedDB 状态机 + 「DB 先删、Storage 后删」，非同一事务）

> **事务边界声明**：IndexedDB 仅作为浏览器端崩溃恢复日志，**绝不是 PostgreSQL 事务的一部分**；数据库 `public.media` 删除与 Supabase Storage 物理文件删除分属两个独立系统，**绝不可宣称两者原子提交**。采用「前置记账 → DB 先删 → Storage 后删」的核心目的是同时避免「前台坏图」与「DB 刚删完即崩溃/关闭浏览器导致孤立路径丢失」。

`pendingStorageCleanupIdb.ts` 三态定义：
- `prepared`：已取得目标 `(media_id, storage_path, thumb_path)` 并写入 IndexedDB，尚未确认数据库删除。
- `db_deleted`：数据库 RPC 已确认删除 `public.media`，等待 Storage 物理清理。
- `unknown`：RPC 网络中断或超时导致结果未知，尚未确认数据库事务是否提交。

```mermaid
sequenceDiagram
    participant Admin as 管理员后台 (useMediaDelete)
    participant IDB as IndexedDB (pendingStorageCleanupIdb)
    participant DB as PostgreSQL (admin_delete_media_checked)
    participant ST as Supabase Storage (journal-media)

    Admin->>DB: 1. 查询 public.media 获取 media_id / storage_path / thumb_path
    Admin->>IDB: 2. 写入 prepared 任务（调用 RPC 之前）
    alt IndexedDB 写入失败
        IDB-->>Admin: 3. 立即终止删除，不调用数据库 RPC
    else 写入成功
        Admin->>DB: 4. RPC admin_delete_media_checked(media_id)
        alt 存在引用 (23503)
            DB-->>Admin: 拒绝删除（不触碰 Storage）
            Admin->>IDB: 5a. 删除 prepared 任务
        else 网络中断/超时
            Admin->>IDB: 5b. 标记为 unknown（严禁盲目删 Storage）
        else 删除成功
            DB-->>Admin: 返回 { deleted_id, storage_path, thumb_path }
            Admin->>IDB: 5c. 更新状态为 db_deleted（写失败则立即终止，不调 Storage）
            Admin->>ST: 6. remove([storage_path, thumb_path])
            alt 双对象均确认清理
                Admin->>IDB: 7a. 删除任务
            else 失败或部分失败
                Admin->>IDB: 7b. 保留实际剩余路径于 db_deleted 供重试
            end
        end
    end
```

- **为何必须取消「普通 `SELECT` 查到记录即清除任务」并改为重新调用同一 RPC**：若原 `admin_delete_media_checked(media_id)` 仍在 PostgreSQL 中执行尚未提交，客户端超时后仅做普通 `SELECT public.media` 仍会看到该记录；若此时清除 IndexedDB 任务而原事务随后提交，就会丢失恢复路径并永久留下孤立 Storage 文件。因此，恢复 `prepared` / `unknown` 任务时必须**重新调用同一个 `public.admin_delete_media_checked(p_media_id)`**，借内层 `SELECT ... FOR UPDATE` 与原始事务严格串行化后再做确定性决策（并依赖内层 `IF NOT FOUND THEN RETURN;` 返回 0 行语义）：

| 恢复时重新调用 `admin_delete_media_checked()` 的结果 | 应采取的动作 |
| :--- | :--- |
| 返回 1 行（含 `deleted_id`、`storage_path`、`thumb_path`） | 由本次恢复确认删库，先更新 IndexedDB 为 `db_deleted`（使用 RPC 返回路径；若更新失败绝不调 Storage），再清理 Storage |
| 返回 0 行 | 经行锁串行化后确认 `media_id` 已不存在，使用 IndexedDB 已保存的不可变路径更新为 `db_deleted`（若更新失败绝不调 Storage），再清理 Storage |
| 明确返回 `23503` 引用拒绝 | 数据库明确拒绝删除，移除 `prepared` / `unknown` 任务，不触碰 Storage |
| 返回权限错误（`42501`）、其他数据库错误或无法确定错误语义 | 保留任务，显示错误提示，不清理 Storage |
| 再次发生网络中断、超时或结果未知 | 保留 `unknown`，等待下一次恢复，不盲目删除 Storage |

- **8 种完整故障场景恢复说明（所有未确认最终结果的任务均保留于 IndexedDB）**：
  1. `prepared` 写入成功、尚未调用 RPC 时浏览器关闭 → 重开 `/admin/media` 重新调用同一 RPC，按上表转 `db_deleted` 清理或遇 `23503` 移除。
  2. RPC 已发出、PostgreSQL 尚未开始删除时浏览器关闭 → 重开重新调用同一 RPC，经 `FOR UPDATE` 串行化后按 1 行 / 0 行 / `23503` 处理。
  3. PostgreSQL 已持有 `FOR UPDATE` 锁仍未提交时客户端超时（标记 `unknown`） → 恢复时重新调用同一 RPC 阻塞等待原事务结束：原事务提交则返回 0 行并用持久化路径转 `db_deleted` 清 Storage；原事务回滚则由恢复请求获锁并完成检查删除（1 行或 `23503`）。
  4. 数据库已提交删除、RPC 响应尚未返回时浏览器关闭 → 任务仍为 `prepared`，重开重新调用同一 RPC 返回 0 行 → 用持久化路径更新为 `db_deleted` 后清 Storage。
  5. RPC 已成功返回、IndexedDB 尚未更新为 `db_deleted` 时浏览器关闭 → 任务仍为 `prepared`，重开重新调用同一 RPC 返回 0 行 → 用持久化路径更新为 `db_deleted` 后清 Storage（运行时若 `db_deleted` 更新失败亦绝不继续调 Storage）。
  6. IndexedDB 已更新为 `db_deleted`、Storage 尚未开始删除时浏览器关闭 → 重开后台直接对 `db_deleted` 执行/重试 Storage `remove()`。
  7. Storage 只删除了其中一个对象、另一个删除失败 → 仅保留实际剩余未删对象路径于 `db_deleted` 供重试，全部确认清理后才移除任务（不未经实测假设 `remove()` 必然幂等）。
  8. 恢复请求自身再次超时 → 保留 `unknown`，等待下一次恢复，绝不盲目删 Storage。不引入 Edge Functions 或新的 PostgreSQL 核心表。

---

## 7. 第七部分：状态管理与数据流

### 7.1 十类状态归属矩阵

| 状态类别 | 归属层级 | 载体 | 跨页保留 | 持久化 | 说明 |
| :--- | :--- | :--- | :---: | :---: | :--- |
| 1. 地图相机状态（`center/zoom/pitch/bearing/isGlobe`） | **Map Core**（运行时） + Store（离页快照） | `MapController` + `useBrowsingStore.snapshot` | 是（通过快照） | 否（内存） | 拖动/缩放时绝不同步进 React state，避免高频重渲染 |
| 2. 当前旅程筛选（`selectedTripId: string \| null`） | 全局 Store | `useBrowsingStore` | 是 | 否 | 严格使用 UUID，`null` = 全球视角 |
| 3. 当前地点选择（`selectedLocationId: string \| null`） | 全局 Store | `useBrowsingStore` | 是 | 否 | 严格使用 UUID |
| 4. 地点档案抽屉状态（`drawerOpen`） | 全局 Store | `useBrowsingStore` | 是 | 否 | 纳入 `MapBrowsingSnapshot` |
| 5. 地图图层与自转（`activeMapLayers`、`isAutoRotateEnabled`） | 全局 Store | `useBrowsingStore` | 是 | 否 | 纳入 `MapBrowsingSnapshot` |
| 6. 手记阅读状态（当前手记、正文块、加载态） | 页面级 | `JournalReaderPage` 本地 state | 否 | 否 | 由 URL `:slug` 驱动，离开即释放 |
| 7. 闪回播放状态（进度、计时器、节奏） | 组件级 | `FlashbackOverlay` 本地 state + `useRef` | 否 | 否 | 卸载时必须清理全部 `setTimeout` |
| 8. 管理员认证派生状态（`authStatus`、`userId`、`isAdmin`） | **Supabase Auth Client（Session 唯一真源）** + 全局 Store（仅派生状态） | `useAuthStore` | 是 | Session 由 Supabase Auth 独占管理 | 通过 `onAuthStateChange` 订阅更新派生状态；**严禁在 Zustand 维护独立 Session 副本** |
| 9. 编辑器表单与 Block 列表状态 | 页面/特性级 | `JournalEditor` 本地 state | 否 | 镜像至 IndexedDB | 不放进全局 Store，关闭编辑器即清理内存 |
| 10. 媒体上传/删除队列、前置删图恢复任务 & 编辑器崩溃快照 | 特性级 / 持久化层 | `useMediaUpload` / `pendingStorageCleanupIdb.ts` / `crashRecoveryIdb.ts` | IDB 跨关闭/刷新 | 是（IndexedDB） | 崩溃快照按 `journal_id` 存储；删图任务在调 RPC 前即以 `prepared`/`db_deleted`/`unknown` 写入 IndexedDB，重开后台可恢复 |

### 7.2 `MapBrowsingSnapshot` 恢复流程（保持 UUID 契约不变）

1. 用户在 `LocationDrawer` 点击手记 → `MapPage` 调用 `mapController.captureSnapshot()`，合并 Store 中的 `selectedTripId`、`selectedLocationId`、`isAutoRotateEnabled`、`activeMapLayers`、`drawerOpen`，写入 `useBrowsingStore.setSnapshot(snap)`。
2. 路由跳转 `/journals/:slug`（`MapCanvas` 卸载，`MapController.destroy()` 释放 WebGL 上下文，但 `useBrowsingStore.snapshot` 保留在内存中）。
3. 用户点击「返回地图」回到 `/` → `MapCanvas` 初始化新 `MapController`，在 `style.load` 完成瞬间读取 `useBrowsingStore.snapshot` → 同步调用 `setProjection`、`jumpTo`、恢复图层 `visibility`、恢复旅程筛选与地点抽屉选中态、按 `isAutoRotateEnabled` 决定是否重启自转 → 清空一次性恢复标记。

---

## 8. 第八部分：工程依赖与开发顺序（严格单 Agent 串行）

### 8.1 阶段依赖 DAG

```mermaid
flowchart TD
    Prep["准备阶段<br/>建仓/双机验证/Supabase与Esri连通性实测/Z0-Z2许可核实"]
    Base["基础工程基建<br/>Vite+TS strict / 锁定maplibre-gl@5.16.0 / 路由 / 样式 / 环境变量"]
    S0["阶段 0：3D 地球工程原型与首次部署<br/>Map Core + 假数据 + 地点抽屉 + 快照恢复 + 基础无WebGL目录 + Netlify首部署"]
    S1["阶段 1：云端数据、完整性与公开阅读<br/>8表Migration/索引 + 路线RLS + 双层/DEFERRABLE重排RPC + 44项pgTAP + READ COMMITTED并发测试 + BlockRenderer"]
    S2["阶段 2：管理员后台<br/>Auth登录守卫 + 旅程/地点/手记CRUD + 前端压图去EXIF + DB先删后删Storage"]
    S3["阶段 3：4 块编辑器与崩溃恢复<br/>BlockListEditor + 复用BlockRenderer预览 + FlashbackConfigPanel + IndexedDB恢复"]
    S4["阶段 4：主菜单完整功能与视觉打磨<br/>搜索/分类/时间探索 + 移动端细节 + 真实闪回 + 高DPI与密度调优"]
    S5["阶段 5：全量回归与课程交付<br/>安全复查 + 多端回归 + README/备份方案/演示视频与答辩材料"]

    Prep --> Base --> S0 --> S1 --> S2 --> S3 --> S4 --> S5
```

> **单 Agent 串行原则**：全项目实行单一主开发 Agent（Antigravity）在 `dev` 分支严格串行修改，绝不安排两个 Agent 同时修改同一代码库。仅允许在**代码仓库之外**并行准备素材（如整理旅行照片、核实 Z0–Z2 许可文本、撰写答辩提纲）。

### 8.2 各阶段任务清单、交付物与准入/验收标准

| 阶段 | 内部任务顺序（严格串行） | 核心交付物 | 验收标准与进入下一阶段前置条件 |
| :--- | :--- | :--- | :--- |
| **准备阶段** | ① 建 GitHub 私有仓（`main`/`dev`）→ ② 双电脑本地 Node/Vite 环境冒烟 → ③ 实测 Supabase 直连（按需测 Netlify Rewrite + Vite Proxy）与 Esri 瓦片 → ④ 核实 Z0–Z2 候选底图许可 | 连通性实测记录、Z0–Z2 许可确认结论、`.env.example` 规范 | 双电脑可拉取推送；确认直连或反代策略；Z0–Z2 数据源许可合规 |
| **基础基建 + 阶段 0** | ① 初始化 React+Vite+TS strict，精确锁定 `"maplibre-gl": "5.16.0"` 并按 `.d.ts` 核验 `setMaxParallelImageRequests` → ② 建立目录骨架、CSS Modules + Design Tokens 样式、路由与 `domain/blocks/snapshot` 类型 → ③ 实现 `MapCore` 全部子模块（标准 XYZ Z0–Z2、双上限 Z3–Z18 缓存、无 Base64 内联、动态聚合/路线）→ ④ 实现 `PublicArchiveRepository` + `MockRepository` 驱动 `MapPage`、`features/navigation/MainMenu`、`LocationDrawer`、`features/archive/ArchivalDirectory` 与快照恢复 → ⑤ Netlify 首次部署 | 可访问的 `.netlify.app` 3D 地球工程原型（含基础无 WebGL 目录） | 桌面/移动端均可流畅旋转地球；`N 处` vs `N 篇` + `★` 准确；无 WebGL 可进入基础目录且零报错；TypeScript 严格编译 0 错误；ChatGPT 审查 + 用户验收签收 |
| **阶段 1** | ① 编写并推送 7 份有序 Migration SQL（含 7 项索引、公开路线地点 RLS、`public.is_current_user_admin()`、双层删图 RPC、`DEFERRABLE` 单事务重排 RPC、媒体路径不可变触发器）→ ② 用 `\ddp` / `\dp` 实测核对有效默认权限与对象权限 → ③ 编写本地 `seed.sql` → ④ 执行 **44 项 `pgTAP`（`supabase test db`）** 与 **`READ COMMITTED` 双会话 `psql` 并发锁测试**（留存 `SHOW transaction_isolation;` 与运行日志）→ ⑤ 实现 `SupabaseRepository` 与 `resolveMediaUrl()` 替换 `MockRepository` → ⑥ 实现 `JournalReaderPage`（含直链三级回退）与只读 `BlockRenderer` | 真实云端驱动的公开档案馆 + 完整阅读页 + 实测通过的数据库与权限检查日志 | 44 项 `pgTAP` 全部 PASS；`\ddp`/`\dp` 权限核对通过；4 项双会话并发测试（含删图/JSONB 双向互斥与 `journal_blocks`/`trip_stops` 重排阻断并发新增）实测通过；已发布旅程含无手记站点时路线完整渲染且不入挂卡；阅读页返回地图完整恢复快照；签收后方可进入阶段 2 |
| **阶段 2** | ① 实现 `authApi`、`useAuthStore`、`AdminLoginPage`、`AdminRouteGuard` 与主菜单动态入口 → ② 实现 `/admin`、`/admin/trips`（含 `TripStopsEditor`）、`/admin/locations`、`/admin/journals` 基础 CRUD → ③ 实现 `imageProcessor.ts`（EXIF 朝向 + 剥离 + 双规格压缩）与 `/admin/media` 上传 → ④ 实现 `useMediaDelete.ts` 与 `pendingStorageCleanupIdb.ts`（前置 IndexedDB `prepared`/`db_deleted`/`unknown` 状态机 + DB 先删 RPC → Storage 后删 + 重开恢复） | 完整可用的管理员后台（含图片上传与安全删图） | 非管理员无法写库或写 Storage；`pending` 手记无法发布；上传图片确认已剥离 EXIF/GPS；删图先走 RPC 再删 Storage，被引用图片拒绝删除且原图完好；签收后进入阶段 3 |
| **阶段 3** | ① 实现 `blockAdapters.ts` 与 `BlockListEditor`（4 类块增删与上下排序）→ ② 集成只读 `BlockRenderer` 实时预览与 `MediaPickerModal` → ③ 实现 `FlashbackConfigPanel`（手记级配置）→ ④ 实现 `crashRecoveryIdb.ts` 崩溃快照恢复 | 完整 4 块手记编辑器与本地崩溃恢复 | 可完整新建、排序、预览并发布 4 类块图文手记；非法结构或空块有明确提示；刷新/异常关闭后可从 IndexedDB 恢复草稿；签收后进入阶段 4 |
| **阶段 4** | ① 落地主菜单与无 WebGL 目录的搜索、分类、按 `travel_date` 时间探索与「关于档案馆」→ ② 接入真实数据驱动的 `FlashbackOverlay`（三档节奏 + 无障碍）→ ③ 桌面/移动端细节打磨、高 DPI 与背面标记密度实测调优 | 功能完整、体验打磨后的正式候选版 | 搜索/时间筛选准确；特殊手记闪回流畅可跳过/重播；移动端抽屉与菜单无遮挡；内存与清晰度实测达标 |
| **阶段 5** | ① 权限与密钥安全复查（确认 `secret key` / `service_role` 零泄露）→ ② 桌面/移动/无 WebGL 全量回归 → ③ 编写 README、数据备份方案、录制演示视频与答辩材料 → ④ 合并 `dev` 至 `main` 发布正式版 | 正式公网版 + 完整课程交付文档与演示材料 | 全流程回归 0 阻塞缺陷；用户最终验收签收 |

---

## 9. 第九部分：双电脑开发与 Netlify 部署工作流

### 9.1 双电脑与多 Agent 严格串行协作规范

- **分支策略**：GitHub 私有仓库仅维护 `main`（已验收稳定版，绑定 Netlify 生产部署）与 `dev`（唯一日常开发分支，可绑定 Netlify 预览部署）。
- **角色分工**：Antigravity 为主开发 Agent，DeepSeek Harness 为备用执行或独立辅助检查工具；**任何时刻只允许一台电脑、一个 Agent 修改 `dev` 分支**。
- **每次修改前标准同步流程**：
  1. `git checkout dev && git pull --ff-only origin dev`；
  2. 确认工作区干净（`git status`）并核对当前阶段任务书；
  3. 完成本阶段单个明确子任务后执行本地类型检查与自测，提交语义化 Commit（如 `feat(phase-1): add supabase migrations and pgtap tests`）并立即 `git push origin dev`；
  4. 交由 ChatGPT 基于真实文件与运行日志执行技术审查，再由用户做产品验收；验收通过后按阶段合并至 `main` 并打 Tag（如 `v1.1.1-phase-1`）。
- **冲突预防与回滚**：严禁两台电脑同时未推送本地修改；若发现误提交，优先使用 `git revert <commit>` 安全回退（禁止对共享 `dev`/`main` 强制 `push --force`）。
- **大素材与代码分离**：原始高清照片、设计稿、演示视频统一存放在飞书云文档/网盘，**绝不提交进 GitHub 代码仓**；仓库内仅保留轻量的 Z0–Z2 静态底图与占位图。

### 9.2 部署、环境变量与网络模式

- **Netlify 构建配置（`netlify.toml`）**：`command = "npm run build"`、`publish = "dist"`，配置 SPA 回退 `/* /index.html 200`。
- **环境变量与 Supabase 新版 API Key 体系**：配合 Supabase 新版密钥体系（旧版 `anon` / `service_role` 密钥计划于 2027 年初逐步弃用），新项目在 Netlify 控制台与本地 `.env.local` 默认仅配置 `VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY`、`VITE_MEDIA_BUCKET`。`publishable key` 供浏览器端使用，安全性完全依赖 PostgreSQL RLS 与 Storage Policies；`secret key`（对应旧体系 `service_role`，具备 `BYPASSRLS` 但不等同于 PostgreSQL `postgres` 超级用户且不可绕过 `GRANT/REVOKE`）仅限可信服务端或运维脚本，严禁配置于 Netlify 前端环境变量、`.env.local` 的 `VITE_*` 字段或提交至 GitHub。**注意**：密钥命名升级不影响 PostgreSQL 底层角色——数据库仍使用 `anon` 与 `authenticated` 角色，RLS 权限模型保持不变（过渡期内旧版密钥名仍兼容，但新项目统一采用新版 `publishable` / `secret` 体系）。
- **本地开发与国内网络兜底**：本地 `npm run dev` 默认直连云端 Supabase（不依赖 Netlify CLI 启动）；仅当准备阶段实测国内网络直连存在明显障碍时，才启用 Netlify `200` Rewrite 反代并在 `vite.config.ts` 中配置等价 `server.proxy` 保持一致。

---

## 10. 第十部分：技术风险与待确认事项

| 风险 / 待确认项 | 实际架构风险点 | 分类 | 应对策略 |
| :--- | :--- | :--- | :--- |
| **Z0–Z2 合规底图源与 Esri 许可** | 样板内联 Base64 Esri 瓦片违反 TD-01；正式版须核实 NASA Blue Marble / EOX 版本与署名要求 | **必须在开发前确认** | 准备阶段完成许可核查与署名文案确认，再进阶段 0 |
| **国内网络连通性与反代需求** | Supabase 域名或 Esri 瓦片在部分国内宽带/流量下可能偶发超时 | **必须在开发前确认** | 准备阶段双电脑+手机流量实测；确有必要再启 Netlify `200` Rewrite + Vite Proxy |
| **迁移角色与有效默认权限实测** | 全局与 Schema 级 `ALTER DEFAULT PRIVILEGES` 作用域不同，且仅覆盖对应创建角色 | **必须在开发前 / 阶段 1 确认** | 准备阶段确认迁移角色为 `postgres`，阶段 1 迁移后用 `\ddp` / `\dp` 与实际角色查询核对有效权限 |
| **MapLibre 生命周期与内存** | React StrictMode 双挂载、协议重复注册或瓦片缓存无上限导致内存持续上涨 | **可在开发过程中实测** | 单例协议守卫 + HMR `dispose` + FIFO 缓存上限 + 阶段 0/4 Chrome Memory 实测 |
| **图片 EXIF 朝向兼容性** | iOS/Android 竖拍原图在不同浏览器下 `createImageBitmap` 朝向行为可能存在差异 | **可在开发过程中实测** | 阶段 2 用真实手机竖拍原图实测，必要时接入轻量 EXIF 修正库 |
| **数据库并发完整性与隔离级别** | 触发器 `FOR KEY SHARE` + RPC `FOR UPDATE` 仅在 `READ COMMITTED` 下成立；`DEFERRABLE` 唯一约束不可用作 `ON CONFLICT` 仲裁键 | **可在开发过程中实测** | 阶段 1 必须实跑 44 项 `pgTAP` + 双会话 `psql` 并发测试（含 `SET CONSTRAINTS` 实测）并记录 `SHOW transaction_isolation;` |
| **JSONB 数据契约维护** | 前端 TypeScript 类型、数据库 `CHECK` 与 `BlockRenderer` 存在三处同步成本 | **可在开发过程中实测** | 将 `src/types/blocks.ts` 作为前端唯一真源，阶段 0/1/3 共用 `BlockRenderer` 与 `blockAdapters` |
| **背面标记密度与高 DPI 清晰度** | 地点增多后背面卡片过多易干扰点击；`pixelRatio: 1.75` vs `2.0` 存在清晰度与显存权衡 | **可以留到后续阶段（阶段 4）** | 阶段 0 不写死阈值，阶段 4 用真实数据集做桌面/移动端实测调优 |
| **Storage 偶发孤立文件** | DB 先删后若 Storage 删除失败或上传中途断开，桶内可能残留无引用文件 | **可以留到后续阶段（阶段 2/5）** | 经 `pendingStorageCleanupIdb.ts` 持久化至 IndexedDB（关闭浏览器可恢复重试），阶段 5 提供简单只读比对/清理维护脚本，不引 Edge Functions |
| **IndexedDB 崩溃恢复边界** | 隐私浏览模式或存储配额满时 IndexedDB 写入可能抛异常 | **可在开发过程中实测** | `crashRecoveryIdb.ts` 全链路 `try/catch` 降级提示，绝不阻塞正常编辑保存 |
| **Netlify / Supabase 免费额度** | Supabase 免费版 7 天无活跃可能暂停，Storage 空间与带宽有限 | **必须在开发前确认 / 阶段 5 固化** | 准备阶段核对免费额度与休眠规则；阶段 5 交付定期数据库与媒体备份方案 |
| **推门入口页、个人收藏、在线投稿、离线版、多管理员审计** | 会显著扩大首轮范围或引入多余状态/安全复杂度 | **当前明确不做** | 保留于项目主方案第八章「后续功能储备」，不进入本轮 V1.1.1 开发 |

---

## 11. 第十一部分：交叉核对发现的架构注意点与待确认问题

经交叉核对本轮四份最终 V1.1.1 基准文档（`ENGINEERING_BREAKDOWN_PREP_V1.1.1.md` 仅作历史准备参考，不再作为最终实现基准）与 `travel_archive_globe_v1_1_1_demo.html` 源码，整体架构自洽、无方向性矛盾，以下 4 项工程细节已收敛定稿：

1. **Migration 执行顺序必须前置 `private.is_valid_media_items_array(jsonb)`**：任务书示例将“建表 → CHECK → JSONB 校验函数”顺序排列，但按 `DATABASE_SCHEMA_V1.1.1.md` 的建表 SQL，`journals` 与 `journal_blocks` 的表内 `CHECK` 直接调用了 `private.is_valid_media_items_array(jsonb)`。本拆解已在第 5.2 节将其调整至 Migration `0002`（早于 `0003` 建表），请 ChatGPT 审查确认。
2. **样板源码存在 4 处不可直接照搬的捷径**：`travel_archive_globe_v1_1_1_demo.html` 中的 ① 内联 Base64 Z0–Z2 瓦片、② 硬编码日本单旅程聚合与轨迹、③ 启动全量预热所有地点瓦片、④ 将 `maxParallelImageRequests: 24` 直接传入 `new Map(MapOptions)`（须改为全局 `maplibregl.setMaxParallelImageRequests(24)`），已在本拆解第 0 节与第 4 节明确列为阶段 0 必须重构项。
3. **单 key 并发瓦片去重与 `AbortController` 信号冲突**：MapLibre 取消单个视野外瓦片请求时若直接 `abort` 共享的 `inflight` Promise，可能连带中止另一处仍需该瓦片的请求；阶段 0 实现 `instantSatProtocol.ts` 时需按“计数等待者，归零才 abort 底层 fetch”或独立克隆缓冲的方式处理。
4. **公开阅读页的直接链接访问（无前置地图快照）**：已明确三级回退规则——访客直链打开 `/journals/:slug` 且无 `MapBrowsingSnapshot` 时，点击「返回地图」依次按 **① 主地点（`is_primary = true`） → ② 第一个关联地点（`sort_order ASC, location_id ASC`） → ③ 默认全球视图** 降级定位。
