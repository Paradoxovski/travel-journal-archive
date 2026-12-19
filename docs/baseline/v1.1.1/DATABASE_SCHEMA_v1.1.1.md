# 旅行手账档案馆 · 数据库关系图与字段设计（DATABASE_SCHEMA V1.1.1）

> **文档状态**：V1.1.1 简洁架构最终校订版（8 张核心表：7 张 `public.*` 业务表 + `private.admin_users`；完成媒体删除前置 IndexedDB 状态机、DEFERRABLE 约束与父行锁单事务重排 RPC、公开旅程路线地点 SELECT RLS、PostgreSQL `postgres` 与 Supabase `secret key` / `service_role` 边界区分，以及 44 项 `pgTAP` 测试脚本校订；全部 SQL 与测试均为**待阶段 1 执行验证**）  
> **目标数据库**：Supabase PostgreSQL 15+  
> **对齐基线（最终技术实现基准）**：`旅行手账档案馆_项目方案_V1.1.1_技术校订版.md`、`TECHNICAL_DECISIONS_V1.1.1.md`、`ENGINEERING_BREAKDOWN_V1.1.1.md`（辅以 `travel_archive_globe_v1_1_1_demo.html` 视觉/参数审计基准）  
> **历史准备文档说明**：`ENGINEERING_BREAKDOWN_PREP_V1.1.1.md` 是早期准备阶段历史文档，其部分技术内容已被后续 V1.1.1 最终技术校订取代。它可以作为准备阶段操作记录参考，但不再作为最终技术实现基准。工程实施与技术验收以本轮四份最终修订文档为准。

## 1. 安全边界与设计前提

旅行手账档案馆承载的是**可公开读取的旅行内容**（手记、照片、作者署名、来源说明与授权备注均不涉及保密数据），因此本数据库不建立私有内容辅助表，也不做列级保密隔离。安全与约束架构聚焦于三项真正有工程价值的目标：

1. **保护管理员写权限与数据库控制权**：仅 `private.is_admin() = true` 的管理员可写、改、删业务数据与 Storage 文件；`anon` 与普通 `authenticated` 用户仅有已发布公开数据的只读权限；`private` Schema 不加入 PostgREST Exposed schemas，`private.admin_users` 严禁向普通角色开放直查；前端仅通过 `public.is_current_user_admin()` 探测管理员身份，RLS 继续直接调用 `private.is_admin()`；新版 Supabase `secret key`（以及过渡期旧版 `service_role` key）严禁进入前端或 GitHub，前端仅使用 `publishable key`。
2. **清晰的发布生命周期管理**：草稿（`draft`）与归档（`archived`）内容不对普通访客展示，但这属于**发布生命周期管理**而非隐私保护。`author_display_mode` 用于控制页面署名展示，本项目不承诺原始作者信息在 API 层保密。
3. **保障数据与媒体引用完整性**：通过同表 `CHECK` 约束强制 `pending` 状态不可发布、NULL 安全的 JSONB 结构 `CHECK` 约束、`SECURITY INVOKER` 触发器（`FOR KEY SHARE` 稳定排序加锁）保障 JSONB 媒体引用存在且在 `READ COMMITTED` 下与删除串行化、`BEFORE UPDATE` 触发器保证 `media.storage_path` / `thumb_path` 创建后不可篡改、`DEFERRABLE INITIALLY IMMEDIATE` 唯一约束配合先锁父行再锁子行的单事务重排 RPC 避免排序唯一约束冲突、封面外键 `ON DELETE RESTRICT`，以及撤销 `authenticated` 对 `public.media` 的直接 `DELETE` 权限并强制 `authenticated` 管理后台经双层受控删图 RPC（外层 `public.admin_delete_media_checked()` `SECURITY INVOKER` 转发至内层 `private.admin_delete_media_checked_internal()` `SECURITY DEFINER`）删图。本项目自行创建的业务函数中，严格仅保留 **2 个 `SECURITY DEFINER` 函数**：`private.is_admin()` 与 `private.admin_delete_media_checked_internal(uuid)`（不对 Supabase 托管系统函数或扩展函数作全库承诺）。
4. **单管理员精简字段**：单管理员阶段仅保留 `created_at` / `updated_at`，暂不引入 `created_by` / `updated_by` / `uploaded_by` 等管理员 UUID 审计字段；未来若演进为多管理员协作，再另行评估操作审计。

## 2. 实体关系图（ER Diagram · 8 张核心表）

```mermaid
erDiagram
    private_admin_users {
        uuid user_id PK "引用 auth.users.id"
        text role "固定 admin"
        timestamptz created_at
    }

    media {
        uuid id PK
        text storage_path "展示图相对路径 (~1600px)"
        text thumb_path "地图缩略图相对路径 (200-480px)"
        int width
        int height
        text mime_type
        bigint size_bytes
        boolean exif_stripped
        text alt_text
        timestamptz created_at
        timestamptz updated_at
    }

    trips {
        uuid id PK
        text title
        text slug UK
        date start_date
        date end_date
        text description
        uuid cover_media_id FK "ON DELETE RESTRICT"
        text status "默认 draft | published"
        timestamptz created_at
        timestamptz updated_at
    }

    locations {
        uuid id PK
        text name
        text slug UK
        text country
        text region
        double precision lng "WGS-84 经度"
        double precision lat "WGS-84 纬度"
        text stamp_code
        text description
        uuid cover_media_id FK "ON DELETE RESTRICT, 可空"
        timestamptz created_at
        timestamptz updated_at
    }

    trip_stops {
        uuid id PK
        uuid trip_id FK "ON DELETE CASCADE"
        uuid location_id FK "ON DELETE RESTRICT"
        int stop_order "UNIQUE (trip_id, stop_order)"
        date arrival_date
        text notes
    }

    journals {
        uuid id PK
        uuid trip_id FK "可空, ON DELETE SET NULL"
        text title
        text slug UK
        text subtitle
        text excerpt
        date travel_date
        text node_type "normal | special"
        text status "默认 draft | published | archived"
        uuid cover_media_id FK "ON DELETE RESTRICT, 可空"
        text author_name "作者姓名（页面展示源，非保密字段）"
        text author_nickname "作者昵称（页面展示源，非保密字段）"
        text author_display_mode "name | nickname | anonymous | hidden"
        text contributor_note "内容来源说明"
        text permission_status "默认 pending | self | authorized"
        text permission_note "授权备注"
        jsonb flashback_config "手记级闪回元数据（NULL 安全 CHECK + 触发器校验）"
        timestamptz published_at
        timestamptz created_at
        timestamptz updated_at
    }

    journal_locations {
        uuid journal_id PK,FK "ON DELETE CASCADE"
        uuid location_id PK,FK "ON DELETE RESTRICT"
        boolean is_primary "每篇手记最多 1 个主地点"
        int sort_order
    }

    journal_blocks {
        uuid id PK
        uuid journal_id FK "ON DELETE CASCADE"
        int sort_order "UNIQUE (journal_id, sort_order)"
        text block_type "heading | text | image | dual_image"
        jsonb payload "4类结构（NULL 安全 CHECK + 触发器校验）"
        timestamptz created_at
        timestamptz updated_at
    }

    media ||--o{ trips : "cover_media_id (RESTRICT)"
    media ||--o{ locations : "cover_media_id (RESTRICT)"
    media ||--o{ journals : "cover_media_id (RESTRICT)"
    trips ||--o{ trip_stops : "有序站点"
    locations ||--o{ trip_stops : "可多次经过"
    trips ||--o{ journals : "归属手记 (trip_id)"
    journals ||--o{ journal_locations : "关联地点"
    locations ||--o{ journal_locations : "一地多篇"
    journals ||--o{ journal_blocks : "4类正文块"
```

## 3. 角色与权限边界矩阵

| 身份 | 允许执行的操作 | 禁止执行的操作 |
| :--- | :--- | :--- |
| **`anon`（匿名访客）** | 仅可 `SELECT` 7 张 `public.*` 表的已发布数据（经 RLS 过滤），以及 `public.public_journals`、`public.location_map_cards` 两个公开视图；可凭公开 URL 读取 `journal-media` 桶中的媒体文件 | 任何表的 `INSERT / UPDATE / DELETE`；在 `public` / `private` 创建对象；访问 `private.admin_users`；调用 `public.is_current_user_admin()`、`public.admin_delete_media_checked()`、`public.admin_reorder_*()`；上传、修改、删除或枚举 Storage 对象 |
| **`authenticated`（普通非管理员）** | 与 `anon` **完全一致**的公开只读权限（仅可见已发布内容）；可调用 `public.is_current_user_admin()`（返回 `false`） | 任何表的 `INSERT / UPDATE / DELETE`（由 RLS `private.is_admin()` 或表权限拦截）；在 `public` / `private` 创建对象；访问 `private.admin_users`；调用 `public.admin_delete_media_checked()` 或 `public.admin_reorder_*()`（抛出 `42501`）；写删 Storage |
| **`authenticated`（管理员：`private.is_admin() = true`）** | 可调用 `public.is_current_user_admin()`（返回 `true`）；对 `trips`、`trip_stops`、`locations`、`journals`、`journal_locations`、`journal_blocks` 执行完整 CRUD（排序通过 `public.admin_reorder_journal_blocks()` / `public.admin_reorder_trip_stops()` 单事务完成）；对 `public.media` 执行 `SELECT / INSERT / UPDATE`（`storage_path` / `thumb_path` 不可修改）；**管理后台删除媒体记录只能经由 `public.admin_delete_media_checked()`**（内部转发至 `private.admin_delete_media_checked_internal()`）；管理 `journal-media` Storage 对象 | **禁止直接 `DELETE FROM public.media`**（已撤销 `authenticated` 的 `DELETE` 权限）；禁止修改 `media.storage_path` / `thumb_path`（触发器抛 `23514`）；不可直接 SQL 访问 `private.admin_users`；不可绕过同表 `CHECK` 将 `pending` 设为 `published`；不可写入指向不存在 `media_id` 或非法结构的 JSONB |
| **PostgreSQL `postgres`（数据库迁移与维护角色）** | 执行 `supabase db push` / 迁移建表、函数所有权管理（`OWNER TO postgres`）与数据库运维维护 | 不用于浏览器端或普通应用 Data API 请求 |
| **Supabase `secret key`（API 密钥，对应旧体系 `service_role`）** | 仅限可信服务端或运维脚本使用。底层 `service_role` 具备 `BYPASSRLS` 特性，但**不等同于 PostgreSQL `postgres` 超级用户，也不能绕过对象级 `GRANT / REVOKE` 权限**；本项目不引入 Edge Functions 且默认不需要 `service_role` 直接访问业务表，采取**最小权限策略**（不额外授予业务表/函数权限；若未来确有可信运维脚本需通过 `secret key` 访问，须按最小权限清单显式授权目标对象） | **`secret key` 及旧版 `service_role` key 严禁进入前端代码、`.env`（`VITE_*`）或 GitHub 仓库**；浏览器端仅使用 `publishable key`，数据库 RLS 仍使用 `anon` 与 `authenticated` 角色 |

