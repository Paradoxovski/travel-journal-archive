-- ============================================================================
-- Migration 0002: 管理员白名单表与基础辅助函数
-- 依据：docs/baseline/v1.1.1/DATABASE_SCHEMA_v1.1.1.md 第 4.1 节 & ENGINEERING_BREAKDOWN 5.2
-- 关键依赖说明：
--   private.is_valid_media_items_array(jsonb) 被 Migration 0003 建表 CHECK 直接调用，
--   因此前置到 Migration 0002 创建。
-- ============================================================================
CREATE TABLE IF NOT EXISTS private.admin_users (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'admin' CHECK (role = 'admin'),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE private.admin_users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.admin_users FROM PUBLIC, anon, authenticated;

-- 管理员鉴权函数（显式指定 postgres 拥有，SECURITY DEFINER + 固定空 search_path）
-- 说明：本项目自建业务函数中仅有的 2 个 SECURITY DEFINER 函数之一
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
