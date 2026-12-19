# 旅行手账档案馆 · 技术决策记录（TECHNICAL_DECISIONS V1.1.1）

> **文档状态**：V1.1.1 简洁架构最终校订版（与 `旅行手账档案馆_项目方案_V1.1.1_技术校订版.md`、`DATABASE_SCHEMA_V1.1.1.md`、`ENGINEERING_BREAKDOWN_V1.1.1.md` 严格对齐）  
> **历史准备文档说明**：`ENGINEERING_BREAKDOWN_PREP_V1.1.1.md` 是早期准备阶段历史文档，其部分技术内容已被后续 V1.1.1 最终技术校订取代。它可以作为准备阶段操作记录参考，但不再作为最终技术实现基准。工程实施与技术验收以本轮四份最终修订文档为准。  
> **更新日期**：2026-12-19  
> **范围声明**：本记录仅作设计对齐与 SQL 审查依据，**不构成正式工程代码修改或阶段 0 启动指令**；文中所列 `pgTAP` 与双会话并发测试均为**待阶段 1 执行验证**的设计基准。

## 决策总览

| 编号 | 决策主题 | 状态 | 核心结论 |
| :--- | :--- | :--- | :--- |
| TD-01 | 3D 地球性能优化、数据源合规与版本锁定 | 已定稿 | 暂定锁定 `maplibre-gl@5.16.0`（不自动升 6.x）；采纳 `instant-sat://`、Z0–Z2 合规底图、Z3–Z18 内存缓存、悬停预热与 `pixelRatio` 1.75 封顶；严禁未经授权打包 Esri 瓦片或内联大批 Base64 |
| TD-02 | Location 挂卡、一地多篇、正文与闪回契约 | 已定稿 | 球面挂卡 = 有已发布手记的 `Location`；封面回退至最新有有效封面的已发布手记；4 类正文 Block 与 `flashback_config` 共用跨阶段契约，阶段 1 先交付只读 `BlockRenderer` |
| TD-03 | MapLibre Marker 四层 DOM 与背面交互 | 已定稿（阈值待实测） | 严禁修改 Marker 根节点 `position`/`transform`；采用四层 DOM 结构；正面优先交互；不写死 25 地点阈值 |
| TD-04 | 8 张核心表模型、同表发布约束与 JSONB 完整性 | 已定稿 | 保留 8 张核心表（7 张 `public.*` + `private.admin_users`）；单管理员仅留 `created_at`/`updated_at`；用 NULL 安全 + `CASE` 保护的同表 `CHECK` 约束发布授权与 JSONB 结构，并用 `SECURITY INVOKER` 触发器（`FOR KEY SHARE` 稳定排序加锁）在 `READ COMMITTED` 下保证 JSONB 媒体引用存在且与删图串行化 |
| TD-05 | 面向公开档案馆的简洁 Supabase 权限、DB 先删后删 Storage 与默认权限收敛 | 已定稿 | 聚焦**管理员写权限、数据库控制权与数据完整性**：`private` 不暴露于 PostgREST，前端经 `public.is_current_user_admin()` 探测身份；公开旅程途经无手记地点允许读取坐标但绝不入 `location_map_cards`；删图前先写入 IndexedDB `prepared` 状态机再调双层 RPC（本项目自建业务函数严格仅 2 个 `SECURITY DEFINER`）；明确区分 `postgres` 与 `secret key`/`service_role`；配套 44 项 `pgTAP` 测试 + 阶段 1 `READ COMMITTED` 双会话并发验收（均待执行） |
| TD-06 | 国内网络兜底与本地 Vite 开发模式 | 已定稿 | 准备阶段先测直连、再按需测 Netlify `200` Rewrite（全链路测通，不引 Edge Functions）；本地 Vite 支持直连云端及等价 `server.proxy`，不依赖 Netlify 启动 |
| TD-07 | 无 WebGL 环境降级策略（分阶段） | 已定稿 | 不维护 Leaflet，不把 MapLibre 2D 当无 WebGL 备选；阶段 0–1 提供基础目录浏览，阶段 4 补齐高级搜索与筛选 |
| TD-08 | 完整浏览状态快照与恢复（统一 UUID） | 已定稿 | `selectedTripId`（可空 UUID）与 `selectedLocationId`（可空 UUID）禁止混用 `slug`；完整保存相机、旅程、地点、自转、图层与抽屉状态 |

## TD-01：3D 地球性能优化、数据源合规与版本锁定