## 4. 完整建表、约束、触发器、RLS、公开视图与 Storage Policies SQL

> 以下 SQL 为阶段 1 迁移基准（按顺序由迁移执行角色 `postgres` 执行于 PostgreSQL 15+ / Supabase；当前为设计定稿，**尚未在真实数据库实例中执行验证**）。

### 4.1 Schema 权限核查、默认权限收敛、`private.admin_users` 与辅助函数

**迁移创建角色、默认权限作用域与实测核对说明**：
- Supabase CLI 迁移（`supabase db push` / `supabase migration up`）与 SQL Editor 默认以 **`postgres`** 角色创建项目数据库对象；每条 `ALTER DEFAULT PRIVILEGES FOR ROLE postgres` **仅覆盖由 `postgres` 创建的未来项目对象**（若改用其他迁移角色，须同步覆盖该角色），不无差别修改 Supabase 内部 Schema（如 `auth`、`storage`、`extensions`）或系统对象。
- **全局默认权限与 Schema 级默认权限属于不同作用域**：Schema 级 `REVOKE` 并不能自动抵消所有全局默认权限授予；**不得仅凭迁移脚本中的 `REVOKE` 语句就宣称所有未来项目对象的有效权限已完全受控**。准备阶段与阶段 1 迁移执行后，必须通过 `psql` 的 `\ddp`、`\dp` 及实际角色权限查询逐项核对有效权限。
- **`service_role` 最小权限策略**：本项目不引入 Edge Functions，也不需要 `service_role` 直接通过 Data API 访问业务表，因此在 Schema 级默认权限中将 `service_role` 纳入 `REVOKE` 且不额外授予业务表权限；如未来确有可信服务端脚本需通过 `secret key` 访问，须按最小权限清单显式授予必要对象权限。
- 撤销 `PUBLIC`、`anon`、`authenticated` 对 `public` Schema 的 `CREATE` 权限，同时**保留 `public` Schema 的 `USAGE` 权限**以保障 Supabase Data API（PostgREST）正常运行。

```sql
-- ============================================================================
-- 1. Schema 权限核查、默认权限收敛（针对 postgres 创建的项目对象）与管理员白名单
--    说明：private 不加入 PostgREST Exposed schemas
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS private;

-- 撤销客户端角色在 public / private 的建对象权限，同时保留 public 的 USAGE（保障 Data API 正常）
REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA public TO anon, authenticated;

REVOKE ALL ON SCHEMA private FROM PUBLIC;
REVOKE CREATE ON SCHEMA private FROM PUBLIC, anon, authenticated;

-- 全局撤销未来由 postgres 创建的函数的 PUBLIC 执行权
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- 收紧未来由 postgres 在 public / private 创建的项目表、序列、函数默认权限（含 service_role）
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA private
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA private
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA private
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS private.admin_users (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'admin' CHECK (role = 'admin'),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE private.admin_users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.admin_users FROM PUBLIC, anon, authenticated;

-- 管理员鉴权函数（显式指定 postgres 拥有，SECURITY DEFINER + 固定 search_path）
CREATE OR REPLACE FUNCTION private.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM private.admin_users
    WHERE user_id = auth.uid()
  );
$$;

ALTER FUNCTION private.is_admin() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.is_admin() FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO anon, authenticated;
GRANT EXECUTE ON FUNCTION private.is_admin() TO anon, authenticated;

-- 前端公开管理员身份探测包装函数（SECURITY INVOKER，避免前端直接访问未暴露的 private Schema）
CREATE OR REPLACE FUNCTION public.is_current_user_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.is_admin();
$$;

ALTER FUNCTION public.is_current_user_admin() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_current_user_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_current_user_admin() TO authenticated;

-- NULL 安全、非数组安全的媒体数组结构校验函数（IMMUTABLE + SECURITY INVOKER + 固定空 search_path）
-- 说明：仅在 CASE 确认 p_items 为 JSON array 后才调用 jsonb_array_elements()；
-- 全部比较采用 IS DISTINCT FROM / COALESCE，杜绝 SQL NULL 误放行或 22023 异常
CREATE OR REPLACE FUNCTION private.is_valid_media_items_array(p_items jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN jsonb_typeof(p_items) IS NOT DISTINCT FROM 'array' THEN
      NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_items) AS elem
        WHERE jsonb_typeof(elem) IS DISTINCT FROM 'object'
           OR NOT (elem ? 'media_id')
           OR jsonb_typeof(elem->'media_id') IS DISTINCT FROM 'string'
           OR COALESCE(
                (elem->>'media_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
                false
              ) IS DISTINCT FROM true
           OR ((elem ? 'caption') AND jsonb_typeof(elem->'caption') IS DISTINCT FROM 'string')
      )
    ELSE false
  END;
$$;

ALTER FUNCTION private.is_valid_media_items_array(jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.is_valid_media_items_array(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.is_valid_media_items_array(jsonb) TO anon, authenticated;
```

### 4.2 7 张 `public.*` 核心业务表（含 NULL 安全同表发布与 JSONB 结构 `CHECK`）

```sql
-- ============================================================================
-- 2. 7 张公开业务表（单管理员阶段仅保留 created_at / updated_at）
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_path text NOT NULL UNIQUE,
  thumb_path text NOT NULL UNIQUE,
  width int,
  height int,
  mime_type text NOT NULL,
  size_bytes bigint,
  exif_stripped boolean NOT NULL DEFAULT true,
  alt_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.trips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  slug text NOT NULL UNIQUE,
  start_date date,
  end_date date,
  description text,
  cover_media_id uuid REFERENCES public.media(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  country text NOT NULL,
  region text,
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  stamp_code text,
  description text,
  cover_media_id uuid REFERENCES public.media(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.trip_stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE RESTRICT,
  stop_order int NOT NULL,
  arrival_date date,
  notes text,
  -- 命名延迟约束：支持单事务重排 RPC 内临时 DEFERRED，避免负偏移临时值与 23505 冲突；
  -- 注意：DEFERRABLE 唯一约束不可作为 INSERT ... ON CONFLICT (trip_id, stop_order) 的仲裁键
  CONSTRAINT uq_trip_stops_trip_order UNIQUE (trip_id, stop_order) DEFERRABLE INITIALLY IMMEDIATE
);

CREATE TABLE IF NOT EXISTS public.journals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid REFERENCES public.trips(id) ON DELETE SET NULL,
  title text NOT NULL,
  slug text NOT NULL UNIQUE,
  subtitle text,
  excerpt text,
  travel_date date NOT NULL,
  node_type text NOT NULL DEFAULT 'normal' CHECK (node_type IN ('normal', 'special')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  cover_media_id uuid REFERENCES public.media(id) ON DELETE RESTRICT,
  author_name text,
  author_nickname text,
  author_display_mode text NOT NULL DEFAULT 'name'
    CHECK (author_display_mode IN ('name', 'nickname', 'anonymous', 'hidden')),
  contributor_note text,
  permission_status text NOT NULL DEFAULT 'pending'
    CHECK (permission_status IN ('pending', 'self', 'authorized')),
  permission_note text,
  flashback_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- 同表发布授权约束
  CONSTRAINT chk_journals_publish_requires_permission
    CHECK (status <> 'published' OR permission_status IN ('self', 'authorized')),
  -- NULL 安全 + CASE 保护的 flashback_config JSONB 结构约束
  CONSTRAINT chk_journals_flashback_config_valid CHECK (
    CASE
      WHEN jsonb_typeof(flashback_config) IS DISTINCT FROM 'object' THEN false
      WHEN (flashback_config ? 'default_preset')
           AND (
             jsonb_typeof(flashback_config->'default_preset') IS DISTINCT FROM 'string'
             OR COALESCE((flashback_config->>'default_preset') NOT IN ('slow', 'cinema', 'fast'), true)
           ) THEN false
      WHEN NOT (flashback_config ? 'items') THEN true
      WHEN jsonb_typeof(flashback_config->'items') IS DISTINCT FROM 'array' THEN false
      ELSE private.is_valid_media_items_array(flashback_config->'items')
    END
  )
);

CREATE TABLE IF NOT EXISTS public.journal_locations (
  journal_id uuid NOT NULL REFERENCES public.journals(id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE RESTRICT,
  is_primary boolean NOT NULL DEFAULT false,
  sort_order int NOT NULL DEFAULT 0,
  PRIMARY KEY (journal_id, location_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_journal_primary_location
  ON public.journal_locations(journal_id) WHERE is_primary = true;

CREATE TABLE IF NOT EXISTS public.journal_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_id uuid NOT NULL REFERENCES public.journals(id) ON DELETE CASCADE,
  sort_order int NOT NULL,
  block_type text NOT NULL CHECK (block_type IN ('heading', 'text', 'image', 'dual_image')),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- 命名延迟约束：支持单事务重排 RPC 内临时 DEFERRED，避免负偏移临时值与 23505 冲突；
  -- 注意：DEFERRABLE 唯一约束不可作为 INSERT ... ON CONFLICT (journal_id, sort_order) 的仲裁键
  CONSTRAINT uq_journal_blocks_journal_order UNIQUE (journal_id, sort_order) DEFERRABLE INITIALLY IMMEDIATE,
  -- NULL 安全 + CASE 保护的四类 Block JSONB 结构约束
  -- 说明：每个必填键均显式判断 ? 存在性并使用 IS NOT DISTINCT FROM / COALESCE；
  -- dual_image 通过嵌套 CASE 先确认 array 类型后再调用 jsonb_array_length()，杜绝 NULL 放行与 22023 异常
  CONSTRAINT chk_journal_blocks_payload_valid CHECK (
    CASE
      WHEN jsonb_typeof(payload) IS DISTINCT FROM 'object' THEN false
      WHEN block_type = 'heading' THEN
        (payload ? 'level')
        AND (payload ? 'text')
        AND jsonb_typeof(payload->'level') IS NOT DISTINCT FROM 'number'
        AND COALESCE((payload->>'level') IN ('2', '3'), false)
        AND jsonb_typeof(payload->'text') IS NOT DISTINCT FROM 'string'
        AND COALESCE(btrim(payload->>'text') <> '', false)
      WHEN block_type = 'text' THEN
        (payload ? 'content')
        AND jsonb_typeof(payload->'content') IS NOT DISTINCT FROM 'string'
        AND COALESCE(btrim(payload->>'content') <> '', false)
      WHEN block_type = 'image' THEN
        (payload ? 'media_id')
        AND jsonb_typeof(payload->'media_id') IS NOT DISTINCT FROM 'string'
        AND COALESCE(
              (payload->>'media_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
              false
            )
        AND (NOT (payload ? 'caption') OR jsonb_typeof(payload->'caption') IS NOT DISTINCT FROM 'string')
        AND (NOT (payload ? 'aspect_ratio') OR jsonb_typeof(payload->'aspect_ratio') IS NOT DISTINCT FROM 'string')
      WHEN block_type = 'dual_image' THEN
        CASE
          WHEN NOT (payload ? 'items') THEN false
          WHEN jsonb_typeof(payload->'items') IS DISTINCT FROM 'array' THEN false
          WHEN jsonb_array_length(payload->'items') IS DISTINCT FROM 2 THEN false
          ELSE private.is_valid_media_items_array(payload->'items')
        END
      ELSE false
    END
  )
);

-- ============================================================================
-- 2.1 业务高频查询与删图引用扫描索引（不与既有 PK / UNIQUE 索引重复）
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_journal_locations_location_id
  ON public.journal_locations (location_id);

CREATE INDEX IF NOT EXISTS idx_trip_stops_location_id
  ON public.trip_stops (location_id);

CREATE INDEX IF NOT EXISTS idx_journals_trip_id
  ON public.journals (trip_id);

CREATE INDEX IF NOT EXISTS idx_trips_cover_media_id
  ON public.trips (cover_media_id)
  WHERE cover_media_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_locations_cover_media_id
  ON public.locations (cover_media_id)
  WHERE cover_media_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_journals_cover_media_id
  ON public.journals (cover_media_id)
  WHERE cover_media_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_journals_status_travel_published_id
  ON public.journals (status, travel_date DESC, published_at DESC NULLS LAST, id ASC);
```

