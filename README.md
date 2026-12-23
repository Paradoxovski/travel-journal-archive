# 旅行手账档案馆（Travel Journal Archive）

基于单实例 **MapLibre GL JS 3D 卫星地球** 与 **Supabase PostgreSQL / Auth / Storage** 构建的个人旅行手账档案馆。以地球经纬度作为空间索引，承载相纸挂卡、旅程轨迹、暖纸地点档案抽屉、4 类图文手记阅读页、Special Journal 闪回播放器，以及受 RLS 与管理员白名单保护的内容管理后台。

---

## 一、线上地址与版本信息

- **正式生产站（`main` 分支）**：https://travel-journal-archive.netlify.app
- **开发预览站（`dev` 分支）**：https://dev-preview--travel-journal-archive.netlify.app
- **GitHub 私有仓库**：https://github.com/Paradoxovski/travel-journal-archive
- **当前分支与标签策略**：
  - `main`：已验收稳定版（当前停留在 Phase 3 · Tag `v1.1.1-phase-3` · `0e97c10`）
  - `dev`：日常开发与待验收分支（承载 Phase 4 与 Phase 5 交付）
  - 历史阶段标签：`v1.1.1-phase-0`、`v1.1.1-phase-1`、`v1.1.1-phase-2`、`v1.1.1-phase-3`

---

## 二、核心功能

### 公开浏览端
- **共享单实例 3D 地球封面**：进入前即可自由拖拽旋转地球，点击「进入档案馆」无缝复用同一 MapLibre 实例；从阅读页带快照返回或直链回退时自动跳过封面。
- **瓦片协议与地图交互**：自定义 `instant-sat://` 协议（引用计数生命周期、条目数 + 总字节双上限 FIFO 缓存、多等待者取消隔离）、按需预热、3D Globe / 2D Mercator 切换、地球慢速自转（遵守 `prefers-reduced-motion`）、路网与旅程虚线图层开关、桌面端 `pixelRatio` 最高 `2.0` 与球面背面标记防误触。
- **挂卡、聚合与档案抽屉**：TD-03 四层 Marker DOM 契约、动态聚合（`N 处` vs `N 篇` + 特殊记忆标识）、双区暖纸 `LocationDrawer`（支持一地多篇与多地点关联手记）。
- **检索、时间探索与无 WebGL 降级**：主菜单常驻跨地点/旅程/手记实时搜索、4 分段导航（探索 / 时间 / 图层 / 关于）；无 WebGL 环境自动切换至纸质 `ArchivalDirectory`，复用同一套搜索、年份与特殊记忆筛选。
- **公开账号与互动**：访客可注册 / 登录（使用 Supabase Auth），地图档案页右上角显示带圆形头像的用户栏，进入档案后才挂载；登录后可评论手记、点赞图片、在旅图橱窗看到真实点赞数，管理员也可用同一入口登录后进入后台。
- **阅读体验与 Special Journal 闪回**：4 类正文块 `BlockRenderer`（`heading` / `text` / `image` / `dual_image`）与图片放大灯箱；`node_type = 'special'` 且配置非空时展现整屏铺满的闪回画面，正式浏览只保留左上记忆信息与右上幕数 / 跳过，无图自动降级不阻塞阅读；编辑器内可逐图调整放大倍率、横纵取景并全屏预览。
- **状态快照与直链回退**：阅读前保存 UUID 级 `MapBrowsingSnapshot`；无快照直链访问返回地图时按「主地点 → 首个关联地点 → 默认全球视角」三级回退。