1. **依赖版本锁定与 API 规范**：正式工程 `package.json` 精确锁定 `"maplibre-gl": "5.16.0"`（不使用 `^`，不自动升级至 6.x），接口调用以实际安装版本的 `.d.ts` 类型定义和实测为准（早期准备阶段的 6.x 迁移成本对比记录可参见历史文档 `ENGINEERING_BREAKDOWN_PREP_V1.1.1.md`）。**`maxParallelImageRequests` 不得传入 `new Map(MapOptions)`**，须使用全局 API `maplibregl.setMaxParallelImageRequests(24)`（阶段 0 对照 `.d.ts` 核验）；`pixelRatio`、`maxTileCacheSize`、`fadeDuration` 保留在 `MapOptions` 正确位置。
2. **优化基线、坐标规范与合规红线**：采纳 `instant-sat://`（单次注册守卫 + `AbortController` 等待者计数隔离 + HMR 清理）、Z0–Z2 低层级底图即时渲染（明确统一为标准 **XYZ** 瓦片坐标系，`y` 自北向南，与 `lngLatToTile()` 和 `public/tiles/z0-z2/{z}/{x}/{y}.webp` 一致，非 TMS；仅在请求 Esri ArcGIS REST 时映射为 `/tile/{z}/{y}/{x}`）、Z3–Z18 自定义缓存同时设**最大条目数**与**总字节预算**（统计 `ArrayBuffer.byteLength`，任一超限即 FIFO 淘汰）、悬停/按压预热 Z6–Z7、`pixelRatio` 1.75 封顶；严禁未经授权将 Esri 瓦片打包进 Netlify `public/`；Z0–Z2 候选源须核实具体版本与许可；正式版禁止大批 Base64 内联进 JS 主包；必须保留地图来源与版权归属声明；实测缓存、内存与高 DPI 清晰度。

## TD-02：Location 挂卡、一地多篇与跨阶段数据契约

- **公开显示与封面回退**：无已发布手记的地点不显示在公开地图挂卡中；地点代表图统一按「地点自定义代表图 → 最新一篇具有有效封面的已发布手记 → 默认占位图」回退。
- **角标区分**：远景多地点聚合显示「`N 处`」；单地点多篇手记显示「`N 篇`」；含特殊记忆手记叠加金色星标 `★` 与暖金边框。
- **正文与闪回契约（阶段 0 / 1 / 3 同构）**：4 类正文块（`heading`、`text`、`image`、`dual_image`）与手记级元数据 `flashback_config` 契约见 `DATABASE_SCHEMA_V1.1.1.md` 第 5 节；**阶段 1** 交付公开手记阅读页与只读 `BlockRenderer`；**阶段 3** 复用同一 `BlockRenderer` 开发编辑器，绝不将闪回做成第 5 种正文 Block。

## TD-03：MapLibre Marker 四层 DOM 与背面交互

```text
Marker Root（裸 div，MapLibre 独占控制 position & transform）
  └─ Inner Wrapper（承载 hover 抬起、缩放、旋转、虚化、透明度与阴影）
       ├─ Photo Card（相纸边框、角标、缩略图、地名）
       └─ Anchor Dot（anchor: 'bottom', offset: [0, 4]）
```

- `opacityWhenCovered: '1'` 配合 rAF 节流球面点积计算与 `z-index` 分层实现前后半球过渡；正面标记始终优先交互；低密度保留背面虚化与点击跳转，高密度优先聚合、必要时关闭背面交互；不写死 25 地点阈值。

## TD-04：8 张核心表模型、同表发布约束与 JSONB 完整性

- **8 张核心表**：保留 7 张 `public.*` 业务表（`media`、`trips`、`locations`、`trip_stops`、`journals`、`journal_locations`、`journal_blocks`）与 1 张 `private.admin_users`，不增加私有内容辅助表。单管理员阶段仅保留 `created_at` / `updated_at`。
- **同表 `CHECK` 发布授权约束**：`trips.status` 默认 `draft`；`journals.permission_status` 默认 `pending`，通过同表 `CHECK (status <> 'published' OR permission_status IN ('self', 'authorized'))` 禁止 `pending` 发布。
- **NULL 安全 JSONB 结构约束与顺序化触发器校验**：
  - `chk_journal_blocks_payload_valid` 与 `chk_journals_flashback_config_valid` 全面采用 `CASE` + `?` 存在性判断 + `IS NOT DISTINCT FROM` / `COALESCE`，杜绝 PostgreSQL `CHECK` 因属性缺失返回 SQL `NULL` 而误放行，并在确认 `array` 类型后才调用 `jsonb_array_length()` / `is_valid_media_items_array()`，杜绝 `22023` 异常。
  - `private.is_valid_media_items_array(jsonb)`（`IMMUTABLE`、`SECURITY INVOKER`、固定空 `search_path`）同样通过 `CASE` 确认数组类型后才调用 `jsonb_array_elements()`，并用 `IS DISTINCT FROM` 确保缺少 `media_id` 或非法元素严格返回 `false`。
  - 两个 `SECURITY INVOKER` 触发器（`validate_journal_block_media_refs` / `validate_journal_flashback_media_refs`）不依赖 `AND`/`OR` 自动短路，将对象类型、键存在性、数组类型、长度与元素校验拆成顺序明确的独立判断（非法结构统一抛出 `23514`，结构合法但 `media_id` 不存在抛出 `23503`），并按 `ORDER BY m.id ASC` 取得 `FOR KEY SHARE` 锁。