### 4.3 JSONB 媒体引用完整性触发器（`SECURITY INVOKER` + 顺序显式校验 + `FOR KEY SHARE`）

> 设计说明：
> - 触发器不依赖 `AND`/`OR` 自动短路，将 JSON 对象类型、`items` 存在性、`array` 类型、长度及元素合法性拆成顺序明确的独立 `IF` 判断，杜绝非数组触发 `22023`，所有非法结构统一抛出 **`23514`**。
> - 结构合法但 `media_id` 不存在于 `public.media` 时，抛出 **`23503`**。
> - 对去重后的 `media_id` 按 `ORDER BY m.id ASC` 稳定顺序取得 `FOR KEY SHARE` 锁，在 PostgreSQL `READ COMMITTED` 隔离级别下与 `admin_delete_media_checked()` 的 `FOR UPDATE` 锁互斥串行。

```sql
-- ============================================================================
-- 3. JSONB 媒体引用存在性与并发串行化触发器（均为 SECURITY INVOKER）
-- ============================================================================
CREATE OR REPLACE FUNCTION private.validate_journal_block_media_refs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_ref_ids uuid[];
  v_found_count int;
BEGIN
  IF NEW.block_type = 'image' THEN
    IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Invalid image block payload: must be a JSON object'
        USING ERRCODE = '23514';
    END IF;
    IF NOT (NEW.payload ? 'media_id') THEN
      RAISE EXCEPTION 'Invalid image block payload: missing required media_id'
        USING ERRCODE = '23514';
    END IF;
    IF jsonb_typeof(NEW.payload->'media_id') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Invalid image block payload: media_id must be a string'
        USING ERRCODE = '23514';
    END IF;
    IF COALESCE(
         (NEW.payload->>'media_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
         false
       ) IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Invalid image block payload: media_id must be a valid UUID'
        USING ERRCODE = '23514';
    END IF;

    v_ref_ids := ARRAY[(NEW.payload->>'media_id')::uuid];

  ELSIF NEW.block_type = 'dual_image' THEN
    IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Invalid dual_image block payload: must be a JSON object'
        USING ERRCODE = '23514';
    END IF;
    IF NOT (NEW.payload ? 'items') THEN
      RAISE EXCEPTION 'Invalid dual_image block payload: missing required items'
        USING ERRCODE = '23514';
    END IF;
    IF jsonb_typeof(NEW.payload->'items') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid dual_image block payload: items must be a JSON array'
        USING ERRCODE = '23514';
    END IF;
    IF jsonb_array_length(NEW.payload->'items') IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'Invalid dual_image block payload: items must contain exactly 2 elements'
        USING ERRCODE = '23514';
    END IF;
    IF private.is_valid_media_items_array(NEW.payload->'items') IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Invalid dual_image block payload: items must contain valid media objects'
        USING ERRCODE = '23514';
    END IF;

    SELECT array_agg(DISTINCT (elem->>'media_id')::uuid ORDER BY (elem->>'media_id')::uuid)
    INTO v_ref_ids
    FROM jsonb_array_elements(NEW.payload->'items') AS elem;

  ELSE
    RETURN NEW;
  END IF;

  -- 按 id ASC 稳定顺序加 FOR KEY SHARE 锁，避免多图死锁并与删除 RPC 的 FOR UPDATE 冲突串行
  SELECT count(*)::int INTO v_found_count
  FROM (
    SELECT m.id
    FROM public.media m
    WHERE m.id = ANY(v_ref_ids)
    ORDER BY m.id ASC
    FOR KEY SHARE
  ) locked_media;

  IF v_found_count IS DISTINCT FROM array_length(v_ref_ids, 1) THEN
    RAISE EXCEPTION 'Referenced media_id in journal_blocks.payload does not exist in public.media'
      USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION private.validate_journal_block_media_refs() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.validate_journal_block_media_refs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.validate_journal_block_media_refs() TO authenticated;

DROP TRIGGER IF EXISTS trg_validate_journal_block_media_refs ON public.journal_blocks;
CREATE TRIGGER trg_validate_journal_block_media_refs
  BEFORE INSERT OR UPDATE OF block_type, payload ON public.journal_blocks
  FOR EACH ROW
  EXECUTE FUNCTION private.validate_journal_block_media_refs();

CREATE OR REPLACE FUNCTION private.validate_journal_flashback_media_refs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_ref_ids uuid[];
  v_found_count int;
BEGIN
  IF jsonb_typeof(NEW.flashback_config) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid flashback_config: must be a JSON object'
      USING ERRCODE = '23514';
  END IF;

  IF NOT (NEW.flashback_config ? 'items') THEN
    RETURN NEW;
  END IF;

  -- 独立顺序检查 items 类型，再调用数组校验函数与长度函数
  IF jsonb_typeof(NEW.flashback_config->'items') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid flashback_config.items: must be a JSON array'
      USING ERRCODE = '23514';
  END IF;

  IF private.is_valid_media_items_array(NEW.flashback_config->'items') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Invalid flashback_config.items: every item must be an object with a valid UUID media_id'
      USING ERRCODE = '23514';
  END IF;

  IF jsonb_array_length(NEW.flashback_config->'items') = 0 THEN
    RETURN NEW;
  END IF;

  SELECT array_agg(DISTINCT (elem->>'media_id')::uuid ORDER BY (elem->>'media_id')::uuid)
  INTO v_ref_ids
  FROM jsonb_array_elements(NEW.flashback_config->'items') AS elem;

  SELECT count(*)::int INTO v_found_count
  FROM (
    SELECT m.id
    FROM public.media m
    WHERE m.id = ANY(v_ref_ids)
    ORDER BY m.id ASC
    FOR KEY SHARE
  ) locked_media;

  IF v_found_count IS DISTINCT FROM array_length(v_ref_ids, 1) THEN
    RAISE EXCEPTION 'Referenced media_id in journals.flashback_config does not exist in public.media'
      USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION private.validate_journal_flashback_media_refs() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.validate_journal_flashback_media_refs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.validate_journal_flashback_media_refs() TO authenticated;

DROP TRIGGER IF EXISTS trg_validate_journal_flashback_media_refs ON public.journals;
CREATE TRIGGER trg_validate_journal_flashback_media_refs
  BEFORE INSERT OR UPDATE OF flashback_config ON public.journals
  FOR EACH ROW
  EXECUTE FUNCTION private.validate_journal_flashback_media_refs();

-- 媒体相对路径不可变保护触发器（SECURITY INVOKER，允许修改 alt_text 等元数据，禁止篡改路径）
CREATE OR REPLACE FUNCTION private.prevent_media_path_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NEW.storage_path IS DISTINCT FROM OLD.storage_path
     OR NEW.thumb_path IS DISTINCT FROM OLD.thumb_path THEN
    RAISE EXCEPTION 'media.storage_path and media.thumb_path are immutable after creation'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION private.prevent_media_path_mutation() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.prevent_media_path_mutation() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.prevent_media_path_mutation() TO authenticated;

DROP TRIGGER IF EXISTS trg_prevent_media_path_mutation ON public.media;
CREATE TRIGGER trg_prevent_media_path_mutation
  BEFORE UPDATE ON public.media
  FOR EACH ROW
  EXECUTE FUNCTION private.prevent_media_path_mutation();
```

