-- ============================================================================
-- Migration 0003: 7 张 public.* 核心业务表、约束与业务索引
-- 依据：docs/baseline/v1.1.1/DATABASE_SCHEMA_v1.1.1.md 第 4.2 节
-- 说明：
--   - 单管理员阶段仅保留 created_at / updated_at
--   - 含 2 项 DEFERRABLE INITIALLY IMMEDIATE 命名唯一约束（不可用作 ON CONFLICT 仲裁键）
--   - 含同表发布授权 CHECK、NULL 安全 JSONB CHECK、唯一主地点部分唯一索引及 7 个业务索引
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
-- 业务高频查询与删图引用扫描索引（共 7 个，不与既有 PK / UNIQUE 索引重复）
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
