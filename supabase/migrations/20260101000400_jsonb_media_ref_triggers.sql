-- ============================================================================
-- Migration 0004: JSONB 媒体引用存在性与路径不可变触发器（均为 SECURITY INVOKER）
-- 依据：docs/baseline/v1.1.1/DATABASE_SCHEMA_v1.1.1.md 第 4.3 节
-- 说明：
--   - 所有非法 JSONB 结构统一显式抛出 23514（不依赖 AND/OR 短路，杜绝 22023）
--   - 结构合法但 media_id 不存在时抛出 23503
--   - 按 ORDER BY m.id ASC 稳定顺序加 FOR KEY SHARE 锁，在 READ COMMITTED 下与删图 RPC FOR UPDATE 互斥串行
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