### 4.4 全表 `GRANT / REVOKE` 与 RLS 策略（撤销 `public.media` 直接 `DELETE`）

```sql
-- ============================================================================
-- 4. 全表 GRANT / REVOKE
--    关键约束：撤销 authenticated 对 public.media 的直接 DELETE 权限，
--    使 authenticated 管理后台删除媒体记录只能通过 public.admin_delete_media_checked()
-- ============================================================================
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;

GRANT SELECT ON
  public.media,
  public.trips,
  public.trip_stops,
  public.locations,
  public.journals,
  public.journal_locations,
  public.journal_blocks
TO anon, authenticated;

-- public.media 仅授予 INSERT、UPDATE，不授予 DELETE
GRANT INSERT, UPDATE ON public.media TO authenticated;

-- 其余 6 张业务表授予 INSERT、UPDATE、DELETE（全部受 RLS private.is_admin() 门控）
GRANT INSERT, UPDATE, DELETE ON
  public.trips,
  public.trip_stops,
  public.locations,
  public.journals,
  public.journal_locations,
  public.journal_blocks
TO authenticated;

-- 启用全部公开表 RLS
ALTER TABLE public.media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.journals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.journal_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.journal_blocks ENABLE ROW LEVEL SECURITY;

-- --- public.trips ---
CREATE POLICY trips_select_public_or_admin ON public.trips
  FOR SELECT TO anon, authenticated
  USING (status = 'published' OR private.is_admin());
CREATE POLICY trips_admin_write ON public.trips
  FOR ALL TO authenticated
  USING (private.is_admin()) WITH CHECK (private.is_admin());

-- --- public.trip_stops ---
CREATE POLICY trip_stops_select_public_or_admin ON public.trip_stops
  FOR SELECT TO anon, authenticated
  USING (
    private.is_admin()
    OR EXISTS (SELECT 1 FROM public.trips t WHERE t.id = trip_id AND t.status = 'published')
  );
CREATE POLICY trip_stops_admin_write ON public.trip_stops
  FOR ALL TO authenticated
  USING (private.is_admin()) WITH CHECK (private.is_admin());

-- --- public.journals ---
CREATE POLICY journals_select_public_or_admin ON public.journals
  FOR SELECT TO anon, authenticated
  USING (status = 'published' OR private.is_admin());
CREATE POLICY journals_admin_write ON public.journals
  FOR ALL TO authenticated
  USING (private.is_admin()) WITH CHECK (private.is_admin());

-- --- public.journal_locations ---
CREATE POLICY journal_locations_select_public_or_admin ON public.journal_locations
  FOR SELECT TO anon, authenticated
  USING (
    private.is_admin()
    OR EXISTS (SELECT 1 FROM public.journals j WHERE j.id = journal_id AND j.status = 'published')
  );
CREATE POLICY journal_locations_admin_write ON public.journal_locations
  FOR ALL TO authenticated
  USING (private.is_admin()) WITH CHECK (private.is_admin());

-- --- public.journal_blocks ---
CREATE POLICY journal_blocks_select_public_or_admin ON public.journal_blocks
  FOR SELECT TO anon, authenticated
  USING (
    private.is_admin()
    OR EXISTS (SELECT 1 FROM public.journals j WHERE j.id = journal_id AND j.status = 'published')
  );
CREATE POLICY journal_blocks_admin_write ON public.journal_blocks
  FOR ALL TO authenticated
  USING (private.is_admin()) WITH CHECK (private.is_admin());

-- --- public.locations（放行：管理员、拥有至少 1 篇已发布手记的地点、或被至少 1 条已发布旅程 trip_stops 引用的地点）---
-- 说明：允许访客读取已发布旅程途经地点的基本记录与坐标以渲染完整路线，不代表该地点会显示在公开地图挂卡上；
-- 公开地图挂卡仍严格通过 public.location_map_cards 仅展示拥有已发布手记的地点。
CREATE POLICY locations_select_public_or_admin ON public.locations
  FOR SELECT TO anon, authenticated
  USING (
    private.is_admin()
    OR EXISTS (
      SELECT 1
      FROM public.journal_locations jl
      JOIN public.journals j ON j.id = jl.journal_id
      WHERE jl.location_id = public.locations.id
        AND j.status = 'published'
    )
    OR EXISTS (
      SELECT 1
      FROM public.trip_stops ts
      JOIN public.trips t ON t.id = ts.trip_id
      WHERE ts.location_id = public.locations.id
        AND t.status = 'published'
    )
  );
CREATE POLICY locations_admin_write ON public.locations
  FOR ALL TO authenticated
  USING (private.is_admin()) WITH CHECK (private.is_admin());

-- --- public.media（仅开放 SELECT/INSERT/UPDATE；JSONB 匹配用 CASE 显式保护 array 类型）---
CREATE POLICY media_select_public_or_admin ON public.media
  FOR SELECT TO anon, authenticated
  USING (
    private.is_admin()
    OR EXISTS (SELECT 1 FROM public.trips t WHERE t.cover_media_id = public.media.id AND t.status = 'published')
    OR EXISTS (
      SELECT 1 FROM public.locations l
      JOIN public.journal_locations jl ON jl.location_id = l.id
      JOIN public.journals j ON j.id = jl.journal_id
      WHERE l.cover_media_id = public.media.id AND j.status = 'published'
    )
    OR EXISTS (SELECT 1 FROM public.journals j WHERE j.cover_media_id = public.media.id AND j.status = 'published')
    OR EXISTS (
      SELECT 1 FROM public.journal_blocks jb
      JOIN public.journals j ON j.id = jb.journal_id
      WHERE j.status = 'published'
        AND (
          (jb.block_type = 'image' AND jb.payload->>'media_id' = public.media.id::text)
          OR (
            jb.block_type = 'dual_image'
            AND CASE
              WHEN jsonb_typeof(jb.payload->'items') IS NOT DISTINCT FROM 'array' THEN
                EXISTS (
                  SELECT 1
                  FROM jsonb_array_elements(jb.payload->'items') elem
                  WHERE elem->>'media_id' = public.media.id::text
                )
              ELSE false
            END
          )
        )
    )
    OR EXISTS (
      SELECT 1 FROM public.journals j
      WHERE j.status = 'published'
        AND CASE
          WHEN (j.flashback_config ? 'items')
               AND jsonb_typeof(j.flashback_config->'items') IS NOT DISTINCT FROM 'array' THEN
            EXISTS (
              SELECT 1
              FROM jsonb_array_elements(j.flashback_config->'items') fb
              WHERE fb->>'media_id' = public.media.id::text
            )
          ELSE false
        END
    )
  );
CREATE POLICY media_admin_insert ON public.media
  FOR INSERT TO authenticated
  WITH CHECK (private.is_admin());
CREATE POLICY media_admin_update ON public.media
  FOR UPDATE TO authenticated
  USING (private.is_admin()) WITH CHECK (private.is_admin());
```

### 4.5 公开查询视图（`security_invoker = true`）、双层受控删图 RPC 与单事务重排 RPC