- **并发完整性事务隔离前提**：当前触发器 `FOR KEY SHARE` 锁与删图 RPC `FOR UPDATE` 锁的串行化方案**基于 PostgreSQL `READ COMMITTED`**（PostgREST 默认即为 `READ COMMITTED`，除非角色或函数配置另行覆盖）。如果将来调整为 `REPEATABLE READ` 或 `SERIALIZABLE`，**必须重新审查并发完整性方案，不能直接沿用当前测试结论**。
- **高频索引、路径不可变与 DEFERRABLE 单事务安全重排**：Migration `0003` 补充 7 个不与 PK/UNIQUE 重复的业务索引；`public.media` 绑定 `BEFORE UPDATE` 触发器（`private.prevent_media_path_mutation()`，`SECURITY INVOKER`）禁止创建后篡改 `storage_path` / `thumb_path`；将 `journal_blocks(journal_id, sort_order)` 与 `trip_stops(trip_id, stop_order)` 唯一约束改为命名 `DEFERRABLE INITIALLY IMMEDIATE`，两个 `SECURITY INVOKER` 重排 RPC 先锁父记录（阻断并发新增子记录）再按稳定顺序锁子记录，经 `SET CONSTRAINTS ... DEFERRED` → 单次 `UPDATE` 写入 `1..N` → `SET CONSTRAINTS ... IMMEDIATE` 返回前校验，彻底放弃负偏移临时值（同时记录 `DEFERRABLE` 唯一约束不可用于 `ON CONFLICT (...)` 仲裁键的限制，并在阶段 1 单独执行 `journal_blocks` 与 `trip_stops` 两项双会话并发新增阻断验收）。
- **草稿旅程隔离规则**：已发布手记关联草稿旅程时仍可独立阅读，`public.public_journals` 将其 `public_trip_id` 置空，不暴露草稿旅程名称与路线。

## TD-05：面向公开档案馆的简洁 Supabase 权限、DB 先删后删 Storage 与默认权限收敛

1. **业务前提、公开路线 RLS 与密钥/角色区分**：
   - 公开旅行内容不设保密隔离；`private` Schema 不加入 PostgREST Exposed schemas，前端通过 `public.is_current_user_admin()`（`SECURITY INVOKER`，仅授 `authenticated`）探测管理员身份，RLS 继续使用 `private.is_admin()`。
   - **公开旅程路线地点 RLS（方案 A）**：`locations_select_public_or_admin` 除放行管理员和拥有已发布手记的地点外，还放行**被至少 1 条 `status = 'published'` 旅程通过 `trip_stops` 引用的地点**，保障 `routeLayer.ts` 取得完整站点坐标；允许读取坐标不代表显示挂卡，公开地图挂卡仍严格经 `public.location_map_cards` 仅展示有已发布手记的地点。
   - **准确区分 `postgres` 与 `secret key` / `service_role`**：`postgres` 是执行迁移与维护的数据库角色；`secret key` 是可信服务端 API 密钥（对应旧体系 `service_role`，具备 `BYPASSRLS` 但不等同于 `postgres` 超级用户，也不能绕过 `GRANT / REVOKE`）。本项目不引入 Edge Functions 且默认不需要 `service_role` 直连业务表，采用最小权限策略；前端默认采用 `VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY`、`VITE_MEDIA_BUCKET`，`secret key` 及旧版 `service_role` key 严禁进入前端或 GitHub，数据库 RLS 仍使用 `anon` / `authenticated`。
2. **默认权限作用域核对与函数所有者**：
   - 迁移默认以 `postgres` 角色执行，`ALTER DEFAULT PRIVILEGES FOR ROLE postgres` 仅覆盖 `postgres` 创建的未来项目对象；全局默认权限与 Schema 级默认权限作用域不同，不可仅凭迁移脚本的 `REVOKE` 宣称有效权限已完全受控，准备阶段/阶段 1 须通过 `\ddp`、`\dp` 与实际角色查询核对；不无差别修改 Supabase 内部 Schema 或系统对象。
   - 撤销 `anon`、`authenticated` 对 `public` Schema 的 `CREATE` 权限，保留 `USAGE` 权限。
   - **本项目自行创建的业务函数中，严格仅保留 2 个 `SECURITY DEFINER` 函数**：`private.is_admin()` 与 `private.admin_delete_media_checked_internal(uuid)`（均显式 `OWNER TO postgres` 与 `SET search_path = ''`）。