### 管理员后台（`/admin/*`）
- **鉴权与路由守卫**：基于 Supabase Auth 与 `private.admin_users` 白名单 + `public.is_current_user_admin()` RPC 探测；前后端双层拦截，数据库 RLS 与 Storage 策略强制鉴权。
- **全实体 CRUD**：旅程与途经站点 `DEFERRABLE` 单事务排序 RPC、地点（WGS-84 坐标与封面回退）、手记草稿/发布管理（含 `permission_status = 'pending'` 禁发布约束）。
- **概览与媒体管理**：后台概览提供内容构成、最近更新、常用入口与授权待办；媒体库桌面端为左侧照片大区 + 右侧竖向文件夹树，支持嵌套文件夹管理与批量移动 / 删除。
- **4 块手记编辑器与崩溃恢复**：与公开阅读页共用 `BlockRenderer` 实时预览，桌面滚动与手机标签切换都会跟随当前块；手记级 `FlashbackConfigPanel` 支持逐图放大 / 取景预览，保存至 `flashback_config`。基于 IndexedDB 的草稿崩溃快照恢复包含 `beforeunload`/`pagehide`/`visibilitychange` 紧急落盘与差异去重。
- **去 EXIF 传图与安全删图**：浏览器端按 EXIF 朝向重绘剥离元数据并压缩双规格 WebP；删图采用「前置 IndexedDB 状态机（`prepared` / `db_deleted` / `unknown`）→ DB 校验删除 RPC → Storage 删除」流程，防止坏图与孤立文件。

---

## 三、技术栈与系统架构

| 层级 | 技术选型 |
| :--- | :--- |
| 前端框架 | React `19.3.1` + Vite `6.4.6` + TypeScript `5.9.3` strict |
| 地图引擎 | MapLibre GL JS `5.24.2`（精确锁定版本，封装于 `src/features/map/`） |
| 样式体系 | CSS Modules + 全局 Design Tokens（暗夜黑曜石 HUD × 画廊相纸 × 暖纸阅读） |
| 状态与路由 | Zustand `5.1.0` + React Router `7.18.8` |
| 后端与存储 | Supabase PostgreSQL `17.12` / Auth / Storage（`journal-media` 桶） |
| 部署与 CI/CD | GitHub Actions + 固定版 `netlify-cli@27.31.0`（`dev` → Draft Preview，`main` → Production） |

### 目录概览

```text
src/
├── app/                # 路由、全局 Design Tokens 与基础样式
├── components/         # 通用壳层组件（PaperDrawerShell / GlassMenuButton / StampBadge）
├── features/
│   ├── admin/          # 后台公共样式、路由守卫与表单组件
│   ├── account/        # 公开用户栏、圆形头像与登录注册事件
│   ├── archive/        # 无 WebGL 档案目录与纯函数检索引擎 archiveSearch.ts
│   ├── cover/          # 共享单实例 3D 地球封面
│   ├── editor/         # 4 块编辑器、闪回配置面板与 IndexedDB 崩溃恢复
│   ├── engagement/     # 公开评论、图片点赞按钮与真实点赞状态 Hook
│   ├── flashback/      # Special Journal 闪回播放器与节奏计算
│   ├── journals/       # BlockRenderer（含灯箱）与 JournalMetaHeader
│   ├── locations/      # 双区地点档案抽屉与手记列表
│   ├── map/            # MapLibre 封装边界（协议/缓存/预热/聚合/路线/四层 Marker）
│   ├── media/          # 图片去 EXIF 压缩、上传、媒体选择器与安全删图状态机
│   └── navigation/     # 液态玻璃主菜单（搜索 / 时间线 / 图层 / 关于）
├── hooks/              # useMediaQuery / useReducedMotion
├── lib/                # ArchiveRepository 抽象（Supabase / Mock）、db 类型、storage 解析
├── pages/              # MapPage、JournalReaderPage 及 /admin/* 管理页面
├── stores/             # useBrowsingStore / useAuthStore
└── types/              # domain / blocks / snapshot / map 契约类型
scripts/
├── backup-archive.mjs        # 只读备份 7 张业务表 JSON + restore-data.sql + 媒体文件
└── check-orphan-storage.mjs  # 只读比对 public.media 与 storage.objects 体检脚本
supabase/migrations/    # 10 份有序数据库迁移 SQL
docs/
├── baseline/v1.1.1/    # 只读 V1.1.1 正式技术基准文档（禁止擅自修改）
├── reference/          # 历史 HTML 样板归档（v1.1.1 / v2.1.3 / v3.1.3）
└── delivery/           # Phase 5 交付手册、备份恢复说明、AI 开发记录与演示材料
```

---

## 四、数据库结构与 Migration

项目共包含 **10 份有序 Migration**（位于 `supabase/migrations/`）：