```sql
-- ============================================================================
-- 5. 公开查询视图（WITH (security_invoker = true)，直接遵循底层表 RLS）
-- ============================================================================
CREATE OR REPLACE VIEW public.public_journals
WITH (security_invoker = true) AS
SELECT
  j.id,
  CASE WHEN t.status = 'published' THEN j.trip_id ELSE NULL END AS public_trip_id,
  j.title,
  j.slug,
  j.subtitle,
  j.excerpt,
  j.travel_date,
  j.node_type,
  j.cover_media_id,
  j.author_display_mode,
  -- 仅用于前端便捷展示署名；本项目不承诺原始作者字段在 API 层保密
  CASE j.author_display_mode
    WHEN 'name' THEN j.author_name
    WHEN 'nickname' THEN j.author_nickname
    WHEN 'anonymous' THEN '匿名旅人'
    WHEN 'hidden' THEN NULL
  END AS display_author_label,
  j.flashback_config,
  j.published_at
FROM public.journals j
LEFT JOIN public.trips t ON t.id = j.trip_id AND t.status = 'published'
WHERE j.status = 'published';

CREATE OR REPLACE VIEW public.location_map_cards
WITH (security_invoker = true) AS
SELECT
  l.id,
  l.slug,
  l.name,
  l.country,
  l.region,
  l.lng,
  l.lat,
  l.stamp_code,
  l.description,
  COUNT(DISTINCT j.id) AS published_journal_count,
  COALESCE(BOOL_OR(j.node_type = 'special'), false) AS has_special_journal,
  COALESCE(loc_m.thumb_path, latest_m.thumb_path) AS resolved_thumb_path,
  COALESCE(loc_m.storage_path, latest_m.storage_path) AS resolved_storage_path
FROM public.locations l
JOIN public.journal_locations jl ON jl.location_id = l.id
JOIN public.journals j ON j.id = jl.journal_id AND j.status = 'published'
LEFT JOIN public.media loc_m ON loc_m.id = l.cover_media_id
LEFT JOIN LATERAL (
  SELECT m2.thumb_path, m2.storage_path
  FROM public.journal_locations jl2
  JOIN public.journals j2
    ON j2.id = jl2.journal_id
   AND j2.status = 'published'
   AND j2.cover_media_id IS NOT NULL
  JOIN public.media m2 ON m2.id = j2.cover_media_id
  WHERE jl2.location_id = l.id
  ORDER BY j2.travel_date DESC, j2.published_at DESC NULLS LAST, j2.id ASC
  LIMIT 1
) latest_m ON true
GROUP BY l.id, loc_m.thumb_path, loc_m.storage_path, latest_m.thumb_path, latest_m.storage_path;

GRANT SELECT ON public.public_journals, public.location_map_cards TO anon, authenticated;

-- ============================================================================
-- 6. authenticated 管理后台唯一媒体删除入口（双层架构：public 包装层 + private 特权层）
--    - 内层 private.admin_delete_media_checked_internal(uuid)：SECURITY DEFINER，OWNER TO postgres
--      （本项目自行创建的业务函数中仅有的 2 个 SECURITY DEFINER 函数之一，private Schema 不暴露于 PostgREST）
--    - 外层 public.admin_delete_media_checked(uuid)：SECURITY INVOKER，保持既有前端 RPC 签名
--    说明：postgres 与可信服务端 secret key 属于特权管理边界，不受 authenticated 限制
-- ============================================================================
CREATE OR REPLACE FUNCTION private.admin_delete_media_checked_internal(p_media_id uuid)
RETURNS TABLE (
  deleted_id uuid,
  storage_path text,
  thumb_path text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_storage_path text;
  v_thumb_path text;
  v_in_use boolean;
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: admin privilege required' USING ERRCODE = '42501';
  END IF;

  -- 在事务内锁定目标媒体行（FOR UPDATE 与 JSONB 写入触发器的 FOR KEY SHARE 锁互斥）
  SELECT m.storage_path, m.thumb_path
  INTO v_storage_path, v_thumb_path
  FROM public.media m
  WHERE m.id = p_media_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN; -- 记录不存在或已删除，返回 0 行
  END IF;

  -- 再次全量扫描全部外键与 JSONB 引用（用 CASE 显式保护 array 类型）
  SELECT (
    EXISTS (SELECT 1 FROM public.trips WHERE cover_media_id = p_media_id)
    OR EXISTS (SELECT 1 FROM public.locations WHERE cover_media_id = p_media_id)
    OR EXISTS (SELECT 1 FROM public.journals WHERE cover_media_id = p_media_id)
    OR EXISTS (
      SELECT 1 FROM public.journal_blocks jb
      WHERE (jb.block_type = 'image' AND jb.payload->>'media_id' = p_media_id::text)
         OR (
           jb.block_type = 'dual_image'
           AND CASE
             WHEN jsonb_typeof(jb.payload->'items') IS NOT DISTINCT FROM 'array' THEN
               EXISTS (
                 SELECT 1
                 FROM jsonb_array_elements(jb.payload->'items') elem
                 WHERE elem->>'media_id' = p_media_id::text
               )
             ELSE false
           END
         )
    )
    OR EXISTS (
      SELECT 1 FROM public.journals j
      WHERE CASE
        WHEN (j.flashback_config ? 'items')
             AND jsonb_typeof(j.flashback_config->'items') IS NOT DISTINCT FROM 'array' THEN
          EXISTS (
            SELECT 1
            FROM jsonb_array_elements(j.flashback_config->'items') fb
            WHERE fb->>'media_id' = p_media_id::text
          )
        ELSE false
      END
    )
  ) INTO v_in_use;

  IF v_in_use THEN
    RAISE EXCEPTION 'Media % is still referenced by a cover, journal block, or flashback config', p_media_id
      USING ERRCODE = '23503';
  END IF;

  DELETE FROM public.media WHERE id = p_media_id;

  deleted_id := p_media_id;
  storage_path := v_storage_path;
  thumb_path := v_thumb_path;
  RETURN NEXT;
END;
$$;

ALTER FUNCTION private.admin_delete_media_checked_internal(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.admin_delete_media_checked_internal(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.admin_delete_media_checked_internal(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_delete_media_checked(p_media_id uuid)
RETURNS TABLE (
  deleted_id uuid,
  storage_path text,
  thumb_path text
)
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT deleted_id, storage_path, thumb_path
  FROM private.admin_delete_media_checked_internal(p_media_id);
$$;

ALTER FUNCTION public.admin_delete_media_checked(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_delete_media_checked(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_media_checked(uuid) TO authenticated;

-- ============================================================================
-- 6.1 单事务安全重排 RPC（SECURITY INVOKER，不增加 SECURITY DEFINER 业务函数数量）
--     方案：先锁父记录（阻断并发新增子记录的 FK FOR KEY SHARE）→ 稳定顺序锁全部子记录 →
--     对 DEFERRABLE 命名唯一约束临时 SET CONSTRAINTS ... DEFERRED → 一次 UPDATE 写入 1..N →
--     SET CONSTRAINTS ... IMMEDIATE 在函数返回前强制复核唯一性（不依赖负偏移或全正数假设）。
--     兼容性说明：因改为 DEFERRABLE，后续不得对 (journal_id, sort_order) 或 (trip_id, stop_order)
--     使用 INSERT ... ON CONFLICT (...) 语法（当前项目所有 SQL 均未使用，阶段 1 实测确认）。
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_reorder_journal_blocks(
  p_journal_id uuid,
  p_ordered_block_ids uuid[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_existing_count int;
  v_input_count int;
  v_distinct_count int;
  v_has_null boolean;
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: admin privilege required' USING ERRCODE = '42501';
  END IF;

  -- 校验一维、非空且不含 NULL 元素的 UUID 数组
  IF p_ordered_block_ids IS NULL
     OR array_ndims(p_ordered_block_ids) IS DISTINCT FROM 1
     OR COALESCE(array_length(p_ordered_block_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'p_ordered_block_ids must be a non-empty 1D uuid array' USING ERRCODE = '22023';
  END IF;

  SELECT EXISTS (SELECT 1 FROM unnest(p_ordered_block_ids) AS u(id) WHERE u.id IS NULL)
  INTO v_has_null;
  IF v_has_null THEN
    RAISE EXCEPTION 'p_ordered_block_ids must not contain NULL elements' USING ERRCODE = '22023';
  END IF;

  -- 1. 先锁定父记录（FOR UPDATE 与并发 INSERT 子记录的 FK FOR KEY SHARE 互斥，阻断并发新增）
  PERFORM 1 FROM public.journals WHERE id = p_journal_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Journal % not found', p_journal_id USING ERRCODE = 'P0002';
  END IF;

  -- 2. 按稳定顺序锁定该手记全部子记录
  SELECT count(*)::int INTO v_existing_count
  FROM (
    SELECT id FROM public.journal_blocks
    WHERE journal_id = p_journal_id
    ORDER BY id ASC
    FOR UPDATE
  ) locked_blocks;

  v_input_count := array_length(p_ordered_block_ids, 1);

  -- 3. 核对传入 ID 集合与该父记录下全部子记录完全一致（不缺项、不重复、不跨父记录）
  SELECT count(DISTINCT u.id)::int INTO v_distinct_count
  FROM unnest(p_ordered_block_ids) AS u(id)
  JOIN public.journal_blocks jb
    ON jb.id = u.id AND jb.journal_id = p_journal_id;

  IF v_input_count <> v_existing_count OR v_distinct_count <> v_existing_count THEN
    RAISE EXCEPTION 'Block ID list must exactly match all blocks of journal %', p_journal_id
      USING ERRCODE = '23514';
  END IF;

  -- 4. 事务内仅延迟目标命名唯一约束 → 单次 UPDATE 写入 1..N → 返回前恢复 IMMEDIATE 立即校验
  SET CONSTRAINTS public.uq_journal_blocks_journal_order DEFERRED;

  UPDATE public.journal_blocks jb
  SET sort_order = ord.pos::int,
      updated_at = now()
  FROM unnest(p_ordered_block_ids) WITH ORDINALITY AS ord(id, pos)
  WHERE jb.id = ord.id AND jb.journal_id = p_journal_id;

  SET CONSTRAINTS public.uq_journal_blocks_journal_order IMMEDIATE;
END;
$$;

ALTER FUNCTION public.admin_reorder_journal_blocks(uuid, uuid[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_reorder_journal_blocks(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reorder_journal_blocks(uuid, uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_reorder_trip_stops(
  p_trip_id uuid,
  p_ordered_stop_ids uuid[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_existing_count int;
  v_input_count int;
  v_distinct_count int;
  v_has_null boolean;
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: admin privilege required' USING ERRCODE = '42501';
  END IF;

  IF p_ordered_stop_ids IS NULL
     OR array_ndims(p_ordered_stop_ids) IS DISTINCT FROM 1
     OR COALESCE(array_length(p_ordered_stop_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'p_ordered_stop_ids must be a non-empty 1D uuid array' USING ERRCODE = '22023';
  END IF;

  SELECT EXISTS (SELECT 1 FROM unnest(p_ordered_stop_ids) AS u(id) WHERE u.id IS NULL)
  INTO v_has_null;
  IF v_has_null THEN
    RAISE EXCEPTION 'p_ordered_stop_ids must not contain NULL elements' USING ERRCODE = '22023';
  END IF;

  -- 1. 先锁定所属旅程父记录（阻断重排期间并发新增站点）
  PERFORM 1 FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trip % not found', p_trip_id USING ERRCODE = 'P0002';
  END IF;

  -- 2. 按稳定顺序锁定全部子站点记录
  SELECT count(*)::int INTO v_existing_count
  FROM (
    SELECT id FROM public.trip_stops
    WHERE trip_id = p_trip_id
    ORDER BY id ASC
    FOR UPDATE
  ) locked_stops;

  v_input_count := array_length(p_ordered_stop_ids, 1);

  -- 3. 核对传入 ID 集合与该旅程全部站点完全一致
  SELECT count(DISTINCT u.id)::int INTO v_distinct_count
  FROM unnest(p_ordered_stop_ids) AS u(id)
  JOIN public.trip_stops ts
    ON ts.id = u.id AND ts.trip_id = p_trip_id;

  IF v_input_count <> v_existing_count OR v_distinct_count <> v_existing_count THEN
    RAISE EXCEPTION 'Stop ID list must exactly match all stops of trip %', p_trip_id
      USING ERRCODE = '23514';
  END IF;

  -- 4. 事务内延迟目标命名唯一约束 → 单次 UPDATE 写入 1..N → 返回前恢复 IMMEDIATE 立即校验
  SET CONSTRAINTS public.uq_trip_stops_trip_order DEFERRED;

  UPDATE public.trip_stops ts
  SET stop_order = ord.pos::int
  FROM unnest(p_ordered_stop_ids) WITH ORDINALITY AS ord(id, pos)
  WHERE ts.id = ord.id AND ts.trip_id = p_trip_id;

  SET CONSTRAINTS public.uq_trip_stops_trip_order IMMEDIATE;
END;
$$;

ALTER FUNCTION public.admin_reorder_trip_stops(uuid, uuid[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_reorder_trip_stops(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reorder_trip_stops(uuid, uuid[]) TO authenticated;
```

