-- ============================================================================
-- Migration 0005: 全表 GRANT / REVOKE 与 RLS 策略
-- 依据：docs/baseline/v1.1.1/DATABASE_SCHEMA_v1.1.1.md 第 4.4 节
-- 关键约束：
--   - 撤销 authenticated 对 public.media 的直接 DELETE 权限，删图仅允许经受控 RPC
--   - locations_select_public_or_admin 放行已发布旅程 trip_stops 途经地点坐标（不入 location_map_cards）
--   - media_select_public_or_admin 中 JSONB 匹配使用 CASE 显式保护 array 类型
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
DROP POLICY IF EXISTS trips_select_public_or_admin ON public.trips;
CREATE POLICY trips_select_public_or_admin ON public.trips
  FOR SELECT TO anon, authenticated
  USING (status = 'published' OR private.is_admin());
DROP POLICY IF EXISTS trips_admin_write ON public.trips;
CREATE POLICY trips_admin_write ON public.trips
  FOR ALL TO authenticated
  USING (private.is_admin()) WITH CHECK (private.is_admin());

-- --- public.trip_stops ---
DROP POLICY IF EXISTS trip_stops_select_public_or_admin ON public.trip_stops;
CREATE POLICY trip_stops_select_public_or_admin ON public.trip_stops
  FOR SELECT TO anon, authenticated
  USING (
    private.is_admin()
    OR EXISTS (SELECT 1 FROM public.trips t WHERE t.id = trip_id AND t.status = 'published')
  );
DROP POLICY IF EXISTS trip_stops_admin_write ON public.trip_stops;
CREATE POLICY trip_stops_admin_write ON public.trip_stops
  FOR ALL TO authenticated
  USING (private.is_admin()) WITH CHECK (private.is_admin());

-- --- public.journals ---
DROP POLICY IF EXISTS journals_select_public_or_admin ON public.journals;
CREATE POLICY journals_select_public_or_admin ON public.journals
  FOR SELECT TO anon, authenticated
  USING (status = 'published' OR private.is_admin());
DROP POLICY IF EXISTS journals_admin_write ON public.journals;
CREATE POLICY journals_admin_write ON public.journals
  FOR ALL TO authenticated
  USING (private.is_admin()) WITH CHECK (private.is_admin());

-- --- public.journal_locations ---
DROP POLICY IF EXISTS journal_locations_select_public_or_admin ON public.journal_locations;
CREATE POLICY journal_locations_select_public_or_admin ON public.journal_locations
  FOR SELECT TO anon, authenticated
  USING (
    private.is_admin()
    OR EXISTS (SELECT 1 FROM public.journals j WHERE j.id = journal_id AND j.status = 'published')
  );
DROP POLICY IF EXISTS journal_locations_admin_write ON public.journal_locations;
CREATE POLICY journal_locations_admin_write ON public.journal_locations
  FOR ALL TO authenticated
  USING (private.is_admin()) WITH CHECK (private.is_admin());

-- --- public.journal_blocks ---
DROP POLICY IF EXISTS journal_blocks_select_public_or_admin ON public.journal_blocks;
CREATE POLICY journal_blocks_select_public_or_admin ON public.journal_blocks
  FOR SELECT TO anon, authenticated
  USING (
    private.is_admin()
    OR EXISTS (SELECT 1 FROM public.journals j WHERE j.id = journal_id AND j.status = 'published')
  );
DROP POLICY IF EXISTS journal_blocks_admin_write ON public.journal_blocks;
CREATE POLICY journal_blocks_admin_write ON public.journal_blocks
  FOR ALL TO authenticated
  USING (private.is_admin()) WITH CHECK (private.is_admin());

-- --- public.locations（放行：管理员、拥有至少 1 篇已发布手记的地点、或被至少 1 条已发布旅程 trip_stops 引用的地点）---
-- 说明：允许访客读取已发布旅程途经地点的基本记录与坐标以渲染完整路线，不代表该地点会显示在公开地图挂卡上；
-- 公开地图挂卡仍严格通过 public.location_map_cards 仅展示拥有已发布手记的地点。
DROP POLICY IF EXISTS locations_select_public_or_admin ON public.locations;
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
DROP POLICY IF EXISTS locations_admin_write ON public.locations;
CREATE POLICY locations_admin_write ON public.locations
  FOR ALL TO authenticated
  USING (private.is_admin()) WITH CHECK (private.is_admin());

-- --- public.media（仅开放 SELECT/INSERT/UPDATE；JSONB 匹配用 CASE 显式保护 array 类型）---
DROP POLICY IF EXISTS media_select_public_or_admin ON public.media;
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
DROP POLICY IF EXISTS media_admin_insert ON public.media;
CREATE POLICY media_admin_insert ON public.media
  FOR INSERT TO authenticated
  WITH CHECK (private.is_admin());
DROP POLICY IF EXISTS media_admin_update ON public.media;
CREATE POLICY media_admin_update ON public.media
  FOR UPDATE TO authenticated
  USING (private.is_admin()) WITH CHECK (private.is_admin());