1. `20260101000100_schema_and_default_privileges.sql`：创建 `private` schema，收敛默认权限。
2. `20260101000200_admin_users_and_helpers.sql`：`private.admin_users` 白名单、`private.is_admin()`、`public.is_current_user_admin()` 与 `private.is_valid_media_items_array()`。
3. `20260101000300_core_tables_and_checks.sql`：7 张公开业务表（`media`、`trips`、`locations`、`trip_stops`、`journals`、`journal_locations`、`journal_blocks`）及约束/索引。
4. `20260101000400_jsonb_media_ref_triggers.sql`：JSONB 媒体引用一致性校验触发器与路径不可变保护。
5. `20260101000500_grants_and_rls.sql`：表级最小权限 `GRANT/REVOKE` 与全表 RLS 策略。
6. `20260101000600_public_views_and_delete_rpc.sql`：公开视图（`public_journals`、`location_map_cards`）、双层删图 RPC 与 `DEFERRABLE` 单事务重排 RPC。
7. `20260101000700_storage_policies.sql`：`journal-media` 桶公开读与仅管理员写/删策略。
8. `20260101000800_media_folders.sql`：新增媒体文件夹表及 `media.folder_id`。
9. `20260101000900_media_folders_nesting.sql`：文件夹嵌套层级、层级约束与安全移动支持。
10. `20260101001000_public_engagement.sql`：新增 `journal_comments`、`media_likes` 及公开读取 / 本人写入删除 / 管理员删除的 RLS；**已应用于目标 Supabase 生产项目（详见下方迁移状态）**。

**已应用迁移状态（2026-12-24 核对）：** 目标 Supabase 项目 `hmtqagnzubtxyebbzfnn` 的远程迁移记录包含 `0001` 至 `0010`；`20260101001000_public_engagement.sql` 已应用，生产库中 `public.journal_comments` 与 `public.media_likes` 已创建，两表的字段、约束、索引、RLS、策略与授权均已直接查询验证，且本次迁移未修改此前数据库对象。**这里仅记录数据库迁移状态：迁移已完成不等于前端访客账户、评论或点赞功能已经实现或已启用；相关前端能力以代码与发布状态为准，不应因该迁移擅自开启功能。**

---

## 五、本地开发与部署

### 1. 环境变量
复制 `.env.example` 为 `.env.local`，填入公开配置（**严禁写入 `secret` / `service_role` key**）：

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

### 3. 部署工作流
- 部署由 `.github/workflows/netlify-build-hooks.yml` 统一驱动，`netlify.toml` 设置 `ignore = "exit 0"` 跳过 Netlify 原生重复构建，同时配置 `/assets/*` 长期不可变缓存、`/index.html` 禁止缓存与 SPA `/* /index.html 200` 回退。
- 推送 `dev` 仅触发 `deploy-dev-preview`（Draft Preview 别名 `dev-preview`）；推送 `main` 才触发 `deploy-main-production`（`--prod` 正式部署）。

---

## 六、数据备份与交付文档导航

- **运维脚本**：
  - `node scripts/backup-archive.mjs --source=cloud`（导出 JSON、`restore-data.sql`、媒体文件及 SHA-256 `manifest.json` 至被 `.gitignore` 忽略的 `backups/`）
  - `node scripts/check-orphan-storage.mjs --source=cloud`（只读体检孤立/缺失 Storage 对象）
- **交付文档**：
  - [数据备份与恢复指南](./docs/delivery/BACKUP_AND_RECOVERY.md)
  - [管理员操作手册](./docs/delivery/ADMIN_GUIDE.md)
  - [AI 辅助开发过程记录](./docs/delivery/AI_DEVELOPMENT_LOG.md)
  - [课程演示与答辩材料包](./docs/delivery/DEMO_AND_DEFENSE_KIT.md)
  - [设计样板归档说明](./docs/reference/prototypes/README.md)

---

## 七、说明

- Phase 4 已完成全部核心功能与开发预览验收；视觉美术与空间感深度重构已明确拆分为后续独立专项，不在本轮功能交付中返工。
- 本文档与项目当前真实代码、数据库和部署状态严格一致，不包含任何密钥或未验证声明。