### 4.6 Supabase Storage Policies 与阶段 2 媒体删除标准流程（DB 先删，Storage 后删）

```sql
-- ============================================================================
-- 7. Storage Policies（Bucket: journal-media，设置为 Public Bucket）
--    说明：公开 Bucket 允许访客凭公开 URL 读取图片；上传、修改与删除仅限管理员
-- ============================================================================
CREATE POLICY storage_admin_select ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'journal-media' AND private.is_admin());

CREATE POLICY storage_admin_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'journal-media' AND private.is_admin());

CREATE POLICY storage_admin_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'journal-media' AND private.is_admin())
  WITH CHECK (bucket_id = 'journal-media' AND private.is_admin());

CREATE POLICY storage_admin_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'journal-media' AND private.is_admin());
```

**阶段 2 媒体删除标准顺序与前置 IndexedDB 状态机（不引入 Edge Functions 或新数据库核心表）**：

> **非原子事务声明**：IndexedDB 仅作为浏览器端崩溃恢复日志，**不是 PostgreSQL 事务的一部分**；数据库删除与 Supabase Storage 文件删除分属两个独立系统，**绝不可宣称两者原子提交**。前置写入 IndexedDB 的目的，是消除「DB 已删但尚未记账即崩溃/关闭浏览器」的孤立文件失联窗口。

任务状态定义（存于 `pendingStorageCleanupIdb.ts`）：
- `prepared`：已查询并持久化目标 `(media_id, storage_path, thumb_path)`，尚未确认数据库删除。
- `db_deleted`：数据库 RPC 已确认删除 `public.media` 记录，等待 Storage 物理清理。
- `unknown`：RPC 网络中断或超时导致结果未知，尚不能确定数据库事务是否提交。

严格执行顺序：
1. 查询目标 `public.media`，取得 `media_id`、`storage_path`、`thumb_path`（并做引用预检供 UI 确认）。
2. **在调用数据库 RPC 之前**，先将 `prepared` 任务持久化写入 IndexedDB。
3. **若 IndexedDB 持久化失败，立即终止删除流程，不调用数据库 RPC**。
4. 调用 `public.admin_delete_media_checked(media_id)`（内部经 `private.admin_delete_media_checked_internal()` 在事务内 `FOR UPDATE` 锁行并二次全扫引用；目标不存在时 `RETURN` 返回 0 行）。
5. **若数据库返回引用拒绝（`23503`）**：删除对应的 `prepared` 任务，**不触碰 Storage**，原图完整无损。
6. **若 RPC 成功返回实际 1 行 `{ deleted_id, storage_path, thumb_path }`**：先将 IndexedDB 任务更新为 `db_deleted` 并以 RPC 返回的实际路径作为本次清理依据；**若 IndexedDB 更新为 `db_deleted` 失败，绝不继续调用 Storage 删除**。
7. 再调用 Supabase Storage API（`remove([storage_path, thumb_path])`）删除物理对象。
8. **仅当实际剩余对象全部确认清理成功**，才移除该 IndexedDB 任务；若部分失败，仅保留实际剩余未删路径于 `db_deleted` 供重试（不未经验证假设 `remove()` 必然幂等）。
9. **若 RPC 网络中断/超时（结果未知）**：保留任务并标记为 `unknown`，**严禁盲目删除 Storage，也严禁仅凭普通 `SELECT public.media` 查到记录存在就认定原删除已停止并清除任务**（因原数据库事务可能仍在执行尚未提交）。

**恢复机制（针对 `prepared` / `unknown` 任务，通过重新调用同一受控删图 RPC 实现 `FOR UPDATE` 串行化）**：
- 管理后台再次打开 `/admin/media` 恢复 `prepared` / `unknown` 任务时，**不依赖普通 `SELECT` 判断**，而是**重新调用同一个 `public.admin_delete_media_checked(p_media_id)`**。由于内层 `private.admin_delete_media_checked_internal()` 对目标行执行 `SELECT ... FROM public.media WHERE id = p_media_id FOR UPDATE`，恢复请求会与仍在执行的原始事务在数据库行锁上严格串行化，再按以下确定性规则处理：

| 恢复时重新调用 `admin_delete_media_checked()` 的结果 | 应采取的动作 |
| :--- | :--- |
| 返回 1 行（含 `deleted_id`、`storage_path`、`thumb_path`） | 数据库删除由本次恢复请求确认，先将 IndexedDB 更新为 `db_deleted`（使用 RPC 返回路径；若更新失败不得调 Storage），再清理 Storage |
| 返回 0 行（`IF NOT FOUND THEN RETURN;`） | 经行锁串行化后确认该 `media_id` 已不存在，使用 IndexedDB 原先持久化的不可变路径更新为 `db_deleted`（若更新失败不得调 Storage），再清理 Storage |
| 明确返回 `23503` 引用拒绝 | 数据库明确拒绝删除，移除 `prepared` / `unknown` 任务，不触碰 Storage |
| 返回权限错误（`42501`）、其他数据库错误或无法确定错误语义 | 保留任务，展示错误提示，不清理 Storage |
| 再次发生网络中断、超时或结果未知 | 保留 `unknown`，等待下一次恢复，不盲目删除 Storage |

**必须覆盖的 8 种完整故障场景与恢复路径**：
1. `prepared` 写入成功、尚未调用 RPC 时浏览器关闭 → 重开后台对 `prepared` 重新调用 `admin_delete_media_checked()`，按上表推进至 `db_deleted` 清理或遇 `23503` 移除任务。
2. RPC 已发出、PostgreSQL 尚未开始删除时浏览器关闭 → 重开后台重新调用同一 RPC，通过 `FOR UPDATE` 串行化后按 1 行 / 0 行 / `23503` 结果处理。
3. PostgreSQL 已持有 `FOR UPDATE` 锁且未提交时客户端超时（标记 `unknown`） → 恢复时重新调用同一 RPC 阻塞等待原事务结束：若原事务提交则恢复请求返回 0 行并用持久化路径转 `db_deleted` 清 Storage；若原事务回滚则恢复请求获锁并完成校验删除（1 行或 `23503`）。
4. 数据库已提交删除、RPC 响应尚未返回时浏览器关闭 → 任务仍为 `prepared`，重开后台重新调用同一 RPC 返回 0 行 → 用持久化路径更新为 `db_deleted` 后清 Storage。
5. RPC 已成功返回、IndexedDB 尚未更新为 `db_deleted` 时浏览器关闭 → 任务仍为 `prepared`，重开后台重新调用同一 RPC 返回 0 行 → 用持久化路径更新为 `db_deleted` 后清 Storage（运行时若更新 `db_deleted` 失败亦绝不跳过直接删 Storage）。
6. IndexedDB 已更新为 `db_deleted`、Storage 尚未开始删除时浏览器关闭 → 重开后台直接对 `db_deleted` 任务执行/重试 Storage `remove()`。
7. Storage 只删除了其中一个对象、另一个删除失败 → 仅保留实际剩余未删对象路径于 `db_deleted` 供重试，全部确认清理后才移除任务。
8. 恢复请求自身再次超时 → 保留 `unknown` 于 IndexedDB，等待下一次恢复，绝不盲目删 Storage。

## 5. 正文 Block 与闪回配置 JSON 数据契约（阶段 0 / 1 / 3 共用）

- **4 类正文 Block（`journal_blocks.payload`，受 NULL 安全的 `chk_journal_blocks_payload_valid` 强制约束）**：
  - `heading`：`{ "level": 2 | 3, "text": "非空章节标题" }`（`level` 与 `text` 必填）
  - `text`：`{ "content": "非空正文段落" }`（`content` 必填）
  - `image`：`{ "media_id": "<uuid>", "caption": "可选字符串", "aspect_ratio": "可选字符串" }`（`media_id` 必填且为合法 UUID）
  - `dual_image`：`{ "items": [{ "media_id": "<uuid>", "caption": "..." }, { "media_id": "<uuid>", "caption": "..." }] }`（`items` 必填、为数组、固定恰好 2 项且每项为含合法 UUID `media_id` 的对象）
- **手记级闪回配置（`journals.flashback_config`，受 NULL 安全的 `chk_journals_flashback_config_valid` 强制约束）**：
  - `{ "default_preset": "slow" | "cinema" | "fast", "items": [{ "media_id": "<uuid>", "caption": "..." }] }`
  - 校验规则：必须为 JSON 对象；存在 `items` 时必须为数组且每个元素为含合法 UUID `media_id` 的对象；所有 JSONB `media_id` 均由 `BEFORE INSERT/UPDATE` 触发器校验存在性。
- **排序规则**：`journal_blocks` 按 `sort_order ASC`（唯一约束 `(journal_id, sort_order)`）；`journal_locations` 查手记地点按 `is_primary DESC, sort_order ASC, location_id ASC`，查地点手记按 `j.travel_date DESC, j.published_at DESC NULLS LAST, j.id ASC`。

## 6. `pgTAP` 权限与完整性测试脚本及阶段 1 双会话并发验收清单

> **验证状态声明**：以下 44 项 `pgTAP` 脚本与双会话并发验收清单目前均属于**待执行验证的设计脚本**，尚未在真实 PostgreSQL / Supabase 实例上运行，待阶段 1 建表后放入 `supabase/tests/database/01_rls_admin_integrity.test.sql` 并执行 `supabase test db` 与双会话实测。

