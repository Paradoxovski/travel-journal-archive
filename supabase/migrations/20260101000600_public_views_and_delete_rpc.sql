-- ============================================================================
-- Migration 0006: 公开查询视图、双层受控删图 RPC 与单事务安全重排 RPC
-- 依据：docs/baseline/v1.1.1/DATABASE_SCHEMA_v1.1.1.md 第 4.5 节
-- ============================================================================

-- ============================================================================
-- 1. 公开查询视图（WITH (security_invoker = true)，直接遵循底层表 RLS）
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
-- 2. authenticated 管理后台唯一媒体删除入口（双层架构：public 包装层 + private 特权层）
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
-- 3. 单事务安全重排 RPC（SECURITY INVOKER，不增加 SECURITY DEFINER 业务函数数量）
--    方案：先锁父记录（阻断并发新增子记录的 FK FOR KEY SHARE）→ 稳定顺序锁全部子记录 →
--    对 DEFERRABLE 命名唯一约束临时 SET CONSTRAINTS ... DEFERRED → 一次 UPDATE 写入 1..N →
--    SET CONSTRAINTS ... IMMEDIATE 在函数返回前强制复核唯一性（不依赖负偏移或全正数假设）。
--    兼容性说明：因改为 DEFERRABLE，后续不得对 (journal_id, sort_order) 或 (trip_id, stop_order)
--    使用 INSERT ... ON CONFLICT (...) 语法（当前项目所有 SQL 均未使用，阶段 1 实测确认）。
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