3. **双层受控删图 RPC 与前置 IndexedDB 状态机（不引入 Edge Functions）**：
   - **双层边界**：撤销 `authenticated` 对 `public.media` 直接 `DELETE`；外层 `public.admin_delete_media_checked(uuid)`（`SECURITY INVOKER`）转发至内层 `private.admin_delete_media_checked_internal(uuid)`（`SECURITY DEFINER`），成为 `authenticated` 管理后台删图的唯一数据库入口。
   - **前置 IndexedDB 状态机（`prepared` / `db_deleted` / `unknown`）与竞态安全恢复**：① 取路径后先将 `prepared` 写入 IndexedDB（写失败即终止，不调 RPC）；② 调 `public.admin_delete_media_checked()`（返回 `23503` 则移除任务且不碰 Storage）；③ RPC 返回 1 行后先更新 IndexedDB 为 `db_deleted`（使用 RPC 返回路径；若更新失败绝不调 Storage），再删 Storage，仅实际剩余对象全部确认清理后才移除任务；④ **严禁仅凭普通 `SELECT public.media` 查到记录即清除任务**——`prepared` / `unknown` 恢复时必须**重新调用同一 `public.admin_delete_media_checked(p_media_id)`**，借助内层 `FOR UPDATE` 行锁与原事务串行化（返回 1 行用 RPC 路径转 `db_deleted`；返回 0 行用已持久化不可变路径转 `db_deleted`；返回 `23503` 移除任务；其他错误或再次超时均保留任务且不碰 Storage）。完整 8 种故障场景见 `DATABASE_SCHEMA_V1.1.1.md` 第 4.6 节与 `ENGINEERING_BREAKDOWN_V1.1.1.md` 第 6.2 节。明确声明 IndexedDB 不是数据库事务的一部分，DB 与 Storage 不构成原子提交。
4. **测试与 `READ COMMITTED` 双会话并发验收（均待阶段 1 执行）**：
   - 阶段 1 通过 `supabase test db` 运行 **44 项** `pgTAP` 测试脚本（见 `DATABASE_SCHEMA_V1.1.1.md` 第 6 节），区分 RLS 行过滤（影响 0 行）与权限不足（`42501`）。
   - 阶段 1 另须使用两个 `psql` 会话分别独立执行 **4 项**并发锁竞争验证（删图与 JSONB 写入双向互斥 2 项 + `admin_reorder_journal_blocks` / `admin_reorder_trip_stops` 锁父行阻断并发新增 2 项），两会话均须先执行 `SHOW transaction_isolation;` 并留存 `read committed` 输出；若未来切换为 `REPEATABLE READ` 或 `SERIALIZABLE`，须重新审查并发完整性方案。

## TD-06：国内网络兜底与本地 Vite 开发模式

- 准备阶段先实测 Supabase 直连；确有明显访问问题再测 Netlify `200` Rewrite 反代（须完整验证 REST、Auth 回调/响应头、Storage 图片加载，不引入不必要 Edge Functions）。
- 本地 Vite 开发直接连 Supabase 云端，与公网版共用同一套代码和环境变量分层，不依赖 Netlify 启动；若公网启用 Rewrite，本地 `vite.config.ts` 同步配等价 `server.proxy`。

## TD-07：无 WebGL 环境降级策略（分阶段）

- 不维护 Leaflet；MapLibre 2D 投影仍依赖 WebGL，不可充当无 WebGL 备选。
- **阶段 0–1**：无 WebGL 时渲染基础档案目录（已发布旅程与地点列表、基础旅程切换、打开地点档案抽屉与完整手记阅读，零致命错误）。
- **阶段 4**：在基础目录上同步补齐高级关键词搜索、主题分类与日期筛选。

## TD-08：完整浏览状态快照与恢复（统一 UUID）

`selectedTripId`（可空，`null` 表示全球视图）与 `selectedLocationId`（可空）统一使用数据库 UUID，严禁与 `slug` 混用：
```ts
interface MapBrowsingSnapshot {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  isGlobe: boolean;
  selectedTripId: string | null;     // trips.id (UUID), null = 全球视角
  selectedLocationId: string | null; // locations.id (UUID)
  isAutoRotateEnabled: boolean;
  activeMapLayers: {
    showPhotos: boolean;
    showHybrid: boolean;
    showRoute: boolean;
  };
  drawerOpen: boolean;
}
```
关闭阅读页返回地图时，按快照同步还原相机、投影、旅程筛选、图层开关、自转与抽屉状态。