```sql
BEGIN;
SELECT plan(44);

-- ----------------------------------------------------------------------------
-- 0. 准备测试夹具（以 postgres 超级用户写入，测试结束自动 ROLLBACK）
-- ----------------------------------------------------------------------------
INSERT INTO auth.users (id, email)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'admin@example.com'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', 'viewer@example.com')
ON CONFLICT (id) DO NOTHING;

INSERT INTO private.admin_users (user_id, role)
VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'admin')
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.media (id, storage_path, thumb_path, mime_type) VALUES
  ('10000000-0000-4000-8000-000000000001', 'media/cover.webp',     'thumbs/cover.webp',     'image/webp'),
  ('10000000-0000-4000-8000-000000000002', 'media/block.webp',     'thumbs/block.webp',     'image/webp'),
  ('10000000-0000-4000-8000-000000000003', 'media/flashback.webp', 'thumbs/flashback.webp', 'image/webp'),
  ('10000000-0000-4000-8000-000000000004', 'media/free.webp',      'thumbs/free.webp',      'image/webp');

INSERT INTO public.trips (id, title, slug, status) VALUES
  ('20000000-0000-4000-8000-000000000001', '已发布旅程', 'trip-pub',   'published'),
  ('20000000-0000-4000-8000-000000000002', '草稿旅程',   'trip-draft', 'draft');

INSERT INTO public.locations (id, name, slug, country, lng, lat) VALUES
  ('30000000-0000-4000-8000-000000000001', '京都',       'kyoto',      '日本', 135.75, 35.02),
  ('30000000-0000-4000-8000-000000000002', '奈良途经点', 'nara-stop',  '日本', 135.80, 34.68),
  ('30000000-0000-4000-8000-000000000003', '草稿途经点', 'draft-stop', '日本', 139.69, 35.68);

INSERT INTO public.trip_stops (id, trip_id, location_id, stop_order) VALUES
  ('60000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 1),
  ('60000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', 2),
  ('60000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000003', 1);

INSERT INTO public.journals (
  id, trip_id, title, slug, travel_date, node_type, status, cover_media_id,
  author_name, author_display_mode, permission_status, flashback_config
) VALUES
  (
    '40000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000002', -- 关联草稿旅程的已发布手记
    '已发布手记', 'journal-pub', '2026-10-01', 'special', 'published',
    '10000000-0000-4000-8000-000000000001',
    '林一', 'name', 'self',
    '{"default_preset":"cinema","items":[{"media_id":"10000000-0000-4000-8000-000000000003","caption":"闪回"}]}'::jsonb
  ),
  (
    '40000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000001',
    '草稿手记', 'journal-draft', '2026-10-02', 'normal', 'draft', NULL,
    '林二', 'name', 'pending', '{}'::jsonb
  );

INSERT INTO public.journal_locations (journal_id, location_id, is_primary, sort_order) VALUES
  ('40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', true, 0);

INSERT INTO public.journal_blocks (id, journal_id, sort_order, block_type, payload) VALUES
  ('50000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 1, 'image', '{"media_id":"10000000-0000-4000-8000-000000000002","caption":"街景"}'::jsonb),
  ('50000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', 2, 'text',  '{"content":"京都清晨的鸭川"}'::jsonb);

-- ----------------------------------------------------------------------------
-- 1. 匿名访客（anon）测试（9 项）
-- ----------------------------------------------------------------------------
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{}', true);

SELECT is((SELECT count(*)::int FROM public.public_journals), 1, 'anon 仅可见已发布手记');
SELECT is(
  (SELECT public_trip_id FROM public.public_journals WHERE id = '40000000-0000-4000-8000-000000000001'),
  NULL::uuid,
  'anon 读取关联草稿旅程的手记时 public_trip_id 为 NULL'
);
SELECT is((SELECT count(*)::int FROM public.location_map_cards), 1, 'anon 自动过滤 0 篇已发布手记的地点');
SELECT is(
  (SELECT count(*)::int FROM public.locations WHERE id = '30000000-0000-4000-8000-000000000002' AND lng IS NOT NULL AND lat IS NOT NULL),
  1,
  'anon 可读取已发布旅程中无已发布手记的站点地点及坐标'
);
SELECT is(
  (SELECT count(*)::int FROM public.location_map_cards WHERE id = '30000000-0000-4000-8000-000000000002'),
  0,
  '已发布旅程中的无手记站点不会因此出现在 location_map_cards'
);
SELECT is(
  (SELECT count(*)::int FROM public.locations WHERE id = '30000000-0000-4000-8000-000000000003'),
  0,
  '未发布旅程引用的无手记地点仍不对 anon 开放读取'
);
SELECT throws_ok($$SELECT * FROM private.admin_users$$, '42501', NULL, 'anon 无法查询 private.admin_users');
SELECT throws_ok(
  $$INSERT INTO public.locations (name, slug, country, lng, lat) VALUES ('x', 'x', 'JP', 0, 0)$$,
  '42501', NULL, 'anon 无法写入 public.locations'
);
SELECT throws_ok(
  $$SELECT public.is_current_user_admin()$$,
  '42501', NULL, 'anon 无法调用 public.is_current_user_admin()'
);

-- ----------------------------------------------------------------------------
-- 2. 普通登录用户（非管理员 authenticated）测试（7 项）
-- ----------------------------------------------------------------------------
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2","role":"authenticated"}', true);

SELECT is((SELECT count(*)::int FROM public.journals), 1, '普通 authenticated 仅可见已发布手记');
SELECT throws_ok($$SELECT * FROM private.admin_users$$, '42501', NULL, '普通 authenticated 无法查询 private.admin_users');
-- 注意：authenticated 拥有表级 UPDATE 权限，非管理员受 RLS 过滤时影响 0 行而非必然抛出 42501
SELECT is(
  (WITH updated AS (
     UPDATE public.journals SET title = 'hacked' WHERE id = '40000000-0000-4000-8000-000000000001' RETURNING id
   ) SELECT count(*)::int FROM updated),
  0,
  '普通 authenticated 执行 UPDATE public.journals 被 RLS 过滤，影响 0 行'
);
SELECT is(
  (SELECT title FROM public.journals WHERE id = '40000000-0000-4000-8000-000000000001'),
  '已发布手记',
  '普通 authenticated 尝试 UPDATE 后，原手记标题未被修改'
);
SELECT is(public.is_current_user_admin(), false, '普通 authenticated 调用 public.is_current_user_admin() 返回 false');
SELECT throws_ok(
  $$SELECT * FROM public.admin_delete_media_checked('10000000-0000-4000-8000-000000000004')$$,
  '42501', NULL, '普通 authenticated 无法调用 admin_delete_media_checked'
);
SELECT throws_ok(
  $$SELECT public.admin_reorder_trip_stops(
    '20000000-0000-4000-8000-000000000001',
    ARRAY['60000000-0000-4000-8000-000000000002'::uuid, '60000000-0000-4000-8000-000000000001'::uuid]
  )$$,
  '42501', NULL, '普通 authenticated 无法调用 admin_reorder_trip_stops'
);

-- ----------------------------------------------------------------------------
-- 3. 管理员（admin authenticated）测试（28 项）
-- ----------------------------------------------------------------------------
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1","role":"authenticated"}', true);

SELECT is(public.is_current_user_admin(), true, '管理员调用 public.is_current_user_admin() 返回 true');
SELECT is((SELECT count(*)::int FROM public.journals), 2, '管理员可直接读取草稿与已发布手记');

SELECT throws_ok(
  $$UPDATE public.journals SET status = 'published' WHERE id = '40000000-0000-4000-8000-000000000002'$$,
  '23514', NULL, '同表 CHECK 拦截 permission_status = pending 的手记发布'
);

SELECT lives_ok(
  $$UPDATE public.journals SET permission_status = 'authorized', status = 'published' WHERE id = '40000000-0000-4000-8000-000000000002'$$,
  '管理员将 permission_status 置为 authorized 后可正常发布手记'
);

-- 禁止管理员直接 DELETE public.media
SELECT throws_ok(
  $$DELETE FROM public.media WHERE id = '10000000-0000-4000-8000-000000000004'$$,
  '42501', NULL, '管理员直接 DELETE public.media 被数据库权限拒绝'
);

-- 禁止管理员篡改已创建媒体的 storage_path / thumb_path（允许更新 alt_text）
SELECT throws_ok(
  $$UPDATE public.media SET storage_path = 'media/tampered.webp' WHERE id = '10000000-0000-4000-8000-000000000004'$$,
  '23514', NULL, '禁止修改 public.media.storage_path（23514）'
);
SELECT throws_ok(
  $$UPDATE public.media SET thumb_path = 'thumbs/tampered.webp' WHERE id = '10000000-0000-4000-8000-000000000004'$$,
  '23514', NULL, '禁止修改 public.media.thumb_path（23514）'
);
SELECT lives_ok(
  $$UPDATE public.media SET alt_text = '更新图片说明' WHERE id = '10000000-0000-4000-8000-000000000004'$$,
  '允许管理员更新 public.media.alt_text 等非路径字段'
);

-- 单事务安全重排 journal_blocks 与 trip_stops（DEFERRABLE 约束 + 父行锁，互换不触发 23505）
SELECT lives_ok(
  $$SELECT public.admin_reorder_journal_blocks(
    '40000000-0000-4000-8000-000000000001',
    ARRAY['50000000-0000-4000-8000-000000000002'::uuid, '50000000-0000-4000-8000-000000000001'::uuid]
  )$$,
  'admin_reorder_journal_blocks 单事务互换排序不触发 23505'
);
SELECT lives_ok(
  $$SELECT public.admin_reorder_trip_stops(
    '20000000-0000-4000-8000-000000000001',
    ARRAY['60000000-0000-4000-8000-000000000002'::uuid, '60000000-0000-4000-8000-000000000001'::uuid]
  )$$,
  'admin_reorder_trip_stops 单事务互换排序不触发 23505'
);
SELECT is(
  (SELECT array_agg(id ORDER BY stop_order) FROM public.trip_stops WHERE trip_id = '20000000-0000-4000-8000-000000000001'),
  ARRAY['60000000-0000-4000-8000-000000000002'::uuid, '60000000-0000-4000-8000-000000000001'::uuid],
  'admin_reorder_trip_stops 正确写入新站点顺序'
);
SELECT throws_ok(
  $$SELECT public.admin_reorder_trip_stops(
    '20000000-0000-4000-8000-000000000001',
    ARRAY['60000000-0000-4000-8000-000000000001'::uuid]
  )$$,
  '23514', NULL, 'admin_reorder_trip_stops 传入不完整 ID 集合被拒绝（23514）'
);
SELECT is(
  (SELECT array_agg(id ORDER BY stop_order) FROM public.trip_stops WHERE trip_id = '20000000-0000-4000-8000-000000000001'),
  ARRAY['60000000-0000-4000-8000-000000000002'::uuid, '60000000-0000-4000-8000-000000000001'::uuid],
  'admin_reorder_trip_stops 拒绝异常输入后原有站点顺序未被改变'
);

-- 受控 RPC 拒绝三类引用
SELECT throws_ok(
  $$SELECT * FROM public.admin_delete_media_checked('10000000-0000-4000-8000-000000000001')$$,
  '23503', NULL, '受控 RPC 拒绝删除仍被封面外键引用的媒体'
);

SELECT throws_ok(
  $$SELECT * FROM public.admin_delete_media_checked('10000000-0000-4000-8000-000000000002')$$,
  '23503', NULL, '受控 RPC 拒绝删除仍被 journal_blocks.payload 引用的媒体'
);

SELECT throws_ok(
  $$SELECT * FROM public.admin_delete_media_checked('10000000-0000-4000-8000-000000000003')$$,
  '23503', NULL, '受控 RPC 拒绝删除仍被 flashback_config 引用的媒体'
);

-- 写入不存在的 JSONB media_id 被触发器拒绝（23503）
SELECT throws_ok(
  $$INSERT INTO public.journal_blocks (journal_id, sort_order, block_type, payload)
    VALUES ('40000000-0000-4000-8000-000000000001', 9, 'image', '{"media_id":"99999999-9999-4999-8999-999999999999"}'::jsonb)$$,
  '23503', NULL, 'journal_blocks.payload 写入不存在的 media_id 被触发器拒绝'
);

SELECT throws_ok(
  $$UPDATE public.journals
    SET flashback_config = '{"items":[{"media_id":"99999999-9999-4999-8999-999999999999"}]}'::jsonb
    WHERE id = '40000000-0000-4000-8000-000000000002'$$,
  '23503', NULL, 'journals.flashback_config 写入不存在的 media_id 被触发器拒绝'
);

-- JSONB 缺失字段 / 错误类型 / NULL 安全约束（均须返回 23514，不得放行或抛 22023）
SELECT throws_ok(
  $$INSERT INTO public.journal_blocks (journal_id, sort_order, block_type, payload)
    VALUES ('40000000-0000-4000-8000-000000000001', 3, 'heading', '{"level":2}'::jsonb)$$,
  '23514', NULL, 'heading 缺少 text 被 NULL 安全 CHECK 拒绝（23514）'
);

SELECT throws_ok(
  $$INSERT INTO public.journal_blocks (journal_id, sort_order, block_type, payload)
    VALUES ('40000000-0000-4000-8000-000000000001', 4, 'text', '{}'::jsonb)$$,
  '23514', NULL, 'text 缺少 content 被 NULL 安全 CHECK 拒绝（23514）'
);

SELECT throws_ok(
  $$INSERT INTO public.journal_blocks (journal_id, sort_order, block_type, payload)
    VALUES ('40000000-0000-4000-8000-000000000001', 5, 'dual_image', '{}'::jsonb)$$,
  '23514', NULL, 'dual_image 缺少 items 被安全拒绝（23514）'
);

SELECT throws_ok(
  $$INSERT INTO public.journal_blocks (journal_id, sort_order, block_type, payload)
    VALUES ('40000000-0000-4000-8000-000000000001', 6, 'dual_image', '{"items": null}'::jsonb)$$,
  '23514', NULL, 'dual_image.items 为 JSON null 被安全拒绝（23514，非 22023）'
);

SELECT throws_ok(
  $$INSERT INTO public.journal_blocks (journal_id, sort_order, block_type, payload)
    VALUES ('40000000-0000-4000-8000-000000000001', 7, 'dual_image', '{"items":[{"media_id":"10000000-0000-4000-8000-000000000004"}]}'::jsonb)$$,
  '23514', NULL, 'dual_image 少于 2 项被数据库约束拒绝（23514）'
);

SELECT throws_ok(
  $$UPDATE public.journals
    SET flashback_config = '{"items": null}'::jsonb
    WHERE id = '40000000-0000-4000-8000-000000000002'$$,
  '23514', NULL, 'flashback_config.items 为 JSON null 被安全拒绝（23514，非 22023）'
);

SELECT throws_ok(
  $$UPDATE public.journals
    SET flashback_config = '{"items":[{"caption":"缺少 media_id"}]}'::jsonb
    WHERE id = '40000000-0000-4000-8000-000000000002'$$,
  '23514', NULL, 'flashback_config.items 中对象缺少 media_id 被安全拒绝（23514）'
);

-- 删除无引用媒体返回实际路径、确认记录不存在、且删除后新增指向该 media_id 的 JSONB 引用被拒（23503）
SELECT is(
  (SELECT storage_path || '|' || thumb_path FROM public.admin_delete_media_checked('10000000-0000-4000-8000-000000000004')),
  'media/free.webp|thumbs/free.webp',
  'admin_delete_media_checked 删除无引用媒体并返回实际 storage_path 与 thumb_path'
);

SELECT is(
  (SELECT count(*)::int FROM public.media WHERE id = '10000000-0000-4000-8000-000000000004'),
  0,
  '删除无引用媒体后，public.media 记录确实不存在'
);

SELECT throws_ok(
  $$INSERT INTO public.journal_blocks (journal_id, sort_order, block_type, payload)
    VALUES ('40000000-0000-4000-8000-000000000001', 8, 'image', '{"media_id":"10000000-0000-4000-8000-000000000004"}'::jsonb)$$,
  '23503', NULL, '媒体记录删除后，再写入指向该 media_id 的 JSONB 引用被数据库拒绝（23503）'
);

SELECT * FROM finish();
ROLLBACK;
```

### 6.1 阶段 1 双会话并发验收清单（待执行验证，单事务 `pgTAP` 无法替代）

**事务隔离级别前提**：
- 当前触发器（`FOR KEY SHARE`）与删图 RPC（`FOR UPDATE`）的并发完整性方案与验收结论，**严格基于 PostgreSQL `READ COMMITTED` 事务隔离级别**。
- PostgREST 默认运行于 `READ COMMITTED`（除非角色或函数配置另行覆盖）。
- 阶段 1 执行双会话并发测试时，两个 `psql` 会话（Session A / Session B）均须先执行 `SHOW transaction_isolation;` 并留存记录（确认输出为 `read committed`）。
- 若未来将数据库、角色或函数隔离级别调整为 `REPEATABLE READ` 或 `SERIALIZABLE`，**必须重新审查并发完整性方案**，不得直接沿用当前测试结论。

**双会话并发实测步骤（共 4 项，均须在阶段 1 分别独立实测，待执行验证）**：

1. **删除先获锁 + 并发新增 JSONB 引用**：Session A（已确认 `read committed`）开启事务调用 `admin_delete_media_checked(id)`（持有 `FOR UPDATE` 锁，暂不提交） → Session B（已确认 `read committed`）尝试向 `journal_blocks.payload` 或 `journals.flashback_config` 写入指向该 `id` 的记录 → 验证 Session B 阻塞等待（触发器请求 `FOR KEY SHARE`） → Session A `COMMIT` 后，Session B 立即因 `23503` 失败，不产生孤儿引用。
2. **新增 JSONB 引用先获锁 + 并发删除媒体**：Session A 开启事务向 `journal_blocks.payload` 写入指向该 `id` 的记录（触发器持有 `FOR KEY SHARE` 锁，暂不提交） → Session B 调用 `admin_delete_media_checked(id)` → 验证 Session B 阻塞等待（请求 `FOR UPDATE`） → Session A `COMMIT` 后，Session B 二次扫描命中新引用并以 `23503` 拒绝删除。
3. **测试 A：`journal_blocks` 重排阻断并发新增**（Session A 与 B 均须先执行 `SHOW transaction_isolation;` 确认 `read committed` 并留存记录）：
   - Session A：
     ```sql
     BEGIN;

     SELECT public.admin_reorder_journal_blocks(
       '有效的 journal UUID',
       ARRAY[
         '已有 block UUID 2',
         '已有 block UUID 1'
       ]::uuid[]
     );

     -- 暂不提交，保持 journals 父记录的 FOR UPDATE 锁
     ```
   - Session B：
     ```sql
     INSERT INTO public.journal_blocks (
       journal_id,
       sort_order,
       block_type,
       payload
     )
     VALUES (
       '相同的 journal UUID',
       3,
       'text',
       '{"content":"并发新增测试"}'::jsonb
     );
     ```
   - **预期结果**：Session B 在父记录外键检查（请求 `FOR KEY SHARE`）时阻塞等待；Session A 执行 `COMMIT;` 后，Session B 解除等待并继续执行；不出现孤儿记录，最终 `(journal_id, sort_order)` 唯一性保持有效。
4. **测试 B：`trip_stops` 重排阻断并发新增**（Session A 与 B 均须先执行 `SHOW transaction_isolation;` 确认 `read committed` 并留存记录；必须与测试 A 分别独立实测，不可只测其一）：
   - Session A：
     ```sql
     BEGIN;

     SELECT public.admin_reorder_trip_stops(
       '有效的 trip UUID',
       ARRAY[
         '已有 stop UUID 2',
         '已有 stop UUID 1'
       ]::uuid[]
     );

     -- 暂不提交，保持 trips 父记录的 FOR UPDATE 锁
     ```
   - Session B：
     ```sql
     INSERT INTO public.trip_stops (
       trip_id,
       location_id,
       stop_order
     )
     VALUES (
       '相同的 trip UUID',
       '有效的 location UUID',
       3
     );
     ```
   - **预期结果**：Session B 在父记录外键检查时阻塞等待；Session A 执行 `COMMIT;` 后，Session B 解除等待并继续执行；不出现孤儿站点，最终 `(trip_id, stop_order)` 唯一性保持有效。

> **实测纪律**：上述 4 项双会话并发场景均须在阶段 1 逐项独立实测并留存 `SHOW transaction_isolation;` 与执行日志；如实际 PostgreSQL 行为与预期不符，必须如实记录原因与锁等待表现，不得直接声称通过。
